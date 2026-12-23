#!/usr/bin/env python3
"""Stage 3: sculpt the golf hole into the lidar surface and write the assets the game loads.

  python tools/geo/bake.py --id grand-prismatic [--preview]

Reads tools/geo/holes/<id>.json (the hole's design, in local metres: x east, z south) and the
cache. Writes public/holes/<id>/:
  height.bin   gzip; (size+1)^2 uint16 posts at 1 m, row-delta coded. elevation = base + v * scale
  masks.bin    4 planes, 1 m: signed distance to the edge of fairway, green, sand, tee. 128 = edge,
               1 step = 1/16 m, inside > 128
  cover.bin    4 planes, 1 m: weights of forest litter, living grass, thermal ground, bare rock
  light.bin    3 planes, 1 m: sun visibility (terrain + canopy), sky visibility, water
  surface.bin  1 plane, 1 m: physics surface ids (SURFACE below), for everything the masks do not cover
  albedo.webp  ground photo without trees or their shadows, 0.5 m
  trees.bin    gzip; 8 bytes a tree: i16 x*50, i16 z*50, u8 height*5, u8 crown radius*50, u8 kind, u8 tint
  ring4.*, ring32.*  the country around the hole: height.bin-coded DEM + webp photo
  canopy4.bin  1 plane, 8 m: share of ring4 under trees
  ringlight.bin  4 planes, 512^2: ring4 sun, ring4 sky, ring32 sun, ring32 sky
  hole.json    everything else (tees, pins, springs, boardwalks, buildings, wildlife, light, ...)

Every .bin of 8-bit planes is gzip(plane after plane, each row delta coded from its left neighbour).
Raw planes instead of PNG: no colour management or premultiplied alpha, and Node tests read them too.
"""
from __future__ import annotations

import argparse
import gzip
import json
import math
from datetime import datetime, timedelta, timezone

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd
from scipy.interpolate import splev, splprep

from common import CACHE, ROOT, load_json, save_json
from derive import COVER, fill_nearest

HOLES = ROOT / "tools" / "geo" / "holes"
OUT = ROOT / "public" / "holes"
# Physics surface ids. Keep in step with src/course/surfaces.ts.
SURFACE = dict(meadow=0, sage=1, forest=2, sinter=3, mat=4, rock=5, water=6, paved=7, gravel=8, boardwalk=9, hotwater=10, scree=11)
KIND = dict(lodgepole=0, spruce=1, snag=2, young=3)


# ---------------------------------------------------------------- shapes
def closed_spline(pts, step=0.5):
    p = np.asarray(pts, float)
    if len(p) < 4:
        return p
    q = np.vstack([p, p[:1]])
    tck, _ = splprep(q.T, s=0, per=True, k=3)
    n = max(24, int(np.hypot(*np.diff(q, axis=0).T).sum() / step))
    return np.array(splev(np.linspace(0, 1, n, endpoint=False), tck)).T


def open_spline(pts, step=1.0):
    p = np.asarray(pts, float)
    if len(p) < 3:
        n = max(2, int(np.hypot(*(p[-1] - p[0])[:2]) / step))
        return p[0] + np.linspace(0, 1, n)[:, None] * (p[-1] - p[0])
    tck, _ = splprep(p.T, s=0, k=min(3, len(p) - 1))
    n = max(8, int(np.hypot(*np.diff(p[:, :2], axis=0).T).sum() / step))
    return np.array(splev(np.linspace(0, 1, n), tck)).T


class Grid:
    """size^2 cells of 1 m; masks are drawn at 4x and averaged so edges land between cells."""

    def __init__(self, size):
        self.size, self.k = size, 4

    def px(self, p):
        return [((x + self.size / 2) * self.k, (z + self.size / 2) * self.k) for x, z in p]

    def blank(self):
        return Image.new("L", (self.size * self.k,) * 2)

    def sdf(self, im):
        """Signed distance in metres at cell centres, positive inside."""
        a = np.asarray(im) > 0
        if not a.any():
            return np.full((self.size,) * 2, -99.0, "f4")
        d = nd.distance_transform_edt(a) - nd.distance_transform_edt(~a)
        d = nd.gaussian_filter(d.astype("f4"), 1.5) / self.k
        return d.reshape(self.size, self.k, self.size, self.k).mean((1, 3))

    def polys(self, shapes):
        im = self.blank()
        dr = ImageDraw.Draw(im)
        for s in shapes:
            dr.polygon(self.px(closed_spline(s)), fill=255)
        return self.sdf(im)

    def ribbons(self, lines):
        im = self.blank()
        dr = ImageDraw.Draw(im)
        for ln in lines:
            for x, z, w in open_spline(ln, 0.75):
                (cx, cy), r = self.px([(x, z)])[0], w * self.k
                dr.ellipse((cx - r, cy - r, cx + r, cy + r), fill=255)
        return self.sdf(im)


