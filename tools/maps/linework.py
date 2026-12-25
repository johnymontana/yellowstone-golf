#!/usr/bin/env python3
"""Stage 2 of the park map: read the linework and the lettering of the official National Park Service map.

  python tools/maps/linework.py          (needs PyMuPDF: pip install pymupdf)

The map is in the public domain (NPGallery asset dc30085e-3713-4a8f-856b-19ac1c566066). Its rivers, shores,
roads and boundaries were generalised by hand for this scale, which no automatic simplification of survey data
matches. Relief, land cover and all rendering are our own (park.py).

Writes CACHE/_park/linework.json, coordinates in pixels of the MAIN frame:
  lines   {layer: [[[x, y], ...], ...]}      areas {layer: [[ring, ring, ...], ...]}
  dots    {layer: [[x, y], ...]}             text  [{t, font, size, color, flat, glyphs: [[char, x, y], ...]}]
"""
from __future__ import annotations

import json
import math

import numpy as np
from shapely.geometry import LineString

from frame import MAIN, PARK

# Page point -> EPSG:3857, least squares fit of the drawn boundary on the surveyed one:
# median error 26 m on the ground, 90 % within 64 m.
AX, AY = (-1.23807638e07, 1.32735120e02, -1.45050446e-02), (5.64682023e06, -1.33006473e02, 5.80649682e-02)
#: Sheet pixels per page point.
PT = AX[1] / MAIN.px

LINES = {
    "Road - Big": "main", "Road - Small": "minor", "Road - Unpaved fill": "unpaved", "Park boundary lines": "boundary",
    "Continental Divide": "divide", "State boundary": "state", "Drainages - Big": "river", "Shorelines": "shore",
    "Waterfalls": "falls", "Bicycle": "trail",
}
AREAS = {"Open Water Fill": "water", "Caldera": "caldera", "Park Vignette": "ribbon", "Non-Park": "outside", "Grand Teton NP": "teton", "John D Rockefeller": "rockefeller"}
DOTS = {"Elevation dots": "peak", "Location dots": "place", "Geothermal dots": "thermal", "Town circles": "town"}


def sheet(x, y):
    return MAIN.pix(AX[0] + AX[1] * x + AX[2] * y, AY[0] + AY[1] * y + AY[2] * x)


def paths(items):
    """Sub-paths of one drawing as lists of sheet points, curves flattened to about a quarter pixel."""
    out, last = [], None

    def add(a, pts):
        nonlocal last
        if last is None or math.hypot(a[0] - last[0], a[1] - last[1]) > 1e-3:
            out.append([sheet(*a)])
        out[-1] += [sheet(*p) for p in pts]
        last = pts[-1]

    for it in items:
        if it[0] == "l":
            add((it[1].x, it[1].y), [(it[2].x, it[2].y)])
        elif it[0] == "c":
            q = np.array([[p.x, p.y] for p in it[1:5]])
            n = max(2, int(math.sqrt(np.hypot(*np.diff(q, axis=0).T).sum()) * 2.5))
            t = np.linspace(0, 1, n + 1)[1:, None]
            c = (1 - t) ** 3 * q[0] + 3 * (1 - t) ** 2 * t * q[1] + 3 * (1 - t) * t * t * q[2] + t**3 * q[3]
            add(tuple(q[0]), [tuple(p) for p in c])
        elif it[0] == "re":
            r = it[1]
            add((r.x0, r.y0), [(r.x1, r.y0), (r.x1, r.y1), (r.x0, r.y1), (r.x0, r.y0)])
        elif it[0] == "qu":
            q = it[1]
            add((q.ul.x, q.ul.y), [(q.ur.x, q.ur.y), (q.lr.x, q.lr.y), (q.ll.x, q.ll.y), (q.ul.x, q.ul.y)])
    return out


def thin(p, tol):
    if len(p) > 2:
        p = LineString(p).simplify(tol, preserve_topology=False).coords
    return [[round(float(x), 1), round(float(y), 1)] for x, y in p]


