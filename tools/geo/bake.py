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
  trees.bin    gzip; 8 bytes a tree: i16 x*50, i16 z*50, u8 height*5, u8 crown radius*50, u8 kind, u8 tint; after the
               trees come fallen trunks and handfuls of trees that nobody sees singly (woods.py)
  ring4.*, ring32.*, ring128.*  the country around the hole (4, 33, 131 km): height.bin-coded DEM + webp photo
  canopy4.bin  1 plane, 8 m: share of ring4 under trees
  ringlight.bin  4 planes, 512^2: ring4 sun, ring4 sky, ring32 sun, ring32 sky
  ringwater.bin  4 planes, 512^2: water in ring4, ring32 and ring128, then ring128 sun
  hole.json    everything else (tees, pins, springs, boardwalks, buildings, wildlife, light, ...)

Every .bin of 8-bit planes is gzip(plane after plane, each row delta coded from its left neighbour).
Raw planes instead of PNG: no colour management or premultiplied alpha, and Node tests read them too.
"""
from __future__ import annotations

import argparse
import gzip
import json
import re
import math
from datetime import datetime, timedelta, timezone

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd
from scipy.interpolate import splev, splprep

import pave
import rocks
import structures
import woods
from common import CACHE, ROOT, load_json, proper, save_json, survey
from derive import COVER, fill_nearest

HOLES = ROOT / "tools" / "geo" / "holes"
OUT = ROOT / "public" / "holes"
# Physics surface ids. Keep in step with src/course/surfaces.ts.
SURFACE = dict(meadow=0, sage=1, forest=2, sinter=3, mat=4, rock=5, water=6, paved=7, gravel=8, boardwalk=9, hotwater=10, scree=11)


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


def draw(poly, n, k, half):
    """A polygon in local metres as an n^2 mask with k cells per metre."""
    im = Image.new("L", (n, n))
    ImageDraw.Draw(im).polygon([((x + half) * k, (z + half) * k) for x, z in poly], fill=1)
    return np.asarray(im)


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
    """Shape the raw ground. Order: fairway smoothing, green complex, sand, tee pads.

    Tees take `lift` (above the smoothed ground) or `elev` (absolute), greens the same."""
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

    for k in d.get("shelves", []):  # ground drawn toward a plane, so that a ball dropped there can be played: {poly, tilt, keep, blend}
        one = post(g.polys([k["poly"]]))
        on = one > 0
        az, pct = k["tilt"]  # falls toward azimuth az by pct percent, at the mean height of the ground it replaces
        run = (X * math.sin(math.radians(az)) - Z * math.cos(math.radians(az))) * pct / 100
        flat = np.mean((soft + run)[on]) - run
        flat += (z - flat) * k.get("keep", 0.2)  # some of its own relief stays
        w = smooth(-k.get("blend", 5), 0, one)
        z = z * (1 - w) + flat * w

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
    w = smooth(-blend, -0.3, m)  # the whole green lies on the plane; the bank starts at the collar
    z = z * (1 - w) + top * w

    if "rim" in d:  # a low bank just outside fairways and green, only where the ground falls away from them
        edge = np.maximum(post(fw), m + 4)
        gz, gx = np.gradient(nd.gaussian_filter(edge, 2.0))
        sz, sx = np.gradient(nd.gaussian_filter(z, 3.0))
        falls = (gx * sx + gz * sz) / np.maximum(np.hypot(gx, gz), 1e-3)
        z = z + d["rim"] * smooth(0.05, 0.22, falls) * np.exp(-((edge + 3.5) ** 2) / (2 * 2.2**2))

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
        if s.get("waste"):  # a dry channel or a dune: sand over the ground as it lies, not a bowl with a level floor
            bowl = z - depth * smooth(-0.2, 2.6, one)
        w = smooth(-0.4, 0.5, one)
        ridge = 0.22 * np.exp(-((one + 1.2) ** 2) / 1.1)
        z = np.where(near, (z + ridge) * (1 - w) + np.minimum(bowl, z) * w, z)

    decked = [t for t in d["tees"].values() if t.get("deck")]
    z = structures.decks(z, z, decked, X, Z)
    for t in d["tees"].values():
        if t in decked:
            continue
        x, y = t["at"]
        half, long, a = t.get("w", 7) / 2, t.get("l", 10) / 2, math.radians(t["yaw"])
        u = (X - x) * math.sin(a) - (Z - y) * math.cos(a)  # along the line of play
        v = (X - x) * math.cos(a) + (Z - y) * math.sin(a)
        dist = np.hypot(np.maximum(np.abs(u) - long, 0), np.maximum(np.abs(v) - half, 0))
        h0 = t["elev"] if "elev" in t else np.mean(soft[(np.abs(u) < long) & (np.abs(v) < half)]) + t.get("lift", 0.35)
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


def steps(z, built):
    """Centimetre steps are fine for wild ground but show, and roll, on a green: finer steps on the mown parts only."""
    span = float(z.max()) - math.floor(float(z.min()))
    scale = next(k for k in (0.002, 0.005, 0.01) if span / k < 65500)
    n = z.shape[0]
    b = np.pad(built, ((0, n - built.shape[0]),) * 2, "edge")
    base = math.floor(float(z.min()))
    return np.where(b > -4, z, np.round((z - base) / 0.01) * 0.01 + base), scale


def write_height(path, z, scale):
    base = math.floor(float(z.min()))
    v = np.round((z - base) / scale)
    assert v.max() < 65536
    path.write_bytes(pack16(v.astype("u2")))
    return dict(base=base, scale=scale, n=z.shape[0])


def far_country(site, n=513, cell=256):
    """The hole's 131 km square out of the shared 200 km mosaic: (dem posts, rgb at half the post spacing)."""
    c = CACHE / "_far"
    s = load_json(c / "site.json")
    dem, rgb = np.load(c / "dem.npy"), np.load(c / "rgb.npy")
    dem = fill_nearest(dem) if np.isnan(dem).any() else dem
    px = lambda v, o: (v + o + s["size"] / 2) / s["res"]  # elevation sits on posts, the photo on cells
    dx, dz = site["e0"] - s["e0"], s["n0"] - site["n0"]
    a = (np.arange(n) - (n - 1) / 2) * cell
    rows, cols = np.meshgrid(px(a, dz), px(a, dx), indexing="ij")
    # Peaks carry the skyline: lean toward the highest ground around each post, not the mean.
    top = 0.5 * nd.uniform_filter(dem, 3) + 0.5 * nd.maximum_filter(dem, 3)
    z = nd.map_coordinates(top, [rows, cols], order=1, mode="nearest")
    flat = nd.map_coordinates(dem, [rows, cols], order=0, mode="nearest")
    b = (np.arange((n - 1) * 2) + 0.5) * cell / 2 - (n - 1) * cell / 2
    rows, cols = np.meshgrid(px(b, dz) - 0.5, px(b, dx) - 0.5, indexing="ij")
    im = np.stack([nd.map_coordinates(k.astype("f4"), [rows, cols], order=1, mode="nearest") for k in rgb[:3]])
    lake = level(flat)
    z = np.where(nd.maximum_filter(lake, 3) & (z - flat < 60), np.minimum(z, flat + 60 * ~lake), z)
    return z.astype("f4"), im.clip(0, 255).astype("u1"), flat


