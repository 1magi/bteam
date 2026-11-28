"""Turns OpenStreetMap data into data/site.js, the map data the dashboard draws. Standard library only.
Reads either an Overpass export (osm.json, "out geom") or a plain OpenStreetMap download (map.osm, XML,
from https://api.openstreetmap.org/api/0.6/map?bbox=west,south,east,north).

    python tools/build_site_data.py osm.json            # writes data/site.js
    python tools/build_site_data.py map.osm             # same, from the XML download
    python tools/build_site_data.py --placeholder       # fictional site, no download needed

Map data (c) OpenStreetMap contributors, ODbL. The attribution is shown on the map.
"""
import json
import math
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "data" / "site.js"

ROAD_KINDS = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified",
              "residential", "service", "track", "path", "footway", "cycleway", "living_street"}
AREA_MAP = {("natural", "wood"): "wood", ("landuse", "forest"): "wood", ("natural", "scrub"): "grass",
            ("natural", "grassland"): "grass", ("landuse", "grass"): "grass", ("landuse", "meadow"): "grass",
            ("leisure", "park"): "grass", ("natural", "water"): "water", ("landuse", "reservoir"): "water",
            ("landuse", "basin"): "water", ("landuse", "residential"): "residential",
            ("landuse", "industrial"): "industrial", ("landuse", "commercial"): "industrial",
            ("landuse", "farmland"): "farmland", ("landuse", "allotments"): "grass",
            ("leisure", "nature_reserve"): "wood"}


def r(p):
    return [round(p[0], 6), round(p[1], 6)]


def geom(el):
    return [r((g["lat"], g["lon"])) for g in el.get("geometry", []) if g]


def area_m2(coords):
    if len(coords) < 3:
        return 0
    lat0 = math.radians(coords[0][0])
    pts = [(c[1] * 111320 * math.cos(lat0), c[0] * 110540) for c in coords]
    return abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(pts, pts[1:] + pts[:1]))) / 2


def load_elements(path):
    """Elements in the Overpass "out geom" shape, from either JSON or OSM XML."""
    text = Path(path).read_text(encoding="utf-8-sig").lstrip()
    if text.startswith("{"):
        return json.loads(text).get("elements", [])
    if not text.startswith("<"):
        sys.exit("The file is neither OSM JSON nor OSM XML. Was the page saved as text?")
    if "<!DOCTYPE" in text[:2000] or "<!ENTITY" in text:
        sys.exit("Unexpected XML declarations in the file; not reading it.")
    root = ET.fromstring(text)
    nodes, ways, els = {}, {}, []
    tags = lambda e: {t.get("k"): t.get("v") for t in e.findall("tag")}
    for n in root.iter("node"):
        nodes[n.get("id")] = {"lat": float(n.get("lat")), "lon": float(n.get("lon"))}
        els.append({"type": "node", "id": n.get("id"), "lat": float(n.get("lat")), "lon": float(n.get("lon")), "tags": tags(n)})
    for w in root.iter("way"):
        g = [nodes[nd.get("ref")] for nd in w.findall("nd") if nd.get("ref") in nodes]
        ways[w.get("id")] = g
        els.append({"type": "way", "id": w.get("id"), "geometry": g, "tags": tags(w)})
    for rel in root.iter("relation"):
        members = [{"type": m.get("type"), "role": m.get("role"), "geometry": ways.get(m.get("ref"), [])}
                   for m in rel.findall("member") if m.get("type") == "way"]
        els.append({"type": "relation", "id": rel.get("id"), "members": members, "tags": tags(rel)})
    return els


def join_rings(parts):
    """Joins outer way pieces of a multipolygon into closed rings."""
    parts = [p[:] for p in parts if len(p) > 1]
    rings = []
    while parts:
        ring = parts.pop(0)
        while ring[0] != ring[-1]:
            for i, p in enumerate(parts):
                if p[0] == ring[-1]:
                    ring += p[1:]
                elif p[-1] == ring[-1]:
                    ring += p[::-1][1:]
                else:
                    continue
                parts.pop(i)
                break
            else:
                break
        rings.append(ring)
    return rings


