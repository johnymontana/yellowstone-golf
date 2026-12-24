#!/usr/bin/env python3
"""Draw the yardage-book plate of a hole, in the manner of the park service's large-scale detail maps.

  python tools/maps/hole.py --id midway [--preview DIR]
  python tools/maps/hole.py --all

Reads the finished hole in public/holes/<id>/ (tools/geo/bake.py), so the plate and the 3D course are the same
ground, the same turf and the same trees. Names come from OpenStreetMap through the geo cache; without the
cache the plate is still drawn, with the names hole.json holds. Writes next to it:
  map.webp       the hole and what is around it, about 2000 pixels, north up
  map-wide.webp  the whole square at 1 pixel a metre, for the edges of the window
  map.json       where both lie, the bearing of play, names, hazards with carries, landing areas
No lettering is drawn into the pictures. The light falls from the upper left of the screen once the map is
turned to put play up the page (docs/research/patterson-cartography.md, 7.2).
"""
from __future__ import annotations

import argparse
import gzip
import io
import json
import math
import re
import sys
import time
import zlib
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ni

from carto import hex3, inner_ramp, lay, multiply, noise, relief, save_webp, shade, smooth
from frame import CACHE
from common import proper

ROOT = Path(__file__).resolve().parents[2]
HOLES = ROOT / "public" / "holes"
YARD = 0.9144
MEADOW, SAGE, FOREST, SINTER, MAT, ROCK, WATER, PAVED, GRAVEL, BOARD, HOT, SCREE = range(12)
GROUND = {MEADOW: "#dfe0be", SAGE: "#dcd9bd", FOREST: "#bccab0", SINTER: "#f2eee4", MAT: "#e6c79a", ROCK: "#cfc9bf", WATER: "#c1e0ef",
          PAVED: "#efece4", GRAVEL: "#e9e2d0", BOARD: "#e4dcc8", HOT: "#8fd0d8", SCREE: "#dad6cb"}
SAND = {"pale": "#f6efdb", "black": "#77736e", "ochre": "#e7c48d"}
FAIRWAY, FIRST, ROUGH, GREEN, COLLAR = "#aecb86", "#bbcf97", "#c6d3a4", "#96cb8b", "#a4c983"
SHADE, CONTOUR, PAGE = "#8fa9b5", "#8a6a48", "#ebeee6"
#: What steep ground is made of (`rock` of a design), in the light key of the map: the walls of the canyon are yellow.
ROCKS = dict(rhyolite="#e3d4b6", tuff="#d3cab8", andesite="#c0b8ae", basalt="#aeaaa6", calcite="#eeebe3", breccia="#cdbfac", scree="#d8cdba")
#: Full width of a drawn way in metres.
WAYS = dict(motorway=8, trunk=8, primary=7.5, secondary=7.2, tertiary=6.6, unclassified=5.6, residential=5.6, service=4.4, track=3.0)


# ---------------------------------------------------------------- reading the hole
def planes8(path, n, k):
    d = np.frombuffer(gzip.decompress(path.read_bytes()), "u1").reshape(k, n, n)
    return np.cumsum(d, axis=2, dtype="u1")


def height(path, c):
    n = c["n"]
    b = np.frombuffer(gzip.decompress(path.read_bytes()), "u1")
    d = (b[: n * n].astype("u2") | (b[n * n :].astype("u2") << 8)).reshape(n, n).copy()
    d[:, 0] = np.cumsum(d[:, 0], dtype="u2")
    return np.cumsum(d, axis=1, dtype="u2").astype("f4") * c["scale"] + c["base"]


class View:
    """A window on the hole: `x`, `z` its upper left corner in metres, `s` pixels a metre."""

    def __init__(self, x, z, w, h, s):
        self.x, self.z, self.s = x, z, s
        self.w, self.h = round(w * s), round(h * s)

    def px(self, p):
        return (np.asarray(p, float).reshape(-1, 2) - (self.x, self.z)) * self.s

    def grid(self, a, half, order=1, cells=True):
        """Resample a 1 m raster of the hole (values at cell centres, or at the posts) to this window."""
        o = 0.5 if cells else 0.0
        v = (np.arange(self.h) + 0.5) / self.s + self.z + half - o
        u = (np.arange(self.w) + 0.5) / self.s + self.x + half - o
        return ni.map_coordinates(a.astype("f4"), np.meshgrid(v, u, indexing="ij"), order=order, mode="nearest", output="f4")

    def draw(self, f, ss=4):
        """Coverage 0..1 of whatever `f(draw, to_px, scale)` paints, drawn large and averaged down."""
        im = Image.new("L", (self.w * ss, self.h * ss))
        f(ImageDraw.Draw(im), lambda p: [tuple(q) for q in self.px(p) * ss], self.s * ss)
        a = np.asarray(im, "f4") / 255
        return a.reshape(self.h, ss, self.w, ss).mean((1, 3))

    def lines(self, ways, width, ss=4):
        def f(d, to, k):
            for w in ways:
                p = to(w)
                q = max(1, round(width * k))
                d.line(p, fill=255, width=q, joint="curve")
                for x, y in (p[0], p[-1]):
                    d.ellipse([x - q / 2, y - q / 2, x + q / 2, y + q / 2], fill=255)

        return self.draw(f, ss)

    def polys(self, polys, ss=4):
        return self.draw(lambda d, to, k: [d.polygon(to(p), fill=255) for p in polys if p is not None and len(p) > 2], ss)


# ---------------------------------------------------------------- trees
# Kinds of tree as tools/geo/woods.py writes them. Those with leaves have a colour for summer and one for September.
SPRUCE, YOUNG, ASPEN, WILLOW, BARE, FALLEN = 1, 3, 4, 5, (2, 6), (8, 10)
LEAVES = {ASPEN: ((1.06, 1.06, 0.88), (1.52, 1.14, 0.56)), WILLOW: ((1.12, 1.04, 0.98), (1.46, 1.04, 0.62))}


def crown_stamp(r, kind, variant, light):
    """One tree from above, r pixels to the edge of the crown: colour weight (0 dark .. 1 lit) and coverage."""
    rng = np.random.default_rng(97 * variant + kind)
    n = int(math.ceil(r * 1.25)) + 1
    ss = 5
    q = (np.arange((2 * n + 1) * ss) + 0.5) / ss - n - 0.5
    y, x = np.meshgrid(q, q, indexing="ij")
    rr, th = np.hypot(x, y), np.arctan2(y, x)
    if kind in BARE:  # a dead tree is a few bare limbs
        a = np.zeros_like(rr)
        for t in np.linspace(0, 2 * np.pi, 6, endpoint=False) + rng.uniform(0, 1):
            t += rng.uniform(-0.3, 0.3)
            along, side = x * np.cos(t) + y * np.sin(t), np.abs(-x * np.sin(t) + y * np.cos(t))
            a = np.maximum(a, (along > 0) * (along < r * rng.uniform(0.75, 1.15)) * (side < 0.42))
        lit = np.full_like(rr, 0.5)
    else:
        k = rng.integers(7, 11)
        edge = r * (0.95 + 0.09 * np.sin(k * th + rng.uniform(0, 6)) + 0.05 * np.sin((2 * k + 1) * th + rng.uniform(0, 6)))
        a = rr < edge
        t = np.clip(rr / np.maximum(edge, 1e-3), 0, 1)
        lam = (x * light[0] + y * light[1]) / np.maximum(rr, 0.3)
        whorl = 0.10 * np.sin(k * th + 2.4 * t * np.pi + rng.uniform(0, 6)) * smooth(0.25, 0.7, t)
        lit = 0.56 + 0.50 * lam * np.minimum(1, t * 1.6) - 0.12 * smooth(0.6, 1.0, t) + whorl
    m = (2 * n + 1, ss, 2 * n + 1, ss)
    a = a.astype("f4")
    cover = a.reshape(m).mean((1, 3))
    return np.clip((lit * a).reshape(m).mean((1, 3)) / np.maximum(cover, 1e-3), 0, 1).astype("f4"), cover.astype("f4"), n