def level(z, tol=0.02, cells=12):
    """Lakes: the national survey flattens them to one elevation, and nothing else is that flat."""
    f = nd.maximum_filter(z, 3) - nd.minimum_filter(z, 3) < tol
    f = nd.binary_dilation(f, np.ones((3, 3)))
    lab, k = nd.label(f)
    size = np.bincount(lab.ravel())
    return f & (size >= cells)[lab] if k else f


def outside(pts, built, half, gap=1.0):
    """The parts of a line that stay clear of the mown and built ground."""
    p = np.asarray(pts, float)
    q = np.concatenate([a + np.linspace(0, 1, max(2, int(math.dist(a, b)) + 1), endpoint=False)[:, None] * (b - a) for a, b in zip(p, p[1:])] + [p[-1:]])
    n = built.shape[0]
    i, j = np.floor(q[:, 1] + half).astype(int), np.floor(q[:, 0] + half).astype(int)
    on = np.where((i >= 0) & (i < n) & (j >= 0) & (j < n), built[i.clip(0, n - 1), j.clip(0, n - 1)] > -gap, False)
    if not on.any():
        return [pts]
    runs = np.split(q, np.nonzero(np.diff(on.astype(int)))[0] + 1)
    keep = runs[1::2] if on[0] else runs[::2]
    return [simplify(r, 0.3) for r in keep if len(r) > 5]


