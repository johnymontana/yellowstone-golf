"""
Tree meshes: lodgepole pine, spruce/fir, dead snags and post-fire young pines, each in three variants and two levels
of detail, from bark strips and branch cards of the atlas (flora_atlas.py). Pure numpy; flora.py turns them into meshes.

Vertex data `f` (4 floats): openness (1 = outer crown), flex (0 at the trunk, 1 at a branch tip), phase, trunk (1) or crown (0).
Trunk vertices keep the tree's own proportions; crown vertices are stretched to the crown radius the lidar measured.
"""
import numpy as np
from flora_atlas import BARK, CELLS, PAD, PX, SIZE

UP = np.array([0.0, 0.0, 1.0])  # Blender: z up
unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


class Mesh:
    def __init__(self):
        self.p, self.n, self.uv, self.f, self.tri = [], [], [], [], []
        self.count = 0

    def add(self, p, n, uv, f, tri):
        self.p.append(np.asarray(p, "f8")), self.n.append(np.asarray(n, "f8")), self.uv.append(np.asarray(uv, "f8")), self.f.append(np.asarray(f, "f8"))
        self.tri.append(np.asarray(tri) + self.count)
        self.count += len(p)

    def arrays(self):
        return tuple(np.concatenate(v) for v in (self.p, self.n, self.uv, self.f, self.tri))


