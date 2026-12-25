"""What grows on a hole and what lies dead on it. bake.py calls this for everything that goes into trees.bin.

The laser gives every tree a place, a height and a crown; what kind it is, is read from its shape, from the photo and
from the design:
  aspens     [{poly, share, per_ha?}]    the greenest crowns inside become aspens; per_ha plants more where there are too few
  willows    [{poly, per_ha}]            shrubs, thickest where the ground is low and green
  burnt      [{poly, standing, down, young?}]  per hectare: fire-killed trunks. The survey's own come first: bare trunks that
                                         the laser met, and fallen ones that the photo shows as pale lines, where they really
                                         lie. `young`: the pines that came up after the fire, most of them too low for the laser
  driftwood  [{line, per_100m}]          bleached trunks along a shore
  trees_first [[x, z, radius], ...]      when there are more trees than `max_trees`, these areas keep theirs
  plants     {wet: [{poly, pools}]}      `pools` is the share of a wet meadow under standing water

Beside trees, trees.bin then holds two more kinds of record: fallen trunks, and handfuls of trees that nobody sees one by one.
"""
from __future__ import annotations

import math

import numpy as np
from scipy import ndimage as nd
from scipy.fft import irfft2, rfft2

from derive import COVER, pull_push, straighten

# Keep in step with src/course/trees.ts.
KIND = dict(lodgepole=0, spruce=1, snag=2, young=3, aspen=4, willow=5, burnt=6)
FALLEN, CLUMP, DRIFT = 8, 9, 10
RECORD = [("x", "<i2"), ("z", "<i2"), ("h", "u1"), ("r", "u1"), ("k", "u1"), ("t", "u1")]
SURE, FAINT = 3.4, 1.7  # strength of a line in the photo: where a trunk starts to be one, and where it ends
TURNS = 24
STEEP, LEDGE = 1.2, 0.9  # rise over run: a wall of 50 degrees carries no tree, a step in it of 42 degrees does

smooth = lambda e0, e1, v: (lambda t: t * t * (3 - 2 * t))(np.clip((v - e0) / (e1 - e0), 0, 1))


def noise(x, z, cell, seed):
    """Smooth value noise, 0 to 1, about `cell` metres from hill to hill."""
    g = np.random.default_rng(seed).random((256, 256))
    return nd.map_coordinates(g, [np.asarray(z) / cell, np.asarray(x) / cell], order=1, mode="wrap")


