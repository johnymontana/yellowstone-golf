"""
Cloth for the golfer: garments built on the arms-out body are carried to the address pose by their skin
weights and settle there as cloth (position based dynamics: stretch, shear, bend, gravity, body contact).

A garment vertex only touches the body parts it hangs on, so a sleeve never catches on the chest on the way.
"""
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation as Rn

from golfer_anim import between, norm, smooth

LIMBS = {'upperarm_l': 1, 'lowerarm_l': 1, 'hand_l': 1, 'upperarm_r': 2, 'lowerarm_r': 2, 'hand_r': 2, 'thigh_l': 3, 'calf_l': 3, 'foot_l': 3, 'ball_l': 3, 'thigh_r': 4, 'calf_r': 4, 'foot_r': 4, 'ball_r': 4}


def twist_names():
    return [f'{n}_{s}' for s in 'lr' for n in ('upperarm_tw', 'lowerarm_tw1', 'lowerarm_tw2', 'thigh_tw')]


def split_weights(rig, V, W):
    """Move part of the limb weights to twist bones: they carry less of the limb's roll near its root."""
    ix = rig.ix
    out = np.concatenate([W, np.zeros((len(V), 8))], 1)
    ease = lambda x: np.clip(x, 0, 1) ** 2 * (3 - 2 * np.clip(x, 0, 1))
    for i, s in enumerate('lr'):
        at = len(rig.names) + i * 4
        for bone, end, col in (('upperarm_', 'lowerarm_', at), ('thigh_', 'calf_', at + 3)):
            a, b = rig.j(bone + s), rig.j(end + s)
            t = (V - a) @ (b - a) / ((b - a) @ (b - a))
            k = 1 - ease((t - 0.05) / 0.85)
            w = out[:, ix[bone + s]].copy()
            out[:, col] = w * k
            out[:, ix[bone + s]] = w * (1 - k)
        a, b = rig.j('lowerarm_' + s), rig.j('hand_' + s)
        t = np.clip((V - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)
        w = out[:, ix['lowerarm_' + s]].copy()
        k1 = np.clip(1 - np.abs(t - 0.5) / 0.4, 0, 1)
        k2 = np.clip((t - 0.5) / 0.4, 0, 1)
        out[:, at + 1], out[:, at + 2] = w * k1, w * k2
        out[:, ix['lowerarm_' + s]] = w * (1 - k1 - k2)
    return out


def twist_about(R, axis):
    """The part of a rotation that turns about axis, in degrees."""
    q = Rn.from_matrix(R).as_quat()
    return np.degrees(2 * np.arctan2(q[:3] @ axis, q[3]))


def with_twist(rig, G, P):
    """Rotations and joints of all bones including the twist bones."""
    ix = rig.ix
    Gs, Ps, p0 = list(G), list(P), list(rig.p0)
    for s in 'lr':
        u, l, h, c = (ix[n + s] for n in ('upperarm_', 'lowerarm_', 'hand_', 'clavicle_'))
        for a, b, par, out in ((u, l, c, 'arm'), (l, h, None, 'fore'), (ix['thigh_' + s], ix['calf_' + s], ix['pelvis'], 'leg')):
            d = norm(rig.p0[b] - rig.p0[a])
            if out == 'fore':
                tw = twist_about(G[a].T @ G[b], d)
                tw = (tw + 180) % 360 - 180
                for f in (0.5, 1.0):
                    Gs.append(G[a] @ Rn.from_rotvec(np.radians(tw * f) * d).as_matrix())
                    Ps.append(P[a])
                    p0.append(rig.p0[a])
            else:
                Gs.append(between(G[par] @ d, G[a] @ d) @ G[par])
                Ps.append(P[a])
                p0.append(rig.p0[a])
    return np.array(Gs), np.array(Ps), np.array(p0)


def unfold(G, P, p0, V, W):
    """Where cloth must lie at address so that plain skinning brings it back to V when the body stands as built.
    Returns places and the matrices that carry normals along."""
    A = np.linalg.inv(np.einsum('nk,kji->nij', W, G))
    c = W @ (p0 - np.einsum('kji,kj->ki', G, P))
    return np.einsum('nij,nj->ni', A, V - c), A


def sew(v, F, w):
    """Closes the slit that the pullover's model has below the neck; it gapes once the cloth hangs."""
    e = np.sort(np.concatenate([F[:, [i, (i + 1) % 4]] for i in range(4)]), 1)
    e, n = np.unique(e, axis=0, return_counts=True)
    open_ = np.unique(e[n == 1])
    near = open_[(np.abs(v[open_, 2]) < 0.0025) & (v[open_, 0] > 0.05)]
    # The hem and the neckband cross the middle too, but have no partner on the other side of it.
    to = np.arange(len(v))
    for a in near[v[near, 2] < -1e-5]:
        d = np.linalg.norm(v[near] * [1, 1, -1] - v[a], axis=1)
        b = near[np.argmin(d)]
        if d.min() < 0.001 and b != a:
            to[a] = b
            v[b, 2] = 0
    used = np.unique(to)
    return v[used], np.searchsorted(used, to)[F], w[used]


def folds(rig, k, v):
    """0..1: armpits of the pullover and groin of the trousers. Out of sight or bent at address, wide open in the swing."""
    if k == 'top':
        pit = [rig.j('upperarm_' + s) + [0, -0.09, 0.02 if s == 'r' else -0.02] for s in 'lr']
        return 1 - smooth(0.06, 0.13, np.min([np.linalg.norm(v - p, axis=1) for p in pit], axis=0))
    if k == 'legs':
        y = rig.j('thigh_l')[1]
        return smooth(y - 0.22, y - 0.14, v[:, 1]) * (1 - smooth(y + 0.04, y + 0.10, v[:, 1])) * smooth(-0.05, 0.03, v[:, 0])
    return np.zeros(len(v))


def fold_normals(m, W, k, rig, skel):
    """Give the folds of m the normals that they have when open. W: weights of m's vertices."""
    m.n = None
    f = folds(rig, k, m.rest)[:, None]
    if f.any():
        n = np.einsum('nij,nj->ni', unfold(*skel, m.rest, W)[1], m.as_built().normals())
        n = m.normals() * (1 - f) + n / np.linalg.norm(n, axis=1, keepdims=True) * f
        m.n = n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-9)
    return m


