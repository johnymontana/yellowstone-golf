"""Smooth noise in space, for the skins of stone."""
import numpy as np


def noise3(p, seed):
    """Gradient noise in [-1, 1], vectorised."""
    rng = np.random.default_rng(seed)
    perm = np.concatenate([rng.permutation(256)] * 3)
    g = rng.normal(size=(256, 3))
    g /= np.linalg.norm(g, axis=1)[:, None]
    i = np.floor(p).astype(int)
    f = p - i
    i &= 255
    s = f * f * f * (f * (f * 6 - 15) + 10)
    out = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                h = perm[perm[perm[i[..., 0] + dx] + i[..., 1] + dy] + i[..., 2] + dz]
                w = np.where(dx, s[..., 0], 1 - s[..., 0]) * np.where(dy, s[..., 1], 1 - s[..., 1]) * np.where(dz, s[..., 2], 1 - s[..., 2])
                out = out + w * (g[h] * (f - np.array([dx, dy, dz]))).sum(-1)
    return out * 1.6


def fbm(p, seed, octaves=4):
    return sum(noise3(p * 2**k, seed + k) / 2**k for k in range(octaves)) / 1.8
