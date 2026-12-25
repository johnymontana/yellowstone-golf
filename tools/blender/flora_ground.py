"""
Ground plants: sagebrush, wildflowers, forest undergrowth, fallen twigs and cones, plus the rock scans.
`atlas()` paints the 1024 px plant atlas from photographed leaves and twigs; `meshes()` returns the plant meshes;
`rocks()` thins the boulder scans and packs their textures side by side. Called by flora.py.
"""
import numpy as np
from flora_atlas import PAD, Canvas, Sprite, bark, curve, dilate, foxtail, grade, lin, load, srgb, sprites
from flora_trees import UP, Mesh, unit
from PIL import Image
from scipy import ndimage as nd

SIZE = 1024
SS = 2
# x, y, width, height in atlas pixels, and pixels per metre
CELLS = {
    "sageA": (0, 0, 224, 384, 900),
    "sageB": (224, 0, 224, 384, 900),
    "sageC": (448, 0, 224, 384, 900),
    "mound": (672, 0, 352, 384, 300),
    "lupine": (0, 384, 128, 384, 760),
    "paintbrush": (128, 384, 128, 384, 960),
    "yarrow": (256, 384, 128, 384, 860),
    "arnica": (384, 384, 128, 384, 960),
    "gentian": (512, 384, 128, 384, 1200),
    "fireweed": (640, 384, 128, 384, 420),
    "timothy": (768, 384, 256, 384, 620),
    "berry": (0, 768, 256, 256, 1050),
    "needles": (256, 768, 256, 256, 420),
    "sticks": (512, 768, 256, 256, 420),
    "cone": (768, 768, 128, 256, 0),
    "wood": (896, 768, 128, 256, 0),
}
STEM = (0.075, 0.095, 0.035)


class Plate(Canvas):
    def __init__(self, cell, cells=CELLS):
        _, _, w, h, px = cells[cell]
        self.w, self.h, self.k = w * SS, h * SS, px * SS
        self.wide, self.tall = w / px / 2 * 0.92, h / px * 0.96
        z = lambda *s: np.zeros((self.h, self.w, *s), "f4")
        self.rgb, self.a, self.n, self.open = z(3), z(), z(2), z()

    def petal(self, at, ang, length, width, col, rng, tip=0.55, fold=0.5, op=1.0, blunt=0.6):
        """A leaf or petal: widest at `tip` of its length, darker toward its base and along one half."""
        o = self.px(at)
        L, W = length * self.k, width * self.k / 2
        r = int(L + W + 3)
        x0, y0 = np.maximum((o - r).astype(int), 0)
        x1, y1 = np.minimum((o + r).astype(int) + 1, (self.w, self.h))
        if x1 - x0 < 2 or y1 - y0 < 2:
            return
        yy, xx = np.mgrid[y0:y1, x0:x1].astype("f4")
        dx, dy = xx + 0.5 - o[0], yy + 0.5 - o[1]
        s, c = np.sin(ang), np.cos(ang)
        t = (dx * s - dy * c) / L
        q = (dx * c + dy * s) / max(W, 0.5)
        tt = np.clip(t, 0, 1)
        with np.errstate(invalid="ignore"):
            form = np.where(tt < tip, np.sin(np.pi / 2 * tt / tip) ** 0.8, np.clip(1 - ((tt - tip) / (1 - tip)) ** 2.2, 0, 1) ** blunt)
        al = np.clip((form - np.abs(q)) * W + 0.5, 0, 1) * np.clip(t * L + 0.5, 0, 1) * np.clip((1 - t) * L + 0.5, 0, 1)
        if al.max() < 0.05:
            return
        g = (0.72 + 0.36 * tt) * (1 - fold * 0.35 * (q > 0) * np.clip(np.abs(q) * 3, 0, 1)) * (1 + 0.10 * np.cos(q * 9))
        rgb = np.array(col, "f4") * g[..., None] * rng.uniform(0.86, 1.12)
        n = np.stack([c * q * fold * 0.6 + 0 * q, s * q * fold * 0.6], -1)
        self.blend(y0, x0, rgb, al, n, op, shade=0.30)


def leaves(shrub):
    d, a = load(f"{shrub}/shrub_04_diff_1k.jpg"), load(f"{shrub}/shrub_04_alpha_1k.png", "L")
    flat = np.full(d.shape, 0.5, "f4")
    boxes = [
        ((135, 96, 232, 334), (143, 322), (219, 108)),
        ((240, 646, 342, 946), (311, 936), (293, 657)),
        ((380, 712, 494, 952), (462, 944), (432, 719)),
        ((562, 698, 654, 906), (627, 896), (584, 706)),
    ]
    sage = grade(d, (0.166, 0.188, 0.150), a)
    green = grade(d, (0.056, 0.074, 0.030), a)
    return [Sprite(sage, a, flat, *b) for b in boxes], [Sprite(green, a, flat, *b) for b in boxes]


