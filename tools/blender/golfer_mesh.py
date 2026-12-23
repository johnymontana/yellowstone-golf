"""
Golfer meshes: takes the dressed and simulated body (golfer.py), adds the pieces that MakeHuman has no
asset for (quarter-zip collar, cap), cuts away skin that is under cloth, builds the two levels of detail
and bakes them to one atlas.

Works in golfer space (golfer_anim.py) at the address pose, which is also the bind pose of the final rig:
what the player looks at most has no skinning error at all.
"""
import math

import bpy
import numpy as np
from scipy.spatial import cKDTree
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from scipy.ndimage import gaussian_filter1d

from golfer_anim import X, Y, norm

# Blender (z up, facing -y) → golfer space.
B2G = np.array([[0, -1, 0], [0, 0, 1], [-1, 0, 0]], float)


class Mesh:
    """Triangles with corner uvs. rest: the same vertices on the body as built, used to place seams and prints."""

    def __init__(self, v, t, uv, rest=None, w=None):
        self.v, self.t = np.asarray(v, float), np.asarray(t, int)
        self.uv = np.asarray(uv, float)
        self.rest = self.v.copy() if rest is None else np.asarray(rest, float)
        self.w = w
        self.n = None

    def pick(self, keep):
        """Only the triangles in keep, without loose vertices."""
        t = self.t[keep]
        used = np.unique(t)
        new = np.full(len(self.v), -1)
        new[used] = np.arange(len(used))
        return Mesh(self.v[used], new[t], self.uv[keep], self.rest[used], None if self.w is None else self.w[used])

    def as_built(self):
        """The same mesh on the body as built, where nothing touches that is not joined."""
        return Mesh(self.rest, self.t, self.uv)

    def normals(self):
        if self.n is not None:
            return self.n
        n = np.cross(self.v[self.t[:, 1]] - self.v[self.t[:, 0]], self.v[self.t[:, 2]] - self.v[self.t[:, 0]])
        out = np.zeros_like(self.v)
        for k in range(3):
            np.add.at(out, self.t[:, k], n)
        return out / (np.linalg.norm(out, axis=1, keepdims=True) + 1e-12)

    def edges(self):
        e = np.sort(np.concatenate([self.t[:, [0, 1]], self.t[:, [1, 2]], self.t[:, [2, 0]]]), 1)
        return np.unique(e, axis=0, return_counts=True)

    def tree(self):
        return BVHTree.FromPolygons(self.v.tolist(), self.t.tolist())

    def smooth(self, w, steps=1):
        """Laplacian smoothing, w per vertex."""
        e, _ = self.edges()
        for _ in range(steps):
            s = np.zeros_like(self.v)
            n = np.zeros(len(self.v))
            for a, b in ((0, 1), (1, 0)):
                np.add.at(s, e[:, a], self.v[e[:, b]])
                np.add.at(n, e[:, a], 1)
            m = s / np.maximum(n, 1)[:, None]
            self.v += (m - self.v) * np.asarray(w).reshape(-1, 1)


def join(ms):
    o = np.cumsum([0] + [len(m.v) for m in ms])
    return Mesh(np.concatenate([m.v for m in ms]), np.concatenate([m.t + k for m, k in zip(ms, o)]), np.concatenate([m.uv for m in ms]), np.concatenate([m.rest for m in ms]), np.concatenate([m.w for m in ms]) if ms[0].w is not None else None)


def from_quads(v, f, u, rest, w=None):
    tri = f[:, 2] == f[:, 3]
    t = np.concatenate([f[:, :3], f[~tri][:, [0, 2, 3]]])
    return Mesh(v, t, np.concatenate([u[:, :3], u[~tri][:, [0, 2, 3]]]), rest, w)


def to_object(m, name):
    me = bpy.data.meshes.new(name)
    me.from_pydata((m.v @ B2G).tolist(), [], m.t.tolist())
    uv = me.uv_layers.new(name='uv')
    uv.data.foreach_set('uv', m.uv.reshape(-1).astype(np.float32))
    a = me.attributes.new('rest', 'FLOAT_VECTOR', 'POINT')
    a.data.foreach_set('vector', m.rest.reshape(-1).astype(np.float32))
    me.shade_smooth()
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


