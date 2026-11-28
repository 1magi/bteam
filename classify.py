"""Label the bursts from detect_bursts.py as drone-like, wifi-like, bluetooth-like or unknown.

    python classify.py                    # reads bursts.csv, writes detections.json
    python classify.py --period-ms 14     # we know the drone's rhythm -> check only that
    python classify.py --no-plot

The rules, in plain words:
  * WIDE bursts (>= 3 MHz) look like Wi-Fi: Wi-Fi channels are 20 MHz wide.
  * NARROW bursts are sorted into families with the same length and width.
    A family looks like a DRONE control link when:
      - it has a steady rhythm (a burst every P ms, even if some are missing
        because the radio hopped outside the part of the band we can see),
      - it hops between several frequencies,
      - every burst has about the same length and width.
  * Bluetooth also hops in narrow bursts, but on a fixed 0.625 ms slot grid with
    short packets; families that fit that are labelled bluetooth-like.

Every detection gets a confidence (0-1) and a list of reasons a person can read.
Output: detections.json (format: see SCHEMA.md) and classified.png.
"""
import argparse
import csv
import json
import os
from datetime import datetime, timedelta, timezone

import numpy as np

SCHEMA_VERSION = "0.1"
BT_SLOT_MS = 0.625
COLOURS = {"drone-like": "red", "wifi-like": "orange", "bluetooth-like": "deepskyblue", "unknown": "yellow"}


def load_bursts(path):
    with open(path) as fh:
        rows = list(csv.DictReader(fh))
    for r in rows:
        for k, v in r.items():
            r[k] = float(v) if k not in ("burst_id", "cells") else int(v)
    return rows


def find_period(starts, tol, period_ms=None):
    """Best repeat period (s) for these start times, and how well it fits (0-1).

    Gaps between bursts should be whole multiples of the period (missing
    bursts just make a gap 2x, 3x ... longer). Score = share of gaps that fit,
    minus the share that would fit by pure chance, rescaled to 0..1.
    """
    gaps = np.diff(np.sort(starts))
    gaps = gaps[gaps > tol]
    if len(gaps) < 3:
        return None, 0.0, 0.0
    if period_ms:
        P = np.linspace(0.97, 1.03, 601) * period_ms / 1000
    else:
        P = np.arange(1e-3, 100e-3, 1e-5)
    k = np.round(gaps[None, :] / P[:, None])
    fit = (k >= 1) & (k <= 30) & (np.abs(gaps[None, :] - k * P[:, None]) < tol)
    frac = fit.mean(axis=1)
    chance = np.minimum(1.0, 2 * tol / P)
    score = np.clip((frac - chance) / (1 - chance + 1e-9), 0, 1)
    i = int(np.argmax(score))
    # refine: average the gaps that fit, divided by their multiple
    kk, ok = k[i], fit[i]
    best = float(np.sum(gaps[ok]) / np.sum(kk[ok])) if ok.any() else float(P[i])
    return best, float(score[i]), float(frac[i])


def families(narrow, dur_tol=0.25, bw_tol=0.4):
    """Group narrow bursts that have about the same duration and bandwidth."""
    fams = []
    for b in sorted(narrow, key=lambda r: r["duration_ms"]):
        for fam in fams:
            d = np.median([m["duration_ms"] for m in fam])
            w = np.median([m["bandwidth_hz"] for m in fam])
            if abs(b["duration_ms"] - d) <= dur_tol * d and abs(b["bandwidth_hz"] - w) <= bw_tol * w:
                fam.append(b)
                break
        else:
            fams.append([b])
    return fams


def cv(v):
    v = np.asarray(v, float)
    return float(np.std(v) / (np.mean(v) + 1e-12))


