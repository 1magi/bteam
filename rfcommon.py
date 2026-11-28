"""Shared helpers for the RF scripts: loading recordings and making spectrograms.

Every recording `foo.dat` (complex64 IQ samples) can have a sidecar file
`foo.json` written by record.py or make_fake.py. It holds the centre
frequency, sample rate, gain and start time, so the other scripts do not
need --fs / --fc flags. Metadata only: no signal content is decoded.
"""
import json
import os
from datetime import datetime, timezone

import numpy as np

DEFAULT_META = {
    "centre_freq_hz": 2.44e9,
    "sample_rate_hz": 10e6,
    "gain_db": 40,
    "start_utc": None,
    "sensor_id": "sensor-1",
}


def meta_path(dat_path):
    return os.path.splitext(dat_path)[0] + ".json"


def load_meta(dat_path, fs=None, fc=None):
    """Read the sidecar JSON if there is one. Command-line values win."""
    meta = dict(DEFAULT_META)
    p = meta_path(dat_path)
    if os.path.exists(p):
        with open(p) as fh:
            meta.update(json.load(fh))
    if fs is not None:
        meta["sample_rate_hz"] = float(fs)
    if fc is not None:
        meta["centre_freq_hz"] = float(fc)
    if meta["start_utc"] is None:
        # No sidecar: fall back to the file's modification time (approximate).
        mtime = os.path.getmtime(dat_path)
        meta["start_utc"] = datetime.fromtimestamp(mtime, timezone.utc).isoformat()
        meta["start_utc_is_guess"] = True
    return meta


def save_meta(dat_path, meta):
    with open(meta_path(dat_path), "w") as fh:
        json.dump(meta, fh, indent=2)


def load_iq(path):
    return np.fromfile(path, dtype=np.complex64)


def spectrogram_db(x, fs, nfft=256, chunk_rows=20000):
    """Power spectrogram in dB, computed in chunks to save memory.

    Returns (f_offset_hz, t_s, S_db) where S_db has shape (n_freq, n_time),
    frequency axis already fftshifted (lowest frequency first).
    Each time column covers nfft / fs seconds (25.6 us at nfft=256, 10 MS/s).
    """
    n_rows = len(x) // nfft
    win = np.hanning(nfft).astype(np.float32)
    out = np.empty((nfft, n_rows), dtype=np.float32)
    for r0 in range(0, n_rows, chunk_rows):
        r1 = min(r0 + chunk_rows, n_rows)
        block = x[r0 * nfft:r1 * nfft].reshape(-1, nfft) * win
        P = np.abs(np.fft.fft(block, axis=1)) ** 2
        P = np.fft.fftshift(P, axes=1)
        out[:, r0:r1] = (10 * np.log10(P + 1e-20)).T
    f = np.fft.fftshift(np.fft.fftfreq(nfft, 1 / fs))
    t = np.arange(n_rows) * nfft / fs
    return f, t, out


def plot_boxes(f, t, S, boxes, out, title="", zoom=None, fc=None, legend=None, show=False):
    """Draw the spectrogram with rectangles around bursts.

    boxes: list of (t_start_s, t_end_s, f_low_offset_hz, f_high_offset_hz, colour).
    legend: optional {label: colour}.
    """
    import matplotlib
    if not show:
        matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.patches import Patch, Rectangle

    if zoom:
        keep = (t >= zoom[0]) & (t <= zoom[1])
        t, S = t[keep], S[:, keep]
    max_cols = 4000
    if S.shape[1] > max_cols:
        k = S.shape[1] // max_cols
        S = S[:, :k * max_cols].reshape(S.shape[0], max_cols, k).max(axis=2)
        t = t[:k * max_cols:k]
    vmin, vmax = np.percentile(S, [5, 99.9])
    fig, ax = plt.subplots(figsize=(13, 5))
    ax.imshow(S, origin="lower", aspect="auto", cmap="gray",
              extent=[t[0], t[-1], f[0] / 1e6, f[-1] / 1e6], vmin=vmin, vmax=vmax)
    for (t0, t1, f0, f1, c) in boxes:
        if zoom and (t1 < zoom[0] or t0 > zoom[1]):
            continue
        ax.add_patch(Rectangle((t0, f0 / 1e6), max(t1 - t0, 1e-4), (f1 - f0) / 1e6,
                               fill=False, edgecolor=c, linewidth=1.2))
    ax.set_xlabel("time (s)")
    ax.set_ylabel(f"offset from {fc/1e9:.3f} GHz (MHz)" if fc else "offset (MHz)")
    ax.set_title(title)
    if legend:
        ax.legend(handles=[Patch(edgecolor=c, facecolor="none", label=l) for l, c in legend.items()],
                  loc="upper right")
    fig.tight_layout()
    fig.savefig(out, dpi=150)
    if show:
        plt.show()
    plt.close(fig)


def parse_zoom(zoom):
    """'0.5,0.6' -> (0.5, 0.6) seconds, or None."""
    if not zoom:
        return None
    a, b = (float(v) for v in zoom.split(","))
    return a, b
