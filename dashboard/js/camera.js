/* Simulated PTZ thermal camera on each sensor node. Projects the real map objects (pylons,
   power lines, substation gantries, buildings, forest edge) and the drone into a camera view
   that pans and zooms to follow the track. In the product this is the camera's video stream.
   Each camera keeps its own pan/tilt/zoom: parked (looking outward) until the cameras turn to the track. */
(function (SW) {
 const { site, scenario: sc, S } = SW, R2D = SW.R2D, D2R = SW.D2R;
 const cv = SW.$('camcanvas'); let ctx = cv.getContext('2d');
 const wrap = a => ((a + 540) % 360) - 180;
 // world objects
 const towers = site.towers.map(p => ({ x: p[0], y: p[1] }));
 const wires = []; site.lines.forEach(l => { for (let i = 1; i < l.xy.length; i++) wires.push([l.xy[i - 1], l.xy[i], l.kv >= 220 ? 46 : 32]) });
 const gantries = []; { const xs = site.fence.map(p => p[0]), ys = site.fence.map(p => p[1]); for (let x = Math.min(...xs) + 15; x < Math.max(...xs); x += 32) for (let y = Math.min(...ys) + 15; y < Math.max(...ys); y += 40) if (SW.pip(x, y, site.fence)) gantries.push([x, y]) }
 const blds = site.buildings.map(b => { const c = SW.centroid(b), w = Math.max(8, Math.sqrt(Math.abs(b.reduce((s, p, i) => { const q = b[(i + 1) % b.length]; return s + p[0] * q[1] - q[0] * p[1] }, 0) / 2))); return { c, w } }).filter(b => Math.hypot(b.c[0], b.c[1]) < 900);
 const woods = (window.SITE_DATA.areas || []).filter(a => a.kind === 'wood').map(a => a.coords.map(SW.toXY));
 // forest-edge height profile per node and degree (taller where a ray meets forest)
 const profile = {};
 site.nodes.forEach(n => {
  const pr = new Float32Array(360);
  for (let a = 0; a < 360; a++) {
   let h = .25; const dx = Math.sin(a * D2R), dy = Math.cos(a * D2R);
   for (let d = 80; d <= 1200; d += 40) { const x = n.xy[0] + dx * d, y = n.xy[1] + dy * d; if (woods.some(w => SW.pip(x, y, w))) { h = Math.atan2(22 - n.h, d) * R2D; break } }
   pr[a] = Math.max(.25, h);
  }
  profile[n.id] = pr;
 });
 // faint clouds (slightly warmer than clear sky in thermal), fixed in the world so a pan is visible
 const clouds = []; { let q = 11; const r = () => (q = q * 16807 % 2147483647) / 2147483647; for (let i = 0; i < 70; i++) clouds.push([r() * 360, 3 + r() * 70, 4 + r() * 12, .04 + r() * .07]) }
 let dpr = Math.min(2, window.devicePixelRatio || 1), lastSel = null, seed = 7, snapGen = 0;
 // pan/tilt/zoom per camera; parked = looking outward from the middle of the site
 const ptz = {}; site.nodes.forEach(n => { const home = SW.brg([0, 0], n.xy); ptz[n.id] = { home, az: home, el: 1.5, fov: 48, gen: -1 } });
 const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;

 function chooseCam(tm) {
  if (S.cam.pin !== 'auto') return S.cam.pin;
  const ds = site.nodes.map(n => [n.id, Math.hypot(tm.p[0] - n.xy[0], tm.p[1] - n.xy[1])]).sort((a, b) => a[1] - b[1]);
  if (!lastSel) return ds[0][0];
  const cur = ds.find(d => d[0] === lastSel); return ds[0][1] < cur[1] * .8 ? ds[0][0] : lastSel;
 }
 const size = c => { const W0 = c.clientWidth || 640, H0 = c.clientHeight || 360; // hidden (minimised): draw at a fixed size, e.g. for the snapshot
  if (c.width !== Math.round(W0 * dpr) || c.height !== Math.round(H0 * dpr)) { c.width = Math.round(W0 * dpr); c.height = Math.round(H0 * dpr) } };
 // the picture-in-picture camera window
 SW.drawCamera = function () {
  size(cv); ctx = cv.getContext('2d'); ctx.setTransform(1, 0, 0, 1, 0, 0);
  const W = cv.width, H = cv.height, u = W / 640, t = S.t, tm = SW.telemetry(t);
  if (!S.cam.on) {
   const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#15191b'); g.addColorStop(1, '#22282b'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
   hud(u, W, H, `CAMERAS A–D · STANDBY`, SW.clock(t), '', ''); return;
  }
  const id = S.cam.sel = chooseCam(tm); lastSel = id;
  render(cv, id, tm, false);
 };
 // the small live picture in a sensor node's card (click a node on the map)
 SW.drawNodeCam = function (c, id) {
  size(c); ctx = c.getContext('2d'); ctx.setTransform(1, 0, 0, 1, 0, 0);
  render(c, id, SW.telemetry(S.t), true);
 };
 function render(c, id, tm, mini) {
  const W = c.width, H = c.height, u = mini ? Math.max(W / 640, dpr * .8) : W / 640, t = S.t, st = ptz[id];
  const n = site.nodes.find(q => q.id === id), alt = tm.alt, track = S.cam.on && tm.live;
  const dx = tm.p[0] - n.xy[0], dy = tm.p[1] - n.xy[1], dh = Math.hypot(dx, dy), d3 = Math.hypot(dh, alt - n.h);
  // all cameras turn to the track together; otherwise they stay parked
  const tAz = track ? (Math.atan2(dx, dy) * R2D + 360) % 360 : st.home, tEl = track ? Math.atan2(alt - n.h, dh) * R2D : 1.5;
  const tFov = track ? Math.max(6, Math.min(52, 2 * Math.atan2(120, d3) * R2D)) : 48;
  if (S.cam.snapReset) { snapGen++; S.cam.snapReset = false }
  if (st.gen !== snapGen) { st.az = tAz; st.el = tEl; st.fov = tFov; st.gen = snapGen }
  st.az = (st.az + wrap(tAz - st.az) * .18 + 360) % 360; st.fov += (tFov - st.fov) * .08;
  const az = st.az, fov = st.fov, fv = fov * H / W, tCamEl = track ? Math.max(tEl - fv * .22, -fv * .3) : tEl; st.el += (tCamEl - st.el) * .18;
  const el = st.el;
  if (!mini) SW.camFov = fov;
  const f = (W / 2) / Math.tan(fov / 2 * D2R);
  const P = (x, y, z) => { const ddx = x - n.xy[0], ddy = y - n.xy[1], hd = Math.hypot(ddx, ddy); const a = wrap(Math.atan2(ddx, ddy) * R2D - az); if (Math.abs(a) > 80) return null; const e = Math.atan2(z - n.h, hd) * R2D - el; return [W / 2 + f * Math.tan(a * D2R), H / 2 - f * Math.tan(e * D2R), hd] };
  // sky and ground (white-hot thermal: warm = bright)
  const hy = H / 2 - f * Math.tan((-.15 - el) * D2R);
  let g = ctx.createLinearGradient(0, Math.min(hy, H) - H, 0, Math.min(hy, H)); g.addColorStop(0, '#141414'); g.addColorStop(1, '#2c2c2c'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, Math.max(0, Math.min(H, hy)));
  if (hy < H) { g = ctx.createLinearGradient(0, hy, 0, H); g.addColorStop(0, '#3a3a3a'); g.addColorStop(1, '#474747'); ctx.fillStyle = g; ctx.fillRect(0, Math.max(0, hy), W, H - Math.max(0, hy)) }
  clouds.forEach(([ca, ce, cs, a]) => { const da = wrap(ca - az); if (Math.abs(da) > fov) return; const x = W / 2 + f * Math.tan(da * D2R), y = H / 2 - f * Math.tan((ce - el) * D2R), rr = f * Math.tan(cs * D2R) * .5; if (y < -rr || y > hy + rr) return; const cg = ctx.createRadialGradient(x, y, 0, x, y, rr); cg.addColorStop(0, `rgba(200,200,200,${a})`); cg.addColorStop(1, 'rgba(200,200,200,0)'); ctx.fillStyle = cg; ctx.fillRect(x - rr, y - rr, rr * 2, rr * 2) });
  // forest edge
  const pr = profile[id]; ctx.fillStyle = '#4a4a4a'; ctx.beginPath(); ctx.moveTo(0, H);
  for (let x = 0; x <= W; x += 3 * u) { const a = (az + Math.atan((x - W / 2) / f) * R2D + 360) % 360, i = Math.floor(a), fr = a - i, h = pr[i % 360] * (1 - fr) + pr[(i + 1) % 360] * fr, wob = Math.sin(a * 9.1) * .08 + Math.sin(a * 23.7) * .05; ctx.lineTo(x, H / 2 - f * Math.tan((h + wob - el) * D2R)) }
  ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  // buildings
  ctx.fillStyle = '#585858';
  blds.forEach(b => { const p0 = P(b.c[0], b.c[1], 0), p1 = P(b.c[0], b.c[1], 9); if (!p0 || !p1 || p0[2] < 15) return; const w = f * b.w / p0[2]; ctx.fillRect(p0[0] - w / 2, p1[1], w, p0[1] - p1[1]) });
  // substation gantries
  ctx.strokeStyle = '#6e6e6e'; ctx.lineWidth = Math.max(1, 1.2 * u);
  gantries.forEach(([x, y]) => { const a = P(x - 6, y, 0), b = P(x + 6, y, 0), c = P(x - 6, y, 14), e = P(x + 6, y, 14); if (!a || !b || !c || !e || a[2] < 12) return; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(c[0], c[1]); ctx.lineTo(e[0], e[1]); ctx.lineTo(b[0], b[1]); ctx.stroke() });
  // power line wires and pylons
  ctx.strokeStyle = '#5d5d5d'; ctx.lineWidth = Math.max(.8, u * .9);
  wires.forEach(([a, b, h]) => { if (Math.hypot(a[0] - n.xy[0], a[1] - n.xy[1]) > 2500) return; for (const off of [-6, 0, 6]) { const pa = P(a[0] + off, a[1], h * .78), pb = P(b[0] + off, b[1], h * .78), pm = P((a[0] + b[0]) / 2 + off, (a[1] + b[1]) / 2, h * .78 - 7); if (!pa || !pb || !pm) continue; ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.quadraticCurveTo(2 * pm[0] - (pa[0] + pb[0]) / 2, 2 * pm[1] - (pa[1] + pb[1]) / 2, pb[0], pb[1]); ctx.stroke() } });
  ctx.strokeStyle = '#7a7a7a';
  towers.forEach(tw => { const h = 46, b0 = P(tw.x - 5, tw.y, 0), b1 = P(tw.x + 5, tw.y, 0), tp = P(tw.x, tw.y, h), a0 = P(tw.x - 12, tw.y, h * .78), a1 = P(tw.x + 12, tw.y, h * .78); if (!b0 || !b1 || !tp || !a0 || !a1 || b0[2] > 2600 || b0[2] < 20) return; ctx.lineWidth = Math.max(1, u * 1.3); ctx.beginPath(); ctx.moveTo(b0[0], b0[1]); ctx.lineTo(tp[0], tp[1]); ctx.lineTo(b1[0], b1[1]); ctx.moveTo(a0[0], a0[1]); ctx.lineTo(a1[0], a1[1]); ctx.stroke() });
  // drone: hot motors and battery
  const dp = P(tm.p[0], tm.p[1], alt);
  if (dp && tm.live && t >= sc.tDet) {
   const s = Math.max(3 * u, f * .55 / d3), x = dp[0] + Math.sin(t * 7) * u * .6, y = dp[1] + Math.cos(t * 5) * u * .6;
   g = ctx.createRadialGradient(x, y, 0, x, y, s * 1.6); g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(.4, 'rgba(235,235,235,.6)'); g.addColorStop(1, 'rgba(200,200,200,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, s * 1.6, 0, 7); ctx.fill();
   if (track) {
    const bs = Math.max(30 * u, s * 2.4); ctx.strokeStyle = 'rgba(235,240,242,.9)'; ctx.lineWidth = 1.5 * u; corners(x, y, bs, 8 * u);
    ctx.font = `600 ${12 * u}px ${SW.F.mono}`; ctx.fillStyle = '#eef2f3'; ctx.textAlign = 'left'; ctx.fillText(`${sc.id} TRACK`, x - bs / 2, y - bs / 2 - 5 * u);
    if (!mini) inset(u, W, H, tm, t, fov);
   }
  }
  // reticle
  ctx.strokeStyle = 'rgba(235,240,242,.55)'; ctx.lineWidth = 1 * u; ctx.beginPath(); ctx.moveTo(W / 2 - 14 * u, H / 2); ctx.lineTo(W / 2 - 5 * u, H / 2); ctx.moveTo(W / 2 + 5 * u, H / 2); ctx.lineTo(W / 2 + 14 * u, H / 2); ctx.moveTo(W / 2, H / 2 - 14 * u); ctx.lineTo(W / 2, H / 2 - 5 * u); ctx.moveTo(W / 2, H / 2 + 5 * u); ctx.lineTo(W / 2, H / 2 + 14 * u); ctx.stroke();
  // sensor noise and vignette
  for (let i = 0; i < 260; i++) { ctx.fillStyle = `rgba(255,255,255,${rnd() * .07})`; ctx.fillRect(rnd() * W, rnd() * H, 2 * u, 2 * u) }
  g = ctx.createRadialGradient(W / 2, H / 2, H * .35, W / 2, H / 2, W * .65); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.45)'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  if (mini) hud(u, W, H, `CAM ${id} · ${track ? 'TRACKING' : 'PARKED'}`, SW.clock(t), `AZ ${az.toFixed(0).padStart(3, '0')}°`, track ? `RNG ${Math.round(d3)} m` : '', true);
  else hud(u, W, H, `CAM ${id} · PTZ · IR WHITE-HOT`, SW.clock(t), `AZ ${az.toFixed(1).padStart(5, '0')}°  EL ${el.toFixed(1)}°  FOV ${fov.toFixed(1)}°`, tm.live ? `RNG ${Math.round(d3)} m  ALT ${alt} m` : 'TARGET LOST');
 }
 function corners(x, y, s, c) { const h = s / 2; ctx.beginPath();[[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b]) => { ctx.moveTo(x + a * h, y + b * h - b * c); ctx.lineTo(x + a * h, y + b * h); ctx.lineTo(x + a * h - a * c, y + b * h) }); ctx.stroke() }
 function inset(u, W, H, tm, t, fov) { // digital zoom window on the target
  const w = Math.round(W * .26), h = Math.round(w * .62), x0 = W - w - 10 * u, y0 = 34 * u, cx = x0 + w / 2, cy = y0 + h / 2 + 4 * u, s = w * .3;
  ctx.fillStyle = '#1d1d1d'; ctx.fillRect(x0, y0, w, h); ctx.strokeStyle = 'rgba(235,240,242,.7)'; ctx.lineWidth = 1 * u; ctx.strokeRect(x0, y0, w, h);
  const tilt = Math.sin(t * .8) * .06, yaw = Math.cos(tm.hdg * D2R) * .35;
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(tilt);
  ctx.strokeStyle = '#bdbdbd'; ctx.lineWidth = 3 * u; ctx.beginPath(); ctx.moveTo(-s, -s * .18 * yaw - s * .08); ctx.lineTo(s, s * .18 * yaw + s * .08); ctx.moveTo(-s, s * .18 * yaw + s * .08); ctx.lineTo(s, -s * .18 * yaw - s * .08); ctx.stroke();
  ctx.fillStyle = '#d9d9d9'; ctx.beginPath(); ctx.ellipse(0, 0, s * .36, s * .17, 0, 0, 7); ctx.fill();
  ctx.fillStyle = '#ffffff';[[-s, -s * .18 * yaw - s * .08], [s, s * .18 * yaw + s * .08], [-s, s * .18 * yaw + s * .08], [s, -s * .18 * yaw - s * .08]].forEach(([a, b]) => { ctx.beginPath(); ctx.arc(a, b, s * .1, 0, 7); ctx.fill(); ctx.fillStyle = 'rgba(220,220,220,.25)'; ctx.beginPath(); ctx.ellipse(a, b - s * .1, s * .34, s * .05, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#ffffff' });
  ctx.fillStyle = '#9a9a9a'; ctx.fillRect(-s * .12, s * .14, s * .24, s * .16);
  ctx.restore();
  ctx.font = `600 ${11 * u}px ${SW.F.mono}`; ctx.fillStyle = '#eef2f3'; ctx.textAlign = 'left'; ctx.fillText(`ZOOM ×${Math.max(2, Math.round(60 / fov * 4))}`, x0 + 6 * u, y0 + 14 * u);
 }
 function hud(u, W, H, tl, tr, bl, br, short) {
  ctx.font = `500 ${12.5 * u}px ${SW.F.mono}`; ctx.fillStyle = '#eef2f3'; ctx.shadowColor = 'rgba(0,0,0,.8)'; ctx.shadowBlur = 3 * u;
  ctx.textAlign = 'left'; ctx.fillText(tl, 10 * u, 20 * u); if (bl) ctx.fillText(bl, 10 * u, H - 10 * u);
  ctx.textAlign = 'right'; ctx.fillText((short ? '' : '28.11.2026 ') + tr, W - 10 * u, 20 * u); if (br) ctx.fillText(br, W - 10 * u, H - 10 * u);
  ctx.shadowBlur = 0;
 }
 SW.camSnapshot = () => { try { SW.drawCamera(); return cv.toDataURL('image/jpeg', .82) } catch (e) { return null } };
})(window.SW);
