# detections.json — format v0.1 (RF side → backend / map)

One file per analysed recording, written by `classify.py` (or `run_all.py`,
which also copies the newest one to `detections.json`).
Example: `sample_detections.json` (fake drone + Bluetooth + Wi-Fi).

Metadata only: time, frequency, bandwidth, power, rhythm. No signal content is
decoded or stored.

## Top level

| field | type | meaning |
|---|---|---|
| `schema_version` | string | `"0.1"` |
| `generated_utc` | ISO 8601 | when the file was made |
| `sensor_id` | string | which sensor recorded it (`record.py --sensor`) |
| `recording` | object | `file`, `start_utc`, `centre_freq_hz`, `sample_rate_hz`, `gain_db` |
| `settings` | object | detector/classifier settings used (audit trail) |
| `drone_detected` | bool | true if any detection is `drone-like` |
| `detections` | list | see below, sorted: drone-like first, Wi-Fi last |

## Each detection

| field | type | meaning |
|---|---|---|
| `id` | string | `det-0001` … (unique within this file only) |
| `sensor_id` | string | same as top level |
| `label` | string | `drone-like`, `unknown`, `bluetooth-like`, `wifi-like` |
| `confidence` | 0–1 | how sure the rule is about the label |
| `reasons` | list of strings | plain-language reasons; show these to the dispatcher |
| `time_start_utc`, `time_end_utc` | ISO 8601 | first and last burst |
| `freq_low_hz`, `freq_high_hz`, `freq_center_hz` | int | frequency range covered (all hops together) |
| `bandwidth_hz` | int | typical width of ONE burst |
| `burst_count` | int | number of bursts in this group |
| `burst_duration_ms` | float | typical burst length |
| `period_ms` | float or null | repeat rhythm, if one was found |
| `hop_channels` | int or null | number of different frequencies seen |
| `peak_snr_db` | float | strongest burst, dB above noise (stronger ≈ closer) |
| `peak_power_db` | float | strongest burst, raw dB (relative, not calibrated) |
| `bearing_deg` | float or null | **null from RF side**; filled in by direction finding (0 = north, clockwise) |
| `bearing_source` | string or null | who filled the bearing, e.g. `"aoa-v1"` |
| `source_file` | string | recording it came from |
| `bursts` | list | **only for `drone-like`**: `t_utc` (µs), `t_offset_s`, `f_center_hz`, `duration_ms`, `snr_db` — for matching with angle measurements |

## Notes for the map / report

- Put only `drone-like` on the map by default; show `unknown` greyed out;
  `wifi-like` / `bluetooth-like` are background (count them in the report as
  "signals seen and dismissed", which supports the credibility score).
- Times come from the laptop clock (not GPS) unless a later version says so.
- One sensor alone gives no position; position needs bearings from 2+ sensors.
