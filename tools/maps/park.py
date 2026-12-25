#!/usr/bin/env python3
"""Stage 3 of the park map: relief, land cover and water as images without type, everything else as data.

  python tools/maps/park.py [--only colour survey far data] [--fresh]

Writes public/maps/:
  park-2048.webp, park-4096-<row><col>.webp      the sheet in natural colour, whole and in 4 x 4 tiles
  survey-2048.webp, survey-4096-<row><col>.webp  the same country as a pencil survey on paper
  park-far.webp                                  the country around the sheet
  park.json                                      frames, linework and names (park_names.py)
"""
from __future__ import annotations

import argparse
import json
import time

import numpy as np
from scipy import ndimage as ni

from carto import hex3, inner_ramp, lay, multiply, noise, relief, rings, save_webp, shade, smooth
from frame import FAR, MAIN, PARK
from common import ROOT

OUT = ROOT / "public" / "maps"
#: Sheet pixels per point of the official map: its line weights and vignettes are given in points.
PT = 2.983
GROUND = 0.7125  # cos(latitude): Mercator metres to metres on the ground

FOREST, REGROWTH, MEADOW, WET, ALPINE = "#c4d0c7", "#ccd6c7", "#eae3d0", "#d8e1d1", "#f0f2f3"
WATER, WATER_EDGE = "#c1e0ef", "#91cbe6"
#: What is left of the colours far outside the park.
VEIL = "#e9eeea"


def filled(a):
    if not np.isnan(a).any():
        return a
    i = ni.distance_transform_edt(np.isnan(a), return_distances=False, return_indices=True)
    return a[tuple(i)]


#: Open country in the 1970s survey: farmland, grass, shrub, bogs, bare ground, tundra near the woods.
OPEN70 = (11, 12, 13, 14, 16, 21, 31, 32, 33, 51, 53, 61, 62, 73)


def land(z, now, before, seventies, sigma):
    """Land cover as weights 0..1.

    A third of the park is shrub and grass in today's survey, because it burnt in 1988: on the ground that is young
    forest, and the park's own maps show it as woods. Meadow is therefore what was open in the 1970s survey as well;
    today's 30 m pixels then give it its true edge."""
    f = lambda m, s=sigma: ni.gaussian_filter(m.astype("f4"), s)
    trees = lambda c: np.isin(c, (41, 42, 43))
    bare = ~trees(now) & ~trees(before)
    known = seventies > 0
    near = ni.binary_dilation(np.isin(seventies, OPEN70), iterations=5)
    meadow = bare & (near | (now == 95) | (~known & (z < 2450)))
    # Lone pixels are survey noise, not clearings.
    meadow = ni.median_filter(meadow.astype("u1"), 5) > 0
    line = 2860 + 45 * noise(z.shape, 14, 5) + 35 * noise(z.shape, 4, 6)
    # Above the trees the map goes white: tundra and rock in the 1970s survey, and bare ground today.
    bald = np.isin(seventies, (74, 81, 82, 83, 84, 85)) & (z > 2600) | (bare & (z > line)) | ((now == 31) & (before == 31) & (z > 2600))
    bald = ni.median_filter(bald.astype("u1"), 3) > 0
    young = bare & ~meadow & ~bald & (now != 11) & (now != 90)
    # The tree line is a gradual thing: white grows out of the green with height.
    top = f(bald, 1.8) * (0.55 + 0.45 * smooth(2700, 3150, z))
    return dict(meadow=f(meadow & ~bald), young=f(young, 1.6), wet=f(((now == 95) | (now == 90)) & meadow, 1.2), bald=top)


def paint(z, w, k=1.0):
    """Natural colour, before relief. `k` scales the texture grain for coarser images."""
    rgb = np.ones(z.shape + (3,), "f4") * hex3(FOREST)
    rgb = lay(rgb, w["young"] * 0.6, REGROWTH)
    rgb = lay(rgb, w["meadow"], MEADOW)
    rgb = lay(rgb, w["wet"] * 0.12, WET)
    rgb = lay(rgb, w["bald"], ALPINE)
    # A mere hint of texture: a fine stipple in the open, a softer and slightly larger one in the woods.
    wood = 1 - np.maximum(w["meadow"], w["bald"])
    fine, coarse = noise(z.shape, 0.6, 3), noise(z.shape, 1.5, 4)
    rgb *= (1 + k * (0.007 * fine + 0.008 * coarse * (0.5 + 0.7 * wood)) * (1 - 0.8 * w["bald"]))[..., None]
    # Tree tops stand above clearings: light on the north-west edge of a wood, shade on its south-east edge.
    e = ni.gaussian_filter(wood, 0.8)
    lip = ni.shift(e, (1, 1), order=1) - ni.shift(e, (-1, -1), order=1)
    return rgb * (1 - 0.06 * k * lip)[..., None]


