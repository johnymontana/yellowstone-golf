"""
Branch atlas of the trees: whole branches put together from photographed twigs, seen from above, plus bark strips.
Called by flora.py. Everything here is numpy; Blender is not needed.

Layout of the 2048 px atlas (CELLS, in pixels from the top left):
  two bark strips over the full height (they repeat along v), then 4 columns x 3 rows of branches.
Colour is sRGB with alpha. The second map holds the branch-plane normal in RG and openness (1 = outermost) in B.
"""
import numpy as np
from PIL import Image
from scipy import ndimage as nd

SIZE = 2048
SS = 2  # supersampling while painting
PX = 490  # atlas pixels per metre of branch
BARK = {"pine": (0, 256), "snag": (256, 512)}  # x range; 20 px of each side is wrap padding
PAD = 20
CELLS = {}
for _i, _k in enumerate(["pineA", "pineB", "pineC", "pineTip"]):
    CELLS[_k] = (512 + 384 * _i, 0, 384, 832)
for _i, _k in enumerate(["firA", "firB", "firC", "firTip"]):
    CELLS[_k] = (512 + 384 * _i, 832, 384, 768)
for _i, _k in enumerate(["deadA", "deadB", "pineD", "firD"]):
    CELLS[_k] = (512 + 384 * _i, 1600, 384, 448)

lin = lambda s: np.where(s <= 0.04045, s / 12.92, ((s + 0.055) / 1.055) ** 2.4)
srgb = lambda v: np.where(v <= 0.0031308, v * 12.92, 1.055 * np.clip(v, 1e-9, None) ** (1 / 2.4) - 0.055)


def load(p, mode="RGB"):
    return np.asarray(Image.open(p).convert(mode)).astype("f4") / 255


class Sprite:
    """A photographed twig: linear colour, alpha and normal, with the pixel where its stem starts and where it ends."""

    def __init__(self, diff, alpha, nor, box, root, tip):
        x0, y0, x1, y1 = box
        self.rgb = diff[y0:y1, x0:x1]
        self.a = alpha[y0:y1, x0:x1]
        # Neighbouring parts of the source atlas reach into the box: keep only the piece the stem belongs to.
        parts, _ = nd.label(self.a > 0.25)
        near = parts[max(root[1] - y0 - 12, 0) : root[1] - y0 + 12, max(root[0] - x0 - 12, 0) : root[0] - x0 + 12]
        self.a = self.a * nd.binary_dilation(parts == np.bincount(near[near > 0]).argmax(), iterations=2)
        n = nor[y0:y1, x0:x1] * 2 - 1
        self.n = np.stack([n[..., 0], -n[..., 1]], -1)  # to image axes: x right, y down
        self.root = np.array(root, "f4") - (x0, y0)
        self.tip = np.array(tip, "f4") - (x0, y0)


def grade(srgb_, mean, alpha):
    """Pull a photo's greens to the reflectance of the real needles (linear), keeping most of its variation."""
    c = lin(srgb_)
    l = c @ np.array([0.2126, 0.7152, 0.0722], "f4")
    needle = (alpha > 0.5) & (srgb_[..., 1] > srgb_[..., 0] * 1.02) & (l > 0.01)
    m = np.array(mean, "f4")
    k = (m @ np.array([0.2126, 0.7152, 0.0722])) / l[needle].mean()
    flat = l[..., None] * k * m / (m @ np.array([0.2126, 0.7152, 0.0722]))
    tone = c * m / c[needle].mean(0)
    return np.where((srgb_[..., 1] > srgb_[..., 0] * 0.96)[..., None], flat * 0.45 + tone * 0.55, c * 0.8).astype("f4")


