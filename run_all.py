"""One command: recording -> bursts -> labelled detections (+ pictures).

    python run_all.py fake.dat
    python run_all.py drone1.dat --period-ms 14     # known drone rhythm
    python run_all.py --record --out drone1.dat     # record 2 s first, then analyse
    python run_all.py wifi.dat --thr 12             # extra args go to detect_bursts.py

Writes, next to each other (named after the recording):
  <name>_bursts.csv, <name>_detections.json, <name>_detected.png, <name>_classified.png
and copies the newest result to detections.json for the app.
"""
import argparse
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def run(*cmd):
    print(">", "python", " ".join(cmd), flush=True)
    r = subprocess.run([sys.executable, *cmd], cwd=HERE)
    if r.returncode != 0:
        sys.exit(f"Step failed: {cmd[0]}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("file", nargs="?", default=None, help="recording .dat (omit with --record)")
    ap.add_argument("--record", action="store_true", help="record from the B205mini first")
    ap.add_argument("--out", default=None, help="name for the new recording (with --record)")
    ap.add_argument("--secs", default=None, help="seconds to record (with --record)")
    ap.add_argument("--period-ms", default=None, help="known drone rhythm, passed to classify.py")
    ap.add_argument("--no-plot", action="store_true")
    args, detect_extra = ap.parse_known_args()

    f = args.file
    if args.record:
        cmd = ["record.py"]
        if args.out:
            cmd += ["--out", args.out]
        if args.secs:
            cmd += ["--secs", args.secs]
        before = set(os.listdir(HERE))
        run(*cmd)
        new = sorted(n for n in set(os.listdir(HERE)) - before if n.endswith(".dat"))
        f = args.out or (new[-1] if new else None)
    if not f:
        sys.exit("Give a recording, e.g.  python run_all.py fake.dat")

    base = os.path.splitext(os.path.basename(f))[0]
    plot = ["--no-plot"] if args.no_plot else []
    run("detect_bursts.py", f, "--out", f"{base}_bursts.csv", "--png", f"{base}_detected.png", *plot, *detect_extra)
    cls = ["classify.py", f"{base}_bursts.csv", "--out", f"{base}_detections.json", "--png", f"{base}_classified.png", *plot]
    if args.period_ms:
        cls += ["--period-ms", args.period_ms]
    run(*cls)
    shutil.copyfile(os.path.join(HERE, f"{base}_detections.json"), os.path.join(HERE, "detections.json"))
    print(f"Done. Latest result also copied to detections.json")


if __name__ == "__main__":
    main()