def sage(cell, S, rng):
    """One sagebrush sprig: grey stringy wood below, crowded small silver leaves above, last year's flower stalks."""
    c = Plate(cell)
    wood = (0.105, 0.088, 0.070)
    H = 0.325
    ax = curve((0, 0), rng.normal(0, 0.06), H, rng.normal(0, 0.2), 14, wide=0.10)
    shoots = [(0.9, ax[4:], 0.0)]
    side = 1
    for t in np.linspace(0.12, 0.82, 13):
        side = -side
        i = int(t * 13)
        ln = (0.14 * (1 - t) + 0.05) * rng.uniform(0.75, 1.25)
        a = side * rng.uniform(0.45, 0.85)
        b = curve(ax[i], a, ln, -side * rng.uniform(0.3, 0.6), 8, wide=0.098)
        shoots.append((rng.random() * 0.85, b, 0.25))
        if ln > 0.09:
            for q in (3, 5):
                s2 = rng.choice([-1, 1])
                shoots.append((rng.random() * 0.85, curve(b[q], a * 0.6 + s2 * 0.6, ln * 0.5, -s2 * 0.4, 6, wide=0.098), 0.1))
    for k in range(3):
        b = curve(ax[int(rng.integers(8, 13))], rng.normal(0, 0.22), rng.uniform(0.06, 0.09), rng.normal(0, 0.15), 8, wide=0.09)
        c.stem(b, 0.0012, 0.0008, (0.20, 0.17, 0.09), rng, 1.0)
        for q in np.linspace(2, 7, 16):
            i = int(min(q, 6))
            p = b[i] + (b[i + 1] - b[i]) * (q - i)
            c.petal(p, rng.normal(0, 0.9), 0.010, 0.005, np.array((0.25, 0.215, 0.105)) * rng.uniform(0.7, 1.1), rng)
    c.stem(ax, 0.0060, 0.0022, wood, rng, 0.6)
    shoots.sort(key=lambda s: s[0])
    for z, sp, start in shoots:
        c.stem(sp, 0.0022, 0.0013, wood, rng, 0.5)
        L = np.r_[0, np.cumsum(np.hypot(*np.diff(sp, axis=0).T))]
        s = L[-1] * start
        while s < L[-1]:
            i = min(np.searchsorted(L, s, "right") - 1, len(sp) - 2)
            p = sp[i] + (sp[i + 1] - sp[i]) * (s - L[i]) / (L[i + 1] - L[i])
            d = sp[i + 1] - sp[i]
            f = s / L[-1]
            for _ in range(2):
                a = np.arctan2(d[0], d[1]) + rng.normal(0, 0.75) * (1.1 - 0.5 * f)
                g = (0.50 + 0.32 * z + 0.30 * f) * rng.uniform(0.82, 1.15) * np.array([rng.uniform(0.95, 1.08), 1, rng.uniform(0.9, 1.1)])
                c.twig(S[rng.integers(0, 4)], p, a, rng.uniform(0.011, 0.020), rng.uniform(0.38, 0.8), rng.normal(0, 0.45), g, 0.45 + 0.55 * max(z, f))
            s += 0.0038
    return c


class Painted:
    """A finished plate used as a sprite in a larger picture."""

    def __init__(self, c, length):
        self.rgb, self.a, self.n, self.open = c.done()
        self.root = np.array([c.w / SS / 2, c.h / SS - 3], "f4")
        self.tip = self.root - (0, length * c.k / SS)


def mound(P, rng):
    """The whole bush from the side, for the distance."""
    c = Plate("mound")
    todo = []
    for i in range(64):
        a = rng.uniform(-1.35, 1.35)
        z = rng.random()
        reach = (0.80 - 0.26 * abs(a) / 1.35) * rng.uniform(0.55, 1.0 - 0.25 * z)
        todo.append((z, a, reach))
    todo.sort()
    for z, a, reach in todo:
        ln = min(0.44, reach)
        p = np.array([np.sin(a), np.cos(a)]) * (reach - ln) + (0, 0.02)
        low = np.clip(p[1] / 0.35, 0, 1)
        c.twig(P[rng.integers(0, 3)], p, a * 0.8 + rng.normal(0, 0.1), ln, rng.uniform(0.75, 1), np.sin(a) * 0.5, (0.42 + 0.35 * z + 0.28 * low) * rng.uniform(0.88, 1.1), 0.4 + 0.6 * z)
    return c


