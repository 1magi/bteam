// bladerf_doa.cpp
//
// Two-antenna time-difference-of-arrival / angle-of-arrival measurement for a
// bladeRF 2.0 micro (2x2 MIMO, both RX channels share one LO and sample clock).
//
//   * Streams both RX channels (RX1 = channel 0, RX2 = channel 1) at one frequency
//   * Detects amplitude-above-threshold events on one channel (--trigger-ch)
//   * Cuts a window around each event out of BOTH streams
//   * Cross-correlates the windows -> delay (sub-sample, parabolic interpolation)
//   * Optionally refines the delay with the carrier phase difference (--phase)
//   * Reports the signal frequency (FFT peak of the event, relative to the tuned freq)
//   * Converts delay to angle using the antenna spacing:  sin(theta) = c*tau/d
//
// Conventions
//   delay tau = t(RX2) - t(RX1)   (tau > 0: wave reaches RX1 antenna first)
//   angle theta is measured from broadside (the normal of the baseline between the
//   antennas); theta > 0 means the source is on the RX1-antenna side.
//   A two-element array cannot tell front from back: theta and 180-theta look alike.
//
// Build:
//   g++ -O2 -std=c++17 bladerf_doa.cpp -o bladerf_doa -lbladeRF
//
// Example:
//   ./bladerf_doa -f 433.92M -s 5M -g 40 -t -35 -d 0.30 -n 20
//   ./bladerf_doa -f 433.92M -d 0.30 --phase --cal-phase 12.5

#include <libbladeRF.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <complex>
#include <csignal>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include <getopt.h>

using cf = std::complex<float>;
using cd = std::complex<double>;

static constexpr double C_LIGHT = 299792458.0;
static constexpr double PI = 3.14159265358979323846;
static constexpr float FULL_SCALE = 2048.0f;  // SC16_Q11

static std::atomic<bool> g_stop{false};
static void on_signal(int) { g_stop = true; }

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------
struct Options {
    double freq = 0;           // Hz (required)
    double rate = 10e6;        // samples/s
    double bw = 0;             // Hz, 0 = 0.8 * rate
    int gain = 30;             // dB, manual gain, same on both channels
    double thr_db = -30.0;     // trigger threshold, dBFS
    double spacing = 0;        // m (required)
    int trig_ch = 0;           // 0 = RX1, 1 = RX2
    double pre_us = 10.0;      // window before trigger
    double post_us = 40.0;     // window after trigger
    int min_samples = 3;       // consecutive samples above threshold to trigger
    int lag_margin = 2;        // search lags beyond the physical maximum
    double min_corr = 0.2;     // reject events with normalised correlation below
    int phase_mode = -1;       // -1 auto, 0 off, 1 on: delay from carrier phase
    bool continuous = false;   // re-trigger while the signal stays above threshold
    double holdoff_ms = -1;    // min time between triggers (default 0, or 5 in --continuous)
    double freq_tol = 0;       // Hz; >0: report again within a burst if the frequency moves by more
    double gap_us = 10;        // signal must stay below threshold this long to end a burst
    double cal_delay_ns = 0;   // fixed instrument delay RX2-RX1 to subtract
    double cal_phase_deg = 0;  // fixed instrument phase RX2-RX1 to subtract
    long calibrate = 0;        // >0: collect N events from a source at broadside, print --cal-phase
    bool monitor = false;      // receive-check mode: print levels/spectrum, no DOA
    double interval_ms = 250;  // monitor print interval
    long max_events = 0;       // 0 = run until Ctrl-C (events, or lines in --monitor)
    std::string dev_id;        // libbladeRF device identifier, empty = first
};

static double parse_num(const char* s) {
    char* end = nullptr;
    double v = std::strtod(s, &end);
    if (end && *end) {
        switch (*end) {
            case 'k': case 'K': v *= 1e3; break;
            case 'M': v *= 1e6; break;
            case 'G': v *= 1e9; break;
            default: break;
        }
    }
    return v;
}

