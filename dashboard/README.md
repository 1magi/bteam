# Skywatch Console (WP5 frontend)

Web console for the passive RF drone detection system at KRITIS sites. It shows a sample
incident at the fictional substation "Umspannwerk Nord" (map: a real Berlin location, labelled
as a sample). Everything is local: no internet, no build step, no install.

## Run it

Pick one:

1. **Double-click `index.html`.** Opens in your browser and works offline.
2. **VS Code:** open this folder (File > Open Folder), install the extension "Live Server",
   right-click `index.html` > "Open with Live Server".
3. **Terminal** in this folder: `python -m http.server 8000`, then open http://localhost:8000

## What is on screen

| View | For whom | What it does |
|---|---|---|
| Guard | Security desk | Full-screen map while all is clear. When a threat appears, the threat card slides in: confirm (sends the police report) or dismiss, and cancel if it was classified wrongly |
| Report | Security desk | The German police report that was sent, or withdrawn |
| All sites | Head office | Status of every substation |
| Site admin | Security or IT lead | Nodes A to D, allow-list, zones P1 to P3, who gets alerts and reports |
| Evidence | Risk analysis | 12-week baseline, where drones come from, incident log with hash chain |

- **Zones:** P1 site (fence), P2 no-fly zone 100 m (§ 21h (3) No. 3 LuftVO), P3 approach area about 1 km.
  Power line corridors are drawn for orientation only.
- **Symbols:** APP-6 / MIL-STD-2525. Yellow = unknown, red = confirmed threat, blue = friendly, green = dismissed.
- **Colours:** ISA-101 style (grey when normal, colour only for alarms). Light by default, moon button for dark.
- **Cameras:** every node (A to D) has a PTZ thermal camera. It turns to the drone at P2, or earlier with
  "Turn to track". Auto picks the nearest camera; A to D pin one. The camera follows the drone only, never the pilot.
- **Notifications:** a threat slides in as a slim card at the top right (distance to the fence, speed,
  "Confirm and report"). The card changes colour P3 > P2 > P1. Tap it, or the drone, for the full detail view.
- **Sensor nodes:** click a node on the map for a small card with its live camera picture, signal and bearing.
- **Workflow:** open the card (counts as acknowledging, stops the pulsing) > "Confirm and report" (one click: marks
  it hostile, saves a camera still, sends the police report, prepares the BBK draft). It also works straight
  from the small card. Classified wrongly? "Cancel report" withdraws
  the report and opens the card again; "Cancel dismissal" does the same for a dismissal. Every step is logged.

## Replay controls (bottom bar)

Play or pause, drag the slider to jump, speed 1x / 4x / 10x, Restart resets everything.
Marks above the slider: yellow P3, orange P2, red P1, dark for guard actions. Point at a mark to see what
happened then; click it to keep it open and use "Replay from here".

**Suggested flow for the video (about 60 s at 4x):** Restart, let the drone approach (P3 card, bearing lines),
camera opens by itself at P2, tap the card, press "Confirm and report" while it is over the site,
open the report and scroll it, Back to map, then show All sites.

## Use the real site map

The map is drawn from OpenStreetMap data in `data/site.js`.

1. Download the area: either an Overpass export ("out geom", JSON, saved as `osm.json`) or the plain OpenStreetMap
   download `https://api.openstreetmap.org/api/0.6/map?bbox=west,south,east,north` (saved as `map.osm`), about 1.2 km around the substation.
2. In this folder run: `python tools/build_site_data.py map.osm` (or `osm.json`). The largest substation in the area becomes the fence;
   two yards side by side (for example 380 kV and 110 kV) are joined into one.
3. Reload the page. The name stays "Umspannwerk Nord", the place shows "Berlin, sample location".

`python tools/build_site_data.py --placeholder` brings back the fictional sample site.

## Aerial photo background

Layers → **Map / Aerial** switches between the drawn map and aerial photos.

- Source: official aerial photos of Berlin and Brandenburg (LGB, DOP20, 20 cm), open data. The browser loads them from the internet, so this is the only part that needs a connection.
- If the photos don't arrive within a few seconds (offline, firewall), the drawn map comes back and the Layers menu says why.
- With the real site loaded (step 2 above), the console starts on Aerial. With the sample site it starts on Map, because the drawn fence would not match the photo.

## Files

```
index.html            page structure
css/app.css           colours (light and dark), layout
js/core.js            site geometry, replay scenario, telemetry, state
js/symbols.js         APP-6 symbols as SVG
js/map.js             Leaflet map: zones, lines, nodes, track, bearing lines
js/camera.js          simulated PTZ thermal camera
js/panel.js           notification strip and threat detail view
js/views.js           report, all sites, site admin, evidence
js/main.js            theme, layers, camera window, event marks, routing, main loop
data/site.js          map data (generated)
tools/build_site_data.py  OSM export to data/site.js
vendor/               Leaflet 1.9.4 and fonts, so it runs offline
```

## Connecting the real backend later

The replay lives in `js/core.js`: `SW.scenario` (track, events) and `SW.telemetry(t)` (position,
altitude, speed, signal strength per node, bearings). A live version replaces these with data from
the FastAPI backend over a WebSocket, using the same fields, and the rest of the console stays as it is.

## Licences

Leaflet: BSD-2-Clause. Fonts (B612 and B612 Mono, by Airbus and Intactile): SIL Open Font License.
Map data: © OpenStreetMap contributors, ODbL. Sample data and a fictional site only.
Aerial photos: © GeoBasis-DE/LGB, dl-de/by-2-0 (Datenlizenz Deutschland, Namensnennung).