def flower(kind, G, rng):
    c = Plate(kind)
    H = c.tall
    leaf = lambda k: np.array(k) * np.array([rng.uniform(0.85, 1.2), rng.uniform(0.9, 1.1), rng.uniform(0.8, 1.1)])
    if kind == "lupine":
        for k in range(3):
            x = (k - 1) * 0.022
            top = H * (0.97 if k == 1 else rng.uniform(0.62, 0.80))
            st = curve((x * 0.4, 0), x * 7 + rng.normal(0, 0.04), top, rng.normal(0, 0.12), 14, wide=c.wide * 0.6)
            c.stem(st, 0.0022, 0.0012, STEM, rng, 0.7)
            for q in (3, 5, 7):
                s = rng.choice([-1, 1])
                b = curve(st[q], s * rng.uniform(0.6, 1.0), 0.045, 0.2 * s, 5, wide=c.wide * 0.8)
                c.stem(b, 0.0011, 0.0009, STEM, rng, 0.7)
                for a in np.linspace(-1.9, 1.9, 8):
                    c.petal(b[-1], a + s * 0.5, rng.uniform(0.020, 0.030) * (1 - 0.15 * abs(a)), 0.0065, leaf((0.085, 0.120, 0.045)), rng)
            for t in np.linspace(0, 1, 24):
                i = 8.6 + t * 4.3
                p = st[int(i)] + (st[min(int(i) + 1, 13)] - st[int(i)]) * (i % 1)
                w = 0.012 * (1 - 0.72 * t)
                for s in (-1, 0, 1):
                    col = np.array((0.165, 0.130, 0.52)) * (1 - t * 0.25) + np.array((0.22, 0.19, 0.16)) * (rng.random() < 0.22)
                    c.petal(p + (s * w * 0.35, 0), s * 1.0 + rng.normal(0, 0.25), w * rng.uniform(0.85, 1.15), w * 0.72, col, rng, tip=0.6)
    elif kind == "paintbrush":
        for k in range(3):
            st = curve((0.004 * (k - 1), 0), (k - 1) * 0.17 + rng.normal(0, 0.03), H * (0.95 if k == 1 else rng.uniform(0.68, 0.84)), (1 - k) * 0.1, 14, wide=c.wide * 0.55)
            c.stem(st, 0.0018, 0.0013, (0.10, 0.075, 0.04), rng, 0.7)
            for q in range(2, 9):
                s = 1 if q % 2 else -1
                c.petal(st[q], s * rng.uniform(0.5, 0.8), rng.uniform(0.030, 0.045), 0.0048, leaf((0.090, 0.115, 0.045)), rng, tip=0.35)
            for t in np.linspace(0, 1, 17):
                p = st[9] + (st[13] - st[9]) * t
                for s in rng.permutation([-1, -0.4, 0.4, 1]):
                    c.petal(p, s * (0.75 - 0.45 * t) + rng.normal(0, 0.1), rng.uniform(0.018, 0.027), 0.0062, np.array((0.56, 0.055, 0.022)) * rng.uniform(0.7, 1.15) + (0, 0.05 * rng.random(), 0), rng, tip=0.65)
    elif kind == "yarrow":
        for k in range(2):
            st = curve((0, 0), (k - 0.5) * 0.22, H * (0.95 - 0.22 * k), (0.5 - k) * 0.14, 14, wide=c.wide * 0.5)
            c.stem(st, 0.0018, 0.0014, (0.10, 0.115, 0.055), rng, 0.7)
            for q in range(1, 10):
                s = 1 if q % 2 else -1
                b = curve(st[q], s * rng.uniform(0.35, 0.7), rng.uniform(0.045, 0.07) * (1.2 - q * 0.06), s * 0.3, 9, wide=c.wide * 0.9)
                for i in range(8):
                    for r in (-1, 1):
                        c.petal(b[i], s * 0.7 + r * 0.9, 0.008 * (1.2 - i * 0.08), 0.0028, leaf((0.095, 0.120, 0.055)), rng)
            top = st[-1]
            for i in range(7):
                u = (i - 3) / 3
                c.stem(np.array([st[-3], top + (u * 0.030, -0.004 * u * u)]), 0.0010, 0.0008, (0.10, 0.115, 0.055), rng, 0.7)
            for i in range(95):
                u = rng.uniform(-1, 1)
                p = top + (u * 0.036, 0.008 * (1 - u * u) + rng.uniform(-0.007, 0.004))
                c.petal(p, rng.uniform(-1.4, 1.4), 0.0052, 0.0050, np.array((0.66, 0.63, 0.54)) * rng.uniform(0.6, 1.05), rng, tip=0.5)
    elif kind == "arnica":
        for k in range(3):
            st = curve((0.003 * (k - 1), 0), (k - 1) * 0.2 + rng.normal(0, 0.03), H * (0.90 if k == 1 else rng.uniform(0.60, 0.76)), (1 - k) * 0.12, 14, wide=c.wide * 0.5)
            c.stem(st, 0.0017, 0.0012, STEM, rng, 0.7)
            for q in (1, 3, 5):
                for s in (-1, 1):
                    c.petal(st[q], s * rng.uniform(0.7, 1.05), rng.uniform(0.032, 0.05) * (1.1 - q * 0.08), 0.017, leaf((0.085, 0.130, 0.035)), rng, tip=0.38)
            p = st[-1]
            fl = rng.uniform(0.35, 0.6)
            for a in np.linspace(-np.pi, np.pi, 15)[:-1]:
                x, y = np.sin(a), np.cos(a) * fl
                c.petal(p + (x * 0.004, y * 0.004), np.arctan2(x, y), 0.021 * np.hypot(x, y), 0.0072 * (0.6 + 0.4 * abs(np.cos(a))), np.array((0.68, 0.43, 0.015)) * (1.0 if y > 0 else 0.85), rng, tip=0.62)
            for i in range(26):
                q = rng.normal(0, 0.0026, 2) * (1, fl)
                c.petal(p + q - (0, 0.001), 0, 0.0022, 0.0022, np.array((0.42, 0.20, 0.02)) * rng.uniform(0.6, 1.2), rng)
    elif kind == "gentian":
        for k in range(4):
            st = curve((0.003 * (k - 1.5), 0), (k - 1.5) * 0.20 + rng.normal(0, 0.04), H * rng.uniform(0.62, 0.88), (1.5 - k) * 0.08, 12, wide=c.wide * 0.6)
            c.stem(st, 0.0013, 0.0010, STEM, rng, 0.7)
            for q in (2, 4, 6, 8):
                for s in (-1, 1):
                    c.petal(st[q], s * 0.45, 0.024, 0.0042, leaf((0.085, 0.130, 0.040)), rng, tip=0.4)
            p = st[-1]
            for s in (-0.10, 0.10, 0):
                c.petal(p - (0, 0.004), s, 0.026, 0.0085, (0.075, 0.075, 0.27), rng, tip=0.5)
            for s in (-0.85, 0.85, -0.3, 0.3):
                c.petal(p + (0, 0.015), s, 0.018, 0.0095, (0.115, 0.105, 0.50), rng, tip=0.7, blunt=0.35)
    elif kind == "fireweed":
        for k in range(3):
            st = curve((0.012 * (k - 1), 0), (k - 1) * 0.10 + rng.normal(0, 0.02), H * (0.96 if k == 1 else rng.uniform(0.70, 0.86)), (1 - k) * 0.05, 18, wide=c.wide * 0.6)
            c.stem(st, 0.0036, 0.0018, (0.12, 0.060, 0.040), rng, 0.7)
            for q in np.linspace(1, 11, 26):
                p = st[int(q)] + (st[int(q) + 1] - st[int(q)]) * (q % 1)
                s = rng.choice([-1, 1])
                c.petal(p, s * rng.uniform(0.7, 1.25), rng.uniform(0.06, 0.10), 0.013, leaf((0.080, 0.125, 0.038)), rng, tip=0.35)
            for t in np.linspace(0, 1, 30):
                q = 11 + t * 5.9
                p = st[int(q)] + (st[min(int(q) + 1, 17)] - st[int(q)]) * (q % 1)
                w = 0.030 * (1 - 0.75 * t)
                for s in (-1, 1):
                    a = s * rng.uniform(0.5, 1.4)
                    c.petal(p + (np.sin(a) * w * 0.4, 0), a, w, w * 0.62, np.array((0.50, 0.085, 0.33)) * rng.uniform(0.75, 1.15), rng, tip=0.6)
    elif kind == "timothy":
        # Bunchgrass in late summer: straw above, some green left at the foot, seed heads on thin stalks.
        for i in range(84):
            z = rng.random()
            a = rng.normal(0, 0.50)
            ln = H * rng.uniform(0.35, 0.78)
            b = curve((rng.normal(0, 0.018), 0), a * 0.6, ln, a * rng.uniform(0.6, 2.2), 10, wide=c.wide)
            dry = np.clip(rng.normal(0.72, 0.25), 0, 1)
            col = (1 - dry) * np.array((0.105, 0.135, 0.040)) + dry * np.array((0.290, 0.240, 0.145))
            c.stem(b, 0.0016, 0.0004, col * (0.70 + 0.4 * z), rng, 0.65 + 0.35 * z)
        for i in range(13):
            a = rng.normal(0, 0.34)
            b = curve((rng.normal(0, 0.015), 0), a * 0.7, H * rng.uniform(0.72, 0.96), a * 0.7, 14, wide=c.wide * 0.95)
            c.stem(b, 0.0012, 0.0007, np.array((0.30, 0.25, 0.15)) * rng.uniform(0.8, 1.1), rng, 1.0)
            for q in np.linspace(10.2, 12.9, 22):
                p = b[int(q)] + (b[int(q) + 1] - b[int(q)]) * (q % 1)
                d = b[int(q) + 1] - b[int(q)]
                c.petal(p, np.arctan2(d[0], d[1]) + rng.normal(0, 0.55), 0.012, 0.0032, np.array((0.34, 0.28, 0.17)) * rng.uniform(0.75, 1.15), rng)
    elif kind == "berry":
        # Grouse whortleberry: broom-like green twigs with very small bright leaves.
        for i in range(22):
            a = rng.uniform(-1.25, 1.25)
            z = i / 22
            st = curve((rng.normal(0, 0.055), 0), a, H * rng.uniform(0.25, 0.66) * np.cos(a * 0.75), -a * 0.6, 9, wide=c.wide * 0.85)
            c.stem(st, 0.0011, 0.0007, (0.085, 0.115, 0.032), rng, 0.6)
            for q in np.linspace(2.0, 7.9, 9):
                p = st[int(q)] + (st[int(q) + 1] - st[int(q)]) * (q % 1)
                s = rng.choice([-1, 1])
                b = curve(p, a + s * 0.6, rng.uniform(0.02, 0.05), -s * 0.4, 5, wide=c.wide)
                c.stem(b, 0.0008, 0.0006, (0.085, 0.115, 0.032), rng, 0.6)
                for p2 in b[1:]:
                    for r in (-1, 1):
                        red = rng.random() < 0.05
                        g = (0.62 + 0.42 * z) * rng.uniform(0.8, 1.2) * (np.array((2.4, 0.42, 0.7)) if red else np.ones(3))
                        c.twig(G[rng.integers(0, 4)], p2, a + r * rng.uniform(0.5, 1.2), rng.uniform(0.009, 0.014), rng.uniform(0.6, 1), rng.normal(0, 0.4), g, 0.5 + 0.5 * z)
    return c