static void usage(const char* prog) {
    std::fprintf(stderr,
        "Usage: %s -f FREQ -d SPACING [options]\n"
        "       %s -f FREQ --monitor [options]     (check reception first, no angle needed)\n"
        "\n"
        "Required:\n"
        "  -f, --freq HZ          centre frequency (suffix k/M/G allowed, e.g. 433.92M)\n"
        "  -d, --spacing M        distance between the two antennas in metres\n"
        "\n"
        "Receiver:\n"
        "  -s, --rate HZ          sample rate (default 10M)\n"
        "  -b, --bw HZ            RF bandwidth (default 0.8 * rate)\n"
        "  -g, --gain DB          manual gain for both channels (default 30)\n"
        "  -D, --device STR       libbladeRF device identifier (default: first device)\n"
        "\n"
        "Event detection:\n"
        "  -t, --threshold DBFS   trigger threshold in dBFS (default -30)\n"
        "  -c, --trigger-ch N     channel used for detection: 0 = RX1, 1 = RX2 (default 0)\n"
        "      --min-samples N    consecutive samples above threshold (default 3)\n"
        "      (default)          one entry per burst: the first event is reported, then the\n"
        "                         rest of the burst is skipped until the signal has disappeared\n"
        "      --gap-us US        signal must stay below threshold this long to end a burst (default 10)\n"
        "                         (the 'skip' column counts suppressed trigger candidates since\n"
        "                         the previous printed entry; many skips = one long burst, none\n"
        "                         but several entries = the signal dipped for longer than this gap)\n"
        "      --freq-tol HZ      also report again inside a burst when the signal frequency moves\n"
        "                         by more than HZ (e.g. 5k). Frequency resolution is about\n"
        "                         1/window, so use a --post-us long enough for your HZ.\n"
        "      --continuous       report every window while the signal is present (periodic\n"
        "                         measurements of CW / continuous transmitters)\n"
        "      --holdoff-ms MS    minimum time between triggers (default 0; 5 with --continuous)\n"
        "      --pre-us US        window length before trigger (default 10)\n"
        "      --post-us US       window length after trigger (default 40)\n"
        "\n"
        "Delay estimation:\n"
        "      --lag-margin N     extra lags searched beyond d/c (default 2)\n"
        "      --min-corr X       reject events with normalised correlation < X (default 0.2)\n"
        "      --phase            force carrier-phase delay estimation (default: automatic, used\n"
        "                         whenever the max physical delay is < 2 sample periods)\n"
        "      --no-phase         force envelope-correlation delay only\n"
        "      --cal-delay NS     instrument delay RX2-RX1 to subtract (ns)\n"
        "      --cal-phase DEG    instrument phase RX2-RX1 to subtract (degrees)\n"
        "      --calibrate N      put the transmitter exactly at broadside (0 deg, far away), collect\n"
        "                         N events and print the --cal-phase value to use\n"
        "\n"
        "Misc:\n"
        "  -n, --count N          stop after N accepted events (default: run forever)\n"
        "      --monitor          just show per-channel level, clipping, spectral peak, RX1/RX2\n"
        "                         correlation and USB throughput (use this to verify reception)\n"
        "      --interval-ms MS   print interval for --monitor (default 250)\n"
        "  -h, --help\n",
        prog, prog);
}

static bool parse_args(int argc, char** argv, Options& o) {
    enum { OPT_MINSAMP = 1000, OPT_PRE, OPT_POST, OPT_LAGM, OPT_MINCORR, OPT_PHASE,
           OPT_CALD, OPT_CALP, OPT_NOPHASE, OPT_CONT, OPT_HOLD, OPT_MON, OPT_INT, OPT_FTOL, OPT_GAP, OPT_CALIB };
    static const option longopts[] = {
        {"freq", required_argument, nullptr, 'f'},
        {"spacing", required_argument, nullptr, 'd'},
        {"rate", required_argument, nullptr, 's'},
        {"bw", required_argument, nullptr, 'b'},
        {"gain", required_argument, nullptr, 'g'},
        {"device", required_argument, nullptr, 'D'},
        {"threshold", required_argument, nullptr, 't'},
        {"trigger-ch", required_argument, nullptr, 'c'},
        {"min-samples", required_argument, nullptr, OPT_MINSAMP},
        {"pre-us", required_argument, nullptr, OPT_PRE},
        {"post-us", required_argument, nullptr, OPT_POST},
        {"lag-margin", required_argument, nullptr, OPT_LAGM},
        {"min-corr", required_argument, nullptr, OPT_MINCORR},
        {"phase", no_argument, nullptr, OPT_PHASE},
        {"no-phase", no_argument, nullptr, OPT_NOPHASE},
        {"continuous", no_argument, nullptr, OPT_CONT},
        {"freq-tol", required_argument, nullptr, OPT_FTOL},
        {"gap-us", required_argument, nullptr, OPT_GAP},
        {"calibrate", required_argument, nullptr, OPT_CALIB},
        {"monitor", no_argument, nullptr, OPT_MON},
        {"interval-ms", required_argument, nullptr, OPT_INT},
        {"holdoff-ms", required_argument, nullptr, OPT_HOLD},
        {"cal-delay", required_argument, nullptr, OPT_CALD},
        {"cal-phase", required_argument, nullptr, OPT_CALP},
        {"count", required_argument, nullptr, 'n'},
        {"help", no_argument, nullptr, 'h'},
        {nullptr, 0, nullptr, 0}};

    int c;
    while ((c = getopt_long(argc, argv, "f:d:s:b:g:D:t:c:n:h", longopts, nullptr)) != -1) {
        switch (c) {
            case 'f': o.freq = parse_num(optarg); break;
            case 'd': o.spacing = parse_num(optarg); break;
            case 's': o.rate = parse_num(optarg); break;
            case 'b': o.bw = parse_num(optarg); break;
            case 'g': o.gain = std::atoi(optarg); break;
            case 'D': o.dev_id = optarg; break;
            case 't': o.thr_db = std::atof(optarg); break;
            case 'c': o.trig_ch = std::atoi(optarg); break;
            case 'n': o.max_events = std::atol(optarg); break;
            case OPT_MINSAMP: o.min_samples = std::atoi(optarg); break;
            case OPT_PRE: o.pre_us = std::atof(optarg); break;
            case OPT_POST: o.post_us = std::atof(optarg); break;
            case OPT_LAGM: o.lag_margin = std::atoi(optarg); break;
            case OPT_MINCORR: o.min_corr = std::atof(optarg); break;
            case OPT_PHASE: o.phase_mode = 1; break;
            case OPT_NOPHASE: o.phase_mode = 0; break;
            case OPT_CONT: o.continuous = true; break;
            case OPT_FTOL: o.freq_tol = parse_num(optarg); break;
            case OPT_GAP: o.gap_us = std::atof(optarg); break;
            case OPT_CALIB: o.calibrate = std::atol(optarg); break;
            case OPT_MON: o.monitor = true; break;
            case OPT_INT: o.interval_ms = std::atof(optarg); break;
            case OPT_HOLD: o.holdoff_ms = std::atof(optarg); break;
            case OPT_CALD: o.cal_delay_ns = std::atof(optarg); break;
            case OPT_CALP: o.cal_phase_deg = std::atof(optarg); break;
            case 'h': usage(argv[0]); std::exit(0);
            default: return false;
        }
    }
    if (o.freq <= 0 || (!o.monitor && o.spacing <= 0)) {
        std::fprintf(stderr, "Error: --freq and --spacing are required (spacing not needed "
                             "with --monitor)\n\n");
        return false;
    }
    if (o.trig_ch != 0 && o.trig_ch != 1) {
        std::fprintf(stderr, "Error: --trigger-ch must be 0 or 1\n");
        return false;
    }
    if (o.holdoff_ms < 0) o.holdoff_ms = (o.continuous || o.freq_tol > 0) ? 5.0 : 0.0;
    if (o.min_samples < 1) o.min_samples = 1;
    if (o.lag_margin < 0) o.lag_margin = 0;
    return true;
}