def dual_skin(G, P, p0, V, W):
    """Dual quaternion skinning: keeps the volume of shoulders and wrists where plain skinning pinches."""
    q = Rn.from_matrix(G).as_quat()
    t = P - np.einsum('kij,kj->ki', G, p0)
    x, y, z, w = q.T
    d = 0.5 * np.stack([t[:, 0] * w + t[:, 1] * z - t[:, 2] * y, -t[:, 0] * z + t[:, 1] * w + t[:, 2] * x, t[:, 0] * y - t[:, 1] * x + t[:, 2] * w, -t[:, 0] * x - t[:, 1] * y - t[:, 2] * z], 1)
    # Hemisphere per vertex, from its strongest bone.
    main = q[np.argmax(W, 1)]
    sign = np.where(main @ q.T < 0, -1.0, 1.0)
    ww = W * sign
    Q, D = ww @ q, ww @ d
    n = np.linalg.norm(Q, axis=1, keepdims=True)
    Q, D = Q / n, D / n
    v, r = Q[:, :3], Q[:, 3:]
    out = V + 2 * np.cross(v, np.cross(v, V) + r * V)
    tr = 2 * (r * D[:, :3] - D[:, 3:] * v + np.cross(v, D[:, :3]))
    return out + tr


def partial(rig, G1, P1, t):
    """The pose a fraction t of the way from the body as built to (G1, P1)."""
    G, P = np.zeros_like(G1), np.zeros_like(P1)
    for i, p in enumerate(rig.par):
        L = G1[i] if p < 0 else G1[p].T @ G1[i]
        L = Rn.from_rotvec(Rn.from_matrix(L).as_rotvec() * t).as_matrix()
        G[i] = L if p < 0 else G[p] @ L
        if p < 0 or rig.names[i] == 'pelvis':
            P[i] = rig.p0[i] + (P1[i] - rig.p0[i]) * t
        else:
            P[i] = P[p] + G[p] @ (rig.p0[i] - rig.p0[p])
    return G, P


def quad_normals(V, F):
    n = np.cross(V[F[:, 2]] - V[F[:, 0]], V[F[:, 3]] - V[F[:, 1]])
    out = np.zeros_like(V)
    for k in range(4):
        np.add.at(out, F[:, k], n)
    return out / (np.linalg.norm(out, axis=1, keepdims=True) + 1e-12), n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-12)


