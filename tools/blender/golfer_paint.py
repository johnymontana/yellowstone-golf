"""Bakes the golfer's fine parts to one atlas and paints cloth, leather and skin on it (numpy, no render engine)."""
import math

import bpy  # noqa: F401  mathutils comes with it
import numpy as np
from mathutils import Vector
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt, gaussian_filter, map_coordinates, maximum_filter
from scipy.signal import fftconvolve
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

from golfer_anim import X, Y, norm
from golfer_mesh import Mesh, nearest

ease = lambda a, b, x: np.clip((x - a) / (b - a), 0, 1) ** 2 * (3 - 2 * np.clip((x - a) / (b - a), 0, 1))
lin = lambda c: np.where(np.asarray(c) <= 0.04045, np.asarray(c) / 12.92, ((np.asarray(c) + 0.055) / 1.055) ** 2.4)
srgb = lambda c: np.where(c <= 0.0031308, c * 12.92, 1.055 * np.clip(c, 1e-8, None) ** (1 / 2.4) - 0.055)
hexa = lambda h: np.array([int(h[i : i + 2], 16) / 255 for i in (1, 3, 5)])


def islands(m):
    """Island number of each triangle: triangles that share an edge with the same uvs on both sides."""
    e = {}
    a, b = [], []
    for i, t in enumerate(m.t):
        for k in range(3):
            j = (k + 1) % 3
            q = sorted([(int(t[k]), *np.round(m.uv[i, k], 5)), (int(t[j]), *np.round(m.uv[i, j], 5))])
            o = e.setdefault(tuple(q), i)
            if o != i:
                a.append(o)
                b.append(i)
    return connected_components(coo_matrix((np.ones(len(a)), (a, b)), shape=(len(m.t),) * 2), directed=False)[1]


def pack(parts, grid=320, pad=1):
    """One uv layout for all coarse parts, islands at their true size times p.res. Greedy, by bitmaps, largest first."""
    items = []
    for p in parts:
        m = p.lo
        k = islands(m)
        p.new = np.zeros_like(m.uv)
        area = np.linalg.norm(np.cross(m.v[m.t[:, 1]] - m.v[m.t[:, 0]], m.v[m.t[:, 2]] - m.v[m.t[:, 0]]), axis=1)
        d1, d2 = m.uv[:, 1] - m.uv[:, 0], m.uv[:, 2] - m.uv[:, 0]
        flat = np.abs(d1[:, 0] * d2[:, 1] - d2[:, 0] * d1[:, 1])
        for i in range(k.max() + 1):
            f = np.nonzero(k == i)[0]
            u = m.uv[f] - m.uv[f].reshape(-1, 2).mean(0)
            u = u * math.sqrt(area[f].sum() / max(flat[f].sum(), 1e-12)) * p.res
            # Turn to the smallest box.
            q = u.reshape(-1, 2)
            best = min(np.radians(np.arange(0, 90, 3)), key=lambda a: np.prod(np.ptp(q @ [[math.cos(a), -math.sin(a)], [math.sin(a), math.cos(a)]], axis=0)))
            u = u @ [[math.cos(best), -math.sin(best)], [math.sin(best), math.cos(best)]]
            items.append([p, f, u - u.reshape(-1, 2).min(0), area[f].sum() * p.res**2])
    items.sort(key=lambda i: -np.prod(np.ptp(i[2].reshape(-1, 2), axis=0)))
    quarter = np.array([[0.0, 1], [-1, 0]])

    def bitmap(u):
        w, h = (np.ceil(u.reshape(-1, 2).max(0) * grid).astype(int) + 1 + 2 * pad).tolist()
        im = Image.new('L', (w, h))
        d = ImageDraw.Draw(im)
        for t in u * grid + pad:
            d.polygon([tuple(x) for x in t], fill=1, outline=1)
        return maximum_filter(np.asarray(im), 1 + 2 * pad)

    def place(scale):
        used = np.zeros((grid, grid), np.float32)
        out = []
        for p, f, u, _ in items:
            best = None
            for r in range(2 if len(f) > 40 else 1):
                q = u * scale
                for _ in range(r):
                    q = q @ quarter
                q = q - q.reshape(-1, 2).min(0)
                b = bitmap(q)
                if b.shape[0] > grid or b.shape[1] > grid:
                    continue
                hit = fftconvolve(used, b[::-1, ::-1].astype(np.float32), mode='valid')
                y, x = np.nonzero(hit < 0.5)
                if len(y):
                    j = np.argmin(np.maximum(x + b.shape[1], y + b.shape[0]) * 1.0 + 0.2 * np.minimum(x, y))
                    s = max(x[j] + b.shape[1], y[j] + b.shape[0])
                    if best is None or s < best[0]:
                        best = (s, y[j], x[j], b, q)
            if best is None:
                return None
            _, y, x, b, q = best
            used[y : y + b.shape[0], x : x + b.shape[1]] += b
            out.append((q + (np.array([x, y]) + pad) / grid))
        return out

    lo, hi, done = 0.0, 1.3 / math.sqrt(sum(i[3] for i in items) / 2), None
    for _ in range(9):
        mid = (lo + hi) / 2 if lo else hi * 0.75
        got = place(mid)
        if got:
            lo, done = mid, got
        else:
            hi = mid
    for (p, f, _, _), q in zip(items, done):
        p.new[f] = q
    for p in parts:
        p.lo.uv = p.new
    return lo