smooth = lambda e0, e1, v: (lambda t: t * t * (3 - 2 * t))(np.clip((v - e0) / (e1 - e0), 0, 1))


# ---------------------------------------------------------------- light
def sun_direction(lat, lon, date, time_local):
    """Azimuth from north (clockwise) and altitude, degrees. NOAA low-precision; date MM-DD, local MDT."""
    mo, da = map(int, date.split("-"))
    h, m = map(int, time_local.split(":"))
    t = datetime(2024, mo, da, h, m, tzinfo=timezone(timedelta(hours=-6))).astimezone(timezone.utc)
    jd = t.timestamp() / 86400 + 2440587.5
    T = (jd - 2451545) / 36525
    L = (280.46646 + 36000.76983 * T) % 360
    M = math.radians(357.52911 + 35999.05029 * T)
    C = (1.914602 - 0.004817 * T) * math.sin(M) + 0.019993 * math.sin(2 * M)
    lam, eps = math.radians(L + C), math.radians(23.439 - 0.013 * T)
    dec = math.asin(math.sin(eps) * math.sin(lam))
    ra = math.atan2(math.cos(eps) * math.sin(lam), math.cos(lam))
    gmst = math.radians((280.46061837 + 360.98564736629 * (jd - 2451545)) % 360)
    ha = gmst + math.radians(lon) - ra
    la = math.radians(lat)
    alt = math.asin(math.sin(la) * math.sin(dec) + math.cos(la) * math.cos(dec) * math.cos(ha))
    az = math.atan2(-math.sin(ha), math.tan(dec) * math.cos(la) - math.sin(la) * math.cos(ha))
    return math.degrees(az) % 360, math.degrees(alt)


def march(z, az, far, cell=1.0):
    """Largest slope (tan) from every cell toward azimuth `az` over the height field z."""
    dx, dy = math.sin(math.radians(az)), -math.cos(math.radians(az))
    best = np.full(z.shape, -10.0, "f4")
    s, step = 1.0, 1.0
    while s < far:
        oy, ox = dy * s, dx * s
        sh = nd.shift(z, (-oy, -ox), order=1, mode="nearest", prefilter=False)
        np.maximum(best, (sh - z) / (s * cell), out=best)
        step = min(step * 1.12, 12)
        s += step
    return best


