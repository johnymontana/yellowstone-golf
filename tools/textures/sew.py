"""Sew a tile that closes on itself from pieces of a picture: image quilting after Efros and Freeman, 2001."""
import numpy as np
from scipy.ndimage import gaussian_filter


def path(e):
    """The cheapest way from the top to the bottom of a field of errors: its column in every row."""
    d = e.copy()
    for i in range(1, len(d)):
        a = d[i - 1]
        d[i] += np.minimum(a, np.minimum(np.r_[np.inf, a[:-1]], np.r_[a[1:], np.inf]))
    at = np.empty(len(d), int)
    at[-1] = d[-1].argmin()
    for i in range(len(d) - 2, -1, -1):
        lo = max(at[i + 1] - 1, 0)
        at[i] = lo + d[i, lo : at[i + 1] + 2].argmin()
    return at


def sew(src, clean, n, piece, lap, rng, tries=400, mirror=True, weigh=None):
    """`src`: a picture of any number of channels; `clean`: where pieces may be cut from it. Returns `n` x `n`.
    `weigh`: how many channels, from the first on, decide which pieces fit."""
    k = int(np.ceil(n / (piece - lap)))
    at = np.round(np.arange(k) * n / k).astype(int)
    lap = int(piece - np.ceil(n / k))
    bad = np.cumsum(np.cumsum(np.pad((~clean).astype("i4"), ((1, 0), (1, 0))), 0), 1)
    ys, xs = np.nonzero(bad[piece:, piece:] - bad[:-piece, piece:] - bad[piece:, :-piece] + bad[:-piece, :-piece] == 0)
    if not len(ys):
        raise SystemExit("no clean piece of this size")
    out, have, used = np.zeros((n, n, src.shape[2]), "f4"), np.zeros((n, n), bool), []
    r, soft = np.arange(piece), lambda d: np.clip(d / 4 + 0.5, 0, 1)
    for y in at:
        for x in at:
            box = np.ix_((y + r) % n, (x + r) % n)
            old, there = out[box], have[box]
            best = (np.inf,)
            for i in rng.integers(len(ys), size=tries):
                for turned in (False, True) if mirror else (False,):
                    p = src[ys[i] : ys[i] + piece, xs[i] : xs[i] + piece]
                    p = p[:, ::-1] if turned else p
                    e = (((p - old)[::5, ::5, :weigh] ** 2).sum(-1) * there[::5, ::5]).sum() / max(there[::5, ::5].sum(), 1)
                    # Nobody should meet the same stone twice.
                    near = sum(np.exp(-((ys[i] - a) ** 2 + (xs[i] - b) ** 2) / (piece * 0.5) ** 2) for a, b in used)
                    e = e * (1 + 0.8 * near) + 0.02 * near
                    if e < best[0]:
                        best = (e, i, turned)
            _, i, turned = best
            used.append((ys[i], xs[i]))
            p = src[ys[i] : ys[i] + piece, xs[i] : xs[i] + piece]
            p = p[:, ::-1] if turned else p
            e = gaussian_filter(((p - old)[..., :weigh] ** 2).sum(-1), 1.2)
            m, half = np.ones((piece, piece), "f4"), piece // 2
            if there[half, 0]:
                m = np.minimum(m, soft(r[None] - path(e[:, :lap])[:, None]))
            if there[0, half]:
                m = np.minimum(m, soft(r[:, None] - path(e[:lap].T)[None]))
            if there[half, -1]:
                m = np.minimum(m, soft(path(e[:, -lap:])[:, None] + piece - lap - r[None]))
            if there[-1, half]:
                m = np.minimum(m, soft(path(e[-lap:].T)[None] + piece - lap - r[:, None]))
            m = np.where(there, m, 1.0)[..., None]
            out[box] = old * (1 - m) + p * m
            have[box] = True
    return out


def level(c, clean, wide, share):
    """Take `share` of the light, haze and colour out that change over more than `wide` pixels."""
    w = np.maximum(clean.astype("f4"), 1e-3)
    v = np.log(c + 0.01)
    broad = np.stack([gaussian_filter(v[..., k] * w, wide) for k in range(v.shape[2])], -1) / gaussian_filter(w, wide)[..., None]
    return np.exp(v - share * (broad - (v * w[..., None]).sum((0, 1)) / w.sum())) - 0.01


def relief(tone, metres, light, leak=0.45, broad=2.5):
    """Heights a photograph of a wall suggests: what faces the light is bright, what lies behind is dark. `light` points
    to it, right and up in the picture. Spread of one; the scale is the caller's."""
    n = len(tone)
    v = np.log(tone.mean(-1) + 0.03)
    v = v - gaussian_filter(v, broad * n / metres, mode="wrap")
    v = np.clip(v / v.std(), -2.5, 2.5)
    k = np.fft.fftfreq(n)
    ky, kx = np.meshgrid(-k, k, indexing="ij")
    a = np.hypot(*light)
    d = (kx * light[0] + ky * light[1]) / a
    s = np.fft.fft2(v) * (1j * d) / np.maximum(d**2 + leak * (kx**2 + ky**2), 1e-12)
    h = np.fft.ifft2(s).real
    h -= gaussian_filter(h, broad * n / metres, mode="wrap")
    h = h / h.std() - 0.9 * np.maximum(-v - 0.8, 0)
    return h / h.std()
