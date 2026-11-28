/* APP-6 (NATO) / MIL-STD-2525 style symbols as SVG strings.
   Frame shape = battle dimension + standard identity, fill = identity colour, icon = function. */
(function (SW) {
 const ID = SW.ID = { unknown: '#FFFF80', hostile: '#FF8080', friend: '#80E0FF', neutral: '#AAFFAA', pending: '#FFFF80' };
 // air frames are open at the bottom
 function airPath(id, r) {
  const h = r * .55;
  if (id === 'hostile') return `M${-r},${h} L${-r},${-r * .1} L0,${-r * 1.1} L${r},${-r * .1} L${r},${h}`;
  if (id === 'unknown') return `M${-r},${h} L${-r},${-r * .05} A${r * .5},${r * .5} 0 0 1 ${-r * .42},${-r * .8} A${r * .5},${r * .5} 0 0 1 ${r * .42},${-r * .8} A${r * .5},${r * .5} 0 0 1 ${r},${-r * .05} L${r},${h}`;
  if (id === 'neutral') return `M${-r},${h} L${-r},${-r * .9} L${r},${-r * .9} L${r},${h}`;
  return `M${-r},${h} L${-r},0 A${r},${r} 0 0 1 ${r},0 L${r},${h}`;
 }
 const uav = r => `<path d="M${-r * .62},${-r * .3} L0,${r * .06} L${r * .62},${-r * .3} L${r * .62},${-r * .06} L0,${r * .32} L${-r * .62},${-r * .06}Z" fill="#000"/>`;
 SW.airSym = (id, r = 14) => { const d = airPath(id, r); return `<path d="${d}" fill="none" stroke="var(--m-land)" stroke-width="${r * .38}"/><path d="${d}Z" fill="${ID[id]}"/><path d="${d}" fill="none" stroke="#000" stroke-width="${r * .12}"/>${uav(r)}` };
 // land frames: friend equipment = circle, unknown = quatrefoil, hostile = diamond
 SW.landSym = (id, r, glyph) => {
  let sh;
  if (id === 'friend') sh = `<circle r="${r}"/>`;
  else if (id === 'hostile') sh = `<path d="M0,${-r * 1.25} L${r * 1.25},0 L0,${r * 1.25} L${-r * 1.25},0Z"/>`;
  else { const q = r * .62, a = r * .56; sh = `<path d="M${-q},${-q} A${a},${a} 0 0 1 ${q},${-q} A${a},${a} 0 0 1 ${q},${q} A${a},${a} 0 0 1 ${-q},${q} A${a},${a} 0 0 1 ${-q},${-q}Z"/>` }
  return `<g fill="${ID[id]}" stroke="#000" stroke-width="${r * .12}">${sh}<g fill="#000" stroke="none">${glyph(r)}</g></g>`;
 };
 SW.gSensor = r => `<path d="M${-r * .45},${r * .4} L0,${-r * .35} L${r * .45},${r * .4}" fill="none" stroke="#000" stroke-width="${r * .13}"/><circle cy="${-r * .42}" r="${r * .15}"/><path d="M${-r * .42},${-r * .72} A${r * .5},${r * .5} 0 0 1 ${r * .42},${-r * .72}" fill="none" stroke="#000" stroke-width="${r * .1}"/>`;
 SW.gPerson = r => `<circle cy="${-r * .34}" r="${r * .2}"/><path d="M${-r * .3},${r * .5} L${-r * .22},${-r * .07} L${r * .22},${-r * .07} L${r * .3},${r * .5}Z"/>`;
 SW.camGlyph = (x, y, s, on) => `<g transform="translate(${x} ${y})"><rect x="${-s}" y="${-s * .6}" width="${s * 1.4}" height="${s * 1.2}" rx="${s * .2}" fill="${on ? '#ff4d40' : 'var(--surface)'}" stroke="var(--ink)" stroke-width="1.2"/><path d="M${s * .4},${-s * .3} L${s},${-s * .6} L${s},${s * .6} L${s * .4},${s * .3}Z" fill="${on ? '#ff4d40' : 'var(--surface)'}" stroke="var(--ink)" stroke-width="1.2"/></g>`;
 SW.svg = (w, h, body, vb) => `<svg width="${w}" height="${h}" viewBox="${vb || `${-w / 2} ${-h / 2} ${w} ${h}`}" aria-hidden="true">${body}</svg>`;
})(window.SW);