def judge_narrow(fam, cell_s, min_bursts, period_ms=None):
    n = len(fam)
    starts = np.array([b["t_start_s"] for b in fam])
    durs = [b["duration_ms"] for b in fam]
    bws = [b["bandwidth_hz"] for b in fam]
    chans = np.round(np.array([b["f_center_hz"] for b in fam]) / 0.5e6) * 0.5e6
    n_ch = len(np.unique(chans))
    tol = max(0.15e-3, 3 * cell_s)
    P, rhythm, frac = find_period(starts, tol, period_ms)

    reasons, stats = [], {}
    med_d, med_bw = float(np.median(durs)), float(np.median(bws))
    reasons.append(f"narrow: about {med_bw/1e6:.2f} MHz wide (Wi-Fi is 20 MHz)")

    if n < min_bursts:
        reasons.append(f"only {n} burst(s): too few to judge a rhythm")
        return "unknown", round(0.1 + 0.05 * n, 2), reasons, P, n_ch

    if P:
        if rhythm >= 0.5:
            reasons.append(f"steady rhythm: a burst every {P*1e3:.2f} ms ({frac*100:.0f}% of gaps fit)")
        else:
            reasons.append(f"no steady rhythm (best guess {P*1e3:.2f} ms fits only {frac*100:.0f}% of gaps)")
    hop = min(1.0, (n_ch - 1) / 4)
    reasons.append(f"hops over {n_ch} frequencies" if n_ch >= 3 else f"stays on {n_ch} frequency(ies), no hopping")
    c_d, c_bw = cv(durs), cv(bws)
    consist = 1 - min(1.0, (c_d + c_bw) / 2 / 0.3)
    reasons.append(f"burst length {med_d:.2f} ms, varies {c_d*100:.0f}%; width varies {c_bw*100:.0f}%"
                   + (" (consistent)" if consist > 0.6 else " (inconsistent)"))

    count_factor = min(1.0, n / 8)
    conf = (0.45 * rhythm + 0.30 * hop + 0.25 * consist) * count_factor

    # Bluetooth check: period on the 0.625 ms slot grid, short packets, ~1 MHz
    if P and P <= 3.75e-3 and med_d < 0.9 and med_bw < 1.6e6:
        m = P * 1e3 / BT_SLOT_MS
        if abs(m - round(m)) < 0.1:
            reasons.append(f"rhythm {P*1e3:.3f} ms matches Bluetooth's 0.625 ms slots and packets are short")
            return "bluetooth-like", round(min(0.95, 0.5 + 0.4 * rhythm), 2), reasons, P, n_ch

    if count_factor < 1:
        reasons.append(f"confidence reduced: only {n} bursts seen")
    steady = rhythm >= 0.5
    hops = n_ch >= 3
    told = bool(period_ms) and steady       # operator told us the rhythm and it matches
    if steady and not hops and not told:
        # A steady rhythm on one or two frequencies is typical of beacons and
        # IoT gadgets. Real drone control links hop. Cap the confidence.
        conf = min(conf, 0.45)
        reasons.append("steady but not hopping: more like a beacon or fixed-channel gadget than a drone")
    if told and not hops:
        reasons.append(f"rhythm matches the known drone rhythm {period_ms} ms (given with --period-ms)")
        conf = max(conf, 0.6)
    label = "drone-like" if conf >= 0.6 and steady and (hops or told) else "unknown"
    return label, round(conf, 2), reasons, P, n_ch


def judge_wide(group, cell_s):
    bws = [b["bandwidth_hz"] for b in group]
    med_bw = float(np.median(bws))
    starts = np.array([b["t_start_s"] for b in group])
    _, rhythm, _ = find_period(starts, max(0.15e-3, 3 * cell_s))
    reasons = [f"wide: about {med_bw/1e6:.1f} MHz (limited by our view), like a Wi-Fi channel"]
    reasons.append("irregular timing, like normal Wi-Fi traffic" if rhythm < 0.5
                   else "partly regular timing (Wi-Fi beacons repeat every 102.4 ms)")
    reasons.append(f"{len(group)} bursts, lengths {min(b['duration_ms'] for b in group):.2f}-"
                   f"{max(b['duration_ms'] for b in group):.2f} ms")
    conf = 0.9 if med_bw >= 6e6 else 0.7
    return "wifi-like", conf, reasons


