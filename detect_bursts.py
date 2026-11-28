"""Find bursts (short blobs of radio energy) in a recording.

    python detect_bursts.py fake.dat
    python detect_bursts.py wifi.dat --thr 12          # stricter
    python detect_bursts.py fake.dat --zoom 0.5,0.6    # zoom the picture only

How it works, in plain words:
  1. Cut the recording into tiny time slices (25.6 us each at 10 MS/s) and
     measure how much power sits at each frequency -> a spectrogram.
  2. For every frequency, estimate the background noise level.
  3. Mark every cell that is more than --thr dB above that noise.
  4. Glue touching marked cells together; each blob is one burst.
  5. Drop tiny blobs (fewer than --min-cells cells or weaker than --min-peak dB).

Outputs:
  bursts.csv         one row per burst: time, frequency, bandwidth, power
  bursts_info.json   which recording and which settings were used (audit trail)
  detected.png       spectrogram with a box around every burst
Metadata only: nothing is demodulated or decoded.
"""
import argparse
import csv
import json
import os

import numpy as np
from scipy import ndimage

from rfcommon import load_iq, load_meta, parse_zoom, plot_boxes, spectrogram_db

# For pure noise, the 25th percentile of power (in dB) sits 5.41 dB below the
# average noise power. Using a low percentile keeps busy channels from
# raising the noise estimate.
P25_TO_MEAN_DB = 5.41

FIELDS = ["burst_id", "t_start_s", "t_end_s", "duration_ms", "f_low_hz", "f_high_hz",
          "f_center_hz", "bandwidth_hz", "peak_snr_db", "mean_snr_db", "peak_power_db", "cells"]


def merge_split(bursts, fc, tol_s, max_gap_hz):
    """Glue pieces of one burst back together.

    A Wi-Fi burst can be cut in two by its empty centre carrier or a dip in
    the radio's filter. Two pieces that start AND stop at the same moment and
    sit close in frequency are one burst.
    """
    changed = True
    while changed:
        changed = False
        bursts.sort(key=lambda b: b["t_start_s"])
        for i in range(len(bursts)):
            a = bursts[i]
            for j in range(i + 1, len(bursts)):
                b = bursts[j]
                if b["t_start_s"] - a["t_start_s"] > tol_s:
                    break
                if abs(a["t_end_s"] - b["t_end_s"]) > tol_s:
                    continue
                gap = max(a["f_low_hz"], b["f_low_hz"]) - min(a["f_high_hz"], b["f_high_hz"])
                if gap > max_gap_hz:
                    continue
                w = a["cells"] + b["cells"]
                a["mean_snr_db"] = round((a["mean_snr_db"] * a["cells"] + b["mean_snr_db"] * b["cells"]) / w, 2)
                a["cells"] = w
                a["t_start_s"] = min(a["t_start_s"], b["t_start_s"])
                a["t_end_s"] = max(a["t_end_s"], b["t_end_s"])
                a["duration_ms"] = round((a["t_end_s"] - a["t_start_s"]) * 1e3, 4)
                a["f_low_hz"] = min(a["f_low_hz"], b["f_low_hz"])
                a["f_high_hz"] = max(a["f_high_hz"], b["f_high_hz"])
                a["f_center_hz"] = round((a["f_low_hz"] + a["f_high_hz"]) / 2)
                a["bandwidth_hz"] = a["f_high_hz"] - a["f_low_hz"]
                a["peak_snr_db"] = max(a["peak_snr_db"], b["peak_snr_db"])
                a["peak_power_db"] = max(a["peak_power_db"], b["peak_power_db"])
                del bursts[j]
                changed = True
                break
            if changed:
                break
    return bursts


