"""Spectrogram of a recording (time across, frequency up, colour = power).

    python plot.py                     # plots wifi.dat
    python plot.py drone1.dat
    python plot.py fake.dat --zoom 0.5,0.6   # only 0.5 s .. 0.6 s
    python plot.py wifi.dat --no-show        # just save the PNG

Saves <name>_spectrogram.png. Sample rate / centre frequency come from the
recording's .json file if there is one, otherwise from --fs / --fc.
"""
import argparse
import os

import matplotlib.pyplot as plt
import numpy as np

from rfcommon import load_iq, load_meta, parse_zoom, spectrogram_db


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("file", nargs="?", default="wifi.dat")
    ap.add_argument("--fs", type=float, default=None, help="sample rate in Hz (default: from .json, else 10e6)")
    ap.add_argument("--fc", type=float, default=None, help="centre frequency in Hz (default: from .json, else 2.44e9)")
    ap.add_argument("--nfft", type=int, default=1024, help="FFT size (more = finer frequency, coarser time)")
    ap.add_argument("--zoom", default=None, help="time window in seconds, e.g. 0.5,0.6")
    ap.add_argument("--out", default=None)
    ap.add_argument("--no-show", action="store_true")
    args = ap.parse_args()

    meta = load_meta(args.file, args.fs, args.fc)
    fs, fc = meta["sample_rate_hz"], meta["centre_freq_hz"]
    x = load_iq(args.file)
    zoom = parse_zoom(args.zoom)
    t0 = 0.0
    if zoom:
        t0 = zoom[0]
        x = x[int(zoom[0] * fs):int(zoom[1] * fs)]

    f, t, S = spectrogram_db(x, fs, nfft=args.nfft)
    # Too many time columns to draw: keep the loudest value in each group.
    max_cols = 4000
    if S.shape[1] > max_cols:
        k = S.shape[1] // max_cols
        S = S[:, :k * max_cols].reshape(S.shape[0], max_cols, k).max(axis=2)
        t = t[:k * max_cols:k]
    vmin, vmax = np.percentile(S, [5, 99.9])

    plt.figure(figsize=(12, 5))
    extent = [t0 + t[0], t0 + t[-1], f[0] / 1e6, f[-1] / 1e6]
    plt.imshow(S, origin="lower", aspect="auto", extent=extent, vmin=vmin, vmax=vmax, cmap="viridis")
    plt.xlabel("time (s)")
    plt.ylabel(f"offset from {fc/1e9:.3f} GHz (MHz)")
    plt.title(os.path.basename(args.file))
    plt.colorbar(label="power (dB)")
    out = args.out or os.path.splitext(args.file)[0] + "_spectrogram.png"
    plt.tight_layout()
    plt.savefig(out, dpi=150)
    print("Saved", out)
    if not args.no_show:
        plt.show()


if __name__ == "__main__":
    main()
