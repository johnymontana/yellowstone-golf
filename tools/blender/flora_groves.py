"""
Aspens, willows and what a fire leaves: an atlas of its own and the meshes that use it, so that only holes with such
plants load them. Everything here is numpy, painted without photographs but for the grey wood, which is the bark
photo of flora_atlas.py. Called by flora.py.

Layout of the 2048 px atlas (CELLS, in pixels from the top left): three strips over the full height, then 4 columns of
branches. Leaves are painted green whatever the season; the game gives them the colour of the hole's date. The second
map holds the normal in RG and a number for every leaf in B, by which each trembles on its own.
"""
import numpy as np
from flora_atlas import PX, SIZE, SS, Canvas, curve, dilate, srgb
from flora_atlas import bark as photo_bark
from flora_trees import UP, Mesh, Tree, unit
from PIL import Image
from scipy import ndimage as nd

PAD = 16
BARK = {"aspen": (0, 192), "silver": (192, 384), "char": (384, 576)}
CELLS = {}
for _i, _k in enumerate(["aspA", "aspB", "aspC", "aspTip"]):
    CELLS[_k] = (576 + 368 * _i, 0, 368, 800)
for _i, _k in enumerate(["wilA", "wilB", "wilC", "aspD"]):
    CELLS[_k] = (576 + 368 * _i, 800, 368, 624)
for _i, _k in enumerate(["burA", "burB", "burC", "wilD"]):
    CELLS[_k] = (576 + 368 * _i, 1424, 368, 624)
SILVER = np.array((0.300, 0.288, 0.268), "f4")


