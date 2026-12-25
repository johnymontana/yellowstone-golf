#!/usr/bin/env python3
"""Textures for steam, geysers and falls → public/textures/fx-*.webp.

    python tools/textures/fx.py [steam] [spray] [jet] [fall]

fx-steam.webp  64^3 tileable volume as 8 x 8 slices of 64 px, twice: upper half billows, lower half wisps.
fx-spray.webp  4 x 2 atlas of thrown water, leading edge up: R = density, G and B = how much of the light from the
               left and from the right gets there. Top row: dense slugs. Bottom row: two torn bursts, two veils of drops.
fx-jet.webp    the same atlas for geysers, whose water flies in needles. Top row: gouts that run to a fine point and
               trail streaks. Bottom row: two sheets of many small gouts, two curtains of falling drops.
fx-fall.webp   tileable falling water, down is down: R = strands, G = clumps with a sharp front and a torn tail,
               B = lace of foam on a fast river (flow along the vertical).
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates

OUT = Path(__file__).resolve().parents[2] / "public/textures"


def spectrum(shape, slope, lo, hi, rng, stretch=None):
    """Periodic noise with a power-law spectrum between `lo` and `hi` cycles per tile."""
    k = np.stack(np.meshgrid(*[np.fft.fftfreq(n) * n for n in shape], indexing="ij"), -1)
    if stretch is not None:
        k = k * np.array(stretch)
    r = np.sqrt((k**2).sum(-1))
    a = np.where((r >= lo) & (r <= hi), np.maximum(r, 1e-9) ** -slope, 0)
    v = np.fft.ifftn(np.fft.fftn(rng.normal(size=shape)) * a).real
    return v / v.std()


def curl(n, slope, lo, hi, rng):
    """Divergence-free periodic velocity, unit RMS."""
    a = [spectrum((n,) * 3, slope, lo, hi, rng) for _ in range(3)]
    d = lambda f, ax: (np.roll(f, -1, ax) - np.roll(f, 1, ax)) / 2
    u = np.stack([d(a[2], 1) - d(a[1], 2), d(a[0], 2) - d(a[2], 0), d(a[1], 0) - d(a[0], 1)])
    return u / np.sqrt((u**2).sum(0).mean())


def advect(v, u, dt, steps):
    g = np.stack(np.meshgrid(*[np.arange(s) for s in v.shape], indexing="ij")).astype(float)
    for _ in range(steps):
        v = map_coordinates(v, g - u * dt, order=3, mode="grid-wrap")
    return v


def level(v, lo=0.5, hi=99.5):
    """Flatten the histogram part of the way, so thresholds in the shader behave evenly."""
    a, b = np.percentile(v, [lo, hi])
    v = np.clip((v - a) / (b - a), 0, 1)
    r = np.searchsorted(np.sort(v.ravel()), v) / v.size
    return 0.5 * v + 0.5 * r


def steam():
    """Smooth blobs stirred by turbulence: folds and torn threads instead of cauliflower."""
    n, m = 64, 128
    rng = np.random.default_rng(11)
    big = spectrum((m,) * 3, 1.9, 1, 14, rng)
    big = advect(big, curl(m, 2.4, 1, 10, rng), 1.6, 7)
    fine = spectrum((m,) * 3, 1.6, 2, 9, rng)
    fine = advect(fine, curl(m, 2.0, 2, 9, rng), 1.8, 10)
    # Ridges read as threads of vapour.
    fine = 1 - np.abs(fine) / 2.2 + 0.12 * fine
    vols = []
    for v in (big, fine):
        v = gaussian_filter(v, 0.8, mode="wrap")[::2, ::2, ::2]
        vols.append((level(v) * 255).round().astype("u1"))
    sheet = np.concatenate([np.concatenate([np.concatenate(list(v[r * 8 : r * 8 + 8]), 1) for r in range(8)], 0) for v in vols], 0)
    Image.fromarray(sheet, "L").convert("RGB").save(OUT / "fx-steam.webp", quality=88, method=6)
    return vols


def drops(n, rng, tips, fall=False):
    """Water shed behind moving tips. Each tip is (x, y, length, width, weight) in tile units, y up."""
    N = 256
    fine = np.zeros((N, N))
    mist = np.zeros((N, N))
    turb = [spectrum((N, N), 1.7, 2, 26, rng) for _ in range(2)]
    w = np.array([t[4] for t in tips])
    for (x, y, L, W, _), k in zip(tips, rng.multinomial(n, w / w.sum())):
        s = rng.beta(1.0, 2.2, k)
        side = rng.normal(size=k) * W * (0.12 + s**0.62)
        # Shed water lags behind and is stirred by the air it has set moving.
        px = x + side
        py = y - s * L - np.abs(side) * (0.9 if not fall else 0.4)
        i = np.clip(((1 - py) * N).astype(int), 0, N - 1)
        j = np.clip((px * N).astype(int), 0, N - 1)
        amp = 0.022 * s**0.5
        px += turb[0][i, j] * amp
        py += turb[1][i, j] * amp * 1.6
        big = rng.random(k) < 0.22
        for m, h in ((big, fine), (~big, mist)):
            q, _, _ = np.histogram2d((1 - py[m]) * N, px[m] * N, bins=N, range=((0, N), (0, N)))
            h += q
    return gaussian_filter(fine, 0.55) * 1.6 + gaussian_filter(mist, 1.7)


def spray():
    N = 256
    rng = np.random.default_rng(5)
    tiles = []
    for k in range(4):
        # A slug: one main tip, smaller ones riding beside and behind it.
        tips = [(0.5 + rng.normal() * 0.02, 0.95, 0.9, 0.105, 5)]
        for _ in range(16):
            y = rng.uniform(0.35, 0.92)
            spread = 0.05 + 0.13 * (1 - y)
            tips.append((0.5 + rng.normal() * spread, y, rng.uniform(0.18, 0.4), rng.uniform(0.02, 0.05), rng.uniform(0.3, 1)))
        tiles.append(drops(420000, rng, tips) * 0.030)
    for k in range(2):
        tips = []
        for _ in range(34):
            a = rng.normal() * 0.62
            r = rng.uniform(0.35, 0.92) * np.cos(a * 0.7)
            tips.append((0.5 + np.sin(a) * r * 0.5, 0.04 + r * np.cos(a * 0.8), rng.uniform(0.12, 0.35), rng.uniform(0.012, 0.045), rng.uniform(0.3, 1)))
        tiles.append(drops(240000, rng, tips) * 0.034)
    for k in range(2):
        # Strings of drops falling apart, thinning toward the outside.
        tips = []
        for _ in range(620):
            r, a = rng.uniform(0, 1) ** 0.7 * 0.44, rng.uniform(0, 2 * np.pi)
            tips.append((0.5 + r * np.cos(a), 0.52 + r * np.sin(a), rng.uniform(0.02, 0.13), rng.uniform(0.0012, 0.0055), rng.uniform(0.15, 1) * (1.1 - r * 2)))
        tiles.append(drops(110000, rng, tips, True) * 0.05)
    atlas(tiles, "fx-spray.webp")


def jet():
    """Water flung up at 30 m/s: no lobes, but bundles of needles, dense at the point and dissolving behind it."""
    N = 256
    rng = np.random.default_rng(21)
    y, x = 1 - (np.arange(N)[:, None] + 0.5) / N, (np.arange(N)[None] + 0.5) / N
    # Threads along the flight, long and thin, and the grain of single drops.
    threads = lambda: spectrum((N, N), 0.7, 5, 110, rng, (9.0, 1.0)) * 0.8 + spectrum((N, N), 0.4, 10, 120, rng, (3.0, 1.0)) * 0.5
    grain = lambda: spectrum((N, N), 0.1, 30, 128, rng, (1.6, 1.0))

    def needle(at, top, long, wide, blunt=0.62):
        """One gout: a point at (at, top), widening downward, its water left behind along the way."""
        s = np.clip((top - y) / long, 0, None)
        half = wide * (0.05 + s**blunt)
        across = np.exp(-(((x - at) / half) ** 2) * 1.4)
        return np.where(y < top, across * np.clip(s * 14, 0, 1) * np.exp(-1.5 * s) * np.clip((1.9 - s) * 1.5, 0, 1), 0)

    tiles = []
    for k in range(4):
        d = needle(0.5, 0.97, 0.6, 0.2) * 2.4
        for _ in range(26):
            top = rng.uniform(0.3, 0.93)
            at = 0.5 + rng.normal() * (0.04 + 0.26 * (0.97 - top))
            d += needle(at, top, rng.uniform(0.12, 0.3), rng.uniform(0.022, 0.056)) * rng.uniform(0.5, 1.5)
        loose = np.clip((0.97 - y) * 1.3, 0, 1)
        d *= np.exp(0.42 * threads()) * np.exp(loose * 0.5 * grain())
        tiles.append(d * 1.15 * np.clip(y / 0.4, 0, 1))
    for k in range(2):
        d = np.zeros((N, N))
        for _ in range(64):
            a = rng.normal() * 0.5
            r = rng.uniform(0.3, 0.92) * np.cos(a)
            d += needle(0.5 + np.sin(a) * r * 0.56, 0.04 + r, rng.uniform(0.14, 0.4), rng.uniform(0.014, 0.042)) * rng.uniform(0.2, 1)
        d *= np.exp(0.6 * threads()) * np.exp(0.6 * grain())
        tiles.append(d * np.clip(y / 0.3, 0, 1))
    for k in range(2):
        # A curtain: no outline of its own, only threads of drops that thin out toward its sides and its lower end.
        body = np.exp(-(((x - 0.5) / 0.2) ** 2) - (((y - 0.55) / 0.27) ** 2)) + 0.4 * np.exp(-(((x - 0.5) / 0.12) ** 2) - (((y - 0.35) / 0.22) ** 2))
        d = body * np.exp(0.95 * threads()) * np.exp(0.85 * grain()) * 0.62
        tiles.append(d)
    atlas(tiles, "fx-jet.webp")


def atlas(tiles, name):
    N = tiles[0].shape[0]
    g = (np.arange(N) + 0.5) / N * 2 - 1
    # Nothing may touch the border of a tile.
    edge = np.clip((1 - np.abs(g)) * 9, 0, 1)
    edge = edge[:, None] * edge[None]
    out = []
    for d in tiles:
        d = d * edge
        a = 1 - np.exp(-d)
        thick = gaussian_filter(d, (5, 1.5))
        lit = [np.exp(-(np.cumsum(t, 1) - t) * 0.017) for t in (thick, thick[:, ::-1])]
        out.append(np.stack([a, lit[0], lit[1][:, ::-1]], -1))
    sheet = np.concatenate([np.concatenate(out[:4], 1), np.concatenate(out[4:], 1)], 0)
    Image.fromarray((np.clip(sheet, 0, 1) * 255).round().astype("u1"), "RGB").save(OUT / name, quality=92, method=6)


def fall():
    N = 512
    rng = np.random.default_rng(8)
    g = np.stack(np.meshgrid(np.arange(N), np.arange(N), indexing="ij")).astype(float)
    warp = lambda v, a, slope, hi: map_coordinates(v, g + a * np.stack([spectrum((N, N), slope, 1, hi, rng) for _ in range(2)]), order=1, mode="grid-wrap")

    strands = spectrum((N, N), 1.0, 3, 170, rng, (7.0, 1.0)) + 0.5 * spectrum((N, N), 0.8, 6, 200, rng, (3.0, 1.0))
    strands = level(warp(strands, 3.0, 1.6, 24))

    clumps = np.zeros((N, N))
    for _ in range(420):
        w = rng.uniform(4, 20)
        L = w * rng.uniform(3, 7)
        h, half = int(L * 2.6), int(w * 3)
        s, x = np.mgrid[0:h, -half : half + 1].astype(float)
        wide = w * (0.35 + 0.65 * np.sqrt(s / L + 0.02))
        c = np.exp(-((x / wide) ** 2)) * np.exp(-s / L) * np.clip(s / (w * 0.3), 0, 1)
        i = (int(rng.integers(N)) - s.astype(int)) % N
        j = (int(rng.integers(N)) + x.astype(int)) % N
        np.add.at(clumps, (i, j), c * rng.uniform(0.3, 1))
    clumps = level(warp(clumps, 5.0, 1.7, 60) * (0.85 + 0.10 * spectrum((N, N), 1.0, 12, 120, rng, (2.0, 1.0))))

    # Foam: bright films between dark holes, stretched along the flow.
    pts = rng.random((700, 2)) * N
    d = np.full((2, N, N), 1e9)
    for a, b in ((a, b) for a in (-N, 0, N) for b in (-N, 0, N)):
        for p in pts + (a, b):
            if not (-60 < p[0] < N + 60 and -60 < p[1] < N + 60):
                continue
            i0, i1, j0, j1 = [int(np.clip(v, 0, N)) for v in (p[0] - 60, p[0] + 60, p[1] - 60, p[1] + 60)]
            q = np.hypot((g[0, i0:i1, j0:j1] - p[0]) * 0.55, g[1, i0:i1, j0:j1] - p[1])
            lo, hi = d[0, i0:i1, j0:j1], d[1, i0:i1, j0:j1]
            hi[:] = np.where(q < lo, lo, np.minimum(hi, q))
            lo[:] = np.minimum(lo, q)
    lace = np.exp(-np.maximum(d[1] - d[0], 0) / 3.2)
    lace = level(gaussian_filter(warp(lace, 7.0, 1.6, 40), 0.6, mode="wrap") * (0.7 + 0.3 * level(spectrum((N, N), 1.4, 2, 40, rng))))
    Image.fromarray((np.stack([strands, clumps, lace], -1) * 255).round().astype("u1"), "RGB").save(OUT / "fx-fall.webp", quality=84, method=6)


if __name__ == "__main__":
    for name in sys.argv[1:] or ["steam", "spray", "jet", "fall"]:
        globals()[name]()
        print(name, (OUT / f"fx-{name}.webp").stat().st_size)
