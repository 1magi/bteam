"""Record IQ samples from the B205mini (RECEIVE ONLY - this script never transmits).

Defaults: centre 2.44 GHz, 10 MS/s, gain 40 dB, 2 seconds, antenna on RX2.
Writes <name>.dat (complex64) plus <name>.json (metadata: time, freq, rate, gain).

    python record.py                       # -> rec_20261128_153000.dat
    python record.py --out drone1.dat      # pick a name
    python record.py --fs 5e6              # use this if you see lots of 'O'
    python record.py --fc 2.43e9 --secs 4  # other centre frequency / length

Recordings are kept in this folder only and deleted after 30 days
(see cleanup_recordings.py).
"""
import argparse
import os
import sys
from datetime import datetime, timezone

import numpy as np

from rfcommon import save_meta

HERE = os.path.dirname(os.path.abspath(__file__))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--fc", type=float, default=2.44e9, help="centre frequency in Hz (default 2.44e9)")
    ap.add_argument("--fs", type=float, default=10e6, help="sample rate in Hz (default 10e6)")
    ap.add_argument("--gain", type=float, default=40, help="RX gain in dB (default 40)")
    ap.add_argument("--secs", type=float, default=2.0, help="seconds to record (default 2)")
    ap.add_argument("--out", default=None, help="output .dat name (default rec_<time>.dat)")
    ap.add_argument("--sensor", default="sensor-1", help="sensor id written to the metadata")
    ap.add_argument("--force", action="store_true", help="overwrite an existing file")
    args = ap.parse_args()

    name = args.out or datetime.now().strftime("rec_%Y%m%d_%H%M%S.dat")
    out = os.path.abspath(os.path.join(HERE, name))
    if os.path.dirname(out) != HERE:
        sys.exit("Recordings must stay in this folder: " + HERE)
    if os.path.exists(out) and not args.force:
        sys.exit(f"{name} already exists. Pick another --out or add --force.")

    import uhd  # imported here so the other scripts work without a radio

    n = int(args.secs * args.fs)
    print(f"Recording {args.secs} s at {args.fc/1e9:.4f} GHz, {args.fs/1e6:g} MS/s, gain {args.gain} dB ...")
    usrp = uhd.usrp.MultiUSRP()
    usrp.set_rx_antenna("RX2", 0)
    start = datetime.now(timezone.utc)
    x = usrp.recv_num_samps(n, args.fc, args.fs, [0], args.gain)[0]
    x = x.astype(np.complex64)
    if len(x) < n:
        print(f"WARNING: got {len(x)} of {n} samples")

    x.tofile(out)
    save_meta(out, {
        "centre_freq_hz": args.fc,
        "sample_rate_hz": args.fs,
        "gain_db": args.gain,
        "start_utc": start.isoformat(),
        "start_utc_source": "laptop clock (approx., not GPS-synced)",
        "n_samples": int(len(x)),
        "duration_s": len(x) / args.fs,
        "sensor_id": args.sensor,
        "device": "B205mini",
        "antenna": "RX2",
    })
    peak = float(np.max(np.abs(x))) if len(x) else 0.0
    print(f"Saved {name} ({len(x):,} samples) + {os.path.basename(out)[:-4]}.json")
    print(f"Peak sample amplitude {peak:.3f} (close to 1.0 = too loud, lower --gain)")


if __name__ == "__main__":
    main()