def fed(poly, vents, most=3000):
    """A small body of water with a geyser or a spring mapped inside it is a hot pool, whatever the map calls it."""
    from shapely.geometry import Point, Polygon

    if len(poly) < 4:
        return False
    q = Polygon(poly).buffer(0)
    return q.area < most and any(q.contains(Point(v)) for v in vents)


def ring_water(ring, r4, lake4, lake32, lake128):
    """Share of water in every ring cell, 512^2 each: flat lakes everywhere, and rivers where the photo has infrared."""
    cell = lambda f: (f[:-1, :-1].astype("f4") + f[1:, :-1] + f[:-1, 1:] + f[1:, 1:]) / 4
    n = r4.shape[1] // 512
    pool = lambda a: a.reshape(512, n, 512, n).mean((1, 3))
    ndwi, lum = (r4[1] - r4[3]) / np.maximum(r4[1] + r4[3], 1), r4[:3].mean(0)
    gy, gx = np.gradient(ring["ring4"], 8.0)
    slope = np.hypot(gx, gy)[:-1, :-1]
    river = pool(((ndwi > 0.12) & (lum > 22) & (lum < 175)).astype("f4")) * smooth(0.10, 0.04, slope)
    lab, k = nd.label(river > 0.5)
    size = np.bincount(lab.ravel())
    lake = cell(lake4)
    # Pans of sinter lie as level as a lake, but the infrared of the photo tells them apart.
    lab4, k4 = nd.label(lake > 0)
    lake[(np.asarray(nd.median(pool(ndwi), lab4, np.arange(k4 + 1))) < 0.08)[lab4] & (lab4 > 0)] = 0
    river *= nd.binary_dilation((size >= 40)[lab] & (lab > 0), iterations=1)
    return {"ring4": np.maximum(lake, river), "ring32": cell(lake32), "ring128": cell(lake128)}


def simplify(pts, tol):
    from shapely.geometry import LineString
    return [[round(x, 1), round(y, 1)] for x, y in LineString(pts).simplify(tol).coords]


def brook(line, size):
    """A stream that runs down its bed, from [[x, z, halfWidth, y], ...]: metres inside its banks and the height of its
    water, both at every 0.5 m, NaN far from it."""
    c = (np.arange(2 * size) + 0.5) / 2 - size / 2
    inside, level = np.full((2 * size, 2 * size), np.nan, "f4"), np.full((2 * size, 2 * size), np.nan, "f4")
    for a, b in zip(line, line[1:]):
        reach = max(a[2], b[2]) + 4
        i = slice(*np.searchsorted(c, [min(a[0], b[0]) - reach, max(a[0], b[0]) + reach]))
        j = slice(*np.searchsorted(c, [min(a[1], b[1]) - reach, max(a[1], b[1]) + reach]))
        zz, xx = np.meshgrid(c[j], c[i], indexing="ij")
        ex, ez = b[0] - a[0], b[1] - a[1]
        t = np.clip(((xx - a[0]) * ex + (zz - a[1]) * ez) / (ex * ex + ez * ez), 0, 1)
        d = a[2] + (b[2] - a[2]) * t - np.hypot(xx - a[0] - ex * t, zz - a[1] - ez * t)
        near = (d > -4) & ~(inside[j, i] >= d)
        inside[j, i] = np.where(near, d, inside[j, i])
        level[j, i] = np.where(near, a[3] + (b[3] - a[3]) * t, level[j, i])
    return inside, level


