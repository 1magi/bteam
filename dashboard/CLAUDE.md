# Skywatch Console: context for Claude

Frontend (work package WP5) of a hackathon project at EDTH Berlin: a passive RF sensor network that detects
drones near low-profile critical infrastructure (KRITIS) sites, locates drone and pilot, and helps the
security desk report to the police. Pitch on Sunday noon as a video replay, no live demo.
The owner is not a developer: explain changes in plain words and keep the code simple.

## How it runs
- Plain HTML, CSS and JavaScript. No build step, no npm, no framework. Open `index.html` directly.
- Must work offline: Leaflet 1.9.4 and the fonts are in `vendor/`. Do not add CDN links or web requests.
  One exception: the optional aerial photo layer (LGB Brandenburg DOP20 WMS, `SW.setBase` in `js/map.js`).
  It falls back to the drawn map when tiles fail and is the default only when `SITE_DATA.real_map` is set.
- The map is drawn from OpenStreetMap vector data in `data/site.js` (no map tiles).
  `python tools/build_site_data.py <file>` rebuilds it from an Overpass export ("out geom", JSON) or an OSM API
  download (`map.osm`, XML). Current data: a real 380/110 kV substation in Berlin (source files in
  `../source-data/`). The UI never names the real site; it is always "Umspannwerk Nord, Berlin, sample location".
- Everything hangs off one global `window.SW`. Script order in `index.html` matters:
  core, symbols, map, camera, panel, views, main.

## Files
- `js/core.js`: site geometry in local metres (x east, y north), replay scenario, `SW.telemetry(t)`, state `SW.S`.
  A real backend later replaces the scenario and telemetry with WebSocket data of the same shape.
- `js/map.js`: zones, power lines, nodes A to D, track, bearing lines, pilot, camera view cone, follow mode,
  node card (click a node: live mini camera view, signal, bearing, status).
- `js/camera.js`: simulated PTZ thermal camera drawn on a canvas.
- `js/panel.js`: notification strip (one small card per threat, top right) and the detail view that opens
  when the guard taps a card or the drone (acknowledge, confirm and report, dismiss, cancel).
- `js/views.js`: German police report, All sites, Site admin, Evidence.
- `js/main.js`: theme, layers, legend, camera window, replay bar with clickable event marks, routing
  (#guard, #report, #sites, #admin, #evidence), main loop.
- `css/app.css`: all colours as tokens, light (default) and dark (`[data-theme=dark]`).

## Decisions already made (keep them)
- UI language English. The police report is German.
- Look: ISA-101 high-performance HMI. Neutral greys, colour only for abnormal states. Light by default,
  dark mode via the moon button. A little tactical feel is fine, not military.
- Font: B612 (Airbus cockpit font) for all text and numbers, B612 Mono only for hash values. Its digits are
  all the same width. Its round brackets look almost square; that is the font's design.
- Threat symbols: APP-6 / MIL-STD-2525 (unknown yellow, hostile red, friend blue, neutral green).
- Ergonomics: DIN EN ISO 9241 and DIN EN ISO 11064 (alarm priorities, acknowledge separate from the decision,
  text at least 13 px, colour plus shape plus text).
- Zones: P1 site (fence), P2 no-fly zone 100 m (§ 21h (3) No. 3 LuftVO), P3 approach area about 1 km.
  Power line corridors are drawn for orientation only, no alarm.
- Four sensor nodes A to D, each with a PTZ camera. The camera turns to the drone at P2 or with "Turn to track".
  It follows the drone only, never the pilot (GDPR).
- Bearing lines from every node, solid to the drone and dashed to the pilot, ending exactly on the targets.
  Bearings are a strong blue; power line corridors a muted grey-blue, so the two never look alike.
- No right panel while all is clear: full-screen map with an "All clear" chip. A threat slides in as a slim card
  at the top right of the map (one card per threat, newest at the bottom of the list, colour follows P3/P2/P1).
  The camera window keeps the bottom right corner.
  The card shows distance to the fence, speed and "Confirm and report". Tapping it (or the drone) opens the
  detail view on the right and counts as acknowledging the alarm.
- No timeline inside the panel. The replay bar below the map has coloured marks; pointing at one shows what
  happened at that moment, a click keeps it open. Guard actions get dark marks.
- Calm look (Jacobo, 28 Nov): no coloured outlines around cards or the detail view; priority colour only in the
  header band. Regular weight for almost all text (B612 has only regular and bold, so 500/600 render as bold);
  bold only for the small P1/P2/P3 badge, the brand and the paper report. Values 16 to 17 px, not big headlines.
- The predicted fence hit point uses the mean velocity of the last 8 s, so it does not jump around.
- Clicking a sensor node opens a small card with its live camera picture and details.
- "Confirm and report" is one click: marks the threat hostile, saves a camera still, sends the police report.
  "Cancel report" withdraws it and reopens the card; "Cancel dismissal" undoes a dismissal. Everything is logged.
- Show the closest asset (for example "Transformer T1 · 40 m"), not coordinates.
- Detect and report only: metadata only, no jamming or takeover, raw data deleted after 30 days.
- The site is fictional ("Umspannwerk Nord") on a real Berlin location, always labelled as a sample.

## Working rules
- After a change, open `index.html` in the browser and check the guard view in light and dark mode,
  at full width and at phone width.
- Keep secrets (for example the push alert topic) out of the code.