def limb_weights(names, W):
    """Per vertex weight of the five body parts: trunk, arms, legs."""
    out = np.zeros((len(W), 5))
    for k, n in enumerate(names):
        key = n.replace('_tw1', '').replace('_tw2', '').replace('_tw', '')
        if key[:-2] in ('index_01', 'index_02', 'index_03', 'middle_01', 'middle_02', 'middle_03', 'ring_01', 'ring_02', 'ring_03', 'pinky_01', 'pinky_02', 'pinky_03', 'thumb_01', 'thumb_02', 'thumb_03'):
            key = 'hand' + key[-2:]
        out[:, LIMBS.get(key, 0)] += W[:, k]
    return out


class Body:
    """The body as a collider: points with normals, one tree per limb."""

    def __init__(self, F, W, names):
        self.F = F
        self.lw = limb_weights(names, W)
        self.fl = self.lw[F].mean(1)

    def update(self, V):
        n, fn = quad_normals(V, self.F)
        p = np.concatenate([V, V[self.F].mean(1)])
        n = np.concatenate([n, fn])
        w = np.concatenate([self.lw, self.fl])
        self.parts = []
        for k in range(5):
            m = w[:, k] > 0.3
            self.parts.append((cKDTree(p[m]), p[m], n[m]))

    def push(self, x, touch, gap):
        """Move x out of the limbs flagged in touch; returns the outward normal where there was contact."""
        hit = np.zeros_like(x)
        for k, (tree, p, n) in enumerate(self.parts):
            m = np.nonzero(touch[:, k])[0]
            if not len(m):
                continue
            d, i = tree.query(x[m], k=3)
            w = 1 / (d + 1e-4)
            w /= w.sum(1, keepdims=True)
            s = np.einsum('mk,mkj,mkj->m', w, x[m][:, None] - p[i], n[i])
            nn = np.einsum('mk,mkj->mj', w, n[i])
            nn /= np.linalg.norm(nn, axis=1, keepdims=True) + 1e-9
            deep = (s < gap[m]) & (d[:, 0] < 0.07)
            x[m[deep]] += nn[deep] * (gap[m][deep] - s[deep])[:, None]
            hit[m[deep]] = nn[deep]
        return hit


class Cloth:
    """v0: rest shape. F: quads. stiff: stretch, squeeze, shear, bend (0..1)."""

    def __init__(self, v0, F, stiff=(1.0, 0.25, 0.35, 0.12), shrink=1.0):
        self.F, self.n = F, len(v0)
        E = np.sort(np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 3]], F[:, [3, 0]]]), 1)
        E = np.unique(E[E[:, 0] != E[:, 1]], axis=0)
        S = np.concatenate([F[:, [0, 2]], F[:, [1, 3]]])
        S = S[S[:, 0] != S[:, 1]]
        # Bend: vertices two edges apart in a straight line across a shared edge.
        side = {}
        for f in F:
            for a, b, c, d in ((0, 1, 2, 3), (1, 2, 3, 0), (2, 3, 0, 1), (3, 0, 1, 2)):
                side.setdefault((min(f[a], f[b]), max(f[a], f[b])), []).append((f[a], f[d], f[b], f[c]))
        B = []
        for (i, j), q in side.items():
            if len(q) == 2:
                far = [{x[0]: x[1], x[2]: x[3]} for x in q]
                for k in (i, j):
                    B.append((far[0][k], far[1][k]))
        B = np.array(B)
        B = B[B[:, 0] != B[:, 1]]
        self.c = np.concatenate([E, S, B])
        self.L = np.linalg.norm(v0[self.c[:, 0]] - v0[self.c[:, 1]], axis=1) * shrink
        k = np.repeat([0, 1, 2], [len(E), len(S), len(B)])
        self.pull = np.array([stiff[0], stiff[2], stiff[3]])[k]
        self.squeeze = np.array([stiff[1], stiff[2] * 0.4, stiff[3]])[k]
        self.E = E
        self.stitch(v0)

    def stitch(self, v0, reach=0.014):
        """Sew loose pieces (bands, collar, buttons) to the largest piece where they touch it."""
        g = coo_matrix((np.ones(len(self.E)), self.E.T), shape=(self.n, self.n))
        _, part = connected_components(g, directed=False)
        main = np.argmax(np.bincount(part))
        big, small = np.nonzero(part == main)[0], np.nonzero(part != main)[0]
        if not len(small):
            return
        d, i = cKDTree(v0[big]).query(v0[small], k=3)
        m = d < reach
        c = np.stack([np.repeat(small[:, None], 3, 1)[m], big[i[m]]], 1)
        self.c = np.concatenate([self.c, c])
        self.L = np.concatenate([self.L, d[m]])
        self.pull = np.concatenate([self.pull, np.ones(len(c))])
        self.squeeze = np.concatenate([self.squeeze, np.ones(len(c))])
        self.E = np.concatenate([self.E, c[::3]])

    def relax(self, x, w, over=1.5):
        """One Jacobi pass over all constraints. w: inverse mass."""
        a, b = self.c.T
        d = x[a] - x[b]
        l = np.linalg.norm(d, axis=1) + 1e-9
        s = (l - self.L) / l
        s *= np.where(s > 0, self.pull, self.squeeze)
        wa, wb = w[a], w[b]
        k = s / (wa + wb + 1e-9)
        n = np.bincount(a, minlength=self.n) + np.bincount(b, minlength=self.n)
        out = np.zeros_like(x)
        for j in range(3):
            c = d[:, j] * k
            out[:, j] = np.bincount(b, c * wb, self.n) - np.bincount(a, c * wa, self.n)
        x += out * (over * 2.2 / n)[:, None]