def lettering(page):
    """Text runs in drawing order. Curved names arrive as short straight fragments: join the ones that follow on."""
    runs = []
    for b in page.get_text("rawdict")["blocks"]:
        for ln in b.get("lines", []):
            for s in ln["spans"]:
                if any(c["c"].strip() for c in s["chars"]):
                    runs.append(dict(font=s["font"].split("+")[-1].split("Std-")[-1], size=round(s["size"], 1), color="#%06x" % s["color"],
                                     dir=ln["dir"], block=b["number"], ch=[(c["c"], *c["origin"]) for c in s["chars"]]))
    groups = []
    for s in runs:
        g = groups[-1] if groups else None
        if g:
            q = g[-1]
            flat = abs(s["dir"][1]) < 1e-3 and abs(q["dir"][1]) < 1e-3
            ex, ey = q["ch"][-1][1] + q["dir"][0] * q["size"] * 0.55, q["ch"][-1][2] + q["dir"][1] * q["size"] * 0.55
            gap = math.hypot(s["ch"][0][1] - ex, s["ch"][0][2] - ey)
            turn = s["dir"][0] * q["dir"][0] + s["dir"][1] * q["dir"][1]
            alike = all(q[k] == s[k] for k in ("font", "size", "color"))
            if alike and ((flat and s["block"] == q["block"]) or (not flat and gap < 4.2 * s["size"] and turn > 0.6)):
                g.append(s)
                continue
        groups.append([s])
    out = []
    for g in groups:
        flat = all(abs(s["dir"][1]) < 1e-3 for s in g)
        out.append(dict(t=("|" if flat else "").join("".join(c[0] for c in s["ch"]) for s in g), font=g[0]["font"], size=g[0]["size"], color=g[0]["color"],
                        flat=flat, glyphs=[[c, *(round(v, 1) for v in sheet(x, y))] for s in g for c, x, y in s["ch"]]))
    return out


def main():
    import pymupdf

    page = pymupdf.open(PARK / "nps.pdf")[0]
    out = dict(lines={}, areas={}, dots={}, creeks=[], text=lettering(page))
    for g in page.get_drawings():
        layer = g.get("layer") or ""
        for table, kind in ((LINES, "lines"), (AREAS, "areas"), (DOTS, "dots")):
            name = next((v for k, v in table.items() if layer.startswith(k)), None)
            if not name:
                continue
            p = paths(g["items"])
            if kind == "lines":
                out[kind].setdefault(name, []).extend(thin(q, 0.25) for q in p)
            elif kind == "areas":
                fill = "" if g["fill"] is None or min(g["fill"]) < 0.99 or name == "outside" else ".inner"
                out[kind].setdefault(name + fill, []).append([thin(q, 0.25) for q in p if len(q) > 3])
            else:
                r = g["rect"]
                out[kind].setdefault(name, []).append([round(v, 1) for v in sheet((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2)])
        # Small rivers sit on an unnamed layer: tapered shapes, and strokes of 0.36 and 0.58 pt.
        if layer == "":
            blue = lambda c: c and abs(c[0] - 0.282) < 0.02 and abs(c[2] - 0.863) < 0.02
            if g["type"] == "f" and blue(g["fill"]):
                out["areas"].setdefault("creek", []).append([thin(q, 0.28) for q in paths(g["items"]) if len(q) > 3])
            elif g["type"] == "s" and blue(g["color"]):
                out["lines"].setdefault("creek%.2f" % g["width"], []).extend(thin(q, 0.25) for q in paths(g["items"]))
    (PARK / "linework.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    for k in ("lines", "areas", "dots"):
        print(k, {n: len(v) for n, v in out[k].items()})
    print("text", len(out["text"]), "bytes", (PARK / "linework.json").stat().st_size)


if __name__ == "__main__":
    main()