def litter(kind, P, rng):
    """What lies on the forest floor: a fallen, browned pine shoot; bare grey sticks."""
    c = Plate(kind)
    H = c.tall
    if kind == "needles":
        brown = []
        for s in P:
            b = Sprite.__new__(Sprite)
            l = s.rgb @ np.array([0.2126, 0.7152, 0.0722], "f4")
            b.rgb, b.a, b.n, b.root, b.tip = l[..., None] / 0.075 * np.array((0.150, 0.082, 0.040), "f4"), s.a, s.n, s.root, s.tip
            brown.append(b)
        ax = curve((-0.05, 0.02), 0.10, H * 0.80, 0.25, 12, wide=c.wide)
        c.stem(ax, 0.006, 0.003, (0.12, 0.10, 0.085), rng, 1.0)
        for i, t in enumerate((3, 5, 6, 8, 9)):
            s = 1 if i % 2 else -1
            sp = curve(ax[t], s * rng.uniform(0.6, 1.0), rng.uniform(0.12, 0.2), -s * 0.4, 8, wide=c.wide * 0.9)
            c.stem(sp, 0.0035, 0.002, (0.12, 0.10, 0.085), rng, 1.0)
            foxtail(c, brown, sp, rng, 0.35, rng.uniform(0.7, 1.1), 1.0, 0.10)
        foxtail(c, brown, ax[7:], rng, 0.2, 1.0, 1.0, 0.10)
    else:
        grey = np.array((0.200, 0.178, 0.155), "f4")
        for i in range(5):
            b = curve((rng.uniform(-0.15, 0.15), rng.uniform(0.02, 0.2)), rng.normal(0, 0.5), rng.uniform(0.25, 0.42), rng.normal(0, 0.5), 9, wide=c.wide * 0.95)
            k = rng.uniform(0.65, 1.15)
            c.stem(b, rng.uniform(0.004, 0.008), 0.003, grey * k, rng, 1.0)
            for q in (3, 5, 6):
                s = rng.choice([-1, 1])
                a = np.arctan2(*(b[q + 1] - b[q]))
                c.stem(curve(b[q], a + s * rng.uniform(0.5, 0.9), rng.uniform(0.05, 0.13), 0.3 * s, 5, wide=c.wide * 0.98), 0.0032, 0.0016, grey * k, rng, 1.0)
    return c