def raster(m, size):
    """Texels covered by the uv layout of m: (row, column, triangle, barycentric)."""
    rows, cols, tris, bars = [], [], [], []
    uv = m.uv * [size, -size] + [0, size] - 0.5
    for i, (a, b, c) in enumerate(uv):
        lo = np.floor(np.minimum(np.minimum(a, b), c)).astype(int) - 1
        hi = np.ceil(np.maximum(np.maximum(a, b), c)).astype(int) + 1
        x, y = np.meshgrid(np.arange(max(lo[0], 0), min(hi[0], size - 1) + 1), np.arange(max(lo[1], 0), min(hi[1], size - 1) + 1))
        d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(d) < 1e-9 or not x.size:
            continue
        w1 = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / d
        w2 = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / d
        w0 = 1 - w1 - w2
        e = 0.7 / math.sqrt(abs(d))
        k = (w0 >= -e) & (w1 >= -e) & (w2 >= -e)
        if k.any():
            rows.append(y[k])
            cols.append(x[k])
            tris.append(np.full(k.sum(), i))
            bars.append(np.stack([w0[k], w1[k], w2[k]], 1))
    return np.concatenate(rows), np.concatenate(cols), np.concatenate(tris), np.concatenate(bars)


def occlusion(m, others, reach=0.07, rays=40):
    """How open each vertex of m is, looking only a hand's width around."""
    n = m.normals()
    trees = [o.tree() for o in others]
    k = np.arange(rays) + 0.5
    z = np.sqrt(1 - k / rays)
    a = k * 2.399963
    dirs = np.stack([np.cos(a) * np.sqrt(1 - z * z), np.sin(a) * np.sqrt(1 - z * z), z], 1)
    out = np.zeros(len(m.v))
    for i in range(len(m.v)):
        t = norm(np.cross(X if abs(n[i][0]) < 0.8 else Y, n[i]))
        B = np.stack([t, np.cross(n[i], t), n[i]], 1)
        o = Vector(m.v[i] + n[i] * 0.0012)
        s = 0.0
        for d in dirs @ B.T:
            d = Vector(d)
            far = reach
            for tree in trees:
                h = tree.ray_cast(o, d, far)
                if h[0] is not None:
                    far = h[3]
            s += (far / reach) ** 0.7
        out[i] = s / rays
    e, _ = m.edges()
    c = np.bincount(e.ravel(), minlength=len(out))
    for _ in range(2):
        q = np.bincount(e[:, 0], out[e[:, 1]], len(out)) + np.bincount(e[:, 1], out[e[:, 0]], len(out))
        out = out * 0.5 + q / np.maximum(c, 1) * 0.5
    return out


# ---------------------------------------------------------------- noise and image lookups


