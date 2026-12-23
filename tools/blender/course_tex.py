"""Texture sheets for everything built on the course: python course_tex.py <work-dir>

Downloads six CC0 photo textures from Poly Haven into <work-dir>/src and cuts them into the
sheets that course_kit.py puts into the GLBs:

  wood     1024 x 1024  eight strips of 128 px, 2 m long: 0-5 weathered deck planks, 6 peeled pine log,
                        7 small patches: two log ends, dark steel, white paint
  logs     1024 x 1024  eight courses of round logs, tile = 4.4 m long, 2.2 m high
  shingle  1024 x 1024  sixteen courses of cedar shingles, tile = 2.24 m
  stone     512 x  512  rhyolite masonry, tile = 1.9 m
  window    512 x  512  2 x 2: diamond-pane casement, six-over-six sash, plank door, gable vent
"""
from __future__ import annotations

import sys
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

WORK = Path(sys.argv[1])
SRC = WORK / "src"
IDS = ["wood_planks_grey", "wood_plank_wall", "wood_trunk_wall", "rough_wood", "rustic_stone_wall", "old_planks_02"]
rng = np.random.default_rng(7)


def fetch():
    SRC.mkdir(parents=True, exist_ok=True)
    for i in IDS:
        for m in ("diff", "nor_gl"):
            f = SRC / f"{i}_{m}.jpg"
            if not f.exists():
                url = f"https://dl.polyhaven.org/file/ph-assets/Textures/jpg/2k/{i}/{i}_{m}_2k.jpg"
                req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
                f.write_bytes(urllib.request.urlopen(req, timeout=60).read())


lin = lambda c: np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
srgb = lambda c: np.where(c <= 0.0031308, c * 12.92, 1.055 * np.maximum(c, 1e-9) ** (1 / 2.4) - 0.055)


def color(i):
    return lin(np.asarray(Image.open(SRC / f"{i}_diff.jpg").convert("RGB"), "f4") / 255)


def normal(i):
    n = np.asarray(Image.open(SRC / f"{i}_nor_gl.jpg").convert("RGB"), "f4") / 127.5 - 1
    return n[..., :2]


def turn(c, n):
    """Quarter turn counter-clockwise, vectors included."""
    n = np.rot90(n)
    return np.rot90(c), np.stack([-n[..., 1], n[..., 0]], -1)


def fit(a, h, w):
    out = [np.asarray(Image.fromarray(a[..., k].astype("f4")).resize((w, h), Image.LANCZOS)) for k in range(a.shape[-1])]
    return np.stack(out, -1)


def level(c, target, keep=0.75, chroma=0.5):
    """Bring a crop to a mean colour, flatten large blotches, calm its hue."""
    big = nd.gaussian_filter(c, (c.shape[0] / 3, c.shape[1] / 5, 0), mode="nearest")
    c = c / np.maximum(big, 1e-4) * (big ** (1 - keep) * np.maximum(c.mean((0, 1)), 1e-4) ** keep)
    l = c.mean(-1, keepdims=True)
    c = l + (c - l) * chroma
    c = c / np.maximum(c.mean((0, 1)), 1e-4)
    return np.clip(c, 0, 3.2) * np.asarray(target)


def loop_x(a, w):
    """Make the first and last w columns meet."""
    t = np.linspace(0, 1, w)[None, :, None]
    b = a[:, w:].copy()
    b[:, -w:] = a[:, -w:] * (1 - t) + a[:, :w] * t
    return b


def rings(size, c, seed):
    r = np.random.default_rng(seed)
    y, x = np.mgrid[0:size, 0:size] / (size / 2) - 1
    a = np.arctan2(y, x)
    d = np.hypot(x + 0.06, y - 0.04) * (1 + 0.05 * np.sin(a * 2 + 1) + 0.03 * np.sin(a * 5))
    ring = 0.5 + 0.5 * np.sin(d * 58 + 2.5 * np.sin(d * 7))
    v = 0.80 + 0.26 * ring - 0.16 * d
    for k in range(5):  # drying checks run from the pith outward
        t = r.uniform(-np.pi, np.pi)
        off = np.abs((a - t + np.pi) % (2 * np.pi) - np.pi) * d
        v *= 1 - 0.7 * np.exp(-((off / 0.022) ** 2)) * (d > r.uniform(0.05, 0.35))
    v *= 1 + 0.06 * nd.gaussian_filter(r.normal(size=(size, size)), 0.7) * 2
    v = np.where(d > 0.93, v * 0.55, v)
    return np.clip(v, 0.05, 1.4)[..., None] * np.asarray(c)