def scatter(rng, inside, n, half, k, apart, weight=None):
    """About n places inside a mask of k cells a metre, none closer than `apart` to another."""
    p = inside.astype("f8") if weight is None else inside * weight
    total = p.sum()
    if n < 1 or total <= 0:
        return np.zeros((0, 2))
    at = np.searchsorted(np.cumsum(p.ravel()), rng.random(int(n * 3)) * total)
    j, i = np.unravel_index(np.minimum(at, p.size - 1), p.shape)
    q = np.c_[(i + rng.random(len(i))) / k - half, (j + rng.random(len(j))) / k - half]
    taken, out = {}, []
    for x, z in q:
        a, b = int(x // apart), int(z // apart)
        if any(math.dist((x, z), o) < apart for u in (-1, 0, 1) for v in (-1, 0, 1) for o in taken.get((a + u, b + v), ())):
            continue
        taken.setdefault((a, b), []).append((x, z))
        out.append((x, z))
        if len(out) >= n:
            break
    return np.array(out) if out else np.zeros((0, 2))


# ---------------------------------------------------------------- fallen trunks in the photo
def lines(naip):
    """How much every pixel looks like a point of a pale, straight, thin line, and the direction of that line."""
    lum = naip[:3].astype("f4").mean(0)
    n = lum.shape[0]
    base = nd.gaussian_filter(lum, 4)
    spread = np.sqrt(nd.gaussian_filter((lum - base) ** 2, 10)) + 3
    f = rfft2(np.clip((lum - base) / spread, -3, 3))
    yy, xx = np.mgrid[0:n, 0:n].astype("f4")
    yy, xx = (yy + n // 2) % n - n // 2, (xx + n // 2) % n - n // 2
    near = (np.abs(xx) < 24) & (np.abs(yy) < 24)
    best, turn = np.full((n, n), -9.0, "f4"), np.zeros((n, n), "u1")
    for k in range(TURNS):
        a = np.pi * k / TURNS
        u, w = xx * np.cos(a) + yy * np.sin(a), yy * np.cos(a) - xx * np.sin(a)
        s = 0.85  # a trunk is a pixel wide
        m = np.where(near, (1 - (w / s) ** 2) * np.exp(-0.5 * (w / s) ** 2 - 0.5 * (u / 6) ** 2), 0).astype("f4")
        m -= m.sum() / near.sum() * near
        r = irfft2(f * rfft2(m / np.sqrt((m**2).sum())), (n, n))
        up = r > best
        best[up], turn[up] = r[up], k
    return best, turn


def trunks(best, turn, allow, size):
    """Fallen trunks as (x, z, direction, length, strength), the clearest first. Direction: radians from east toward south."""
    n = best.shape[0]
    left = np.where(allow, best, 0)
    ys, xs = np.nonzero((left == nd.maximum_filter(left, 3)) & (left > SURE))
    longest = 52
    s = np.arange(-longest, longest + 1)
    cell = lambda v: np.round(v).astype(int)
    out = []
    for k in np.argsort(-left[ys, xs]):
        y, x = ys[k], xs[k]
        if left[y, x] < SURE:
            continue
        found = None
        for lean in (-0.09, -0.045, 0, 0.045, 0.09):
            a = np.pi * turn[y, x] / TURNS + lean
            i, j = cell(x + s * np.cos(a)), cell(y + s * np.sin(a))
            ok = (i >= 0) & (j >= 0) & (i < n) & (j < n)
            i, j = i.clip(0, n - 1), j.clip(0, n - 1)
            off = np.abs((turn[j, i].astype(int) - turn[y, x] + TURNS // 2) % TURNS - TURNS // 2)
            v = nd.uniform_filter1d(np.where(ok & (off <= 2), left[j, i], 0), 3)
            faint = np.nonzero(v <= FAINT)[0]
            lo = max(faint[faint < longest], default=-1) + 1
            hi = min(faint[faint > longest], default=len(s)) - 1
            if v[longest] > FAINT and (found is None or v[lo : hi + 1].sum() > found[0]):
                found = v[lo : hi + 1].sum(), a, s[lo], s[hi]
        if found is None:
            left[y, x] = 0
            continue
        total, a, lo, hi = found
        w = np.arange(lo - 3, hi + 4)
        for o in (-2, -1, 0, 1, 2):
            left[cell(y + w * np.sin(a) + o * np.cos(a)).clip(0, n - 1), cell(x + w * np.cos(a) - o * np.sin(a)).clip(0, n - 1)] = 0
        if hi - lo >= 7:
            m = (lo + hi) / 2
            out.append((x + m * np.cos(a), y + m * np.sin(a), a, hi - lo, total / (hi - lo + 1)))
    t = np.array(out) if out else np.zeros((0, 5))
    k = n / size
    t[:, 0], t[:, 1], t[:, 3] = (t[:, 0] + 0.5) / k - size / 2, (t[:, 1] + 0.5) / k - size / 2, t[:, 3] / k
    return t


# ---------------------------------------------------------------- the wood of one hole
class Wood:
    """`clear`: metres inside the ground that the hole keeps free. `natural`: where something can grow or lie."""

    def __init__(self, d, cache, size, q, ground, clear, natural, fine, warp=None):
        self.d, self.cache, self.size, self.q, self.half = d, cache, size, q, size / 2
        self.ground, self.clear, self.natural, self.fine, self.warp = ground, clear, natural, fine, warp
        self.more = np.zeros((0, 5))  # planted: x, z, height, crown, kind
        self._naip = self._lines = None
        # The first nine holes were finished with a few trees on their walls and stay as they are.
        self.slope = np.hypot(*np.gradient(ground[:-1, :-1])) if d["number"] > 9 else np.zeros((size,) * 2)

    def cell(self, x, z, k=1):
        n = self.size * k
        return np.clip(((np.asarray(z) + self.half) * k).astype(int), 0, n - 1), np.clip(((np.asarray(x) + self.half) * k).astype(int), 0, n - 1)

    @property
    def naip(self):
        if self._naip is None:
            p = np.load(self.cache / "naip.npy").astype("f4")
            self._naip = straighten(p, self.warp) if self.warp else p
        return self._naip

    @property
    def lines(self):
        if self._lines is None:
            self._lines = lines(self.naip)
        return self._lines

    def free(self, x, z, gap=0.0):
        c = self.cell(x, z)
        return self.natural[c] & (self.clear[c] < -gap)

    def room(self, poly):
        """Where a polygon has room for plants, two cells a metre."""
        up = lambda m: np.repeat(np.repeat(m, 2, 0), 2, 1)
        return (self.fine(poly) > 0) & up(self.natural & (self.clear < -1))

    def kinds(self, T, rng):
        """Shape and colour of a crown tell pine, spruce, young growth and dead wood apart; the design knows the rest."""
        x, z, h, r, green, red = T.T
        slender = r / np.maximum(h, 1)
        kind = np.where(slender < 0.14, KIND["lodgepole"], np.where(rng.random(len(T)) < 0.35, KIND["spruce"], KIND["lodgepole"]))
        kind = np.where(h < 5.5, KIND["young"], kind)
        kind = np.where((green < 0.02) & (red > 1.02) & (h > 4) | ((slender < 0.07) & (h > 7)), KIND["snag"], kind)
        own = np.random.default_rng(23)  # its own dice, so that the holes without such fields stay as they are
        for b in self.d.get("burnt", []):
            kind = self.burn(b, x, z, h, r, green, kind, own)
        for a in self.d.get("aspens", []):
            kind = self.aspens(a, x, z, h, r, green, kind, own)
        for w in self.d.get("willows", []):
            kind = self.willows(w, x, z, h, kind, own)
        return kind

    def plant(self, x, z, h, r, kind):
        self.more = np.vstack([self.more, np.c_[x, z, h, r, np.full(len(x), kind)]])

    def burn(self, b, x, z, h, r, green, kind, rng):
        """Fire leaves bare trunks. What is green and low came up afterwards; what is green and tall lived through it."""
        here = self.fine(b["poly"]) > 0
        inside = here[self.cell(x, z, 2)]
        dead = inside & (h > 3) & ((green < 0.16) | ((h > 7) & (r < 0.9) & (green < 0.3)))
        kind = np.where(dead, KIND["burnt"], np.where(inside & (h < 9) & (kind != KIND["snag"]), KIND["young"], kind))
        # A bare trunk is a single point high in the air: too little for a crown, and left out of the canopy.
        p = np.load(self.cache / "points.npz")["veg"]
        n = p.shape[0]
        dem = self.q.get("dem")
        dem = np.load(self.cache / "dem1.npy") if dem is None else dem
        up = np.nan_to_num(p - nd.map_coordinates(np.nan_to_num(dem, nan=9e3), np.mgrid[0:n, 0:n] / 2 + 0.25, order=1, mode="nearest"))
        up = np.where(up < 34, up, 0)
        disc = np.hypot(*np.mgrid[-4:5, -4:5]) <= 4.2
        j, i = np.nonzero((up == nd.maximum_filter(up, footprint=disc)) & (up > 4) & (self.q["chm"] < 2) & here)
        sx, sz = (i + 0.5) / 2 - self.half, (j + 0.5) / 2 - self.half
        ok = self.free(sx, sz)
        sx, sz, sh = sx[ok], sz[ok], up[j, i][ok]
        self.plant(sx, sz, sh, np.full(len(sx), 0.5), KIND["burnt"])
        want = b.get("standing", 0) * here.sum() / 4e4 - dead.sum() - len(sx)
        if want >= 1:
            add = scatter(rng, self.room(b["poly"]), want, self.half, 2, 2.2, nd.gaussian_filter(np.random.default_rng(3).normal(size=here.shape), 26) + 0.045)
            tall = np.r_[sh, h[dead]]
            tall = tall[(tall > 5) & (tall < 24)] if len(tall) > 30 else np.array([7, 9, 11, 12, 13, 14, 15, 16, 18.0])
            self.plant(*add.T, rng.choice(tall, len(add)) * rng.uniform(0.75, 1.05, len(add)), np.full(len(add), 0.5), KIND["burnt"])
        want = b.get("young", 0) * here.sum() / 4e4 - (inside & (kind == KIND["young"])).sum()
        if want >= 1:  # thick where the seed fell well, a few metres on hardly one
            yy, xx = np.mgrid[0 : here.shape[0], 0 : here.shape[1]] / 2 - self.half
            w = smooth(0.42, 0.72, noise(xx, yy, 34, 12)) * (0.35 + noise(xx, yy, 9, 13)) + 0.03
            add = scatter(rng, self.room(b["poly"]), want, self.half, 2, 1.3, w)
            tall = rng.uniform(1.1, 2.6, len(add)) + 2.2 * rng.random(len(add)) ** 3
            self.plant(*add.T, tall, tall * rng.uniform(0.2, 0.3, len(add)) + 0.15, KIND["young"])
        return kind

    def broad(self, x, z, green):
        """How much a crown looks like leaves and not like needles: greener, and brighter, in the summer's photo."""
        c = self.cell(x, z, self.naip.shape[1] // self.size)
        mean = lambda v: nd.uniform_filter(v, 5)[c]
        lum, nir = mean(self.naip[:3].mean(0)), mean(self.naip[3])
        rank = lambda v: np.argsort(np.argsort(v)) / max(len(v) - 1, 1)
        return rank(green) + rank(lum) + rank(nir)

    def aspens(self, a, x, z, h, r, green, kind, rng):
        """The leafiest crowns first, leaning toward whole groves: an aspen is one root with many stems."""
        here = self.fine(a["poly"]) > 0
        i = np.nonzero(here[self.cell(x, z, 2)] & (kind != KIND["burnt"]) & (h > 2))[0]
        if len(i):
            score = self.broad(x[i], z[i], green[i]) / 3 + 0.9 * noise(x[i], z[i], 26, 5) - 0.6 * (h[i] > 20)
            kind = kind.copy()
            kind[i[np.argsort(-score)[: round(a.get("share", 1) * len(i))]]] = KIND["aspen"]
        want = a.get("per_ha", 0) * here.sum() / 4e4 - (kind[i] == KIND["aspen"]).sum()
        if want >= 1:
            yy, xx = np.mgrid[0 : here.shape[0], 0 : here.shape[1]] / 2 - self.half
            w = smooth(0.35, 0.62, noise(xx, zz := yy, 19, 8)) + 0.04
            add = scatter(rng, self.room(a["poly"]), want, self.half, 2, 1.7, w)
            # Tall in the heart of a grove, low where it creeps out into the grass.
            deep = np.minimum(nd.distance_transform_edt((w > 0.35) & here)[self.cell(*add.T, 2)] / 2, 9) / 9
            tall = 3.0 + 9.5 * deep**0.7 * rng.uniform(0.8, 1.1, len(add)) + 2 * rng.random(len(add))
            self.plant(*add.T, tall, tall * rng.uniform(0.12, 0.19, len(add)) + 0.25, KIND["aspen"])
        return kind

    def willows(self, w, x, z, h, kind, rng):
        here = self.fine(w["poly"]) > 0
        kind = np.where(here[self.cell(x, z, 2)] & (h < 4.5) & (kind != KIND["burnt"]), KIND["willow"], kind)
        low = self.ground[:-1, :-1]
        low = np.repeat(np.repeat(nd.gaussian_filter(low, 14) - low, 2, 0), 2, 1)
        yy, xx = np.mgrid[0 : here.shape[0], 0 : here.shape[1]] / 2 - self.half
        damp = smooth(-0.3, 0.5, low) * smooth(0.25, 0.6, noise(xx, yy, 9, 2)) + 0.05
        area = here.sum() / 4e4
        add = scatter(rng, self.room(w["poly"]), w["per_ha"] * area, self.half, 2, 1.2, damp)
        tall = rng.uniform(1.0, 2.6, len(add)) * (0.7 + 0.5 * noise(*add.T, 14, 6))
        self.plant(*add.T, tall, tall * rng.uniform(0.5, 0.75, len(add)), KIND["willow"])
        return kind

    def shade(self, chm):
        """What was planted throws a shadow like what was found."""
        for x, z, h, r, k in self.more:
            if k == KIND["burnt"]:
                continue
            j, i = self.cell(x, z, 2)
            m = int(r * 2) + 1
            j0, j1, i0, i1 = max(j - m, 0), min(j + m + 1, chm.shape[0]), max(i - m, 0), min(i + m + 1, chm.shape[1])
            yy, xx = np.mgrid[j0:j1, i0:i1]
            d = np.hypot(yy - j, xx - i) / 2 / r
            chm[j0:j1, i0:i1] = np.maximum(chm[j0:j1, i0:i1], np.where(d < 1, h * (1 - 0.4 * d * d), 0))
        return chm

    # ------------------------------------------------------------ which trees to keep
    def seen(self, x, z, h, r, chm):
        """How large a tree stands in the pictures of the hole: from the tees, the landings, the green and the ball in the air."""
        size = self.size
        g = self.ground
        top = (g[:-1, :-1] + chm.reshape(size, 2, size, 2).max((1, 3))).reshape(size // 2, 2, size // 2, 2).max((1, 3))
        path = [np.array(p, float) for p in self.d["path"]]
        tees = [np.array(t["at"], float) for t in self.d["tees"].values()]
        at = [(t, path[0] - t, 2.6, 1.0) for t in tees]
        at += [(p, (path[i + 1] if i + 1 < len(path) else p) - p, 2.2, 0.8) for i, p in enumerate(path)]
        at += [((tees[0] + path[0]) / 2, path[0] - tees[0], 28.0, 0.35)]
        y0 = g[self.cell(x, z)]
        score = np.zeros(len(x))
        far = np.arange(6, size, 2.0)
        for p, aim, eye, weight in at:
            y = float(g[self.cell(*p)]) + eye
            az = np.linspace(-np.pi, np.pi, 1440, endpoint=False)
            c = ((p[1] + np.outer(np.sin(az), far) + self.half) / 2).astype(int), ((p[0] + np.outer(np.cos(az), far) + self.half) / 2).astype(int)
            ok = (c[0] >= 0) & (c[1] >= 0) & (c[0] < size // 2) & (c[1] < size // 2)
            rise = np.where(ok, (top[c[0].clip(0, size // 2 - 1), c[1].clip(0, size // 2 - 1)] - y) / far, -9)
            sky = np.maximum.accumulate(rise, 1)
            dx, dz = x - p[0], z - p[1]
            dist = np.maximum(np.hypot(dx, dz), 6)
            a = np.round((np.arctan2(dz, dx) + np.pi) / (2 * np.pi) * 1440).astype(int) % 1440
            before = sky[a, np.clip(((dist - 5 - far[0]) / 2).astype(int), 0, len(far) - 1)]
            show = np.clip(((y0 + h - y) / dist - before) / (h / dist), 0, 1)
            ahead = (dx * aim[0] + dz * aim[1]) / dist / max(math.hypot(*aim), 1e-6)
            score += weight * (0.3 + 0.7 * smooth(0.3, 0.8, ahead)) * show * h * np.maximum(r, 0.8) / np.maximum(dist, 15) ** 2
        return score

    def ledges(self, x, z):
        """The survey is a hand's breadth out, and on a wall that is the difference between a ledge and the air: a tree on
        ground too steep for it moves to the flattest spot within two metres, if there is a ledge."""
        x, z = x.copy(), z.copy()
        i = np.nonzero(self.slope[self.cell(x, z)] > STEEP)[0]
        if len(i):
            steps = np.array([(0, 0)] + [(a, b) for a in (-2, -1, 0, 1, 2) for b in (-2, -1, 0, 1, 2) if a or b])
            px, pz = x[i, None] + steps[:, 0], z[i, None] + steps[:, 1]
            lie = self.slope[self.cell(px, pz)] + 0.02 * np.hypot(*steps.T)
            k = lie.argmin(1)
            on = lie[np.arange(len(i)), k] < LEDGE
            x[i[on]], z[i[on]] = px[on, k[on]], pz[on, k[on]]
        return x, z

    def walls(self, x, z, h, kind):
        """What no tree can stand on. At the lip of a cliff the lidar also measures the wall as a bare trunk 20 to 50 m tall."""
        c = self.cell(x, z)
        near = nd.maximum_filter(self.slope, 5)[c]
        bare = np.isin(kind, [KIND["snag"], KIND["burnt"]]) & (self.d["number"] > 9)
        return (self.slope[c] > STEEP) | bare & ((near > STEEP) & (h > 9) | (h > 34))

    def lift(self, chm, x, z, r):
        """Take the shade of trees that are none: across a sunlit slope the shadow of a wall's edge lies as a long dark dash."""
        if not len(x):
            return
        chm[np.repeat(np.repeat(self.slope > STEEP, 2, 0), 2, 1)] = 0
        for x, z, r in zip(x, z, r):
            j, i = self.cell(x, z, 2)
            m = int(r * 2) + 2
            chm[max(j - m, 0) : j + m + 1, max(i - m, 0) : i + m + 1] = 0

    def choose(self, x, z, h, r, kind, chm, most):
        """Indices of the trees to keep one by one, and handfuls that stand for the others: nobody sees them singly, but
        the wood has to stay closed."""
        n = len(x)
        real = ~self.walls(x, z, h, kind)
        self.lift(chm, x[~real], z[~real], r[~real])
        if real.sum() <= most:
            return np.nonzero(real)[0], np.zeros((0, 5))
        score = np.where(real, self.seen(x, z, h, r, chm), -1e9)
        play = -self.clear[self.cell(x, z)]
        score += 1.0 * (play < 30) + 1e-3 * smooth(140, 30, play)
        for cx, cz, radius in self.d.get("trees_first", []):
            score += 10.0 * (np.hypot(x - cx, z - cz) < radius)
        # Leaves are few and catch the eye; so do bare trunks.
        score *= np.where(np.isin(kind, [KIND["aspen"], KIND["willow"], KIND["burnt"]]), 3, 1)
        keep = np.sort(np.argsort(-score, kind="stable")[:most])
        # A handful is drawn on one plane, ten metres across: at the edge of a cliff half of it would stand in the air.
        rest = real & (nd.maximum_filter(self.slope, 11)[self.cell(x, z)] < STEEP)
        rest[keep] = False
        i = np.nonzero(rest)[0]
        box = np.floor((z[i] + self.half) / 9).astype(int) * 4096 + np.floor((x[i] + self.half) / 9).astype(int)
        out = []
        for b in np.split(i[np.argsort(box, kind="stable")], np.nonzero(np.diff(np.sort(box)))[0] + 1):
            for part in np.array_split(b, math.ceil(len(b) / 7)):
                # One handful is drawn as five trees; a single one that is left over would become a crowd.
                if len(part) > 1:
                    out.append((x[part].mean(), z[part].mean(), h[part].mean(), r[part].mean() * math.sqrt(len(part) / 5), np.bincount(kind[part].astype(int)).argmax()))
        return keep, np.array(out)

    # ------------------------------------------------------------ dead wood on the ground
    def fallen(self):
        """x, z, direction, length, radius at the root and kind of record of every trunk on the ground."""
        rng = np.random.default_rng(31)
        out = []
        photo = None
        for b in self.d.get("burnt", []):
            here = self.fine(b["poly"]) > 0
            want = round(b.get("down", 0) * here.sum() / 4e4)
            if want < 1:
                continue
            if photo is None:
                k = self.naip.shape[1] // self.size
                allow = nd.binary_erosion(self.natural, iterations=2)
                photo = trunks(*self.lines, np.repeat(np.repeat(allow, k, 0), k, 1), self.size)
            t = photo[here[self.cell(photo[:, 0], photo[:, 1], 2)]][:want]
            real = len(t)
            if want > real:  # more of the same: beside the others, in the directions they fell
                at = scatter(rng, self.room(b["poly"]), want - real, self.half, 2, 1.0, nd.gaussian_filter(np.random.default_rng(4).normal(size=here.shape), 14) + 0.09)
                if real > 20:
                    j = np.argmin(np.hypot(*(at[:, None] - t[None, rng.choice(real, min(real, 600), False), :2]).transpose(2, 0, 1)), 1) if len(at) else np.zeros(0, int)
                    a, long = t[j, 2] + rng.normal(0, 0.35, len(at)), t[rng.integers(0, real, len(at)), 3] * rng.uniform(0.6, 1.0, len(at))
                else:
                    a, long = rng.normal(rng.uniform(0, np.pi), 0.6, len(at)), rng.uniform(6, 16, len(at))
                t = np.vstack([t, np.c_[at, a, long, np.zeros(len(at))]])
            out.append(np.c_[t[:, :4], np.clip(t[:, 3] * 0.0105, 0.08, 0.24) * rng.uniform(0.8, 1.25, len(t)), np.full(len(t), FALLEN)])
        for w in self.d.get("driftwood", []):
            p = np.asarray(w["line"], float)
            leg = np.hypot(*np.diff(p, axis=0).T)
            s = np.sort(rng.random(round(w["per_100m"] * leg.sum() / 100))) * leg.sum()
            i = np.clip(np.searchsorted(np.cumsum(leg), s), 0, len(leg) - 1)
            t = (s - (np.cumsum(leg) - leg)[i]) / leg[i]
            a = np.arctan2(*(p[i + 1] - p[i]).T[::-1])
            side = rng.normal(0, 1.1, len(s))
            at = p[i] + (p[i + 1] - p[i]) * t[:, None] + np.c_[-np.sin(a), np.cos(a)] * side[:, None]
            long = rng.gamma(2.2, 1.5, len(s)).clip(0.8, 11)
            out.append(np.c_[at, a + rng.normal(0, 0.45, len(s)), long, (0.04 + 0.02 * long).clip(0.05, 0.25) * rng.uniform(0.7, 1.4, len(s)), np.full(len(s), DRIFT)])
        t = np.vstack(out) if out else np.zeros((0, 6))
        if len(t):
            # No end on the mown ground, on a road or in deep water.
            ends = np.stack([t[:, :2] + np.c_[np.cos(t[:, 2]), np.sin(t[:, 2])] * t[:, 3:4] * k for k in (-0.5, -0.25, 0, 0.25, 0.5)])
            in_square = np.abs(ends).max((0, 2)) < self.half - 2
            on = np.all([self.free(*e.T, 1.5) for e in ends], 0) | ((t[:, 5] == DRIFT) & np.all([self.clear[self.cell(*e.T)] < -1.5 for e in ends], 0))
            t = t[in_square & on & (self.slope[self.cell(*t[:, :2].T)] < LEDGE)]
        return t

    def swept(self, ground):
        """The photo of a burnt slope without its fallen trunks. fallen() lays them where they lie; painted on the ground as
        well, each would be there twice, and once across the green."""
        burnt = self.d.get("burnt")
        if not burnt:
            return ground
        n = ground.shape[0]
        here = np.maximum.reduce([self.fine(b["poly"]) for b in burnt]) > 0
        here = smooth(70, 30, nd.distance_transform_edt(~here) * self.size / n)  # they fell beyond its edge too
        way = np.isin(self.q["cover"], [COVER["gravel"], COVER["paved"], COVER["boardwalk"]])  # a trail is pale and narrow as well
        here = here * (1 - nd.gaussian_filter(nd.binary_dilation(way, iterations=4).astype("f4"), 1.5))
        best = self.lines[0]
        k = best.shape[0] // n
        best = best.reshape(n, k, n, k).max((1, 3)) if k > 1 else best
        lum = ground.mean(-1)
        # Also what is pale and narrow without being straight enough for a trunk: root plates, splinters, two that cross.
        pale = lum - nd.grey_opening(lum, footprint=np.hypot(*np.mgrid[-3:4, -3:4]) < 3.3)
        line = np.maximum(smooth(FAINT * 0.6, FAINT * 1.2, best), smooth(9, 22, pale))
        line = nd.maximum_filter(line, footprint=np.hypot(*np.mgrid[-1:2, -1:2]) < 1.5)
        # Filled from what lies beside them, with the grain of a ground that is never one colour.
        w = (1 - line)[..., None] + 1e-3
        blur = lambda v, s: nd.gaussian_filter(v, (s, s, 0))
        near, far = blur(w, 2.2), blur(w, 9)
        fill = np.where(near > 0.12, blur(ground * w, 2.2) / near, blur(ground * w, 9) / far)
        grain = np.random.default_rng(17).normal(size=lum.shape)
        fill = fill * (1 + 0.1 * (nd.gaussian_filter(grain, 0.8) + nd.gaussian_filter(grain, 2.5) * 2))[..., None]
        return ground + (fill - ground) * (line * here * 0.92)[..., None]

    def scoured(self, ground):
        """derive.py paints forest floor where it takes a crown and its shade out of the photo. On a wall of pale rock no
        needles lie, and the brown shows as a grey smear: there the rock beside it goes on."""
        if "rock" not in self.d:
            return ground
        up = lambda m: np.repeat(np.repeat(m, 2, 0), 2, 1)
        slope = nd.gaussian_filter(np.hypot(*np.gradient(self.ground[:-1, :-1])), 2.5)
        wall = up(smooth(0.5, 0.75, slope) * smooth(-7, -11, self.clear))
        # A closed wood has its floor on any slope.
        wall *= smooth(0.62, 0.4, nd.gaussian_filter((self.q["chm"] > 1.3).astype("f4"), 28))
        lum = ground.mean(-1)
        crown = nd.binary_dilation(self.q["chm"] > 1.3, iterations=4)
        blur = lambda v: nd.gaussian_filter(v, 20)
        open_ = ~crown & (wall > 0.3)
        usual = blur(np.where(open_, lum, 0)) / np.maximum(blur(open_.astype("f4")), 1e-3)
        dull = (lum < 0.86 * usual) & nd.binary_dilation(crown, iterations=22)
        hide = crown | nd.binary_opening(dull, iterations=1)
        rock = pull_push(ground, hide | (up(slope) < 0.45) | (lum < 0.8 * usual))
        fine = ground - nd.gaussian_filter(ground, (3, 3, 0))
        rng = np.random.default_rng(19)
        grain = sum(nd.gaussian_filter(rng.normal(size=lum.shape), k) * k * w for k, w in ((0.7, 7), (2, 9), (6, 9)))
        w = (nd.gaussian_filter(hide.astype("f4"), 1.5) * wall)[..., None]
        return (ground + (rock + 0.5 * fine + grain[..., None] - ground) * w).clip(0, 255)

    # ------------------------------------------------------------ standing water
    def pools(self):
        """Share of water in every metre of the wet meadows: it stands in the hollows that are really there."""
        out = np.zeros((self.size,) * 2, "f4")
        z = self.ground[:-1, :-1]
        gz, gx = np.gradient(nd.gaussian_filter(z, 3))
        level = np.hypot(gx, gz) < 0.05
        hollow = nd.gaussian_filter(z, 7) - nd.gaussian_filter(z, 0.7)
        yy, xx = np.mgrid[0 : self.size, 0 : self.size] - self.half
        hollow = hollow / max(float(hollow.std()), 1e-4) + 1.6 * noise(xx, yy, 7, 9) + 0.8 * noise(xx, yy, 2.5, 10)
        for w in self.d.get("plants", {}).get("wet", []):
            share = w.get("pools", 0.0)
            here = (self.fine(w["poly"]).reshape(self.size, 2, self.size, 2).mean((1, 3)) > 0.9) & level & self.natural & (self.clear < -4)
            if share > 0 and here.any():
                cut = np.quantile(hollow[here], 1 - share)
                out = np.maximum(out, smooth(cut - 0.25, cut + 0.25, hollow) * here)
        return out


def records(x, z, h, r, kind, tint):
    rec = np.zeros(len(x), dtype=RECORD)
    rec["x"], rec["z"] = np.round(x * 50), np.round(z * 50)
    rec["h"], rec["r"] = np.clip(np.round(h * 5), 1, 255), np.clip(np.round(r * 50), 5, 255)
    rec["k"], rec["t"] = kind, tint
    return rec


def lying(t):
    """Fallen trunks as records of the same eight bytes: length for height, the radius in steps of 4 mm for the crown, direction for the tint."""
    rec = np.zeros(len(t), dtype=RECORD)
    if len(t):
        rec["x"], rec["z"] = np.round(t[:, 0] * 50), np.round(t[:, 1] * 50)
        rec["h"], rec["r"] = np.clip(np.round(t[:, 3] * 5), 1, 255), np.clip(np.round(t[:, 4] * 250), 5, 255)
        rec["k"], rec["t"] = t[:, 5], np.round((t[:, 2] % (2 * np.pi)) / (2 * np.pi) * 256) % 256
    return rec


def handfuls(c, rng):
    """Handfuls keep the kind of most of their trees in the high half of the byte."""
    rec = records(*c.T[:4], CLUMP, rng.integers(0, 256, len(c))) if len(c) else np.zeros(0, dtype=RECORD)
    if len(c):
        rec["k"] = CLUMP + 16 * c[:, 4].astype(int)
    return rec