// ---------------------------------------------------------------------------
// Signal processing
// ---------------------------------------------------------------------------

// R(k) = sum_n b[n+k] * conj(a[n]); peaks at k = tau*fs when b is a delayed by tau.
static cd xcorr(const cf* a, const cf* b, int n, int k) {
    int i0 = std::max(0, -k);
    int i1 = std::min(n, n - k);
    cd s(0, 0);
    for (int i = i0; i < i1; ++i)
        s += cd(b[i + k]) * std::conj(cd(a[i]));
    return s;
}

// In-place iterative radix-2 FFT (size must be a power of two).
static void fft(std::vector<cd>& a) {
    const size_t n = a.size();
    for (size_t i = 1, j = 0; i < n; ++i) {
        size_t bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) std::swap(a[i], a[j]);
    }
    for (size_t len = 2; len <= n; len <<= 1) {
        const double ang = -2.0 * PI / (double)len;
        const cd wl(std::cos(ang), std::sin(ang));
        for (size_t i = 0; i < n; i += len) {
            cd w(1, 0);
            for (size_t k = 0; k < len / 2; ++k) {
                cd u = a[i + k], v = a[i + k + len / 2] * w;
                a[i + k] = u + v;
                a[i + k + len / 2] = u - v;
                w *= wl;
            }
        }
    }
}

// Frequency (Hz, relative to the tuned centre frequency) of the strongest spectral
// peak in the given segment. Both channels' power spectra are summed (Hann window,
// zero padding, parabolic interpolation of the log-spectrum around the peak).
static double estimate_freq_offset(const cf* x0, const cf* x1, int n, double fs) {
    size_t nfft = 1;
    while ((int)nfft < n) nfft <<= 1;
    while ((int)nfft < 4 * n && nfft < (1u << 18)) nfft <<= 1;

    std::vector<double> P(nfft, 0.0);
    std::vector<cd> buf(nfft);
    for (int ch = 0; ch < 2; ++ch) {
        const cf* x = ch ? x1 : x0;
        std::fill(buf.begin(), buf.end(), cd(0, 0));
        for (int i = 0; i < n; ++i) {
            double w = 0.5 - 0.5 * std::cos(2.0 * PI * (i + 0.5) / n);
            buf[i] = cd(x[i]) * w;
        }
        fft(buf);
        for (size_t k = 0; k < nfft; ++k) P[k] += std::norm(buf[k]);
    }

    size_t kp = 0;
    for (size_t k = 1; k < nfft; ++k)
        if (P[k] > P[kp]) kp = k;

    double frac = 0;
    double ym = P[(kp + nfft - 1) % nfft], y0 = P[kp], yp = P[(kp + 1) % nfft];
    if (ym > 0 && y0 > 0 && yp > 0) {
        double a = std::log(ym), b = std::log(y0), c = std::log(yp);
        double den = a - 2.0 * b + c;
        if (den < 0) frac = 0.5 * (a - c) / den;
        frac = std::max(-0.5, std::min(0.5, frac));
    }
    double kk = (double)kp + frac;
    if (kk > (double)nfft / 2.0) kk -= (double)nfft;   // negative frequencies
    return kk / (double)nfft * fs;
}

struct Measurement {
    bool valid = false;
    int lag = 0;            // integer lag of the correlation peak, samples
    double delay_s = 0;     // final delay, s (RX2 - RX1)
    double corr = 0;        // normalised correlation coefficient
    double sin_theta = 0;   // c*tau/d (before clamping)
    double angle_deg = 0;   // arcsin(clamped sin_theta)
    bool out_of_range = false;   // |c*tau/d| > 1 -> physically impossible
    bool at_edge = false;        // peak at the edge of the lag search range
    bool phase_used = false;
    double peak0_db = 0, peak1_db = 0;
    double phase_deg = 0;        // raw RX2-RX1 carrier phase (before --cal-phase), for calibration
};