class Tree:
    """height, crown radius, trunk radius at the foot, and the line of the trunk."""

    # The atlas the pictures come from; flora_groves.py has one of its own.
    bark, cells, px, pad = BARK, CELLS, PX, PAD

    def __init__(self, seed, H, R, foot, lean=0.0, wander=0.12):
        self.rng = np.random.default_rng(seed)
        self.H, self.R, self.foot = H, R, foot
        a, b = self.rng.uniform(0, 2 * np.pi, 2)
        self.lean = np.array([np.cos(a), np.sin(a)]) * np.tan(np.radians(lean))
        self.wob = [(self.rng.normal(0, wander, 2), self.rng.uniform(2.2, 4.5), self.rng.uniform(0, 6)) for _ in range(2)]
        self.lods = [Mesh(), Mesh()]

    def axis(self, z):
        z = np.asarray(z, "f8")
        o = np.zeros(z.shape + (3,))
        o[..., 2] = z
        o[..., :2] = self.lean * (z[..., None] * 0.4 + z[..., None] ** 2 / self.H * 0.6)
        k = np.clip(z / self.H * 4, 0, 1)
        for amp, freq, ph in self.wob:
            o[..., :2] += amp * (np.sin(z / self.H * freq + ph) - np.sin(ph))[..., None] * k[..., None]
        return o

    def girth(self, z):
        """Trunk radius: root flare, long even bole, thin leader."""
        t = np.clip(np.asarray(z) / self.H, 0, 1)
        return self.foot * (0.86 * (1 - t) ** 0.8 + 0.10 * (1 - t) + 0.45 * np.exp(-np.asarray(z) / (self.foot * 1.6))) + 0.006

    def trunk(self, strip, top=None, broken=False, dark=1.0):
        top = top or self.H * 0.985
        x0, x1 = self.bark[strip]
        u0, u1 = (x0 + self.pad) / SIZE, (x1 - self.pad) / SIZE
        for lod, (sides, rings) in enumerate(((10, 10), (5, 4))):
            m = self.lods[lod]
            z = np.r_[-0.35, 0.0, self.foot * 1.1, self.foot * 3.0, np.linspace(0, 1, rings)[1:] ** 1.05 * top] if lod == 0 else np.r_[-0.35, self.foot * 1.5, np.linspace(0, 1, rings)[1:] * top]
            z = np.unique(np.round(z, 4))
            c = self.axis(z)
            r = self.girth(np.maximum(z, 0))
            if broken:
                r = np.maximum(r, self.girth(top) * 1.0)
            a = np.linspace(0, 2 * np.pi, sides + 1)
            ring = np.stack([np.cos(a), np.sin(a), 0 * a], -1)
            lobes = 1 + 0.22 * np.exp(-np.maximum(z, 0) / (self.foot * 2.2))[:, None] * np.sin(a * 4 + 1.0)[None]
            p = c[:, None] + ring[None] * (r[:, None] * lobes)[..., None]
            if broken and lod == 0:
                p[-1, :, 2] += self.rng.uniform(-0.25, 0.35, sides + 1) * np.r_[np.ones(sides), 0] + 0
                p[-1, -1] = p[-1, 0]
            uv = np.stack(np.broadcast_arrays(u0 + (u1 - u0) * a[None] / (2 * np.pi), (z / 7.6)[:, None]), -1)
            n = np.broadcast_to(ring, p.shape)
            # The foot sits in its own shade; the bole darkens under the crown.
            ao = np.clip(0.45 + np.maximum(z, 0) / 0.8, 0, 1) * dark
            f = np.stack(np.broadcast_arrays(ao[:, None], np.zeros((1, 1)), np.zeros((1, 1)), np.ones((1, sides + 1))), -1)
            i, j = np.meshgrid(np.arange(len(z) - 1), np.arange(sides), indexing="ij")
            q = (i * (sides + 1) + j).ravel()
            tri = np.r_[np.c_[q, q + 1, q + sides + 2], np.c_[q, q + sides + 2, q + sides + 1]]
            m.add(p.reshape(-1, 3), n.reshape(-1, 3), uv.reshape(-1, 2), f.reshape(-1, 4), tri)

    def card(self, lod, cell, root, d, length, roll, wide=1.0, segs=3, droop=0.0, ao=(0.45, 1.0), flex=1.0, crown=0.65, visible=0.86, trunk=0.0):
        """One branch picture on a strip that starts at `root` along d, rolled about its own axis and bent by droop."""
        x, y, w, h = self.cells[cell]
        s = length / (visible * h / self.px)
        L, W = h / self.px * s, w / self.px * s * wide
        d = unit(d)
        side = unit(np.cross(d, UP) + 1e-6)
        nor = np.cross(side, d)
        c, q = np.cos(roll), np.sin(roll)
        side, nor = side * c + nor * q, nor * c - side * q
        t = np.linspace(0, 1, segs + 1)
        run = root + d * (t * L)[:, None]
        run[:, 2] += droop * L * t**2
        hw = W / 2
        p = np.concatenate([run - side * hw, run + side * hw])
        # Soft volume light: normals lean away from the axis of the crown.
        base = self.axis(np.clip(p[:, 2], 0, self.H))
        out = p - base
        out[:, 2] = 0.25 * self.R
        n = unit(unit(out) * crown + nor * (1 - crown) * np.sign(nor[2] + 1e-6))
        u = np.r_[np.full(segs + 1, x + 1.0), np.full(segs + 1, x + w - 1.0)] / SIZE
        v = 1 - np.r_[y + h - 1 - t * (h - 2), y + h - 1 - t * (h - 2)] / SIZE
        a = np.r_[t, t]
        ph = self.rng.random()
        f = np.stack([ao[0] + (ao[1] - ao[0]) * a**0.7, flex * a, np.full_like(a, ph), np.full_like(a, trunk)], -1)
        i = np.arange(segs)
        k = segs + 1
        tri = np.r_[np.c_[i, i + k, i + k + 1], np.c_[i, i + k + 1, i + 1]]
        self.lods[lod].add(p, n, np.c_[u, v], f, tri)

    def crown(self, kind, start, n, profile, pitch, roll, droop, keep1=0.5, gaps=0.12, cross=True, dense=1.0):
        """
        Branches in loose whorls from `start` (share of the height) to the tip. `profile(t)` is the reach at t
        (0 = lowest branch, 1 = tip) as a share of the crown radius, `pitch(t)` the angle above the horizon.
        """
        rng = self.rng
        big, small = [kind + k for k in "ABC"], kind + "D"
        z0 = self.H * start
        top = self.H - 0.35
        kept = rng.uniform(0, 1)
        t = np.sort(rng.beta(1.0, 0.92, n)) if kind == "pine" else np.linspace(0, 1, n) + rng.normal(0, 0.012, n)
        t = np.clip(t, 0, 1)
        az = rng.uniform(0, 2 * np.pi)
        # One side of a tree in a stand gets more light than the other.
        sun, amt = rng.uniform(0, 2 * np.pi), rng.uniform(0.08, 0.25)
        holes = rng.uniform(0, 1, 3)
        for i in range(n):
            az += 2.39996 + rng.normal(0, 0.35)
            if any(abs(t[i] - q) < 0.03 for q in holes) and rng.random() < 0.7 or rng.random() < gaps:
                continue
            ln = self.R * profile(t[i]) * (rng.uniform(0.5, 1.15) if kind == "pine" else rng.uniform(0.72, 1.12)) * (1 + amt * np.cos(az - sun))
            ln = max(ln, 0.30)
            z = z0 + (top - z0) * t[i]
            a = pitch(t[i]) + rng.normal(0, 0.12)
            c = self.axis(z)
            h = np.array([np.cos(az), np.sin(az), 0])
            d = h * np.cos(a) + UP * np.sin(a)
            root = c + h * self.girth(z) * 0.5
            low = 1 - t[i]
            ao = (0.30 + 0.2 * t[i], 0.78 + 0.22 * t[i] - 0.1 * low)
            cell = big[rng.integers(0, 3)] if ln > 0.8 else small
            vis = 0.80 if cell != small else 0.78
            r0 = roll * rng.uniform(0.6, 1.3)
            dr = droop * rng.uniform(0.6, 1.4)
            self.card(0, cell, root, d, ln, r0, dense, 3, dr, ao, visible=vis)
            if cross:
                cell2 = big[rng.integers(0, 3)] if ln > 0.8 else small
                self.card(0, cell2, root, d + rng.normal(0, 0.06, 3), ln * rng.uniform(0.86, 1.0), r0 + np.pi / 2 + rng.normal(0, 0.25), dense * 0.92, 3, dr, ao, visible=vis)
            # Every so many branches, evenly up the tree: a random choice would leave bald rings.
            kept += keep1
            if kept >= 1:
                kept -= 1
                k = 1.0 + 0.12 * (1 - keep1)
                w = dense * (1 + 0.75 * (1 - keep1))
                self.card(1, cell, root, d, ln * k, r0, w, 1 if ln < 1 else 2, dr, ao, visible=vis)
                self.card(1, cell, root, d, ln * k, r0 + np.pi / 2, w * 0.9, 1, dr * 0.6, ao, visible=vis)

    def leader(self, kind, length, slim=0.72):
        top = self.axis(self.H)
        root = self.axis(self.H - length)
        d = top - root
        for lod in (0, 1):
            for k in range(3 if lod == 0 else 2):
                a = np.pi * k / (3 if lod == 0 else 2) + 0.4
                h = np.array([np.cos(a), np.sin(a), 0])
                x, y, w, hh = self.cells[kind + "Tip"]
                s = length / (0.79 * hh / self.px)
                L, W = hh / self.px * s, w / self.px * s * slim
                p = np.array([root - h * W / 2, root + h * W / 2, root + unit(d) * L - h * W / 2, root + unit(d) * L + h * W / 2])
                nn = unit(np.stack([-h, h, -h, h]) * 0.8 + np.array([0, 0, 0.5]) + 0.25 * np.cross(h, UP))
                uv = np.array([[x + 1, y + hh - 1], [x + w - 1, y + hh - 1], [x + 1, y + 1], [x + w - 1, y + 1]]) / SIZE
                uv[:, 1] = 1 - uv[:, 1]
                f = np.array([[0.7, 0.1, 0.5, 0], [0.7, 0.1, 0.5, 0], [1, 0.5, 0.5, 0], [1, 0.5, 0.5, 0]])
                self.lods[lod].add(p, nn, uv, f, [[0, 1, 3], [0, 3, 2]])

    def stubs(self, lo, hi, n, reach, keep1=0.4, pitch=-0.05, up=0.35, ao=0.8):
        """Dead branches below the living crown, or all over a snag. They keep the trunk's proportions."""
        rng = self.rng
        for i in range(n):
            t = rng.uniform(0, 1)
            z = self.H * (lo + (hi - lo) * t)
            az = rng.uniform(0, 2 * np.pi)
            a = pitch + (up - pitch) * t * rng.uniform(0, 1) + rng.normal(0, 0.15)
            h = np.array([np.cos(az), np.sin(az), 0])
            d = h * np.cos(a) + UP * np.sin(a)
            ln = reach * rng.uniform(0.35, 1.0) * (1 - 0.45 * t)
            root = self.axis(z) + h * self.girth(z) * 0.6
            cell = ["deadA", "deadB"][rng.integers(0, 2)]
            r = rng.uniform(0, np.pi)
            self.card(0, cell, root, d, ln, r, 1.0, 2, rng.uniform(-0.2, 0.05), (ao * 0.8, ao), 0.5, 0.35, 0.86, 1.0)
            if rng.random() < keep1:
                self.card(1, cell, root, d, ln, r, 1.0, 1, 0.0, (ao * 0.8, ao), 0.5, 0.35, 0.86, 1.0)


