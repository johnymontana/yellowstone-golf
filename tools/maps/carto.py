"""Relief and colour in the manner of the National Park Service maps, shared by park.py and hole.py.

Method and measured constants: docs/research/patterson-cartography.md, sections 3 to 5. Arrays are north-up,
colours are sRGB-encoded 0..1: these blends are meant for encoded values, as in an image editor.
"""
from __future__ import annotations

import numpy as np
from scipy import fft as sf
from scipy import ndimage as ni

SHADOW, LIGHT = "#94b8db", "#fff6e2"


def hex3(h):
    return np.array([int(h[i : i + 2], 16) for i in (1, 3, 5)], "f4") / 255


def smooth(e0, e1, v):
    t = np.clip((v - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def hillshade(z, cell, az=315.0, alt=45.0, ve=1.0):
    p = ni.sobel(z, 1, mode="nearest") / (8 * cell) * ve
    q = -ni.sobel(z, 0, mode="nearest") / (8 * cell) * ve
    a, h = np.radians(az), np.radians(alt)
    return np.clip((-p * np.sin(a) * np.cos(h) - q * np.cos(a) * np.cos(h) + np.sin(h)) / np.sqrt(1 + p * p + q * q), 0, 1).astype("f4")


def soft_hillshade(z, cell, ve=1.0, az=315.0):
    """A key light and weak side lights: ridges that run along the key light keep some form."""
    return sum(k * hillshade(z, cell, az + a, 45.0, ve) for a, k in ((0, 0.52), (-30, 0.20), (30, 0.20), (60, 0.08)))


def texture_shade(z, cell, alpha=0.67, contrast=0.4):
    """Leland Brown's texture shading: (-Laplacian)^(alpha/2) by cosine transform, squeezed to -1..1.
    One pass per map: the operator is global, tiles would show their seams."""
    h, w = z.shape
    f = sf.dctn(z.astype("f4"), type=2, norm="ortho", workers=2)
    ky, kx = np.pi * np.arange(h, dtype="f4") / (h * cell), np.pi * np.arange(w, dtype="f4") / (w * cell)
    f *= (ky[:, None] ** 2 + kx[None, :] ** 2) ** (alpha / 2)
    t = sf.idctn(f, type=2, norm="ortho", workers=2)
    s = 1.4826 * np.median(np.abs(t - np.median(t)))
    return np.tanh(contrast * t / (2 * s)).astype("f4")


def aerial(v, zrel, flat, k=1.375, d=0.95):
    """Contrast that rises with height. After B. Jenny and T. Patterson, 2020 (doi:10.5281/zenodo.3947033).

    MIT License, Copyright (c) 2020 Bernhard Jenny, Monash University, Melbourne, Australia. The text of the licence
    is in docs/assets.md.
    """
    delta = d * flat
    w = 1 - np.clip(zrel, 0, 1) ** k
    return w * (delta + (flat - delta) / flat * v) + (1 - w) * v


def relief(z, cell, ve, az=315.0, alpha=0.67, contrast=0.4, w_tex=0.4, aer=0.35, eps=0.04):
    """Signed relief: -1 deepest shadow, 0 flat ground, +1 full sun. Flat ground gets no tone at all."""
    hs = soft_hillshade(z, cell, ve, az)
    flat = np.float32(np.sin(np.radians(45.0)))
    if aer:
        lo, hi = np.percentile(z[::4, ::4], [1, 99])
        hs = (1 - aer) * hs + aer * aerial(hs, (z - lo) / max(hi - lo, 1e-6), flat)
    s = np.where(hs < flat, (hs - flat) / flat, (hs - flat) / (1 - flat))
    s = (1 - w_tex) * s + w_tex * texture_shade(z, cell, alpha, contrast)
    return (np.sign(s) * np.clip(np.abs(s) - eps, 0, None) / (1 - eps)).clip(-1, 1).astype("f4")


def shade(rgb, s, ks=0.85, kl=1.0, shadow=SHADOW, light=LIGHT):
    """Cool multiply on the shadow side, warm screen on the sunlit side."""
    sh, li = (np.clip(-s, 0, 1) * ks)[..., None], (np.clip(s, 0, 1) * kl)[..., None]
    out = rgb * (1 - sh * (1 - (hex3(shadow) if isinstance(shadow, str) else shadow)))
    return 1 - (1 - out) * (1 - li * hex3(light) * np.sqrt(rgb.mean(-1, keepdims=True)))


def noise(shape, sigma, seed):
    n = ni.gaussian_filter(np.random.default_rng(seed).standard_normal(shape, dtype="f4"), sigma)
    return n / n.std()


def lay(rgb, mask, colour):
    """Lay a flat colour through a 0..1 mask."""
    m = mask[..., None] if mask.ndim == 2 else mask
    return rgb * (1 - m) + (hex3(colour) if isinstance(colour, str) else colour) * m


def multiply(rgb, mask, colour):
    return rgb * (1 - mask[..., None] * (1 - hex3(colour)))


def rings(shape, polys, ss=4):
    """Coverage 0..1 of polygons (each a list of rings, even-odd), anti-aliased by supersampling."""
    from PIL import Image, ImageChops, ImageDraw

    h, w = shape
    out = np.zeros(shape, "f4")
    for rr in filter(None, polys):
        p = np.vstack([np.asarray(r, float) for r in rr])
        x0, y0 = np.maximum(np.floor(p.min(0)).astype(int) - 1, 0)
        x1, y1 = np.minimum(np.ceil(p.max(0)).astype(int) + 1, (w, h))
        if x1 <= x0 or y1 <= y0:
            continue
        k = ss if (x1 - x0) * (y1 - y0) < 6e6 else 2
        acc = Image.new("1", ((x1 - x0) * k, (y1 - y0) * k))
        for r in rr:
            one = Image.new("1", acc.size)
            ImageDraw.Draw(one).polygon([((x - x0) * k, (y - y0) * k) for x, y in r], fill=1)
            acc = ImageChops.logical_xor(acc, one)
        a = np.asarray(acc, "f4").reshape(y1 - y0, k, x1 - x0, k).mean((1, 3))
        np.maximum(out[y0:y1, x0:x1], a, out=out[y0:y1, x0:x1])
    return out


def inner_ramp(cover, width):
    """1 at the edge of a shape, falling to 0 `width` pixels inside it."""
    return np.clip(1 - ni.distance_transform_edt(cover > 0.5).astype("f4") / width, 0, 1) * (cover > 0)


def save_webp(path, rgb, quality=86):
    from PIL import Image

    path.parent.mkdir(parents=True, exist_ok=True)
    # Half a step of noise before rounding: pale gradients would show bands without it.
    d = np.random.default_rng(1).random(rgb.shape[:2], dtype="f4")[..., None] - 0.5
    Image.fromarray(np.clip(rgb * 255 + 0.5 + d * 0.8, 0, 255).astype("u1")).save(path, quality=quality, method=6)
    return path.stat().st_size
