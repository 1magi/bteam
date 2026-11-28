/* Wiring: theme, routing, layers and legend, camera picture-in-picture, replay timeline, main loop.
   In the product the replay clock is replaced by the live WebSocket feed from the backend. */
(function (SW) {
 const { site, scenario: sc, S, $, clock } = SW;
 const root = document.documentElement;

 // ---------- theme (light by default, dark for night shifts) ----------
 let theme = 'light';
 try { theme = localStorage.getItem('skywatch-theme') || 'light' } catch (e) { }
 root.dataset.theme = theme;
 $('theme').onclick = () => {
  theme = theme === 'light' ? 'dark' : 'light'; root.dataset.theme = theme;
  try { localStorage.setItem('skywatch-theme', theme) } catch (e) { }
  SW.restyleMap(); if (route === 'sites') SW.renderSites();
 };

 // ---------- map ----------
 $('sitename').textContent = site.name;
 SW.initMap();

 // layers
 const LAYERS = [['follow', 'Keep track in view'], ['zones', 'Zones P2 and P3'], ['corridors', 'Power line corridors'], ['bearings', 'Bearing lines from nodes'], ['trail', 'Track history'], ['predicted', 'Predicted path'], ['pilot', 'Pilot'], ['friendly', 'Friendly drones'], ['cameras', 'Camera view']];
 $('layers').innerHTML = `<div class="basesw" role="group" aria-label="Background"><button type="button" data-bg="map">Map</button><button type="button" data-bg="aerial">Aerial</button></div>
  <p class="basenote" id="basenote" hidden>Aerial photos are not reachable from here, so the drawn map is shown.</p>` +
  LAYERS.map(([k, l]) => `<label><input type="checkbox" data-layer="${k}" ${S.layers[k] ? 'checked' : ''}> ${l}</label>`).join('');
 document.querySelectorAll('[data-layer]').forEach(cb => cb.onchange = () => {
  S.layers[cb.dataset.layer] = cb.checked;
  if (cb.dataset.layer === 'zones' || cb.dataset.layer === 'corridors') SW.redrawStatic(); else SW.updateMap(true);
 });
 // background: aerial photo by default once the real site is loaded (real_map), otherwise the drawn map.
 // Without the real site the fence would sit on the wrong spot of the photo.
 SW.onBase = (mode, failed) => {
  document.querySelectorAll('button[data-bg]').forEach(b => b.setAttribute('aria-pressed', b.dataset.bg === mode));
  $('basenote').hidden = !failed;
 };
 document.querySelectorAll('button[data-bg]').forEach(b => b.onclick = () => {
  SW.setBase(b.dataset.bg);
  try { localStorage.setItem('skywatch-base', b.dataset.bg) } catch (e) { }
 });
 let bg = window.SITE_DATA.real_map ? 'aerial' : 'map';
 try { const saved = localStorage.getItem('skywatch-base'); if (saved && window.SITE_DATA.real_map) bg = saved } catch (e) { }
 SW.setBase(bg);

 // legend: APP-6 symbols, zones, lines
 const sym = (body, w = 30, h = 26, vb) => SW.svg(w, h, body, vb);
 const LEG = [
  [sym(SW.airSym('unknown', 10), 30, 24, '-15 -13 30 24'), 'Unknown air track, not confirmed'],
  [sym(SW.airSym('hostile', 10), 30, 24, '-15 -13 30 24'), 'Confirmed threat'],
  [sym(SW.airSym('friend', 10), 30, 24, '-15 -13 30 24'), 'Friendly drone, allow-listed'],
  [sym(SW.landSym('unknown', 8, SW.gPerson), 30, 24), 'Pilot or controller'],
  [sym(SW.landSym('friend', 8, SW.gSensor) + SW.camGlyph(14, 5, 5, false), 34, 24, '-11 -12 34 24'), 'Sensor node with camera'],
  'sep',
  ['<span class="zsw" style="background:var(--m-site);border:2px solid var(--m-site-line)"></span>', 'P1 · Site (fence)'],
  ['<span class="zsw" style="background:color-mix(in srgb,var(--p2) 10%,transparent);border:2px dashed var(--p2)"></span>', 'P2 · No-fly zone 100 m'],
  ['<span class="zsw" style="border:2px dotted var(--m-zone3)"></span>', 'P3 · Approach area 1 km'],
  [sym('<rect x="-13" y="-6" width="26" height="12" fill="var(--m-corridor)" opacity=".35"/><path d="M-13 0 H13" stroke="var(--m-pline)" stroke-width="2"/>', 30, 14, '-15 -7 30 14'), 'Power line with corridor'],
  [sym('<path d="M-13 0 H13" stroke="var(--m-bearing)" stroke-width="1.8"/>', 30, 10, '-15 -5 30 10'), 'Bearing to drone'],
  [sym('<path d="M-13 0 H13" stroke="var(--m-bearing)" stroke-width="1.6" stroke-dasharray="2 4"/>', 30, 10, '-15 -5 30 10'), 'Bearing to pilot']];
 $('legend').innerHTML = LEG.map(l => l === 'sep' ? '<li class="sep"></li>' : `<li>${l[0]}<span>${l[1]}</span></li>`).join('');
 $('layersbox').open = false; if (window.innerWidth < 1200) $('legendbox').open = false;

 // ---------- camera picture-in-picture ----------
 const cam = $('cam');
 S.cam.manual = false; S.cam.userMin = false;
 $('camtabs').innerHTML = ['auto', ...site.nodes.map(n => n.id)].map(id => `<button data-cam="${id}" aria-pressed="${S.cam.pin === id}" title="${id === 'auto' ? 'Nearest camera follows the track' : 'Camera ' + id}">${id === 'auto' ? 'Auto' : id}</button>`).join('');
 document.querySelectorAll('[data-cam]').forEach(b => b.onclick = () => {
  S.cam.pin = b.dataset.cam; document.querySelectorAll('[data-cam]').forEach(x => x.setAttribute('aria-pressed', x === b));
  if (S.cam.pin !== 'auto') S.cam.snapReset = false;
 });
 const setCam = st => { cam.dataset.state = st; if (st !== 'min') requestAnimationFrame(SW.drawCamera) };
 $('cammin').onclick = () => { if (cam.dataset.state === 'min') { S.cam.userMin = false; setCam('normal') } else { S.cam.userMin = true; setCam('min') } };
 $('cammax').onclick = () => { S.cam.userMin = false; setCam(cam.dataset.state === 'max' ? 'normal' : 'max') };
 $('camlook').onclick = $('camlook2').onclick = () => { S.cam.manual = true; S.cam.userMin = false; syncCamUI() };
 document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (!$('tickpop').hidden) closePop(); else if (cam.dataset.state === 'max') setCam('normal'); else if (S.detail) { S.detail = null; SW.refreshPanel() }
 });
 // show one camera in the window (from a sensor node's card)
 SW.pinCam = id => {
  S.cam.pin = id; S.cam.snapReset = false; document.querySelectorAll('[data-cam]').forEach(x => x.setAttribute('aria-pressed', x.dataset.cam === id));
  S.cam.userMin = false; if (cam.dataset.state === 'min') setCam('normal');
 };
 let wasOn = false;
 const syncCamUI = SW.syncCamUI = function () {
  const t = S.t, detected = t >= sc.tDet, live = detected && t <= sc.LOST;
  S.cam.on = detected && t < sc.LOST + 6 && (S.cam.manual || (sc.tP2 !== null && t >= sc.tP2));
  if (S.cam.on && !wasOn && !S.cam.userMin && cam.dataset.state === 'min') setCam('normal');
  wasOn = S.cam.on;
  $('recdot').classList.toggle('on', S.cam.on);
  $('camlabel').textContent = S.cam.on ? `Camera ${S.cam.sel || ''} · ${S.cam.pin === 'auto' ? 'following ' + sc.id : 'manual'}` : live ? 'Camera ready · turns at P2' : 'Cameras on standby';
  $('camlook').hidden = S.cam.on || !live; $('camlook2').hidden = S.cam.on || !live; $('camtabs').hidden = !S.cam.on;
 };

 // ---------- replay timeline ----------
 $('scrub').max = sc.TMAX;
 // marks on the bar: one per alarm step (coloured by priority) and per guard action (dark).
 // A mark appears when it happens; pointing at it or clicking it shows what happened then (the timeline).
 function tickGroups() {
  const G = [];
  sc.events.filter(e => e[0] <= S.t).forEach(e => {
   const last = G[G.length - 1], item = { t: e[0], txt: e[1] };
   if (e[2]) { if (last && last.p && e[0] - last.t < 4) { last.items.push(item); last.p = Math.min(last.p, e[2]) } else G.push({ t: e[0], p: e[2], items: [item] }) }
   else if (last && last.p && e[0] - last.t <= 20) last.items.push(item);
   else G.push({ t: e[0], p: 0, items: [item] });
  });
  const A = [];
  S.hist.filter(h => h[0] <= S.t + .01).forEach(h => { const last = A[A.length - 1], item = { t: h[0], txt: h[1] }; if (last && h[0] - last.t < 1.5) last.items.push(item); else A.push({ t: h[0], p: 'act', items: [item] }) });
  return G.concat(A);
 }
 let groups = [], tickKey = '', popIdx = -1, pinned = false, hideT = null;
 const hideLater = () => { clearTimeout(hideT); hideT = setTimeout(closePop, 350) };
 $('tickpop').onmouseenter = () => clearTimeout(hideT);
 $('tickpop').onmouseleave = () => { if (!pinned) hideLater() };
 SW.renderTicks = force => {
  const k = sc.events.filter(e => e[0] <= S.t).length + '|' + S.hist.length + '|' + S.hist.filter(h => h[0] <= S.t + .01).length;
  if (!force && k === tickKey) return; tickKey = k;
  groups = tickGroups();
  $('ticks').innerHTML = groups.map((g, i) => `<button class="tick ${g.p === 'act' ? 'act' : g.p ? 'p' + g.p : 'p0'}" data-g="${i}" style="left:${g.t / sc.TMAX * 100}%" aria-label="${clock(g.t)} ${SW.esc(g.items[0].txt)}"></button>`).join('');
  // mouse-over shows what happened; a click keeps it open (and gives "Replay from here")
  document.querySelectorAll('#ticks .tick').forEach(b => {
   const i = +b.dataset.g;
   b.onmouseenter = () => { clearTimeout(hideT); if (popIdx !== i) { pinned = false; openPop(i) } };
   b.onmouseleave = () => { if (!pinned) hideLater() };
   b.onclick = e => { e.stopPropagation(); if (popIdx === i && pinned) closePop(); else { if (popIdx !== i) openPop(i); pinned = true } };
  });
  if (popIdx >= groups.length) closePop();
 };
 function openPop(i) {
  const g = groups[i], pop = $('tickpop'); if (!g) return; popIdx = i;
  const name = g.p === 'act' ? 'Guard action' : g.p ? `P${g.p} alarm` : 'Event';
  pop.innerHTML = `<div class="tp-hd"><b>${name}</b><button class="xbtn" aria-label="Close" title="Close">×</button></div><ul class="log">${g.items.map(it => `<li><time class="mono">${clock(it.t)}</time><span>${SW.esc(it.txt)}</span></li>`).join('')}</ul><button class="btn tp-go">Replay from here</button>`;
  pop.hidden = false;
  const bw = pop.parentElement.offsetWidth, pw = pop.offsetWidth, x = g.t / sc.TMAX * bw;
  pop.style.left = Math.max(0, Math.min(bw - pw, x - pw / 2)) + 'px';
  pop.querySelector('.xbtn').onclick = closePop;
  pop.querySelector('.tp-go').onclick = () => { S.t = Math.max(0, g.t - 3); S.cam.snapReset = true; S.playing = true; syncPlay(); closePop(); SW.refreshPanel(); SW.renderTicks(true) };
 }
 function closePop() { clearTimeout(hideT); $('tickpop').hidden = true; popIdx = -1; pinned = false }
 document.addEventListener('click', e => { if (!$('tickpop').hidden && !e.target.closest('#tickpop')) closePop() });
 const syncPlay = () => { $('play').textContent = S.playing ? 'Pause' : 'Play' };
 $('play').onclick = () => { if (!S.playing && S.t >= sc.TMAX) S.t = 0; S.playing = !S.playing; syncPlay() };
 $('scrub').oninput = e => { S.t = +e.target.value; S.cam.snapReset = true; SW.refreshPanel() };
 document.querySelectorAll('[data-sp]').forEach(b => b.onclick = () => { S.speed = +b.dataset.sp; document.querySelectorAll('[data-sp]').forEach(x => x.classList.toggle('on', x === b)) });
 $('reset').onclick = () => {
  Object.assign(S, { t: 0, playing: true, decision: null, reason: '', decidedAt: 0, hist: [], report: null, reportNo: 0, ackPrio: 5, bbk: true, detail: null });
  closePop(); if (SW.closeNode) SW.closeNode();
  Object.assign(S.cam, { on: false, sel: null, snap: null, snapAt: 0, snapCam: '', manual: false, userMin: false, snapReset: true });
  S.layers.follow = true; const fcb = document.querySelector('[data-layer=follow]'); if (fcb) fcb.checked = true;
  wasOn = false; setCam('min'); syncPlay(); SW.resetView(); SW.refreshPanel(); SW.updateMap(true);
 };
 const mmss = t => String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(Math.floor(t % 60)).padStart(2, '0');

 // ---------- routing ----------
 const ROUTES = ['sites', 'guard', 'admin', 'evidence', 'report'];
 let route = 'guard', adminDone = false;
 function go() {
  const h = (location.hash || '#guard').slice(1);
  route = ROUTES.includes(h) ? h : 'guard';
  ROUTES.forEach(r => $('v-' + r).hidden = r !== route);
  const nav = route === 'report' ? 'guard' : route;
  document.querySelectorAll('.roles a').forEach(a => { if (a.dataset.r === nav) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current') });
  const pg = $('v-' + route); if (pg && route !== 'guard') pg.scrollTop = 0;
  if (route === 'guard') { SW.invalidateMap(); SW.refreshPanel(); SW.updateMap(true) }
  if (route === 'report') { SW.renderReport(); $('v-report').scrollTop = 0 }
  if (route === 'sites') SW.renderSites();
  if (route === 'admin' && !adminDone) { SW.renderAdmin(); adminDone = true }
  if (route === 'evidence') SW.renderEvidence();
 }
 window.addEventListener('hashchange', go);
 window.addEventListener('resize', () => { if (route === 'sites') SW.renderSites() });

 // ---------- main loop ----------
 let last = performance.now(), acc = 0;
 function frame(now) {
  const dt = Math.min(.25, (now - last) / 1000); last = now;
  if (route === 'guard') {
   if (S.playing) { S.t = Math.min(sc.TMAX, S.t + dt * S.speed); if (S.t >= sc.TMAX) { S.playing = false; syncPlay() } }
   acc += dt;
   if (acc >= 1 / 30) {
    acc = 0;
    syncCamUI(); SW.updateMap(); SW.renderPanel(); SW.renderTicks(); if (SW.updateNodeCard) SW.updateNodeCard();
    if (cam.dataset.state !== 'min') SW.drawCamera();
    $('scrub').value = S.t; $('tlabel').textContent = mmss(S.t);
   }
  }
  $('clock').textContent = clock(S.t);
  requestAnimationFrame(frame);
 }
 syncPlay(); go(); SW.updateMap(true);
 requestAnimationFrame(frame);
})(window.SW);