def lodgepole(seed, H, R, start, n, foot, dead, lean=0.6, keep1=0.42, wander=0.12):
    t = Tree(seed, H, R, foot, lean, wander)
    t.trunk("pine")
    # Narrow, ragged: widest a third of the way up the crown, never a cone.
    t.crown("pine", start, n, lambda s: (0.62 + 0.5 * np.sin(np.pi * min(s * 1.25 + 0.15, 1))) * (1 - s) ** 0.42, lambda s: -0.22 + 1.05 * s**1.3, 0.75, -0.05, keep1)
    t.leader("pine", min(1.5, H * 0.12))
    t.stubs(start * 0.35, start * 1.05, dead, min(1.0, R * 0.75))
    return t


def young(seed, H, R, start, n, foot, lean=1.0, keep1=0.45):
    t = Tree(seed, H, R, foot, lean, 0.05)
    t.trunk("pine")
    t.crown("pine", start, n, lambda s: (1 - s) ** 0.62 * (0.86 + 0.2 * np.sin(s * 9)), lambda s: 0.12 + 0.85 * s, 0.7, 0.10, keep1, 0.05)
    t.leader("pine", min(1.0, H * 0.2))
    return t


def spruce(seed, H, R, start, n, foot, power, keep1=0.5, gaps=0.06, droop=-0.16):
    t = Tree(seed, H, R, foot, 0.4, 0.05)
    t.trunk("pine", dark=0.8)
    t.crown("fir", start, n, lambda s: (1 - s) ** power * (0.95 + 0.12 * np.sin(s * 23)) + 0.03, lambda s: -0.32 + 0.95 * s**1.6, 0.42, droop, keep1, gaps, True, 1.05)
    t.leader("fir", min(1.4, H * 0.09), 0.6)
    return t


