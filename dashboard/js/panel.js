/* Guard alerts.
   Notification strip: small cards at the top right of the map, one per threat, in the order they arrived
   (a new card slides in below the others). Each card gives the priority, distance to the fence, speed, and "Confirm and report".
   Tapping a card acknowledges it and opens the detail view (the right panel).
   Priority from the zone (P1 site, P2 no-fly zone, P3 approach area); P1 and P2 pulse until acknowledged.
   "Confirm and report" marks the threat hostile and sends the police report in one step.
   "Cancel" takes back a wrong classification (a sent report is withdrawn). Every step is logged. */
(function (SW) {
 const { scenario: sc, S, esc, clock, $ } = SW;
 const panel = $('panel'), guard = $('v-guard'), notes = $('notes');
 let lastKey = '', lastNoteKey = '';
 const seen = new Set(); // cards already shown (they slide in only once)
 const TITLE = { 1: 'Threat inside the site', 2: 'Threat in no-fly zone', 3: 'Threat in approach area', 4: 'Tracking outside approach area' };
 const SHORT = { 1: 'Inside the site', 2: 'In no-fly zone', 3: 'In approach area', 4: 'Outside approach area' };
 const REASONS = ['Friendly drone not on the list', 'Bird or clutter', 'Our own test flight', 'Other'];
 SW.reportRef = n => 'LP-2026-1128-07' + (n > 1 ? '/' + n : '');
 SW.refreshPanel = () => { lastKey = ''; lastNoteKey = ''; SW.renderPanel() };

 // threats on screen. The replay has one; a live feed can have several (one card each).
 // Cards are ordered by their last escalation, so the most recent change is at the bottom of the list.
 function threats(tm) {
  const steps = [sc.tDet, sc.tP2, sc.tP1].filter(x => x !== null && x <= S.t);
  return [{ id: sc.id, type: sc.type, tm, since: sc.tDet, changed: Math.max(...steps) }].sort((a, b) => a.changed - b.changed);
 }

 SW.renderPanel = function () {
  const t = S.t, quiet = t < sc.tDet, tm = SW.telemetry(t), pr = quiet ? 5 : tm.prio;
  S.prio = pr;
  if (quiet) { S.detail = null; seen.clear() }
  const open = !!S.detail;
  $('allclear').hidden = !quiet;
  guard.classList.toggle('hasnotes', !quiet);
  if (guard.classList.contains('nopanel') === open) { guard.classList.toggle('nopanel', !open); lastKey = ''; requestAnimationFrame(() => SW.invalidateMap()) }
  if (quiet) { if (notes.innerHTML) { notes.innerHTML = ''; lastNoteKey = '' } return }
  const unack = !S.decision && pr <= 2 && pr < S.ackPrio && tm.live;
  const set = (id, v) => { const e = $(id); if (e) e.textContent = v };

  // notification strip
  const nk = [pr, unack, S.decision, tm.live, S.report ? S.report.withdrawnAt : '', S.detail, S.reason].join('|');
  if (nk !== lastNoteKey) { lastNoteKey = nk; notes.innerHTML = threats(tm).map(th => noteHTML(th, pr, unack)).join(''); bindNotes() }
  set('n-fd', !tm.live ? 'Signal lost' : tm.fd < 0 ? 'Inside' : Math.round(tm.fd) + ' m');
  set('n-fdl', !tm.live || tm.fd < 0 ? '' : 'to fence');
  set('n-sp', tm.live ? tm.kmh + ' km/h' : '–');
  set('n-eta', !tm.live ? '' : tm.fd < 0 ? 'over the site' : tm.eta ? `hits fence in ${tm.eta} s` : 'moving away');

  // detail view
  if (!open) return;
  const ev = sc.events.filter(e => e[0] <= t).length;
  const key = [pr, unack, S.decision, ev, S.hist.length, tm.pilotVisible, tm.live].join('|');
  if (key !== lastKey) { lastKey = key; panel.innerHTML = cardHTML(tm, pr, unack); bind() }
  set('p-fd', !tm.live ? '–' : tm.fd < 0 ? 'Inside' : Math.round(tm.fd) + ' m');
  set('p-eta', !tm.live ? '' : tm.fd < 0 ? 'over the site' : tm.eta ? `reaches it in ${tm.eta} s` : 'moving away');
  set('p-alt', tm.alt + ' m'); set('p-sp', tm.kmh + ' km/h'); set('p-hd', String(tm.hdg).padStart(3, '0') + '° ' + SW.compass(tm.hdg));
  set('p-as', `${tm.near.name} · ${Math.round(Math.hypot(tm.near.d, tm.alt))} m`);
  tm.nodes.forEach(n => { set('r-' + n.id, n.rssi + ' dBm'); const b = $('rb-' + n.id); if (b) b.style.width = Math.max(4, Math.min(100, (n.rssi + 100) / 60 * 100)) + '%' });
  const fd = $('p-fdbox'); if (fd) fd.classList.toggle('hot', tm.fd < 0);
 };

 // ---------- notification card ----------
 function noteHTML(th, pr, unack) {
  const d = S.decision, rep = S.report, id = th.id, done = d === 'sent' || d === 'dismissed';
  const cls = (done ? 'done' : 'p' + Math.min(pr, 3)) + (unack ? ' unack' : '') + (S.detail === id ? ' sel' : '') + (seen.has(id) ? '' : ' enter');
  const head = d === 'sent' ? 'Reported to police' : d === 'dismissed' ? 'Dismissed' : SHORT[pr];
  let act;
  if (d === 'sent') act = `<span class="nstat ok">✓ ${rep.ref}</span>`;
  else if (d === 'dismissed') act = `<span class="nstat">${esc(S.reason)}</span>`;
  else act = `<button class="btn danger" data-confirm="${id}">Confirm and report</button>`;
  return `<article class="note ${cls}" data-open="${id}" tabindex="0" aria-label="${esc(th.type)} ${id}: ${head}. Open details">
   <div class="nhd">${done ? '' : `<b class="pb">P${Math.min(pr, 3)}</b>`}<span class="nt">${head}</span><time class="mono">${clock(th.since).slice(0, 5)}</time></div>
   <div class="nbd">
    <div class="nid">${SW.svg(24, 21, SW.airSym(SW.identity(), 8.5), '-12 -11 24 21')}<span>${esc(th.type)} · ${id}</span></div>
    <div class="nfigs"><div><b id="n-fd"></b> <small id="n-fdl"></small><span class="sub" id="n-eta"></span></div><div class="nsp"><b id="n-sp"></b></div></div>
    <div class="nact">${act}<span class="more">Details ›</span></div>
   </div></article>`;
 }
 function bindNotes() {
  notes.querySelectorAll('[data-open]').forEach(el => {
   el.onclick = e => { if (!e.target.closest('[data-confirm]')) SW.openDetail(el.dataset.open) };
   el.onkeydown = e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === el) { e.preventDefault(); SW.openDetail(el.dataset.open) } };
   seen.add(el.dataset.open);
  });
  notes.querySelectorAll('[data-confirm]').forEach(b => b.onclick = e => { e.stopPropagation(); confirmThreat() });
 }
 // open the detail view; opening it acknowledges a pulsing P1/P2 alarm (logged)
 SW.openDetail = function (id) {
  acknowledge();
  S.detail = id; SW.refreshPanel(); SW.updateMap(true); if (SW.renderTicks) SW.renderTicks(true);
  if (window.innerWidth <= 900) requestAnimationFrame(() => panel.scrollIntoView({ behavior: 'smooth', block: 'start' }));
 };
 function acknowledge() {
  const tm = SW.telemetry(S.t);
  if (!S.decision && S.prio <= 2 && S.prio < S.ackPrio && tm.live) S.hist.push([S.t, `P${S.prio} alarm acknowledged by guard`, `P${S.prio}-Alarm durch Leitstand quittiert`]);
  if (!S.decision) S.ackPrio = Math.min(S.ackPrio, S.prio);
 }

 // ---------- detail view (right panel) ----------
 function cardHTML(tm, pr, unack) {
  const d = S.decision, rep = S.report, done = d === 'sent' || d === 'dismissed', id = SW.identity();
  const cls = (done ? 'done' : 'p' + Math.min(pr, 3)) + (unack ? ' unack' : '');
  const head = d === 'sent' ? `Reported to police · ${clock(rep.at)}` : d === 'dismissed' ? `Dismissed · ${clock(S.decidedAt)}` :
   `<span class="prio"><b>P${Math.min(pr, 3)}</b>${TITLE[pr]}</span>`;
  const right = (unack ? '<button class="ack" id="b-ack">Acknowledge</button>' : `<span class="mono">${clock(sc.tDet)}</span>`) +
   '<button class="xbtn" id="b-close" aria-label="Close details" title="Close">×</button>';
  const pilot = tm.pilotVisible ? `${tm.pilotDist} m ${tm.pilotDir}${sc.pilotRoad ? ', ' + esc(sc.pilotRoad) : ''}` : 'Not yet located';
  let acts = '';
  if (!d) acts = (rep && rep.withdrawnAt ? `<div class="statusline warn">Report ${rep.ref} withdrawn · ${clock(rep.withdrawnAt)}</div>` : '') +
   `<div class="acts"><button class="btn danger big" id="b-confirm">Confirm and report</button><button class="btn big" id="b-dismiss">Dismiss</button></div>`;
  else if (d === 'dismissing') acts = `<p style="margin:2px 0 0">Why is this not a threat?</p><div class="chips">${REASONS.map(r => `<button class="chip" data-reason="${esc(r)}">${esc(r)}</button>`).join('')}</div><button class="btn" id="b-back">Back</button>`;
  else if (d === 'dismissed') acts = `<p style="margin:0 0 10px">Dismissed as <b>${esc(S.reason)}</b>. Kept in the evidence log for 30 days.</p><button class="btn" id="b-cancel">Cancel dismissal</button>`;
  else if (d === 'sent') acts = `<div class="statusline ok">✓ Police report sent · ${rep.ref}</div><dl class="kv"><dt>24 h BBK report</dt><dd>${rep.bbk ? 'Draft ready, due 29 Nov ' + clock(sc.tDet).slice(0, 5) : 'Not prepared'}</dd></dl><div class="acts" style="margin-top:12px"><a class="btn big" href="#report">Open report</a><button class="btn big" id="b-cancel">Cancel report</button></div>`;
  return `<div class="alert ${cls}"><div class="hd"><span>${head}</span><span class="hdr">${right}</span></div><div class="bd">
   <div class="ttype">${SW.svg(34, 30, SW.airSym(id, 12), '-17 -16 34 30')}<div><h2>${esc(sc.type)}</h2><span class="dim">Track ${sc.id}${tm.live ? '' : ' · signal lost'}</span></div></div>
   <div class="figs"><div class="fig" id="p-fdbox"><small>Distance to fence</small><b id="p-fd"></b><span class="sub" id="p-eta"></span></div><div class="fig"><small>Altitude</small><b id="p-alt"></b></div>
    <div class="fig"><small>Speed</small><b id="p-sp"></b></div><div class="fig"><small>Heading</small><b id="p-hd"></b></div>
    <div class="fig wide"><small>Closest asset</small><b id="p-as"></b></div>
    <div class="fig wide"><small>Pilot (Remote ID)</small><b>${pilot}</b></div></div>
   ${acts}
   <div class="sect"><h3>Signal (RF)</h3><dl class="kv"><dt>Band</dt><dd>${sc.rf.band}</dd><dt>Centre frequency</dt><dd>${sc.rf.fc}</dd><dt>Bandwidth</dt><dd>${sc.rf.bw}</dd><dt>Modulation</dt><dd>${sc.rf.mod}</dd><dt>Hopping</dt><dd>${sc.rf.hop}</dd><dt>Duty cycle</dt><dd>${sc.rf.duty}</dd><dt>Links</dt><dd>${sc.rf.link}</dd></dl>
    <div class="rssi">${SW.site.nodes.map(n => `<span>Node ${n.id}</span><i><span id="rb-${n.id}"></span></i><span class="mono" id="r-${n.id}"></span>`).join('')}</div></div>
   <p class="dim" style="margin:14px 0 0;font-size:13px">What happened when: point at the coloured marks in the bar below the map.</p>
  </div></div>`;
 }
 const after = () => { SW.refreshPanel(); SW.updateMap(true); if (SW.syncCamUI) SW.syncCamUI(); if (SW.renderTicks) SW.renderTicks(true) };
 // one click: mark hostile, save a camera still, send the police report (and prepare the BBK draft)
 function confirmThreat() {
  const t = S.t, no = (S.reportNo = (S.reportNo || 0) + 1), ref = SW.reportRef(no);
  if (!S.cam.on) { S.cam.manual = true; S.cam.on = true; S.cam.snapReset = true }
  const snap = SW.camSnapshot();
  S.decision = 'sent'; S.decidedAt = t; S.ackPrio = 0;
  S.report = { at: t, no, ref, withdrawnAt: null, bbk: S.bbk, snap, snapAt: t, snapCam: S.cam.sel || '' };
  S.hist.push([t, 'Confirmed as threat by guard, camera image saved', 'Durch Leitstand als Bedrohung bestätigt, Kamerabild gesichert']);
  S.hist.push([t, `Police report ${ref} sent` + (S.bbk ? ', BBK draft prepared' : ''), `Meldung ${ref} an Polizei versandt` + (S.bbk ? ', Entwurf KRITIS-Meldung erstellt' : '')]);
  after();
 }
 function bind() {
  const on = (id, fn) => { const e = $(id); if (e) e.onclick = fn };
  on('b-ack', () => { acknowledge(); SW.refreshPanel(); if (SW.renderTicks) SW.renderTicks(true) });
  on('b-close', () => { S.detail = null; SW.refreshPanel(); SW.updateMap(true) });
  on('b-confirm', confirmThreat);
  // take back a wrong classification: the report is withdrawn, the card is open again
  on('b-cancel', () => {
   const t = S.t;
   if (S.decision === 'sent') { S.report.withdrawnAt = t; S.hist.push([t, `Classification cancelled by guard, report ${S.report.ref} withdrawn (police informed)`, `Einstufung durch Leitstand zurückgenommen, Meldung ${S.report.ref} widerrufen (Polizei informiert)`]) }
   else S.hist.push([t, 'Dismissal cancelled by guard', 'Verwerfung durch Leitstand zurückgenommen']);
   S.decision = null; S.reason = ''; S.ackPrio = S.prio;
   after();
  });
  on('b-dismiss', () => { S.decision = 'dismissing'; SW.refreshPanel() });
  on('b-back', () => { S.decision = null; SW.refreshPanel() });
  panel.querySelectorAll('[data-reason]').forEach(b => b.onclick = () => {
   const t = S.t; S.decision = 'dismissed'; S.reason = b.dataset.reason; S.decidedAt = t; S.ackPrio = 0;
   S.hist.push([t, 'Dismissed by guard: ' + S.reason, 'Durch Leitstand verworfen: ' + S.reason]);
   after();
  });
 }
})(window.SW);