def iso(start, t, spec="milliseconds"):
    return (start + timedelta(seconds=float(t))).isoformat(timespec=spec)


def build_detection(det_id, label, conf, reasons, group, start, sensor_id, src,
                    period=None, n_ch=None, include_bursts=False):
    f_lo = min(b["f_low_hz"] for b in group)
    f_hi = max(b["f_high_hz"] for b in group)
    t0 = min(b["t_start_s"] for b in group)
    t1 = max(b["t_end_s"] for b in group)
    d = {
        "id": det_id,
        "sensor_id": sensor_id,
        "label": label,
        "confidence": conf,
        "reasons": reasons,
        "time_start_utc": iso(start, t0),
        "time_end_utc": iso(start, t1),
        "freq_low_hz": int(f_lo),
        "freq_high_hz": int(f_hi),
        "freq_center_hz": int((f_lo + f_hi) / 2),
        "bandwidth_hz": int(np.median([b["bandwidth_hz"] for b in group])),
        "burst_count": len(group),
        "burst_duration_ms": round(float(np.median([b["duration_ms"] for b in group])), 3),
        "period_ms": round(period * 1e3, 3) if period else None,
        "hop_channels": n_ch,
        "peak_snr_db": round(max(b["peak_snr_db"] for b in group), 1),
        "peak_power_db": round(max(b["peak_power_db"] for b in group), 1),
        "bearing_deg": None,          # filled in by the direction-finding step
        "bearing_source": None,
        "source_file": src,
    }
    if include_bursts:
        d["bursts"] = [{"t_utc": iso(start, b["t_start_s"], "microseconds"), "t_offset_s": b["t_start_s"],
                        "f_center_hz": int(b["f_center_hz"]), "duration_ms": b["duration_ms"],
                        "snr_db": b["peak_snr_db"]} for b in sorted(group, key=lambda r: r["t_start_s"])]
    return d