def object_mesh(o):
    bpy.context.view_layer.update()
    me = o.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    n = len(me.vertices)
    v = np.zeros(n * 3)
    me.vertices.foreach_get('co', v)
    r = np.zeros(n * 3)
    if 'rest' in me.attributes:
        me.attributes['rest'].data.foreach_get('vector', r)
    me.calc_loop_triangles()
    uv = me.uv_layers[0].data
    t = np.array([l.vertices[:] for l in me.loop_triangles])
    u = np.array([[uv[i].uv[:] for i in l.loops] for l in me.loop_triangles])
    return Mesh(v.reshape(-1, 3) @ B2G.T, t, u, r.reshape(-1, 3))


def decimate(m, count, keep=None):
    """About count triangles. keep: 0..1 per vertex, how much to spare it."""
    if count >= len(m.t):
        return m
    o = to_object(m, 'tmp')
    d = o.modifiers.new('d', 'DECIMATE')
    d.ratio = count / len(m.t)
    d.use_collapse_triangulate = True
    if keep is not None:
        g = o.vertex_groups.new(name='keep')
        for i, x in enumerate(keep):
            g.add([i], float(x), 'REPLACE')
        d.vertex_group = 'keep'
        d.invert_vertex_group = True
        d.vertex_group_factor = 1.0
    out = object_mesh(o)
    bpy.data.objects.remove(o)
    return out


def visible(m, others, rays=48, reach=0.5):
    """Which triangles can be seen from anywhere outside: some ray from their middle gets away."""
    n = np.cross(m.v[m.t[:, 1]] - m.v[m.t[:, 0]], m.v[m.t[:, 2]] - m.v[m.t[:, 0]])
    n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
    c = m.v[m.t].mean(1) + n * 0.0006
    trees = [m.tree()] + [o.tree() for o in others]
    k = np.arange(rays) + 0.5
    z = 1 - k / rays
    a = k * 2.399963
    dirs = np.stack([np.cos(a) * np.sqrt(1 - z * z), np.sin(a) * np.sqrt(1 - z * z), z], 1)
    out = np.zeros(len(c), bool)
    for i in range(len(c)):
        up = X if abs(n[i][0]) < 0.8 else Y
        t = norm(np.cross(up, n[i]))
        B = np.stack([t, np.cross(n[i], t), n[i]], 1)
        o = Vector(c[i])
        for d in dirs @ B.T:
            d = Vector(d)
            if all(tree.ray_cast(o, d, reach)[0] is None for tree in trees):
                out[i] = True
                break
    return out


def spread(m, keep, rings):
    """Grow a triangle selection by whole rings."""
    keep = keep.copy()
    for _ in range(rings):
        v = np.zeros(len(m.v), bool)
        v[m.t[keep]] = True
        keep = v[m.t].any(1)
    return keep


def transfer(lo, hi, what):
    """Per-vertex data of hi at the nearest surface points of lo."""
    i, b = nearest(lo.v, hi)
    return np.einsum('nk,nk...->n...', b, what[hi.t[i]])


def nearest(p, hi, tree=None):
    """Closest triangle and barycentric weights on hi for each point."""
    tree = tree or hi.tree()
    idx = np.zeros(len(p), int)
    q = np.zeros((len(p), 3))
    for k, x in enumerate(p.tolist()):
        h = tree.find_nearest(x)
        q[k], idx[k] = h[0], h[2]
    a, b, c = (hi.v[hi.t[idx, k]] for k in range(3))
    e0, e1, e2 = b - a, c - a, q - a
    d00, d01, d11, d20, d21 = (np.einsum('ij,ij->i', x, y) for x, y in ((e0, e0), (e0, e1), (e1, e1), (e2, e0), (e2, e1)))
    den = d00 * d11 - d01 * d01 + 1e-18
    v, w = (d11 * d20 - d01 * d21) / den, (d00 * d21 - d01 * d20) / den
    B = np.clip(np.stack([1 - v - w, v, w], 1), 0, 1)
    return idx, B / B.sum(1, keepdims=True)