def sprites(pine_dir, fir_dir):
    p, f = f"{pine_dir}/pine_sapling_medium_twig", f"{fir_dir}/fir_sapling_medium_twigs"
    pd, pa, pn = load(p + "_diff_1k.png"), load(p + "_alpha_1k.png", "L"), load(p + "_nor_gl_1k.png")
    fd, fa, fn = load(f + "_diff_1k.png"), load(f + "_alpha_1k.png", "L"), load(f + "_nor_gl_1k.png")
    # Lodgepole needles are a yellower, duller green than the source pine, and few are dead.
    orange = np.clip((pd[..., 0] - pd[..., 1]) * 6, 0, 1)[..., None]
    l = pd.mean(-1, keepdims=True)
    pd = pd * (1 - orange * 0.75) + np.concatenate([l * 0.98, l * 1.12, l * 0.62], -1) * orange * 0.75
    pd, fd = grade(pd, (0.060, 0.079, 0.033), pa), grade(fd, (0.041, 0.066, 0.036), fa)
    P = [
        Sprite(pd, pa, pn, (36, 34, 232, 460), (137, 440), (138, 70)),
        Sprite(pd, pa, pn, (664, 340, 970, 536), (690, 476), (950, 390)),
    ]
    F = [
        Sprite(fd, fa, fn, (186, 38, 446, 326), (312, 314), (296, 56)),
        Sprite(fd, fa, fn, (662, 34, 966, 384), (827, 374), (850, 46)),
        Sprite(fd, fa, fn, (308, 404, 668, 802), (496, 786), (516, 416)),
        Sprite(fd, fa, fn, (640, 458, 980, 856), (808, 844), (868, 470)),
        Sprite(fd, fa, fn, (548, 94, 610, 240), (577, 232), (584, 106)),
    ]
    return P, F