def disc(r):
    n = int(math.ceil(r)) + 1
    y, x = np.mgrid[-n : n + 1, -n : n + 1]
    return np.clip(r + 0.5 - np.hypot(x, y), 0, 1).astype("f4"), n


def stamp(shape, x, y, n):
    """Slices of a (2n+1)-wide stamp centred on a pixel, clipped to the picture."""
    c, r = int(round(x)), int(round(y))
    x0, y0, x1, y1 = c - n, r - n, c + n + 1, r + n + 1
    a, b, u, v = max(y0, 0), min(y1, shape[0]), max(x0, 0), min(x1, shape[1])
    if a >= b or u >= v:
        return None
    return (slice(a, b), slice(u, v)), (slice(a - y0, b - y0), slice(u - x0, v - x0))


def forest(rgb, trees, v, light, up, clear, autumn):
    """Every tree of the lidar survey: first its shadow on the ground, then the crowns, far ones first."""
    x, y = v.px(trees[:, :2]).T
    keep = (x > -20) & (y > -20) & (x < v.w + 20) & (y < v.h + 20)
    t, x, y = trees[keep], x[keep], y[keep]
    h, kind, tint = t[:, 2], t[:, 4].astype(int), t[:, 5]
    r = np.maximum(t[:, 3] * v.s * (1.2 if v.s < 1.5 else 1.0), 0.9)
    away = np.array([-light[0], -light[1]])
    dark = np.zeros(rgb.shape[:2], "f4")
    for i in np.nonzero(~np.isin(kind, BARE))[0]:
        s, n = disc(max(r[i] * 0.95, 0.8))
        reach = r[i] * 0.75 + h[i] * 0.10 * v.s
        for f in (0.55, 1.0):  # two discs make the shadow a little longer than wide
            at = stamp(dark.shape, x[i] + away[0] * reach * f, y[i] + away[1] * reach * f, n)
            if at:
                dark[at[0]] = np.maximum(dark[at[0]], s[at[1]])
    rgb = multiply(rgb, ni.gaussian_filter(dark, 0.35 * v.s**0.5) * 0.72 * clear, SHADE)
    lit_c, dark_c = hex3("#b0c795"), hex3("#4d7051")
    stamps = {}
    for i in np.argsort(-(t[:, 0] * up[0] + t[:, 1] * up[1])):
        rq = max(1, round(r[i] * 2)) / 2
        var = int(tint[i]) % 6
        key = (rq, kind[i], var)
        if key not in stamps:
            stamps[key] = crown_stamp(max(rq, 0.8), kind[i], var, light)
        lit, cover, n = stamps[key]
        at = stamp(rgb.shape[:2], x[i], y[i], n)
        if not at:
            continue
        a, b = at
        w = float(tint[i]) / 255 - 0.5
        if kind[i] in BARE:
            c = hex3("#8d8a80") * np.ones(lit[b].shape + (1,), "f4")
        else:
            c = dark_c + (lit_c - dark_c) * (lit[b][..., None] * (0.82 if kind[i] == YOUNG else 1))
            # Lodgepole runs olive, spruce blue-green, young trees light; no two are quite alike.
            c = c * (1 + 0.12 * w) + np.float32([0.03 * w, 0.0, -0.03 * w]) + (np.float32([-0.035, -0.012, 0.012]) if kind[i] == SPRUCE else np.float32([0.022, 0.006, -0.012]) if kind[i] == YOUNG else 0)
            if kind[i] in LEAVES:
                c = np.clip(c * np.float32(LEAVES[kind[i]][autumn]), 0, 1)
        m = cover[b][..., None]
        rgb[a] = rgb[a] * (1 - m) + c * m
    return np.clip(rgb, 0, 1)


