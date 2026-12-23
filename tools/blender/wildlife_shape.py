"""
Solid modelling for the animals: every body is a sum of soft primitives (lofts, tapered capsules,
ellipsoids) that knows which bone each part belongs to. The surface comes from marching cubes and is then
thinned and put back on the exact shape, so silhouettes stay round at low triangle counts.

Model frame: metres, x forward (nose), y up, z to the animal's right, feet at y = 0.
"""
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.spatial import cKDTree
from skimage.measure import marching_cubes

V = lambda *a: np.array(a, float)


def smin(a, b, k):
    """Cubic smooth minimum; k is the width of the blend."""
    if k <= 0:
        return np.minimum(a, b)
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * h * k / 6


class Part:
    def __init__(self, fn, lo, hi, k, cut=False):
        self.fn, self.lo, self.hi, self.k, self.cut = fn, np.asarray(lo, float), np.asarray(hi, float), k, cut


class Solid:
    """Parts are given for the right side (z >= 0) and mirrored."""

    def __init__(self):
        self.parts = []

    def add(self, fn, lo, hi, k=0.04, cut=False):
        self.parts.append(Part(fn, lo, hi, k, cut))

    def capsule(self, a, b, ra, rb, k=0.04, flat=1.0, cut=False):
        """Tapered capsule from a to b. `flat` < 1 makes it narrow from side to side."""
        a, b = np.asarray(a, float), np.asarray(b, float)
        ab = b - a
        L2 = max(ab @ ab, 1e-9)

        def fn(x, y, z):
            t = np.clip(((x - a[0]) * ab[0] + (y - a[1]) * ab[1] + (z - a[2]) * ab[2]) / L2, 0, 1)
            r = ra + (rb - ra) * t
            q = np.sqrt((x - a[0] - ab[0] * t) ** 2 + (y - a[1] - ab[1] * t) ** 2 + ((z - a[2] - ab[2] * t) / flat) ** 2)
            return (q - r) * min(1.0, flat * 1.15)

        m = max(ra, rb)
        self.add(fn, np.minimum(a, b) - m, np.maximum(a, b) + m, k, cut)

    def chain(self, pts, k=0.03):
        """Capsules through (x, y, z, r[, flat]) points."""
        for p, q in zip(pts, pts[1:]):
            f = min(p[4] if len(p) > 4 else 1, q[4] if len(q) > 4 else 1)
            self.capsule(p[:3], q[:3], p[3], q[3], k, f)

    def ellipsoid(self, c, r, k=0.04, pitch=0.0, cut=False, yaw=0.0):
        """Ellipsoid with radii r along its own x, y, z; pitch turns the nose up, yaw turns it to the right."""
        c, r = np.asarray(c, float), np.asarray(r, float)
        cp, sp = np.cos(np.radians(pitch)), np.sin(np.radians(pitch))
        cy, sy = np.cos(np.radians(yaw)), np.sin(np.radians(yaw))

        def fn(x, y, z):
            dx, dy, dz = x - c[0], y - c[1], z - c[2]
            dx, dz = dx * cy + dz * sy, -dx * sy + dz * cy
            u, v = dx * cp + dy * sp, -dx * sp + dy * cp
            k0 = np.sqrt((u / r[0]) ** 2 + (v / r[1]) ** 2 + (dz / r[2]) ** 2) + 1e-9
            k1 = np.sqrt((u / r[0] ** 2) ** 2 + (v / r[1] ** 2) ** 2 + (dz / r[2] ** 2) ** 2) + 1e-9
            return k0 * (k0 - 1) / k1

        m = np.full(3, r.max())
        self.add(fn, c - m, c + m, k, cut)

    def loft(self, rows, k=0.04, origin=(0, 0, 0), pitch=0.0):
        """
        Body drawn by its outline. rows: (x, top, bottom, widest level, half width, upper exponent, lower exponent).
        Exponent 2 is an ellipse, less is a ridge, more is boxy. `pitch` tilts the whole loft about `origin`.
        """
        R = np.asarray(rows, float)
        o = np.asarray(origin, float)
        cp, sp = np.cos(np.radians(pitch)), np.sin(np.radians(pitch))
        f = [PchipInterpolator(R[:, 0], R[:, i]) for i in range(1, 7)]
        x0, x1 = R[0, 0], R[-1, 0]

        def fn(x, y, z):
            dx, dy = x - o[0], y - o[1]
            u, v = dx * cp + dy * sp, -dx * sp + dy * cp
            q = np.clip(u, x0, x1)
            top, bot, mid, w, nu, nl = (g(q) for g in f)
            up = v > mid
            h = np.where(up, top - mid, mid - bot)
            n = np.where(up, nu, nl)
            a, b = np.abs(v - mid), np.abs(z)
            e = ((a / np.maximum(h, 1e-4)) ** n + (b / np.maximum(w, 1e-4)) ** n + 1e-12) ** (1 / n)
            r = np.hypot(a, b)
            d = np.where(r > 1e-6, r - r / np.maximum(e, 1e-6), -np.minimum(h, w))
            past = np.abs(u - q)
            return np.where(past > 0, np.hypot(np.maximum(d, 0), past), d)

        ys = R[:, [1, 2]]
        c = np.array([[x0, ys.min()], [x0, ys.max()], [x1, ys.min()], [x1, ys.max()]])
        wx, wy = o[0] + c[:, 0] * cp - c[:, 1] * sp, o[1] + c[:, 0] * sp + c[:, 1] * cp
        self.add(fn, (wx.min(), wy.min(), -R[:, 4].max()), (wx.max(), wy.max(), R[:, 4].max()), k)

    def dist(self, p):
        p = np.asarray(p, float)
        x, y, z = p[..., 0], p[..., 1], np.abs(p[..., 2])
        d = np.full(x.shape, 1.0)
        for q in self.parts:
            e = q.fn(x, y, z)
            d = -smin(-d, e, q.k) if q.cut else smin(d, e, q.k)
        return d

    def grad(self, p, h=2e-3):
        g = np.stack([self.dist(p + np.eye(3)[i] * h) - self.dist(p - np.eye(3)[i] * h) for i in range(3)], -1)
        return g / np.maximum(np.linalg.norm(g, axis=-1, keepdims=True), 1e-9)

    def mesh(self, cell):
        """Dense triangles of the right half and their mirror image."""
        adds = [q for q in self.parts if not q.cut]
        lo = np.min([q.lo for q in adds], 0) - 3 * cell
        hi = np.max([q.hi for q in adds], 0) + 3 * cell
        lo[2] = -2 * cell
        n = np.ceil((hi - lo) / cell).astype(int) + 1
        ax = [lo[i] + np.arange(n[i]) * cell for i in range(3)]
        d = np.full(n, 1.0)
        for q in self.parts:
            m = q.k + 4 * cell
            s = tuple(slice(max(int((q.lo[i] - m - lo[i]) / cell), 0) if i < 2 else 0, int((q.hi[i] + m - lo[i]) / cell) + 2) for i in range(3))
            x, y, z = np.meshgrid(*[ax[i][s[i]] for i in range(3)], indexing='ij', sparse=True)
            x, y, z = np.broadcast_arrays(x, y, np.abs(z))
            e = q.fn(x, y, z)
            d[s] = -smin(-d[s], e, q.k) if q.cut else smin(d[s], e, q.k)
        # A cell plane lies exactly on z = 0, so the two halves can be welded there.
        v, f, _, _ = marching_cubes(d[:, :, 2:], 0.0, spacing=(cell,) * 3)
        v += [lo[0], lo[1], 0.0]
        v[np.abs(v[:, 2]) < 1e-6, 2] = 0
        f = f[:, ::-1]
        a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
        out = np.einsum('ij,ij->i', np.cross(b - a, c - a), self.grad((a + b + c) / 3))
        if out.sum() < 0:
            f = f[:, ::-1]
        return v, f

    def snap(self, p, steps=4):
        """Put points on the surface."""
        p = np.array(p, float)
        for _ in range(steps):
            p -= self.grad(p) * np.clip(self.dist(p), -0.02, 0.02)[:, None]
        return p

    def openness(self, p, n):
        """Sky the point can see through its own body, 0-1, from the distance field; ground below counts half."""
        o = np.zeros(len(p))
        for s, w in ((0.05, 0.36), (0.12, 0.28), (0.25, 0.22), (0.45, 0.14)):
            q = p + n * s
            o += w * np.clip(self.dist(q) / s, 0, 1)
        return np.clip(o, 0, 1) * (0.78 + 0.22 * np.clip(n[:, 1] * 0.5 + 0.5, 0, 1))


def nearest(src, dst):
    return cKDTree(src).query(dst)[1]