def bumped(z):
    """Resolution bumping: most of the detail from the real surface, the big forms from a smoothed one."""
    return 0.6 * ni.gaussian_filter(z, 0.9) + 0.4 * ni.gaussian_filter(z, 4.0)


def signal(name, fresh, fn):
    p = PARK / name
    if fresh or not p.exists():
        np.save(p, fn())
    return np.load(p)


def seventies():
    from rasterio.features import rasterize
    from rasterio.transform import from_origin

    d = json.loads((PARK / "cover70.json").read_text())
    return rasterize([(f["geometry"], f["code"]) for f in d], out_shape=(MAIN.h, MAIN.w), transform=from_origin(MAIN.x0, MAIN.y0, MAIN.px, MAIN.px), fill=0).astype("u1")


def light(rgb, s, z, w):
    """Shadows turn from grey-green in the woods to clear blue-violet on high open ground, and contrast grows with height."""
    high = np.maximum(w["bald"], 0.4 * smooth(2600, 3000, z))[..., None]
    sh = hex3("#90b5cf") * (1 - high) + hex3("#a4b1cf") * high
    s = np.tanh(s * (1.05 + 0.75 * smooth(2350, 2850, z)))
    return shade(rgb, s, ks=0.92, kl=1.0, shadow=sh)


def colour(line, fresh):
    z = filled(np.load(PARK / "main_dem.npy"))
    cell = MAIN.px * GROUND
    s = signal("main_relief.npy", fresh, lambda: relief(bumped(z), cell, ve=3.0))
    now = np.load(PARK / "main_lc24.npy")
    w = land(z, now, np.load(PARK / "main_lc85.npy"), seventies(), 0.7)
    rgb = paint(z, w)
    rgb = light(rgb, s, z, w)
    np.save(PARK / "bare_colour.npy", (rgb[::2, ::2] * 255).astype("u1"))
    shape = z.shape

    # Neighbouring parks, boundary ribbon, lakes, caldera, the veil over everything outside: the official order.
    park = rings(shape, [[r] for r in line["areas"]["ribbon"][0][:1]])
    rgb = multiply(rgb, 0.5 * rings(shape, line["areas"]["teton"]), "#f0f6e7")
    rgb = multiply(rgb, 0.5 * rings(shape, line["areas"]["rockefeller"]), "#e5f0d3")
    ribbon = inner_ramp(park, 12 * PT) ** 1.35 * park
    rgb = multiply(rgb, 0.8 * ribbon, "#7fb894")
    lake = rings(shape, line["areas"]["water"])
    other = ni.gaussian_filter((now == 11).astype("f4"), 0.7) * (1 - park)
    lake = np.maximum(lake, smooth(0.45, 0.6, other) * (ni.uniform_filter(other, 9) > 0.35))
    rgb = lakes(rgb, lake)
    rgb = caldera(rgb, line)
    rgb = lay(rgb, (1 - park) * 0.49, "#ffffff")
    return np.clip(rgb, 0, 1)


def lakes(rgb, lake, pt=PT):
    edge = inner_ramp(lake, 10 * pt)
    water = np.ones_like(rgb) * hex3(WATER)
    water = multiply(water, 0.42 * edge, WATER_EDGE)
    return lay(rgb, lake, water)


def caldera(rgb, line):
    """The rim of the 640,000-year-old eruption: a mauve band, firm outside and fading inwards."""
    whole = rings(rgb.shape[:2], line["areas"]["caldera"])
    return multiply(rgb, smooth(0, 1, inner_ramp(whole, 27 * PT)) * whole, "#dacfe5")