static bool phase_enabled(const Options& o, double fs) {
    if (o.phase_mode >= 0) return o.phase_mode == 1;
    return (o.spacing / C_LIGHT) * fs < 2.0;   // envelope delay is meaningless below ~1 sample
}

// f_base: signal frequency relative to the tuned centre (Hz). The carrier frequency
// of the signal is o.freq + f_base.
static Measurement measure(const Options& o, double fs, double f_base,
                           const cf* x0, const cf* x1, int n) {
    const double fc = o.freq + f_base;
    Measurement m;

    const double tau_max = o.spacing / C_LIGHT;
    int L = (int)std::ceil(tau_max * fs) + o.lag_margin;
    L = std::min(L, n / 4);

    double e0 = 0, e1 = 0, p0 = 0, p1 = 0;
    for (int i = 0; i < n; ++i) {
        float a0 = std::norm(x0[i]), a1 = std::norm(x1[i]);
        e0 += a0; e1 += a1;
        p0 = std::max<double>(p0, a0);
        p1 = std::max<double>(p1, a1);
    }
    m.peak0_db = 10.0 * std::log10(p0 + 1e-20);
    m.peak1_db = 10.0 * std::log10(p1 + 1e-20);
    if (e0 <= 0 || e1 <= 0) return m;

    std::vector<cd> R(2 * L + 1);
    std::vector<double> mag(2 * L + 1);
    int best = 0;
    for (int k = -L; k <= L; ++k) {
        R[k + L] = xcorr(x0, x1, n, k);
        mag[k + L] = std::abs(R[k + L]);
        if (mag[k + L] > mag[best]) best = k + L;
    }
    m.lag = best - L;
    m.corr = mag[best] / std::sqrt(e0 * e1);
    m.at_edge = (best == 0 || best == 2 * L);

    // Sub-sample interpolation (parabola through the 3 points around the peak)
    double frac = 0;
    if (!m.at_edge) {
        double ym = mag[best - 1], y0 = mag[best], yp = mag[best + 1];
        double den = ym - 2.0 * y0 + yp;
        if (den < 0) frac = 0.5 * (ym - yp) / den;
        frac = std::max(-0.5, std::min(0.5, frac));
    }
    double tau = (m.lag + frac) / fs - o.cal_delay_ns * 1e-9;

    // Carrier-phase delay.  For a signal at baseband frequency f_b and carrier fc:
    //   R(k0) phase = -2*pi*(fc+f_b)*tau + 2*pi*f_b*k0/fs      (k0 = integer lag used)
    // Solve for tau modulo one carrier period 1/(fc+f_b) and keep the candidate that is
    // physically possible (|tau| <= d/c) and closest to the envelope estimate. When
    // the whole physical range is < 1 sample the envelope estimate carries no
    // information, so the broadside prior (tau = 0) is used instead.
    if (phase_enabled(o, fs)) {
        double phi_obs = std::arg(R[best]) - 2.0 * PI * f_base * m.lag / fs;
        m.phase_deg = std::remainder(phi_obs, 2.0 * PI) * 180.0 / PI;
        double u = (phi_obs - o.cal_phase_deg * PI / 180.0) / (2.0 * PI);
        double ref = (tau_max * fs < 1.0) ? 0.0 : std::max(-tau_max, std::min(tau_max, tau));
        double lo = u - tau_max * fc - 1.0, hi = u + tau_max * fc + 1.0;
        double best_err = 1e30;
        for (long mm = (long)std::ceil(lo); mm <= (long)std::floor(hi); ++mm) {
            double cand = ((double)mm - u) / fc;   // tau = (m - u)/fc
            double err = std::fabs(cand - ref);
            if (err < best_err) { best_err = err; tau = cand; }
        }
        m.phase_used = true;
    }

    m.delay_s = tau;
    m.sin_theta = C_LIGHT * tau / o.spacing;
    m.out_of_range = std::fabs(m.sin_theta) > 1.0;
    double s = std::max(-1.0, std::min(1.0, m.sin_theta));
    m.angle_deg = std::asin(s) * 180.0 / PI;
    m.valid = true;
    return m;
}

// ---------------------------------------------------------------------------
// bladeRF helpers
// ---------------------------------------------------------------------------
#define BLADE_CHECK(call, what)                                                   \
    do {                                                                          \
        int _st = (call);                                                         \
        if (_st != 0) {                                                           \
            std::fprintf(stderr, "bladeRF error (%s): %s\n", what,                \
                         bladerf_strerror(_st));                                  \
            return false;                                                         \
        }                                                                         \
    } while (0)