# ---------------------------------------------------------------- sculpt
def sculpt(dem, d, g, masks):
    """Shape the raw ground. Order: fairway smoothing, green complex, sand, tee pads."""
    fw, gr, sand, tee = masks
    size = g.size
    z = dem.copy()
    # Masks live on cell centres; the posts sit half a cell away. Resample to posts.
    yy, xx = np.mgrid[0 : size + 1, 0 : size + 1]
    post = lambda m: nd.map_coordinates(m, [yy - 0.5, xx - 0.5], order=1, mode="nearest")
    X, Z = xx - size / 2, yy - size / 2
    soft = nd.gaussian_filter(dem, d.get("fairway_smooth", 5.0))
    w = smooth(-7, 3, post(fw)) * 0.92
    z = z * (1 - w) + soft * w
    if "raise" in d:  # broad, named landforms: [x, z, radius, height]
        for x, y, r, h in d["raise"]:
            z += h * np.exp(-((X - x) ** 2 + (Z - y) ** 2) / (2 * (r / 2) ** 2))

    G = d["green"]
    m = post(gr)
    poly = closed_spline(G["poly"])
    cx, cz = poly.mean(0)
    inside = m > 0
    A = np.c_[X[inside] - cx, Z[inside] - cz, np.ones(inside.sum())]
    fit = np.linalg.lstsq(A, soft[inside], rcond=None)[0]
    base = G.get("elev", fit[2]) + G.get("lift", 0.0)
    az, pct = G.get("tilt", [0, 1.5])  # the green falls toward azimuth az by pct percent
    fx, fz = math.sin(math.radians(az)), -math.cos(math.radians(az))
    top = base - ((X - cx) * fx + (Z - cz) * fz) * pct / 100
    for x, y, r, h in G.get("bumps", []):
        top += h * np.exp(-((X - x) ** 2 + (Z - y) ** 2) / (2 * (r / 2) ** 2))
    for t in G.get("tiers", []):  # a step across the line through `at`, rising toward azimuth `az`
        ax, az_ = t["at"]
        ux, uz = math.sin(math.radians(t["az"])), -math.cos(math.radians(t["az"]))
        s = (X - ax) * ux + (Z - az_) * uz
        top += t["h"] * smooth(-t.get("w", 4) / 2, t.get("w", 4) / 2, s)
    blend = G.get("blend", 11)
    w = smooth(-blend, 1.5, m)
    z = z * (1 - w) + top * w

    b = post(sand)
    for s in d.get("bunkers", []):
        one = post(g.polys([s["poly"]]))
        near = one > -4
        depth = s.get("depth", 1.0)
        ys, xs = np.nonzero(one > 0)
        if not len(ys):
            continue
        lip = np.median(z[(one > -2) & (one < 0)])
        floor = lip - depth
        bowl = floor + depth * (1 - smooth(-0.2, min(3.2, max(1.4, one.max() * 0.8)), one)) ** 1.6
        w = smooth(-0.4, 0.5, one)
        ridge = 0.22 * np.exp(-((one + 1.2) ** 2) / 1.1)
        z = np.where(near, (z + ridge) * (1 - w) + np.minimum(bowl, z) * w, z)

    for t in d["tees"].values():
        x, y = t["at"]
        half, long, a = t.get("w", 7) / 2, t.get("l", 10) / 2, math.radians(t["yaw"])
        u = (X - x) * math.sin(a) - (Z - y) * math.cos(a)  # along the line of play
        v = (X - x) * math.cos(a) + (Z - y) * math.sin(a)
        dist = np.hypot(np.maximum(np.abs(u) - long, 0), np.maximum(np.abs(v) - half, 0))
        h0 = np.mean(soft[(np.abs(u) < long) & (np.abs(v) < half)]) + t.get("lift", 0.35)
        w = 1 - smooth(0.6, t.get("blend", 6), dist)
        z = z * (1 - w) + h0 * w
    return z.astype("f4")


