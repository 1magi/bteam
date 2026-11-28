/* Leaflet map: OSM base drawn as vectors (works offline) or an aerial photo (needs internet),
   zones, power line corridors, sensor nodes with cameras, live track, bearing lines, pilot, camera field of view. */
(function (SW) {
 const { site, scenario: sc, S } = SW;
 let map, base, stat, dyn, pal = {}, corridors = [], roadLayers = [];
 const LL = SW.toLL;
 const canvas = L.canvas({ padding: .5 });
 // colours come from css/app.css, read on the map element so the aerial photo can swap them
 const readPal = () => { const cs = getComputedStyle(document.getElementById('map')); ['--m-land', '--m-water', '--m-wood', '--m-grass', '--m-res', '--m-ind', '--m-farm', '--m-bld', '--m-bld-line', '--m-road', '--m-road-case', '--m-pline', '--m-corr', '--m-site', '--m-site-line', '--m-equip', '--m-zone3', '--m-text', '--m-accent', '--m-bearing', '--m-corridor', '--p1', '--p2', '--p3', '--ink', '--soft', '--ok'].forEach(k => pal[k.replace(/^--(m-)?/, '')] = cs.getPropertyValue(k).trim()); SW.pal = pal };
 const aerialOn = () => S.base === 'aerial';
 const ROAD_W = { motorway: 9, trunk: 8, primary: 7, secondary: 6, tertiary: 5, unclassified: 4, residential: 4, living_street: 3.5, service: 2.6, track: 1.4, path: 1.2, footway: 1.2, cycleway: 1.2 };
 const RANK = Object.keys(ROAD_W).reverse();
 const zf = () => Math.min(3, Math.max(.35, Math.pow(2, map.getZoom() - 16)));
 const mpp = () => 156543.03 * Math.cos(LL([0, 0])[0] * SW.D2R) / Math.pow(2, map.getZoom());

 SW.initMap = function () {
  readPal();
  map = SW.map = L.map('map', { zoomSnap: .25, zoomDelta: .5, minZoom: 12.5, maxZoom: 19, attributionControl: true });
  map.attributionControl.setPrefix(false).addAttribution('Map data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors');
  [['zones', 410], ['site', 420], ['plines', 430], ['tracks', 450], ['dynmark', 640]].forEach(([n, z]) => map.createPane(n).style.zIndex = z);
  base = L.layerGroup().addTo(map); stat = L.layerGroup().addTo(map); dyn = L.layerGroup().addTo(map);
  drawBase(); drawStatic(); initDyn();
  SW.homeBounds = L.latLngBounds(SW.buffer(site.fence, 430).map(LL));
  map.fitBounds(SW.homeBounds, { padding: [10, 10] });
  map.on('dragstart', () => { if (!S.layers.follow) return; S.layers.follow = false; const cb = document.querySelector('[data-layer=follow]'); if (cb) cb.checked = false });
  map.on('zoomend', () => { const k = zf(); roadLayers.forEach(([l, w, c]) => l.setStyle({ weight: c ? w * k + 2 : w * k })); corridors.forEach(l => l.setStyle({ weight: 100 / mpp() })) });
  map.on('popupclose', e => { if (e.popup === nodePop) { nodePop = null; nodeId = null; nodeEl = null } });
  SW.mapReady = true;
 };
 const friendTower = () => site.towers.slice().sort((a, b) => Math.abs(Math.hypot(a[0], a[1]) - 450) - Math.abs(Math.hypot(b[0], b[1]) - 450))[0] || [-450, 0];
 SW.restyleMap = () => { readPal(); drawBase(); drawStatic(); SW.updateMap(true) };
 SW.invalidateMap = () => map && map.invalidateSize();

 // ---------- background: drawn map (offline) or aerial photo ----------
 // Aerial photos: LGB Brandenburg DOP20, 20 cm, covers Berlin and Brandenburg, open data (dl-de/by-2-0).
 // The browser loads them straight from the internet. If they don't arrive, the drawn map comes back.
 const AERIAL = { url: 'https://isk.geobasis-bb.de/mapproxy/dop20c/service/wms', layers: 'bebb_dop20c',
  credit: 'Aerial photo © <a href="https://geobasis-bb.de">GeoBasis-DE/LGB</a>, dl-de/by-2-0' };
 let aerial = null, aTimer = 0, aLoaded = 0, aFailed = 0;
 SW.setBase = function (mode) {
  S.base = mode; document.documentElement.dataset.base = mode;
  clearTimeout(aTimer);
  if (mode === 'aerial') {
   if (!aerial) {
    aerial = L.tileLayer.wms(AERIAL.url, { layers: AERIAL.layers, format: 'image/jpeg', version: '1.3.0', tileSize: 512, detectRetina: true, maxZoom: 19, className: 'aerial-tiles', attribution: AERIAL.credit });
    aerial.on('tileload', () => aLoaded++);
    aerial.on('tileerror', () => { if (++aFailed >= 3 && !aLoaded) giveUp() });
   }
   aLoaded = 0; aFailed = 0;
   if (!map.hasLayer(aerial)) aerial.addTo(map);
   aTimer = setTimeout(() => { if (aerialOn() && !aLoaded) giveUp() }, 12000);
  } else if (aerial && map.hasLayer(aerial)) map.removeLayer(aerial);
  readPal(); drawBase(); drawStatic(); SW.updateMap(true);
  if (SW.onBase) SW.onBase(mode, false);
 };
 function giveUp() { SW.setBase('map'); if (SW.onBase) SW.onBase('map', true) }

 function drawBase() {
  base.clearLayers(); roadLayers = [];
  const D = window.SITE_DATA, k = zf(), A = aerialOn(), f = A ? .55 : 1; // on the photo only thin roads and names
  const AF = { farmland: 'farm', residential: 'res', industrial: 'ind', grass: 'grass', wood: 'wood', water: 'water' };
  if (!A) ['farmland', 'residential', 'industrial', 'grass', 'wood', 'water'].forEach(kind => D.areas.filter(a => a.kind === kind).forEach(a =>
   L.polygon(a.coords, { renderer: canvas, stroke: false, fillColor: pal[AF[kind]] || pal.grass, fillOpacity: 1, interactive: false }).addTo(base)));
  if (!A) (D.waterways || []).forEach(w => L.polyline(w.coords, { renderer: canvas, color: pal.water, weight: w.kind === 'river' ? 8 : 2.5, interactive: false }).addTo(base));
  if (!A) D.buildings.forEach(b => L.polygon(b, { renderer: canvas, color: pal['bld-line'], weight: .8, fillColor: pal.bld, fillOpacity: 1, interactive: false }).addTo(base));
  const roads = D.roads.slice().sort((a, b) => RANK.indexOf(a.kind) - RANK.indexOf(b.kind));
  roads.forEach(r => { const w = (ROAD_W[r.kind] || 2) * f; if (w >= 2.5 * f) { const l = L.polyline(r.coords, { renderer: canvas, color: pal['road-case'], weight: w * k + 2, interactive: false, lineCap: 'round' }).addTo(base); roadLayers.push([l, w, 1]) } });
  roads.forEach(r => { const w = (ROAD_W[r.kind] || 2) * f, minor = w < 2.5 * f; if (A && minor) return; const l = L.polyline(r.coords, { renderer: canvas, color: minor ? pal['road-case'] : pal.road, weight: w * k, dashArray: minor ? '3 4' : null, interactive: false, lineCap: 'round' }).addTo(base); roadLayers.push([l, w, 0]) });
  // a few road names
  const ft = friendTower(), named = {}; D.roads.forEach(r => { if (!r.name || (ROAD_W[r.kind] || 0) < 4) return; const mid = SW.toXY(r.coords[Math.floor(r.coords.length / 2)]); if (Math.hypot(mid[0] - sc.pilot[0], mid[1] - sc.pilot[1]) < 140 || Math.hypot(mid[0] - ft[0], mid[1] - ft[1]) < 280) return; const len = r.coords.length; if (!named[r.name] || len > named[r.name].coords.length) named[r.name] = r });
  Object.values(named).sort((a, b) => (ROAD_W[b.kind] - ROAD_W[a.kind]) || b.coords.length - a.coords.length).slice(0, 7).forEach(r => {
   const m = r.coords[Math.floor(r.coords.length / 2)];
   L.marker(m, { interactive: false, icon: L.divIcon({ className: 'rlabel', html: SW.esc(r.name), iconSize: null }) }).addTo(base);
  });
 }

 function drawStatic() {
  stat.clearLayers(); corridors = [];
  // power line corridors (visual) and lines
  const A = aerialOn();
  if (S.layers.corridors) site.corridors.forEach(c => corridors.push(L.polyline(c.map(LL), { pane: 'plines', color: pal.corridor, opacity: A ? .22 : .3, weight: 100 / mpp(), lineCap: 'butt', interactive: false }).addTo(stat)));
  // on the photo the short wires and portals inside the yard are visible already: draw only the overhead lines
  site.lines.forEach(l => { if (!A || l.len >= 150) L.polyline(l.ll, { pane: 'plines', color: pal['pline'], weight: l.kv >= 220 ? 2.6 : 1.8, interactive: false }).addTo(stat) });
  site.towers.filter(t => !A || SW.polyDist(t[0], t[1], site.fence) > 0).forEach(t => L.circleMarker(LL(t), { pane: 'plines', radius: 2.6, color: pal['pline'], weight: 1, fillColor: pal.land, fillOpacity: 1, interactive: false }).addTo(stat));
  // zones
  if (S.layers.zones) {
   L.polygon(site.zoneP3.map(LL), { pane: 'zones', color: pal['zone3'], weight: 1.5, dashArray: '2 6', fill: false, interactive: false }).addTo(stat);
   L.polygon(site.zoneP2.map(LL), { pane: 'zones', color: pal.p2, weight: 2, dashArray: '8 6', fillColor: pal.p2, fillOpacity: .06, interactive: false }).addTo(stat);
  }
  // site
  L.polygon(site.fence.map(LL), { pane: 'site', color: pal['site-line'], weight: A ? 2.5 : 2, fillColor: pal.site, fillOpacity: A ? .1 : .9, interactive: false }).addTo(stat);
  if (!A) site.equipment.forEach(e => { // the photo shows the real equipment
   if (e.point) L.circleMarker(e.point, { pane: 'site', radius: 4, color: pal['site-line'], weight: 1, fillColor: pal.equip, fillOpacity: 1, interactive: false }).addTo(stat);
   else if (e.kind === 'busbar' || e.kind === 'bay') L.polyline(e.ll, { pane: 'site', color: pal.equip, weight: 1.6, interactive: false }).addTo(stat);
   else L.polygon(e.ll, { pane: 'site', color: pal['site-line'], weight: 1, fillColor: pal.equip, fillOpacity: 1, interactive: false }).addTo(stat);
  });
  // labels
  const top = P => P.reduce((b, p) => p[1] > b[1] ? p : b, P[0]);
  const xs = site.fence.map(p => p[0]), topMid = [(Math.min(...xs) + Math.max(...xs)) / 2, Math.max(...site.fence.map(p => p[1]))];
  const lab = (p, html, cls, color) => L.marker(LL(p), { pane: 'dynmark', interactive: false, icon: L.divIcon({ className: cls, html: `<span style="color:${color};position:relative;left:-50%;top:-18px">${html}</span>`, iconSize: [0, 0] }) }).addTo(stat);
  L.marker(LL(topMid), { pane: 'dynmark', interactive: false, icon: L.divIcon({ className: 'nlabel', html: `<span style="position:relative;left:-50%;top:-34px">${SW.esc(site.name)}</span>`, iconSize: [0, 0] }) }).addTo(stat);
  if (S.layers.zones) { lab(top(site.zoneP2), 'P2 · No-fly zone 100 m', 'zlabel', A ? '#F5B04A' : pal.p2); lab(top(site.zoneP3), 'P3 · Approach area 1 km', 'zlabel', A ? pal.zone3 : pal.soft) }
  // nodes with cameras
  SW.nodeMarkers = {};
  site.nodes.forEach(n => {
   const m = L.marker(n.ll, { pane: 'dynmark', interactive: true, keyboard: true, title: `Node ${n.id}: sensor and camera`, alt: `Node ${n.id}`, icon: L.divIcon({ className: 'sym nodebtn', html: nodeSvg(n.id, false), iconSize: [64, 30], iconAnchor: [12, 15] }) }).addTo(stat);
   m.on('click', () => SW.openNode(n.id));
   SW.nodeMarkers[n.id] = m;
  });
 }
 const nodeSvg = (id, camOn) => SW.svg(64, 30, SW.landSym('friend', 10, SW.gSensor) + SW.camGlyph(18, 6, 6, camOn) + `<text x="27" y="-3" font-family="${SW.F.text}" font-size="13" font-weight="700" fill="var(--m-text)" stroke="var(--m-halo)" stroke-width="3" paint-order="stroke">${id}</text>`, '-12 -15 64 30');

 // ---------- dynamic ----------
 let trail, pred, etaMk, droneMk, pilotMk, friendMk, fov, bLines = {}, lastId = '', lastCamNode = '';
 function initDyn() {
  trail = L.polyline([], { pane: 'tracks', weight: 2.5, opacity: .7, interactive: false }).addTo(dyn);
  pred = L.polyline([], { pane: 'tracks', weight: 2, dashArray: '4 6', opacity: .8, interactive: false }).addTo(dyn);
  fov = L.polygon([], { pane: 'tracks', stroke: false, fillOpacity: .12, interactive: false }).addTo(dyn);
  site.nodes.forEach(n => bLines[n.id] = [L.polyline([], { pane: 'tracks', weight: 1.3, opacity: .75, interactive: false }).addTo(dyn), L.polyline([], { pane: 'tracks', weight: 1.1, dashArray: '2 5', opacity: .65, interactive: false }).addTo(dyn)]);
  const ic = (w, h, ax, ay) => L.divIcon({ className: 'sym', html: '', iconSize: [w, h], iconAnchor: [ax, ay] });
  etaMk = L.marker([0, 0], { pane: 'dynmark', interactive: false, icon: ic(120, 24, 7, 7) });
  droneMk = L.marker([0, 0], { pane: 'dynmark', interactive: true, keyboard: false, icon: L.divIcon({ className: 'sym dronebtn', html: '', iconSize: [200, 110], iconAnchor: [100, 55] }) });
  droneMk.on('click', () => SW.openDetail(sc.id));
  pilotMk = L.marker([0, 0], { pane: 'dynmark', interactive: false, icon: ic(200, 40, 16, 20) });
  friendMk = L.marker([0, 0], { pane: 'dynmark', interactive: false, icon: ic(220, 40, 110, 20) }).addTo(dyn);
 }
 const show = (layer, on) => { if (on && !dyn.hasLayer(layer)) layer.addTo(dyn); if (!on && dyn.hasLayer(layer)) dyn.removeLayer(layer) };
 SW.identity = () => S.decision === 'dismissed' ? 'neutral' : (S.decision === 'confirmed' || S.decision === 'sent' || S.decision === 'reporting') ? 'hostile' : 'unknown';
 const idCol = id => id === 'hostile' ? pal.p1 : id === 'neutral' ? pal.ok : id === 'unknown' ? (aerialOn() ? '#F2D21B' : '#b39a00') : pal.accent;

 // keep the track in view: zoom out to show the approach, zoom in when it reaches the no-fly zone
 let fitMode = '', flying = false;
 SW.resetView = () => { fitMode = ''; map.fitBounds(SW.homeBounds, { padding: [10, 10] }) };
 function follow(tm) {
  const here = LL(tm.p), mode = tm.prio <= 2 ? 'near' : 'far';
  if (flying || (mode === fitMode && map.getBounds().pad(-.1).contains(here))) return;
  const pts = (mode === 'near' ? site.zoneP2 : site.fence).map(LL).concat([here]);
  if (mode === 'far' && tm.pilotVisible) pts.push(LL(sc.pilot));
  fitMode = mode; flying = true;
  const lg = document.getElementById('legendbox'), cm = document.getElementById('cam'), sz = map.getSize();
  const nt = document.getElementById('notes'), right = nt && nt.offsetWidth && sz.x > 800 ? nt.offsetWidth + 30 : 50;
  const left = lg && lg.open && sz.x > 700 ? lg.offsetWidth + 30 : 50, bottom = cm && cm.dataset.state === 'normal' && sz.y > 500 ? cm.offsetHeight + 40 : 50;
  map.flyToBounds(L.latLngBounds(pts), { paddingTopLeft: [left, 50], paddingBottomRight: [right, bottom], maxZoom: 17.5, duration: .9 });
  map.once('moveend', () => flying = false);
 }
 SW.updateMap = function (force) {
  if (!map) return;
  const t = S.t, tm = SW.telemetry(t), detected = t >= sc.tDet, live = detected && tm.live, id = SW.identity(), col = idCol(id);
  if (live && S.layers.follow && map.getSize().x > 0) follow(tm);
  // friendly allow-listed drone orbiting a pylon west of the site
  const ft = friendTower();
  const fa = t / 9, fp = [ft[0] + 45 * Math.cos(fa), ft[1] + 45 * Math.sin(fa)];
  show(friendMk, S.layers.friendly);
  friendMk.setLatLng(LL(fp)); setHtml(friendMk, SW.svg(220, 40, SW.airSym('friend', 12) + `<text x="-18" y="5" text-anchor="end" class="tl" font-family="${SW.F.text}" font-size="12.5" fill="var(--m-text)" stroke="var(--m-halo)" stroke-width="3" paint-order="stroke">UW-01 · allow-listed</text>`, '-110 -20 220 40'), 'f');
  // track
  show(trail, detected && S.layers.trail);
  if (detected) { const pts = []; for (let u = sc.tDet; u <= Math.min(t, sc.LOST); u += 1) pts.push(LL(sc.pos(u))); pts.push(LL(tm.p)); trail.setLatLngs(pts); trail.setStyle({ color: col }) }
  // predicted path to the fence
  const pr = live && id !== 'neutral' && S.layers.predicted;
  show(pred, pr); show(etaMk, pr && tm.eta > 0);
  if (pr) {
   // predicted path and fence hit point from the smoothed (moving mean) velocity, so they don't jump
   const L2 = Math.min(60, tm.eta ? tm.eta + 12 : 45); pred.setLatLngs([LL(tm.p), LL([tm.p[0] + tm.vm[0] * L2, tm.p[1] + tm.vm[1] * L2])]); pred.setStyle({ color: col });
   if (tm.eta > 0 && tm.hit) { etaMk.setLatLng(LL(tm.hit)); setHtml(etaMk, SW.svg(120, 24, `<circle cx="0" cy="0" r="5.5" fill="none" stroke="${col}" stroke-width="2"/><text x="10" y="17" font-family="${SW.F.mono}" font-size="12.5" fill="var(--m-text)" stroke="var(--m-halo)" stroke-width="3" paint-order="stroke">fence in ${tm.eta} s</text>`, '-7 -7 120 24'), 'e' + tm.eta) }
  }
  // bearing lines from every node: solid to the drone, dashed to the pilot; they end on the targets
  site.nodes.forEach(n => {
   const [ld, lp] = bLines[n.id], on = live && S.layers.bearings && id !== 'neutral';
   show(ld, on); show(lp, on && tm.pilotVisible && S.layers.pilot);
   if (on) { ld.setLatLngs([n.ll, LL(tm.p)]); ld.setStyle({ color: pal.bearing }); lp.setLatLngs([n.ll, LL(sc.pilot)]); lp.setStyle({ color: pal.bearing }) }
  });
  // camera field of view
  const cn = S.cam.on && live ? site.nodes.find(n => n.id === S.cam.sel) : null;
  show(fov, !!(cn && S.layers.cameras));
  if (cn) { const b = SW.brg(cn.xy, tm.p), d = Math.hypot(tm.p[0] - cn.xy[0], tm.p[1] - cn.xy[1]) + 60, w = (SW.camFov || 10) / 2; fov.setLatLngs([cn.ll, LL([cn.xy[0] + d * Math.sin((b - w) * SW.D2R), cn.xy[1] + d * Math.cos((b - w) * SW.D2R)]), LL([cn.xy[0] + d * Math.sin((b + w) * SW.D2R), cn.xy[1] + d * Math.cos((b + w) * SW.D2R)])]); fov.setStyle({ fillColor: pal.text }) }
  if (force || lastCamNode !== (cn ? cn.id : '')) { lastCamNode = cn ? cn.id : ''; site.nodes.forEach(n => setHtml(SW.nodeMarkers[n.id], nodeSvg(n.id, n.id === lastCamNode), 'n' + (n.id === lastCamNode) + force)) }
  // drone and pilot symbols
  show(droneMk, live);
  if (live) {
   droneMk.setLatLng(LL(tm.p));
   const r = 15, a = tm.hdg * SW.D2R, Ld = r * 2.9, ex = Ld * Math.sin(a), ey = -Ld * Math.cos(a), ah = r * .5;
   const dom = `<path d="M0,0 L${ex},${ey} M${ex + ah * Math.sin(a + 2.6)},${ey - ah * Math.cos(a + 2.6)} L${ex},${ey} L${ex + ah * Math.sin(a - 2.6)},${ey - ah * Math.cos(a - 2.6)}" fill="none" stroke="var(--m-text)" stroke-width="2"/>`;
   const lbl = [sc.id, tm.alt + ' m AGL', tm.kmh + ' km/h'].map((s, i) => `<text x="${r * 1.5}" y="${-6 + i * 15}" font-family="${SW.F.mono}" font-size="12.5" font-weight="500" fill="var(--m-text)" stroke="var(--m-halo)" stroke-width="3.5" paint-order="stroke">${s}</text>`).join('');
   setHtml(droneMk, SW.svg(200, 110, `<circle class="hit" r="26" fill="${col}" fill-opacity=".10" stroke="${col}" stroke-opacity=".5"><title>Open details</title></circle>` + dom + SW.airSym(id, r) + lbl), 'd' + id + tm.hdg + tm.alt + tm.kmh);
  }
  const pv = detected && tm.pilotVisible && S.layers.pilot && id !== 'neutral';
  show(pilotMk, pv);
  if (pv) { pilotMk.setLatLng(LL(sc.pilot)); const pid = id === 'hostile' ? 'hostile' : 'unknown'; setHtml(pilotMk, SW.svg(200, 40, SW.landSym(pid, 11, SW.gPerson) + `<text x="18" y="5" font-family="${SW.F.text}" font-size="12.5" fill="var(--m-text)" stroke="var(--m-halo)" stroke-width="3" paint-order="stroke">Pilot (Remote ID)</text>`, '-16 -20 200 40'), 'p' + pid) }
 };
 // ---------- sensor node card: click a node on the map ----------
 const CORNER = { A: 'north-west corner', B: 'north-east corner', C: 'south-east corner', D: 'south-west corner' };
 let nodePop = null, nodeId = null, nodeEl = null;
 SW.openNode = function (id) {
  const n = site.nodes.find(q => q.id === id); if (!n) return;
  nodeId = id; nodeEl = document.createElement('div'); nodeEl.className = 'nodecard';
  nodeEl.innerHTML = `<div class="nc-hd">${SW.svg(30, 24, SW.landSym('friend', 9, SW.gSensor), '-15 -12 30 24')}<div><b>Node ${id}</b><span class="dim">${CORNER[id] || ''}</span></div></div>
   <div class="nc-cam"><canvas></canvas></div>
   <dl class="kv"><dt>Status</dt><dd><i class="okdot"></i>Online</dd><dt>Time sync</dt><dd>GNSS locked</dd><dt>Camera</dt><dd data-k="cam"></dd><dt>Signal from track</dt><dd data-k="rssi"></dd><dt>Bearing to track</dt><dd data-k="brg"></dd><dt>Hardware</dt><dd>RF + thermal PTZ</dd></dl>
   <button class="btn" data-k="show">Show in camera window</button>`;
  nodeEl.querySelector('[data-k=show]').onclick = () => SW.pinCam(id);
  if (nodePop) map.closePopup(nodePop);
  nodePop = L.popup({ className: 'nodepop', maxWidth: 320, minWidth: 288, autoPanPaddingTopLeft: [60, 60], autoPanPaddingBottomRight: [40, 40] }).setLatLng(n.ll).setContent(nodeEl);
  nodePop.openOn(map);
  SW.updateNodeCard();
 };
 SW.closeNode = () => { if (nodePop) map.closePopup(nodePop) };
 SW.updateNodeCard = function () {
  if (!nodeId || !nodeEl) return;
  const tm = SW.telemetry(S.t), live = S.t >= sc.tDet && tm.live, nd = tm.nodes.find(q => q.id === nodeId), track = S.cam.on && live;
  const put = (k, v) => { const e = nodeEl.querySelector(`[data-k=${k}]`); if (e && e.textContent !== v) e.textContent = v };
  put('cam', track ? (S.cam.sel === nodeId ? 'Following ' + sc.id + ' (in window)' : 'Following ' + sc.id) : live ? 'Parked, turns at P2' : 'Parked (outward)');
  put('rssi', live ? nd.rssi + ' dBm' : 'No target');
  put('brg', live ? String(Math.round(nd.brg)).padStart(3, '0') + '° ' + SW.compass(nd.brg) : '–');
  const b = nodeEl.querySelector('[data-k=show]'); if (b) b.hidden = !track;
  SW.drawNodeCam(nodeEl.querySelector('canvas'), nodeId);
 };
 function setHtml(m, html, key) { const el = m.getElement(); if (!el) return; if (key && el._k === key) return; el._k = key; el.innerHTML = html }
 SW.redrawStatic = () => { drawStatic(); SW.updateMap(true) };
})(window.SW);