static bool setup_device(bladerf* dev, const Options& o, double& fs_actual, double& bw_actual) {
    size_t nrx = bladerf_get_channel_count(dev, BLADERF_RX);
    if (nrx < 2) {
        std::fprintf(stderr, "This device has only %zu RX channel(s); 2 are required "
                             "(bladeRF 2.0 micro).\n", nrx);
        return false;
    }

    for (int ch = 0; ch < 2; ++ch) {
        bladerf_channel c = BLADERF_CHANNEL_RX(ch);

        bladerf_sample_rate actual_rate = 0;
        BLADE_CHECK(bladerf_set_sample_rate(dev, c, (bladerf_sample_rate)o.rate, &actual_rate),
                    "set_sample_rate");
        fs_actual = actual_rate;

        double bw_req = o.bw > 0 ? o.bw : 0.8 * o.rate;
        bladerf_bandwidth actual_bw = 0;
        BLADE_CHECK(bladerf_set_bandwidth(dev, c, (bladerf_bandwidth)bw_req, &actual_bw),
                    "set_bandwidth");
        bw_actual = actual_bw;

        BLADE_CHECK(bladerf_set_frequency(dev, c, (bladerf_frequency)o.freq), "set_frequency");

        // Manual gain, identical on both channels, so that AGC cannot disturb them.
        int st = bladerf_set_gain_mode(dev, c, BLADERF_GAIN_MANUAL);
        if (st != 0)
            std::fprintf(stderr, "Warning: set_gain_mode: %s\n", bladerf_strerror(st));
        BLADE_CHECK(bladerf_set_gain(dev, c, (bladerf_gain)o.gain), "set_gain");
    }

    // Interleaved SC16 Q11 stream of both RX channels.
    BLADE_CHECK(bladerf_sync_config(dev, BLADERF_RX_X2, BLADERF_FORMAT_SC16_Q11,
                                    /*num_buffers*/ 32, /*buffer_size*/ 16384,
                                    /*num_transfers*/ 16, /*timeout_ms*/ 3500),
                "sync_config");

    BLADE_CHECK(bladerf_enable_module(dev, BLADERF_CHANNEL_RX(0), true), "enable RX1");
    BLADE_CHECK(bladerf_enable_module(dev, BLADERF_CHANNEL_RX(1), true), "enable RX2");
    return true;
}


