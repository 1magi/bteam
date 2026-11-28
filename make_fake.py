"""Make a fake recording to test the pipeline without a radio.

    python make_fake.py                    # fake.dat: noise + Wi-Fi + hopping "drone"
    python make_fake.py --no-drone         # Wi-Fi only (should give NO drone)
    python make_fake.py --bluetooth        # add Bluetooth-like hops (the tricky case)
    python make_fake.py --period-ms 20 --out fake20.dat

What is inside (2 s at 10 MS/s, centre 2.44 GHz, so we see 2.435-2.445 GHz):
  * Wi-Fi: wide (~9 MHz) bursts at random times, random length 0.1-2.5 ms,
    plus a beacon every 102.4 ms.
  * Drone control link: narrow (1 MHz) bursts every --period-ms (default 14 ms),
    each --burst-ms long (default 1.5 ms), hopping over 2.42-2.46 GHz.
    Only the hops that land inside our 10 MHz window are visible.
  * Bluetooth (optional): 1 MHz, ~0.4 ms packets on the 1.25 ms slot grid,
    hopping over 79 channels 2.402-2.480 GHz.
The true values are written to fake.json under "truth".
"""
import argparse

import numpy as np

from rfcommon import save_meta

FC = 2.44e9


def shaped_burst(rng, n, bw, fs):
    """Noise-like signal n samples long, occupying bandwidth bw (Hz), centred at 0."""
    s = rng.standard_normal(n) + 1j * rng.standard_normal(n)
    S = np.fft.fft(s)
    f = np.fft.fftfreq(n, 1 / fs)
    S[np.abs(f) > bw / 2] = 0
    s = np.fft.ifft(S)
    s /= np.sqrt(np.mean(np.abs(s) ** 2)) + 1e-12
    # short ramp so the burst edges do not splatter
    r = min(n // 10, 50)
    if r > 1:
        ramp = np.sin(np.linspace(0, np.pi / 2, r)) ** 2
        s[:r] *= ramp
        s[-r:] *= ramp[::-1]
    return s


def add(x, s, start, f_off, snr_db, fs, noise_bin_power):
    n0 = int(start * fs)
    if n0 >= len(x):
        return
    s = s[:len(x) - n0]
    tt = np.arange(len(s)) / fs
    amp = np.sqrt(noise_bin_power * 10 ** (snr_db / 10))
    x[n0:n0 + len(s)] += (amp * s * np.exp(2j * np.pi * f_off * tt)).astype(np.complex64)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default="fake.dat")
    ap.add_argument("--fs", type=float, default=10e6)
    ap.add_argument("--secs", type=float, default=2.0)
    ap.add_argument("--no-drone", action="store_true")
    ap.add_argument("--bluetooth", action="store_true")
    ap.add_argument("--period-ms", type=float, default=14.0)
    ap.add_argument("--burst-ms", type=float, default=1.5)
    ap.add_argument("--drone-snr", type=float, default=15.0, help="drone power above noise, dB")
    ap.add_argument("--seed", type=int, default=1)
    args = ap.parse_args()

    rng = np.random.default_rng(args.seed)
    fs, n = args.fs, int(args.secs * args.fs)
    noise_p = 1e-4
    x = (np.sqrt(noise_p / 2) * (rng.standard_normal(n) + 1j * rng.standard_normal(n))).astype(np.complex64)
    truth = {"wifi_bursts": 0, "drone_bursts_visible": 0, "bluetooth_bursts_visible": 0}
    half_view = fs / 2 * 0.9

    # Wi-Fi traffic (random) + beacons (regular, but wide)
    t = 0.0
    while True:
        t += rng.exponential(1 / 150)
        if t > args.secs:
            break
        dur = rng.uniform(0.1e-3, 2.5e-3)
        add(x, shaped_burst(rng, int(dur * fs), 9e6, fs), t, rng.uniform(-0.3e6, 0.3e6),
            rng.uniform(8, 25), fs, noise_p)
        truth["wifi_bursts"] += 1
    for tb in np.arange(rng.uniform(0, 0.1), args.secs, 0.1024):
        add(x, shaped_burst(rng, int(0.4e-3 * fs), 9e6, fs), tb, 0, 20, fs, noise_p)
        truth["wifi_bursts"] += 1

    # Drone: frequency hopping control link
    if not args.no_drone:
        chans = np.arange(2.42e9, 2.46e9 + 1, 1e6)
        hop_seq = rng.permutation(chans)
        P, L = args.period_ms / 1000, args.burst_ms / 1000
        t0 = rng.uniform(0, P)
        for k, tb in enumerate(np.arange(t0, args.secs - L, P)):
            f = hop_seq[k % len(hop_seq)]
            if abs(f - FC) < half_view:
                add(x, shaped_burst(rng, int(L * fs), 1e6, fs), tb + rng.normal(0, 10e-6), f - FC,
                    args.drone_snr, fs, noise_p)
                truth["drone_bursts_visible"] += 1
        truth.update({"drone_period_ms": args.period_ms, "drone_burst_ms": args.burst_ms,
                      "drone_bandwidth_hz": 1e6})

    # Bluetooth classic-like: 625 us slots, packets in every other slot, 79 channels
    if args.bluetooth:
        for tb in np.arange(0, args.secs - 1e-3, 1.25e-3):
            if rng.random() < 0.5:   # not every slot pair is used
                continue
            f = 2.402e9 + 1e6 * rng.integers(0, 79)
            if abs(f - FC) < half_view:
                add(x, shaped_burst(rng, int(0.366e-3 * fs), 1e6, fs), tb, f - FC, 12, fs, noise_p)
                truth["bluetooth_bursts_visible"] += 1

    x.tofile(args.out)
    save_meta(args.out, {
        "centre_freq_hz": FC, "sample_rate_hz": fs, "gain_db": None,
        "start_utc": "2026-11-28T12:00:00+00:00", "duration_s": args.secs,
        "sensor_id": "fake-sensor", "device": "make_fake.py", "truth": truth,
    })
    print(f"Saved {args.out} ({n:,} samples). Truth: {truth}")


if __name__ == "__main__":
    main()