def boulders(rows, seed, water, turf):
    """Loose rocks along a line: [{line: [[x, z, half], ...], per_100m, size: [least, most]}] -> [[x, z, across], ...]. The
    large ones lie only in the water, where no ball is played from."""
    r, out = np.random.default_rng(seed), []
    half = water.shape[0] / 2
    for k in rows:
        p = np.array(k["line"], float)
        s = np.r_[0, np.cumsum(np.hypot(*np.diff(p[:, :2], axis=0).T))]
        for u in np.sort(r.uniform(0, s[-1], round(s[-1] * k["per_100m"] / 100))):
            x, z, reach = (np.interp(u, s, p[:, i]) for i in range(3))
            x, z = x + r.uniform(-reach, reach), z + r.uniform(-reach, reach)
            size = k["size"][0] + (k["size"][1] - k["size"][0]) * r.random() ** 2.2
            j, i = int(z + half), int(x + half)
            if turf[j, i] > -1.5 or (size > 0.9 and water[j, i] < 0.5):
                continue
            if all(math.hypot(x - a, z - b) > (size + c) * 0.45 for a, b, c in out):
                out.append([round(float(v), 2) for v in (x, z, size)])
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--id", required=True)
    ap.add_argument("--preview", action="store_true", help="also write CACHE/<id>/plan.png")
    ap.add_argument("--plan-only", action="store_true", help="sculpt and write plan.png, skip the exports")
    ap.add_argument("--words", action="store_true", help="only take name, place and blurb over from the design: the ground stays as it was baked")
    a = ap.parse_args()
    d = load_json(HOLES / f"{a.id}.json")
    if a.words:
        save_json(OUT / a.id / "hole.json", load_json(OUT / a.id / "hole.json") | {k: d[k] for k in ("name", "place", "blurb")})
        return write_index()
    c = CACHE / a.id
    site = load_json(c / "site.json")
    size = site["size"]
    out = OUT / a.id
    out.mkdir(parents=True, exist_ok=True)
    g = Grid(size)
    dem = np.load(c / "dem1.npy")
    dem = fill_nearest(dem) if np.isnan(dem).any() else dem
    q = dict(np.load(c / "derived.npz"))
    dem = q.get("dem", dem)
    fine = lambda poly: draw(poly, 2 * size, 2, size / 2)
    for k in d.get("fill", []):  # water the survey cut short: [{poly, y}], or [{line}] for one that runs downhill
        if "line" in k:
            within, top = brook(k["line"], size)
            m = within > 0
            q["water"] = np.maximum(q["water"], m)
            q["cover"] = np.where(m, COVER["water"], q["cover"])
            structures.cobbles(q, m)
            within, top = within[::2, ::2], top[::2, ::2]
            bed = dem[:-1, :-1]
            bank = smooth(-2.5, 0.5, np.nan_to_num(within, nan=-9))  # its water lies level from bank to bank
            dem[:-1, :-1] = np.where(bank > 0, bed + (np.nan_to_num(top) - bed) * bank, bed)
            continue
        m = fine(k["poly"]) > 0
        q["water"] = np.maximum(q["water"], m)
        q["cover"] = np.where(m, COVER["water"], q["cover"])
        p = nd.maximum_filter(m, 3)[::2, ::2]
        dem[:-1, :-1][p] = k["y"]
    structures.mend(q, d.get("landmarks", []))
    if d.get("asphalt"):
        pave.lay(q, dem, d_osm(c), d.get("landmarks", []))
    hotground = np.isin(q["cover"], [COVER["sinter"], COVER["mat"]])
    if d.get("thermal") in ("none", False):  # pale silt, gravel and canyon rock are no hot crust
        gy, gx = np.gradient(dem)
        steep = nd.zoom(np.hypot(gx, gy), 2 * size / dem.shape[0], order=1)[: 2 * size, : 2 * size] > 0.5
        q["cover"] = np.where(hotground, np.where(steep, COVER["rock"], np.where(q["cover"] == COVER["mat"], COVER["dry"], COVER["gravel"])), q["cover"])
    elif d.get("thermal"):  # inside a geyser basin dry patches are crust too
        m = np.maximum.reduce([fine(k) for k in d["thermal"]]) > 0
        q["cover"] = np.where(m & np.isin(q["cover"], [COVER["dry"], COVER["meadow"]]), COVER["sinter"], q["cover"])

    fw = g.ribbons([f["line"] for f in d.get("fairways", [])]) if d.get("fairways") else np.full((size,) * 2, -99.0, "f4")
    gr = g.polys([d["green"]["poly"]])
    sand = g.polys([b["poly"] for b in d.get("bunkers", [])])
    # A mower follows the ground, not an ellipse: the edge wanders by up to 40 cm. The first nine holes keep their edges.
    ragged = d["number"] > 9
    if ragged:
        cz, cx = np.mgrid[0:size, 0:size] - size / 2
        wander = 0.5 * (woods.noise(cx, cz, 8, 41) - 0.5) + 0.3 * (woods.noise(cx, cz, 2.6, 42) - 0.5)
        fw, sand = fw + wander, sand + 0.6 * wander
    def tees_of(some):
        im = g.blank()
        for t in some:
            ImageDraw.Draw(im).polygon(g.px(structures.outline(t)), fill=255)
        return g.sdf(im)
    tee = tees_of(d["tees"].values())
    # Turf on a deck is no turf on the ground: what the renderer paints leaves it out.
    masks = fw, gr, sand, tees_of(t for t in d["tees"].values() if not t.get("deck"))
    z = sculpt(dem, d, g, masks)
    roofs = np.load(c / "points.npz")["top"]
    post = np.arange(size + 1) - size / 2
    z = structures.stumps(z, d.get("landmarks", []), roofs, *np.meshgrid(post, post)).astype("f4")
    ring = {}
    for k in ("ring4", "ring32"):
        r = np.load(c / f"{k}_dem.npy")
        ring[k] = fill_nearest(r) if np.isnan(r).any() else r
    # The 10 m and 1 m surveys can disagree by a constant (datum, epoch): remove it before blending.
    z0 = nd.uniform_filter(z, 9)[::8, ::8]
    mid = ring["ring4"][192:321, 192:321]
    ring["ring4"] = ring["ring4"] + np.float32(np.median(z0 - mid))
    lake4, lake32 = level(ring["ring4"]), level(ring["ring32"])
    beyond = (CACHE / "_far" / "rgb.npy").exists()
    if not beyond:
        print("no far country yet: run fetch.py --far, then bake again")
    ring["ring128"], far_rgb, flat = far_country(site) if beyond else (np.zeros((513, 513), "f4"), np.zeros((3, 1024, 1024), "u1"), np.zeros((513, 513), "f4"))
    z, ring["ring4"] = stitch(z, 1.0, ring["ring4"], 8.0, 40)
    ring["ring4"], ring["ring32"] = stitch(ring["ring4"], 8.0, ring["ring32"], 64.0, 320)
    if beyond:
        ring["ring32"], ring["ring128"] = stitch(ring["ring32"], 64.0, ring["ring128"], 256.0, 2560)

    # 1 m natural layers from the 0.5 m ones.
    cov = q["cover"]
    wt = {k: nd.gaussian_filter((cov == v).astype("f4"), 1.5).reshape(size, 2, size, 2).mean((1, 3)) for k, v in COVER.items()}
    water = q["water"].reshape(size, 2, size, 2).mean((1, 3))
    # Mapped shores wander up the banks: water is only where the ground is level with the water beside it.
    # (an opening, not a minimum: that would call the fall of a rapid a bank).
    low = nd.minimum_filter(np.where(water > 0.5, dem[:-1, :-1], 1e4), 11)
    low = nd.maximum_filter(np.where(water > 0.5, low, -1e4), 11)
    water = water * (1 - smooth(0.18, 0.5, dem[:-1, :-1] - low))
    built = np.maximum.reduce([fw, gr + 1.5, sand, tee + 0.5])
    water = water * (built < 0)
    # Where the hole's trees are cleared the ground becomes grass instead of bare litter.
    open_ = np.maximum.reduce([fw + d.get("tree_margin", 5), gr + 9, sand + 4, tee + 5])
    if d.get("clear"):
        open_ = np.maximum(open_, g.ribbons([k["line"] for k in d["clear"]]))
    sown = smooth(-1.5, 2.5, open_) * wt["forest"] * 0.9
    wt["forest"], wt["meadow"] = wt["forest"] - sown, wt["meadow"] + sown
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
    vents = [f["pts"][0] for f in d_osm(c) if f["geom"] == "point" and f["tags"].get("natural") in ("geyser", "hot_spring", "spring")]
    for f in d_osm(c):
        t, p = f["tags"], f["pts"]
        nat = t.get("natural")
        if nat == "water" and (t.get("spring:type") == "hot" or re.search(r"Prismatic|Geyser|Hot Spring", t.get("name") or "") or fed(p, vents)):
            nat = "hot_spring"
        if nat in ("hot_spring", "geyser") and any(inside(k) for k in p):
            x, y = np.mean(p, 0)
            springs.append(dict(name=proper(t.get("name")), kind=nat, at=[round(float(x), 1), round(float(y), 1)], y=round(zat(x, y), 2),
                                poly=simplify(p, 0.4) if f["geom"] == "area" else None))
            if f["geom"] == "area":
                ImageDraw.Draw(hot).polygon([(k[0] + half, k[1] + half) for k in p], fill=1)
        elif t.get("surface") in ("wood", "boardwalk") or t.get("bridge") == "boardwalk":
            if f["geom"] == "line" and not structures.is_platform(f):
                walks.append(simplify(p, 0.3))
        elif t.get("highway") and f["geom"] == "line" and any(inside(k) for k in p):
            for run in outside(simplify(p, 0.5), np.maximum.reduce([fw, gr, sand, tee]), half):
                roads.append(dict(kind=t["highway"], pts=run, bridge="bridge" in t))
                for k in d.get("bridges", []):  # an old road that only walkers use now keeps the bridge of a road
                    if "bridge" in t and structures.near_line(k["at"], [run])[0] < 8:
                        roads[-1]["width"] = k["width"]
        elif t.get("waterway") in ("river", "stream") and f["geom"] == "line" and any(inside(k) for k in p):
            streams.append(dict(kind=t["waterway"], name=proper(t.get("name")), pts=[k for k in simplify(p, 1.0) if max(map(abs, k)) < half + 60]))
        elif "building" in t and f["geom"] == "area" and inside(np.mean(p, 0)):
            m = fine(p) > 0
            up = (roofs - nd.zoom(dem, 2 * size / dem.shape[0], order=1)[: 2 * size, : 2 * size])[m]
            up = up[np.isfinite(up) & (up > 1.5) & (up < 45)]
            tall = round(float(np.percentile(up, 97)), 1) if len(up) > 20 else 4.5
            if not t.get("name") and m.sum() < 1600:  # a cabin under trees: the highest echoes are theirs
                tall = min(tall, round(3 + 0.35 * math.sqrt(m.sum() / 4), 1))
            houses.append(dict(name=proper(t.get("name")), poly=simplify(p, 0.3), height=tall))
    wide = structures.platforms(d_osm(c), walks, d.get("walks", []))
    benches = structures.seats(d_osm(c), half) + d.get("benches", [])
    # Feet have worn the ground bare where people sit: no brush grows through a bench.
    for k in benches:
        worn = structures.below(k, 0.9, *np.meshgrid(post[:-1] + 0.5, post[:-1] + 0.5))
        surf[worn & np.isin(surf, [SURFACE["meadow"], SURFACE["sage"]])] = SURFACE["gravel"]
    surf[(np.asarray(hot) > 0) & (surf == SURFACE["water"])] = SURFACE["hotwater"]
    # The outline on the map is rarely the shore: a pool that is mostly hot is hot to its edge.
    lab, k = nd.label((surf == SURFACE["water"]) | (surf == SURFACE["hotwater"]))
    share = np.asarray(nd.mean(surf == SURFACE["hotwater"], lab, np.arange(k + 1)))
    surf[(lab > 0) & (share > 0.5)[lab]] = SURFACE["hotwater"]
    gy, gx = np.gradient(z)
    steep = np.hypot(gx, gy)[:-1, :-1]
    surf[(steep > 0.85) & (surf != SURFACE["water"])] = SURFACE["rock"]

    # Trees: keep lidar positions, drop those on the hole, name a kind (woods.py).
    T = q["trees"]
    ix, iy = np.clip((T[:, 0] + half).astype(int), 0, size - 1), np.clip((T[:, 1] + half).astype(int), 0, size - 1)
    clear = open_
    keep = (clear[iy, ix] < 0) & (water[iy, ix] < 0.5) & ~np.isin(surf[iy, ix], [SURFACE["paved"], SURFACE["boardwalk"]])
    keep &= ~structures.taken(d.get("landmarks", []), T[:, 0], T[:, 1])
    T = T[keep]
    ix, iy = ix[keep], iy[keep]
    rng = np.random.default_rng(11)
    wood = woods.Wood(d, c, size, q, z, clear, (water < 0.5) & ~np.isin(surf, [SURFACE["paved"], SURFACE["boardwalk"]]), fine, survey(a.id).get("warp"))
    kind = wood.kinds(T, rng)
    x, y, h, r, kind = np.vstack([np.c_[T[:, :4], kind], wood.more]).astype("f4").T
    x, y = wood.ledges(x, y)
    q["chm"] = wood.shade(q["chm"])
    s, hands = wood.choose(x, y, h, r, kind, q["chm"], d.get("max_trees", 24000))
    rest = np.delete(np.c_[x, y, h, r, kind, np.arange(len(x)) * 97 % 256], s, 0).astype("f4")
    rec = woods.records(x[s], y[s], h[s], r[s], kind[s], rng.integers(0, 256, len(s)))
    rec = rec[np.lexsort((rec["x"], rec["z"] // 1600))]
    standing, down = len(rec), woods.lying(wood.fallen())
    rec = np.concatenate([rec, down, woods.handfuls(hands, rng)])
    pools = wood.pools()  # standing water in wet meadow: the ball meets what the eye sees
    water = np.maximum(water, pools)
    surf[pools >= 0.5] = SURFACE["water"]

    if a.preview or a.plan_only:
        plan(c, d, g, z, q["ground"], masks, rec, water)
    if a.plan_only:
        print(f"{a.id}: plan.png, {standing} trees kept, {len(rest)} left out, {len(down)} trunks on the ground")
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
    np.save(c / "far_trees.npy", rest)  # the game leaves these out, the map does not
    (out / "trees.bin").write_bytes(gzip.compress(rec.tobytes(), 9, mtime=0))
    ground = wood.scoured(wood.swept(q["ground"].astype("f4")))
    litter = nd.zoom(sown, 2, order=1)[..., None]  # the same for the photo: keep its light and dark, change its hue
    grass = (nd.zoom(wt["meadow"] - sown, 2, order=1) > 0.8) & (q["cover"] == COVER["meadow"])
    if grass.sum() > 2000 and litter.max() > 0.2:
        lum = ground.mean(-1, keepdims=True)
        tone = ground[grass].mean(0)
        ground = ground * (1 - litter) + litter * tone * (0.55 + 0.45 * lum / max(float(lum[litter > 0.5].mean()), 1))
    Image.fromarray(ground.astype("u1")).save(out / "albedo.webp", quality=90, method=6)
    r4 = np.load(c / "ring4_rgb.npy").astype("f4")
    r4[:3] = np.minimum(r4[:3] * survey(a.id).get("gain", 1), 250)
    pictures = {"ring4": np.moveaxis(r4[:3], 0, 2), "ring32": np.moveaxis(np.load(c / "ring32_rgb.npy")[:3], 0, 2).astype("f4"),
                "ring128": np.moveaxis(far_rgb, 0, 2).astype("f4")}
    wet = ring_water(ring, r4, lake4, lake32, level(flat))
    # One lake, four photos: carry the colour of the nearest water outwards until it meets the deep blue.
    edge = np.zeros((2 * size, 2 * size), bool)
    edge[:60], edge[-60:], edge[:, :60], edge[:, -60:] = True, True, True, True
    shore = edge & (nd.zoom(water, 2, order=1) > 0.9)
    if shore.sum() > 4000:
        near = np.median(ground[shore], 0)
        for k, cell, reach in (("ring4", 2.0, 1500), ("ring32", 16.0, 9000)):
            im = pictures[k]
            m = nd.zoom(wet[k].astype("f4"), im.shape[0] / wet[k].shape[0], order=1) > 0.5
            if not m.any():
                continue
            line = (np.arange(im.shape[0]) + 0.5) * cell - im.shape[0] * cell / 2
            r = np.hypot(*np.meshgrid(line, line)) - half
            w = (smooth(reach, 0, r) * m)[..., None]
            pictures[k] = im * (1 - w) + near * w
            near = np.median(pictures[k][m & (r > reach * 0.4)], 0) if (m & (r > reach * 0.4)).any() else near
    near = rocks.sector(d, c, out, ring, pictures, (az, alt)) if "sector" in d else None  # changes the rings' posts too
    rings = {}
    for k, s, step in (("ring4", 4096, 0.05), ("ring32", 32768, 0.1), ("ring128", 131072, 0.5))[: 3 if beyond else 2]:
        rings[k] = dict(size=s, **write_height(out / f"{k}.bin", ring[k], step))
        Image.fromarray(pictures[k].clip(0, 255).astype("u1")).save(out / f"{k}.webp", quality=80 if k != "ring128" else 72, method=6)

    t4 = np.load(c / "ring4_trees.npy").astype("f4") if (c / "ring4_trees.npy").exists() else r4
    ndvi4, lum4 = (t4[3] - t4[0]) / np.maximum(t4[3] + t4[0], 1), t4[:3].mean(0)
    tree4 = nd.uniform_filter(((lum4 < 92) & (ndvi4 > -0.05)).astype("f4"), 4)[2::4, 2::4]
    tree4 = tree4 * (wet["ring4"] < 0.5)  # deep water is as dark as a wood
    if "snow" in d:
        tree4 = rocks.treeline(tree4, ring["ring4"])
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
    far_sun = smooth(-0.02, 0.02, ta - np.maximum(march(ring["ring128"], az, 80, 256.0), 0))[:-1, :-1]
    (out / "ringwater.bin").write_bytes(pack8(*[u8(wet[k]) for k in ("ring4", "ring32", "ring128")], q8(far_sun)))

    pins = [[*p, round(zat(*p), 3)] for p in d["green"]["pins"]]
    tees = {k: dict(at=t["at"], yaw=t["yaw"], y=round(zat(*t["at"]), 3)) for k, t in d["tees"].items()}
    for k, t in d["tees"].items():
        if t.get("deck"):
            tees[k] |= dict(y=t["level"], deck=list(structures.size(t)))
    path = [list(p) for p in d["path"]]
    length = lambda t: sum(math.dist(p, q_) for p, q_ in zip([t["at"], *path], path))
    for t in tees.values():
        t["yards"] = round(length(t) * 1.09361)
    skip = {"green", "tees", "fairways", "bunkers", "clear", "path", "raise", "shelves", "max_trees", "tree_margin", "fairway_smooth", "rim", "fill", "boulders", "thermal", "survey", "walks", "bridges", "driftwood", "trees_first"}
    save_json(out / "hole.json", {
        **{k: v for k, v in d.items() if k not in skip},
        **({"sector": near} if near else {}), **({"ragged": True} if ragged else {}),
        "lon": site["lon"], "lat": site["lat"], "e0": site["e0"], "n0": site["n0"], "size": size,
        "height": write_height(out / "height.bin", *steps(z, np.maximum.reduce([fw, gr, sand, tee]))), "rings": rings,
        "sun": dict(azimuth=round(az, 2), altitude=round(alt, 2)),
        "tees": tees, "pins": pins, "path": path,
        "green": [[round(float(x), 2), round(float(y), 2)] for x, y in closed_spline(d["green"]["poly"], 2.0)],
        "bunkers": [[[round(float(x), 2), round(float(y), 2)] for x, y in closed_spline(b["poly"], 1.5)] for b in d.get("bunkers", [])],
        "trees": standing, "springs": springs, "boardwalks": walks, **({"platforms": wide} if wide else {}), **({"benches": benches} if benches else {}),
        **({"boulders": boulders(d["boulders"], d["number"], water, built)} if "boulders" in d else {}), "roads": roads, "streams": streams, "buildings": houses,
        "sources": {k: v for k, v in site.get("sources", {}).items()},
    })
    write_index()
    kb = {p.name: round(p.stat().st_size / 1024) for p in sorted(out.iterdir())}
    print(f"{a.id}: sun az {az:.0f} alt {alt:.0f}, {standing} trees, {len(down)} fallen, {sum(kb.values()) / 1024:.1f} MB {kb}")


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