class Canvas:
    """Paints branches from bottom to top; each layer dims what lies beneath it."""

    def __init__(self, cell):
        _, _, w, h = CELLS[cell]
        self.w, self.h = w * SS, h * SS
        self.k = PX * SS
        self.rgb = np.zeros((self.h, self.w, 3), "f4")  # premultiplied
        self.a = np.zeros((self.h, self.w), "f4")
        self.n = np.zeros((self.h, self.w, 2), "f4")
        self.open = np.zeros((self.h, self.w), "f4")

    def px(self, p):
        """Branch metres (x across, y from the trunk outward) to canvas pixels; the root sits at the bottom centre."""
        return np.array([self.w / 2 + p[0] * self.k, self.h - 6 * SS - p[1] * self.k])

    def blend(self, y0, x0, rgb, a, n, op, shade=0.42):
        h, w = a.shape
        s = np.s_[y0 : y0 + h, x0 : x0 + w]
        halo = nd.gaussian_filter(np.pad(a, 0), 3.0 * SS)
        self.rgb[s] *= (1 - shade * np.clip(halo * 1.3, 0, 1))[..., None]
        self.open[s] *= 1 - 0.35 * np.clip(halo * 1.3, 0, 1)
        self.rgb[s] = self.rgb[s] * (1 - a[..., None]) + rgb * a[..., None]
        self.n[s] = self.n[s] * (1 - a[..., None]) + n * a[..., None]
        self.open[s] = self.open[s] * (1 - a) + op * a
        self.a[s] = self.a[s] * (1 - a) + a

    def twig(self, sp, at, ang, length, squeeze, tilt, gain, op):
        """Lay a sprite with its root at `at` (metres), pointing along `ang` (0 = outward, clockwise), `length` metres long."""
        v = sp.tip - sp.root
        s = length * self.k / np.hypot(*v)
        a0 = np.arctan2(v[0], -v[1])
        r = ang - a0
        c, q = np.cos(r) * s, np.sin(r) * s
        # squeeze narrows the sprite across its own axis: a twig rolled away from the viewer
        ax = np.array([np.cos(a0), np.sin(a0)])
        S = np.eye(2) - (1 - squeeze) * np.outer(ax, ax)
        M = np.array([[c, -q], [q, c]]) @ S
        o = self.px(at)
        H, W = sp.a.shape
        cor = np.array([[0, 0], [W, 0], [0, H], [W, H]], "f4") - sp.root
        cor = cor @ M.T + o
        x0, y0 = np.maximum(np.floor(cor.min(0)).astype(int), 0)
        x1, y1 = np.minimum(np.ceil(cor.max(0)).astype(int) + 1, (self.w, self.h))
        if x1 - x0 < 3 or y1 - y0 < 3:
            return
        I = np.linalg.inv(M)
        yy, xx = np.mgrid[y0:y1, x0:x1].astype("f4")
        dx, dy = xx + 0.5 - o[0], yy + 0.5 - o[1]
        u = I[0, 0] * dx + I[0, 1] * dy + sp.root[0] - 0.5
        w = I[1, 0] * dx + I[1, 1] * dy + sp.root[1] - 0.5
        blur = max(0.0, 0.32 / s - 0.32)
        src = getattr(sp, "mip", {})
        key = round(blur, 1)
        if key not in src:
            g = lambda z: nd.gaussian_filter(z, [key, key] + [0] * (z.ndim - 2))
            am = g(sp.a)
            d = np.maximum(am, 1e-3)[..., None]
            src[key] = (g(sp.rgb * sp.a[..., None]) / d, am, g(sp.n * sp.a[..., None]) / d)
            sp.mip = src
        rgb, al, nn = src[key]
        m = lambda z: nd.map_coordinates(z, [w, u], order=1, mode="constant")
        a = np.clip(m(al) * 1.15, 0, 1)
        col = np.stack([m(rgb[..., i]) for i in range(3)], -1) * gain
        n0, n1 = m(nn[..., 0]), m(nn[..., 1])
        cr, sr = np.cos(r), np.sin(r)
        n = np.stack([cr * n0 - sr * n1, sr * n0 + cr * n1], -1) * 0.8
        side = np.array([np.cos(ang), np.sin(ang)])
        n = n + side * tilt
        self.blend(y0, x0, col, a, n, op)

    def stem(self, pts, r0, r1, col, rng, op=0.7):
        """A tapering twig along points in metres."""
        pts = np.asarray(pts, "f4")
        L = np.r_[0, np.cumsum(np.hypot(*np.diff(pts, axis=0).T))]
        for i in range(len(pts) - 1):
            a, b = self.px(pts[i]), self.px(pts[i + 1])
            ra, rb = (r0 + (r1 - r0) * L[k] / L[-1] for k in (i, i + 1))
            ra, rb = ra * self.k, rb * self.k
            m = max(ra, rb) + 2
            x0, y0 = np.maximum(np.floor(np.minimum(a, b) - m).astype(int), 0)
            x1, y1 = np.minimum(np.ceil(np.maximum(a, b) + m).astype(int) + 1, (self.w, self.h))
            if x1 <= x0 or y1 <= y0:
                continue
            yy, xx = np.mgrid[y0:y1, x0:x1].astype("f4")
            d = b - a
            t = np.clip(((xx - a[0]) * d[0] + (yy - a[1]) * d[1]) / max(d @ d, 1e-6), 0, 1)
            ex, ey = xx - a[0] - t * d[0], yy - a[1] - t * d[1]
            r = ra + (rb - ra) * t
            q = np.hypot(ex, ey) / np.maximum(r, 0.6)
            al = np.clip((1 - q) * r + 0.5, 0, 1)
            nx, ny = ex / np.maximum(r, 1), ey / np.maximum(r, 1)
            g = 0.8 + 0.35 * nd.gaussian_filter(rng.random(al.shape), 1.2)
            c = np.array(col, "f4") * g[..., None] * (1 - 0.35 * np.clip(q, 0, 1)[..., None] ** 2)
            self.blend(y0, x0, c, al, np.stack([nx, ny], -1) * 0.8, op, shade=0.25)

    def needles(self, roots, angs, lens, wide, cols, op):
        """Straight tapering needles, painted as one layer; the later ones lie on top."""
        k = self.k
        o = np.array([self.px(p) for p in roots], "f4")
        d = np.stack([np.sin(angs), -np.cos(angs)], -1) * (lens * k)[:, None]
        m = wide * k + 2
        x0, y0 = np.maximum(np.floor(np.minimum(o, o + d).min(0) - m).astype(int), 0)
        x1, y1 = np.minimum(np.ceil(np.maximum(o, o + d).max(0) + m).astype(int) + 1, (self.w, self.h))
        if x1 - x0 < 3 or y1 - y0 < 3:
            return
        A = np.zeros((y1 - y0, x1 - x0), "f4")
        C, N = np.zeros((*A.shape, 3), "f4"), np.zeros((*A.shape, 2), "f4")
        for p, v, c in zip(o, d, cols):
            lo = np.maximum(np.floor(np.minimum(p, p + v) - m).astype(int) - (x0, y0), 0)
            hi = np.minimum(np.ceil(np.maximum(p, p + v) + m).astype(int) + 1 - (x0, y0), (A.shape[1], A.shape[0]))
            if (hi - lo).min() < 1:
                continue
            s = np.s_[lo[1] : hi[1], lo[0] : hi[0]]
            yy, xx = np.mgrid[s].astype("f4")
            ex, ey = xx + x0 - p[0], yy + y0 - p[1]
            t = np.clip((ex * v[0] + ey * v[1]) / (v @ v), 0, 1)
            r = wide * k * (1 - 0.7 * t**2)
            ex, ey = ex - t * v[0], ey - t * v[1]
            a = np.clip(r - np.hypot(ex, ey) + 0.5, 0, 1)
            side = np.array([-v[1], v[0]]) / np.hypot(*v)
            C[s] = C[s] * (1 - a[..., None]) + c * (0.72 + 0.4 * t[..., None]) * a[..., None]
            N[s] = N[s] * (1 - a[..., None]) + (v / np.hypot(*v) * 0.35 + side * ((ex * side[0] + ey * side[1]) / np.maximum(r, 1))[..., None] * 0.5) * a[..., None]
            A[s] = A[s] * (1 - a) + a
        q = np.maximum(A, 1e-4)[..., None]
        self.blend(y0, x0, C / q, A, N / q, op, shade=0.22)

    def done(self):
        k = lambda z: z.reshape(self.h // SS, SS, self.w // SS, SS, *z.shape[2:]).mean((1, 3))
        a = k(self.a)
        d = np.maximum(a, 1e-4)[..., None]
        return k(self.rgb) / d, a, k(self.n) / d, k(self.open) / d[..., 0]


def curve(p, ang, length, bend, n=9, wide=0.31):
    """Points along a shoot that starts at p, heads along ang and turns by bend. Shortened where it would leave the cell."""
    end = p[0] + np.sin(ang + bend / 2) * length
    if abs(end) > wide:
        length = max(length * (wide - abs(p[0])) / max(abs(end - p[0]), 1e-3), 0.08)
    out = [np.array(p, "f4")]
    for i in range(n - 1):
        a = ang + bend * (i / (n - 1))
        out.append(out[-1] + np.array([np.sin(a), np.cos(a)]) * length / (n - 1))
    return np.array(out)


BARKC = (0.105, 0.078, 0.055)


def foxtail(c, P, pts, rng, start, gain, z, size=0.115):
    """Clothe a shoot with needles from `start` of its length to the tip: a slim core and a bristling, open outline."""
    L = np.r_[0, np.cumsum(np.hypot(*np.diff(pts, axis=0).T))]
    total = L[-1]
    s = start * total
    todo = []
    while True:
        ln = size * rng.uniform(0.85, 1.2)
        at = min(s, max(total - ln * 0.7, 0))
        i = min(np.searchsorted(L, at, "right") - 1, len(pts) - 2)
        t = (at - L[i]) / max(L[i + 1] - L[i], 1e-6)
        p = pts[i] * (1 - t) + pts[i + 1] * t
        d = pts[i + 1] - pts[i]
        todo.append((p, np.arctan2(d[0], d[1]), ln))
        if s > total - ln * 0.65:
            break
        s += ln * 0.42
    for p, a, ln in todo:
        for side in (rng.permutation([-1, 1]) if rng.random() < 0.75 else [0]):
            roll = side * 0.7 + rng.normal(0, 0.25)
            c.twig(P[0] if rng.random() < 0.85 else P[1], p, a + rng.normal(0, 0.12) + side * 0.10, ln * rng.uniform(0.9, 1.12), max(np.cos(roll), 0.45) * 0.62, roll * 0.55,
                   gain * rng.uniform(0.78, 1.2) * np.array([rng.uniform(0.94, 1.08), 1, rng.uniform(0.9, 1.06)]), 0.5 + 0.5 * z)
    # Lodgepole needles are 4 to 6 cm long and stand well off the shoot; two or three of them make one stroke.
    n = max(int(total * (1 - start) / 0.0042), 12)
    at = np.sort(start * total + (total * (1 - start)) * rng.random(n))
    root = np.stack([np.interp(at, L, pts[:, i]) for i in (0, 1)], -1)
    i = np.clip(np.searchsorted(L, at, "right") - 1, 0, len(pts) - 2)
    d = np.diff(pts, axis=0)[i]
    near = np.clip((total - at) / 0.05, 0, 1)
    off = rng.choice([-1, 1], n) * rng.uniform(0.12, 0.95, n) * (0.35 + 0.65 * near)
    col = np.array([0.060, 0.079, 0.033]) * gain * rng.uniform(0.75, 1.45, (n, 1)) * np.stack([rng.uniform(0.92, 1.16, n), np.ones(n), rng.uniform(0.85, 1.1, n)], -1)
    c.needles(root, np.arctan2(d[:, 0], d[:, 1]) + off, rng.uniform(0.038, 0.060, n), 0.0017, col, 0.55 + 0.45 * z)


def pine(cell, P, length, rng, bare=0.3, n=12, spread=0.34):
    """Lodgepole branch: a bare inner part, then side shoots like fox tails, all swept toward the light, with air between."""
    c = Canvas(cell)
    ax = curve((0, 0), rng.normal(0, 0.05), length, rng.normal(0, 0.16), 14)
    L = np.linspace(0, 1, len(ax))
    at = lambda t: np.array([np.interp(t, L, ax[:, 0]), np.interp(t, L, ax[:, 1])])
    shoots = []
    side = rng.choice([-1, 1])
    for t in np.linspace(bare, 0.9, n):
        t = t + rng.normal(0, 0.025)
        side = -side if rng.random() < 0.85 else side
        k = (1 - t) ** 0.7
        ln = np.clip(length * spread * k * rng.uniform(0.6, 1.3) + 0.09, 0.12, 0.6)
        a = side * rng.uniform(0.6, 1.05)
        sp = curve(at(t), a, ln, -side * rng.uniform(0.25, 0.65), 8)
        shoots.append((rng.random() * 0.8, sp, ln))
        for q in np.arange(0.30, 0.8, 0.10 / max(ln, 0.1)):
            if ln > 0.2 and rng.random() < 0.75:
                s2 = rng.choice([-1, 1])
                b = curve(sp[int(q * 7)], a * 0.75 + s2 * rng.uniform(0.5, 0.9), ln * rng.uniform(0.25, 0.45) + 0.04, -s2 * 0.35, 6)
                shoots.append((rng.random() * 0.8, b, 0.12))
    shoots.sort(key=lambda s: s[0])
    # The shaded inner part keeps its dead twigs.
    for t in np.linspace(0.06, bare + 0.12, 8):
        s = rng.choice([-1, 1])
        b = curve(at(t), s * rng.uniform(0.6, 1.2), rng.uniform(0.07, 0.24), s * rng.normal(0, 0.4), 6)
        c.stem(b, 0.0028, 0.0012, (0.13, 0.115, 0.10), rng, 0.5)
        if rng.random() < 0.6:
            c.stem(curve(b[3], s * rng.uniform(0.0, 1.4), 0.07, 0.2, 4), 0.0016, 0.001, (0.13, 0.115, 0.10), rng, 0.5)
    c.stem(ax, 0.0095, 0.0035, BARKC, rng)
    for z, sp, ln in shoots:
        c.stem(sp, 0.0045, 0.0025, BARKC, rng)
        foxtail(c, P, sp, rng, 0.10 if ln < 0.2 else 0.34, 0.45 + 0.6 * z, z)
    foxtail(c, P, ax[8:], rng, 0.2, 1.05, 1.0)
    return c


def fir(cell, F, length, rng, bare=0.1, n=13, spread=0.3):
    """Spruce or fir branch: a flat, close-set spray, needles almost to the trunk."""
    c = Canvas(cell)
    ax = curve((0, 0), rng.normal(0, 0.04), length, rng.normal(0, 0.1), 14)
    L = np.linspace(0, 1, len(ax))
    at = lambda t: np.array([np.interp(t, L, ax[:, 0]), np.interp(t, L, ax[:, 1])])
    c.stem(ax, 0.010, 0.003, (0.085, 0.066, 0.05), rng)
    todo = []
    for t in np.linspace(bare, 0.9, n):
        for side in (-1, 1):
            tt = np.clip(t + rng.normal(0, 0.02), 0.04, 0.93)
            ln = np.clip(length * spread * (1 - tt) ** 0.7 * rng.uniform(0.75, 1.2) + 0.09, 0.12, 0.5)
            todo.append((rng.random(), at(tt), side * rng.uniform(0.75, 1.05), side, ln))
    todo.sort(key=lambda s: s[0])
    tint = lambda: np.array([rng.uniform(0.92, 1.06), 1, rng.uniform(0.94, 1.1)])
    for z, p, a, side, ln in todo:
        sp = curve(p, a, ln, -side * 0.35, 6)
        c.stem(sp, 0.004, 0.002, (0.085, 0.066, 0.05), rng)
        s = 0.0
        while s < ln:
            i = min(int(s / ln * 5), 4)
            d = sp[i + 1] - sp[i]
            big = ln - s > 0.17
            g = F[rng.integers(0, 4)] if big else F[rng.choice([0, 1, 4])]
            size = rng.uniform(0.17, 0.23) if big else rng.uniform(0.10, 0.14)
            roll = rng.normal(0, 0.35)
            c.twig(g, sp[i], np.arctan2(d[0], d[1]) + rng.normal(0, 0.12), min(size, 0.24), max(np.cos(roll), 0.6), roll * 0.5, (0.6 + 0.4 * z) * rng.uniform(0.85, 1.12) * tint(), 0.5 + 0.5 * z)
            s += size * 0.55
    for t in np.linspace(0.25, 0.97, 9):
        d = at(min(t + 0.03, 1)) - at(t - 0.03)
        size = 0.2 if t < 0.8 else 0.15
        p = at(min(t, 1 - size * 0.8 / length))
        c.twig(F[rng.integers(0, 4)], p, np.arctan2(d[0], d[1]) + rng.normal(0, 0.12), size, 0.9, rng.normal(0, 0.15), rng.uniform(0.9, 1.12) * tint(), 1.0)
    return c


def dead(cell, length, rng):
    """Weathered branch: grey wood, broken side twigs, no bark."""
    c = Canvas(cell)
    grey = np.array((0.24, 0.215, 0.19), "f4")
    ax = curve((0, 0), rng.normal(0, 0.06), length, rng.normal(0, 0.35), 12)
    todo = []
    side = 1
    for t in np.linspace(0.18, 0.95, 12):
        side = -side if rng.random() < 0.8 else side
        i = int(t * 11)
        ln = length * (1 - t * 0.75) * rng.uniform(0.16, 0.5)
        a = side * rng.uniform(0.5, 1.1)
        b = curve(ax[i], a, ln, -side * rng.uniform(-0.2, 0.7), 8)
        todo.append((b, 0.0058))
        for q in range(rng.integers(1, 4)):
            s2 = rng.choice([-1, 1])
            todo.append((curve(b[rng.integers(2, 6)], a + s2 * rng.uniform(0.4, 0.9), ln * rng.uniform(0.2, 0.55), -s2 * 0.3, 5), 0.0034))
    for b, r in sorted(todo, key=lambda q: q[1]):
        c.stem(b, r, r * 0.4, grey * rng.uniform(0.7, 1.1), rng, 0.8)
    c.stem(ax, 0.013, 0.004, grey, rng, 1.0)
    return c


def tip(cell, sprites_, rng, length, kind):
    """Leader of a tree seen from the side: short shoots around a vertical stem."""
    c = Canvas(cell)
    ax = curve((0, 0), 0, length, rng.normal(0, 0.05), 12)
    at = lambda t: ax[0] + (ax[-1] - ax[0]) * t
    c.stem(ax, 0.009, 0.004, BARKC, rng)
    todo = []
    for t in np.linspace(0.02, 0.88, 11 if kind == "pine" else 16):
        for k in range(3 if kind == "pine" else 4):
            todo.append((rng.random(), t + rng.normal(0, 0.015), rng.uniform(-1, 1)))
    todo.sort()
    for z, t, s in todo:
        reach = (0.34 if kind == "pine" else 0.30) * (1 - t) ** 0.8 + 0.07
        a = np.sign(s) * (0.75 if kind == "pine" else 1.15) * (0.35 + 0.65 * abs(s))
        ln = reach * (0.55 + 0.45 * abs(s))
        sp = curve(at(max(t, 0)), a, ln, -np.sign(s) * (0.45 if kind == "pine" else 0.1), 6)
        c.stem(sp, 0.004, 0.002, BARKC, rng)
        if kind == "pine":
            foxtail(c, sprites_, sp, rng, 0.1, 0.5 + 0.55 * z, z)
        else:
            q = 0.0
            while q < ln:
                size = 0.17 if ln - q > 0.12 else 0.11
                i = min(int(q / ln * 5), 4)
                d = sp[i + 1] - sp[i]
                c.twig(sprites_[rng.integers(0, 4)], sp[i], np.arctan2(d[0], d[1]) + rng.normal(0, 0.12), size, rng.uniform(0.6, 1), rng.normal(0, 0.25), (0.6 + 0.4 * z) * rng.uniform(0.85, 1.12), 0.5 + 0.5 * z)
                q += size * 0.5
    if kind == "pine":
        foxtail(c, sprites_, ax[5:], rng, 0.1, 1.0, 1.0)
    else:
        for t in np.linspace(0.5, 0.86, 5):
            c.twig(sprites_[4], at(t), rng.normal(0, 0.1), 0.15, 1, 0, 1.0, 1.0)
    return c


def bark(tex, kind, rng):
    """A strip that wraps in both directions: one tile around the trunk, eight up it."""
    d, n, h = lin(load(tex + "/Diffuse.jpg")), load(tex + "/nor_gl.jpg") * 2 - 1, load(tex + "/Displacement.jpg", "L")
    w = 256 - 2 * PAD
    if kind == "pine":
        rep, across = 5, 1.0
    else:
        rep, across = 3, 1.0
    H = SIZE // rep
    sc = lambda z: np.stack([np.asarray(Image.fromarray(z[..., i]).resize((w, H), Image.LANCZOS)) for i in range(z.shape[-1])], -1)
    d, n, h = sc(d), sc(n), sc(h[..., None])[..., 0]
    l = d @ np.array([0.2126, 0.7152, 0.0722], "f4")
    # Take the broad light and dark bands out of the photo; keep its grain.
    broad = nd.gaussian_filter(l, 40, mode="wrap")[..., None]
    d = d / np.maximum(broad, 1e-3)
    if kind == "pine":
        g = d @ np.array([0.2126, 0.7152, 0.0722], "f4")
        d = np.clip(d * 0.35 + g[..., None] * 0.65, 0, 3) * np.array((0.142, 0.122, 0.101))
        l = l[..., None] / np.maximum(broad, 1e-3)
        d = d * (0.75 + 0.25 * l)
    else:
        g = np.clip(l[..., None] / np.maximum(broad, 1e-3), 0, 2.5) ** 1.25
        d = g * np.array((0.265, 0.243, 0.218)) * 0.9 + 0.1 * d * 0.2
    d, n, h = (np.concatenate([z] * rep)[:SIZE] for z in (d, n, h))
    if len(d) < SIZE:
        d, n, h = (np.concatenate([z, z[: SIZE - len(z)]]) for z in (d, n, h))
    # Broad variation along the trunk that also closes at the ends.
    f = nd.gaussian_filter(rng.normal(size=(SIZE, w)), (60, 22), mode="wrap")
    f = f / f.std()
    d = d * (1 + 0.13 * f)[..., None]
    if kind == "pine":
        warm = nd.gaussian_filter(rng.normal(size=(SIZE, w)), (24, 10), mode="wrap")
        warm = np.clip(warm / warm.std() * 0.5, 0, 1)[..., None]
        d = d * (1 + warm * (np.array((1.10, 0.98, 0.88)) - 1))
    lo, hi = np.percentile(h, (3, 97))
    cav = np.clip((h - lo) / (hi - lo), 0, 1)
    wrap = lambda z: np.concatenate([z[:, -PAD:], z, z[:, :PAD]], 1)
    n2 = np.stack([n[..., 0], -n[..., 1]], -1)
    return wrap(np.clip(d, 0, 1)), wrap(n2), wrap(0.45 + 0.55 * cav)


def dilate(rgb, a, n, op):
    """Spread colour under the transparent parts, so mip levels do not pick up black."""
    known = a > 0.25
    idx = nd.distance_transform_edt(~known, return_distances=False, return_indices=True)
    f = lambda z: np.where(known[..., None] if z.ndim == 3 else known, z, z[tuple(idx)])
    return f(rgb), f(n), f(op)


def build(pine_dir, fir_dir, pine_bark, snag_bark, out, seed=5):
    P, F = sprites(pine_dir, fir_dir)
    rng = np.random.default_rng(seed)
    col = np.zeros((SIZE, SIZE, 3), "f4")
    al = np.zeros((SIZE, SIZE), "f4")
    nor = np.zeros((SIZE, SIZE, 2), "f4")
    op = np.ones((SIZE, SIZE), "f4")
    cv = {
        "pineA": pine("pineA", P, 1.50, rng, 0.28, 13),
        "pineB": pine("pineB", P, 1.46, rng, 0.36, 12, 0.40),
        "pineC": pine("pineC", P, 1.50, rng, 0.20, 14, 0.32),
        "pineTip": tip("pineTip", P, rng, 1.35, "pine"),
        "firA": fir("firA", F, 1.42, rng),
        "firB": fir("firB", F, 1.38, rng, 0.16, 12, 0.34),
        "firC": fir("firC", F, 1.42, rng, 0.06, 14, 0.27),
        "firTip": tip("firTip", F, rng, 1.35, "fir"),
        "deadA": dead("deadA", 0.80, rng),
        "deadB": dead("deadB", 0.78, rng),
        "pineD": pine("pineD", P, 0.74, rng, 0.14, 9, 0.46),
        "firD": fir("firD", F, 0.74, rng, 0.05, 8, 0.42),
    }
    for k, c in cv.items():
        x, y, w, h = CELLS[k]
        s = np.s_[y : y + h, x : x + w]
        r, a, n, o = c.done()
        # A clear frame keeps neighbours apart in the first mip levels.
        m = np.zeros_like(a)
        m[4:-1, 5:-5] = 1
        a = a * m
        r, n, o = dilate(r, a, n, o)
        col[s], al[s], nor[s], op[s] = r, a, n, o
    for k, t in (("pine", pine_bark), ("snag", snag_bark)):
        x0, x1 = BARK[k]
        col[:, x0:x1], nor[:, x0:x1], op[:, x0:x1] = bark(t, k, rng)
        al[:, x0:x1] = 1
    q = lambda z: (np.clip(z, 0, 1) * 255 + 0.5).astype("u1")
    rgba = np.dstack([q(srgb(col)), q(al)])
    # +y of the normal is up the image, as in glTF.
    nm = np.dstack([q(nor[..., 0] * 0.5 + 0.5), q(-nor[..., 1] * 0.5 + 0.5), q(op)])
    Image.fromarray(rgba).save(f"{out}/branches_color.png")
    Image.fromarray(nm).save(f"{out}/branches_surface.png")
    return rgba, nm


if __name__ == "__main__":
    import sys

    build(*sys.argv[1:6])
