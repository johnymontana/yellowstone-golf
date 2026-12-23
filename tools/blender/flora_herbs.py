"""
Plants of particular places: wet meadow, the rims of hot springs, the beach, what still flowers in September, and
the leaves under an aspen.
All of it is painted by code; `atlas()` writes a picture of 1024 x 512 px that is loaded only where a hole asks for it.
Called by flora.py. The cells are listed again in src/render/meadow.ts.
"""
import numpy as np
from flora_atlas import curve, dilate, srgb
from flora_ground import Plate
from PIL import Image

W, H = 1024, 512
# x, y, width, height in atlas pixels, and pixels per metre
CELLS = {
    "sedge": (0, 0, 256, 384, 560),
    "elephant": (256, 0, 128, 384, 900),
    "rye": (384, 0, 256, 384, 350),
    "rabbit": (640, 0, 256, 256, 420),
    "aster": (896, 0, 128, 256, 680),
    "monkey": (640, 256, 256, 256, 900),
    "panic": (896, 256, 128, 128, 800),
    "leaves": (0, 384, 512, 128, 213),
    "bistort": (512, 384, 128, 128, 290),
}
GREEN = np.array((0.092, 0.128, 0.040))
STRAW = np.array((0.300, 0.245, 0.140))


def on(path, q):
    """The point at a broken index of a path, and the direction there."""
    i = min(int(q), len(path) - 2)
    d = path[i + 1] - path[i]
    return path[i] + d * (q - i), np.arctan2(d[0], d[1])


def blades(c, rng, n, root, fan, long, thick, colour, droop=(0.4, 1.6)):
    """Leaves of a grass or sedge from one root, the ones behind darker."""
    for i in range(n):
        z = i / n
        a = rng.normal(0, fan)
        b = curve((rng.normal(0, root), 0), a * 0.6, c.tall * rng.uniform(*long), a * rng.uniform(*droop), 11, wide=c.wide)
        c.stem(b, thick, thick * 0.25, colour(rng) * (0.62 + 0.5 * z), rng, 0.55 + 0.45 * z)


def daisy(c, p, size, tilt, rays, petal, eye, rng):
    for a in np.linspace(-np.pi, np.pi, rays + 1)[:-1] + rng.uniform(0, 0.3):
        x, y = np.sin(a), np.cos(a) * tilt
        c.petal(p + (x * size * 0.15, y * size * 0.15), np.arctan2(x, y), size * np.hypot(x, y), size * 0.26, np.array(petal) * (1.0 if y > 0 else 0.84), rng, tip=0.6)
    for _ in range(14):
        c.petal(p + rng.normal(0, size * 0.11, 2) * (1, tilt) - (0, size * 0.05), 0, size * 0.13, size * 0.13, np.array(eye) * rng.uniform(0.7, 1.2), rng)


def sedge(c, rng):
    # Beaked sedge: stiff leaves that stand up, and on some stems a few upright cylinders of green turning brown.
    leaf = lambda r: GREEN * (1.0, 1.02, 0.95) * r.uniform(0.8, 1.2) + STRAW * 0.30 * (r.random() < 0.22)
    blades(c, rng, 96, 0.085, 0.24, (0.34, 0.86), 0.0028, leaf, (0.1, 1.5))
    for _ in range(7):
        a = rng.normal(0, 0.12)
        b = curve((rng.normal(0, 0.09), 0), a, c.tall * rng.uniform(0.66, 0.92), a, 14, wide=c.wide * 0.9)
        c.stem(b, 0.0014, 0.0010, GREEN * 0.9, rng, 1)
        for q in (8.3, 9.9, 11.6):
            for k in np.linspace(0, 1.15, 15):
                p, d = on(b, q + k)
                for s in (-1, 1):
                    c.petal(p, d + s * 0.55, 0.0095, 0.0042, np.array((0.165, 0.128, 0.048)) * rng.uniform(0.7, 1.25), rng)


def elephant(c, rng):
    # Elephant's head: a spike of small pink heads, each with its trunk curled up, over leaves cut like a fern.
    for k in range(3):
        st = curve((0.010 * (k - 1), 0), (k - 1) * 0.10 + rng.normal(0, 0.02), c.tall * (0.97 if k == 1 else rng.uniform(0.60, 0.80)), (1 - k) * 0.06, 18, wide=c.wide * 0.6)
        c.stem(st, 0.0026, 0.0016, (0.115, 0.052, 0.045), rng, 0.8)
        for q in np.linspace(0.3, 7.5, 9):
            p, _ = on(st, q)
            s = rng.choice([-1, 1])
            b = curve(p, s * rng.uniform(0.6, 1.0), 0.072 * (1.15 - q * 0.08), s * 0.4, 11, wide=c.wide * 0.95)
            c.stem(b, 0.0009, 0.0006, GREEN, rng, 0.7)
            for i in range(1, 11):
                for r in (-1, 1):
                    c.petal(b[i], s * 0.8 + r * 0.9, 0.013 * (1.15 - i * 0.07), 0.0042, GREEN * (0.9, 0.95, 1.1) * rng.uniform(0.85, 1.25), rng)
        for q in np.linspace(8.5, 16.6, 19):
            p, _ = on(st, q)
            w = 0.0098 * (1.15 - 0.55 * (q - 8.5) / 8.1)
            for s in rng.permutation([-1, 0, 1]):
                pink = np.array((0.35, 0.11, 0.24)) * rng.uniform(0.6, 1.25)
                at = p + (s * w * 0.75, rng.uniform(-0.002, 0.002))
                for ear in (-1, 1):
                    c.petal(at, s * 1.2 + ear * 0.9, w * 0.75, w * 0.62, pink * 0.85, rng, tip=0.6)
                c.stem(curve(at, s * 1.35, w * 1.75, -s * 2.6, 6, wide=c.wide), 0.0011, 0.0005, pink * 1.12, rng, 1)