def hash3(i):
    i = i.astype(np.uint32)
    h = i[..., 0] * np.uint32(374761393) + i[..., 1] * np.uint32(668265263) + i[..., 2] * np.uint32(2147483647 // 3)
    h = (h ^ (h >> np.uint32(13))) * np.uint32(1274126177)
    return ((h ^ (h >> np.uint32(16))) & np.uint32(0xFFFFFF)) / float(0xFFFFFF)


def noise(p):
    """Value noise in -1..1, one cell per unit."""
    i = np.floor(p).astype(np.int64)
    f = p - i
    f = f * f * (3 - 2 * f)
    out = 0
    for x in (0, 1):
        for y in (0, 1):
            for z in (0, 1):
                w = (f[:, 0] if x else 1 - f[:, 0]) * (f[:, 1] if y else 1 - f[:, 1]) * (f[:, 2] if z else 1 - f[:, 2])
                out = out + w * hash3(i + [x, y, z])
    return out * 2 - 1


def fbm(p, octaves=3):
    return sum(noise(p * 2**k + 17.3 * k) * 0.5**k for k in range(octaves)) / (2 - 0.5 ** (octaves - 1))


class Picture:
    def __init__(self, path):
        a = np.asarray(Image.open(path)).astype(np.float32) / 255
        self.a = a if a.ndim == 3 else a[..., None]

    def __call__(self, uv):
        h, w = self.a.shape[:2]
        x, y = uv[:, 0] * w - 0.5, (1 - uv[:, 1]) * h - 0.5
        return np.stack([map_coordinates(self.a[..., k], [y, x], order=1, mode='nearest') for k in range(self.a.shape[2])], 1)


class Texels:
    """Everything known about the texels of one part."""

    def __init__(self, p, size, ao):
        self.part = p
        self.row, self.col, tri, b = raster(p.lo, size)
        lo, hi = p.lo, p.hi
        self.p = np.einsum('nk,nkj->nj', b, lo.v[lo.t[tri]])
        n = np.einsum('nk,nkj->nj', b, lo.normals()[lo.t[tri]])
        self.n = n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-9)
        self.tri = tri
        # Cap and collar are double at their edges: look from outside.
        if p.name == 'cap':
            # Crown, peak and button each from their own, or the peak's colour bleeds up the crown.
            i, w = np.zeros(len(tri), int), np.zeros((len(tri), 3))
            for k in range(3):
                me = p.kinds[0][tri] == k
                of = np.nonzero(p.kinds[1] == k)[0]
                j, w[me] = nearest((self.p + self.n * 0.0018)[me], Mesh(hi.v, hi.t[of], hi.uv[of]))
                i[me] = of[j]
        elif p.name == 'collar':
            i, w = nearest(self.p + self.n * 0.0018, hi)
        else:
            # Where sleeve and chest or two fingers touch, the nearest point may be on the wrong one.
            i, w = nearest(self.p, hi)
            r = np.einsum('nk,nkj->nj', b, lo.rest[lo.t[tri]])
            bad = np.linalg.norm(np.einsum('nk,nkj->nj', w, hi.rest[hi.t[i]]) - r, axis=1) > 0.015
            if bad.any():
                i[bad], w[bad] = nearest(r[bad], hi.as_built())
        at = lambda A: np.einsum('nk,nk...->n...', w, A[hi.t[i]])
        self.N = at(hi.normals())
        self.N /= np.linalg.norm(self.N, axis=1, keepdims=True) + 1e-12
        self.rest = at(hi.rest)
        self.uv = np.einsum('nk,nkj->nj', w, hi.uv[i])
        self.ao = at(ao)
        self.w = at(hi.w)
        self.hi_tri = i
        # Surface directions of the source uvs, for source normal maps.
        q, u = hi.v[hi.t[i]], hi.uv[i]
        e1, e2, d1, d2 = q[:, 1] - q[:, 0], q[:, 2] - q[:, 0], u[:, 1] - u[:, 0], u[:, 2] - u[:, 0]
        det = d1[:, 0] * d2[:, 1] - d2[:, 0] * d1[:, 1]
        det = np.where(np.abs(det) < 1e-14, 1e-14, det)[:, None]
        T = (e1 * d2[:, 1:] - e2 * d1[:, 1:]) / det
        B = (e2 * d1[:, :1] - e1 * d2[:, :1]) / det
        self.T, self.B = (v / (np.linalg.norm(v, axis=1, keepdims=True) + 1e-12) for v in (T, B))
        # Texel size on the body, for bump slopes.
        a = np.linalg.norm(np.cross(lo.v[lo.t[:, 1]] - lo.v[lo.t[:, 0]], lo.v[lo.t[:, 2]] - lo.v[lo.t[:, 0]]), axis=1).sum()
        d1, d2 = lo.uv[:, 1] - lo.uv[:, 0], lo.uv[:, 2] - lo.uv[:, 0]
        b = np.abs(d1[:, 0] * d2[:, 1] - d2[:, 0] * d1[:, 1]).sum()
        self.mm = 1000 * math.sqrt(a / b) / size
        self.color = np.full((len(tri), 3), 0.5)
        self.rough = np.full(len(tri), 0.8)
        self.metal = np.zeros(len(tri))
        self.high = np.zeros(len(tri))  # bump, metres

    def detail(self, nm, strength):
        """Bend the normal by a tangent-space normal map that lives in the source uvs."""
        self.N = self.N + self.T * ((nm[:, :1] * 2 - 1) * strength) + self.B * ((nm[:, 1:2] * 2 - 1) * strength)
        self.N /= np.linalg.norm(self.N, axis=1, keepdims=True)


def seams(m, rest=True, step=0.004):
    """Points along the seams of a garment: edges where the uvs are cut, and open borders."""
    e = {}
    for i, t in enumerate(m.t):
        for k in range(3):
            a, b = t[k], t[(k + 1) % 3]
            q = (tuple(np.round(m.uv[i, k], 5)), tuple(np.round(m.uv[i, (k + 1) % 3], 5)))
            key, val = ((a, b), q) if a < b else ((b, a), q[::-1])
            e.setdefault(key, []).append(val)
    v = m.rest if rest else m.v
    cut, rim = [], []
    for (a, b), q in e.items():
        out = cut if len(q) == 2 and q[0] != q[1] else rim if len(q) == 1 else None
        if out is not None:
            n = max(int(np.linalg.norm(v[a] - v[b]) / step), 1) + 1
            out.append(v[a] + (v[b] - v[a]) * np.linspace(0, 1, n)[:, None])
    far = np.array([[9.0, 9, 9]])
    return (np.concatenate(q) if q else far for q in (cut, rim))