def far(line):
    """The country around the sheet, already under the veil and fading to nothing at its own edge."""
    z = filled(np.load(PARK / "far_dem.npy"))
    s = relief(ni.gaussian_filter(z, 0.6), FAR.px * GROUND, ve=4.5, contrast=0.35)
    now, before = np.load(PARK / "far_lc24.npy"), np.load(PARK / "far_lc85.npy")
    w = land(z, now, before, np.zeros(z.shape, "u1"), 0.6)
    rgb = light(paint(z, w, 0.6), s, z, w)
    lake = smooth(0.35, 0.6, ni.gaussian_filter((now == 11).astype("f4"), 0.7))
    rgb = lay(lakes(rgb, lake, 0.5), np.float32(np.full(z.shape, 0.49)), "#ffffff")
    yy, xx = np.mgrid[0 : FAR.h, 0 : FAR.w]
    edge = np.minimum(np.minimum(xx, FAR.w - 1 - xx) / 330, np.minimum(yy, FAR.h - 1 - yy) / 190)
    return np.clip(lay(rgb, 1 - smooth(0, 1, edge.astype("f4")), VEIL), 0, 1)


def blend_edge(rgb, around, band=110):
    """Cross-fade the rim of the sheet into the coarser country around it, so no seam shows."""
    k = MAIN.px / FAR.px
    cx, cy = FAR.pix(MAIN.x0, MAIN.y0)
    i = (np.arange(MAIN.h) + 0.5) * k + cy - 0.5
    j = (np.arange(MAIN.w) + 0.5) * k + cx - 0.5
    n = np.arange(MAIN.h)
    e = np.minimum(n, n[::-1])
    w = smooth(0, band, np.minimum.outer(e, e).astype("f4"))[..., None]
    out = rgb.copy()
    for b in range(3):
        up = ni.map_coordinates(around[..., b], np.meshgrid(i, j, indexing="ij"), order=1, mode="nearest", output="f4")
        out[..., b] = up * (1 - w[..., 0]) + rgb[..., b] * w[..., 0]
    return out


# ---------------------------------------------------------------- the survey sheet
PAPER, GRAPHITE, INK = "#f1e9da", "#4a433b", "#41525f"


def hachures(z, cell, ss=3, step=40.0, seed=2):
    """Strokes down the slope between contours, as the field maps of the 1871 and 1872 surveys drew relief:
    heavier where the ground is steep and turned away from the light, none on flat ground."""
    from PIL import Image, ImageDraw
    from skimage import measure

    rng = np.random.default_rng(seed)
    gy, gx = np.gradient(z, cell)
    g = np.hypot(gx, gy)
    shade_ = 1 - np.clip(hs_dir(gx, gy, g), 0, 1)
    seeds = []
    for level in np.arange(np.ceil(z.min() / step) * step, z.max(), step):
        for c in measure.find_contours(z[::2, ::2], level):
            c = c * 2
            if len(c) < 6:
                continue
            d = np.r_[0, np.cumsum(np.hypot(*np.diff(c, axis=0).T))]
            n = int(d[-1] / 2.5)
            if n < 2:
                continue
            q = np.sort(rng.uniform(0, 1, n) * 0.55 + np.arange(n)) / n * d[-1]
            seeds.append(np.c_[np.interp(q, d, c[:, 0]), np.interp(q, d, c[:, 1])])
    p = np.vstack(seeds)
    at = lambda f, q: ni.map_coordinates(f, q.T, order=1, mode="nearest")
    steep = at(g, p)
    p = p[steep > 0.10 + 0.05 * rng.random(len(p))]
    steep, dark, z0 = at(g, p), at(shade_, p), at(z, p)
    n, far_ = len(p), rng.uniform(0.72, 0.98, len(p)) * step
    path, live, last = [p.copy()], np.ones(n, bool), np.zeros(n, int)
    q = p.copy()
    for k in range(1, 12):
        sy, sx, m = at(gy, q), at(gx, q), np.maximum(at(g, q), 1e-6)
        q = q - np.c_[sy / m, sx / m] * live[:, None] * 1.15
        live &= (z0 - at(z, q) < far_) & (m > 0.06)
        last[live] = k
        path.append(q.copy())
    path = np.stack(path, 1)[:, :, ::-1] * ss
    im = Image.new("L", (z.shape[1] * ss, z.shape[0] * ss))
    dr = ImageDraw.Draw(im)
    weight = np.clip(0.10 + 0.75 * np.clip((steep - 0.08) / 0.55, 0, 1) * (0.25 + 1.1 * dark), 0, 1)
    for i in np.flatnonzero(last >= 1):
        k, w = last[i], weight[i]
        dr.line([tuple(v) for v in path[i, : k + 1]], fill=int(150 + 105 * w), width=1 + int(w * 3.4))
    print("hachures", n, flush=True)
    return np.asarray(im.reduce(ss), "f4") / 255