def cone(rng):
    """Overlapping scales, repeating across; the bottom row of the picture is the foot of the cone."""
    _, _, w, h, _ = CELLS["cone"]
    yy, xx = np.mgrid[0:h, 0:w].astype("f4")
    rgb, best = np.zeros((h, w, 3), "f4"), np.zeros((h, w), "f4")
    rows, cols = 11, 5
    for r in range(rows + 1):
        cy = r * h / rows
        for q in range(-1, cols + 1):
            cx = (q + 0.5 * (r % 2) + 0.25) * w / cols
            dx, dy = (xx - cx) / (w / cols * 0.62), (yy - cy) / (h / rows * 1.15)
            d = np.hypot(dx, np.where(dy > 0, dy * 1.4, dy))
            m = (d < 1) & (dy < 0.75)
            shade = np.clip(1.15 - d * 0.65, 0.25, 1) * np.random.default_rng(q % cols + r * 9).uniform(0.8, 1.15)
            tip = np.exp(-((dx * 3) ** 2 + ((dy - 0.25) * 4) ** 2))
            c = np.array((0.155, 0.108, 0.066)) * shade[..., None] + np.array((0.12, 0.10, 0.075)) * tip[..., None]
            rgb = np.where(m[..., None], c, rgb)
            best = np.maximum(best, m)
    return np.maximum(rgb, np.array((0.03, 0.02, 0.012)))


def atlas(pine, firs, shrub, wood, out, seed=9):
    P, _ = sprites(pine, firs)
    S, G = leaves(shrub)
    rng = np.random.default_rng(seed)
    plates = {k: sage(k, S, rng) for k in ("sageA", "sageB", "sageC")}
    plates["mound"] = mound([Painted(plates[k], 0.36) for k in ("sageA", "sageB", "sageC")], rng)
    for k in ("lupine", "paintbrush", "yarrow", "arnica", "gentian", "fireweed", "timothy", "berry"):
        plates[k] = flower(k, G, rng)
    for k in ("needles", "sticks"):
        plates[k] = litter(k, P, rng)
    col, al = np.zeros((SIZE, SIZE, 3), "f4"), np.zeros((SIZE, SIZE), "f4")
    nor, op = np.zeros((SIZE, SIZE, 2), "f4"), np.ones((SIZE, SIZE), "f4")
    for k, (x, y, w, h, _) in CELLS.items():
        s = np.s_[y : y + h, x : x + w]
        if k == "cone":
            col[s], al[s] = cone(rng), 1
            continue
        if k == "wood":
            strip = bark(wood, "snag", rng)[0][:432, PAD:-PAD]
            col[s] = np.stack([np.asarray(Image.fromarray(strip[..., i].astype("f4")).resize((w, h), Image.LANCZOS)) for i in range(3)], -1) * (1.0, 0.98, 0.95)
            al[s] = 1
            continue
        r, a, n, o = plates[k].done()
        m = np.zeros_like(a)
        m[3:-1, 4:-4] = 1
        r, n, o = dilate(r, a * m, n, o)
        col[s], al[s], nor[s], op[s] = r, a * m, n, o
    q = lambda z: (np.clip(z, 0, 1) * 255 + 0.5).astype("u1")
    # The surface map is small and only the openness and a soft normal matter at this size.
    Image.fromarray(np.dstack([q(srgb(col)), q(al)])).save(f"{out}/ground_color.png")
    Image.fromarray(np.dstack([q(nor[..., 0] * 0.5 + 0.5), q(-nor[..., 1] * 0.5 + 0.5), q(op)])).save(f"{out}/ground_surface.png")


