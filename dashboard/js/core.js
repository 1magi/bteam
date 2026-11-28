/* Core model: site geometry in local metres, the replay scenario, live telemetry and state.
   Coordinates: x = metres east, y = metres north of the site centroid.
   A live backend replaces SW.scenario / SW.telemetry with WebSocket data of the same shape. */
window.SW = window.SW || {};
// font families, defined once (CSS uses --f-text, --f-head, --f-mono, --f-code). B612 digits are all the same width, so it also serves for numbers.
window.SW.F = { text: "'B612', system-ui, sans-serif", head: "'B612', system-ui, sans-serif", mono: "'B612', ui-monospace, monospace", code: "'B612 Mono', ui-monospace, monospace" };
(function (SW) {
 const D = window.SITE_DATA, R2D = 180 / Math.PI, D2R = Math.PI / 180;
 // ---------- geo ----------
 const C0 = D.center, KY = 110540, KX = 111320 * Math.cos(C0[0] * D2R);
 const rawXY = ll => [(ll[1] - C0[1]) * KX, (ll[0] - C0[0]) * KY];
 const fence0 = D.fence.map(rawXY);
 const cen = centroid(fence0);
 SW.toXY = ll => { const p = rawXY(ll); return [p[0] - cen[0], p[1] - cen[1]] };
 SW.toLL = p => [C0[0] + (p[1] + cen[1]) / KY, C0[1] + (p[0] + cen[0]) / KX];
 SW.R2D = R2D; SW.D2R = D2R;

 function centroid(P) { let a = 0, x = 0, y = 0; for (let i = 0; i < P.length; i++) { const [x1, y1] = P[i], [x2, y2] = P[(i + 1) % P.length], c = x1 * y2 - x2 * y1; a += c; x += (x1 + x2) * c; y += (y1 + y2) * c } return a ? [x / (3 * a), y / (3 * a)] : P[0] }
 function pip(x, y, P) { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c } return c }
 function segd(px, py, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy; let u = L ? ((px - a[0]) * dx + (py - a[1]) * dy) / L : 0; u = Math.max(0, Math.min(1, u)); return Math.hypot(px - a[0] - u * dx, py - a[1] - u * dy) }
 function polyDist(x, y, P) { let m = 1e9; for (let i = 0; i < P.length; i++) m = Math.min(m, segd(x, y, P[i], P[(i + 1) % P.length])); return pip(x, y, P) ? -m : m }
 function lineDist(x, y, L) { let m = 1e9; for (let i = 1; i < L.length; i++) m = Math.min(m, segd(x, y, L[i - 1], L[i])); return m }
 function hull(pts) { pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); const lo = [], up = []; for (const p of pts) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p) } for (const p of pts.reverse()) { while (up.length > 1 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p) } return lo.slice(0, -1).concat(up.slice(0, -1)) }
 function buffer(P, r) { const pts = []; P.forEach(([x, y]) => { for (let a = 0; a < 360; a += 10) pts.push([x + r * Math.sin(a * D2R), y + r * Math.cos(a * D2R)]) }); return hull(pts) }
 const brg = (o, p) => (Math.atan2(p[0] - o[0], p[1] - o[1]) * R2D + 360) % 360;
 const dirv = b => [Math.sin(b * D2R), Math.cos(b * D2R)];
 const add = (...vs) => vs.reduce((s, v) => [s[0] + v[0], s[1] + v[1]], [0, 0]);
 const mul = (v, k) => [v[0] * k, v[1] * k];
 Object.assign(SW, { pip, polyDist, lineDist, buffer, brg, dirv, hull, centroid });

 // ---------- site ----------
 const fence = fence0.map(p => [p[0] - cen[0], p[1] - cen[1]]);
 const R = Math.max(...fence.map(p => Math.hypot(p[0], p[1])));
 const site = SW.site = {
  name: D.name, place: D.place, voltage: D.voltage || '', fence, R,
  zoneP2: buffer(fence, 100), zoneP3: buffer(fence, 1000),
  lines: D.lines.map(l => ({ kv: l.kv, name: l.name, cable: l.cable, xy: l.coords.map(SW.toXY), ll: l.coords })).filter(l => !l.cable),
  towers: D.towers.map(SW.toXY),
  roads: D.roads.map(r => ({ kind: r.kind, name: r.name, xy: r.coords.map(SW.toXY), ll: r.coords })),
  buildings: D.buildings.map(b => b.map(SW.toXY)),
 };
 // power line corridors: only along lines outside the fence (the short wires inside the yard get none)
 const lenOf = P => P.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - P[i][0], p[1] - P[i][1]), 0);
 site.corridors = [];
 site.lines.forEach(l => l.len = lenOf(l.xy));
 site.lines.filter(l => l.len >= 150).forEach(l => {
  let run = [];
  for (let i = 1; i < l.xy.length; i++) {
   const a = l.xy[i - 1], b = l.xy[i];
   if (polyDist((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, fence) > 0) { if (!run.length) run.push(a); run.push(b) }
   else if (run.length) { site.corridors.push(run); run = [] }
  }
  if (run.length) site.corridors.push(run);
 });
 // four sensor nodes with cameras, near the fence corners (NW, NE, SE, SW)
 const corner = f => fence.reduce((b, p) => f(p) > f(b) ? p : b, fence[0]);
 site.nodes = [['A', p => -p[0] + p[1]], ['B', p => p[0] + p[1]], ['C', p => p[0] - p[1]], ['D', p => -p[0] - p[1]]].map(([id, f]) => {
  const c = corner(f), L = Math.hypot(c[0], c[1]) || 1, xy = [c[0] - c[0] / L * 8, c[1] - c[1] / L * 8];
  return { id, xy, ll: SW.toLL(xy), h: 10 };
 });
 // assets inside the fence for "closest asset"
 const assets = [];
 let tn = 1;
 (D.equipment || []).forEach(e => {
  if (e.kind !== 'transformer' && e.kind !== 'switchgear') return;
  const xy = e.point ? SW.toXY(e.point) : centroid(e.coords.map(SW.toXY));
  if (!pip(xy[0], xy[1], fence) && polyDist(xy[0], xy[1], fence) > 30) return;
  assets.push({ name: e.kind === 'transformer' ? 'Transformer ' + (e.name || 'T' + tn++) : 'Switchgear ' + (e.name || ''), xy });
 });
 // no transformers mapped: use the largest building inside the fence as the control building
 if (!assets.length) { const inside = site.buildings.filter(b => { const c = centroid(b); return pip(c[0], c[1], fence) }).sort((a, b) => lenOf(b) - lenOf(a)); if (inside.length) assets.push({ name: 'Control building', xy: centroid(inside[0]) }) }
 if (!assets.length) assets.push({ name: 'Switchyard', xy: [0, 0] });
 site.assets = assets;
 site.equipment = (D.equipment || []).map(e => ({ kind: e.kind, name: e.name, ll: e.coords || null, point: e.point || null }));

 // ---------- scenario: drone approaches from the north-east, overflies the site, leaves south-east ----------
 const dIn = dirv(40), perp = dirv(130), dOut = dirv(150);
 // the drone passes over the asset nearest the middle of the site (a transformer on real map data)
 const hot = assets.reduce((m, a) => Math.hypot(a.xy[0], a.xy[1]) < Math.hypot(m.xy[0], m.xy[1]) ? a : m, assets[0]).xy;
 const WP = [
  [0, add(mul(dIn, R + 1250), mul(perp, 90))], [50, add(mul(dIn, R + 720), mul(perp, 70))], [95, add(mul(dIn, R + 240), mul(perp, 25))],
  [114, mul(dIn, R * 0.55)], [132, hot], [150, mul(dirv(250), R * 0.4)], [166, mul(dirv(195), R * 0.55)],
  [184, mul(dOut, R + 110)], [215, mul(dOut, R + 600)], [250, mul(dOut, R + 1150)]];
 const ALT = [[0, 95], [95, 72], [120, 55], [160, 62], [250, 100]];
 const lerpT = (A, t) => { if (t <= A[0][0]) return A[0][1]; for (let i = 1; i < A.length; i++) if (t <= A[i][0]) { const a = A[i - 1], b = A[i], u = (t - a[0]) / (b[0] - a[0]), s = u * u * (3 - 2 * u) * .35 + u * .65; return Array.isArray(a[1]) ? [a[1][0] + (b[1][0] - a[1][0]) * s, a[1][1] + (b[1][1] - a[1][1]) * s] : a[1] + (b[1] - a[1]) * s } return A[A.length - 1][1] };
 const pos = t => lerpT(WP, t);
 // pilot: about 480 m out on the approach side, snapped to the nearest road.
 // Named field tracks and side roads are preferred (the report can name them), main roads less so.
 let pilot = add(mul(dIn, R + 480), mul(perp, 130)), pilotRoad = '';
 let best = 300; const want = pilot, MAJOR = ['motorway', 'trunk', 'primary'];
 site.roads.forEach(r => { const pen = (r.name ? 0 : 100) + (MAJOR.includes(r.kind) ? 80 : 0); r.xy.forEach(p => { const d = Math.hypot(p[0] - want[0], p[1] - want[1]) + pen; if (d < best) { best = d; pilot = p; pilotRoad = r.name } }) });
 const TMAX = 250, LOST = 244;
 const scen = SW.scenario = { id: 'T07', type: 'Drone (UAS)', app6: 'air', pos, alt: t => lerpT(ALT, t), pilot, pilotRoad, TMAX, LOST,
  rf: { band: '2.4 GHz ISM', fc: '2.437 GHz', bw: '10 MHz', mod: 'OFDM, frequency hopping', hop: '18 channels', duty: '38 %', link: 'Video downlink + control uplink' } };
 // derive event times from the path
 let tDet = null, tP2 = null, tP1 = null, tP1o = null, tP2o = null;
 for (let t = 0; t <= TMAX; t += .5) {
  const p = pos(t), d = polyDist(p[0], p[1], fence);
  if (tDet === null && d <= 1000) tDet = t;
  if (tP2 === null && d <= 100) tP2 = t;
  if (tP1 === null && d < 0) tP1 = t;
  if (tP1 !== null && tP1o === null && d >= 0) tP1o = t;
  if (tP1o !== null && tP2o === null && d > 100) tP2o = t;
 }
 Object.assign(scen, { tDet, tP2, tP1, tP1o, tP2o, tRID: tDet + 14 });
 scen.events = [
  [tDet, 'RF detection: 2.437 GHz OFDM, frequency hopping (Nodes A, B)', 3],
  [tDet + 2, 'Track T07 located by bearing from 4 nodes: P3 advisory', 3],
  [tDet + 14, 'Remote ID received: pilot position', 0],
  [tP2, 'Entered 100 m no-fly zone: P2 alarm', 2],
  [tP2 + .5, 'Camera turned to track automatically', 0],
  [tP2 + 1, 'Push alert sent to on-call manager', 0],
  [tP1, 'Crossed the fence: P1 alarm', 1],
  [tP1 + 1, 'P1 push alert sent to on-call manager', 0],
  [tP1o, 'Left the fenced site', 0],
  [tP2o, 'Left the no-fly zone', 0],
  [LOST, 'RF signal lost', 0]].filter(e => e[0] !== null).sort((a, b) => a[0] - b[0]);

 // ---------- telemetry at time t ----------
 const T0 = 2 * 3600 + 7 * 60 + 40;
 SW.clock = t => { const s = Math.floor(T0 + t); return [s / 3600 | 0, (s / 60 | 0) % 60, s % 60].map(n => String(n).padStart(2, '0')).join(':') };
 const fspl = d => 20 * Math.log10(Math.max(d, 1)) + 40.05;
 SW.telemetry = t => {
  const tt = Math.min(t, LOST), p = pos(tt), a = pos(Math.max(0, tt - 1)), b = pos(Math.min(TMAX, tt + 1)), dt = Math.min(TMAX, tt + 1) - Math.max(0, tt - 1) || 1;
  const v = [(b[0] - a[0]) / dt, (b[1] - a[1]) / dt], spd = Math.hypot(v[0], v[1]), fd = polyDist(p[0], p[1], fence), alt = scen.alt(tt);
  // where and when it would hit the fence: from the mean velocity of the last 8 s (moving mean),
  // so the predicted point does not jump with every small turn
  const w0 = Math.max(scen.tDet, tt - 8), win = Math.max(.5, tt - w0), p0 = pos(Math.min(w0, tt - .5));
  const vm = tt - w0 >= 2 ? [(p[0] - p0[0]) / Math.max(win, .5), (p[1] - p0[1]) / Math.max(win, .5)] : v;
  let eta = null, hit = null; if (fd < 0) eta = 0; else for (let k = .5; k <= 180; k += .5) { const q = [p[0] + vm[0] * k, p[1] + vm[1] * k]; if (pip(q[0], q[1], fence)) { eta = Math.round(k); hit = q; break } }
  const prio = fd < 0 ? 1 : fd <= 100 ? 2 : fd <= 1000 ? 3 : 4;
  let near = null; assets.forEach(s => { const d = Math.hypot(p[0] - s.xy[0], p[1] - s.xy[1]); if (!near || d < near.d) near = { name: s.name, d } });
  const nodes = site.nodes.map(n => { const d = Math.hypot(p[0] - n.xy[0], p[1] - n.xy[1], alt - n.h); return { id: n.id, d, rssi: Math.round(20 - fspl(d) + Math.sin(t * 1.3 + n.id.charCodeAt(0)) * 1.5), brg: brg(n.xy, p) } });
  const pd = Math.hypot(pilot[0], pilot[1]);
  return { t, p, v, vm, hit, spd, kmh: Math.round(spd * 3.6), hdg: Math.round(brg(a, b)), alt: Math.round(alt), fd, eta, prio, near, nodes,
   pilotVisible: t >= scen.tRID, pilotDist: Math.round(Math.max(0, polyDist(pilot[0], pilot[1], fence))), pilotDir: compass(brg([0, 0], pilot)), live: t <= LOST, pd };
 };
 const COMP = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
 const compass = SW.compass = d => COMP[Math.round(d / 45) % 8];

 // ---------- state ----------
 SW.S = { t: 0, playing: true, speed: 4, decision: null, reason: '', decidedAt: 0, hist: [], report: null, reportNo: 0, ackPrio: 5, prio: 5, base: 'map', detail: null,
  cam: { on: false, pin: 'auto', sel: null, snap: null, snapAt: 0, snapCam: '' }, bbk: true,
  layers: { follow: true, zones: true, corridors: true, bearings: true, trail: true, predicted: true, pilot: true, friendly: true, cameras: true } };
 SW.esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
 SW.cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
 SW.$ = id => document.getElementById(id);
})(window.SW);