def finish(parts_t, size, out, name):
    """Normals to the tangent space three.js derives from the uvs, padding, files."""
    color = np.zeros((size, size, 3))
    orm = np.zeros((size, size, 3))
    nor = np.zeros((size, size, 3))
    have = np.zeros((size, size), bool)
    for x in parts_t:
        lo = x.part.lo
        # Bump: slope of the height over neighbouring texels, only inside the same part.
        H = np.full((size, size), np.nan)
        H[x.row, x.col] = x.high
        gx = (np.roll(H, -1, 1) - np.roll(H, 1, 1)) / 2
        gy = (np.roll(H, 1, 0) - np.roll(H, -1, 0)) / 2
        gx, gy = (np.nan_to_num(g[x.row, x.col]) for g in (gx, gy))
        px = x.mm / 1000
        uv = lo.uv[x.tri]
        q = lo.v[lo.t[x.tri]]
        # getTangentFrame() in three's normal map chunk, for a right-handed screen.
        e0, e1 = q[:, 1] - q[:, 0], q[:, 2] - q[:, 0]
        s0, s1 = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
        n = x.n
        a, b = np.cross(e1, n), np.cross(n, e0)
        g = np.sign(np.einsum('ij,ij->i', np.cross(e0, e1), n))[:, None]
        T = (a * s0[:, :1] + b * s1[:, :1]) * g
        B = (a * s0[:, 1:] + b * s1[:, 1:]) * g
        d = np.maximum((T * T).sum(1), (B * B).sum(1))[:, None]
        T, B = T / np.sqrt(d + 1e-30), B / np.sqrt(d + 1e-30)
        N = x.N - (T * (gx / px)[:, None] + B * (gy / px)[:, None])
        N /= np.linalg.norm(N, axis=1, keepdims=True)
        M = np.stack([T, B, n], 2)
        ok = np.abs(np.linalg.det(M)) > 1e-3
        t = np.tile([0.0, 0, 1], (len(n), 1))
        t[ok] = np.linalg.solve(M[ok], N[ok][..., None])[..., 0]
        t[:, 2] = np.maximum(t[:, 2], 0.25)
        t /= np.linalg.norm(t, axis=1, keepdims=True)
        nor[x.row, x.col] = t * 0.5 + 0.5
        color[x.row, x.col] = np.clip(x.color, 0, 1)
        orm[x.row, x.col] = np.stack([x.ao, x.rough, x.metal], 1)
        have[x.row, x.col] = True
    i = distance_transform_edt(~have, return_distances=False, return_indices=True)
    for a, n in ((color, 'color'), (nor, 'normal'), (orm, 'orm')):
        a = a[i[0], i[1]]
        Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).save(f'{out}/{name}_{n}.png')
    return have.mean()


# ---------------------------------------------------------------- the wardrobe

LOOK = dict(
    a=dict(top='#1f3a4d', trim='#c8ccc9', legs='#a3947a', cap='#d9d5ca', cap2='#1f3a4d', under='#4b5148', heel='#24323f', brow=(0.045, 0.032, 0.028), hair=(0.05, 0.04, 0.035)),
    b=dict(top='#8c3140', trim='#e6dfd0', legs='#c3c1b8', cap='#ece9e2', cap2='#8f3444', under='#5a5f5d', heel='#8f3444', brow=(0.085, 0.058, 0.045), hair=(0.085, 0.058, 0.045)),
)


def contrast(pic, sigma, lo=0.55, hi=1.4):
    """Light and dark detail of a photograph without its colour or its large shading."""
    lum = pic.a[..., :3] @ np.array([0.3, 0.59, 0.11], np.float32)
    q = Picture.__new__(Picture)
    q.a = np.clip(lum / (gaussian_filter(lum, sigma) + 0.02), lo, hi)[..., None]
    return q


def cloth(x, tint, seed, fuzz=0.06, weave=0.00005):
    """Dyed yarn: uneven colour at three scales, matt, a little fluff in the bump."""
    p = x.rest * 1000
    n = fbm(p / [2.2, 5.0, 2.2] + seed, 2)
    big = fbm(p / 60 + seed, 3)
    speck = noise(p / 1.1 + seed * 3)
    x.color = hexa(tint)[None] * (1 + fuzz * n + 0.05 * big + fuzz * 0.7 * speck)[:, None]
    x.rough = np.clip(0.86 + 0.05 * n, 0, 1)
    x.high += weave * (n + 0.6 * speck)