def drape(rig, body, bodyV, bodyW, v0, F, W, G1, P1, pin, gap, touch, stiff, shrink=1.0, steps=70, settle=50, iters=10, sag=0.0004, hold=0.02, extra=None, final=None):
    """
    Carry a garment from the pose as built to (G1, P1). pin: 0 free .. 1 follows the body exactly.
    Quasi-static: no inertia, a small sag per step and a weak pull to the skinned shape (hold), so that cloth
    folds where it is squeezed and never swings or stretches.
    """
    c = Cloth(v0, F, stiff, shrink)
    x = v0.copy()
    s0 = v0.copy()
    w = 1 - np.clip(pin, 0, 1)
    pull = np.maximum(np.clip(pin, 0, 1) ** 2, hold)[:, None]
    for i in range(1, steps + settle + 1):
        t = min(i / steps, 1)
        t = t * t * (3 - 2 * t)
        if i <= steps:
            G, P, p0 = with_twist(rig, *partial(rig, G1, P1, t))
            s1 = dual_skin(G, P, p0, v0, W)
            bv = final if final is not None and i == steps else dual_skin(G, P, p0, bodyV, bodyW)
            body.update(bv)
            x += s1 - s0
            s0 = s1
        x += np.array([0, -sag, 0]) * w[:, None]
        for k in range(iters):
            c.relax(x, w)
            x += (s0 - x) * pull
            if k % 2 == 1 or k == iters - 1:
                body.push(x, touch, gap)
                if extra is not None and i > steps:
                    extra(x)
    return x, s0, c