def classify(bursts, info, narrow_hz=3e6, min_bursts=5, period_ms=None):
    meta = info.get("meta", {})
    cell_s = info.get("settings", {}).get("cell_s", 25.6e-6)
    start = datetime.fromisoformat(meta.get("start_utc") or "1970-01-01T00:00:00+00:00")
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    sensor = meta.get("sensor_id", "sensor-1")
    src = os.path.basename(info.get("recording", "?"))

    narrow = [b for b in bursts if b["bandwidth_hz"] < narrow_hz]
    wide = [b for b in bursts if b["bandwidth_hz"] >= narrow_hz]
    out, burst_label = [], {}

    fams = sorted(families(narrow), key=len, reverse=True)
    leftovers = []
    for fam in fams:
        if len(fam) < min_bursts:
            leftovers += fam
            continue
        label, conf, reasons, P, n_ch = judge_narrow(fam, cell_s, min_bursts, period_ms)
        out.append(build_detection(f"det-{len(out)+1:04d}", label, conf, reasons, fam, start, sensor, src,
                                   P, n_ch, include_bursts=(label == "drone-like")))
        for b in fam:
            burst_label[b["burst_id"]] = label
    if leftovers:
        label, conf, reasons, P, n_ch = judge_narrow(leftovers, cell_s, 10 ** 9)
        reasons[-1] = f"{len(leftovers)} scattered narrow burst(s) that do not form a repeating family"
        out.append(build_detection(f"det-{len(out)+1:04d}", "unknown", 0.1, reasons, leftovers,
                                   start, sensor, src, None, n_ch))
        for b in leftovers:
            burst_label[b["burst_id"]] = "unknown"

    # Wide bursts: one detection per ~5 MHz of centre frequency
    groups = {}
    for b in wide:
        groups.setdefault(round(b["f_center_hz"] / 5e6), []).append(b)
    for g in groups.values():
        label, conf, reasons = judge_wide(g, cell_s)
        out.append(build_detection(f"det-{len(out)+1:04d}", label, conf, reasons, g, start, sensor, src))
        for b in g:
            burst_label[b["burst_id"]] = label

    order = {"drone-like": 0, "unknown": 1, "bluetooth-like": 2, "wifi-like": 3}
    out.sort(key=lambda d: (order[d["label"]], -d["confidence"]))
    for i, d in enumerate(out):
        d["id"] = f"det-{i+1:04d}"
    return out, burst_label


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("bursts", nargs="?", default="bursts.csv")
    ap.add_argument("--period-ms", type=float, default=None, help="known drone rhythm in ms (checks only near it)")
    ap.add_argument("--narrow-mhz", type=float, default=3.0, help="narrower than this = narrow burst (default 3)")
    ap.add_argument("--min-bursts", type=int, default=5, help="bursts needed to judge a rhythm (default 5)")
    ap.add_argument("--out", default="detections.json")
    ap.add_argument("--png", default="classified.png")
    ap.add_argument("--zoom", default=None, help="zoom the picture only, e.g. 0.5,0.6")
    ap.add_argument("--no-plot", action="store_true")
    args = ap.parse_args()

    bursts = load_bursts(args.bursts)
    info_path = os.path.splitext(args.bursts)[0] + "_info.json"
    info = json.load(open(info_path)) if os.path.exists(info_path) else {}
    dets, burst_label = classify(bursts, info, args.narrow_mhz * 1e6, args.min_bursts, args.period_ms)

    meta = info.get("meta", {})
    doc = {
        "schema_version": SCHEMA_VERSION,
        "generated_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "sensor_id": meta.get("sensor_id", "sensor-1"),
        "recording": {
            "file": os.path.basename(info.get("recording", "?")),
            "start_utc": meta.get("start_utc"),
            "centre_freq_hz": meta.get("centre_freq_hz"),
            "sample_rate_hz": meta.get("sample_rate_hz"),
            "gain_db": meta.get("gain_db"),
        },
        "settings": {**info.get("settings", {}), "narrow_mhz": args.narrow_mhz,
                     "min_bursts": args.min_bursts, "period_ms": args.period_ms},
        "drone_detected": any(d["label"] == "drone-like" for d in dets),
        "detections": dets,
    }
    with open(args.out, "w") as fh:
        json.dump(doc, fh, indent=2)

    print(f"{len(bursts)} bursts -> {len(dets)} detections -> {args.out}")
    for d in dets:
        extra = f", every {d['period_ms']} ms" if d["period_ms"] and d["label"] != "wifi-like" else ""
        print(f"  {d['id']}  {d['label']:<15} conf {d['confidence']:.2f}  "
              f"{d['burst_count']:>4} bursts, {d['freq_center_hz']/1e9:.4f} GHz{extra}")
        for r in d["reasons"]:
            print(f"      - {r}")
    print("DRONE-LIKE SIGNAL FOUND" if doc["drone_detected"] else "No drone-like signal.")

    rec = info.get("recording")
    if not args.no_plot and rec and os.path.exists(rec):
        from rfcommon import load_iq, parse_zoom, plot_boxes, spectrogram_db
        fs, fc = meta["sample_rate_hz"], meta["centre_freq_hz"]
        nfft = info.get("settings", {}).get("nfft", 256)
        f, t, S = spectrogram_db(load_iq(rec), fs, nfft=nfft)
        boxes = [(b["t_start_s"], b["t_end_s"], b["f_low_hz"] - fc, b["f_high_hz"] - fc,
                  COLOURS[burst_label.get(b["burst_id"], "unknown")]) for b in bursts]
        used = {burst_label.get(b["burst_id"], "unknown") for b in bursts}
        plot_boxes(f, t, S, boxes, args.png, title=f"{os.path.basename(rec)}: classified",
                   zoom=parse_zoom(args.zoom), fc=fc, legend={k: v for k, v in COLOURS.items() if k in used})
        print("Saved", args.png)


if __name__ == "__main__":
    main()