# ---------------------------------------------------------------- the picture
def paint(hole, v, H):
    half, s, (hh, ww) = hole["size"] / 2, v.s, (v.h, v.w)
    seed = hole["number"] * 100
    az = (315 + H["bearing"]) % 360
    light = np.array([math.sin(math.radians(az)), -math.cos(math.radians(az))])
    up = (math.sin(math.radians(H["bearing"])), -math.cos(math.radians(H["bearing"])))
    grain = noise((hh, ww), 1.1 * s, seed)
    broad = noise((hh, ww), 7 * s, seed + 1)

    # Ground: a soft colour for each kind, its edges loosened by a little noise.
    ids = H["surface"]
    rgb = np.zeros((hh, ww, 3), "f4")
    total = np.zeros((hh, ww), "f4")
    part = {}
    for i, c in GROUND.items():
        if i in (WATER, HOT, PAVED, BOARD):
            continue
        m = (ids == i).astype("f4")
        if not m.any():
            continue
        crisp = i in (SINTER, MAT)
        w = v.grid(ni.gaussian_filter(m, 0.9 if crisp else 2.4), half)
        w = np.clip(w + 0.10 * grain * (w > 0.02) * (w < 0.98), 0, 1) ** (2.4 if crisp else 1.3) + 1e-5 * (i == MEADOW)
        part[i] = w
        rgb += w[..., None] * (walls(hole, v, H, c) if i in (ROCK, SCREE) and hole.get("rock") else hex3(c))
        total += w
    rgb /= np.maximum(total, 1e-6)[..., None]
    # The photograph (trees and their shadows already taken out) gives the ground its own markings.
    photo = np.dstack([finer(v, H["photo"][..., k], half) for k in range(3)])
    lum = photo @ np.float32([0.30, 0.59, 0.11])
    mid = ni.gaussian_filter(lum, 14 * s)
    rgb *= (1 + np.clip((lum - mid) * 0.75, -0.13, 0.10))[..., None]
    rgb *= (1 + 0.012 * broad)[..., None]
    tone = photo - lum[..., None]
    # Bare walls take more of it: the bands of a canyon are its colours.
    bare = np.clip((part.get(ROCK, 0) + part.get(SCREE, 0)) / np.maximum(total, 1e-6), 0, 1) if hole.get("rock") else np.zeros((hh, ww), "f4")
    rgb = np.clip(rgb + ni.gaussian_filter(tone, (2 * s, 2 * s, 0)) * (0.30 + 0.22 * bare)[..., None], 0, 1)
    # Thermal ground is drawn by the photograph itself: no palette beats those mats. Only lifted to the map's key.
    basin = v.grid(H["basin"], half)
    basin = np.clip(np.maximum(basin, (part.get(SINTER, 0) + part.get(MAT, 0)) / np.maximum(total, 1e-6)), 0, 1)
    real = lifted(photo)
    rgb = rgb * (1 - 0.88 * basin[..., None]) + real * 0.88 * basin[..., None]

    # Turf. The distance planes give edges as sharp as the picture is.
    sdf = {k: v.grid((p.astype("f4") - 128) / 16, half) for k, p in H["masks"].items()}
    edge = lambda d, at=0.0: np.clip((d - at) * s + 0.5, 0, 1)
    crisped = lambda m, soft=0.55: np.clip((v.grid(ni.gaussian_filter(m, soft), half) - 0.5) * 2.2 * s + 0.5, 0, 1)
    wet, hot = crisped(H["water"] * (1 - H["hot"])), crisped(H["hot"])
    dry = 1 - np.maximum(wet, hot)
    turfy = np.isin(ids, (MEADOW, SAGE, FOREST)).astype("f4")
    near = np.maximum(sdf["fairway"], sdf["green"])
    rough = smooth(-7.9, -5.2, near + 0.7 * grain) * v.grid(ni.gaussian_filter(turfy, 1.2), half)
    rgb = lay(rgb, rough * 0.85 * dry, ROUGH)
    f = sdf["fairway"]
    rgb = lay(rgb, edge(f, -3) * 0.9 * dry, FIRST)
    zz, xx = np.meshgrid((np.arange(hh) + 0.5) / s + v.z, (np.arange(ww) + 0.5) / s + v.x, indexing="ij")
    stripe = stripes(xx, zz, H["line"])
    fair = hex3(FAIRWAY) * (1 + 0.022 * stripe)[..., None]
    rgb = lay(rgb, edge(f) * dry, fair)
    # A darker hair along the edge of the mown grass, as a mower leaves it.
    rgb = multiply(rgb, np.clip(1 - np.abs(f) * s / 0.9, 0, 1) * 0.16 * dry, "#6f8f52")
    g = sdf["green"]
    rgb = lay(rgb, edge(g, -1.2), COLLAR)
    rgb = lay(rgb, edge(g), GREEN)
    rgb = multiply(rgb, np.clip(1 - np.abs(g) * s / 0.9, 0, 1) * 0.42, "#4d7f49")
    rgb = lay(rgb, edge(sdf["tee"]), "#9ccb8f")
    rgb = multiply(rgb, np.clip(1 - np.abs(sdf["tee"]) * s / 0.9, 0, 1) * 0.35, "#4d7f49")

    # Relief over everything that is ground.
    z = v.grid(H["z"], half, order=3 if s > 1.5 else 1, cells=False)
    z = ni.gaussian_filter(z, 0.8 * s)
    cell = 1 / s
    sh = relief(z, cell, 2.5, az, contrast=0.5)
    quiet = np.maximum(edge(f, -2), edge(g, -2))
    sh = sh * (1 - 0.25 * quiet)
    rgb = shade(rgb, sh * dry, ks=0.80, kl=0.60, shadow="#9fb3c6")

    rgb = cliffs(rgb, z, v, dry)

    # Contours: fine every metre, firmer every five, thinned out where they would crowd.
    gy, gx = np.gradient(z)
    slope = np.maximum(np.hypot(gx, gy), 1e-5)
    keep = dry * (1 - edge(g, -1.5)) * (1 - 0.6 * edge(f))
    for step, a, w in ((1, 0.20, 0.45), (5, 0.42, 0.62)):
        off = np.abs((z / step + 0.5) % 1 - 0.5) * step / slope
        gap = step / slope
        line = np.clip(w + 0.5 - off, 0, 1) * smooth(2.6, 6.5, gap)
        if step == 1:
            line *= np.abs((np.round(z) % 5)) > 0.5
        rgb = multiply(rgb, line * a * keep, CONTOUR)

    # Sand, with the lip's shadow inside.
    sand = edge(sdf["sand"]) * (1 - edge(g))
    if sand.max() > 0:
        c = SAND[hole.get("sand") or "pale"]
        black = hole.get("sand") == "black"
        body = hex3(c) * (1 + (0.05 if black else 0.018) * noise((hh, ww), 0.7, seed + 3))[..., None]
        rgb = lay(rgb, sand, body)
        k = max(1.0, 0.55 * s)
        moved = ni.shift(sand, (-light[1] * k * 1.8, -light[0] * k * 1.8), order=1, mode="nearest")
        lip = np.clip(sand - ni.gaussian_filter(moved, k * 0.6), 0, 1)
        rgb = multiply(rgb, lip * (0.7 if black else 0.55), "#6d6a72" if black else "#b59a72")
        rgb = multiply(rgb, np.clip(1 - np.abs(sdf["sand"]) * s / 0.9, 0, 1) * 0.35 * (1 - edge(g)), "#7a6a4c")

    # Water with darker margins and one fine shoreline.
    if wet.max() > 0:
        width = 9 * s if s > 1.5 else 7
        ramp = inner_ramp(wet, width)
        body = hex3("#c4e2f0") * (1 - 0.30 * ramp**1.6)[..., None] + hex3("#8ccae6") * (0.30 * ramp**1.6)[..., None]
        body *= (1 + 0.006 * grain)[..., None]
        cast = np.clip(wet - ni.gaussian_filter(ni.shift(wet, (-light[1] * 0.9 * s, -light[0] * 0.9 * s), order=1, mode="nearest"), 0.5 * s), 0, 1)
        rgb = lay(rgb, wet, body)
        rgb = multiply(rgb, cast * 0.45, "#7fb0cc")
        shore = np.clip(1.15 - np.abs(wet - 0.5) * 2.3, 0, 1)
        rgb = lay(rgb, shore * 0.85, "#48b1dc")
    streams = [r["pts"] for r in hole["streams"] if len(r["pts"]) > 1 and r["kind"] != "river"]
    if streams:
        rgb = lay(rgb, v.lines([over(curve(p), hole.get("falls") or []) for p in streams], max(0.7, 1.0 / s)) * dry * (0.85 - 0.6 * basin) * (1 - edge(g, -3)) * (1 - 0.7 * edge(f, -1)), "#69bde0")
    # A river of many shallow arms may have left the survey no surface at all. The map still says where it runs.
    for r in hole["streams"]:
        p = curve(r["pts"]) if r["kind"] == "river" and len(r["pts"]) > 1 else []
        ij = [np.clip(np.floor(q + half), 0, 2 * half - 1).astype(int) for q in p if np.abs(q).max() < half]
        if ij and np.mean([H["water"][j[1], j[0]] > 0.5 for j in ij]) < 0.1:
            c = v.lines([p], 3.6)
            rgb = lay(rgb, c * 0.9, "#bcdfee")
            rgb = lay(rgb, np.clip(c - v.lines([p], 3.6 - 2 * max(0.5, 0.8 / s)), 0, 1) * 0.85, "#48b1dc")

    rgb = pools(rgb, hole, v, photo, hot)

    # Roads and trails.
    ways = {}
    for r in hole["roads"]:
        if len(r["pts"]) > 1:
            ways.setdefault(r["kind"], []).append(r["pts"])
    lots = crisped((ids == PAVED).astype("f4"), 1.5)
    road = np.maximum(lots, np.max([v.lines([curve(q) for q in p], WAYS[k]) for k, p in ways.items() if k in WAYS] or [np.zeros((hh, ww), "f4")], axis=0))
    rim = max(0.55 * s, 1.1)
    out = np.clip(ni.maximum_filter(road, size=int(2 * round(rim) + 1)) - road, 0, 1)
    turf = np.maximum(edge(g, -1), edge(f))
    rgb = lay(rgb, ni.gaussian_filter(out, 0.4) * 0.75 * (1 - turf), "#a79f8e")
    rgb = lay(rgb, road * (1 - turf), "#f3f0e9")
    trails = [curve(p) for k, q in ways.items() if k not in WAYS for p in q]
    boards = [b for b in hole["boardwalks"] if len(b) > 1]
    if trails:
        u = min(1.0, 2.8 / s)  # drawn in pixels on a large scale, in metres on a small one
        dash = v.draw(lambda d, to, k: [d.line(to(q), fill=255, width=max(1, round(1.1 * u * k))) for p in trails for q in dashes(p, 4.6 * u, 2.6 * u)])
        rgb = lay(rgb, v.lines(trails, 2.0 * u) * 0.55 * (1 - turf), "#f0ead9")
        rgb = lay(rgb, dash * 0.85 * (1 - 0.6 * turf), "#6d7350")

    rgb = deck(rgb, boards, v, light)
    for q in hole.get("platforms") or []:  # stairs and lookouts at a brink, as wide as the survey measured them
        rgb = deck(rgb, [q["line"]], v, light, 2 * q["half"])
    clear = 1 - np.maximum(edge(g, -0.5), 0) * 0.35
    if len(H["down"]):  # trunks on the ground: a grain in the burnt slope, no more
        rgb = lay(rgb, v.lines(H["down"], max(0.4, 0.7 / s)) * dry * 0.42 * clear, "#f4efe2")
    rgb = tees(rgb, hole, v, light)
    rgb = forest(rgb, H["trees"], v, light, up, clear, "09-08" < hole["light"]["date"] < "10-20")
    rgb = houses(rgb, hole, v, light)
    if hole.get("falls"):
        rgb = falls(rgb, hole, v)
    rgb = built(rgb, hole, v, light)
    return np.clip(rgb, 0, 1)