# ---------------------------------------------------------------- branches
class Leafy(Canvas):
    """The painter of flora_atlas.py with leaves; `open` holds the number of the leaf instead of its openness."""

    def __init__(self, cell):
        _, _, w, h = CELLS[cell]
        self.w, self.h = w * SS, h * SS
        self.k = PX * SS
        self.rgb, self.n = np.zeros((self.h, self.w, 3), "f4"), np.zeros((self.h, self.w, 2), "f4")
        self.a, self.open = np.zeros((self.h, self.w), "f4"), np.zeros((self.h, self.w), "f4")

    def leaf(self, at, ang, long, shape, turn, col, number):
        """One leaf from its stalk at `at` along `ang`. turn: how far it is rolled away, -1 to 1; its far half is darker."""
        o, k = self.px(at), self.k
        m = long * k * 1.05 + 2
        x0, y0 = max(int(o[0] - m), 0), max(int(o[1] - m), 0)
        x1, y1 = min(int(o[0] + m) + 1, self.w), min(int(o[1] + m) + 1, self.h)
        if x1 - x0 < 3 or y1 - y0 < 3:
            return
        yy, xx = np.mgrid[y0:y1, x0:x1].astype("f4")
        ex, ey = (xx + 0.5 - o[0]) / (long * k), (yy + 0.5 - o[1]) / (long * k)
        s, c = np.sin(ang), np.cos(ang)
        v, u = ex * s - ey * c, ex * c + ey * s
        narrow = max(1 - abs(turn) * 0.72, 0.2)
        t = np.clip(v, 0, 1)
        if shape == "aspen":  # nearly round, with a short tip and a flat base
            half = 0.50 * np.clip(np.sin(np.pi * t**0.70), 0, 1) ** 0.62 * (1 - 0.16 * smooth(0.72, 1.0, t)) * (1 + 0.02 * np.sin(t * 60))
        else:
            half = 0.125 * np.clip(np.sin(np.pi * t**0.8), 0, 1) ** 0.8
        half = half * narrow
        px = 1 / (long * k)
        a = np.clip((half - np.abs(u)) / px + 0.5, 0, 1) * ((v > 0) & (v < 1))
        q = np.clip(u / np.maximum(half, 1e-3), -1, 1)
        vein = np.exp(-((u / (0.018 + px * 0.4)) ** 2)) * 0.35
        if shape == "aspen":
            vein = vein + 0.10 * np.clip(np.cos((np.abs(u) / narrow * 1.25 - v) * 38), 0.55, 1) * (np.abs(q) < 0.9)
        light = 0.90 + 0.16 * q * np.sign(turn + 1e-6) - 0.18 * np.abs(q) ** 3 + vein
        rgb = col * light[..., None]
        side = np.array([np.cos(ang), np.sin(ang)], "f4")
        n = side * (turn * 0.75 + 0.25 * q[..., None])
        self.blend(y0, x0, rgb, a, np.broadcast_to(n, (*a.shape, 2)), number, shade=0.30)

    def blend(self, y0, x0, rgb, a, n, op, shade=0.42):
        h, w = a.shape
        s = np.s_[y0 : y0 + h, x0 : x0 + w]
        halo = nd.gaussian_filter(a, 2.6 * SS)
        self.rgb[s] *= (1 - shade * np.clip(halo * 1.3, 0, 1))[..., None]
        k = a[..., None]
        self.rgb[s] = self.rgb[s] * (1 - k) + rgb * k
        self.n[s] = self.n[s] * (1 - k) + n * k
        self.open[s] = np.where(a > 0.5, op, self.open[s])
        self.a[s] = self.a[s] * (1 - a) + a

    def done(self):
        # A number must not be averaged with its neighbour's: take the one in the middle.
        rgb, a, n, _ = super().done()
        return rgb, a, n, self.open[SS // 2 :: SS, SS // 2 :: SS]


smooth = lambda e0, e1, v: (lambda t: t * t * (3 - 2 * t))(np.clip((v - e0) / (e1 - e0), 0, 1))
TWIG = {"aspen": (0.150, 0.135, 0.100), "willow": (0.130, 0.090, 0.050)}
GREEN = {"aspen": np.array((0.062, 0.135, 0.030), "f4"), "willow": np.array((0.090, 0.135, 0.062), "f4")}


def foliage(c, shoot, kind, rng, start, gap, long, z):
    """Leaves along a shoot, on long flat stalks: an aspen's hang to all sides, a willow's point forward."""
    L = np.r_[0, np.cumsum(np.hypot(*np.diff(shoot, axis=0).T))]
    s, side = start * L[-1], 1
    while s < L[-1] + gap * 0.5:
        at = np.array([np.interp(s, L, shoot[:, i]) for i in (0, 1)])
        i = min(np.searchsorted(L, s, "right") - 1, len(shoot) - 2)
        d = shoot[max(i, 0) + 1] - shoot[max(i, 0)]
        ang = np.arctan2(d[0], d[1])
        side = -side
        if kind == "aspen":
            stalk = rng.uniform(0.012, 0.040)
            a = ang + side * rng.uniform(0.3, 1.5) + rng.normal(0, 0.35)
            p = at + np.array([np.sin(a), np.cos(a)]) * stalk
            c.stem([at, p], 0.0010, 0.0008, (0.16, 0.17, 0.07), rng, 0.0)
            a += rng.normal(0, 0.5)
        else:
            a, p = ang + side * rng.uniform(0.2, 0.75), at
        # Undersides are paler and duller.
        back = rng.random() < (0.22 if kind == "aspen" else 0.35)
        col = GREEN[kind] * (0.62 + 0.55 * z) * rng.uniform(0.80, 1.22) * np.array([rng.uniform(0.9, 1.12), 1, rng.uniform(0.85, 1.15)])
        if back:
            col = col * 1.25 + 0.022
        c.leaf(p, a, long * rng.uniform(0.72, 1.15), kind, float(np.clip(rng.normal(0, 0.45), -0.95, 0.95)), col.astype("f4"), rng.uniform(0.06, 1.0))
        s += gap * rng.uniform(0.6, 1.4)


def leafy(cell, kind, length, rng, n, bare, spread, gap, long, rise=(0.45, 0.95)):
    """A branch with side shoots, painted from the shaded ones at the back to the bright ones in front."""
    c = Leafy(cell)
    ax = curve((0, 0), rng.normal(0, 0.05), length, rng.normal(0, 0.22), 14, 0.32)
    grid = np.linspace(0, 1, len(ax))
    at = lambda t: np.array([np.interp(t, grid, ax[:, 0]), np.interp(t, grid, ax[:, 1])])
    shoots, side = [], 1
    for t in np.linspace(bare, 0.93, n):
        side = -side if rng.random() < 0.85 else side
        ln = float(np.clip(length * spread * (1 - t * 0.72) * rng.uniform(0.55, 1.25), 0.07, 0.5))
        a = side * rng.uniform(*rise)
        sp = curve(at(np.clip(t + rng.normal(0, 0.02), 0, 0.97)), a, ln, -side * rng.uniform(0.1, 0.6), 7, 0.335)
        shoots.append((rng.random(), sp))
        for _ in range(int(ln / 0.11)):
            s2 = rng.choice([-1, 1])
            shoots.append((rng.random(), curve(sp[rng.integers(2, 6)], a + s2 * rng.uniform(0.4, 1.0), ln * rng.uniform(0.3, 0.6), -s2 * 0.3, 5, 0.335)))
    c.stem(ax, 0.0085 if kind == "aspen" else 0.006, 0.0025, TWIG[kind], rng, 0.0)
    for z, sp in sorted(shoots, key=lambda s: s[0]):
        c.stem(sp, 0.0032, 0.0013, TWIG[kind], rng, 0.0)
        foliage(c, sp, kind, rng, 0.12, gap, long, z)
    foliage(c, ax[int(len(ax) * max(bare, 0.35)) :], kind, rng, 0.05, gap, long, 1.0)
    return c


def bare(cell, length, rng, n, burnt):
    """What is left of a branch: few side twigs, snapped, black where it burnt through."""
    c = Leafy(cell)
    ax = curve((0, 0), rng.normal(0, 0.08), length, rng.normal(0, 0.5), 12, 0.32)
    todo, side = [], 1
    for t in np.linspace(0.12, 0.9, n):
        side = -side if rng.random() < 0.75 else side
        ln = length * (1 - 0.7 * t) * rng.uniform(0.10, 0.42)
        b = curve(ax[int(t * 11)], side * rng.uniform(0.6, 1.25), ln, side * rng.uniform(-0.5, 0.3), 7, 0.335)
        todo.append((b, 0.0052 * (1 - 0.4 * t)))
        if rng.random() < 0.6:
            s2 = rng.choice([-1, 1])
            todo.append((curve(b[rng.integers(2, 5)], side * 0.9 + s2 * 0.7, ln * 0.45, 0, 4, 0.335), 0.003))
    for b, r in sorted(todo, key=lambda q: q[1]):
        c.stem(b, r, r * 0.55, SILVER * rng.uniform(0.6, 1.05) * (0.25 if rng.random() < burnt else 1), rng, 0.0)
    c.stem(ax, 0.0125, 0.006, SILVER * 0.95, rng, 0.0)
    return c


# ---------------------------------------------------------------- strips
def wrapped(rng, h, w, sy, sx):
    f = nd.gaussian_filter(rng.normal(size=(h, w)), (sy, sx), mode="wrap")
    return f / f.std()


def slope(h, k):
    """Normal from a height field in pixels, image axes."""
    gx, gy = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / 2, (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / 2
    return np.clip(np.stack([-gx, -gy], -1) * k, -0.9, 0.9)


def aspen_bark(rng, H, w):
    """Chalky cream with a green tinge, fine rows of pores, and black scars like eyes where branches were shed."""
    col = np.ones((H, w, 3), "f4") * np.array((0.560, 0.545, 0.440), "f4")
    col *= (1 + 0.07 * wrapped(rng, H, w, 40, 14) + 0.035 * wrapped(rng, H, w, 1.2, 9))[..., None]
    green = np.clip(wrapped(rng, H, w, 90, 26) * 0.5, 0, 1)[..., None]
    col *= 1 - green * np.array((0.24, 0.19, 0.30))
    dark = np.zeros((H, w), "f4")
    bump = np.zeros((H, w), "f4")
    yy, xx = np.mgrid[0:H, 0:w].astype("f4")

    def near(cy, cx, ry, rx):
        rows = np.arange(int(cy - ry), int(cy + ry) + 1)
        dx = (np.arange(w) - cx + w / 2) % w - w / 2
        keep = np.abs(dx) < rx
        ix = np.nonzero(keep)[0]
        return np.ix_(rows % H, ix), (rows - cy)[:, None].astype("f4"), dx[ix][None].astype("f4")

    for _ in range(520):  # pores in short level rows
        s, dy, dx = near(rng.uniform(0, H), rng.uniform(0, w), 3, rng.uniform(4, 20))
        ln = np.abs(dx).max() + 1e-3
        dark[s] = np.maximum(dark[s], rng.uniform(0.15, 0.5) * np.exp(-((dy / 0.9) ** 2)) * (1 - (dx / ln) ** 2))
    for i in range(30):  # eyes: a black lens where a branch was shed, under a brow that hangs down on both sides
        cy, cx = (i + rng.uniform(-0.6, 1.6)) * H / 30, rng.uniform(0, w)
        b = rng.choice([0.4, 0.6, 0.9, 1.3], p=[0.3, 0.3, 0.25, 0.15]) * rng.uniform(0.85, 1.15)
        rx, ry = 13 * b, 5.5 * b * rng.uniform(0.8, 1.5)
        s, dy, dx = near(cy, cx, 34 * b, 34 * b)
        rough = nd.gaussian_filter(rng.normal(size=dy.shape[:1] + dx.shape[1:]), 1.6) * 3.2
        d = np.sqrt((dx / rx) ** 2 + (dy / ry) ** 2)
        lens = smooth(1.15, 0.75, d + 0.22 * rough)
        out = np.abs(dx) / (30 * b)
        brow = np.clip(1.3 - np.abs(dy + 1.3 * ry - 0.42 * np.abs(dx) + rough * 0.8) / (2.4 * b * (1.1 - out).clip(0.05)), 0, 1) * (out < 1)
        dark[s] = np.maximum(dark[s], np.clip(np.maximum(lens * 0.96, brow * 0.85), 0, 1))
        bump[s] += 3.0 * np.exp(-(d**2) * 0.6)
    crack = np.clip(wrapped(rng, H, w, 22, 1.6) - 2.35, 0, 1) * 1.2  # a few upright fissures
    dark = np.clip(np.maximum(dark, crack), 0, 1)
    col = col * (1 - dark[..., None]) + dark[..., None] * np.array((0.030, 0.027, 0.022))
    return col, slope(bump - 2.2 * nd.gaussian_filter(dark, 0.8) + 0.3 * wrapped(rng, H, w, 1.0, 2.2), 0.42)


def silver_wood(photo, rng, H, w):
    """The grey wood of the snags, bleached further, with long checks that wind around the trunk."""
    col, nor, _ = photo
    fit = lambda z: np.stack([np.asarray(Image.fromarray(z[..., i].astype("f4")).resize((w, H), Image.LANCZOS)) for i in range(z.shape[-1])], -1)
    col, nor = fit(col), fit(nor)
    lum = col.mean(-1)
    lum = (lum / nd.gaussian_filter(lum, (60, 30), mode="wrap")).clip(0.3, 1.9)
    base = SILVER * (lum[..., None] ** 0.85) * (1 + 0.10 * wrapped(rng, H, w, 120, 12))[..., None]
    base *= 1 + np.clip(wrapped(rng, H, w, 50, 10), 0, 2)[..., None] * np.array((0.05, 0.02, -0.03))
    crack = np.zeros((H, w), "f4")
    for _ in range(44):
        x, y, n = rng.uniform(0, w), rng.uniform(0, H), int(rng.uniform(90, 700))
        t = np.arange(n)
        # One in-tree twist for all: the grain of a trunk winds one way.
        xs = x + t * 0.035 + np.cumsum(rng.normal(0, 0.10, n))
        wide = rng.uniform(0.5, 1.9) * np.sin(np.pi * (t + 1) / (n + 1)) ** 0.6
        for o in range(-3, 4):
            r = (y + t).astype(int) % H
            c = np.floor(xs + o).astype(int) % w
            crack[r, c] = np.maximum(crack[r, c], np.clip(wide - np.abs(np.floor(xs + o) + 0.5 - xs) + 0.5, 0, 1))
    base = base * (1 - 0.86 * crack[..., None])
    return base, np.clip(nor * 0.8 + slope(-3.0 * nd.gaussian_filter(crack, 0.7), 0.5), -0.9, 0.9)


def char_wood(silver, nor, rng, H, w):
    """Bottom half of the strip: a foot that burnt black, in tongues that end 2 to 3 m up. Top half: burnt all along."""
    h = H // 2
    y = np.linspace(1, 0, h)[:, None]  # 0 at the ground
    tongues = np.zeros(w)
    for k in (1, 2, 3, 5):
        tongues += rng.normal(0, 0.16 / k**0.5) * np.sin(np.arange(w) / w * 2 * np.pi * k + rng.uniform(0, 6))
    lick = 0.50 + tongues[None] + 0.09 * wrapped(rng, h, w, 26, 3)
    low = smooth(0.10, -0.10, y - lick)
    all_ = np.clip(0.86 + 0.22 * wrapped(rng, h, w, 40, 14), 0, 1)
    m = np.concatenate([all_, low])[..., None]
    # Charcoal splits into small blocks that shine a little on their faces.
    cy, cx = np.mgrid[0:H, 0:w]
    gx = np.abs(((cx + 3 * wrapped(rng, H, w, 9, 6)) % (w / 11)) / (w / 11) - 0.5)
    gy = np.abs(((cy + 5 * wrapped(rng, H, w, 7, 9) + (cx * 11 // w) * 17) % 26) / 26 - 0.5)
    seam = np.maximum(smooth(0.36, 0.48, gx), smooth(0.40, 0.49, gy))
    coal = np.array((0.026, 0.025, 0.025), "f4") * (1.25 + 0.5 * wrapped(rng, H, w, 5, 4).clip(-1.5, 2) * 0.6 - 0.8 * seam)[..., None].clip(0.12, 3)
    rust = np.clip(1 - np.abs(m - 0.45) * 3, 0, 1) * 0.45  # scorched brown between black and silver
    col = silver * (1 - m) + coal * m
    col = col * (1 - rust) + silver * np.array((0.52, 0.42, 0.33)) * rust
    return col, nor * (1 - m) + slope(-3.5 * nd.gaussian_filter(seam, 1), 0.5) * m


def atlas(pine_bark, out, seed=9):
    rng = np.random.default_rng(seed)
    col, nor = np.zeros((SIZE, SIZE, 3), "f4"), np.zeros((SIZE, SIZE, 2), "f4")
    al, num = np.zeros((SIZE, SIZE), "f4"), np.zeros((SIZE, SIZE), "f4")
    aspen = dict(gap=0.027, long=0.050)
    willow = dict(gap=0.021, long=0.066, rise=(0.25, 0.7))
    cells = {
        "aspA": leafy("aspA", "aspen", 1.42, rng, 15, 0.22, 0.30, **aspen),
        "aspB": leafy("aspB", "aspen", 1.40, rng, 13, 0.30, 0.34, **aspen),
        "aspC": leafy("aspC", "aspen", 1.42, rng, 17, 0.14, 0.27, **aspen),
        "aspTip": leafy("aspTip", "aspen", 1.40, rng, 22, 0.05, 0.25, **aspen, rise=(0.35, 0.8)),
        "aspD": leafy("aspD", "aspen", 1.06, rng, 12, 0.16, 0.38, **aspen),
        "wilA": leafy("wilA", "willow", 1.10, rng, 15, 0.16, 0.36, **willow),
        "wilB": leafy("wilB", "willow", 1.08, rng, 13, 0.24, 0.40, **willow),
        "wilC": leafy("wilC", "willow", 1.12, rng, 17, 0.10, 0.33, **willow),
        "wilD": leafy("wilD", "willow", 1.06, rng, 19, 0.02, 0.40, **willow),
        "burA": bare("burA", 1.05, rng, 9, 0.15),
        "burB": bare("burB", 1.00, rng, 6, 0.35),
        "burC": bare("burC", 1.08, rng, 13, 0.1),
    }
    for k, c in cells.items():
        x, y, w, h = CELLS[k]
        s = np.s_[y : y + h, x : x + w]
        r, a, n, o = c.done()
        m = np.zeros_like(a)  # a clear frame keeps neighbours apart in the first mip levels
        m[4:-1, 5:-5] = 1
        a = a * m
        r, n, o = dilate(r, a, n, o)
        col[s], al[s], nor[s], num[s] = r, a, n, o
    w = BARK["aspen"][1] - 2 * PAD
    silver = silver_wood(photo_bark(pine_bark, "snag", rng), rng, SIZE, w)
    for k, (c, n) in {"aspen": aspen_bark(rng, SIZE, w), "silver": silver, "char": char_wood(*silver, rng, SIZE, w)}.items():
        x0, x1 = BARK[k]
        wrap = lambda z: np.concatenate([z[:, -PAD:], z, z[:, :PAD]], 1)
        col[:, x0:x1], nor[:, x0:x1], al[:, x0:x1] = wrap(np.clip(c, 0, 1)), wrap(n), 1
    q = lambda z: (np.clip(z, 0, 1) * 255 + 0.5).astype("u1")
    Image.fromarray(np.dstack([q(srgb(col)), q(al)])).save(f"{out}/groves_color.png")
    # +y of the normal is up the image, as in glTF.
    Image.fromarray(np.dstack([q(nor[..., 0] * 0.5 + 0.5), q(-nor[..., 1] * 0.5 + 0.5), q(num)])).save(f"{out}/groves_surface.png")


# ---------------------------------------------------------------- meshes
class Grove(Tree):
    bark, cells, pad = BARK, CELLS, PAD


def aspen(seed, H, R, start, n, foot, lean, wander, keep1=0.5, pitch=(0.35, 0.82)):
    """White stem, bare for half its height; short branches that rise, and a light round crown."""
    t = Grove(seed, H, R, foot, lean, wander)
    t.trunk("aspen", H * 0.97)
    rng = t.rng
    top, z0, az, kept = H * 0.965, H * start, rng.uniform(0, 6), 0.0
    for i in range(n):
        s = min((i + rng.uniform(0.2, 0.8)) / n, 1)
        az += 2.39996 + rng.normal(0, 0.4)
        # Widest above the middle and round at the top: an egg on a pole, with lobes where strong branches carry more.
        lobe = 1 + 0.24 * np.sin(2 * az + 9 * s + seed)
        reach = R * np.sin(np.pi * (0.20 + 0.70 * s)) ** 0.62 * lobe * rng.uniform(0.66, 1.10)
        reach = max(reach, 0.45)
        a = pitch[0] + (pitch[1] - pitch[0]) * s + rng.normal(0, 0.14)
        z = z0 + (top - z0) * s - reach * np.sin(a) * 0.45
        h = np.array([np.cos(az), np.sin(az), 0])
        d = h * np.cos(a) + UP * np.sin(a)
        root = t.axis(z) + h * t.girth(z) * 0.4
        cell = ["aspA", "aspB", "aspC"][rng.integers(0, 3)] if reach > 0.95 else "aspD"
        ao = (0.42 + 0.2 * s, 0.86 + 0.14 * s)
        r0, dr = rng.uniform(0, np.pi), rng.uniform(-0.16, 0.02)
        ln = reach / max(np.cos(a), 0.45)
        t.card(0, cell, root, d, ln, r0, 1.05, 2, dr, ao, crown=0.55)
        t.card(0, ["aspA", "aspB", "aspC"][i % 3] if reach > 0.95 else "aspD", root, d + rng.normal(0, 0.10, 3), ln * rng.uniform(0.8, 1), r0 + np.pi / 2 + rng.normal(0, 0.3), 1.0, 2, dr, ao, crown=0.55)
        kept += keep1
        if kept >= 1:
            kept -= 1
            for k in (0, 1):
                t.card(1, cell, root, d, ln * 1.06, r0 + k * np.pi / 2, 1.0 + 0.62 * (1 - keep1), 1, dr, ao, crown=0.6)
    t.leader("asp", min(1.25, H * 0.17), 1.1)
    for i in range(5):  # a few dead twigs under the crown
        z, az = H * start * rng.uniform(0.55, 1.0), rng.uniform(0, 6.28)
        h = np.array([np.cos(az), np.sin(az), 0])
        t.card(0, "burB", t.axis(z) + h * t.girth(z) * 0.5, h + UP * rng.uniform(-0.1, 0.5), rng.uniform(0.25, 0.7), rng.uniform(0, 3), 0.9, 1, 0, (0.7, 0.8), 0.4, 0.35, 0.86, 1.0)
    return t


def willow(seed, H, R, stems, spread):
    """A thicket: many stems from one root, leaning out, leafy almost to the ground."""
    t = Grove(seed, H, R, 0.02)
    rng = t.rng
    for lod, m in ((0, stems), (1, round(stems * 0.42))):
        for i in range(m):
            az, s = i * 2.39996 + rng.normal(0, 0.2), (i + 0.5) / m
            lean = spread * s**0.6
            h = np.array([np.cos(az), np.sin(az), 0])
            d = h * np.sin(lean) + UP * np.cos(lean)
            foot = h * R * 0.22 * s + UP * -0.05
            ln = H * (1.02 - 0.22 * s) * rng.uniform(0.82, 1.08) / max(np.cos(lean * 0.7), 0.6)
            cell = ["wilA", "wilB", "wilC"][rng.integers(0, 3)]
            r0 = rng.uniform(0, np.pi)
            wide = 1.15 if lod == 0 else 1.7
            for k in (0, 1):
                t.card(lod, cell if k else "wilC", foot, d, ln, r0 + k * np.pi / 2, wide, 2 if lod == 0 else 1, -0.18 * s, (0.30, 1.0), 0.8, 0.6)
    for i in range(round(stems * 0.7)):  # a skirt of low shoots hides the stems
        az = i * 2.39996 + 1.0
        h = np.array([np.cos(az), np.sin(az), 0])
        t.card(0, "wilD", h * R * 0.12, h + UP * rng.uniform(0.35, 0.8), R * rng.uniform(0.75, 1.05), rng.uniform(0, 3), 1.2, 2, -0.1, (0.25, 0.8), 0.7, 0.6)
    return t


def burnt(seed, H, foot, broken, stubs, reach, lean=1.0, wander=0.10, char=3.0, fork=False):
    """A trunk that stood through the fire: black foot, silver bole, and at the top a tip or a splintered break."""
    t = Grove(seed, H, 1.0, foot, lean, wander)
    rng = t.rng
    wide = lambda s: tuple((x + o) / SIZE for x, o in zip(BARK[s], (PAD, -PAD)))
    for lod, (sides, foots, rings) in enumerate(((9, 4, 7), (5, 1, 2))):
        m = t.lods[lod]
        a = np.linspace(0, 2 * np.pi, sides + 1)
        ring = np.stack([np.cos(a), np.sin(a), 0 * a], -1)
        low = np.r_[-0.35, np.linspace(0, char, foots + 1)] if lod == 0 else np.r_[-0.35, char]
        high = np.linspace(char, H, rings + 1)
        shift = rng.uniform(0, 1)
        for strip, z in (("char", low), ("silver", high)):
            r = t.girth(np.maximum(z, 0))
            if broken:
                r = np.maximum(r, foot * 0.42)
            lobes = 1 + 0.20 * np.exp(-np.maximum(z, 0) / (foot * 2.4))[:, None] * np.sin(a * 4 + 1)[None]
            p = t.axis(z)[:, None] + ring[None] * (r[:, None] * lobes)[..., None]
            if strip == "silver" and broken:  # long splinters on one side, a clean break on the other
                tear = np.abs(np.sin(a * 1.5 + rng.uniform(0, 6))) ** 1.5 * foot * rng.uniform(3.5, 7) * (0.55 + 0.45 * np.cos(np.arange(sides + 1) * np.pi))
                tear[-1] = tear[0]
                p[-1, :, 2] += tear
                p[-1, :, :2] += (t.axis(H)[:2] - p[-1, :, :2]) * 0.25
            elif strip == "silver":
                p[-1] = t.axis(H) + ring * 0.004
            u0, u1 = wide(strip)
            # The char strip runs once from the ground to `char`; the silver one repeats every 7.6 m.
            v = np.clip(z / char, 0, 1) * 0.5 * 0.99 if strip == "char" else z / 7.6 + shift
            uv = np.stack(np.broadcast_arrays(u0 + (u1 - u0) * a[None] / (2 * np.pi), v[:, None]), -1)
            ao = np.clip(0.55 + np.maximum(z, 0) / 0.9, 0, 1)
            f = np.stack(np.broadcast_arrays(ao[:, None], np.zeros((1, 1)), np.zeros((1, 1)), np.ones((1, sides + 1))), -1)
            i, j = np.meshgrid(np.arange(len(z) - 1), np.arange(sides), indexing="ij")
            q = (i * (sides + 1) + j).ravel()
            m.add(p.reshape(-1, 3), np.broadcast_to(ring, p.shape).reshape(-1, 3), uv.reshape(-1, 2), f.reshape(-1, 4), np.r_[np.c_[q, q + 1, q + sides + 2], np.c_[q, q + sides + 2, q + sides + 1]])
    for i in range(stubs):
        s = rng.uniform(0, 1)
        z, az = H * (0.22 + 0.74 * s), rng.uniform(0, 6.28)
        el = rng.uniform(-0.35, 0.25) + 0.5 * s
        h = np.array([np.cos(az), np.sin(az), 0])
        d = h * np.cos(el) + UP * np.sin(el)
        ln = reach * rng.uniform(0.3, 1.0) * (1 - 0.5 * s)
        args = (["burA", "burB", "burC"][rng.integers(0, 3)], t.axis(z) + h * t.girth(z) * 0.6, d, ln, rng.uniform(0, np.pi), 0.9)
        t.card(0, *args, 1, rng.uniform(-0.25, 0.05), (0.8, 1.0), 0.4, 0.35, 0.86, 1.0)
        if rng.random() < 0.45:
            t.card(1, *args, 1, 0.0, (0.8, 1.0), 0.4, 0.35, 0.86, 1.0)
    if fork:  # the top has snapped and hangs beside the trunk
        for lod in (0, 1):
            top = t.axis(H * 0.97)
            pole(t.lods[lod], top + [0.05, 0, 0], top + [H * 0.17, H * 0.05, -H * 0.38], foot * 0.45, foot * 0.12, 6 if lod == 0 else 4, wide("silver"), 1)
    return t


def pole(m, a, b, ra, rb, sides, u, rings=1, sag=0.0, wave=0.0, rng=None, v0=0.0, v1=None, ends=True, seg=None, ao=1.0):
    """A round stick between two points, closed at both ends; v runs along it."""
    a, b = np.asarray(a, "f8"), np.asarray(b, "f8")
    d = unit(b - a)
    x = unit(np.cross(d, UP if abs(d[2]) < 0.9 else [1.0, 0, 0]))
    y = np.cross(d, x)
    t = np.linspace(0, 1, rings + 1) if seg is None else np.asarray(seg, "f8")
    an = np.linspace(0, 2 * np.pi, sides + 1)
    ring = np.cos(an)[:, None] * x + np.sin(an)[:, None] * y
    r = ra + (rb - ra) * t
    if wave and rng is not None:
        r = r * (1 + rng.uniform(-wave, wave, len(t)))
    c = a + (b - a) * t[:, None] + y * (sag * np.sin(np.pi * t))[:, None]
    p = c[:, None] + ring[None] * r[:, None, None]
    n = np.broadcast_to(ring, p.shape)
    long = np.linalg.norm(b - a)
    v1 = v0 + long / 7.6 if v1 is None else v1
    uv = np.stack(np.broadcast_arrays(u[0] + (u[1] - u[0]) * an[None] / (2 * np.pi), (v0 + (v1 - v0) * t)[:, None]), -1)
    f = np.zeros(p.shape[:2] + (4,))
    f[..., 0], f[..., 3] = ao, 1
    i, j = np.meshgrid(np.arange(len(t) - 1), np.arange(sides), indexing="ij")
    q = (i * (sides + 1) + j).ravel()
    m.add(p.reshape(-1, 3), n.reshape(-1, 3), uv.reshape(-1, 2), f.reshape(-1, 4), np.r_[np.c_[q, q + 1, q + sides + 2], np.c_[q, q + sides + 2, q + sides + 1]])
    if ends:  # the broken face: raw wood, darker toward the core
        for k, s in ((0, -1), (-1, 1)):
            mid = p[k, :-1].mean(0) + d * s * r[k] * 0.35
            pp = np.vstack([p[k, :-1], mid])
            nn = np.vstack([ring[:-1] * 0.5 + d * s, d * s])
            uu = np.c_[np.r_[u[0] + (u[1] - u[0]) * (0.5 + 0.10 * np.cos(an[:-1])), (u[0] + u[1]) / 2], np.r_[0.02 * np.sin(an[:-1]), 0] + v0]
            ff = np.zeros((sides + 1, 4))
            ff[:, 0], ff[:, 3] = np.r_[np.full(sides, 0.8), 0.35], 1
            w = np.arange(sides)
            m.add(pp, unit(nn), uu, ff, np.c_[w, (w + 1) % sides, np.full(sides, sides)])


class Log:
    """A trunk on the ground, one metre long along x and one metre thick in radius: the game stretches it to measure."""

    H, R = 1.0, 1.0

    def __init__(self, seed, strip, taper, roots=0, stubs=0, bow=0.0, long=60.0, char=False):
        rng = np.random.default_rng(seed)
        self.lods = [Mesh(), Mesh()]
        # Built `long` radii long, so that angles and texture come out right for a usual trunk, then scaled to one.
        u = tuple((x + o) / SIZE for x, o in zip(BARK[strip], (PAD, -PAD)))
        for lod, (sides, rings) in enumerate(((8, 6), (4, 2))):
            m = Mesh()
            v = (0.51, 0.99) if strip == "char" else (rng.uniform(0, 1),) * 2
            v = (v[0], v[1] if strip == "char" else v[0] + 1.5)
            pole(m, [-long / 2, 0, 0], [long / 2, 0, 0], 1.0, taper, sides, u, rings, bow, 0.10 if lod == 0 else 0, rng, *v)
            # The root plate that came out of the ground with it: a flare, and around it roots that broke off short and forked.
            some = roots if lod == 0 else min(roots, 4)
            if some:
                pole(m, [-long / 2 - 0.2, 0, 0], [-long / 2 + 3.4, 0, 0], 1.32, 0.97, sides, u, 1, 0, 0.12, rng)
            for i in range(some):
                a = 2 * np.pi * (i + rng.uniform(-0.4, 0.4)) / some
                out = np.array([0, np.cos(a), np.sin(a)])
                side = np.array([0, -np.sin(a), np.cos(a)])
                hub = out * 0.75 + [-long / 2 + rng.uniform(0.1, 0.7), 0, 0]
                reach, thick = np.clip(rng.gamma(5, 0.26), 0.6, 2.4), rng.uniform(0.22, 0.40)
                knee = hub + (out + side * rng.normal(0, 0.35) - [rng.uniform(-0.1, 0.45), 0, 0]) * reach * 0.6
                pole(m, hub, knee, thick, thick * 0.6, 4 if lod == 0 else 3, u, 1, 0, 0, rng, ends=False, ao=0.75)
                for turn in (-1, 1) if lod == 0 else (0,):
                    tip = knee + (out * rng.uniform(0.3, 1.0) + side * (turn * rng.uniform(0.2, 0.9)) - [rng.uniform(0.0, 0.7), 0, 0]) * reach * 0.55
                    pole(m, knee, tip, thick * (0.56 if turn < 1 else 0.4), 0.05, 3, u, 1, 0, 0, rng, ends=False, ao=0.85)
            for i in range(stubs if lod == 0 else stubs // 3):  # broken branches; those below lie in the ground
                x, a = long * rng.uniform(-0.20, 0.46), rng.uniform(-0.3, np.pi + 0.3)
                d = np.array([rng.uniform(0.5, 1.6), np.cos(a), np.sin(a)])
                r = 1 + (taper - 1) * (x / long + 0.5)
                pole(m, [x, 0, 0], np.array([x, 0, 0]) + unit(d) * (r + rng.gamma(1.6, 0.9)), 0.20, 0.09, 4 if lod == 0 else 3, u, 1, 0, 0, rng, ends=False)
            p, n, uv, f, tri = m.arrays()
            self.lods[lod].add(p / [long, 1, 1], n, uv, f, tri)


def all_groves():
    return {
        # closed grove, open-grown, crooked, a young one
        "aspen_0": aspen(51, 13.5, 1.55, 0.50, 66, 0.120, 1.2, 0.18),
        "aspen_1": aspen(52, 10.5, 1.95, 0.30, 76, 0.125, 1.5, 0.16, pitch=(0.15, 0.80)),
        "aspen_2": aspen(53, 12.0, 1.70, 0.42, 66, 0.115, 4.0, 0.42),
        "aspen_3": aspen(54, 4.6, 0.85, 0.14, 40, 0.036, 2.0, 0.06, pitch=(0.45, 0.95)),
        "willow_0": willow(61, 2.1, 1.30, 24, 0.95),
        "willow_1": willow(62, 3.0, 1.35, 20, 0.70),
        "burnt_0": burnt(71, 15.0, 0.135, False, 16, 0.55),
        "burnt_1": burnt(72, 10.0, 0.150, True, 7, 0.45, 2.0),
        "burnt_2": burnt(73, 14.0, 0.120, False, 54, 1.0, 1.4, 0.16),
        "burnt_3": burnt(74, 7.5, 0.140, True, 9, 0.6, 7.0, 0.2, 2.4, True),
        "burnt_4": burnt(75, 2.6, 0.165, True, 2, 0.3, 3.0, 0.05, 1.7),
        "log_0": Log(81, "silver", 0.34, roots=13, stubs=9, bow=0.5),
        "log_1": Log(82, "silver", 0.45, stubs=9, bow=-0.4),
        "log_2": Log(83, "char", 0.62, stubs=3, long=34.0),
        "log_3": Log(84, "silver", 0.55, roots=12, stubs=1, bow=0.9, long=26.0),
    }
