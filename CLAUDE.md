# Project context: passive RF drone detection (EDTH Berlin hackathon, 27-29 Nov 2026)

## What the team is building
A low-cost network of passive radio sensors (Ettus B205mini SDRs) that protects
critical infrastructure (KRITIS sites such as water works, substations, data
centres). The system detects a drone's control signal, works out where it is,
and produces an incident report.

Pipeline: RF capture -> detect/classify -> locate -> incident report + dashboard.
The hackathon challenge is "Urban Drone Incident Reporting System" (dispatcher
view, grouping of reports, credibility score with reasoning, audit trail,
privacy by design). Our twist: reports come from sensors, not only from citizens.

Demo: 3 minutes, a replay of a recorded outdoor test (a HackRF plays the
"drone"), shown on a live map with a pre-filled 24-hour KRITIS incident report
(PDF). No real government connection.

## My part (the person using this file)
RF-signal side: read raw samples, detect bursts, classify them as drone-like or
Wi-Fi-like, and output a labelled list that the app team can put on the map.
Another teammate handles direction finding (angle of arrival) and clock sync.
Another handles the FastAPI backend, Leaflet dashboard and PDF reports.

## Hard rules (legal and safety)
- Passive listening only. Never write code that transmits, jams or interferes.
  The HackRF (the fake drone) is operated by a teammate, not by this code.
- Metadata only: log time, frequency, bandwidth, power, bearing. Never decode
  or store the content of other people's transmissions.
- Raw recordings are deleted after 30 days. Keep recordings in this folder only.
- Detect and report only. No counter-drone actions.

## Environment
- Windows laptop. Python comes from radioconda: start `claude` from the
  "radioconda Prompt" (not plain PowerShell) so `python` and `uhd` resolve.
- Radio: Ettus B205mini over USB 3 (WinUSB driver installed; firmware images
  downloaded with `uhd_images_downloader`). One RX channel, one TX channel.
  Check it with `uhd_find_devices`.
- Python packages in use: numpy, scipy, matplotlib, uhd (Python bindings).
- Do not change the radio's gain, frequency or sample rate defaults without
  saying so. Keep the antenna on the RX port when recording.

## Files in this folder (rebuilt 28 Nov 2026)
Every recording `name.dat` has a sidecar `name.json` (centre freq, sample
rate, gain, start time, sensor id); the scripts read it, so `--fs/--fc` are
only needed for old files without one (defaults 10 MS/s, 2.44 GHz).
- `record.py`: RX-only capture from the B205mini (RX2), defaults 2.44 GHz,
  10 MS/s, 40 dB, 2 s -> `rec_<time>.dat` + `.json`. `--out`, `--fs`, `--fc`,
  `--gain`, `--secs`, `--sensor`. Refuses to overwrite without `--force`.
- `plot.py`: plain spectrogram -> `<name>_spectrogram.png`. `--zoom a,b`.
- `detect_bursts.py`: spectrogram (256-pt FFT = 39 kHz x 25.6 us cells),
  per-frequency noise floor, threshold `--thr` (9 dB), glue blobs, merge split
  Wi-Fi pieces. Writes `bursts.csv`, `bursts_info.json` (settings, audit
  trail), `detected.png`. `--min-cells`, `--min-peak`, `--zoom`.
- `classify.py`: wide (>= 3 MHz) -> wifi-like. Narrow bursts grouped into
  families (same length/width); per family: rhythm (gaps = whole multiples of
  a period), hopping (# channels), consistency. drone-like needs steady rhythm
  AND >= 3 hop channels (or `--period-ms` given and matching). Rhythm on the
  1.25/0.625 ms grid + short packets -> bluetooth-like. Writes
  `detections.json` + `classified.png` (red drone, orange Wi-Fi, blue BT).
- `run_all.py`: one command: `python run_all.py file.dat` (or `--record`).
  Outputs `<name>_bursts.csv`, `<name>_detections.json`, PNGs; copies newest to
  `detections.json`.
- `make_fake.py`: fake recordings (`--no-drone`, `--bluetooth`, `--period-ms`,
  `--burst-ms`, `--drone-snr`, `--seed`); true values in the `.json` "truth".
- `cleanup_recordings.py`: lists / deletes (`--yes`) .dat older than 30 days.
- `rfcommon.py`: shared loading, spectrogram, box plotting.
- `SCHEMA.md`: detections.json format for the app team;
  `sample_detections.json` is an example.

## Status
- All scripts rebuilt and tested: fake drone (9/14/20/25 ms) found at
  conf ~0.99 down to 0 dB SNR; Wi-Fi-only and Bluetooth fakes give no drone.
- Real recordings `wifi.dat` and `live_test1.dat` (28 Nov, indoors): no drone,
  correctly. They contain a BLE-like hopper (2.5 ms rhythm, 0.13 ms packets) and
  a non-hopping 10 ms beacon; both were near-false-alarms that drove the
  bluetooth and "must hop" rules.
- Not done yet: HackRF "drone" recording (need its frequency, bandwidth,
  hopping, rhythm); send SCHEMA.md to the app teammate; fingerprinting descoped.

## Known limits
- Bluetooth also hops in narrow bursts on a regular rhythm, so the drone rule
  can mistake it for a drone. The bluetooth-like rule (1.25 ms grid, short
  packets, period <= 3.75 ms) handles the cases seen so far; a real drone
  recording (rhythm, burst length) is still the real fix.
- A drone burst that overlaps a Wi-Fi burst in time is merged into it and lost.
- Only hops inside our 10 MHz window are seen, so we see ~1 in 8 drone bursts.
- A B205mini sees only about 20-30 MHz at once; the 2.4 GHz band is about 83 MHz.
- Over USB, high sample rates can overflow (lots of `O` in the output): lower
  the rate to 5e6.

## How to work with me
- Explain things simply; I have not done RF before.
- Show the command to run and what the output should look like.
- Prefer small scripts that run in the radioconda Prompt. Test on `fake.dat`
  first, then on a real recording.
- When something fails, ask for the exact error text before guessing.