def walls(hole, v, H, plain):
    """Colour of bare rock at every pixel: what the design says the ground is made of, later entries over earlier."""
    out = np.ones((v.h, v.w, 3), "f4") * hex3(plain)
    z = v.grid(H["z"], hole["size"] / 2, cells=False)
    for r in hole["rock"]:
        m = v.polys([r["poly"]], 1) * (z >= r.get("from", -1e9)) * (z <= r.get("to", 1e9))
        # The tint is meant for light, the map for eyes: a third of its strength is what a print shows.
        c = np.clip(hex3(ROCKS[r["kind"]]) * np.float32(r.get("tint", (1, 1, 1))) ** 0.33, 0, 1)
        out = lay(out, ni.gaussian_filter(m, 1.5 * v.s), c)
    return out


def cliffs(rgb, z, v, dry):
    """Where flat ground breaks off into a wall: a firm brown lip, and a breath of light on the ground above it."""
    q = ni.gaussian_filter(z, 1.1 * v.s)
    gy, gx = np.gradient(q)
    slope = np.hypot(gx, gy) * v.s
    steep = ni.maximum_filter(slope, size=int(2 * round(1.5 * v.s) + 1))
    bend = -ni.laplace(q) * v.s**2  # above 0 where the ground arches, as at a brink
    lip = smooth(0.16, 0.55, bend) * smooth(1.1, 1.9, steep) * (1 - smooth(1.3, 2.1, slope))
    foot = smooth(0.16, 0.6, -bend) * smooth(1.2, 2.2, steep)
    rgb = multiply(rgb, lip * dry * 0.42, "#8a6f5a")
    return multiply(rgb, foot * dry * 0.22, "#8fa0b0")


def oblong(at, yaw, w, l):
    """Corners of a rectangle that looks along a heading."""
    a = math.radians(yaw)
    f, r = np.array([math.sin(a), -math.cos(a)]), np.array([math.cos(a), math.sin(a)])
    return [np.add(at, f * l / 2 * i + r * w / 2 * j) for i, j in ((1, 1), (1, -1), (-1, -1), (-1, 1))]


def tees(rgb, hole, v, light):
    """Tees that are timber decks on a slope have no turf in the masks: a frame, boards across, a shadow below."""
    decks = [oblong(t["at"], t["yaw"], *t["deck"]) for t in hole["tees"].values() if t.get("deck")]
    if not decks:
        return rgb
    c = v.polys(decks)
    away = -light
    cast = v.polys([np.add(p, away * 1.6) for p in decks])
    rgb = multiply(rgb, np.clip(ni.gaussian_filter(cast, 0.35 * v.s) - c, 0, 1) * 0.6, SHADE)
    rgb = lay(rgb, c, "#7d5f42")
    inner = v.polys([np.mean(p, axis=0) + (np.array(p) - np.mean(p, axis=0)) * 0.86 for p in decks])
    rgb = lay(rgb, inner, "#cdae86")
    if v.s > 1.8:
        def planks(d, to, k):
            for p in decks:
                for t in np.linspace(0.12, 0.88, 7):
                    d.line(to([p[0] + (p[3] - p[0]) * t, p[1] + (p[2] - p[1]) * t]), fill=255, width=max(1, round(0.16 * k)))

        rgb = lay(rgb, v.draw(planks) * inner * 0.45, "#8c6b49")
    return rgb


def built(rgb, hole, v, light):
    """Needles of rock and what people built on a cliff: `landmarks` of the design."""
    marks = hole.get("landmarks") or []
    away = -light
    for m in (m for m in marks if m["model"] == "viaduct"):
        # As a bridge stands on a map: firm edges, and its shadow on the slope below.
        w = 9.4
        c = v.lines([curve(m["line"])], w)
        cast = v.lines([curve(np.add(m["line"], away * 6))], w)
        rgb = multiply(rgb, np.clip(ni.gaussian_filter(cast, 0.8 * v.s) - c, 0, 1) * 0.7, "#8b9db0")
        rgb = lay(rgb, c, "#6e6258")
        # The roadway runs on over both ends, or the frame would close it off like a pill.
        p = np.asarray(m["line"], float)
        ends = [a + (a - b) / np.hypot(*(a - b)) * w for a, b in ((p[0], p[1]), (p[-1], p[-2]))]
        rgb = lay(rgb, v.lines([curve([ends[0], *p, ends[1]])], w - max(1.6, 2.4 / v.s)), "#f3f0e9")
    wall = [m["line"] for m in marks if m["model"] == "guardwall"]
    if wall:
        rgb = lay(rgb, v.lines(wall, max(0.8, 1.1 / v.s)), "#8b7f72")
    rock = hex3(ROCKS["breccia"])
    for i, m in enumerate(q for q in marks if q["model"].startswith("spire") or q["model"] == "pillar"):
        # Seen from above a needle is small. Its shadow, long and pointed, says how tall it is.
        rng = np.random.default_rng(31 * i + 7)
        at, r = np.asarray(m["at"], float), max(m["radius"] * 0.8, 1.6 / v.s)
        side = np.array([-away[1], away[0]])
        tip = at + away * (r + m["height"] * 0.62)
        cast = v.polys([[at + side * r * 0.95, at + away * r * 0.8 + side * r * 0.8, tip + side * r * 0.12, tip - side * r * 0.12, at + away * r * 0.8 - side * r * 0.8, at - side * r * 0.95]])
        rgb = multiply(rgb, ni.gaussian_filter(cast, 0.25 * v.s) * 0.75, "#7f8ea0")
        t = np.linspace(0, 2 * np.pi, 9, endpoint=False) + rng.uniform(0, 0.6)
        ring = np.c_[np.cos(t), np.sin(t)] * (r * rng.uniform(0.82, 1.12, 9))[:, None]
        peak = away * r * 0.18
        rgb = lay(rgb, v.polys([at + ring * 1.08]), "#7a6552")
        for a, b in zip(ring, np.roll(ring, -1, axis=0)):  # facets round a peak, each as bright as it faces the sun
            n = (a + b) / max(np.hypot(*(a + b)), 1e-6)
            k = 0.80 + 0.26 * float(n @ light)
            rgb = lay(rgb, v.polys([[at + a, at + b, at + peak]]), np.clip(rock * k, 0, 1).astype("f4"))
    return rgb


def finer(v, a, half):
    """Resample the photograph, which has its own number of pixels a metre."""
    k = a.shape[0] / (2 * half)
    q = np.meshgrid(((np.arange(v.h) + 0.5) / v.s + v.z + half) * k - 0.5, ((np.arange(v.w) + 0.5) / v.s + v.x + half) * k - 0.5, indexing="ij")
    return ni.map_coordinates(a, q, order=1, mode="nearest", output="f4")


def stripes(x, z, line):
    """Mowing stripes 5 m wide along the line of play: -1..1."""
    best, across = None, None
    for a, b in zip(line, line[1:]):
        d = np.subtract(b, a, dtype=float)
        n = np.hypot(*d)
        if n < 1:
            continue
        u = d / n
        t = np.clip((x - a[0]) * u[0] + (z - a[1]) * u[1], 0, n)
        off = np.hypot(x - a[0] - u[0] * t, z - a[1] - u[1] * t)
        side = (x - a[0]) * -u[1] + (z - a[1]) * u[0]
        if best is None:
            best, across = off, side
        else:
            m = off < best
            best, across = np.where(m, off, best), np.where(m, side, across)
    return np.tanh(np.sin(across * np.pi / 5) * 5)