def card(m, cell, root, d, length, roll, wide=1.0, segs=2, droop=0.0, ao=(0.5, 1.0), flex=1.0, soft=0.7, centre=(0, 0, 0), lay=False, ph=0.0):
    """One picture on a bent strip from `root` along d; see Tree.card()."""
    x, y, w, h, px = CELLS[cell]
    L, W = length, length * w / h * wide
    d = unit(np.asarray(d, "f8"))
    side = unit(np.cross(d, UP) + np.array([1e-6, 0, 0]))
    nor = np.cross(side, d)
    c, q = np.cos(roll), np.sin(roll)
    side, nor = side * c + nor * q, nor * c - side * q
    t = np.linspace(0, 1, segs + 1)
    run = np.asarray(root, "f8") + d * (t * L)[:, None]
    run[:, 2] += droop * L * t**2
    p = np.concatenate([run - side * W / 2, run + side * W / 2])
    out = unit(p - np.asarray(centre, "f8"))
    face = nor * np.sign(nor[2] + 1e-6)
    n = unit(out * soft + face * (1 - soft)) if not lay else np.broadcast_to(UP, p.shape)
    u = np.r_[np.full(segs + 1, x + 1.5), np.full(segs + 1, x + w - 1.5)] / SIZE
    v = 1 - (y + h - 1.5 - np.r_[t, t] * (h - 3)) / SIZE
    a = np.r_[t, t]
    f = np.stack([ao[0] + (ao[1] - ao[0]) * a**0.8, flex * a, np.full_like(a, ph), np.zeros_like(a)], -1)
    i, k = np.arange(segs), segs + 1
    m.add(p, n, np.c_[u, v], f, np.r_[np.c_[i, i + k, i + k + 1], np.c_[i, i + k + 1, i + 1]])


def bush(seed, n0=52, n1=16):
    """A sagebrush, one unit high and about 1.35 wide."""
    rng = np.random.default_rng(seed)
    lods = [Mesh(), Mesh()]
    for lod, n in enumerate((n0, n1)):
        for i in range(n):
            t = (i + 0.5) / n
            el = np.arcsin(np.clip(0.02 + 0.96 * t, 0, 1)) + rng.normal(0, 0.10)
            az = i * 2.39996 + rng.normal(0, 0.3)
            d = np.array([np.cos(az) * np.cos(el), np.sin(az) * np.cos(el), np.sin(el)])
            reach = (0.70 + 0.28 * np.sin(el)) * rng.uniform(0.70, 1.06)
            ln = 0.50 if lod == 0 else 0.76
            root = d * max(reach - ln * 0.93, 0.02) * (1, 1, 0.8)
            cell = ("sageA", "sageB", "sageC")[rng.integers(0, 3)]
            up = unit(d + UP * 0.35)
            card(lods[lod], cell, root, up, ln, rng.uniform(-1.1, 1.1), 1.1 if lod == 0 else 1.3, 2 if lod == 0 else 1, 0.0, (0.28 + 0.25 * np.sin(el), 0.8 + 0.2 * np.sin(el)), 0.35, 0.8, (0, 0, -0.15), ph=rng.random())
    return lods