// ---------------------------------------------------------------------------
// Monitor mode: verify that data is received at all
// ---------------------------------------------------------------------------
static int run_monitor(bladerf* dev, const Options& o, double fs) {
    const unsigned frames = 8192;
#ifdef BLADERF_RX_COUNT_IS_TOTAL
    const unsigned rx_count = frames * 2;
#else
    const unsigned rx_count = frames;
#endif
    const size_t NF = 4096;                         // FFT size for the spectrum
    std::vector<int16_t> raw((size_t)frames * 4);
    std::vector<cf> y0(frames), y1(frames);
    std::vector<double> win(NF), P(NF, 0.0);
    std::vector<cd> buf(NF);
    for (size_t i = 0; i < NF; ++i) win[i] = 0.5 - 0.5 * std::cos(2.0 * PI * (i + 0.5) / NF);

    const long target = std::max<long>(frames, (long)std::lround(o.interval_ms * 1e-3 * fs));
    const float dc_alpha = 1e-4f;
    cf dc0(0, 0), dc1(0, 0);
    int warmup = 16;

    double sum0 = 0, sum1 = 0, pk0 = 0, pk1 = 0;
    cd S(0, 0);
    long n = 0, clip = 0, lines = 0;
    auto t_start = std::chrono::steady_clock::now();
    auto t_last = t_start;

    std::printf("# Levels are in dBFS (same scale as --threshold). Quiet-state 'pk' values tell you\n"
                "# where to put the threshold. 'p/floor' = spectral peak above the median bin.\n");
    auto header = [] {
        std::printf("%8s %8s %8s %8s %8s %6s %14s %8s %6s %8s %7s\n", "t[s]", "rms1", "rms2",
                    "pk1", "pk2", "clip", "peak[MHz]", "p/floor", "corr", "ph[deg]", "MS/s");
    };
    header();

    while (!g_stop && (o.max_events == 0 || lines < o.max_events)) {
        int st = bladerf_sync_rx(dev, raw.data(), rx_count, nullptr, 5000);
        if (st != 0) {
            std::fprintf(stderr, "sync_rx failed: %s\n", bladerf_strerror(st));
            return 1;
        }
        for (unsigned i = 0; i < frames; ++i) {
            int16_t a = raw[4 * i], b = raw[4 * i + 1], c = raw[4 * i + 2], d = raw[4 * i + 3];
            cf s0(a / FULL_SCALE, b / FULL_SCALE), s1(c / FULL_SCALE, d / FULL_SCALE);
            dc0 += dc_alpha * (s0 - dc0);
            dc1 += dc_alpha * (s1 - dc1);
            y0[i] = s0 - dc0;
            y1[i] = s1 - dc1;
            if (warmup > 0) continue;
            if (std::abs((int)a) >= 2040 || std::abs((int)b) >= 2040 ||
                std::abs((int)c) >= 2040 || std::abs((int)d) >= 2040) ++clip;
            float p0 = std::norm(y0[i]), p1 = std::norm(y1[i]);
            sum0 += p0; sum1 += p1;
            pk0 = std::max<double>(pk0, p0);
            pk1 = std::max<double>(pk1, p1);
            S += cd(y1[i]) * std::conj(cd(y0[i]));
        }
        if (warmup > 0) {
            if (--warmup == 0) t_last = std::chrono::steady_clock::now();
            continue;
        }
        n += frames;

        for (size_t off = 0; off + NF <= frames; off += NF)
            for (int ch = 0; ch < 2; ++ch) {
                const std::vector<cf>& y = ch ? y1 : y0;
                for (size_t i = 0; i < NF; ++i) buf[i] = cd(y[off + i]) * win[i];
                fft(buf);
                for (size_t k = 0; k < NF; ++k) P[k] += std::norm(buf[k]);
            }

        if (n < target) continue;

        // ---- report -------------------------------------------------------
        auto now = std::chrono::steady_clock::now();
        double dt = std::chrono::duration<double>(now - t_last).count();
        double e0 = sum0 / n, e1 = sum1 / n;
        double rms0 = 10 * std::log10(e0 + 1e-20), rms1 = 10 * std::log10(e1 + 1e-20);
        double db_pk0 = 10 * std::log10(pk0 + 1e-20), db_pk1 = 10 * std::log10(pk1 + 1e-20);
        double corr = std::abs(S) / (n * std::sqrt(e0 * e1) + 1e-30);
        double ph = std::arg(S) * 180.0 / PI;

        size_t kp = 2;
        for (size_t k = 2; k + 1 < NF; ++k)          // skip DC bins
            if (P[k] > P[kp]) kp = k;
        std::vector<double> tmp(P);
        std::nth_element(tmp.begin(), tmp.begin() + NF / 2, tmp.end());
        double floor_p = tmp[NF / 2] + 1e-30;
        double frac = 0;
        double a = std::log(P[kp - 1] + 1e-30), b = std::log(P[kp] + 1e-30), c = std::log(P[kp + 1] + 1e-30);
        double den = a - 2 * b + c;
        if (den < 0) frac = std::max(-0.5, std::min(0.5, 0.5 * (a - c) / den));
        double kk = (double)kp + frac;
        if (kk > NF / 2.0) kk -= (double)NF;
        double f_peak = o.freq + kk / NF * fs;

        std::printf("%8.2f %8.1f %8.1f %8.1f %8.1f %6ld %14.6f %8.1f %6.3f %8.1f %7.3f  |",
                    std::chrono::duration<double>(now - t_start).count(), rms0, rms1,
                    db_pk0, db_pk1, clip, f_peak / 1e6, 10 * std::log10(P[kp] / floor_p), corr,
                    ph, n / dt / 1e6);
        int bar = (int)std::lround(std::max(0.0, std::min(1.0, (rms0 + 90.0) / 90.0)) * 30);
        for (int i = 0; i < bar; ++i) std::putchar('#');
        std::putchar('\n');
        std::fflush(stdout);
        if (++lines % 20 == 0) header();

        sum0 = sum1 = pk0 = pk1 = 0;
        S = cd(0, 0);
        n = clip = 0;
        std::fill(P.begin(), P.end(), 0.0);
        t_last = now;
    }
    return 0;
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
int main(int argc, char** argv) {
    Options opt;
    if (!parse_args(argc, argv, opt)) { usage(argv[0]); return 2; }

    std::signal(SIGINT, on_signal);
    std::signal(SIGTERM, on_signal);

    bladerf* dev = nullptr;
    int st = bladerf_open(&dev, opt.dev_id.empty() ? nullptr : opt.dev_id.c_str());
    if (st != 0) {
        std::fprintf(stderr, "Cannot open bladeRF: %s\n", bladerf_strerror(st));
        return 1;
    }

    double fs = 0, bw = 0;
    if (!setup_device(dev, opt, fs, bw)) { bladerf_close(dev); return 1; }

    if (opt.monitor) {
        std::fprintf(stderr, "# MONITOR: fc = %.6f MHz, fs = %.4f MS/s, bw = %.3f MHz, gain = %d dB\n"
                             "# Ctrl-C to stop.\n", opt.freq / 1e6, fs / 1e6, bw / 1e6, opt.gain);
        int rc = run_monitor(dev, opt, fs);
        bladerf_enable_module(dev, BLADERF_CHANNEL_RX(0), false);
        bladerf_enable_module(dev, BLADERF_CHANNEL_RX(1), false);
        bladerf_close(dev);
        return rc;
    }

    const double fc = opt.freq;
    const double lambda = C_LIGHT / fc;
    const double tau_max = opt.spacing / C_LIGHT;

    std::fprintf(stderr,
        "# fc = %.6f MHz, fs = %.4f MS/s, bw = %.3f MHz, gain = %d dB\n"
        "# spacing = %.4f m (%.2f lambda), max |delay| = %.3f ns (%.3f samples)\n"
        "# 1 sample = %.3f ns = %.3f m path difference\n"
        "# trigger: RX%d > %.1f dBFS for >= %d samples\n",
        fc / 1e6, fs / 1e6, bw / 1e6, opt.gain,
        opt.spacing, opt.spacing / lambda, tau_max * 1e9, tau_max * fs,
        1e9 / fs, C_LIGHT / fs,
        opt.trig_ch + 1, opt.thr_db, opt.min_samples);
    if (tau_max * fs < 1.0)
        std::fprintf(stderr,
            "# NOTE: the maximum physical delay is below one sample period. Angle resolution\n"
            "#       from the envelope alone will be coarse; consider --phase or a higher\n"
            "#       sample rate / larger spacing.\n");
    const bool use_phase = phase_enabled(opt, fs);
    if (use_phase)
        std::fprintf(stderr, "# delay estimation: carrier phase%s\n",
                     opt.phase_mode < 0 ? " (auto: max delay is only a fraction of a sample)" : "");
    else if (tau_max * fs < 1.0)
        std::fprintf(stderr,
            "# NOTE: max physical delay is below one sample; envelope-only delay is not usable\n"
            "#       (use --phase or a larger spacing / higher sample rate).\n");
    if (use_phase && opt.spacing > lambda / 2.0)
        std::fprintf(stderr,
            "# NOTE: spacing > lambda/2 (%.1f cm): the phase difference is ambiguous (several\n"
            "#       angles fit). Use spacing <= %.1f cm for an unambiguous result.\n",
            opt.spacing * 100, lambda * 50);
    if (use_phase && opt.cal_phase_deg == 0.0)
        std::fprintf(stderr,
            "# NOTE: no --cal-phase given: any fixed RX1/RX2 phase offset (cables, RF path) shows\n"
            "#       up as an angle error. Put the transmitter at broadside (0 deg), read the\n"
            "#       median phase[deg] column and pass it as --cal-phase.\n");
    if (opt.calibrate > 0) {
        if (!use_phase) {
            std::fprintf(stderr, "Error: --calibrate needs the phase method (drop --no-phase)\n");
            bladerf_enable_module(dev, BLADERF_CHANNEL_RX(0), false);
            bladerf_enable_module(dev, BLADERF_CHANNEL_RX(1), false);
            bladerf_close(dev);
            return 2;
        }
        opt.max_events = opt.calibrate;
        opt.cal_phase_deg = 0;
        std::fprintf(stderr, "# CALIBRATION: keep the source at broadside (0 deg); collecting %ld events\n",
                     opt.calibrate);
    }
    if (opt.continuous)
        std::fprintf(stderr, "# reporting: every window while the signal is present\n");
    else if (opt.freq_tol > 0)
        std::fprintf(stderr, "# reporting: first event of each burst, plus again when the frequency "
                             "moves by > %.0f Hz (frequency resolution ~ %.0f Hz)\n",
                     opt.freq_tol, 1e6 / opt.post_us);
    else
        std::fprintf(stderr, "# reporting: one entry per burst (first event only)\n");
    std::fprintf(stderr, "# Ctrl-C to stop.\n");

    std::printf("%12s %14s %9s %9s %8s %7s %10s %10s %10s %6s  %s\n",
                "time[s]", "freq[MHz]", "pk1[dBFS]", "pk2[dBFS]", "lag[smp]", "corr",
                "phase[deg]", "delay[ns]", "angle[deg]", "skip", "flags");

    const int pre = std::max(16, (int)std::lround(opt.pre_us * 1e-6 * fs));
    const int post = std::max(16, (int)std::lround(opt.post_us * 1e-6 * fs));
    const int win = pre + post;

    const float thr2 = (float)std::pow(10.0, opt.thr_db / 10.0);
    const float low2 = thr2 * 0.5f;  // re-arm hysteresis, -3 dB

    // Stream state ----------------------------------------------------------
    // NOTE: in BLADERF_RX_X2 mode, sync_rx() num_samples counts samples per
    // channel (one "frame" = I0 Q0 I1 Q1). If your libbladeRF build counts total
    // samples instead, compile with -DBLADERF_RX_COUNT_IS_TOTAL.
    const unsigned frames = 8192;
#ifdef BLADERF_RX_COUNT_IS_TOTAL
    const unsigned rx_count = frames * 2;
#else
    const unsigned rx_count = frames;
#endif
    std::vector<int16_t> raw((size_t)frames * 4);
    std::vector<cf> b0, b1;
    b0.reserve(frames * 4);
    b1.reserve(frames * 4);
    int64_t base = 0;     // global index of b0[0]
    int64_t scan = 0;     // next global sample index to examine for a trigger
    int64_t trig = 0;     // global index of a pending trigger
    bool pending = false;
    int run = 0;
    bool in_burst = false;   // an event was reported/rejected and the signal has not gone away yet
    int low_run = 0;         // consecutive samples below the low threshold
    std::vector<double> cal_phases;   // raw phases collected for --calibrate
    long skipped = 0;        // trigger candidates suppressed by in_burst since the last printed entry
    double last_f = 0;       // frequency offset of the last reported event
    const int gap = std::max(1, (int)std::lround(opt.gap_us * 1e-6 * fs));

    cf dc0(0, 0), dc1(0, 0);          // simple IIR DC blockers
    const float dc_alpha = 1e-4f;
    int warmup_blocks = 16;           // let DC estimate and AGC-free gain settle

    const int holdoff = (int)std::lround(opt.holdoff_ms * 1e-3 * fs);
    long events = 0;
    int exit_code = 0;

    while (!g_stop && (opt.max_events == 0 || events < opt.max_events)) {
        st = bladerf_sync_rx(dev, raw.data(), rx_count, nullptr, 5000);
        if (st != 0) {
            std::fprintf(stderr, "sync_rx failed: %s\n", bladerf_strerror(st));
            exit_code = 1;
            break;
        }

        for (unsigned i = 0; i < frames; ++i) {
            cf s0(raw[4 * i + 0] / FULL_SCALE, raw[4 * i + 1] / FULL_SCALE);
            cf s1(raw[4 * i + 2] / FULL_SCALE, raw[4 * i + 3] / FULL_SCALE);
            dc0 += dc_alpha * (s0 - dc0);
            dc1 += dc_alpha * (s1 - dc1);
            if (warmup_blocks > 0) continue;
            b0.push_back(s0 - dc0);
            b1.push_back(s1 - dc1);
        }
        if (warmup_blocks > 0) { --warmup_blocks; continue; }

        const std::vector<cf>& tb = (opt.trig_ch == 0) ? b0 : b1;
        const int64_t end = base + (int64_t)b0.size();

        while (true) {
            if (pending) {
                if (trig + post > end) break;   // wait for more data
                int64_t ws = std::max<int64_t>(trig - pre, base);
                int64_t we = ws + win;
                if (we <= end) {
                    // Signal frequency: strongest spectral peak from the trigger point to
                    // the end of the window, relative to the tuned frequency.
                    double f_base = estimate_freq_offset(&b0[trig - base], &b1[trig - base],
                                                         (int)(we - trig), fs);
                    Measurement m = measure(opt, fs, f_base, &b0[ws - base], &b1[ws - base], win);
                    const bool new_burst = !in_burst;
                    const bool freq_moved = opt.freq_tol > 0 && std::fabs(f_base - last_f) > opt.freq_tol;
                    if (m.valid && m.corr >= opt.min_corr &&
                        (opt.continuous || new_burst || freq_moved)) {
                        last_f = f_base;
                        std::string flags;
                        if (!new_burst && freq_moved) flags += "FREQ-CHANGE ";
                        if (m.out_of_range) flags += "OUT-OF-RANGE ";
                        if (m.at_edge) flags += "LAG-AT-EDGE ";
                        if (m.phase_used) flags += "phase ";
                        std::printf("%12.6f %14.6f %9.1f %9.1f %8d %7.3f %10.1f %10.3f %10.2f %6ld  %s\n",
                                    (double)trig / fs, (opt.freq + f_base) / 1e6, m.peak0_db,
                                    m.peak1_db, m.lag, m.corr, m.phase_deg, m.delay_s * 1e9,
                                    m.angle_deg, skipped, flags.c_str());
                        skipped = 0;
                        if (opt.calibrate > 0) cal_phases.push_back(m.phase_deg);
                        std::fflush(stdout);
                        ++events;
                    } else if (m.valid && m.corr >= opt.min_corr) {
                        ++skipped;   // analysed, but suppressed because in_burst is set
                    } else if (m.valid && m.corr < opt.min_corr && new_burst) {
                        std::fprintf(stderr, "# t=%.6f s: event rejected (corr %.3f < %.3f)\n",
                                     (double)trig / fs, m.corr, opt.min_corr);
                    }
                }
                pending = false;
                in_burst = true;   // stays set until the signal has been gone for --gap-us
                run = 0;
                low_run = 0;
                scan = std::max<int64_t>(scan, trig + std::max(post, holdoff));
                if (opt.max_events && events >= opt.max_events) break;
                continue;
            }
            if (scan >= end) break;

            float m2 = std::norm(tb[scan - base]);
            const bool armed = opt.continuous || opt.freq_tol > 0 || !in_burst;
            if (m2 > thr2) {
                low_run = 0;
                ++run;
                if (armed) {
                    if (run >= opt.min_samples) {
                        trig = scan - run + 1;
                        pending = true;
                    }
                } else if (run == opt.min_samples) {
                    ++skipped;   // would have triggered, but in_burst is set
                }
            } else {
                run = 0;
                if (m2 < low2) {
                    if (++low_run >= gap) in_burst = false;   // burst is over
                } else {
                    low_run = 0;
                }
            }
            ++scan;
        }

        // Drop samples that can no longer be needed.
        int64_t keep_from = (pending ? trig : scan) - pre - opt.min_samples - 1;
        if (keep_from > base) {
            size_t drop = (size_t)(keep_from - base);
            drop = std::min(drop, b0.size());
            b0.erase(b0.begin(), b0.begin() + drop);
            b1.erase(b1.begin(), b1.begin() + drop);
            base += (int64_t)drop;
        }
    }

    if (opt.calibrate > 0 && !cal_phases.empty()) {
        double sx = 0, sy = 0;
        for (double ph : cal_phases) { sx += std::cos(ph * PI / 180); sy += std::sin(ph * PI / 180); }
        const double N = (double)cal_phases.size();
        const double mean = std::atan2(sy, sx) * 180.0 / PI;
        const double Rbar = std::min(1.0, std::sqrt(sx * sx + sy * sy) / N);
        const double sd = std::sqrt(-2.0 * std::log(std::max(Rbar, 1e-12))) * 180.0 / PI;
        std::printf("\n# calibration over %zu events: --cal-phase %.1f   (circular std %.1f deg)\n",
                    cal_phases.size(), mean, sd);
        if (sd > 10)
            std::printf("# WARNING: phase scatter is large; the source is weak, moving, or multipath "
                        "is strong. Improve SNR before trusting this value.\n");
    }
    bladerf_enable_module(dev, BLADERF_CHANNEL_RX(0), false);
    bladerf_enable_module(dev, BLADERF_CHANNEL_RX(1), false);
    bladerf_close(dev);
    std::fprintf(stderr, "# done, %ld event(s)\n", events);
    return exit_code;
}