def dashes(p, on, gap):
    p = np.asarray(p, float)
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    at = lambda q: (np.interp(q, d, p[:, 0]), np.interp(q, d, p[:, 1]))
    out, t = [], 0.0
    while t < d[-1]:
        e = min(t + on, d[-1])
        out.append([at(t), *[tuple(q) for q, k in zip(p, d) if t < k < e], at(e)])
        t += on + gap
    return out


def lifted(photo):
    grey = photo.mean(-1, keepdims=True)
    return np.clip(1 - (1 - np.clip(grey + (photo - grey) * 1.22, 0, 1)) * 0.80, 0, 1)


def curve(p):
    """Round off the corners of a surveyed line."""
    p = np.asarray(p, float)
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    if d[-1] < 6:
        return p
    t = np.linspace(0, d[-1], int(d[-1] / 1.5) + 2)
    q = np.c_[np.interp(t, d, p[:, 0]), np.interp(t, d, p[:, 1])]
    r = ni.gaussian_filter1d(q, 2.2, axis=0, mode="nearest")
    r[0], r[-1] = q[0], q[-1]
    return r


def pools(rgb, hole, v, photo, hot):
    """Hot springs in their own colours, from the photograph. Where it shows only steam, blue fills in.
    Vents too small to outline become a ringed dot."""
    big = [q for q in hole["springs"] if q["poly"] and len(q["poly"]) > 2]
    c = np.maximum(v.polys([q["poly"] for q in big]), hot) if big else hot
    if c.max() > 0:
        inside = ni.distance_transform_edt(c > 0.5).astype("f4") / v.s
        outside = ni.distance_transform_edt(c <= 0.5).astype("f4") / v.s
        deep = smooth(0, 7, inside)[..., None]
        blue = hex3("#6cc4cd") * (1 - deep) + hex3("#2f97b8") * deep
        grey = photo.mean(-1, keepdims=True)
        vivid = np.ptp(photo, axis=-1)
        real = np.clip(grey * 0.92 + 0.08 + (photo - grey) * 1.5, 0, 1)
        w = ni.gaussian_filter(smooth(0.10, 0.32, vivid), 0.8 * v.s)[..., None] * 0.55 + 0.40
        rgb = lay(rgb, np.exp(-((outside / 1.1) ** 2)) * (c < 0.5) * 0.55, "#e8a24a")
        rgb = lay(rgb, c, real * w + blue * (1 - w))
        rgb = lay(rgb, np.exp(-(((inside - 0.2) / 0.5) ** 2)) * c * 0.5, "#f3d9a4")
    drawn = c > 0.5
    small = []
    for q in hole["springs"]:
        x, y = np.round(v.px(q["at"])[0]).astype(int)
        if not q["poly"] and 0 <= x < v.w and 0 <= y < v.h and not drawn[y, x]:
            small.append(q)
    if small:
        r = max(0.9, 1.7 / v.s)
        dot = lambda k: v.draw(lambda d, to, m: [d.ellipse([x - r * k * m, y - r * k * m, x + r * k * m, y + r * k * m], fill=255) for q in small for x, y in to(q["at"])])
        rgb = lay(rgb, dot(1.6) * 0.75, "#eeb36a")
        rgb = lay(rgb, dot(1.0), "#4fb0c6")
    return rgb


def deck(rgb, boards, v, light, wide=2.2):
    if not boards:
        return rgb
    w = max(wide, 2.4 / v.s)
    c = v.lines(boards, w)
    away = ni.shift(c, (-light[1] * 0.9 * v.s, -light[0] * 0.9 * v.s), order=1, mode="nearest")
    rgb = multiply(rgb, np.clip(ni.gaussian_filter(away, 0.3 * v.s) - c, 0, 1) * 0.5, SHADE)
    rgb = lay(rgb, c, "#8c6b49")
    rgb = lay(rgb, v.lines(boards, w * 0.66), "#c9a980")
    if v.s > 1.8:  # the planks
        def planks(d, to, k):
            for b in boards:
                for q in dashes(b, 0.35, 0.75):
                    d.line(to([q[0], q[-1]]), fill=255, width=max(1, round(w * 0.66 * k)))

        rgb = lay(rgb, v.draw(planks) * 0.35, "#8c6b49")
    return rgb


def houses(rgb, hole, v, light):
    b = [q for q in hole["buildings"] if len(q["poly"]) > 2]
    if not b:
        return rgb
    away = -light
    cast = np.zeros(rgb.shape[:2], "f4")
    for f in np.linspace(0.15, 1, 7):
        cast = np.maximum(cast, v.polys([np.asarray(q["poly"], float) + away * (q.get("height") or 5) * 0.55 * f for q in b], 2))
    body = v.polys([q["poly"] for q in b])
    rgb = multiply(rgb, np.clip(ni.gaussian_filter(cast, 0.4), 0, 1) * 0.8 * (1 - body), "#8b9db0")
    rgb = lay(rgb, body, "#6b5d52")
    # The side of the roof that faces the light, split along the longest axis of the plan.
    lit = []
    for q in b:
        p = np.asarray(q["poly"], float)
        c = (p.min(0) + p.max(0)) / 2
        e = np.diff(np.vstack([p, p[:1]]), axis=0)
        u = e[np.argmax(np.hypot(*e.T))]
        n = np.array([-u[1], u[0]]) / max(np.hypot(*u), 1e-6)
        n = n if n @ light > 0 else -n
        lit.append(clip(p, c, n))
    rgb = lay(rgb, v.polys([p for p in lit if len(p) > 2]), "#8d7b6b")
    ring = np.clip(body - ni.minimum_filter(body, size=3), 0, 1)
    return multiply(rgb, ring * 0.55, "#4a4038")


def clip(p, c, n):
    """The part of a polygon on the side of the line through c that n points to."""
    out = []
    for a, b in zip(p, np.roll(p, -1, axis=0)):
        da, db = (a - c) @ n, (b - c) @ n
        if da >= 0:
            out.append(a)
        if da * db < 0:
            out.append(a + (b - a) * da / (da - db))
    return np.array(out)