def subdivide(V, F, U, *more):
    """One Catmull-Clark step on quads (triangles have the last corner twice). U: corner uvs; more: per-vertex data, averaged."""
    n, m = len(V), len(F)
    tri = F[:, 2] == F[:, 3]
    cw = np.where(tri[:, None], [1, 1, 0.5, 0.5], 1.0)
    cw = cw / cw.sum(1, keepdims=True)
    face = lambda A: np.einsum('fk,fk...->f...', cw, A[F])
    a = F
    b = F[:, [1, 2, 3, 0]]
    e = np.sort(np.stack([a, b], -1).reshape(-1, 2), 1)
    E, inv = np.unique(e, axis=0, return_inverse=True)
    inv = inv.reshape(m, 4)
    loop = E[:, 0] == E[:, 1]
    count = np.bincount(inv.ravel(), minlength=len(E))
    border = (count == 1) & ~loop
    f = face(V)
    fsum = np.zeros((len(E), 3))
    np.add.at(fsum, inv, np.repeat(f[:, None], 4, 1))
    mid = (V[E[:, 0]] + V[E[:, 1]]) / 2
    ep = np.where(((count == 2) & ~loop)[:, None], (2 * mid + fsum) / 4, mid)
    # Vertices: smooth inside, along the edge on borders.
    good = ~loop
    val = np.bincount(E[good].ravel(), minlength=n).astype(float)
    ms = np.zeros((n, 3))
    np.add.at(ms, E[good, 0], mid[good])
    np.add.at(ms, E[good, 1], mid[good])
    fs, fc = np.zeros((n, 3)), np.zeros(n)
    use = np.ones((m, 4), bool)
    use[tri, 3] = False
    np.add.at(fs, F[use], np.repeat(f[:, None], 4, 1)[use])
    np.add.at(fc, F[use], 1)
    val = np.maximum(val, 1)
    vp = (fs / np.maximum(fc, 1)[:, None] + 2 * ms / val[:, None] + (val - 3)[:, None] * V) / val[:, None]
    bs, bc = np.zeros((n, 3)), np.zeros(n)
    for k in (0, 1):
        np.add.at(bs, E[border, k], mid[border])
        np.add.at(bc, E[border, k], 1)
    on = bc > 0
    vp[on] = V[on] * 0.5 + bs[on] / bc[on][:, None] * 0.5
    V2 = np.concatenate([vp, ep, f])
    ei, fi = n + inv, n + len(E) + np.arange(m)
    Q, UV, src = [], [], []
    um, uf = (U + U[:, [1, 2, 3, 0]]) / 2, np.einsum('fk,fkj->fj', cw, U)
    for k in range(4):
        p = (k + 3) % 4
        ok = ~tri if k == 3 else np.ones(m, bool)
        # A triangle's last corner takes the edge back to the first corner, not the empty edge.
        pe = np.where(tri & (k == 0), ei[:, 3], ei[:, p])
        ne = np.where(tri & (k == 2), ei[:, 3], ei[:, k])
        nu = np.where((tri & (k == 2))[:, None], um[:, 3], um[:, k])
        Q.append(np.stack([F[:, k], ne, fi, pe], 1)[ok])
        UV.append(np.stack([U[:, k], nu, uf, um[:, p]], 1)[ok])
        src.append(np.nonzero(ok)[0])
    out = [V2, np.concatenate(Q), np.concatenate(UV)]
    for A in more:
        out.append(np.concatenate([A, (A[E[:, 0]] + A[E[:, 1]]) / 2, face(A)]))
    return out


def outside(V, F, use, gap, reach=0.05, about=None):
    """A garment as an obstacle for another one: returns f(x, m) that lifts the vertices m of x off it."""
    n, fn = quad_normals(V, F)
    p = np.concatenate([V[use], V[F].mean(1)[use[F].all(1)]])
    n = np.concatenate([n[use], fn[use[F].all(1)]])
    if about is not None:
        # Drop the lining: only faces that look away from the middle.
        q = p - about(p)
        k = np.einsum('ij,ij->i', q, n) > 0
        p, n = p[k], n[k]
    tree = cKDTree(p)

    def push(x, m):
        m = np.nonzero(m)[0]
        d, i = tree.query(x[m])
        s = np.einsum('ij,ij->i', x[m] - p[i], n[i])
        k = (s < gap) & (d < reach)
        x[m[k]] += n[i[k]] * (gap - s[k])[:, None]

    return push


def wrapped(rest, posed, v, most=0.03):
    """Where cloth lies that follows the body exactly. rest, posed: the body as a mesh in both poses; v: cloth at rest."""
    from golfer_mesh import nearest

    i, b = nearest(v, rest)
    at = lambda m, a: np.einsum('nk,nkj->nj', b, a[m.t[i]])
    n = at(rest, rest.normals())
    d = np.clip(np.einsum('ij,ij->i', v - at(rest, rest.v), n / np.linalg.norm(n, axis=1, keepdims=True)), 0, most)
    n = at(posed, posed.normals())
    return at(posed, posed.v) + n / np.linalg.norm(n, axis=1, keepdims=True) * d[:, None]


def soften(x, E, w, steps):
    """Laplacian smoothing by weight w."""
    n = np.bincount(E.ravel(), minlength=len(x))[:, None]
    for _ in range(steps):
        s = np.zeros_like(x)
        np.add.at(s, E[:, 0], x[E[:, 1]])
        np.add.at(s, E[:, 1], x[E[:, 0]])
        x += (s / n - x) * w[:, None]