def push_out(m, colliders, gap, steps=6, where=None):
    """Move vertices that sank into a collider back outside it, spreading the correction to their neighbours."""
    trees = [c.tree() for c in colliders]
    for k in range(steps):
        moved = np.zeros(len(m.v))
        for tree in trees:
            for i, p in enumerate(m.v):
                if where is not None and not where[i]:
                    continue
                q, n, _, _ = tree.find_nearest(Vector(p), 0.06)
                if q is None:
                    continue
                s = (Vector(p) - q).dot(n)
                if s < gap:
                    m.v[i] = q + n * gap
                    moved[i] = 1
        if k < steps - 1:
            e, _ = m.edges()
            near = moved.copy()
            for _ in range(2):
                np.maximum.at(near, e[:, 0], near[e[:, 1]])
                np.maximum.at(near, e[:, 1], near[e[:, 0]])
            m.smooth(near * 0.5, 2)
        if not moved.any():
            break


def boundary_loops(m):
    e, c = m.edges()
    e = e[c == 1]
    nxt = {}
    for a, b in e:
        nxt.setdefault(a, []).append(b)
        nxt.setdefault(b, []).append(a)
    loops, seen = [], set()
    for s in nxt:
        if s in seen:
            continue
        loop, cur, prev = [s], s, None
        seen.add(s)
        while True:
            q = [x for x in nxt[cur] if x != prev and x not in seen]
            if not q:
                break
            prev, cur = cur, q[0]
            seen.add(cur)
            loop.append(cur)
        loops.append(loop)
    return loops


def even_edge(m, loop, width=0.012):
    """Takes the steps out of an edge that was cut along whole faces."""
    sigma = width / np.linalg.norm(np.diff(m.v[loop], axis=0), axis=1).mean()
    for a in (m.v, m.rest):
        a[loop] = gaussian_filter1d(a[loop], sigma, axis=0, mode='wrap')


def grid(rows, closed=False):
    """Mesh from rows of points; uv runs along rows (u) and across them (v)."""
    rows = np.asarray(rows, float)
    R, K = rows.shape[:2]
    v = rows.reshape(-1, 3)
    t, u = [], []
    for i in range(R - 1):
        for k in range(K if closed else K - 1):
            q = (k + 1) % K
            a, b, c, d = i * K + k, i * K + q, (i + 1) * K + q, (i + 1) * K + k
            u0, u1, v0, v1 = k / K, (k + 1) / K, i / (R - 1), (i + 1) / (R - 1)
            t += [[a, b, c], [a, c, d]]
            u += [[(u0, v0), (u1, v0), (u1, v1)], [(u0, v0), (u1, v1), (u0, v1)]]
    return Mesh(v, t, u)