def merge_rings(a, b):
    """Union of two closed rings that share an edge (two neighbouring yards of one substation), or None."""
    A, B = a[:-1], b[:-1]
    n, m = len(A), len(B)
    for i in range(n):
        p, q = A[i], A[(i + 1) % n]
        if p not in B or q not in B:
            continue
        j = B.index(p)
        if B[(j - 1) % m] == q:
            inner = [B[(j + k) % m] for k in range(1, m - 1)]   # B runs q -> p: walk on from p to q
        elif B[(j + 1) % m] == q:
            inner = [B[(j - k) % m] for k in range(1, m - 1)]   # B runs p -> q: walk back from p to q
        else:
            continue
        ring = [A[(i + 1 + k) % n] for k in range(n)] + inner
        return ring + [ring[0]]
    return None


def from_osm(path, name="Umspannwerk Nord"):
    els = load_elements(path)
    if not els:
        sys.exit("The file has no map elements.")
    site = {"name": name, "place": "Berlin, sample location", "voltage": "", "center": None, "fence": [],
            "equipment": [], "lines": [], "towers": [], "roads": [], "buildings": [], "areas": [], "waterways": []}
    subs = []
    for el in els:
        t = el.get("tags", {})
        g = geom(el) if el["type"] == "way" else []
        p = t.get("power")
        if el["type"] == "node":
            if p in ("tower", "pole"):
                site["towers"].append(r((el["lat"], el["lon"])))
            elif p == "transformer":
                site["equipment"].append({"kind": "transformer", "name": t.get("ref") or t.get("name") or "", "point": r((el["lat"], el["lon"]))})
            continue
        if el["type"] == "relation":
            # multipolygon areas (and substations drawn as multipolygons): join the outer members
            outer = join_rings([[r((q["lat"], q["lon"])) for q in m["geometry"] if q]
                                for m in el.get("members", []) if m.get("role") == "outer" and m.get("geometry")])
            kind = next((v for (k, val), v in AREA_MAP.items() if t.get(k) == val), None)
            for ring in outer:
                if p == "substation" and ring[0] == ring[-1]:
                    subs.append((area_m2(ring), t, ring))
                elif kind:
                    site["areas"].append({"kind": kind, "coords": ring})
            continue
        if not g:
            continue
        if p == "substation":
            subs.append((area_m2(g), t, g))
        elif p in ("line", "minor_line", "cable"):
            v = t.get("voltage", "").split(";")[0]
            # line names are left out: they often name the real substation
            site["lines"].append({"kv": int(v) // 1000 if v.isdigit() else 0, "name": "", "cable": p == "cable", "coords": g})
        elif p in ("transformer", "switchgear"):
            site["equipment"].append({"kind": p, "name": t.get("ref") or t.get("name") or "", "coords": g})
        elif p in ("busbar", "bay"):
            site["equipment"].append({"kind": p, "name": "", "coords": g})
        elif t.get("highway") in ROAD_KINDS:
            site["roads"].append({"kind": t["highway"], "name": t.get("name", ""), "coords": g})
        elif "building" in t:
            site["buildings"].append(g)
        elif t.get("waterway"):
            site["waterways"].append({"kind": t["waterway"], "coords": g})
        else:
            kind = next((v for (k, val), v in AREA_MAP.items() if t.get(k) == val), None)
            if kind and g[0] == g[-1]:
                site["areas"].append({"kind": kind, "coords": g})
    if not subs:
        sys.exit("No substation outline found in osm.json.")
    subs.sort(key=lambda s: s[0], reverse=True)
    _, t, g = subs[0]
    # a substation is often mapped as two yards side by side (for example 380 kV and 110 kV): join them
    volts = [v for v in t.get("voltage", "").split(";") if v.isdigit()]
    for _, t2, g2 in subs[1:]:
        same = (t2.get("name") and t2.get("name") == t.get("name")) or (t2.get("ref") and t2.get("ref") == t.get("ref"))
        merged = merge_rings(g, g2) if same and g[0] == g[-1] and g2[0] == g2[-1] else None
        if merged:
            g = merged
            volts += [v for v in t2.get("voltage", "").split(";") if v.isdigit() and v not in volts]
    site["fence"] = g[:-1] if g[0] == g[-1] else g
    volts = sorted(set(volts), key=int, reverse=True)
    site["voltage"] = "/".join(str(int(v) // 1000) for v in volts) + " kV" if volts else ""
    # real map data: the aerial photo lines up with the drawn site. The real name is not stored (the UI shows a sample name).
    site["real_map"] = True
    print("substation used as the fence:", t.get("name", "(no name)"), "|", t.get("operator", ""))
    lat = sum(p[0] for p in site["fence"]) / len(site["fence"])
    lon = sum(p[1] for p in site["fence"]) / len(site["fence"])
    site["center"] = r((lat, lon))
    # keep the file small: buildings within 1.3 km, everything else within 2 km of the site
    k = 111320 * math.cos(math.radians(lat))
    near = lambda c, m: any(math.hypot((q[0] - lat) * 110540, (q[1] - lon) * k) < m for q in c)
    site["buildings"] = [b for b in site["buildings"] if near(b, 1300)]
    site["towers"] = [q for q in site["towers"] if near([q], 2000)]
    for key in ("roads", "lines", "areas", "waterways"):
        site[key] = [o for o in site[key] if near(o["coords"], 2000)]
    site["equipment"] = [e for e in site["equipment"] if near(e.get("coords") or [e.get("point")], 400)]
    return site


def placeholder():
    lat0, lon0 = 52.5600, 13.2000
    k = 111320 * math.cos(math.radians(lat0))
    ll = lambda x, y: r((lat0 + y / 110540, lon0 + x / k))
    poly = lambda pts: [ll(x, y) for x, y in pts]
    fence = [(-185, 125), (175, 125), (175, -60), (115, -135), (-185, -135)]
    s = {"name": "Umspannwerk Nord", "place": "Berlin, sample location", "voltage": "380/110 kV", "center": ll(0, 0),
         "fence": poly(fence), "equipment": [], "lines": [], "towers": [], "roads": [], "buildings": [], "areas": [], "waterways": []}
    for name, x, y in (("T1", -35, 55), ("T2", -35, -25)):
        s["equipment"].append({"kind": "transformer", "name": name, "coords": poly([(x - 17, y + 22), (x + 17, y + 22), (x + 17, y - 22), (x - 17, y - 22), (x - 17, y + 22)])})
    for y in (100, 84):
        s["equipment"].append({"kind": "busbar", "name": "", "coords": poly([(-178, y), (-75, y)])})
    for y in (108, 92):
        s["equipment"].append({"kind": "busbar", "name": "", "coords": poly([(25, y), (168, y)])})
    s["buildings"].append(poly([(20, -60), (100, -60), (100, -115), (20, -115), (20, -60)]))
    for a, b, kv in (((-185, 60), (-1700, 275), 380), ((-185, -40), (-1700, -200), 380), ((175, 60), (1700, 170), 110)):
        L = math.hypot(b[0] - a[0], b[1] - a[1])
        pts = [(a[0] + (b[0] - a[0]) * d / L, a[1] + (b[1] - a[1]) * d / L) for d in [0] + list(range(160, int(L), 300)) + [L]]
        s["lines"].append({"kv": kv, "name": "", "cable": False, "coords": poly(pts)})
        s["towers"] += poly(pts[1:-1])
    s["roads"].append({"kind": "primary", "name": "Ringstraße", "coords": poly([(420, 2000), (385, 300), (430, -400), (395, -2000)])})
    s["roads"].append({"kind": "secondary", "name": "Feldweg", "coords": poly([(-430, 260), (-100, 300), (200, 310), (385, 300)])})
    s["roads"].append({"kind": "service", "name": "", "coords": poly([(175, -20), (410, -26)])})
    s["areas"].append({"kind": "wood", "coords": poly([(-380, 700), (-60, 640), (-20, 380), (-300, 330), (-380, 700)])})
    s["areas"].append({"kind": "wood", "coords": poly([(240, -520), (620, -480), (680, -800), (300, -860), (240, -520)])})
    s["areas"].append({"kind": "water", "coords": poly([(-1600, -300), (-700, -280), (-640, -700), (-1600, -760), (-1600, -300)])})
    s["areas"].append({"kind": "residential", "coords": poly([(600, 300), (1400, 300), (1400, 900), (600, 900), (600, 300)])})
    return s


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] != "--placeholder":
        site = from_osm(sys.argv[1])
    else:
        site = placeholder()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("// Generated by tools/build_site_data.py. Map data (c) OpenStreetMap contributors, ODbL.\n"
                   "window.SITE_DATA = " + json.dumps(site, separators=(",", ":"), ensure_ascii=False) + ";\n", encoding="utf-8")
    print(f"wrote {OUT} ({OUT.stat().st_size // 1024} KB): {len(site['lines'])} lines, {len(site['towers'])} towers, "
          f"{len(site['roads'])} roads, {len(site['buildings'])} buildings, {len(site['areas'])} areas")