def hs_dir(gx, gy, g):
    """Lambert shade of the plain slope, light from the north-west."""
    return (gx * 0.5 + gy * 0.5 + 0.707) / np.sqrt(1 + g * g * 6) * 1.0


def survey(line):
    z = filled(np.load(PARK / "main_dem.npy"))
    cell = MAIN.px * GROUND
    s = np.load(PARK / "main_relief.npy")
    shape = z.shape
    lake = rings(shape, line["areas"]["water"])
    h = hachures(ni.gaussian_filter(z, 1.4), cell) * (lake < 0.4)
    # Paper: long fibres, a little unevenness, faint fold lines.
    cloud = noise((512, 512), 26, 21)
    cloud = ni.zoom(cloud, 8, order=1)
    fibre = 0.5 * noise(shape, (0.5, 2.2), 22) + 0.5 * noise(shape, (2.2, 0.5), 23)
    tooth = noise(shape, 0.7, 24)
    paper = np.ones(shape + (3,), "f4") * hex3(PAPER)
    paper *= (1 + 0.010 * cloud + 0.006 * fibre + 0.004 * tooth)[..., None]
    # The side of the pencil laid along the shadow slopes: it catches the tooth of the paper.
    wash = np.clip(-s * 1.15 - 0.05, 0, 1) * (0.40 + 0.10 * tooth) * (lake < 0.5)
    ink = np.clip(h * (0.92 + 0.12 * tooth) + np.clip(wash, 0, 1) * 0.85, 0, 0.9)
    # Lakes in the engraver's way: lines that follow the shore, wider apart and fainter with distance.
    d = ni.distance_transform_edt(lake > 0.5).astype("f4")
    d = ni.gaussian_filter(d, 0.8)
    water = np.zeros(shape, "f4")
    r, gap, k = 3.2, 3.4, 1.0
    while r < 95:
        water = np.maximum(water, np.clip(1.15 - np.abs(d - r), 0, 1) * k * (d > 0.3))
        r, gap, k = r + gap, gap * 1.13, k * 0.90
    rgb = lay(paper, ink, GRAPHITE)
    rgb = lay(rgb, np.clip(water * (0.62 + 0.08 * tooth), 0, 1) * (lake > 0.5), INK)
    # Beyond the country surveyed the sheet runs out into bare paper.
    n = np.arange(shape[0])
    e = np.minimum(n, n[::-1])
    out = smooth(30, 520, np.minimum.outer(e, e).astype("f4") + 40 * cloud)
    # At the very rim the paper is the plain colour the page around the sheet has.
    rim = smooth(0, 260, np.minimum.outer(e, e).astype("f4"))[..., None]
    paper = hex3(PAPER) * (1 - rim) + paper * rim
    return np.clip(paper * (1 - out[..., None]) + rgb * out[..., None], 0, 1)


