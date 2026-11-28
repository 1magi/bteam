"""Delete raw recordings older than 30 days (privacy rule).

    python cleanup_recordings.py          # only LIST what would be deleted
    python cleanup_recordings.py --yes    # really delete

Deletes <name>.dat and its <name>.json from this folder. Results (CSV, JSON
detections, PNG) contain only metadata and are kept.
"""
import argparse
import os
import time

HERE = os.path.dirname(os.path.abspath(__file__))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--days", type=float, default=30)
    ap.add_argument("--yes", action="store_true", help="actually delete")
    args = ap.parse_args()

    cutoff = time.time() - args.days * 86400
    old = [n for n in sorted(os.listdir(HERE))
           if n.endswith(".dat") and os.path.getmtime(os.path.join(HERE, n)) < cutoff]
    if not old:
        print(f"No recordings older than {args.days:g} days.")
        return
    for n in old:
        side = os.path.splitext(n)[0] + ".json"
        print(("deleting " if args.yes else "would delete ") + n)
        if args.yes:
            os.remove(os.path.join(HERE, n))
            if os.path.exists(os.path.join(HERE, side)):
                os.remove(os.path.join(HERE, side))
    if not args.yes:
        print("Nothing deleted. Add --yes to delete.")


if __name__ == "__main__":
    main()