def log(seed, length, r0, r1):
    """A fallen trunk along x, its underside on the ground, with stubs of branches."""
    rng = np.random.default_rng(seed)
    x, y, w, h, _ = CELLS["wood"]
    lods = [Mesh(), Mesh()]
    bow = rng.normal(0, 0.12)
    for m, (sides, segs) in zip(lods, ((9, 7), (5, 3))):
        t, a = np.linspace(0, 1, segs + 1), np.linspace(0, 2 * np.pi, sides + 1)
        r = r0 + (r1 - r0) * t
        c = np.stack([(t - 0.5) * length, bow * np.sin(t * np.pi), r * 0.86], -1)
        ring = np.stack([0 * a, np.cos(a), np.sin(a)], -1)
        p = c[:, None] + ring[None] * r[:, None, None]
        # The picture is two metres long: laid end to end, every other one turned round.
        v = np.abs((t * length / 2 + 1) % 2 - 1)
        uv = np.stack(np.broadcast_arrays((x + 1 + (w - 2) * a[None] / (2 * np.pi)) / SIZE, (1 - (y + 2 + (h - 4) * v) / SIZE)[:, None]), -1)
        f = np.stack(np.broadcast_arrays(0.42 + 0.58 * np.clip(p[..., 2] / r0 / 1.5, 0, 1), 0.0, 0.0, 1.0), -1)
        i, j = np.meshgrid(np.arange(segs), np.arange(sides), indexing="ij")
        q = (i * (sides + 1) + j).ravel()
        k = sides + 1
        m.add(p.reshape(-1, 3), np.broadcast_to(ring, p.shape).reshape(-1, 3), uv.reshape(-1, 2), f.reshape(-1, 4), np.r_[np.c_[q, q + 1, q + k + 1], np.c_[q, q + k + 1, q + k]])
        # The broken ends.
        for e in (0, segs):
            n = np.array([1.0 if e else -1.0, 0, 0])
            rim = np.r_[p[e, :-1], [c[e] + n * r[e] * 0.25]]
            o = np.arange(sides)
            tri = np.c_[np.full(sides, sides), o, (o + 1) % sides]
            uv2 = np.c_[(x + w / 2 + rim[:, 1] * 60) / SIZE, np.full(sides + 1, 1 - (y + 40) / SIZE)]
            m.add(rim, np.broadcast_to(n * 0.8 + UP * 0.2, rim.shape), uv2, np.tile([0.62, 0, 0, 1.0], (sides + 1, 1)), tri if e else tri[:, ::-1])
    for i in range(9):
        t = rng.uniform(0.25, 0.97)
        a = rng.uniform(0.1, np.pi - 0.1)
        rr = r0 + (r1 - r0) * t
        d = np.array([rng.uniform(0.2, 0.7), np.cos(a), np.sin(a)])
        root = np.array([(t - 0.5) * length, bow * np.sin(t * np.pi) + np.cos(a) * rr * 0.7, rr * 0.86 + np.sin(a) * rr * 0.7])
        ln, u = rng.uniform(0.15, 0.6), unit(d)
        s1 = unit(np.cross(u, UP + 0.01)) * 0.013
        s2 = np.cross(u, unit(s1)) * 0.013
        p = np.array([root + s1, root - s1 * 0.5 + s2, root - s1 * 0.5 - s2, root + u * ln])
        n = unit(np.array([s1, s2 - s1 * 0.5, -s2 - s1 * 0.5, u * 0.01]))
        uv = np.array([[x + 20, y + 20], [x + 60, y + 20], [x + 100, y + 20], [x + 60, y + 90]]) / SIZE
        uv[:, 1] = 1 - uv[:, 1]
        lods[0].add(p, n, uv, np.tile([0.85, 0, 0, 1.0], (4, 1)), np.array([[0, 1, 3], [1, 2, 3], [2, 0, 3]]))
    return lods


def meshes():
    """name -> (levels, height, radius)"""
    out = {"sage_0": (bush(3), 1.0, 0.68), "sage_1": (bush(8, 46, 14), 1.0, 0.68)}
    far = Mesh()
    for a in (0.3, 0.3 + np.pi / 2):
        x, y, w, h, px = CELLS["mound"]
        d = np.array([np.cos(a), np.sin(a), 0]) * w / h * 0.5 * 1.08
        p = np.array([-d, d, -d + UP, d + UP]) * 1.08
        n = unit(p + np.array([0, 0, 0.1]))
        uv = np.array([[x + 2, y + h - 2], [x + w - 2, y + h - 2], [x + 2, y + 2], [x + w - 2, y + 2]]) / SIZE
        uv[:, 1] = 1 - uv[:, 1]
        far.add(p, n, uv, np.array([[0.5, 0, 0, 0], [0.5, 0, 0, 0], [1, 0.2, 0, 0], [1, 0.2, 0, 0]]), np.array([[0, 1, 3], [0, 3, 2]]))
    out["sage_far"] = ([far], 1.0, 0.68)
    # Flowers and undergrowth: crossed cards whose picture the shader picks; u and v run 0-1 over the cell.
    herb = Mesh()
    for a in (0.2, 0.2 + np.pi / 3, 0.2 + 2 * np.pi / 3):
        d = np.array([np.cos(a), np.sin(a), 0]) * 0.5
        for s in (0,):
            p = np.array([-d, d, -d + UP * 0.5, d + UP * 0.5, -d + UP, d + UP])
            n = unit(p * (0.5, 0.5, 0.4) + UP * 0.6)
            uv = np.array([[0, 0], [1, 0], [0, 0.5], [1, 0.5], [0, 1], [1, 1]], "f8")
            f = np.array([[0.45, 0, 0, 0], [0.45, 0, 0, 0], [0.85, 0.3, 0, 0], [0.85, 0.3, 0, 0], [1, 1, 0, 0], [1, 1, 0, 0]])
            herb.add(p, n, uv, f, np.array([[0, 1, 3], [0, 3, 2], [2, 3, 5], [2, 5, 4]]))
    out["herb"] = ([herb], 1.0, 0.5)
    for k in ("needles", "sticks"):
        m = Mesh()
        card(m, k, (0, -0.30, 0.012), (0, 1, 0.02), 0.6, 0.06, 1.0, 3, 0.02, (0.9, 1.0), 0.0, lay=True)
        out[k] = ([m], 0.05, 0.3)
    out["log_0"] = (log(4, 7.5, 0.115, 0.05), 0.25, 3.75)
    out["log_1"] = (log(6, 4.2, 0.095, 0.06), 0.2, 2.1)
    # A cone on its side: 4 cm long, slightly egg-shaped.
    m = Mesh()
    x, y, w, h, _ = CELLS["cone"]
    t, a = np.linspace(0, 1, 5), np.linspace(0, 2 * np.pi, 8)
    r = np.array([0.35, 0.95, 1.0, 0.68, 0.12]) * 0.0135
    ring = np.stack([np.cos(a), 0 * a, np.sin(a)], -1)
    p = ring[None] * r[:, None, None] + np.array([0, 1, 0]) * ((t - 0.5) * 0.042)[:, None, None] + np.array([0, 0, 0.012])
    n = np.broadcast_to(ring, p.shape)
    uv = np.stack(np.broadcast_arrays((x + 1 + (w - 2) * a[None] / (2 * np.pi)) / SIZE, (1 - (y + h - 1 - (h - 2) * t) / SIZE)[:, None]), -1)
    i, j = np.meshgrid(np.arange(4), np.arange(7), indexing="ij")
    q = (i * 8 + j).ravel()
    f = np.stack(np.broadcast_arrays(0.45 + 0.55 * (p[..., 2] / 0.026), 0.0, 0.0, 1.0), -1)
    m.add(p.reshape(-1, 3), n.reshape(-1, 3), uv.reshape(-1, 2), f.reshape(-1, 4), np.r_[np.c_[q, q + 9, q + 1], np.c_[q, q + 8, q + 9]])
    out["cone"] = ([m], 0.026, 0.02)
    return out