def to_normal(h, k):
    gx = np.gradient(h, axis=1) * k
    gy = -np.gradient(h, axis=0) * k
    s = 1 / np.sqrt(1 + gx * gx + gy * gy)
    return np.stack([-gx * s, -gy * s], -1)


def add(n, m):
    """Partial-derivative blend of two normal fields."""
    zn = np.sqrt(np.maximum(1 - (n**2).sum(-1, keepdims=True), 0.05))
    zm = np.sqrt(np.maximum(1 - (m**2).sum(-1, keepdims=True), 0.05))
    d = n / zn + m / zm
    return d / np.sqrt(1 + (d**2).sum(-1, keepdims=True))


def save(name, c, n):
    Image.fromarray((np.clip(srgb(c), 0, 1) * 255 + 0.5).astype("u1")).save(WORK / f"{name}_color.png")
    if n is not None:
        z = np.sqrt(np.maximum(1 - (n**2).sum(-1), 0.0))
        v = np.dstack([n, z]) * 0.5 + 0.5
        Image.fromarray((np.clip(v, 0, 1) * 255 + 0.5).astype("u1")).save(WORK / f"{name}_normal.png")


def wood():
    C = np.zeros((1024, 1024, 3))
    N = np.zeros((1024, 1024, 2))
    gc, gn = turn(color("wood_planks_grey"), normal("wood_planks_grey"))
    oc, on = turn(color("old_planks_02"), normal("old_planks_02"))
    # Centres of single boards in the turned photos, as fractions of the height.
    g_rows, o_rows = [0.10, 0.30, 0.50, 0.70, 0.90], [0.764, 0.332]
    crops = [(gc, gn, g_rows[k], 0.075) for k in (0, 1, 3, 4)] + [(oc, on, o_rows[k], 0.050) for k in (0, 1)]
    tones = [(0.330, 0.312, 0.285), (0.268, 0.255, 0.236), (0.305, 0.283, 0.250), (0.350, 0.335, 0.312), (0.292, 0.262, 0.222), (0.248, 0.228, 0.202)]
    for k, (c, n, at, half) in enumerate(crops):
        s = slice(int((at - half) * 2048), int((at + half) * 2048))
        a = level(fit(c[s], 128, 1024 + 96), tones[k], 0.6, 0.45)
        b = fit(n[s], 128, 1024 + 96) * 1.25
        C[k * 128 : (k + 1) * 128] = loop_x(a, 96)
        N[k * 128 : (k + 1) * 128] = loop_x(b, 96)
    tc, tn = turn(color("rough_wood"), normal("rough_wood"))
    s = slice(int(0.55 * 2048), int(0.98 * 2048))
    C[768:896] = loop_x(level(fit(tc[s], 128, 1120), (0.300, 0.205, 0.120), 0.8, 0.5), 96)
    N[768:896] = loop_x(fit(tn[s], 128, 1120) * 0.8, 96)
    C[896:1024, 0:128] = rings(128, (0.52, 0.37, 0.215), 3)
    C[896:1024, 128:256] = rings(128, (0.36, 0.305, 0.24), 9)
    C[896:1024, 256:512] = np.asarray((0.045, 0.046, 0.048)) * (1 + 0.25 * nd.gaussian_filter(rng.normal(size=(128, 256)), 1.2)[..., None])
    C[896:1024, 512:768] = np.asarray((0.74, 0.735, 0.71)) * (1 + 0.05 * nd.gaussian_filter(rng.normal(size=(128, 256)), 1.5)[..., None])
    C[896:1024, 768:] = np.asarray((0.42, 0.40, 0.36)) * (1 + 0.3 * nd.gaussian_filter(rng.normal(size=(128, 256)), 1.0)[..., None])
    save("wood", np.clip(C, 0, 1), N)


