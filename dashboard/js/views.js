/* Pages outside the live map: police report (review, send, sent), All sites, Site admin, Evidence.
   The report is German because it goes to the German police; the console itself is English. */
(function (SW) {
 const { site, scenario: sc, S, esc, clock, $ } = SW;
 const D = window.SITE_DATA;
 const r1 = v => Math.round(v * 10) / 10;
 const de = n => String(n).replace('.', ',');

 // ---------- shared SVG site map (local metres, y up) ----------
 const AREAS = (D.areas || []).map(a => ({ kind: a.kind, xy: a.coords.map(SW.toXY) }));
 const WATERWAYS = (D.waterways || []).map(w => ({ kind: w.kind, xy: w.coords.map(SW.toXY) }));
 const EQUIP = site.equipment.map(e => ({ kind: e.kind, xy: e.ll ? e.ll.map(SW.toXY) : null, pt: e.point ? SW.toXY(e.point) : null }));
 const RW = { motorway: 6, trunk: 5.5, primary: 5, secondary: 4.2, tertiary: 3.6, unclassified: 2.8, residential: 2.6, living_street: 2.2, service: 1.6 };
 const PAPER = { land: '#ecede9', wood: '#dbe3d5', water: '#c9d8e0', grass: '#e2e7dc', residential: '#e5e4df', industrial: '#e0dfda', farmland: '#ebeae0', bld: '#d6d8d4', bldLine: '#c2c5c1', road: '#ffffff', roadCase: '#c7c4bb', pline: '#353b3e', corr: 'rgba(141,162,180,.3)', site: '#d0d8dc', siteLine: '#2b3337', equip: '#7b858a', p2: '#b35c00', p3: '#80888c', track: '#a3261b', node: '#1d5f78', ink: '#1b1b1b', halo: '#f2f1ec', label: '#5e6467' };
 const APP = { land: 'var(--m-land)', wood: 'var(--m-wood)', water: 'var(--m-water)', grass: 'var(--m-grass)', residential: 'var(--m-res)', industrial: 'var(--m-ind)', farmland: 'var(--m-farm)', bld: 'var(--m-bld)', bldLine: 'var(--m-bld-line)', road: 'var(--m-road)', roadCase: 'var(--m-road-case)', pline: 'var(--m-pline)', corr: 'color-mix(in srgb,var(--m-corridor) 30%,transparent)', site: 'var(--m-site)', siteLine: 'var(--m-site-line)', equip: 'var(--m-equip)', p2: 'var(--p2)', p3: 'var(--m-zone3)', track: 'var(--ink)', node: 'var(--accent)', ink: 'var(--ink)', halo: 'var(--surface)', label: 'var(--m-label)' };
 const bboxHit = (P, e) => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; P.forEach(p => { a = Math.min(a, p[0]); b = Math.min(b, p[1]); c = Math.max(c, p[0]); d = Math.max(d, p[1]) }); return !(c < e[0] || a > e[2] || d < e[1] || b > e[3]) };
 const pts = P => P.map(p => r1(p[0]) + ',' + r1(-p[1])).join(' ');
 // ext = [minx, miny, maxx, maxy]; pxW = rendered width in CSS px (sets text size)
 function mapSvg(ext, pal, pxW, body, opt = {}) {
  const [x0, y0, x1, y1] = ext, W = x1 - x0, H = y1 - y0, k = W / pxW;
  const ns = 'vector-effect="non-scaling-stroke"';
  let s = `<rect x="${x0}" y="${-y1}" width="${W}" height="${H}" fill="${pal.land}"/>`;
  ['farmland', 'residential', 'industrial', 'grass', 'wood', 'water'].forEach(kind => AREAS.forEach(a => { if (a.kind === kind && bboxHit(a.xy, ext)) s += `<polygon points="${pts(a.xy)}" fill="${pal[kind] || pal.grass}"/>` }));
  WATERWAYS.forEach(w => { if (bboxHit(w.xy, ext)) s += `<polyline points="${pts(w.xy)}" fill="none" stroke="${pal.water}" stroke-width="${w.kind === 'river' ? 6 : 2}" ${ns}/>` });
  if (opt.buildings !== false) site.buildings.forEach(b => { if (bboxHit(b, ext)) s += `<polygon points="${pts(b)}" fill="${pal.bld}" stroke="${pal.bldLine}" stroke-width=".6" ${ns}/>` });
  const roads = site.roads.filter(r => RW[r.kind] && bboxHit(r.xy, ext));
  roads.forEach(r => s += `<polyline points="${pts(r.xy)}" fill="none" stroke="${pal.roadCase}" stroke-width="${RW[r.kind] + 1.6}" stroke-linecap="round" stroke-linejoin="round" ${ns}/>`);
  roads.forEach(r => s += `<polyline points="${pts(r.xy)}" fill="none" stroke="${pal.road}" stroke-width="${RW[r.kind]}" stroke-linecap="round" stroke-linejoin="round" ${ns}/>`);
  if (opt.corridors !== false) site.corridors.forEach(c => s += `<polyline points="${pts(c)}" fill="none" stroke="${pal.corr}" stroke-width="100" stroke-linejoin="round"/>`);
  site.lines.forEach(l => s += `<polyline points="${pts(l.xy)}" fill="none" stroke="${pal.pline}" stroke-width="${l.kv >= 220 ? 2 : 1.4}" ${ns}/>`);
  s += `<polygon points="${pts(site.zoneP3)}" fill="none" stroke="${pal.p3}" stroke-width="1.3" stroke-dasharray="2 5" ${ns}/>`;
  s += `<polygon points="${pts(site.zoneP2)}" fill="${pal.p2}" fill-opacity=".06" stroke="${pal.p2}" stroke-width="1.7" stroke-dasharray="7 5" ${ns}/>`;
  s += `<polygon points="${pts(site.fence)}" fill="${pal.site}" stroke="${pal.siteLine}" stroke-width="1.6" ${ns}/>`;
  EQUIP.forEach(e => { if (e.pt) s += `<circle cx="${r1(e.pt[0])}" cy="${r1(-e.pt[1])}" r="${3 * k}" fill="${pal.equip}"/>`; else if (e.kind === 'busbar' || e.kind === 'bay') s += `<polyline points="${pts(e.xy)}" fill="none" stroke="${pal.equip}" stroke-width="1.2" ${ns}/>`; else s += `<polygon points="${pts(e.xy)}" fill="${pal.equip}"/>` });
  s += body(k, ns);
  // north arrow and scale bar
  const nx = x0 + 18 * k, ny = -y1 + 16 * k;
  s += `<path d="M${nx},${ny + 30 * k} L${nx},${ny + 8 * k} M${nx - 6 * k},${ny + 16 * k} L${nx},${ny + 6 * k} L${nx + 6 * k},${ny + 16 * k}" fill="none" stroke="${pal.ink}" stroke-width="1.6" ${ns}/><text x="${nx}" y="${ny + 4 * k}" text-anchor="middle" font-size="${12 * k}" font-family="${SW.F.head}" font-weight="700" fill="${pal.ink}">N</text>`;
  const nice = [50, 100, 200, 250, 500, 1000].find(v => v >= W / 7) || 1000, sx = x0 + 14 * k, sy = -y0 - 14 * k;
  s += `<path d="M${sx},${sy - 5 * k} V${sy} H${sx + nice} V${sy - 5 * k}" fill="none" stroke="${pal.ink}" stroke-width="1.6" ${ns}/><text x="${sx}" y="${sy - 9 * k}" font-size="${12 * k}" font-family="${SW.F.text}" fill="${pal.ink}" paint-order="stroke" stroke="${pal.halo}" stroke-width="${3 * k}">${nice} m</text>`;
  return `<svg viewBox="${r1(x0)} ${r1(-y1)} ${r1(W)} ${r1(H)}" preserveAspectRatio="xMidYMid slice" role="img" aria-label="${esc(opt.label || 'Site map')}">${s}</svg>`;
 }
 // extent around a set of points, padded, with a fixed aspect ratio
 function extent(P, pad, aspect) {
  let a = 1e9, b = 1e9, c = -1e9, d = -1e9; P.forEach(p => { a = Math.min(a, p[0]); b = Math.min(b, p[1]); c = Math.max(c, p[0]); d = Math.max(d, p[1]) });
  a -= pad; b -= pad; c += pad; d += pad;
  let w = c - a, h = d - b; if (w / h < aspect) { const n = h * aspect; a -= (n - w) / 2; c += (n - w) / 2 } else { const n = w / aspect; b -= (n - h) / 2; d += (n - h) / 2 }
  return [a, b, c, d];
 }
 const label = (p, txt, k, pal, o = {}) => `<text x="${r1(p[0] + (o.dx || 0) * k)}" y="${r1(-p[1] + (o.dy || 0) * k)}" text-anchor="${o.anchor || 'start'}" font-size="${(o.size || 12) * k}" font-family="${o.font || SW.F.text}" font-weight="${o.weight || 500}" fill="${o.fill || pal.ink}" paint-order="stroke" stroke="${pal.halo}" stroke-width="${3.2 * k}" stroke-linejoin="round">${esc(txt)}</text>`;

 // ---------- incident statistics for the report ----------
 const DE_ASSET = s => s.replace('Transformer', 'Transformator').replace('Control building', 'Betriebsgebäude').replace('Switchgear', 'Schaltanlage').replace('Switchyard', 'Schaltfeld');
 const DE_DIR = { N: 'nördlich', NE: 'nordöstlich', E: 'östlich', SE: 'südöstlich', S: 'südlich', SW: 'südwestlich', W: 'westlich', NW: 'nordwestlich' };
 const DE_EV = {
  'RF detection: 2.437 GHz OFDM, frequency hopping (Nodes A, B)': 'Funkerfassung 2,437 GHz OFDM mit Frequenzsprung (Sensoren A, B)',
  'Track T07 located by bearing from 4 nodes: P3 advisory': 'Track T07 durch Peilung von 4 Sensoren geortet, Hinweis P3 (Anflugbereich)',
  'Remote ID received: pilot position': 'Remote ID empfangen: Position des Steuerers',
  'Entered 100 m no-fly zone: P2 alarm': 'Einflug in die Flugverbotszone 100 m (§ 21h LuftVO), Alarm P2',
  'Camera turned to track automatically': 'Kamera automatisch auf das Objekt ausgerichtet',
  'Push alert sent to on-call manager': 'Bereitschaft per Push informiert',
  'Crossed the fence: P1 alarm': 'Überflug des Zauns, Alarm P1',
  'P1 push alert sent to on-call manager': 'Bereitschaft per Push informiert (P1)',
  'Left the fenced site': 'Verlassen des umzäunten Geländes',
  'Left the no-fly zone': 'Verlassen der Flugverbotszone',
  'RF signal lost': 'Funksignal verloren'
 };
 function stats(end) {
  let maxAlt = 0, minF = 1e9, maxV = 0, near = null, maxRssi = -200;
  for (let u = sc.tDet; u <= end; u += 1) {
   const tm = SW.telemetry(u); maxAlt = Math.max(maxAlt, tm.alt); minF = Math.min(minF, tm.fd); maxV = Math.max(maxV, tm.kmh);
   if (!near || tm.near.d < near.d) near = { name: tm.near.name, d: tm.near.d };
   tm.nodes.forEach(n => maxRssi = Math.max(maxRssi, n.rssi));
  }
  return { maxAlt, minF, maxV, near, maxRssi };
 }
 const hx16 = str => { let a = 0x811c9dc5, b = 0x1234567; for (const c of str) { a = Math.imul(a ^ c.charCodeAt(0), 16777619) >>> 0; b = Math.imul(b + c.charCodeAt(0), 2246822519) >>> 0 } return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0') };
 const sha = s => { const a = hx16(s), b = hx16(a), c = hx16(b), d = hx16(c); return a + b + c + d };
 function evidenceLog(upTo, lang) {
  const L = sc.events.filter(e => e[0] <= upTo).map(e => [e[0], lang === 'de' ? (DE_EV[e[1]] || e[1]) : e[1]]);
  S.hist.forEach(h => { if (h[0] <= upTo) L.push([h[0], lang === 'de' ? h[2] : h[1]]) });
  L.sort((a, b) => a[0] - b[0]);
  let prev = '0'.repeat(64);
  return L.map(([t, txt]) => { const h = sha(prev + t + txt); prev = h; return { t, txt, h } });
 }

 // ---------- police report (sent on confirm, can be withdrawn) ----------
 function reportMap(end) {
  const pal = PAPER, track = [];
  for (let u = sc.tDet; u <= end; u += 1) track.push(sc.pos(u));
  track.push(sc.pos(end));
  const tm = SW.telemetry(end), pilot = end >= sc.tRID;
  const focus = site.fence.concat(site.nodes.map(n => n.xy), track.filter(p => SW.polyDist(p[0], p[1], site.fence) < 420), pilot ? [sc.pilot] : []);
  const ext = extent(focus, 70, 716 / 400);
  return mapSvg(ext, pal, 716, (k, ns) => {
   let s = `<polyline points="${pts(track)}" fill="none" stroke="${pal.track}" stroke-width="2.6" stroke-linejoin="round" ${ns}/>`;
   // time marks at the key moments
   reportMarks(end).forEach(([u], i) => { const p = sc.pos(u); s += `<circle cx="${r1(p[0])}" cy="${r1(-p[1])}" r="${8 * k}" fill="${pal.track}" stroke="#fff" stroke-width="1.5" ${ns}/><text x="${r1(p[0])}" y="${r1(-p[1] + 4 * k)}" text-anchor="middle" font-size="${11 * k}" font-weight="700" font-family="${SW.F.text}" fill="#fff">${i + 1}</text>` });
   // last position
   const lp = tm.p; s += `<circle cx="${r1(lp[0])}" cy="${r1(-lp[1])}" r="${6 * k}" fill="none" stroke="${pal.track}" stroke-width="2" ${ns}/>`;
   // sensor nodes
   site.nodes.forEach(n => { s += `<circle cx="${r1(n.xy[0])}" cy="${r1(-n.xy[1])}" r="${5 * k}" fill="${pal.node}" stroke="#fff" stroke-width="1.2" ${ns}/>` + label(n.xy, 'Sensor ' + n.id, k, pal, { dx: n.xy[0] < 0 ? -8 : 8, dy: n.xy[1] > 0 ? -6 : 14, anchor: n.xy[0] < 0 ? 'end' : 'start', fill: pal.node, size: 11.5, weight: 600 }) });
   // pilot
   if (pilot) { const p = sc.pilot, q = 7 * k; s += `<path d="M${r1(p[0] - q)},${r1(-p[1] - q)} L${r1(p[0] + q)},${r1(-p[1] + q)} M${r1(p[0] + q)},${r1(-p[1] - q)} L${r1(p[0] - q)},${r1(-p[1] + q)}" stroke="${pal.track}" stroke-width="2.4" ${ns}/>` + label(p, 'Steuerer (Remote ID)', k, pal, { dx: 11, dy: 4 }) }
   // labels for the site and the zones
   const xs = site.fence.map(p => p[0]), botMid = [(Math.min(...xs) + Math.max(...xs)) / 2, Math.min(...site.fence.map(p => p[1]))];
   s += label(botMid, site.name, k, pal, { dy: 18, anchor: 'middle', font: SW.F.head, weight: 700, size: 13 });
   const z2 = site.zoneP2.reduce((b, p) => p[0] - p[1] < b[0] - b[1] ? p : b, site.zoneP2[0]);
   s += label(z2, 'Flugverbotszone 100 m', k, pal, { dx: 4, dy: 14, fill: pal.p2, size: 11.5, weight: 600 });
   return s;
  }, { label: 'Lagekarte des Vorfalls' });
 }

 const reportMarks = end => [[sc.tDet, 'Erste Erfassung'], [sc.tP2, 'Einflug Flugverbotszone'], [sc.tP1, 'Überflug Zaun'], [sc.tP1o, 'Verlassen des Geländes'], [sc.tP2o, 'Verlassen der Flugverbotszone']].filter(m => m[0] !== null && m[0] <= end);
 SW.renderReport = function () {
  const bar = $('sheetbar'), sheet = $('sheet'), rep = S.report;
  if (!rep) {
   sheet.hidden = true;
   bar.innerHTML = `<a class="btn" href="#guard">← Back to map</a><div class="nobox"><b>No police report yet.</b> It is sent when the guard confirms a threat.</div>`;
   return;
  }
  sheet.hidden = false;
  const sent = !rep.withdrawnAt, REF = rep.ref, end = Math.min(Math.max(rep.at, sc.tDet), sc.LOST), tm = SW.telemetry(end), st = stats(end);
  const pilot = end >= sc.tRID, from = DE_DIR[SW.compass(SW.brg([0, 0], sc.pos(sc.tDet)))];
  const pilotTxt = pilot ? `ca. ${tm.pilotDist} m ${DE_DIR[tm.pilotDir]} des Zauns${sc.pilotRoad ? ', Bereich ' + esc(sc.pilotRoad) : ''}` : 'nicht empfangen';
  const inside = st.minF < 0, live = end < sc.LOST;
  bar.innerHTML = `<a class="btn" href="#guard">← Back to map</a>` + (sent
   ? `<span class="sentline">✓ Sent to police at ${clock(rep.at)} · ${REF}</span>`
   : `<span class="wline">Withdrawn at ${clock(rep.withdrawnAt)} · police informed</span>`) + `<button class="btn" id="b-print">Print or save as PDF</button>`;
  const log = evidenceLog(end, 'de').map(e => `<tr><td class="mono" style="white-space:nowrap">${clock(e.t)}</td><td>${esc(e.txt)}<div class="hash">Prüfsumme ${e.h.slice(0, 40)}…</div></td></tr>`).join('');
  const snap = rep.snap ? `<figure class="snapfig"><img class="snap" src="${rep.snap}" alt="Wärmebild der Drohne, Kamera ${esc(rep.snapCam)}"><figcaption class="muted">Wärmebild Kamera ${esc(rep.snapCam || '–')}, ${clock(rep.snapAt)} Uhr, bei Bestätigung gesichert. Die Kamera verfolgt nur das Luftobjekt, keine Personen.</figcaption></figure>` : '<p class="muted">Kein Kamerabild gesichert.</p>';
  sheet.innerHTML = `<div class="rephead"><div><div class="muted" style="font-size:13px">Skywatch · Lagemeldung an die Polizei</div><h1>Unerlaubter Drohnenflug<br>${esc(site.name)}</h1><div class="muted" style="font-size:13px;margin-top:4px">${esc(site.voltage ? 'Umspannwerk ' + site.voltage + ' · ' : '')}${esc(site.place || '')}</div></div>
   <div style="text-align:right"><span class="stamp ${sent ? '' : 'draft'}">${sent ? 'GESENDET ' + clock(rep.at) : 'ZURÜCKGEZOGEN ' + clock(rep.withdrawnAt)}</span><div class="muted" style="margin-top:8px;font-size:13px">Az. ${REF}<br>28.11.2026</div></div></div>
   <div class="cols" style="margin-top:14px"><table><tr><th>An</th><td>Polizei, Lagezentrum (Beispiel)</td></tr><tr><th>Kopie</th><td>Sicherheitsleitung Netzbetreiber${rep.bbk ? '<br>Entwurf KRITIS-Meldung (BBK)' : ''}</td></tr></table>
   <table><tr><th>Von</th><td>Netzbetreiber (Beispiel), Leitstand</td></tr><tr><th>Rückruf</th><td>+49 30 5550 1820</td></tr></table></div>
   ${sent ? '' : `<p class="withdrawn">Diese Meldung wurde am 28.11.2026 um ${clock(rep.withdrawnAt)} Uhr vom Leitstand zurückgezogen: Einstufung als Bedrohung irrtümlich.</p>`}
   <h3>1 Zusammenfassung</h3><p style="margin:0">Am 28.11.2026 um ${clock(sc.tDet)} Uhr erfassten die passiven Funksensoren eine Drohne, die sich ${from} dem ${esc(site.name)} näherte. ${end >= (sc.tP2 ?? 1e9) ? 'Sie flog in die Flugverbotszone von 100 m um die Anlage ein (§ 21h Abs. 3 Nr. 3 LuftVO)' : 'Sie befand sich im Anflugbereich'}${inside ? `, überflog den Zaun und kam bis auf ${Math.round(st.near.d)} m an ${DE_ASSET(st.near.name)} heran` : ` und näherte sich bis auf ${Math.round(st.minF)} m dem Zaun`}. Der Steuerer wurde über Remote ID ${pilot ? pilotTxt.replace('ca.', 'etwa') + ' geortet' : 'nicht empfangen'}. Der Leitstand hat den Vorfall um ${clock(rep.at)} Uhr als Bedrohung bestätigt.</p>
   <h3>2 Lagekarte</h3><div class="repmap">${reportMap(end)}</div><ol class="marks">${reportMarks(end).map(m => `<li><span class="mono">${clock(m[0])}</span> ${m[1]}</li>`).join('')}</ol><p class="muted" style="font-size:12.5px;margin:6px 0 0">Flugweg aus Peilung (AoA) und Laufzeitdifferenz (TDOA) von 4 Sensoren, Genauigkeit ca. ± 20 m. Kartendaten © OpenStreetMap-Mitwirkende. Beispielstandort.</p>
   <h3>3 Kamerabild</h3>${snap}
   <h3>4 Objektdaten</h3><div class="cols"><table><tr><th>Objekt</th><td>Drohne (UAS), Track ${sc.id}</td></tr><tr><th>Erste Erfassung</th><td>${clock(sc.tDet)} Uhr</td></tr><tr><th>Letzte Position</th><td>${live ? clock(end) + ' Uhr, Flug dauert an' : clock(sc.LOST) + ' Uhr, Signal verloren'}</td></tr><tr><th>Max. Flughöhe</th><td>ca. ${st.maxAlt} m über Grund</td></tr><tr><th>Max. Geschwindigkeit</th><td>ca. ${st.maxV} km/h</td></tr><tr><th>Geringster Abstand</th><td>${inside ? Math.round(-st.minF) + ' m innerhalb des Zauns' : Math.round(st.minF) + ' m vor dem Zaun'}</td></tr><tr><th>Nächstes Objekt</th><td>${DE_ASSET(st.near.name)}, ${Math.round(st.near.d)} m</td></tr><tr><th>Steuerer</th><td>${pilotTxt}</td></tr></table>
   <table><tr><th>Frequenzband</th><td>${de(sc.rf.band)}</td></tr><tr><th>Mittenfrequenz</th><td>${de(sc.rf.fc)}</td></tr><tr><th>Bandbreite</th><td>${sc.rf.bw}</td></tr><tr><th>Modulation</th><td>OFDM, Frequenzsprung</td></tr><tr><th>Sprungkanäle</th><td>18</td></tr><tr><th>Tastgrad</th><td>${sc.rf.duty}</td></tr><tr><th>Verbindungen</th><td>Video-Downlink, Steuer-Uplink</td></tr><tr><th>Max. Pegel</th><td>${st.maxRssi} dBm</td></tr></table></div>
   <h3>5 Ablauf und Beweisprotokoll</h3><table>${log}</table><p class="muted" style="font-size:12.5px;margin:6px 0 0">Jeder Eintrag enthält die Prüfsumme des vorherigen (Hash-Kette), nachträgliche Änderungen sind erkennbar. Rohdaten werden nach 30 Tagen gelöscht.</p>
   <h3>6 KRITIS-Meldung (BBK)</h3><table><tr><th>Bewertung</th><td>Ein Überflug ist zuerst ein Fall für die Polizei. Eine Meldung an das BBK ist nötig, wenn die Versorgung erheblich gestört ist oder sein könnte.</td></tr><tr><th>Frist</th><td>Erstmeldung innerhalb von 24 Stunden, bis <b>29.11.2026, ${clock(sc.tDet).slice(0, 5)} Uhr</b></td></tr><tr><th>Auswirkung</th><td>keine festgestellt (vom Betreiber zu bestätigen)</td></tr><tr><th>Status</th><td>${rep.bbk ? 'Entwurf vorbereitet, Freigabe durch Sicherheitsleitung' : 'nicht vorbereitet'}</td></tr></table>
   <p class="muted" style="font-size:12.5px;margin-top:22px;border-top:1px solid #d1ccc0;padding-top:10px">Automatisch erstellt aus Sensordaten. Erfasst werden nur Metadaten (Frequenz, Pegel, Zeit, Peilung), keine Inhalte von Funkverkehr. Keine Abwehrmaßnahmen durch den Betreiber. Beispieldaten, fiktive Anlage an einem Berliner Beispielstandort. Seite 1 von 1</p>`;
  const pr = $('b-print'); if (pr) { if (window.self !== window.top) pr.hidden = true; else pr.onclick = () => { try { window.print() } catch (e) { } } }
 };

 // ---------- all sites ----------
 function nordStatus() {
  const t = S.t, d = S.decision;
  if (t < sc.tDet) return ['ok', 'All clear'];
  if (d === 'dismissed') return ['ok', 'All clear, last alert dismissed'];
  if (d === 'sent') return ['p1', 'Reported to police'];
  if (t > sc.LOST) return ['p3', 'Open alert, decision pending'];
  return S.prio === 1 ? ['p1', 'P1 · Threat inside the site'] : S.prio === 2 ? ['p2', 'P2 · Threat in no-fly zone'] : ['p3', 'P3 · Threat in approach area'];
 }
 const SITES = () => [
  { n: site.name, kv: site.voltage || '380/110 kV', st: nordStatus(), nodes: '4 of 4', m: 3, last: 'Today ' + clock(sc.tDet).slice(0, 5), x: .36, y: .3, live: true },
  { n: 'Umspannwerk Ost', kv: '220/110 kV', st: ['fault', 'Node C offline since 11:40'], nodes: '3 of 4', m: 2, last: '25 Nov, reported', x: .8, y: .36 },
  { n: 'Umspannwerk Hafen', kv: '110/20 kV', st: ['ok', 'All clear'], nodes: '4 of 4', m: 0, last: 'None in 12 weeks', x: .64, y: .72 },
  { n: 'Umspannwerk Süd', kv: '110/20 kV', st: ['ok', 'All clear'], nodes: '4 of 4', m: 1, last: '12 Nov, dismissed', x: .4, y: .8 },
  { n: 'Schaltwerk West', kv: '110 kV', st: ['ok', 'All clear'], nodes: '4 of 4', m: 0, last: '2 Oct, dismissed', x: .12, y: .55 }];
 const STC = { ok: 'var(--ok)', p1: 'var(--p1)', p2: 'var(--p2)', p3: 'var(--p3)', fault: 'var(--dim)' };
 SW.renderSites = function () {
  const R = SITES(), need = R.filter(r => r.st[0] !== 'ok').length;
  $('sites-h').textContent = `${R.length} sites, ${need === 0 ? 'all clear' : need === 1 ? '1 needs attention' : need + ' need attention'}`;
  $('sitelist').innerHTML = R.map(r => `<div class="site ${r.live ? 'live' : ''} ${r.st[0]}" ${r.live ? 'role="link" tabindex="0" data-go="guard"' : ''}><div style="display:flex;justify-content:space-between;gap:8px"><h2>${esc(r.n)}</h2><span class="dim">${r.kv}</span></div><div class="st"><i class="dot" style="background:${STC[r.st[0]]}"></i>${esc(r.st[1])}</div><dl class="kv"><dt>Nodes online</dt><dd>${r.nodes}</dd><dt>Threats this month</dt><dd>${r.m}</dd><dt>Last incident</dt><dd>${r.last}</dd></dl>${r.live ? '<span class="dim">Open guard view →</span>' : ''}</div>`).join('');
  document.querySelectorAll('[data-go]').forEach(el => { el.onclick = () => location.hash = '#guard'; el.onkeydown = e => { if (e.key === 'Enter') location.hash = '#guard' } });
  const sv = $('regionsvg'), W = sv.clientWidth || 900, H = sv.clientHeight || 230;
  sv.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const P = R.map(r => [24 + r.x * (W - 48), 20 + r.y * (H - 40)]), E = [[0, 1], [0, 4], [0, 3], [1, 2], [2, 3], [3, 4]];
  sv.innerHTML = E.map(([a, b]) => `<line x1="${P[a][0]}" y1="${P[a][1]}" x2="${P[b][0]}" y2="${P[b][1]}" stroke="var(--m-pline)" stroke-opacity=".45" stroke-width="2"/>`).join('') +
   R.map((r, i) => `<circle cx="${P[i][0]}" cy="${P[i][1]}" r="${r.st[0] === 'ok' ? 7 : 10}" fill="${STC[r.st[0]]}" stroke="var(--surface)" stroke-width="2"/>${r.st[0] === 'p1' ? `<circle cx="${P[i][0]}" cy="${P[i][1]}" r="17" fill="none" stroke="var(--p1)" stroke-width="2"/>` : ''}<text x="${P[i][0] + (r.x > .7 ? -18 : 18)}" y="${P[i][1] + 5}" text-anchor="${r.x > .7 ? 'end' : 'start'}" fill="var(--ink)" font-size="13.5" font-weight="500" font-family="${SW.F.text}" paint-order="stroke" stroke="var(--surface)" stroke-width="4">${esc(r.n)}</text>`).join('') +
   `<text x="${W - 16}" y="${H - 14}" text-anchor="end" fill="var(--dim)" font-size="13" font-family="${SW.F.text}">Grid 110 to 380 kV, schematic</text>`;
 };

 // ---------- site admin ----------
 const ALLOW = [['1581F5FKD239C00', 'UW-01 line inspection', 'Grid operator, own staff', 'Monthly overhead line check', '31 Dec 2026'], ['1668B2RQX0041A', 'Survey contractor', 'Geo Vermessung GmbH (sample)', 'Cable route survey, 2 to 4 Dec', '4 Dec 2026']];
 const CORNER = { A: 'North-west corner', B: 'North-east corner', C: 'South-east corner', D: 'South-west corner' };
 SW.renderAdmin = function () {
  $('admin-grid').innerHTML = `
  <div class="box full"><h2>Sensor nodes <span class="pill ok">4 of 4 online</span></h2><div class="scroll"><table class="t"><thead><tr><th>Node</th><th>Place</th><th>RF sensor</th><th>Camera</th><th>Clock</th><th>Last report</th><th>Status</th></tr></thead><tbody>
   ${site.nodes.map((n, i) => `<tr><td><b>Node ${n.id}</b></td><td>${CORNER[n.id]}</td><td>Direction finding + timing, 70 MHz to 6 GHz</td><td>PTZ thermal, turns to the track at P2</td><td>GPS locked</td><td>${['0.4', '0.6', '0.3', '0.5'][i]} s ago</td><td><span class="pill ok">Online</span></td></tr>`).join('')}
  </tbody></table></div></div>
  <div class="box full"><h2>Friendly drones (allow-list) <span class="dim" id="alcount"></span></h2>
   <p class="dim" style="margin:-4px 0 10px">Drones on this list are shown in blue and never raise an alarm. Matched by Remote ID serial.</p>
   <div class="scroll"><table class="t"><thead><tr><th>Remote ID serial</th><th>Name</th><th>Operator</th><th>Purpose</th><th>Valid until</th><th></th></tr></thead><tbody id="allow"></tbody></table></div>
   <form class="add" id="addform"><input id="f-serial" placeholder="Remote ID serial, e.g. 1581F5FKD23" required aria-label="Remote ID serial"><input id="f-name" placeholder="Name, e.g. Roof inspection" required aria-label="Name"><input id="f-op" placeholder="Operator" aria-label="Operator"><button class="btn primary">Add drone</button></form>
  </div>
  <div class="box"><h2>Zones</h2><table class="t"><tbody>
   <tr><td><span class="zkey p1">P1</span></td><td><b>Site</b><br><span class="dim">Inside the fence line</span></td><td>Alarm, red, push to on-call</td></tr>
   <tr><td><span class="zkey p2">P2</span></td><td><b>No-fly zone</b><br><span class="dim">100 m around the fence, § 21h (3) No. 3 LuftVO</span></td><td>Alarm, orange, push to on-call, camera turns</td></tr>
   <tr><td><span class="zkey p3">P3</span></td><td><b>Approach area</b><br><span class="dim">About 1 km around the fence</span></td><td>Advisory, yellow, logged, no push</td></tr>
   <tr><td></td><td><b>Power line corridors</b><br><span class="dim">Shown on the map only</span></td><td>No alarm. Power lines are not a no-fly zone under § 21h LuftVO.</td></tr>
  </tbody></table></div>
  <div class="box"><h2>Who gets reports</h2><table class="t"><tbody>
   <tr><td><b>Police</b><br><span class="dim">Landespolizei, situation centre</span></td><td class="mono">lagezentrum@polizei.example</td></tr>
   <tr><td><b>Authority</b><br><span class="dim">24 h KRITIS report (BBK), only if supply is affected</span></td><td class="mono">meldestelle@bbk.example</td></tr>
   <tr><td><b>Internal</b><br><span class="dim">Security lead on call</span></td><td class="mono">+49 30 5550 1820</td></tr>
  </tbody></table><p class="dim">Placeholder addresses. The prototype creates PDF and email only, no link to government systems.</p></div>
  <div class="box full"><h2>Notify on-call <span class="pill ok">Push active</span></h2><div class="scroll"><table class="t"><tbody>
   <tr><td><b>On-call security manager</b><br><span class="dim">Push to phone (ntfy)</span></td><td><b>P1</b> and <b>P2</b> at once, <b>P3</b> never</td><td style="text-align:right"><button class="btn" id="testpush">Send test alert</button></td></tr>
   <tr><td><b>Guard confirms</b><br><span class="dim">Second push with the police reference</span></td><td>Every confirmed threat</td><td></td></tr>
   <tr><td><b>Unacknowledged alarm</b><br><span class="dim">Escalation if the desk does not react</span></td><td>Repeat push after 2 min</td><td></td></tr>
  </tbody></table></div><p class="dim" id="testmsg" style="margin:8px 0 0">The console simulates the push here. The backend sends it with push_alert.py.</p></div>
  <div class="box full"><h2>Data and legal guardrails</h2><table class="t"><tbody>
   <tr><td><b>Metadata only</b></td><td>Frequency, signal strength, timing and bearing. Transmissions are never decoded.</td></tr>
   <tr><td><b>Cameras</b></td><td>Turn only to an air track and follow the drone, never the pilot. One still image per confirmed threat goes into the report.</td></tr>
   <tr><td><b>Detect and report</b></td><td>No jamming, no takeover. Countermeasures stay with the police.</td></tr>
   <tr><td><b>Retention</b></td><td>Raw detections deleted after <b>30 days</b>. Confirmed incidents kept for the legal reporting period.</td></tr>
  </tbody></table></div>`;
  const renderAllow = () => {
   $('allow').innerHTML = ALLOW.map((a, i) => `<tr><td class="mono">${esc(a[0])}</td><td><b>${esc(a[1])}</b></td><td>${esc(a[2])}</td><td>${esc(a[3])}</td><td style="white-space:nowrap">${esc(a[4])}</td><td><button class="btn" data-rm="${i}" style="padding:4px 10px">Remove</button></td></tr>`).join('');
   $('alcount').textContent = ALLOW.length + (ALLOW.length === 1 ? ' drone' : ' drones');
   document.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { ALLOW.splice(+b.dataset.rm, 1); renderAllow() });
  };
  renderAllow();
  $('testpush').onclick = () => { $('testmsg').textContent = 'Test alert queued at ' + new Date().toLocaleTimeString('de-DE') + ' (simulated here).' };
  $('addform').onsubmit = e => { e.preventDefault(); ALLOW.push([$('f-serial').value.trim(), $('f-name').value.trim(), $('f-op').value.trim() || 'Not given', 'Added by site admin', 'Open']); e.target.reset(); renderAllow() };
 };

 // ---------- evidence ----------
 const WEEKS = [0, 1, 0, 2, 1, 0, 1, 0, 2, 1, 1, 2], WL = ['7 Sep', '14', '21', '28', '5 Oct', '12', '19', '26', '2 Nov', '9', '16', '23'];
 const HRS = Array(24).fill(0);[[0, 1], [1, 2], [2, 2], [3, 1], [22, 1], [23, 1], [10, 1], [16, 1], [19, 1]].forEach(([h, v]) => HRS[h] = v);
 const R = site.R;
 // a past track: in from bearing a, closest point c (fraction of R, negative = inside), out to bearing b
 const pathFrom = (a, b, c, wob = 0) => { const dv = SW.dirv; return [dv(a).map(v => v * (R + 900)), dv(a + wob).map(v => v * (R + 420)), dv(a + 2 * wob).map(v => v * (R + 140)), dv((a + b) / 2).map(v => v * R * Math.max(.05, c)), dv(b).map(v => v * (R + 260)), dv(b + wob).map(v => v * (R + 800))] };
 const PAST = [
  { id: 'INC-06', start: '21 Nov 23:14', dur: '6 min', close: '40 m inside', rid: 'Yes', out: ['Dismissed', 'gy'], why: 'Friendly drone not on the list', path: pathFrom(230, 320, .3, 6) },
  { id: 'INC-05', start: '18 Nov 02:41', dur: '11 min', close: '120 m', rid: 'No', out: ['Reported', 'ok'], why: 'Police patrol attended 02:58', path: pathFrom(55, 110, 1.4, -5) },
  { id: 'INC-04', start: '9 Nov 01:12', dur: '4 min', close: '15 m inside', rid: 'No', out: ['Reported', 'ok'], why: 'Police report sent 01:19', path: pathFrom(30, 200, .1, 4) },
  { id: 'INC-03', start: '3 Nov 16:20', dur: '9 min', close: '60 m', rid: 'Yes', out: ['Dismissed', 'gy'], why: 'Our own test flight', path: pathFrom(175, 140, 1.2, 8) }];
 const ALL = [[40, 150, .3, 3], [55, 110, 1.4, -5], [30, 200, .1, 4], [45, 120, .8, 6], [60, 20, 1.3, -4], [25, 95, .6, 5], [50, 170, .4, -3], [35, 70, 1.1, 7], [175, 140, 1.2, 8], [195, 260, .9, -6], [265, 300, 1.5, 4]].map(a => pathFrom(...a));
 let sel = 'INC-07';
 function liveRow() {
  const d = S.decision, o = d === 'sent' ? ['Reported', 'ok'] : d === 'dismissed' ? ['Dismissed', 'gy'] : S.t >= sc.tDet ? ['Open', 'p2'] : ['Not started', 'gy'];
  const end = Math.min(Math.max(S.t, sc.tDet), sc.LOST), p = []; for (let u = sc.tDet; u <= end; u += 3) p.push(sc.pos(u)); p.push(sc.pos(end));
  let minF = 1e9; for (let u = sc.tDet; u <= end; u += 1) { const q = sc.pos(u); minF = Math.min(minF, SW.polyDist(q[0], q[1], site.fence)) }
  return { id: 'INC-07', start: '28 Nov ' + clock(sc.tDet).slice(0, 5), dur: S.t < sc.tDet ? '–' : Math.floor((end - sc.tDet) / 60) + ' min ' + Math.round((end - sc.tDet) % 60) + ' s', close: S.t < sc.tDet ? '–' : minF < 0 ? Math.round(-minF) + ' m inside' : Math.round(minF) + ' m', rid: S.t >= sc.tRID ? 'Yes' : 'Not yet', out: o, why: d === 'dismissed' ? S.reason : d === 'sent' ? 'Police report ' + S.report.ref : S.report && S.report.withdrawnAt ? 'Report withdrawn, decision open' : 'Waiting for the guard', path: p, live: true };
 }
 const miniExt = extent(site.zoneP2, 120, 1.6);
 const heatExt = extent(site.zoneP2, 330, 1.45);
 const trackSvg = (P, k, col, w) => P.length < 2 ? '' : `<polyline points="${pts(P)}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/><circle cx="${r1(P[0][0])}" cy="${r1(-P[0][1])}" r="${3.5 * k}" fill="${col}"/>`;
 SW.renderEvidence = function () {
  const mx = Math.max(...WEEKS);
  const ne = ALL.slice(0, 8);
  const road = sc.pilotRoad ? `the ${esc(sc.pilotRoad)} side` : 'the road side';
  $('evidence-grid').innerHTML = `
  <div class="box full"><div class="big4"><div><b>11</b><span>threats detected</span></div><div><b>5</b><span>confirmed and reported</span></div><div><b>73 %</b><span>between 22:00 and 05:00</span></div><div><b>4 min</b><span>median time to confirm</span></div></div>
   <div class="two"><div><h3 class="sub3">Threats per week</h3><div class="weeks">${WEEKS.map(v => `<div>${v || ''}<i style="height:${v / mx * 100}%;${v ? '' : 'background:none'}"></i></div>`).join('')}</div><div class="wlab">${WL.map(w => `<span>${w}</span>`).join('')}</div></div>
   <div><h3 class="sub3">Time of day</h3><div class="hours">${HRS.map((v, h) => `<i title="${String(h).padStart(2, '0')}:00 · ${v} threat${v === 1 ? '' : 's'}" style="${v ? `background:color-mix(in srgb,var(--accent) ${v * 38 + 18}%,var(--surface2))` : ''}"></i>`).join('')}</div><div class="hlab"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div><p class="dim" style="margin-top:10px">Darker cells: more threats in that hour.</p></div></div>
  </div>
  <div class="box full"><h2>Where drones come from <span class="dim">all 11 tracks, 12 weeks</span></h2><div class="two"><div class="minimap">${mapSvg(heatExt, APP, 560, k => ALL.map((P, i) => trackSvg(P, k, i < 8 ? 'var(--p2)' : 'var(--soft)', 2)).join(''), { label: 'All drone tracks around the site', buildings: false })}</div>
   <div><p style="font:700 20px/1.3 var(--f-head);margin:0 0 10px">8 of 11 drones came in from the north-east.</p><p style="color:var(--soft);margin:0 0 10px">Pilots stood on ${road} (Remote ID). A patrol stop or a fixed camera there is the obvious measure for the risk analysis.</p><dl class="kv"><dt>From north-east</dt><dd>${ne.length}</dd><dt>From south</dt><dd>2</dd><dt>From west</dt><dd>1</dd></dl></div></div></div>
  <div class="box full"><h2>Incidents</h2><div class="scroll"><table class="t"><thead><tr><th>Ref</th><th>Start</th><th>Duration</th><th>Closest to fence</th><th>Remote ID</th><th>Outcome</th></tr></thead><tbody id="incs"></tbody></table></div></div>
  <div class="box"><h2 id="d-title"></h2><div class="minimap" id="d-map" style="height:240px"></div><dl class="kv" id="d-kv" style="margin-top:12px"></dl></div>
  <div class="box"><h2>Evidence log <span class="dim">tamper-evident, each entry hashed</span></h2><ul class="log hashlog" id="d-log"></ul></div>`;
  syncEvidence();
 };
 function syncEvidence() {
  const rows = [liveRow(), ...PAST];
  $('incs').innerHTML = rows.map(r => `<tr class="click ${r.id === sel ? 'sel' : ''}" data-inc="${r.id}" tabindex="0"><td><b>${r.id}</b></td><td style="white-space:nowrap">${r.start}</td><td>${r.dur}</td><td>${r.close}</td><td>${r.rid}</td><td><span class="pill ${r.out[1]}">${r.out[0]}</span></td></tr>`).join('');
  document.querySelectorAll('[data-inc]').forEach(tr => { tr.onclick = () => { sel = tr.dataset.inc; syncEvidence() }; tr.onkeydown = e => { if (e.key === 'Enter') { sel = tr.dataset.inc; syncEvidence() } } });
  const r = rows.find(x => x.id === sel);
  $('d-title').innerHTML = `${r.id} <span class="pill ${r.out[1]}">${r.out[0]}</span>`;
  $('d-map').innerHTML = mapSvg(miniExt, APP, 420, k => trackSvg(r.path, k, r.out[1] === 'gy' ? 'var(--soft)' : 'var(--p1)', 2.4), { label: 'Track of ' + r.id, buildings: false });
  $('d-kv').innerHTML = `<dt>Start</dt><dd>${r.start}</dd><dt>Closest to fence</dt><dd>${r.close}</dd><dt>Remote ID</dt><dd>${r.rid}</dd><dt>Outcome</dt><dd>${esc(r.why)}</dd>${r.live && S.report ? `<dt>Police report</dt><dd><a href="#report">${S.report.withdrawnAt ? 'Open (withdrawn)' : 'Open'}</a></dd>` : ''}`;
  const L = r.live ? evidenceLog(Math.max(S.t, sc.tDet), 'en').map(e => [clock(e.t), e.txt, e.h])
   : [[r.start.split(' ')[2], 'First RF detection, Node B'], [r.start.split(' ')[2], 'Track located by bearing from 4 nodes'], ['', 'Guard decision: ' + r.out[0].toLowerCase()], ['', r.why]].map((l, i) => [...l, sha(r.id + i + l[1])]);
  $('d-log').innerHTML = L.map(l => `<li><time class="mono">${l[0] ? l[0].slice(0, 5) : ''}</time><span>${esc(l[1])}<br><span class="dim mono hashline">sha256 ${l[2].slice(0, 16)}…</span></span></li>`).join('');
 }
})(window.SW);
