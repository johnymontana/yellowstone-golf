#!/usr/bin/env python3
"""Tileable 64^3 Perlin-Worley noise for the cloud ray marcher → public/textures/cloud64.bin (raw u8)."""
from pathlib import Path

import numpy as np

N = 64
rng = np.random.default_rng(4)
g = (np.arange(N) + 0.5) / N
P = np.stack(np.meshgrid(g, g, g, indexing="ij"), -1)


def perlin(f):
    a = rng.normal(size=(f, f, f, 3))
    a /= np.linalg.norm(a, axis=-1, keepdims=True)
    q = P * f
    i = np.floor(q).astype(int)
    t = q - i
    w = t**3 * (t * (t * 6 - 15) + 10)
    out = np.zeros((N, N, N))
    for c in np.ndindex(2, 2, 2):
        k = (i + c) % f
        d = (a[k[..., 0], k[..., 1], k[..., 2]] * (t - c)).sum(-1)
        out += d * np.prod(np.where(np.array(c) == 1, w, 1 - w), -1)
    return out


def worley(f):
    p = rng.random((f, f, f, 3))
    q = P * f
    i = np.floor(q).astype(int)
    best = np.full((N, N, N), 9.0)
    for c in np.ndindex(3, 3, 3):
        k = i + np.array(c) - 1
        d = k + p[tuple(np.moveaxis(k % f, -1, 0))] - q
        best = np.minimum(best, (d**2).sum(-1))
    return 1 - np.clip(np.sqrt(best), 0, 1)


base = sum(perlin(f) * w for f, w in ((4, 1), (8, 0.5), (16, 0.25)))
base = (base - base.min()) / np.ptp(base)
w = worley(4) * 0.625 + worley(8) * 0.25 + worley(16) * 0.125
v = np.clip((base - (w - 1)) / (1 - (w - 1)) , 0, 1)  # Perlin dilated by Worley (Schneider 2015)
v = (v - v.min()) / np.ptp(v)
out = Path(__file__).resolve().parents[2] / "public/textures/cloud64.bin"
out.write_bytes((v * 255).round().astype("u1").tobytes())
print(out, np.percentile(v, [5, 50, 95]).round(2))