ROCKS = [("namaqualand_boulder_05", "LOD2", (0.205, 0.182, 0.155)), ("namaqualand_boulder_03", "LOD3", (0.180, 0.160, 0.140))]


def rocks(src, out, link):
    """Thin the scans to two levels each; their textures become the left and right half of one picture."""
    import bpy

    col, nor = np.zeros((512, 1024, 3), "f4"), np.zeros((512, 1024, 3), "f4")
    made = []
    for i, (name, lod, mean) in enumerate(ROCKS):
        with bpy.data.libraries.load(f"{src}/{name}/{name}.blend") as (a, b):
            b.objects = [o for o in a.objects if o.endswith(lod)]
        o = b.objects[0]
        for level, tris in enumerate((620, 130)):
            c = o.copy()
            c.data = o.data.copy()
            link(c)
            d = c.modifiers.new("thin", "DECIMATE")
            d.ratio = min(1.0, tris / sum(len(p.vertices) - 2 for p in c.data.polygons))
            d.use_collapse_triangulate = True
            me = bpy.data.meshes.new_from_object(c.evaluated_get(bpy.context.evaluated_depsgraph_get()))
            v = np.empty(len(me.vertices) * 3, "f4")
            me.vertices.foreach_get("co", v)
            v = v.reshape(-1, 3) * np.array(c.scale)
            tri = np.array([p.vertices[:] for p in me.polygons])
            uv = np.empty(len(me.loops) * 2, "f4")
            me.uv_layers[0].data.foreach_get("uv", uv)
            uv = uv.reshape(-1, 2)
            loop = np.array([p.loop_indices[:] for p in me.polygons])
            n = np.empty(len(me.vertices) * 3, "f4")
            me.vertices.foreach_get("normal", n)
            n = n.reshape(-1, 3)
            # Unit size across, resting on the ground a little sunk in.
            lo, hi = v.min(0), v.max(0)
            v = (v - [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]]) / max(hi[0] - lo[0], hi[1] - lo[1])
            uv = np.c_[(np.clip(uv[:, 0], 0, 1) + i) / 2, np.clip(uv[:, 1], 0, 1)]
            keys, inv = np.unique(np.c_[tri.ravel(), np.round(uv[loop.ravel()] * 2048).astype(int)], axis=0, return_inverse=True)
            src_uv = np.empty((len(keys), 2))
            src_uv[inv] = uv[loop.ravel()]
            p, nn = v[keys[:, 0]], n[keys[:, 0]]
            ao = np.clip(0.45 + p[:, 2] / v[:, 2].max() * 0.7 + nn[:, 2] * 0.15, 0.3, 1)
            f = np.c_[ao, np.zeros((len(p), 2)), np.ones(len(p))]
            made.append((f"rock_{i}_lod{level}", (p, nn, src_uv, f, inv.reshape(-1, 3)), {"height": float(v[:, 2].max()), "radius": 0.5}))
            bpy.data.objects.remove(c)
        t = f"{src}/{name}/textures/{name}"
        c = np.asarray(Image.open(t + "_diff_1k.jpg").convert("RGB").resize((512, 512), Image.LANCZOS)).astype("f4") / 255
        c = lin(c)
        l = c @ np.array([0.2126, 0.7152, 0.0722], "f4")
        m = np.array(mean, "f4")
        grey = (l / l.mean())[..., None] * m
        c = grey * 0.62 + c / c.mean((0, 1)) * m * 0.38
        col[:, i * 512 : i * 512 + 512] = c
        im = bpy.data.images.load(t + "_nor_gl_1k.exr")
        im.colorspace_settings.name = "Non-Color"
        px = np.empty(im.size[0] * im.size[1] * im.channels, "f4")
        im.pixels.foreach_get(px)
        px = px.reshape(im.size[1], im.size[0], im.channels)[::-1, :, :3]
        px = px.reshape(512, im.size[1] // 512, 512, im.size[0] // 512, 3).mean((1, 3))
        nor[:, i * 512 : i * 512 + 512] = px
    q = lambda z: (np.clip(z, 0, 1) * 255 + 0.5).astype("u1")
    Image.fromarray(q(srgb(col))).save(f"{out}/rock_color.png")
    Image.fromarray(q(nor)).save(f"{out}/rock_normal.png")
    return made


if __name__ == "__main__":
    import sys

    atlas(*sys.argv[1:6])