def detect(x, fs, fc, nfft=256, thr=9.0, min_cells=30, min_peak=12.0):
    f, t, S = spectrogram_db(x, fs, nfft=nfft)
    noise_db = np.percentile(S, 25, axis=1) + P25_TO_MEAN_DB          # per frequency bin
    # Smooth a little (3x3 cells) so single noisy cells do not trigger.
    lin = 10 ** (S / 10)
    sm = 10 * np.log10(ndimage.uniform_filter(lin, size=(3, 3)) + 1e-20)
    del lin
    snr = sm - noise_db[:, None]
    mask = snr > thr
    # Bridge small gaps in frequency (~0.4 MHz), e.g. the empty centre carrier of Wi-Fi.
    gap_bins = max(3, int(round(0.4e6 / (fs / nfft))))
    mask = ndimage.binary_closing(mask, structure=np.ones((gap_bins, 3), bool))
    labels, n = ndimage.label(mask, structure=np.ones((3, 3), bool))

    df, dt = fs / nfft, nfft / fs
    bursts = []
    if n == 0:
        return bursts, (f, t, S)
    idx = np.arange(1, n + 1)
    cells = ndimage.sum(mask, labels, idx)
    peak = ndimage.maximum(snr, labels, idx)
    mean = ndimage.mean(snr, labels, idx)
    peak_pow = ndimage.maximum(S, labels, idx)
    for i, sl in enumerate(ndimage.find_objects(labels)):
        if cells[i] < min_cells or peak[i] < min_peak:
            continue
        fsl, tsl = sl
        f_lo, f_hi = f[fsl.start] - df / 2, f[fsl.stop - 1] + df / 2
        t0, t1 = t[tsl.start], t[tsl.stop - 1] + dt
        bursts.append({
            "t_start_s": round(float(t0), 6),
            "t_end_s": round(float(t1), 6),
            "duration_ms": round(float(t1 - t0) * 1e3, 4),
            "f_low_hz": round(fc + f_lo),
            "f_high_hz": round(fc + f_hi),
            "f_center_hz": round(fc + (f_lo + f_hi) / 2),
            "bandwidth_hz": round(f_hi - f_lo),
            "peak_snr_db": round(float(peak[i]), 2),
            "mean_snr_db": round(float(mean[i]), 2),
            "peak_power_db": round(float(peak_pow[i]), 2),
            "cells": int(cells[i]),
        })
    bursts = merge_split(bursts, fc, tol_s=3 * dt, max_gap_hz=1.5e6)
    bursts.sort(key=lambda b: b["t_start_s"])
    for k, b in enumerate(bursts):
        b["burst_id"] = k
    return bursts, (f, t, S)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("file", nargs="?", default="wifi.dat")
    ap.add_argument("--fs", type=float, default=None, help="sample rate (default: from .json, else 10e6)")
    ap.add_argument("--fc", type=float, default=None, help="centre frequency (default: from .json, else 2.44e9)")
    ap.add_argument("--thr", type=float, default=9.0, help="dB above noise floor to count as signal (default 9)")
    ap.add_argument("--min-cells", type=int, default=30, help="smallest burst size in cells (default 30)")
    ap.add_argument("--min-peak", type=float, default=12.0, help="burst must peak this many dB above noise (default 12)")
    ap.add_argument("--nfft", type=int, default=256, help="FFT size (default 256 = 39 kHz x 25.6 us cells at 10 MS/s)")
    ap.add_argument("--zoom", default=None, help="only zoom the picture, e.g. 0.5,0.6 (seconds)")
    ap.add_argument("--out", default="bursts.csv")
    ap.add_argument("--png", default="detected.png")
    ap.add_argument("--no-plot", action="store_true")
    args = ap.parse_args()

    meta = load_meta(args.file, args.fs, args.fc)
    fs, fc = meta["sample_rate_hz"], meta["centre_freq_hz"]
    x = load_iq(args.file)
    print(f"{args.file}: {len(x)/fs:.2f} s at {fs/1e6:g} MS/s, centre {fc/1e9:.4f} GHz")
    bursts, (f, t, S) = detect(x, fs, fc, args.nfft, args.thr, args.min_cells, args.min_peak)
    del x

    with open(args.out, "w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=FIELDS)
        w.writeheader()
        w.writerows(bursts)
    info = {
        "recording": os.path.abspath(args.file),
        "meta": meta,
        "settings": {"thr_db": args.thr, "min_cells": args.min_cells, "min_peak_db": args.min_peak,
                     "nfft": args.nfft, "cell_hz": fs / args.nfft, "cell_s": args.nfft / fs},
        "n_bursts": len(bursts),
    }
    with open(os.path.splitext(args.out)[0] + "_info.json", "w") as fh:
        json.dump(info, fh, indent=2)

    bws = np.array([b["bandwidth_hz"] for b in bursts]) if bursts else np.array([])
    print(f"Found {len(bursts)} bursts -> {args.out}")
    if len(bws):
        print(f"  narrow (< 3 MHz): {int((bws < 3e6).sum())}   wide (>= 3 MHz): {int((bws >= 3e6).sum())}")
    if not args.no_plot:
        boxes = [(b["t_start_s"], b["t_end_s"], b["f_low_hz"] - fc, b["f_high_hz"] - fc,
                  "cyan" if b["bandwidth_hz"] < 3e6 else "orange") for b in bursts]
        plot_boxes(f, t, S, boxes, args.png, title=f"{os.path.basename(args.file)}: {len(bursts)} bursts",
                   zoom=parse_zoom(args.zoom), fc=fc, legend={"narrow": "cyan", "wide": "orange"})
        print("Saved", args.png)


if __name__ == "__main__":
    main()