def bistort(c, rng):
    # Bistort: a thin stem with next to no leaves, and on it a white head like a bottle brush. A meadow holds thousands.
    blades(c, rng, 12, 0.02, 0.30, (0.18, 0.42), 0.0050, lambda r: GREEN * r.uniform(0.9, 1.3))
    for k, x in enumerate((-0.095, -0.03, 0.045, 0.105)):
        a = x * 1.2 + rng.normal(0, 0.03)
        st = curve((x * 0.55, 0), a, c.tall * (0.94, 0.70, 0.86, 0.62)[k], -a * 0.4, 12, wide=c.wide * 0.9)
        c.stem(st, 0.0032, 0.0022, GREEN * (1.0, 0.95, 0.9), rng, 0.9)
        for q in np.linspace(9.6, 11.4, 10):
            p, d = on(st, q)
            w = 0.0085 * np.sin(np.pi * np.clip((q - 9.2) / 2.6, 0.12, 0.93)) ** 0.7
            for s in np.linspace(-1, 1, 4):
                c.petal(p + (s * w * 0.5, rng.normal(0, 0.002)), d + s * 0.7, 0.009, 0.006, np.array((0.62, 0.59, 0.53)) * rng.uniform(0.6, 1.1), rng, tip=0.6)


def rye(c, rng):
    # Wild rye on sand: a few stout tufts, blue green below and straw above, with long ears.
    def leaf(r):
        dry = np.clip(r.normal(0.45, 0.28), 0, 1)
        return (1 - dry) * np.array((0.105, 0.138, 0.080)) + dry * STRAW * 1.05

    blades(c, rng, 62, 0.055, 0.34, (0.35, 0.80), 0.0050, leaf, (0.8, 2.6))
    for _ in range(12):
        a = rng.normal(0, 0.17)
        b = curve((rng.normal(0, 0.05), 0), a, c.tall * rng.uniform(0.74, 0.97), a * 0.9, 16, wide=c.wide * 0.92)
        c.stem(b, 0.0026, 0.0014, STRAW, rng, 1)
        for q in np.linspace(11.6, 14.9, 30):
            p, d = on(b, q)
            c.petal(p, d + rng.normal(0, 0.35), 0.030, 0.0075, STRAW * (1.12, 1.08, 1.0) * rng.uniform(0.75, 1.15), rng)


def rabbit(c, rng):
    # Rabbitbrush: a round broom of grey green stems, golden all over the top when everything else has gone to seed.
    tips = []
    for i in range(62):
        z = i / 62
        a = rng.uniform(-1.05, 1.05)
        reach = c.tall * (0.86 - 0.22 * abs(a)) * rng.uniform(0.72, 1.0)
        b = curve((rng.normal(0, 0.02), 0), a * 0.85, reach, -a * 0.35, 10, wide=c.wide * 0.88)
        c.stem(b, 0.0024, 0.0013, np.array((0.150, 0.165, 0.095)) * (0.55 + 0.55 * z), rng, 0.5 + 0.5 * z)
        for q in np.linspace(3, 9, 8):
            p, d = on(b, q)
            s = rng.choice([-1, 1])
            c.petal(p, d + s * 0.5, 0.036, 0.0040, np.array((0.145, 0.165, 0.092)) * (0.6 + 0.5 * z), rng, tip=0.4)
        tips.append((z, b[-1]))
    for z, p in tips:
        for _ in range(26):
            at = p + rng.normal(0, 1, 2) * (0.021, 0.009)
            c.petal(at, rng.normal(0, 0.7), 0.013, 0.0068, np.array((0.60, 0.385, 0.030)) * (0.62 + 0.5 * z) * rng.uniform(0.75, 1.15), rng, tip=0.6)


def aster(c, rng):
    for k in range(4):
        st = curve((0.004 * (k - 1.5), 0), (k - 1.5) * 0.17 + rng.normal(0, 0.03), c.tall * rng.uniform(0.62, 0.92), (1.5 - k) * 0.06, 13, wide=c.wide * 0.6)
        c.stem(st, 0.0018, 0.0012, (0.10, 0.09, 0.045), rng, 0.8)
        for q in range(1, 10):
            for s in (-1, 1):
                c.petal(st[q], s * rng.uniform(0.6, 1.0), 0.034 * (1.1 - q * 0.06), 0.0068, GREEN * rng.uniform(0.8, 1.15), rng, tip=0.4)
        for s in (-0.9, 0.8, 0):
            b = curve(st[-3], s, 0.045 if s else 0.055, -s * 0.5, 5, wide=c.wide * 0.8)
            c.stem(b, 0.0010, 0.0008, GREEN, rng, 0.9)
            daisy(c, b[-1], 0.0165, rng.uniform(0.45, 0.8), 15, (0.265, 0.180, 0.48), (0.60, 0.36, 0.03), rng)