def logs():
    H, W, R = 1024, 1024, 8
    C = np.zeros((H, W, 3))
    N = np.zeros((H, W, 2))
    pc, pn = color("wood_plank_wall"), normal("wood_plank_wall")
    tc, tn = turn(color("wood_trunk_wall"), normal("wood_trunk_wall"))
    h = H // R
    for k in range(R):
        # Trunks in the turned photo are about 0.14 of its height; take the flat middle of one.
        if k % 2:
            y = int(((0.795, 0.647, 0.51, 0.37)[k // 2] - 0.045) * 2048)
            c, n = tc[y : y + 184], tn[y : y + 184]
        else:
            y = int((3 + k) * 2048 / 11 + 30)
            c, n = pc[y : y + 126], pn[y : y + 126]
            n = np.stack([n[..., 0], n[..., 1] * 0.0], -1)
        tone = np.asarray((0.150, 0.092, 0.056)) * rng.uniform(0.78, 1.25) * np.asarray((1, rng.uniform(0.95, 1.06), rng.uniform(0.9, 1.1)))
        c = np.roll(loop_x(level(fit(c, h, W + 128), tone, 0.85, 0.6), 128), int(rng.integers(W)), 1)
        n = np.roll(loop_x(fit(n, h, W + 128), 128), 0, 1) * 0.7
        v = (np.arange(h) + 0.5) / h * 2 - 1  # -1 top edge, 1 bottom edge
        wob = 0.03 * np.sin(np.arange(W) / W * 2 * np.pi * rng.integers(1, 4) + rng.uniform(0, 6))[None]
        p = v[:, None] + wob
        gap = np.clip((np.abs(p) - 0.90) / 0.10, 0, 1)
        slope = np.clip(p * 0.94, -0.94, 0.94)  # cylinder: normal tilts up above, down below
        prof = np.stack([np.zeros((h, W)), -slope * 0.92], -1)
        ao = 1 - 0.72 * np.clip((np.abs(p) - 0.62) / 0.38, 0, 1) ** 1.6
        C[k * h : (k + 1) * h] = c * ao[..., None] * (1 - gap[..., None]) + np.asarray((0.020, 0.015, 0.011)) * gap[..., None]
        N[k * h : (k + 1) * h] = add(prof * (1 - gap[..., None]), n)
    save("logs", np.clip(C, 0, 1), N)


def shingle():
    S, R = 1024, 16
    C = np.zeros((S, S, 3))
    Hgt = np.zeros((S, S))
    gc, _ = color("wood_planks_grey"), None
    oc = color("old_planks_02")
    h = S // R
    for k in range(R):
        y0 = k * h
        x = int(rng.integers(0, 40))
        start = x
        while x < start + S:
            w = int(rng.integers(38, 104))
            if start + S - x - w < 34:
                w = start + S - x
            src = oc if rng.random() < 0.65 else gc
            i, j = int(rng.integers(0, 2048 - h * 2)), int(rng.integers(0, 2048 - w * 2))
            c = src[i : i + h * 2 : 2, j : j + w * 2 : 2]
            tone = np.asarray((0.305, 0.262, 0.212)) * rng.uniform(0.62, 1.32) * np.asarray((1, rng.uniform(0.96, 1.03), rng.uniform(0.9, 1.1)))
            c = level(c, tone, 0.9, 0.35)
            t = (np.arange(h) + 0.5)[:, None] / h  # 0 under the course above, 1 at the butt
            butt = h - int(rng.integers(0, 5))
            lift = rng.uniform(0.8, 1.25)
            u = (np.arange(w) + 0.5)[None] / w
            edge = np.clip(np.minimum(u, 1 - u) * w / 2.0, 0, 1)
            shade = (0.42 + 0.58 * np.clip(t / 0.22, 0, 1) ** 0.7) * (0.35 + 0.65 * edge) * (1 - 0.16 * t)
            body = c * shade[..., None]
            hh = np.broadcast_to(t * lift * 5.0, (h, w)) * (0.6 + 0.4 * edge) + (1 - (2 * u - 1) ** 2) * rng.uniform(-0.6, 0.9)
            for r in range(h):
                xs = np.arange(x, x + w) % S
                if r < butt:
                    C[y0 + r, xs] = body[r]
                    Hgt[y0 + r, xs] = hh[r]
                else:
                    C[y0 + r, xs] = body[-1] * 0.16
                    Hgt[y0 + r, xs] = 0
            x += w
    moss = nd.gaussian_filter(rng.normal(size=(S, S)), 60, mode="wrap")
    moss = (moss / moss.std())[..., None]
    C = C * (1 + 0.09 * moss)
    n = to_normal(np.pad(nd.gaussian_filter(Hgt, 0.7, mode="wrap"), 1, mode="wrap"), 0.55)[1:-1, 1:-1]
    save("shingle", np.clip(C, 0, 1), n)


def stone():
    c, n = color("rustic_stone_wall"), normal("rustic_stone_wall")
    l = c.mean(-1, keepdims=True)
    c = (l + (c - l) * 0.42) * np.asarray((1.02, 0.97, 0.93))
    c = c / c.mean() * 0.185
    save("stone", np.clip(fit(c, 512, 512), 0, 1), fit(n, 512, 512) * 1.2)


def window():
    S = 256
    big = 4
    C = np.zeros((S * 2, S * 2, 3))
    H = np.zeros((S * 2, S * 2))
    G = np.zeros((S * 2, S * 2))  # 1 = glass
    oc, _ = color("old_planks_02"), None
    glass = np.asarray((0.020, 0.023, 0.026))
    white = np.asarray((0.60, 0.585, 0.54))

    def draw(fn):
        im = Image.new("L", (S * big, S * big), 0)
        fn(ImageDraw.Draw(im), S * big)
        return np.asarray(im.resize((S, S), Image.LANCZOS), "f4") / 255

    def frame(d, s, w=0.075):
        d.rectangle([0, 0, s, s], fill=255)
        d.rectangle([w * s, w * s, s * (1 - w), s * (1 - w)], fill=0)

    def diamond(d, s):
        frame(d, s)
        for k in range(-8, 16):
            x = k * s / 6
            d.line([x, 0, x + s, s * 1.45], fill=255, width=int(s * 0.016))
            d.line([x, 0, x - s, s * 1.45], fill=255, width=int(s * 0.016))
        d.line([s / 2, 0, s / 2, s], fill=255, width=int(s * 0.055))

    def sash(d, s):
        frame(d, s, 0.085)
        d.line([0, s / 2, s, s / 2], fill=255, width=int(s * 0.055))
        for k in (1, 2):
            d.line([s * (0.085 + 0.277 * k), 0, s * (0.085 + 0.277 * k), s], fill=255, width=int(s * 0.024))
        for k in (0.29, 0.71):
            d.line([0, s * k, s, s * k], fill=255, width=int(s * 0.024))

    for (r, q), fn in (((0, 0), diamond), ((0, 1), sash)):
        m = draw(fn)
        a = slice(r * S, r * S + S), slice(q * S, q * S + S)
        y, x = np.mgrid[0:S, 0:S] / S
        # A curtain or a dark room behind the glass, so panes are not one flat black.
        cur = np.clip((np.abs(x - 0.5) - 0.24) / 0.05, 0, 1) * (0.7 + 0.3 * np.sin(x * 160)) * 0.10
        g = glass + cur[..., None] * np.asarray((1.0, 0.9, 0.72)) + 0.02 * (1 - y)[..., None]
        C[a] = g * (1 - m[..., None]) + white * m[..., None]
        C[a] *= 1 - 0.55 * np.clip(nd.gaussian_filter(m, 3) - m, 0, 1)[..., None]
        H[a] = m * 3
        G[a] = 1 - m
    # door: vertical boards with iron straps; vent: horizontal louvres
    d = level(oc[200:712, 100:612][::2, ::2], (0.135, 0.070, 0.040), 0.9, 0.5)
    boards = 1 - 0.75 * (np.abs(((np.arange(S) / S * 6) % 1) - 0.5) > 0.47)
    d = d * boards[None, :, None]
    for y in (0.18, 0.5, 0.82):
        d[int(S * y) - 5 : int(S * y) + 5, 12:-40] = (0.03, 0.03, 0.032)
    d[:8] = d[:, :8] = d[:, -8:] = np.asarray((0.10, 0.058, 0.034))
    C[S:, :S] = d
    H[S:, :S] = boards[None] * 2
    v = np.arange(S) / S * 9 % 1
    C[S:, S:] = (np.asarray((0.16, 0.10, 0.062)) * (0.15 + 0.85 * v)[:, None])[:, None] * np.ones((1, S, 1))
    H[S:, S:] = (v * 4)[:, None]
    save("window", np.clip(C, 0, 1), to_normal(nd.gaussian_filter(H, 0.8), 0.5))
    rough = np.where(G > 0.5, 0.07, 0.72)
    orm = np.dstack([np.ones_like(rough), rough, np.zeros_like(rough)])
    Image.fromarray((orm * 255).astype("u1")).save(WORK / "window_orm.png")


fetch()
for f in (wood, logs, shingle, stone, window):
    f()
    print(f.__name__, "done")