def stitch(z, inner_cell, outer, outer_cell, band):
    """Ease the edge of a fine height field onto a coarse one, then copy the result back into the coarse posts.

    Both are centred on the origin. Returns (fine, coarse) that share their boundary exactly
    along the coarse grid's straight edges."""
    n, m = z.shape[0], outer.shape[0]
    r = (n - 1) * inner_cell / 2
    k = inner_cell / outer_cell
    i = (np.arange(n) - (n - 1) / 2) * k + (m - 1) / 2
    up = nd.map_coordinates(outer, np.meshgrid(i, i, indexing="ij"), order=1, mode="nearest")
    a = np.arange(n) * inner_cell
    e = np.minimum(a, a[::-1])
    w = smooth(0, band, np.minimum.outer(e, e))
    z = (up * (1 - w) + z * w).astype("f4")
    o = outer.copy()
    c = (m - 1) // 2
    h = int(round(r / outer_cell)) - 1  # strictly inside: hidden, but keeps normals continuous
    s = int(round(outer_cell / inner_cell))
    f = np.arange(-h, h + 1)
    o[np.ix_(c + f, c + f)] = z[np.ix_((n - 1) // 2 + f * s, (n - 1) // 2 + f * s)]
    return z, o


def pack16(a):
    """Row-delta code a uint16 grid (first column holds vertical deltas) and gzip it."""
    v = a.astype("i4")
    d = v.copy()
    d[:, 1:] -= v[:, :-1]
    d[1:, 0] -= v[:-1, 0]
    u = (d & 0xFFFF).astype("<u2")
    b = u.view("u1").reshape(-1, 2)
    return gzip.compress(b[:, 0].tobytes() + b[:, 1].tobytes(), 9, mtime=0)


def pack8(*planes):
    v = np.stack(planes).astype("u1")
    d = v.copy()
    d[:, :, 1:] = v[:, :, 1:] - v[:, :, :-1]
    return gzip.compress(d.tobytes(), 9, mtime=0)


def write_height(path, z, scale):
    base = math.floor(float(z.min()))
    v = np.round((z - base) / scale)
    assert v.max() < 65536
    path.write_bytes(pack16(v.astype("u2")))
    return dict(base=base, scale=scale, n=z.shape[0])


def simplify(pts, tol):
    from shapely.geometry import LineString
    return [[round(x, 1), round(y, 1)] for x, y in LineString(pts).simplify(tol).coords]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--id", required=True)
    ap.add_argument("--preview", action="store_true", help="also write CACHE/<id>/plan.png")
    ap.add_argument("--plan-only", action="store_true", help="sculpt and write plan.png, skip the exports")
    a = ap.parse_args()
    d = load_json(HOLES / f"{a.id}.json")
    c = CACHE / a.id
    site = load_json(c / "site.json")
    size = site["size"]
    out = OUT / a.id
    out.mkdir(parents=True, exist_ok=True)
    g = Grid(size)
    dem = np.load(c / "dem1.npy")
    dem = fill_nearest(dem) if np.isnan(dem).any() else dem
    q = np.load(c / "derived.npz")

    fw = g.ribbons([f["line"] for f in d.get("fairways", [])]) if d.get("fairways") else np.full((size,) * 2, -99.0, "f4")
    gr = g.polys([d["green"]["poly"]])
    sand = g.polys([b["poly"] for b in d.get("bunkers", [])])
    boxes = []
    for t in d["tees"].values():
        x, y = t["at"]
        h, l, r = t.get("w", 7) / 2, t.get("l", 10) / 2, math.radians(t["yaw"])
        boxes.append([(x + u * math.sin(r) + v * math.cos(r), y - u * math.cos(r) + v * math.sin(r)) for u, v in ((-l, -h), (l, -h), (l, h), (-l, h))])
    im = g.blank()
    for b in boxes:
        ImageDraw.Draw(im).polygon(g.px(b), fill=255)
    tee = g.sdf(im)
    masks = fw, gr, sand, tee
    z = sculpt(dem, d, g, masks)
    ring = {}
    for k in ("ring4", "ring32"):
        r = np.load(c / f"{k}_dem.npy")
        ring[k] = fill_nearest(r) if np.isnan(r).any() else r
    # The 10 m and 1 m surveys can disagree by a constant (datum, epoch): remove it before blending.
    z0 = nd.uniform_filter(z, 9)[::8, ::8]
    mid = ring["ring4"][192:321, 192:321]
    ring["ring4"] = ring["ring4"] + np.float32(np.median(z0 - mid))
    z, ring["ring4"] = stitch(z, 1.0, ring["ring4"], 8.0, 40)
    ring["ring4"], ring["ring32"] = stitch(ring["ring4"], 8.0, ring["ring32"], 64.0, 320)

    # 1 m natural layers from the 0.5 m ones.
    cov = q["cover"]
    wt = {k: nd.gaussian_filter((cov == v).astype("f4"), 1.5).reshape(size, 2, size, 2).mean((1, 3)) for k, v in COVER.items()}
    water = q["water"].reshape(size, 2, size, 2).mean((1, 3))
    # Mapped shores wander up the banks: water is only where the ground is level with the water beside it.
    low = nd.minimum_filter(np.where(water > 0.5, dem[:-1, :-1], 1e4), 11)
    water = water * (1 - smooth(0.18, 0.5, dem[:-1, :-1] - low))
    built = np.maximum.reduce([fw, gr + 1.5, sand, tee + 0.5])
    water = water * (built < 0)
    ids = np.stack([wt[k] for k in COVER]).argmax(0)
    surf = np.array([SURFACE["meadow"], SURFACE["sage"], SURFACE["forest"], SURFACE["sinter"], SURFACE["mat"], SURFACE["rock"],
                     SURFACE["water"], SURFACE["paved"], SURFACE["gravel"], SURFACE["boardwalk"]], "u1")[ids]
    surf[(surf == SURFACE["water"]) & (water < 0.5)] = SURFACE["meadow"]
    surf[water >= 0.5] = SURFACE["water"]

    # Hot springs: water polygons the map calls hot_spring, plus any the design names.
    half = size / 2
    inside = lambda p: abs(p[0]) < half and abs(p[1]) < half
    springs, walks, roads, houses, streams = [], [], [], [], []
    hot = Image.new("L", (size, size))
    zat = lambda x, y: float(nd.map_coordinates(z, [[y + half], [x + half]], order=1, mode="nearest")[0])
    for f in d_osm(c):
        t, p = f["tags"], f["pts"]
        nat = t.get("natural")
        if nat in ("hot_spring", "geyser") and any(inside(k) for k in p):
            x, y = np.mean(p, 0)
            springs.append(dict(name=t.get("name"), kind=nat, at=[round(float(x), 1), round(float(y), 1)], y=round(zat(x, y), 2),
                                poly=simplify(p, 0.4) if f["geom"] == "area" else None))
            if f["geom"] == "area":
                ImageDraw.Draw(hot).polygon([(k[0] + half, k[1] + half) for k in p], fill=1)
        elif t.get("surface") in ("wood", "boardwalk") or t.get("bridge") == "boardwalk":
            if f["geom"] == "line":
                walks.append(simplify(p, 0.3))
        elif t.get("highway") and f["geom"] == "line" and any(inside(k) for k in p):
            roads.append(dict(kind=t["highway"], pts=simplify(p, 0.5), bridge="bridge" in t))
        elif t.get("waterway") in ("river", "stream") and f["geom"] == "line" and any(inside(k) for k in p):
            streams.append(dict(kind=t["waterway"], name=t.get("name"), pts=[k for k in simplify(p, 1.0) if max(map(abs, k)) < half + 60]))
        elif "building" in t and f["geom"] == "area" and inside(np.mean(p, 0)):
            houses.append(dict(name=t.get("name"), poly=simplify(p, 0.3)))
    surf[(np.asarray(hot) > 0) & (surf == SURFACE["water"])] = SURFACE["hotwater"]
    gy, gx = np.gradient(z)
    steep = np.hypot(gx, gy)[:-1, :-1]
    surf[(steep > 0.85) & (surf != SURFACE["water"])] = SURFACE["rock"]

    # Trees: keep lidar positions, drop those on the hole, name a kind.
    T = q["trees"]
    ix, iy = np.clip((T[:, 0] + half).astype(int), 0, size - 1), np.clip((T[:, 1] + half).astype(int), 0, size - 1)
    clear = np.maximum.reduce([fw + d.get("tree_margin", 5), gr + 9, sand + 4, tee + 5])
    if d.get("clear"):
        clear = np.maximum(clear, g.ribbons([k["line"] for k in d["clear"]]))
    keep = (clear[iy, ix] < 0) & (water[iy, ix] < 0.5)
    T = T[keep]
    ix, iy = ix[keep], iy[keep]
    rng = np.random.default_rng(11)
    x, y, h, r, nv, rd = T.T
    slender = r / np.maximum(h, 1)
    kind = np.where(slender < 0.14, KIND["lodgepole"], np.where(rng.random(len(T)) < 0.35, KIND["spruce"], KIND["lodgepole"]))
    kind = np.where(h < 5.5, KIND["young"], kind)
    kind = np.where((nv < 0.02) & (rd > 1.02) & (h > 4) | ((slender < 0.07) & (h > 7)), KIND["snag"], kind)
    if len(T) > d.get("max_trees", 24000):  # farthest from play go first
        far = clear[iy, ix]
        s = np.sort(np.argsort(-far)[: d.get("max_trees", 24000)])
        x, y, h, r, kind = x[s], y[s], h[s], r[s], kind[s]
    rec = np.zeros(len(x), dtype=[("x", "<i2"), ("z", "<i2"), ("h", "u1"), ("r", "u1"), ("k", "u1"), ("t", "u1")])
    rec["x"], rec["z"] = np.round(x * 50), np.round(y * 50)
    rec["h"], rec["r"] = np.clip(np.round(h * 5), 1, 255), np.clip(np.round(r * 50), 5, 255)
    rec["k"], rec["t"] = kind, rng.integers(0, 256, len(x))
    rec = rec[np.lexsort((rec["x"], rec["z"] // 1600))]

    if a.preview or a.plan_only:
        plan(c, d, g, z, q["ground"], masks, rec, water)
    if a.plan_only:
        print(f"{a.id}: plan.png, {len(rec)} trees kept")
        return

    # Light: canopy surface casts shadows; the sun direction is real for the hole's date and time.
    L = d["light"]
    az, alt = sun_direction(site["lat"], site["lon"], L["date"], L["time"])
    zc = z[:-1, :-1]
    chm = nd.maximum_filter(q["chm"].astype("f4"), 2).reshape(size, 2, size, 2).max((1, 3)) * (clear < 0)
    canopy = zc + chm * 0.85
    tan = np.maximum(march(canopy, az, 420), 0)
    sun = smooth(-0.05, 0.05, math.tan(math.radians(alt)) - tan)
    # Hills beyond the square: use the 8 m ring for long shadows.
    r4 = ring["ring4"]
    ridge = nd.zoom(np.maximum(march(r4, az, 240, 8.0), 0)[192:320, 192:320], 8, order=1)
    pad = ridge[: size, : size] if ridge.shape[0] >= size else np.pad(ridge, ((0, size - ridge.shape[0]),) * 2, "edge")
    sun *= smooth(-0.03, 0.03, math.tan(math.radians(alt)) - pad)
    soft = zc + nd.gaussian_filter(chm, 1.5) * 0.75
    sky = np.mean([1 - np.sin(np.arctan(np.maximum(march(soft, k, 60), 0))) for k in range(0, 360, 30)], 0)

    enc = lambda s: np.clip(np.round(128 + s * 16), 0, 255).astype("u1")
    u8 = lambda v: np.clip(np.round(v * 255), 0, 255).astype("u1")
    # One-metre shadow cells would show as stairs up close; a small blur turns them into penumbra.
    sun = nd.gaussian_filter(sun, 0.9)
    wt["sinter"][surf == SURFACE["hotwater"]] = 1
    q8 = lambda v: (u8(v) // 4 * 4 + (u8(v) > 251) * 3).astype("u1")  # 6 bits are plenty for light, and pack smaller
    rock = np.maximum(wt["rock"], smooth(0.6, 1.0, steep))
    (out / "masks.bin").write_bytes(pack8(*[enc(m) for m in masks]))
    (out / "cover.bin").write_bytes(pack8(q8(wt["forest"]), q8(wt["meadow"]), q8(np.clip(wt["sinter"] + 0.6 * wt["mat"], 0, 1)), q8(rock)))
    (out / "light.bin").write_bytes(pack8(q8(sun), q8(sky), u8(water)))
    (out / "surface.bin").write_bytes(pack8(surf))
    (out / "trees.bin").write_bytes(gzip.compress(rec.tobytes(), 9, mtime=0))
    ground = q["ground"].astype("f4")
    Image.fromarray(ground.astype("u1")).save(out / "albedo.webp", quality=90, method=6)
    rings = {}
    for k, s in (("ring4", 4096), ("ring32", 32768)):
        r = ring[k]
        rings[k] = dict(size=s, **write_height(out / f"{k}.bin", r, 0.05))
        im = np.moveaxis(np.load(c / f"{k}_rgb.npy")[:3], 0, 2)
        Image.fromarray(im).save(out / f"{k}.webp", quality=80, method=6)

    r4 = np.load(c / "ring4_rgb.npy").astype("f4")
    ndvi4, lum4 = (r4[3] - r4[0]) / np.maximum(r4[3] + r4[0], 1), r4[:3].mean(0)
    tree4 = nd.uniform_filter(((lum4 < 92) & (ndvi4 > -0.05)).astype("f4"), 4)[2::4, 2::4]
    (out / "canopy4.bin").write_bytes(pack8(q8(tree4)))

    # Shadows and sky exposure of the surrounding country, so ranges shade each other at low sun.
    lights = []
    ta = math.tan(math.radians(alt))
    for k, cell in (("ring4", 8.0), ("ring32", 64.0)):
        r = ring[k]
        rs = smooth(-0.02, 0.02, ta - np.maximum(march(r, az, 160, cell), 0))
        rv = np.mean([1 - np.sin(np.arctan(np.maximum(march(r, j, 40, cell), 0))) for j in range(0, 360, 45)], 0)
        lights += [q8(rs[:-1, :-1]), q8(rv[:-1, :-1])]
    (out / "ringlight.bin").write_bytes(pack8(*lights))

    pins = [[*p, round(zat(*p), 3)] for p in d["green"]["pins"]]
    tees = {k: dict(at=t["at"], yaw=t["yaw"], y=round(zat(*t["at"]), 3)) for k, t in d["tees"].items()}
    path = [list(p) for p in d["path"]]
    length = lambda t: sum(math.dist(p, q_) for p, q_ in zip([t["at"], *path], path))
    for t in tees.values():
        t["yards"] = round(length(t) * 1.09361)
    skip = {"green", "tees", "fairways", "bunkers", "clear", "path", "raise", "max_trees", "tree_margin", "fairway_smooth"}
    save_json(out / "hole.json", {
        **{k: v for k, v in d.items() if k not in skip},
        "lon": site["lon"], "lat": site["lat"], "e0": site["e0"], "n0": site["n0"], "size": size,
        "height": write_height(out / "height.bin", z, 0.01), "rings": rings,
        "sun": dict(azimuth=round(az, 2), altitude=round(alt, 2)),
        "tees": tees, "pins": pins, "path": path,
        "green": [[round(float(x), 2), round(float(y), 2)] for x, y in closed_spline(d["green"]["poly"], 2.0)],
        "bunkers": [[[round(float(x), 2), round(float(y), 2)] for x, y in closed_spline(b["poly"], 1.5)] for b in d.get("bunkers", [])],
        "trees": len(rec), "springs": springs, "boardwalks": walks, "roads": roads, "streams": streams, "buildings": houses,
        "sources": {k: v for k, v in site.get("sources", {}).items()},
    })
    write_index()
    kb = {p.name: round(p.stat().st_size / 1024) for p in sorted(out.iterdir())}
    print(f"{a.id}: sun az {az:.0f} alt {alt:.0f}, {len(rec)} trees, {sum(kb.values()) / 1024:.1f} MB {kb}")


def write_index():
    """public/holes/index.json: what the menus need to know before a hole is loaded, in playing order."""
    rows = []
    for p in OUT.glob("*/hole.json"):
        h = load_json(p)
        if "place" in h:
            rows.append({k: h.get(k) for k in ("id", "number", "name", "place", "par", "blurb", "lon", "lat")} | {"yards": {k: t["yards"] for k, t in h["tees"].items()}})
    save_json(OUT / "index.json", sorted(rows, key=lambda h: h["number"]))


def d_osm(c):
    return load_json(c / "osm.json")["features"]


def plan(c, d, g, z, ground, masks, rec, water):
    """A quick look at the sculpted hole over the photo, 2 px per metre, with 1 m contours."""
    size = g.size
    fw, gr, sand, tee = (nd.zoom(m, 2, order=1) for m in masks)
    im = ground.astype("f4").copy()
    lay = lambda m, col, w: im.__setitem__(slice(None), im * (1 - (k := (smooth(-0.3, 0.3, m) * w)[..., None])) + np.array(col) * k)
    lay(fw, (112, 150, 62), 0.75)
    lay(gr, (120, 178, 80), 0.95)
    lay(sand, (232, 218, 180), 0.95)
    lay(tee, (90, 150, 80), 0.95)
    zz = nd.zoom(z, 2 * size / z.shape[0], order=1)[: 2 * size, : 2 * size]
    gy, gx = np.gradient(zz, 0.5)
    im *= np.clip(0.88 + 0.8 * (gx * 0.7 + gy * 0.7) / np.sqrt(1 + gx**2 + gy**2), 0.4, 1.3)[..., None]
    e = np.floor(zz)
    e = (e != np.roll(e, 1, 0)) | (e != np.roll(e, 1, 1))
    im[e] = im[e] * 0.72 + 255 * 0.28
    im = Image.fromarray(im.clip(0, 255).astype("u1"))
    dr = ImageDraw.Draw(im, "RGBA")
    s = lambda x, y: ((x + size / 2) * 2, (y + size / 2) * 2)
    for t in rec:
        x, y = s(t["x"] / 50, t["z"] / 50)
        r = t["r"] / 50 * 2
        dr.ellipse((x - r, y - r, x + r, y + r), fill=(28, 60, 34, 200))
    for t in d["tees"].values():
        dr.line([s(*t["at"]), *[s(*p) for p in d["path"]]], fill=(255, 255, 255, 150), width=2)
    for p in d["green"]["pins"]:
        x, y = s(*p)
        dr.ellipse((x - 4, y - 4, x + 4, y + 4), fill=(220, 30, 30))
    for v in range(-int(size // 200) * 100, int(size // 200) * 100 + 1, 100):
        x, y = s(v, v)
        dr.line([(x, 0), (x, 2 * size)], fill=(0, 255, 255, 60))
        dr.line([(0, y), (2 * size, y)], fill=(0, 255, 255, 60))
        dr.text((x + 3, 2), str(v), fill="white", stroke_width=2, stroke_fill="black", font_size=20)
        dr.text((2, y + 2), str(v), fill="white", stroke_width=2, stroke_fill="black", font_size=20)
    im.save(c / "plan.png")


if __name__ == "__main__":
    main()