def sewn(x, cut, rim, gap=0.0028, stitch=True):
    """Seam grooves and double-stitched hems. cut, rim: points along seams and borders (rest pose)."""
    d = cKDTree(cut).query(x.rest)[0]
    x.high -= 0.0007 * np.exp(-((d / 0.0016) ** 2))
    x.color *= (1 - 0.25 * np.exp(-((d / 0.0014) ** 2)))[:, None]
    r = cKDTree(rim).query(x.rest)[0]
    if stitch:
        line = np.exp(-(((r - 0.018) / 0.0011) ** 2)) + np.exp(-(((d - gap * 1.6) / 0.0008) ** 2)) * 0.6
        dash = 0.6 + 0.4 * np.sign(np.sin((x.rest @ [1.0, 1.0, 1.0]) * 2600))
        x.high -= 0.00035 * line * dash
        x.color *= (1 - 0.13 * line)[:, None]
    return d, r


def ribs(x, mask, turn, count, deep=0.0005):
    """Knitted rib: ridges across the direction of turn (an angle in radians round the limb)."""
    s = np.cos(turn * count)
    x.high += deep * mask * s
    x.color *= (1 + 0.10 * mask * s)[:, None]


def zipper(x, bottom, tape, half=0.0021):
    """Zip down the front (rest pose z = 0)."""
    z = np.abs(x.rest[:, 2])
    on = (x.rest[:, 0] > 0.0) & (x.rest[:, 1] > bottom)
    fold = on * np.exp(-(((z - 0.0068) / 0.0012) ** 2))
    x.high += 0.0009 * on * ease(0.0055, 0.0072, z) * (1 - ease(0.012, 0.02, z)) - 0.0004 * fold
    x.color *= (1 - 0.3 * fold)[:, None]
    k = on & (z < 0.0055)
    x.color[k] = hexa(tape) * 0.75
    x.rough[k] = 0.8
    k = on & (z < half)
    tooth = 0.5 + 0.5 * np.sign(np.sin(x.rest[:, 1] * 2 * np.pi / 0.0026))
    x.color[k] = (0.42 + 0.30 * tooth[k])[:, None] * np.array([1.0, 0.98, 0.94])
    x.metal[k], x.rough[k] = 0.85, 0.35
    x.high[k] += 0.0006 * tooth[k]


def combed(x, c, look, eye):
    """Hair drawn back tightly to a ponytail: strands run from the hairline to the tie."""
    r = x.rest
    edge = eye + np.interp(r[:, 0], (-0.12, -0.05, -0.02, 0.0, 0.03, 0.055, 0.095, 0.13), (-0.080, -0.080, -0.058, -0.004, -0.006, 0.02, 0.048, 0.056))
    q = r - [-0.066, eye + 0.046, 0]
    far = np.linalg.norm(q, axis=1)
    # Direction from the tie, so that noise is long along a strand and narrow across it.
    d = q / (far[:, None] + 1e-6)
    lines = noise(np.concatenate([d * 95, far[:, None] * 8], 1)[:, :3] + far[:, None] * 6) * 0.6 + noise(d * 230 + far[:, None] * 5) * 0.4
    a = ease(-0.004, 0.005, r[:, 1] - edge + 0.006 * lines)
    ear = (np.abs(r[:, 2]) > 0.071) & (r[:, 1] < eye + 0.03) & (r[:, 0] > -0.035) & (r[:, 0] < 0.02)
    a *= ~ear
    tone = np.array(look['hair']) * np.clip(1.25 + 0.8 * lines, 0.4, 2.4)[:, None]
    c[:] = c * (1 - a)[:, None] + tone * a[:, None]
    x.high += 0.00022 * lines * a
    x.rough = x.rough * (1 - a) + (0.46 - 0.06 * lines) * a