def snag(seed, H, foot, n, reach, lean, broken, lo=0.2):
    t = Tree(seed, H, 1.0, foot, lean, 0.10)
    t.trunk("snag", H if broken else H * 0.995, broken)
    t.stubs(lo, 0.97, n, reach, 0.5, -0.15, 0.7, 1.0)
    return t


def all_trees():
    return {
        # closed stand, common form, open-grown
        "lodgepole_0": lodgepole(11, 19.0, 1.30, 0.58, 92, 0.125, 34),
        "lodgepole_1": lodgepole(12, 17.0, 1.45, 0.42, 124, 0.135, 26),
        "lodgepole_2": lodgepole(13, 14.0, 1.75, 0.13, 156, 0.150, 8, 1.2),
        # subalpine fir spire, Engelmann spruce, an old ragged one
        "spruce_0": spruce(21, 18.0, 1.55, 0.03, 120, 0.150, 0.72, 0.5),
        "spruce_1": spruce(22, 22.0, 2.40, 0.04, 140, 0.210, 0.68, 0.5),
        "spruce_2": spruce(23, 16.0, 1.80, 0.12, 100, 0.160, 0.60, 0.5, 0.2, -0.22),
        "snag_0": snag(31, 14.0, 0.125, 40, 0.6, 1.5, True, 0.25),
        "snag_1": snag(32, 17.0, 0.125, 90, 1.05, 1.0, False),
        "snag_2": snag(33, 11.0, 0.140, 30, 0.8, 9.0, True),
        # pines that came up after the fires of 1988
        "young_0": young(41, 6.5, 1.20, 0.06, 100, 0.065),
        "young_1": young(42, 4.5, 1.00, 0.03, 72, 0.045),
        "young_2": young(43, 8.5, 1.30, 0.16, 116, 0.080),
    }