def collar(top, skin, neck, axis, height=0.047):
    """Stand-up collar of the quarter-zip, grown from the neck opening of the pullover: fine and coarse."""
    loop = max(boundary_loops(top), key=lambda l: np.mean((top.v[l] - neck) @ axis) if len(l) > 30 else -9)
    p = top.v[loop]
    r = top.rest[loop]
    # Even spacing round the loop.
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(np.vstack([p, p[:1]]), axis=0), axis=1))])
    q = np.linspace(0, s[-1], 57)[:-1]
    even = lambda a: np.stack([np.interp(q, s, np.append(a[:, k], a[0, k])) for k in range(3)], 1)
    p, r = even(p), even(r)
    p = gaussian_filter1d(p, 1.0, axis=0, mode='wrap')
    c = p.mean(0)
    out = p - c
    out -= (out @ axis)[:, None] * axis
    out /= np.linalg.norm(out, axis=1, keepdims=True)
    front = np.clip(out @ norm(X - (X @ axis) * axis), 0, 1)
    # How far each point of the top edge has to come in to sit just off the neck.
    tree = skin.tree()
    come = np.zeros(len(p))
    for i, o in enumerate(p + axis * height):
        h = tree.ray_cast(Vector(o), Vector(-out[i]), 0.12)
        come[i] = np.clip((h[3] if h[0] is not None else 0.02) - 0.006 - 0.009 * front[i], 0, 0.055)
    come = gaussian_filter1d(come, 2.5, mode='wrap')
    level = gaussian_filter1d((p - c) @ axis, 2, mode='wrap')
    lean = np.array([0.04, 0.34, 0.62, 0.84, 1.0])
    rows, rest = [], []
    for k, h in enumerate(np.linspace(0, 1, 5)):
        lift = height * h - level * (0.25 * h)
        rows.append(p + axis * lift[:, None] - out * (lean[k] * come)[:, None])
        rest.append(r + np.array([0, 1, 0]) * height * h)
    # A flange that runs on under the edge of the pullover, so that no gap opens between the two.
    near = cKDTree(top.v)
    normal = top.normals()[near.query(p)[1]]
    under = []
    for q, n in zip(p, normal):
        i = np.array(near.query_ball_point(q, 0.018))
        d = (top.v[i] - q).mean(0)
        under.append(q + norm(d - (d @ n) * n) * 0.012 - n * 0.003)
    rows.insert(0, np.array(under))
    rest.insert(0, r - [0, 0.012, 0])
    outer = len(rows)
    for deep, down in ((0.0026, -0.0006), (0.0036, 0.010)):
        rows.append(rows[outer - 1] - out * deep - axis * down)
        rest.append(rest[outer - 1] - [0, max(down, 0), 0])
    rows, rest = np.array(rows), np.array(rest)
    m = grid(rows, closed=True)
    m.rest = rest.reshape(-1, 3)
    if np.sum(m.normals()[: 56 * outer] * np.tile(out, (outer, 1))) < 0:
        m.t = m.t[:, ::-1]
        m.uv = m.uv[:, ::-1]
    face = (np.arange(len(m.v)) >= 56) & (np.arange(len(m.v)) < 56 * outer)
    before = m.v[56 * (outer - 1) : 56 * outer].copy()
    push_out(m, [skin], 0.006, 5, face)
    # The turned-in edge follows the outside.
    m.v[56 * outer :] += np.tile(m.v[56 * (outer - 1) : 56 * outer] - before, (len(rows) - outer, 1))
    pick = np.array([0, 1, 2, 3, 5, 6, 7])
    lo = grid(m.v.reshape(-1, 56, 3)[pick][:, ::2], closed=True)
    lo.rest = rest[pick][:, ::2].reshape(-1, 3)
    if np.sum(lo.normals()[: 28 * 5] * np.tile(out[::2], (5, 1))) < 0:
        lo.t, lo.uv = lo.t[:, ::-1], lo.uv[:, ::-1]
    return m, lo