def monkey(c, rng):
    # Yellow monkey flower: soft leaves in pairs along water, warm water too, with a two-lipped trumpet in the upper ones.
    for k in range(9):
        a = (k - 4) * 0.16 + rng.normal(0, 0.05)
        st = curve(((k - 4) * 0.012, 0), a, c.tall * rng.uniform(0.48, 0.90), -a * 0.3, 10, wide=c.wide * 0.85)
        c.stem(st, 0.0018, 0.0013, GREEN * (1.0, 1.05, 0.9), rng, 0.7)
        for q in np.linspace(1, 8, 7):
            p, d = on(st, q)
            for s in (-1, 1):
                c.petal(p, d + s * rng.uniform(0.9, 1.35), 0.030 * (1.15 - 0.07 * q), 0.020 * (1.15 - 0.07 * q), GREEN * (0.95, 1.12, 0.9) * rng.uniform(0.75, 1.2), rng, tip=0.42)
        for q in (6.4, 7.8, 9.0)[: rng.integers(1, 4)]:
            p, d = on(st, q)
            s = rng.choice([-1, 1])
            o = p + np.array([np.sin(d + s), np.cos(d + s)]) * 0.012
            gold = np.array((0.68, 0.45, 0.012)) * rng.uniform(0.85, 1.08)
            c.petal(p, d + s, 0.017, 0.0072, gold * 0.72, rng, tip=0.8)
            for e, z in ((-0.55, 0.0100), (0.55, 0.0100), (2.2, 0.0125), (3.14, 0.0135), (4.1, 0.0125)):
                c.petal(o, e, z, 0.0098, gold, rng, tip=0.65, blunt=0.35)
            for _ in range(4):
                c.petal(o + rng.normal(0, 0.0016, 2) - (0, 0.003), 0, 0.0016, 0.0016, (0.30, 0.05, 0.02), rng)


def panic(c, rng):
    # Panic grass of warm ground: low rosettes of short broad leaves, reddened by heat and frost.
    for i in range(44):
        z = i / 44
        a = rng.uniform(-1.3, 1.3)
        red = rng.random() < 0.35
        col = np.array((0.215, 0.110, 0.055)) if red else GREEN * (1.15, 1.1, 1.0)
        c.petal((rng.normal(0, 0.012), 0), a, c.tall * rng.uniform(0.35, 0.80) * (1 - 0.18 * abs(a)), 0.0085, col * (0.65 + 0.5 * z), rng, tip=0.3)
    for _ in range(5):
        b = curve((0, 0), rng.normal(0, 0.35), c.tall * rng.uniform(0.7, 0.95), 0.2, 9, wide=c.wide * 0.9)
        c.stem(b, 0.0008, 0.0006, STRAW * 0.9, rng, 1)
        for q in np.linspace(5, 8, 14):
            p, d = on(b, q)
            c.petal(p, d + rng.choice([-1, 1]) * rng.uniform(0.3, 1.0), 0.0085, 0.0030, STRAW * rng.uniform(0.8, 1.1), rng)


def leaves(c, rng):
    # What lies under an aspen in late September, seen from above: gold on top, brown below.
    # Thinner toward the border, so that strips which overlap make one cover without an edge.
    for i in range(260):
        z = i / 260
        x, y = rng.uniform(-0.97, 0.97), rng.uniform(-0.88, 0.88)
        if rng.random() > min((1 - x * x) * 1.6, 1) * min((1 - y * y) * 1.3, 1):
            continue
        fresh = np.array((0.52, 0.33, 0.03)) if rng.random() < 0.25 + 0.6 * z else np.array((0.23, 0.125, 0.045))
        c.petal((x * c.wide, (y * 0.5 + 0.5) * c.tall), rng.uniform(-np.pi, np.pi), 0.044, 0.041, fresh * rng.uniform(0.6, 1.15), rng, tip=0.45)


def atlas(out, seed=31):
    col, al = np.zeros((H, W, 3), "f4"), np.zeros((H, W), "f4")
    for i, (k, (x, y, w, h, _)) in enumerate(CELLS.items()):
        c = Plate(k, CELLS)
        globals()[k](c, np.random.default_rng(seed + i))
        rgb, a, n, o = c.done()
        m = np.zeros_like(a)
        m[3:-1, 4:-4] = 1
        s = np.s_[y : y + h, x : x + w]
        col[s], al[s] = dilate(rgb, a * m, n, o)[0], a * m
    q = lambda z: (np.clip(z, 0, 1) * 255 + 0.5).astype("u1")
    Image.fromarray(q(srgb(col))).save(f"{out}/herbs_rgb.png")
    Image.fromarray(q(al)).save(f"{out}/herbs_alpha.png")