def tiles(name, rgb, small=86, big=84):
    kb = {}
    h, w = rgb.shape[:2]
    half = rgb.reshape(h // 2, 2, w // 2, 2, 3).mean((1, 3))
    kb[f"{name}-2048"] = save_webp(OUT / f"{name}-2048.webp", half, small) // 1024
    n = h // 4
    sizes = [save_webp(OUT / f"{name}-4096-{r}{c}.webp", rgb[r * n : (r + 1) * n, c * n : (c + 1) * n], big) // 1024 for r in range(4) for c in range(4)]
    kb["tiles"] = sum(sizes)
    print(name, "KB", kb, flush=True)


# ---------------------------------------------------------------- linework and names
def svg(lines, closed=False, digits=1):
    """Polylines as one SVG path string with relative steps: small, and the browser parses it natively."""
    q, out = 10**digits, []
    for p in lines:
        p = np.round(np.asarray(p, float) * q).astype(int)
        d = np.diff(p, axis=0)
        d = d[(d != 0).any(1)]
        if len(d):
            n = lambda v: f"{v / q:g}"
            out.append(f"M{n(p[0][0])} {n(p[0][1])}l" + " ".join(f"{n(x)} {n(y)}" for x, y in d) + ("z" if closed else ""))
    return "".join(out)


def outer_roads(line):
    """Highways beyond the edge of the official page, from the National Map, joined to the drawn roads at the edge."""
    from shapely.geometry import LineString, MultiLineString, box
    from shapely.ops import linemerge

    from linework import sheet

    (x0, y0), (x1, y1) = sheet(0, 0), sheet(1218.3, 1407.1)
    page = box(x0, y0, x1, y1)
    ends = np.array([q for p in line["lines"]["main"] for q in (p[0], p[-1])])
    ends = ends[(ends[:, 0] < x0 + 14) | (ends[:, 0] > x1 - 14) | (ends[:, 1] < y0 + 14) | (ends[:, 1] > y1 - 14)]
    parts = []
    for f in json.loads((PARK / "roads.json").read_text()):
        g = f["geometry"]
        for c in g["coordinates"] if g["type"] == "MultiLineString" else [g["coordinates"]]:
            parts.append(LineString([MAIN.pix(x, y) for x, y in c]))
    m = linemerge(MultiLineString(parts)).difference(page)
    out = []
    for g in getattr(m, "geoms", [m]):
        p = np.array(g.simplify(1.2).coords)
        if len(p) < 2 or np.hypot(*np.diff(p, axis=0).T).sum() < 40:
            continue
        for i, w in ((0, 1), (-1, -1)):
            d = np.hypot(*(ends - p[i]).T)
            if d.min() < 60:  # ease the last stretch over to the drawn road
                shift, k = ends[d.argmin()] - p[i], np.exp(-np.r_[0, np.cumsum(np.hypot(*np.diff(p[::w], axis=0).T))] / 60)[::w]
                p = p + k[:, None] * shift
        out.append(p)
    return out


def data(line):
    from names import hot, lettered

    L, A = line["lines"], line["areas"]
    labels = lettered(line["text"], line["dots"], PT)
    d = dict(
        frame=dict(x0=MAIN.x0, y0=MAIN.y0, px=MAIN.px, size=MAIN.w, ground=GROUND),
        far=dict(x=round((FAR.x0 - MAIN.x0) / MAIN.px, 1), y=round((MAIN.y0 - FAR.y0) / MAIN.px, 1), w=FAR.w * FAR.px / MAIN.px, h=FAR.h * FAR.px / MAIN.px),
        # The park itself: the first view of the map fits it.
        extent=[int(v) for v in np.r_[np.min(A["ribbon"][0][0], 0), np.max(A["ribbon"][0][0], 0)]],
        paper=PAPER, veil=VEIL,
        # Roads as points, because the route between holes is found on them.
        roads=dict(main=L["main"], minor=L["minor"], unpaved=L["unpaved"]),
        paths=dict(outer=svg(outer_roads(line), digits=0), trail=svg(L["trail"]), river=svg(L["river"]), creek=svg([r for p in A["creek"] for r in p], closed=True),
                   creekline=svg(L["creek0.36"] + L["creek0.58"]), boundary=svg(L["boundary"]), divide=svg(L["divide"]), state=svg(L["state"]), falls=svg(L["falls"]),
                   park=svg(A["ribbon"][0][:1], closed=True, digits=0), water=svg([r for p in A["water"] for r in p], closed=True)),
        thermal=hot(line["dots"], labels), labels=labels)
    s = json.dumps(d, ensure_ascii=False, separators=(",", ":"))
    (OUT / "park.json").write_text(s)
    import gzip

    print("park.json KB", len(s) // 1024, "gzip", len(gzip.compress(s.encode())) // 1024, {k: len(v) // 1024 for k, v in d["paths"].items()}, len(d["labels"]), "names")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", nargs="*", default=["colour", "survey", "far", "data"])
    ap.add_argument("--fresh", action="store_true", help="recompute the cached relief")
    ap.add_argument("--preview", help="write PNG previews to this folder instead of public/maps")
    a = ap.parse_args()
    line = json.loads((PARK / "linework.json").read_text())
    OUT.mkdir(parents=True, exist_ok=True)
    t = time.time()

    def put(name, rgb):
        if a.preview:
            from PIL import Image

            Image.fromarray((rgb * 255).astype("u1")).save(f"{a.preview}/{name}.png")
        elif name == "far":
            print("far KB", save_webp(OUT / "park-far.webp", rgb, 80) // 1024)
        elif name == "survey":
            # Thousands of fine strokes: they cost far more than the painted sheet, and hide the coder's traces.
            tiles(name, rgb, 58, 50)
        else:
            tiles(name, rgb)

    if "colour" in a.only or "far" in a.only:
        around = far(line)
        put("far", around)
        if "colour" in a.only:
            put("park", blend_edge(colour(line, a.fresh), around))
    if "data" in a.only:
        data(line)
    if "survey" in a.only:
        put("survey", survey(line))
    print(f"{time.time() - t:.0f} s")


if __name__ == "__main__":
    main()