def bed(line, z, reach=22, least=30):
    """Where nobody followed a creek, the map has one long straight line. Send that along the lowest ground beside it."""
    from skimage.graph import route_through_array

    half, out = z.shape[0] / 2, [line[0]]
    for a, b in zip(np.asarray(line, float)[:-1], np.asarray(line, float)[1:]):
        long = np.hypot(*(b - a))
        # The part of it on the sheet.
        t = np.linspace(0, 1, int(long) + 2)
        on = t[np.abs(a + (b - a) * t[:, None]).max(1) < half - 2]
        if long < least or len(on) < least:
            out.append([*b])
            continue
        p, q = a + (b - a) * on[0], a + (b - a) * on[-1]
        lo = np.maximum(np.floor(np.minimum(p, q) - reach + half), 0).astype(int)
        hi = np.minimum(np.ceil(np.maximum(p, q) + reach + half), z.shape[0]).astype(int)
        g = ni.gaussian_filter(z[lo[1] : hi[1], lo[0] : hi[0]], 1.2)
        yy, xx = np.mgrid[lo[1] : hi[1], lo[0] : hi[0]] + 0.5 - half
        off = np.abs((xx - a[0]) * (b - a)[1] - (yy - a[1]) * (b - a)[0]) / long
        # Metres above the lowest ground near by, on a slope across the way of the water.
        high = np.clip(g - ni.percentile_filter(g, 4, 2 * reach // 2), 0, 1.5)
        cost = 0.12 + high + (off / reach) ** 4 * 0.4
        ends = [tuple(np.clip(np.floor(e + half).astype(int) - lo, 0, hi - lo - 1)[::-1]) for e in (p, q)]
        way = np.array(route_through_array(cost, *ends, fully_connected=True, geometric=True)[0], float)[:, ::-1] + lo + 0.5 - half
        way = ni.gaussian_filter1d(way, 2.5, axis=0, mode="nearest")[4:-4:4]
        out += [*([p] if on[0] > 0 else []), *way, *([q] if on[-1] < 1 else []), [*b]]
    return [[float(x), float(y)] for x, y in out]


def over(line, all_falls):
    """The mapped line of a creek passes a few metres beside the fall that the survey shows. Send it over the edge."""
    for f in all_falls:
        a, b = np.array(f["top"][:2], float), np.array(f["bottom"][:2], float)
        off = np.minimum(np.hypot(*(line - a).T), np.hypot(*(line - b).T))
        if len(line) < 4 or off.min() > 25:
            continue
        i = np.flatnonzero(off < max(12, off.min() + 6, 0.9 * np.hypot(*(b - a))))
        ends = [a, b] if np.hypot(*(line[i[0]] - a)) <= np.hypot(*(line[i[0]] - b)) else [b, a]
        line = np.vstack([line[: i[0]], ends, line[i[-1] + 1 :]])
    return line


def falls(rgb, hole, v):
    for i, f in enumerate(hole["falls"]):
        a, b = np.array(f["top"][:2], float), np.array(f["bottom"][:2], float)
        u = (b - a) / max(np.hypot(*(b - a)), 1e-6)
        n = np.array([-u[1], u[0]])
        w = max(f["width"], 2.4) / 2
        foot = max(f.get("foot", 0) / 2, w * 1.1)
        foam = v.polys([[a - n * w, a + n * w, b + n * foot + u * 3, b - n * foot + u * 3]])
        rgb = lay(rgb, ni.gaussian_filter(foam, 0.6 * v.s) * 0.6, "#ffffff")
        # Strands from the lip to the foot, no two of one length.
        rng = np.random.default_rng(i)
        t = np.linspace(-0.9, 0.9, max(4, round(foot * 1.6)))
        k = rng.uniform(0.75, 1.15, len(t))
        strands = [[a + n * w * q, a + n * w * q + (b + n * foot * q + u * 3 - a - n * w * q) * r] for q, r in zip(t, k)]
        rgb = lay(rgb, v.lines(strands, max(0.5, 0.8 / v.s)) * 0.95, "#ffffff")
        rgb = lay(rgb, v.lines([[a - n * w, a + n * w]], max(1.0, 1.6 / v.s)), "#0096cc")
    return rgb


# ---------------------------------------------------------------- names, hazards, distances
def clean(name):
    """OpenStreetMap's working titles and abbreviations do not belong on a map."""
    if not name or "umerous" in name or any(len(w) > 2 and w.isupper() for w in name.replace("-", " ").split()):
        return None
    return proper(re.split(r" aka |\s*/\s*", name)[0])


KIND_WORDS = "Geyser Geysers Spring Springs Pool Vent Vents Cone Crater Spouter Steamer Bubbler Mouth Indicator Cave Kettle Sputniks Old".split()


def geyser(name):
    """Enthusiasts write "Bell" or "White" for short. On a map that reads as nonsense, so the word goes back."""
    return name and (name if set(name.split()) & set(KIND_WORDS) else f"{name} Geyser")


def middle(poly, sheet):
    """Where the name of a lake goes: well off the shore, and as near to the middle of the sheet as that allows."""
    v = View(-512, -512, 1024, 1024, 0.125)
    m = v.polys([poly]) > 0.5
    x, z = v.x + (np.arange(v.w) + 0.5) / v.s, v.z + (np.arange(v.h) + 0.5) / v.s
    x0, z0, x1, z1 = sheet
    m &= (z[:, None] > z0) & (z[:, None] < z1) & (x > x0) & (x < x1)
    off = ni.distance_transform_edt(np.pad(m, 1))[1:-1, 1:-1] / v.s
    if off.max() < 25:
        return None
    i, j = np.unravel_index(np.argmax(np.minimum(off, 70) - 0.05 * np.hypot(z[:, None] - (z0 + z1) / 2, x - (x0 + x1) / 2)), off.shape)
    return x[j], z[i]


def names(hole, osm, box, sheet=None):
    """`box`: what the wide picture shows; `sheet`: the near one."""
    x0, z0, x1, z1 = box
    inside = lambda p: x0 < p[0] < x1 and z0 < p[1] < z1
    out, seen = [], set()
    # What the hole is named for comes first, however small it is.
    own = f"{hole.get('place') or ''} {(hole.get('sight') or {}).get('name') or ''}"

    def put(k, t, rank, p=None, s=None):
        hot = ("geyser", "spring")
        rank = min(rank, 1) if t and k != "road" and t.removesuffix(" Geyser") in own else rank
        if t and (k, t) not in seen and not (k in hot and any((q, t) in seen for q in hot)) and (s is not None or inside(p)):
            seen.add((k, t))
            q = dict(k=k, t=t, r=rank)
            if s is not None:
                q["s"] = [[round(float(a), 1) for a in c] for c in s]
            else:
                q["p"] = [round(float(a), 1) for a in p[:2]]
            out.append(q)

    size = lambda poly: 0 if not poly else abs(np.dot(np.array(poly)[:, 0], np.roll(np.array(poly)[:, 1], 1)) - np.dot(np.array(poly)[:, 1], np.roll(np.array(poly)[:, 0], 1))) / 2
    famous = {g["name"].removesuffix(" Geyser") for g in hole.get("geysers") or []}
    for q in sorted(hole["springs"], key=lambda q: -size(q["poly"])):
        t = clean(q["name"])
        t = geyser(t) if q["kind"] == "geyser" else t
        if t:
            put("geyser" if q["kind"] == "geyser" else "spring", t, 1 if t.removesuffix(" Geyser") in famous or size(q["poly"]) > 900 else 2 if size(q["poly"]) > 60 and set(t.split()) & set(KIND_WORDS) else 4, q["at"])
    for g in hole.get("geysers") or []:
        if not any(g["name"].removesuffix(" Geyser") == n.removesuffix(" Geyser") for _, n in seen):
            put("geyser", g["name"], 2, g["at"])
    for f in hole.get("falls") or []:
        put("falls", f["name"], 0, np.add(f["top"][:2], f["bottom"][:2]) / 2)
    for q in sorted(hole["buildings"], key=lambda q: -size(q["poly"])):
        if "Dorm" not in (q["name"] or ""):  # where people sleep who work here
            put("building", clean(q["name"]), 3, np.mean(q["poly"], axis=0))
    for m in hole.get("landmarks") or []:
        if m["model"] == "viaduct":
            put("building", "Golden Gate Viaduct", 2, m["line"][len(m["line"]) // 2])
    for kind, group in (("river", hole["streams"]), ("road", osm)):
        best = {}
        for q in group:
            if kind == "road":
                t = q.get("tags") or {}
                name, kinds = clean(t.get("name")), t.get("highway")
                # A service road that carries only the name of the place it leads to is not lettered with it.
                if kinds in WAYS and name and not re.search(r"\b(Road|Street|Avenue|Drive|Lane|Row|Loop|Way|Highway)\b", name):
                    continue
                walk = kinds in ("path", "footway", "cycleway")
                # Footpaths often carry only the name of where they lead.
                if kinds not in WAYS and not (walk and name and any(w in name for w in ("Trail", "Loop", "Walk", "Path"))):
                    continue
            else:
                name, kinds = clean(q["name"]), q["kind"]
            pts = q.get("pts") or []
            if not name or len(pts) < 2:
                continue
            s = longest(np.asarray(pts, float), box)
            if s is None:
                continue
            n = np.hypot(*np.diff(s, axis=0).T).sum()
            if n > best.get(name, (0,))[0]:
                best[name] = (n, s, kinds)
        for name, (n, s, kinds) in best.items():
            if n < 40:
                continue
            k = ("river" if kinds == "river" else "creek") if kind == "river" else ("road" if kinds in WAYS else "trail")
            put(k, name, {"river": 1, "creek": 2, "road": 3, "trail": 4}[k], s=spine(s))
    for q in osm:
        t = q.get("tags") or {}
        if t.get("natural") == "water" and t.get("water") == "lake" and q.get("geom") == "area" and clean(t.get("name")):
            p = middle(q["pts"], sheet or box) or middle(q["pts"], box)
            if p:
                put("lake", clean(t["name"]), 1, p)
            continue
        k = "peak" if t.get("natural") == "peak" else "view" if t.get("tourism") == "viewpoint" else "falls" if t.get("waterway") == "waterfall" or t.get("natural") == "waterfall" else "spring" if t.get("natural") in ("spring", "hot_spring") else "geyser" if t.get("natural") == "geyser" else None
        if k and q.get("geom") == "point" and clean(t.get("name")):
            name = geyser(clean(t["name"])) if k == "geyser" else clean(t["name"])
            if k == "falls" and any(kk == "falls" for kk, _ in seen):
                continue
            if any(name.removesuffix(" Geyser") == n.removesuffix(" Geyser") for _, n in seen):
                continue
            put(k, name, 3 if k in ("peak", "falls") else 4, q["pts"][0])
            if k == "peak" and out and out[-1]["t"] == name and t.get("ele", "").replace(".", "").isdigit():
                out[-1]["y"] = round(float(t["ele"]))
    return sorted(out, key=lambda q: q["r"])


def longest(p, box):
    """Longest stretch of a line inside a box."""
    n = max(2, int(np.hypot(*np.diff(p, axis=0).T).sum() / 4))
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    t = np.linspace(0, d[-1], n)
    q = np.c_[np.interp(t, d, p[:, 0]), np.interp(t, d, p[:, 1])]
    ok = (q[:, 0] > box[0]) & (q[:, 0] < box[2]) & (q[:, 1] > box[1]) & (q[:, 1] < box[3])
    lab, k = ni.label(ok)
    if not k:
        return None
    j = 1 + int(np.argmax(ni.sum(ok, lab, range(1, k + 1))))
    q = q[lab == j]
    return q if len(q) > 3 else None


def spine(p):
    """Smooth a course for lettering: the words should bend with it, not shiver."""
    q = ni.gaussian_filter1d(p, 5, axis=0, mode="nearest")
    return q[np.linspace(0, len(q) - 1, min(len(q), 28)).astype(int)]


def hazards(hole, H):
    """What the ball must carry on the way from each tee: water, hot ground and sand on or beside the line."""
    half, ids = hole["size"] / 2, H["surface"]
    at = lambda a, p: a[int(np.clip(p[1] + half, 0, 2 * half - 1)), int(np.clip(p[0] + half, 0, 2 * half - 1))]
    lines = {k: np.array([t["at"], *route(hole, t)], float) for k, t in hole["tees"].items()}
    found = []
    kinds = [("water", lambda p: at(H["water"], p) > 0.5), ("hot", lambda p: at(ids, p) in (HOT, MAT) or (at(ids, p) == SINTER and at(H["masks"]["fairway"], p) < 128 and at(H["masks"]["green"], p) < 128))]
    for tee, line in lines.items():
        for kind, test in kinds:
            run, d0 = None, 0.0
            for a, b in zip(line, line[1:]):
                n = np.hypot(*(b - a))
                for t in np.arange(0, n, 1.0):
                    p = a + (b - a) * t / n
                    if test(p):
                        run = run or [d0 + t, p, d0 + t, p]
                        run[2:] = d0 + t, p
                    elif run and d0 + t - run[2] > 9:
                        found.append((kind, tee, *run))
                        run = None
                d0 += n
            if run:
                found.append((kind, tee, *run))
    out = []
    river = next((s["name"] for s in sorted(hole["streams"], key=lambda s: s["kind"] != "river") if s["name"]), None)
    for kind, tee, near, a, far, b in found:
        if far - near < 4:
            continue
        for o in out:
            if o["k"] == kind and np.hypot(*(np.add(o["near"], o["far"]) / 2 - (a + b) / 2)) < 45:
                o["carry"].setdefault(tee, [round(near, 1), round(far, 1)])
                break
        else:
            out.append(dict(k=kind, t=(river or "Water") if kind == "water" else "Hot ground", near=[round(float(v), 1) for v in a], far=[round(float(v), 1) for v in b], carry={tee: [round(near, 1), round(far, 1)]}))
    for i, ring in enumerate(hole["bunkers"]):
        r = np.asarray(ring, float)
        c = r.mean(0)
        o = dict(k="sand", t="Bunker", near=None, far=None, carry={})
        for tee, line in lines.items():
            d = np.hypot(*(r - line[0]).T)
            o["carry"][tee] = [round(float(d.min()), 1), round(float(d.max()), 1)]
            if o["near"] is None:
                o["near"], o["far"] = [round(float(v), 1) for v in r[d.argmin()]], [round(float(v), 1) for v in r[d.argmax()]]
        o["p"] = [round(float(v), 1) for v in c]
        out.append(o)
    return out


def route(hole, tee):
    """Way points still ahead of a tee: forward tees may already be past the first landing area."""
    path, u = hole["path"], (math.sin(math.radians(tee["yaw"])), -math.cos(math.radians(tee["yaw"])))
    ahead = [p for i, p in enumerate(path) if i == len(path) - 1 or (p[0] - tee["at"][0]) * u[0] + (p[1] - tee["at"][1]) * u[1] > 25]
    return ahead


def figures(hole, H):
    z = H["z"]
    half = hole["size"] / 2
    y = lambda p: float(z[int(round(np.clip(p[1] + half, 0, 2 * half))), int(round(np.clip(p[0] + half, 0, 2 * half)))])
    green = np.asarray(hole["green"], float)
    mid = green.mean(0)
    landings = []
    for i, p in enumerate(hole["path"][:-1]):
        rest = [p, *hole["path"][i + 1 :]]
        left = sum(math.dist(a, b) for a, b in zip(rest, rest[1:]))
        landings.append(dict(p=[round(v, 1) for v in p], y=round(y(p), 1), left=round(left, 1),
                             tee={k: round(sum(math.dist(a, b) for a, b in zip([t["at"], *hole["path"][: i + 1]], hole["path"][: i + 1])), 1) for k, t in hole["tees"].items()}))
    u = np.subtract(hole["path"][-1], hole["path"][-2] if len(hole["path"]) > 1 else next(iter(hole["tees"].values()))["at"])
    u = u / np.hypot(*u)
    a, b = (green - mid) @ u, (green - mid) @ (-u[1], u[0])
    inside = (H["masks"]["green"] >= 128)
    zz = z[:-1, :-1][inside]
    return dict(landings=landings, green=dict(p=[round(float(v), 1) for v in mid], y=round(y(mid), 1), depth=round(float(np.ptp(a)), 1), width=round(float(np.ptp(b)), 1), fall=round(float(np.ptp(zz)), 2) if zz.size else 0),
                tees={k: dict(rise=round(y(mid) - t["y"], 1)) for k, t in hole["tees"].items()})


def load(id_):
    d = HOLES / id_
    hole = json.loads((d / "hole.json").read_text())
    n = hole["size"]
    masks = dict(zip(("fairway", "green", "sand", "tee"), planes8(d / "masks.bin", n, 4)))
    trees = np.frombuffer(gzip.decompress((d / "trees.bin").read_bytes()), np.dtype([("x", "<i2"), ("z", "<i2"), ("h", "u1"), ("r", "u1"), ("k", "u1"), ("t", "u1")]))
    trees = np.c_[trees["x"] / 50, trees["z"] / 50, trees["h"] / 5, trees["r"] / 50, trees["k"], trees["t"]].astype("f4")
    # After the standing trees come trunks on the ground, and handfuls of trees that far_trees.npy has one by one.
    lie = trees[np.isin(trees[:, 4], FALLEN)]
    along = np.c_[np.cos(lie[:, 5] / 128 * np.pi), np.sin(lie[:, 5] / 128 * np.pi)] * lie[:, 2:3] / 2
    down = np.stack([lie[:, :2] - along, lie[:, :2] + along], 1)
    trees = trees[trees[:, 4] < min(FALLEN)]
    # The game leaves out trees far from play. On the map the wood would end there in a neat arc.
    far = CACHE / id_ / "far_trees.npy"
    if far.exists():
        trees = np.vstack([trees, np.load(far)])
    osm = CACHE / id_ / "osm.json"
    osm = json.loads(osm.read_text())["features"] if osm.exists() else []
    tees = hole["tees"]
    first = tees.get("blue") or tees.get("gold") or next(iter(tees.values()))
    line = [first["at"], *hole["path"]]
    end = np.subtract(line[-1], line[0])
    surface = planes8(d / "surface.bin", n, 1)[0].copy()
    water = planes8(d / "light.bin", n, 3)[2].astype("f4") / 255
    for a in (surface, water):  # the square ends dry in its last row, which would draw a shore across a lake
        a[-1], a[:, -1] = a[-2], a[:, -2]
    basin = smooth(0.30, 0.62, ni.gaussian_filter(np.isin(surface, (SINTER, MAT, HOT)).astype("f4"), 8))
    # A pond in a geyser basin is hot unless the river runs through it.
    lab, k = ni.label(water > 0.5)
    hot = (surface == HOT).astype("f4")
    cold = {int(lab[int(np.clip(q[1] + n / 2, 0, n - 1)), int(np.clip(q[0] + n / 2, 0, n - 1))]) for r in hole["streams"] if r["kind"] == "river" for q in r["pts"]}
    if k:
        # What lies along its shore decides, as the middle of a large one is far from any land.
        shore = np.where(ni.minimum_filter(water > 0.5, 3), 0, lab)
        land = ni.gaussian_filter((water <= 0.5).astype("f4"), 5)
        around = ni.gaussian_filter((np.isin(surface, (SINTER, MAT)) & (water <= 0.5)).astype("f4"), 5) / np.maximum(land, 1e-3)
        share = ni.mean(around, shore, range(1, k + 1))
        hot = np.maximum(hot, np.isin(lab, [i + 1 for i, q in enumerate(share) if q > 0.5 and i + 1 not in cold]).astype("f4"))
    H = dict(basin=basin, hot=hot, z=height(d / "height.bin", hole["height"]), masks=masks, surface=surface, water=water, trees=trees, down=down,
             photo=np.asarray(Image.open(d / "albedo.webp").convert("RGB"), "f4") / 255, line=line, bearing=round(math.degrees(math.atan2(end[0], -end[1])) % 360, 1))
    for r in hole["streams"]:
        if r["kind"] != "river" and len(r["pts"]) > 1:
            r["pts"] = bed(r["pts"], H["z"])
    return hole, H, osm


def window(hole, H):
    """Rectangle, north up, that holds the hole and its surroundings however the map is turned."""
    b = math.radians(H["bearing"])
    up, right = np.array([math.sin(b), -math.cos(b)]), np.array([math.cos(b), math.sin(b)])
    p = np.array([*(t["at"] for t in hole["tees"].values()), *hole["path"], *hole["green"], *[q for r in hole["bunkers"] for q in r]], float)
    a, c = p @ up, p @ right
    length = np.ptp(a)
    # Phones are tall: as much country beside the hole as a phone shows with the hole filling it.
    side = max(np.ptp(c) / 2 + 55, (length + 90) * 0.33)
    cc = (c.min() + c.max()) / 2
    corners = [up * u + right * w for u in (a.min() - 45, a.max() + 45) for w in (cc - side, cc + side)]
    # What people come to see belongs on the sheet when it stands near the hole: a fall, a geyser, a white cliff.
    lo, hi = p.min(0), p.max(0)
    for q in [*(f["top"] for f in hole.get("falls") or []), *([hole["sight"]["at"]] if hole.get("sight") else []), *(m["at"] for m in hole.get("landmarks") or [] if m["model"] == "viaduct")]:
        if np.hypot(*(np.clip(q[:2], lo, hi) - q[:2])) < 160:
            corners += [np.add(q[:2], 40), np.subtract(q[:2], 40)]
    half = hole["size"] / 2
    lo, hi = np.clip(np.min(corners, 0), -half, half), np.clip(np.max(corners, 0), -half, half)
    return *lo, *hi


def fingerprint(id_):
    """Changes whenever the hole is baked anew."""
    d = HOLES / id_
    return f"{zlib.crc32(b''.join((d / n).read_bytes() for n in ('hole.json', 'masks.bin', 'height.bin', 'trees.bin'))):08x}"


def current(id_):
    d = HOLES / id_
    return all((d / n).exists() for n in ("map.webp", "map-wide.webp", "map.json")) and json.loads((d / "map.json").read_text()).get("made") == fingerprint(id_)


def build(id_, preview=None):
    t0 = time.time()
    made = fingerprint(id_)
    hole, H, osm = load(id_)
    x0, z0, x1, z1 = window(hole, H)
    half = hole["size"] / 2
    s = float(np.clip(2048 / max(x1 - x0, z1 - z0), 2.0, 5.0))
    v = View(x0, z0, x1 - x0, z1 - z0, s)
    rgb = paint(hole, v, H)
    w = View(-half, -half, 2 * half, 2 * half, 1.0)
    wide = paint(hole, w, H)
    # The square runs out into the colour of the page.
    e = np.minimum(np.arange(w.h), np.arange(w.h)[::-1])
    out = smooth(0, 70, np.minimum.outer(e, e) + 9 * noise((w.h, w.w), 9, 5))[..., None]
    wide = wide * out + hex3(PAGE) * (1 - out)
    out = HOLES / id_
    info = dict(id=id_, made=made, bearing=H["bearing"], map=dict(x=round(float(x0), 3), z=round(float(z0), 3), w=round(v.w / s, 3), h=round(v.h / s, 3), px=[v.w, v.h]), wide=dict(x=-half, z=-half, w=2 * half, h=2 * half, px=[w.w, w.h]),
                labels=names(hole, osm, (-half + 12, -half + 12, half - 12, half - 12), (x0, z0, x1, z1)), hazards=hazards(hole, H), **figures(hole, H))
    if preview:
        for n, a in (("map", rgb), ("wide", wide)):
            Image.fromarray((a * 255).astype("u1")).save(f"{preview}/{id_}-{n}.png")
    a = save_webp(out / "map.webp", rgb, 80)
    b = save_webp(out / "map-wide.webp", wide, 62)
    (out / "map.json").write_text(json.dumps(info, ensure_ascii=False, separators=(",", ":")))
    print(f"{id_}: {v.w}x{v.h} at {s:.2f} px/m, bearing {H['bearing']}, {a // 1024} + {b // 1024} KB, {len(info['labels'])} names, {len(info['hazards'])} hazards, {time.time() - t0:.0f} s", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--id", nargs="*", default=[])
    ap.add_argument("--all", action="store_true", help="every hole whose plate is missing or older than the hole")
    ap.add_argument("--fresh", action="store_true", help="with --all: draw them all again")
    ap.add_argument("--preview")
    a = ap.parse_args()
    for i in a.id or [p.parent.name for p in sorted(HOLES.glob("*/hole.json"))] if (a.id or a.all) else []:
        if a.id or a.fresh or not current(i):
            build(i, a.preview)


if __name__ == "__main__":
    sys.exit(main())