def paint(who, parts, meta, files, H, rig, size, out, log=print):
    """files: paths of the source pictures. Writes <out>/<who>_{color,normal,orm}.png."""
    look = LOOK[who]
    GH, PH, H0 = meta['head']
    names = meta['names']
    fine = [p.hi for p in parts if p.name not in ('eyes', 'mouth')]
    pics = {k: Picture(v) for k, v in files.items()}
    jeans = contrast(pics['legs'], 50)
    leather = contrast(pics['shoes'], 24, 0.45, 1.35)
    pore = contrast(pics['skin'], 5, 0.8, 1.2)
    soft = Picture.__new__(Picture)
    soft.a = np.clip(gaussian_filter(pics['brows'].a[..., -1], pics['brows'].a.shape[0] / 110) * 1.35, 0, 1)[..., None]
    todo = []
    neck_top = max(rig.j('neck_01')[1], 0)
    for p in parts:
        # Coarse enough for the ray count: occlusion on the shipped vertices is too coarse, on the fine ones too slow.
        src = p.start if len(p.hi.v) > 12000 else p.hi
        o = occlusion(src, fine) if p.name not in ('eyes', 'mouth') else np.ones(len(src.v))
        if src is p.hi:
            ao = o
        else:
            i, w = nearest(p.hi.rest, src.as_built())
            ao = np.einsum('nk,nk->n', w, o[src.t[i]])
        x = Texels(p, size, ao)
        log(who, p.name, 'texels', len(x.row), f'{x.mm:.2f} mm')
        r = x.rest
        n = p.name
        if n == 'head' or n.startswith('hand'):
            c = pics['skin'](x.uv)[:, :3]
            fleck = fbm(r * 1000 / 9.0, 3)
            c = c * (1 + 0.035 * fleck)[:, None]
            x.high += 0.00010 * (pore(x.uv)[:, 0] - 1) * 2 + 0.000025 * noise(r * 1000 / 0.9)
            x.rough = 0.58 + 0.05 * fleck
            if n == 'head':
                for asset, reach in (('brows', 0.006), ('lashes', 0.0016)):
                    m = Mesh((H[asset + '_v'] - H0) @ GH.T + PH, H[asset + '_t'], H[asset + '_u'])
                    k = np.nonzero(np.linalg.norm(r - [H['eyes_v'][:, 0].mean(), meta['eye'] + 0.005, 0], axis=1) < 0.085)[0]
                    i, w = nearest(x.p[k], m)
                    q = np.einsum('nk,nkj->nj', w, m.v[m.t[i]])
                    d = np.linalg.norm(q - x.p[k], axis=1)
                    if asset == 'brows':
                        a = soft(np.einsum('nk,nkj->nj', w, m.uv[i]))[:, 0] * (1 - ease(reach * 0.6, reach, d)) * 0.92
                    else:
                        a = (1 - ease(0.0004, reach, d)) * 0.75
                    c[k] = c[k] * (1 - a)[:, None] + np.array(look['brow']) * a[:, None]
                # Lips and the wings of the nose shine a little more; cropped hair does not shine.
                dark = c.max(1) < 0.2
                x.rough = np.where(dark, 0.85, x.rough)
                if who == 'b':
                    combed(x, c, look, meta['eye'])
            x.color = c
            if n == 'hand_l':
                w, e = rig.j('hand_l'), rig.j('lowerarm_l')
                along = (r - w) @ norm(w - e)
                on = ease(-0.0305, -0.0295, along)
                g = np.tile(hexa('#e4e0d6'), (len(r), 1)) * (1 + 0.03 * fbm(r * 1000 / 14, 3))[:, None]
                hem = np.exp(-(((along + 0.0275) / 0.0012) ** 2))
                g *= (1 - 0.35 * hem)[:, None]
                hand = rig.hand['l']
                back = -(x.rest - w) @ hand['n']
                side = (x.rest - w) @ hand['t']
                # Closing tab on the back of the hand.
                tab = (along > -0.022) & (along < 0.006) & (np.abs(side) < 0.024) & (back > 0.002)
                edge = tab & ((along < -0.0205) | (along > 0.0045) | (np.abs(side) > 0.0225))
                g[tab] *= 0.90
                g[edge] *= 0.72
                x.high += 0.0006 * tab + 0.0003 * on * fbm(r * 1000 / 3.2, 2) + 0.0008 * on
                x.color = x.color * (1 - on)[:, None] + g * on[:, None]
                x.rough = x.rough * (1 - on) + 0.62 * on
        elif n in ('top', 'collar'):
            cloth(x, look['top'], 3.0, 0.07)
            cut, rim = seams(p.hi)
            if n == 'top':
                d, b = sewn(x, cut, rim, stitch=True)
            low, bottom = p.hi.rest[:, 1].min(), neck_top - 0.155
            if n == 'top':
                if who == 'b':
                    # Two bands across the chest.
                    body = 1 - x.w[:, [names.index(q + s) for q in ('upperarm_', 'upperarm_tw_', 'lowerarm_') for s in 'lr']].sum(1)
                    y = r[:, 1] - (bottom - 0.034)
                    for y0, y1 in ((0.0, 0.021), (-0.0095, -0.0045)):
                        on = (body > 0.5) * ease(y0 - 0.0006, y0 + 0.0006, y) * (1 - ease(y1 - 0.0006, y1 + 0.0006, y))
                        x.color = x.color * (1 - on)[:, None] + x.color / hexa(look['top']) * hexa(look['trim']) * on[:, None]
                ribs(x, 1 - ease(low + 0.046, low + 0.049, r[:, 1]), np.arctan2(r[:, 2], r[:, 0] - 0.04), 90)
                for s in 'lr':
                    w, e = rig.j('hand_' + s), rig.j('lowerarm_' + s)
                    f = norm(w - e)
                    far = (p.hi.rest[np.sign(p.hi.rest[:, 2]) == (-1 if s == 'l' else 1)] - e) @ f
                    u = norm(np.cross(f, Y))
                    q = r - e
                    turn = np.arctan2(q @ np.cross(u, f), q @ u)
                    ribs(x, ease(far.max() - 0.052, far.max() - 0.049, q @ f) * (r[:, 2] * (-1 if s == 'l' else 1) > 0.2), turn, 34)
            zipper(x, bottom, look['top'])
        elif n == 'legs':
            cloth(x, look['legs'], 9.0, 0.035, 0.00003)
            q = jeans(x.uv)[:, 0]
            x.color *= (q**0.28)[:, None]
            x.detail(pics['legs_n'](x.uv), 0.6)
            sewn(x, *seams(p.hi), stitch=True)
            x.rough = np.full(len(r), 0.84)
        elif n == 'shoes':
            q = leather(x.uv)[:, 0]
            c = hexa('#dedad0')[None] * (q**0.75)[:, None] * (1 + 0.03 * fbm(r * 1000 / 12, 3))[:, None]
            x.rough = np.clip(0.48 + 0.1 * (1 - q), 0.3, 0.8)
            heel = p.hi.rest[:, 0].min()
            acc = ease(0.0, 0.002, heel + 0.062 + (r[:, 1] - 0.03) * 0.35 - r[:, 0]) * ease(0.026, 0.028, r[:, 1])
            c = c * (1 - acc)[:, None] + hexa(look['heel']) * (q**0.6 * acc)[:, None]
            sole = 1 - ease(0.0235, 0.0250, r[:, 1])
            c = c * (1 - sole)[:, None] + hexa('#c9c4b8') * (sole * (1 + 0.05 * fbm(r * 1000 / 7, 2)))[:, None]
            tread = 1 - ease(0.0085, 0.0095, r[:, 1])
            c = c * (1 - tread)[:, None] + hexa('#5d5a55') * tread[:, None]
            x.rough = np.where(sole > 0.5, 0.75, x.rough)
            # Turf and dew marks low on the shoe.
            dirt = np.clip(fbm(r * 1000 / 16, 3) * 1.4 - 0.1, 0, 1) * (1 - ease(0.006, 0.045, r[:, 1])) * 0.35
            c = c * (1 - dirt)[:, None] + hexa('#6b6143') * dirt[:, None]
            x.color = c
            x.detail(pics['shoes_n'](x.uv), 0.9)
        elif n == 'cap':
            cloth(x, look['cap'], 21.0, 0.03, 0.00004)
            kind = meta['cap_kind'][x.hi_tri]
            c0 = meta['cap_c']
            a = np.arctan2(r[:, 2], r[:, 0] - c0[0])
            rad = np.linalg.norm((r - c0)[:, [0, 2]], axis=1)
            top = p.hi.rest[:, 1].max()
            s6 = np.abs(((a / (2 * np.pi) * 6) + 0.5) % 1 - 0.5) * 2 * np.pi / 6 * rad
            crown = kind == 0
            x.high -= crown * 0.0007 * np.exp(-((s6 / 0.0012) ** 2))
            line = crown * np.exp(-(((s6 - 0.0042) / 0.0008) ** 2))
            x.high -= 0.0003 * line
            x.color *= (1 - 0.16 * line - 0.22 * crown * np.exp(-((s6 / 0.0012) ** 2)))[:, None]
            # Eyelets, one to a panel.
            mid = (np.abs(((a / (2 * np.pi) * 6)) % 1 - 0.5) * 2 * np.pi / 6) * rad
            e = np.hypot(mid, r[:, 1] - (top - 0.034))
            x.color *= (1 - crown * 0.75 * (1 - ease(0.0015, 0.0022, e)))[:, None]
            x.high += crown * 0.0005 * np.exp(-(((e - 0.0034) / 0.0010) ** 2))
            if who == 'b':
                # Opening above the strap, with the hair drawn through it.
                y0 = meta['cap_rim'][np.argmin(meta['cap_rim'][:, 0]), 1] + 0.017
                back = crown & (r[:, 0] < c0[0]) & (r[:, 1] > y0)
                q = np.hypot(r[:, 2] / 0.031, (r[:, 1] - y0) / 0.036)
                edge = crown & (r[:, 0] < c0[0]) & (r[:, 1] > y0 - 0.003) & (np.abs(q - 1.05) < 0.07)
                x.color[edge] *= 0.80
                x.high += 0.0006 * edge
                hole = back & (q < 1)
                lines = noise(np.stack([np.arctan2(r[:, 2], r[:, 1] - y0 - 0.03) * 22, q * 1.5, q * 0], 1))
                x.color[hole] = np.array(look['hair']) * ((1 + 0.7 * lines) * (1.1 - 0.7 * q**4))[hole, None]
                x.rough[hole] = 0.5
                x.high += hole * (0.0003 * lines - 0.0015)
                line = crown & (r[:, 0] < c0[0]) & (np.abs(r[:, 2]) < 0.05) & (np.abs(r[:, 1] - y0 + 0.004) < 0.0007)
                x.color[line] *= 0.8
            peak = kind == 1
            under = peak & (x.N @ GH @ Y < 0)
            tint = hexa(look['cap2'])
            x.color[peak] = tint * (x.color[peak] / hexa(look['cap']))
            x.color[under] = hexa(look['under']) * (1 + 0.05 * noise(r[under] * 1000 / 1.5))[:, None]
            front = r[:, 0] - np.interp(r[:, 2], *np.array(sorted(zip(meta['cap_rim'][:30, 2].tolist() + meta['cap_rim'][-30:, 2].tolist(), meta['cap_rim'][:30, 0].tolist() + meta['cap_rim'][-30:, 0].tolist()))).T)
            rows = peak * ~under * np.exp(-((((front % 0.0085) - 0.004) / 0.0008) ** 2))
            x.high -= 0.00035 * rows
            x.color *= (1 - 0.14 * rows)[:, None]
            knob = kind == 2
            x.color[knob] = tint
            # A small stitched ridge line on the front: two summits, nobody's trade mark.
            y0 = meta['cap_rim'][:, 1].max() + 0.024
            zz, yy = -r[:, 2], r[:, 1] - y0
            hill = lambda at, w, h: h * (1 - np.abs(zz - at) / w)
            shape = np.maximum(hill(-0.005, 0.017, 0.022), hill(0.011, 0.013, 0.014))
            on = crown & (r[:, 0] > c0[0]) & (yy > 0) & (yy < shape)
            snow = on & (yy > np.maximum(hill(-0.005, 0.017, 0.022) * 0.0 + 0.0135 + 0.0022 * np.abs(((zz * 220) % 2) - 1), 0))
            x.color[on] = tint
            x.color[snow] = hexa('#f4f2ec') if who == 'a' else hexa('#f7e9dc')
            x.high += 0.0006 * on + 0.0001 * on * np.sin((zz + yy) * 2 * np.pi / 0.0016)
        elif n == 'eyes':
            c = pics['eyes'](x.uv)[:, :3]
            # Less red in the iris than the source, and room for the lids' shade.
            grey = c @ np.array([0.3, 0.59, 0.11])
            x.color = (c * 0.55 + grey[:, None] * np.array([1.04, 0.99, 0.92]) * 0.45) * 0.66
            # What lids, lashes and brow keep off the ball: from above, and towards the corners.
            y = r[:, 1] - (r[:, 1].min() + r[:, 1].max()) / 2
            z = np.abs(np.abs(r[:, 2]) - (np.abs(r[:, 2]).min() + np.abs(r[:, 2]).max()) / 2)
            lid = (1 - 0.62 * ease(-0.003, 0.006, y)) * (1 - 0.4 * ease(0.005, 0.013, z))
            x.color *= lid[:, None]
            x.ao = 0.75 * lid
            x.rough = np.full(len(r), 0.12)
        elif n == 'mouth':
            x.color[:] = (0.035, 0.014, 0.012)
            x.rough[:] = 0.7
        x.ao = np.clip(x.ao, 0, 1) ** 1.15
        # Folds of the address pose open up in the swing.
        if p.name in ('top', 'legs'):
            x.ao = 0.55 + 0.45 * x.ao
        x.color = x.color * (0.80 + 0.20 * x.ao)[:, None]
        todo.append(x)
    fill = finish(todo, size, out, who)
    log(who, f'atlas {fill:.0%} full')
    return todo


def paint_hair(files, look, out, who, size=1024):
    """Ponytail strands: the source picture in the player's own hair colour."""
    im = Image.open(files['hair']).convert('RGBA').resize((size, size), Image.LANCZOS)
    a = np.asarray(im).astype(np.float32) / 255
    lum = a[..., :3] @ np.array([0.3, 0.59, 0.11], np.float32)
    k = a[..., 3] > 0.5
    lum = lum / max(float(np.median(lum[k])), 1e-3)
    c = np.array(look['hair'])[None, None] * np.clip(0.45 + 0.75 * lum, 0.3, 2.2)[..., None]
    # Colour runs on under the transparent parts, otherwise the strands get a pale fringe.
    i = distance_transform_edt(~k, return_distances=False, return_indices=True)
    c = c[i[0], i[1]]
    Image.fromarray((np.clip(np.dstack([c, a[..., 3]]), 0, 1) * 255 + 0.5).astype(np.uint8)).save(f'{out}/{who}_hair.png')