def cap(head, eye_y, ease=0.0):
    """
    Golf cap on the head as built (facing +x, upright): six-panel crown, curved peak, button.
    Returns [fine crown, peak, button, coarse crown], its middle and the rim. An opening for hair is painted on.
    """
    tree = head.tree()
    top = head.v[:, 1].max()
    up = head.v[head.v[:, 1] > eye_y]
    c = np.array([(up[:, 0].min() + up[:, 0].max()) / 2, eye_y + (top - eye_y) * 0.30, 0.0])
    H = top - eye_y
    K = 120
    a = np.arange(K) / K * 2 * math.pi
    # Rim height above the eyes: over the brow at the front, above the ears, low at the back.
    cos = np.cos(a)
    rim = eye_y + H * np.interp(cos, (-1, -0.35, 0.25, 1), (0.02, 0.30, 0.36, 0.42))
    rim = gaussian_filter1d(rim, 5, mode='wrap')

    def hit(o, d):
        q = tree.ray_cast(Vector(o), Vector(norm(d)))
        return q[3] if q[0] is not None else 0.09

    R = 26
    dist = np.zeros((R, K))
    dirs = np.zeros((R, K, 3))
    for k in range(K):
        flat = np.array([math.cos(a[k]), 0, math.sin(a[k])])
        r0 = hit([c[0], rim[k], 0], flat)
        e0 = math.atan2(rim[k] - c[1], r0)
        for j in range(R):
            e = e0 + (math.pi / 2 - e0) * (j / (R - 1)) ** 0.92
            dirs[j, k] = flat * math.cos(e) + [0, math.sin(e), 0]
            dist[j, k] = hit(c, dirs[j, k])
    dist = gaussian_filter1d(gaussian_filter1d(dist, 5.5, axis=1, mode='wrap'), 2.0, axis=0, mode='nearest')
    f = np.linspace(0, 1, R)[:, None]
    front = np.clip(cos, 0, 1)[None] ** 1.5
    # Structured front: the first two panels stand away from the forehead.
    gap = 0.0030 + (0.0020 + ease) * np.clip(f * 7, 0, 1) + 0.007 * np.sin(np.clip(f * 1.5, 0, 1) * math.pi / 2) + front * 0.010 * np.sin(np.clip(f, 0, 0.85) / 0.85 * math.pi) ** 0.8
    # Panel seams pull in very slightly.
    seam = np.abs(((a / (2 * math.pi) * 6) + 0.5) % 1 - 0.5)[None]
    gap = gap + 0.0016 * np.minimum(seam * 6, 1) * np.sin(f * math.pi)
    dist[-1] = dist[-1].mean()
    P = c + dirs * (dist + gap)[..., None]
    P[-1] = P[-1].mean(0)
    # Inside, the sweatband closes the gap to the head.
    band = np.clip(np.arange(6) / 3, 0, 1)[:, None]
    inner = c + dirs[:6] * (dist[:6] + (gap[:6] - 0.0025) * (1 - band) - 0.004 * band)[..., None]
    rows = np.concatenate([inner[::-1], P])
    # Laid out flat as a disc round the button, so that cloth keeps its scale.
    along = np.linalg.norm(np.diff(rows, axis=0), axis=2).mean(1)
    far = np.append(np.cumsum(along[::-1])[::-1], 0)
    disc = far[:, None, None] * np.stack([np.cos(a), np.sin(a)], 1)[None]

    def shell(r, step):
        m = grid(rows[r][:, ::step], closed=True)
        m.uv = disc[r][:, ::step].reshape(-1, 2)[m.t]
        m = m.pick(np.linalg.norm(np.cross(m.v[m.t[:, 1]] - m.v[m.t[:, 0]], m.v[m.t[:, 2]] - m.v[m.t[:, 0]]), axis=1) > 1e-9)
        return m

    crown = shell(np.arange(len(rows)), 1)
    coarse = shell(np.array([2, 6, 9, 12, 15, 18, 21, 24, 27, 29, 31]), 4)
    # Peak: from the front rim outward, curved down at the sides.
    n = 17
    th = np.radians(np.linspace(-66, 66, n))
    ko = np.degrees(th) % 360 / 360 * K
    wrap = np.vstack([P[0], P[0][:1]])
    root = np.stack([np.interp(ko, np.arange(K + 1), wrap[:, k]) for k in range(3)], 1)
    rows = []
    zmax = np.abs(root[:, 2]).max()
    for s in np.linspace(0, 1, 6):
        reach = 0.074 * np.cos(th * 90 / 66.5) ** 0.62 * s
        w = root[:, 2] / zmax
        g = reach / 0.074
        q = root + np.stack([reach, -0.020 * g - 0.012 * g * s - 0.030 * g * w * w, np.zeros(n)], 1)
        q[:, 2] *= 1 + 0.05 * s
        rows.append(q)
    rows = np.array(rows)
    rows[0] += [-0.002, 0.0015, 0]
    under = rows - [0, 0.0032, 0]
    edge = (rows[-1] + under[-1]) / 2 + [0.0014, 0, 0]
    peak = grid(np.concatenate([rows, edge[None], under[::-1]]))
    if peak.normals()[n * 2 + n // 2][1] < 0:
        peak.t, peak.uv = peak.t[:, ::-1], peak.uv[:, ::-1]
    # Button.
    b = np.arange(8) / 8 * 2 * math.pi
    apex = P[-1, 0]
    ring = lambda r, h: apex + np.stack([np.cos(b) * r, np.full(8, h), -np.sin(b) * r], 1)
    button = grid([ring(0.0075, -0.002), ring(0.0072, 0.0018), ring(0.004, 0.0034), ring(0.0002, 0.0036)], closed=True)
    out = []
    for m in (crown, peak, button, coarse):
        m.rest = m.v.copy()
        if m is not peak:
            r = m.v - c
            if np.sum(m.normals() * r) < 0:
                m.t, m.uv = m.t[:, ::-1], m.uv[:, ::-1]
        out.append(m)
    return out, c, P[0]
