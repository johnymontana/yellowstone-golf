"""The golfer as a list of parts, each a fine mesh to bake from and a coarse one to ship."""
import numpy as np
from scipy.spatial import cKDTree

from golfer_anim import norm, smooth
from golfer_cloth import subdivide, twist_names, with_twist
from golfer_mesh import Mesh, boundary_loops, cap, collar, even_edge, from_quads, join, spread, transfer, visible


class Part:
    def __init__(self, name, hi, lo, res=1.0):
        self.name, self.hi, self.lo, self.res = name, hi, lo, res


def pose_rigid(m, R, p, p0):
    m = Mesh((m.v - p0) @ R.T + p, m.t, m.uv, m.rest, m.w)
    return m


def solid(n, col, names):
    w = np.zeros((n, len(names)))
    w[:, names.index(col)] = 1
    return w


def build(who, rig, G1, P1, D, H, log=print):
    """D: draped garments (golfer_cloth), H: head assets of the same person. Returns parts and the hair mesh."""
    names = rig.names + twist_names()
    G, P, p0 = with_twist(rig, G1, P1)
    hx = rig.ix['head']
    GH, PH, H0 = G[hx], P[hx], p0[hx]
    W = D['body_w']
    body = from_quads(D['body_v'], H['body_f'], H['body_u'], rig.V, W)
    col = lambda *n: W[:, [names.index(k) for k in n]].sum(1)
    headness = col('head', 'neck_01')

    # Cap, fitted to the head as built and then carried along.
    upright = from_quads(rig.V, H['body_f'], H['body_u'], rig.V, W)
    skull = upright.pick((headness[upright.t] > 0.4).all(1))
    eye = H['eyes_v'][:, 1].mean()
    (crown, peak, button, coarse), cap_c, cap_rim = cap(skull, eye, 0.0015 if who == 'b' else 0.0)
    capm = join([crown, peak, button])
    capm.w = solid(len(capm.v), 'head', names)
    capm = pose_rigid(capm, GH, PH, H0)
    kind = np.repeat([0, 1, 2], [len(crown.t), len(peak.t), len(button.t)])

    # Garments: another level of smoothing for the fine version.
    def garment(k):
        v, f, u, w, r = (D[f'{k}_{a}'] for a in 'vfuwr')
        m = from_quads(v, f, u, r, w)
        v2, f2, u2, w2, r2 = subdivide(v, f, u, w, r)
        return m, from_quads(v2, f2, u2, r2, w2)

    top, top_hi = garment('top')
    legs, legs_hi = garment('legs')
    shoes, shoes_hi = garment('shoes')
    parts = []
    up = norm(P[rig.ix['head']] - P[rig.ix['neck_01']])
    neck = P[rig.ix['neck_01']]
    # The pullover's own neckband goes; the collar is sewn on below it.
    edge = max(boundary_loops(top), key=lambda q: np.mean((top.v[q] - neck) @ up) if len(q) > 30 else -9)
    band = cKDTree(top.rest[edge])
    top, top_hi = (m.pick(band.query(m.rest[m.t].mean(1))[0] > 0.017) for m in (top, top_hi))
    for m in (top, top_hi):
        even_edge(m, max(boundary_loops(m), key=lambda q: np.mean((m.v[q] - neck) @ up) if len(q) > 30 else -9))
    c, c_lo = collar(top, body, neck, up)
    edge_v = top.v[max(boundary_loops(top), key=lambda q: np.mean((top.v[q] - neck) @ up) if len(q) > 30 else -9)]
    c.w = transfer(c, body, W)
    # The collar moves with the chest and only a little with the neck.
    nk = c.w[:, [names.index('neck_01'), names.index('head')]].sum(1)
    c.w[:, [names.index('neck_01'), names.index('head')]] = 0
    c.w[:, names.index('neck_01')] = nk * 0.35
    c.w[:, names.index('spine_03')] += nk * 0.65
    cover = [top, legs, shoes, capm, c]

    # Skin that shows, with a margin that disappears under the cloth.
    seen = visible(body, cover)
    seen = spread(body, seen, 1)
    show = body.pick(seen)
    log(who, 'skin', len(body.t), '->', len(show.t))
    comp = parts_of(show)
    size = np.bincount(comp)
    show = show.pick(size[comp[show.t[:, 0]]] > 60)
    wrist = {s: show.w[:, [i for i, n in enumerate(names) if n.endswith('_' + s) and n.split('_')[0] in ('hand', 'index', 'middle', 'ring', 'pinky', 'thumb', 'lowerarm', 'upperarm')]].sum(1) for s in 'lr'}
    arm = {s: (wrist[s][show.t] > 0.5).all(1) for s in 'lr'}
    face = (show.w[:, [names.index('head'), names.index('neck_01')]].sum(1)[show.t] > 0.12).any(1) & ~arm['l'] & ~arm['r']
    headm = show.pick(face)
    # Shoulder skin below the collar only makes trouble.
    base = c.v[56:112]
    mid = headm.v[headm.t].mean(1)
    i = cKDTree(base).query(mid)[1]
    headm = headm.pick(((mid - base[i]) @ up) > 0.010)

    # Skin that is covered draws back from what covers it: scalp under the cap, neck inside the collar.
    y = headm.rest[:, 1] - np.interp(np.arctan2(headm.rest[:, 2], headm.rest[:, 0] - cap_c[0]), *rim_height(cap_rim, cap_c))
    headm.v -= norms(headm.v - (PH + GH @ (cap_c - H0))) * (0.009 * smooth(-0.003, 0.006, y))[:, None]
    i = cKDTree(base).query(headm.v)[1]
    h = (headm.v - base[i]) @ up
    neckish = headm.rest[:, 1] < eye - 0.11
    headm.v -= headm.normals() * (0.006 * neckish * (1 - smooth(0.012, 0.036, h)))[:, None]
    # Tuck the rim of the skin 2 mm under the cloth.
    rim = np.unique(np.concatenate([np.array(l) for l in boundary_loops(headm)]))
    low = headm.rest[rim][:, 1] < eye - 0.12
    headm.v[rim[low]] -= headm.normals()[rim[low]] * 0.002
    spare = smooth(0.045, 0.10, np.linalg.norm((headm.rest - [0.13, eye - 0.035, 0]) * [0.6, 1, 1], axis=1))
    parts.append(Part('head', headm, None, 1.9))
    ear = ease_box(headm.rest, eye)
    parts[-1].keep = np.maximum(1 - spare * 0.75, ear * 0.8)
    for s in 'lr':
        parts.append(Part('hand_' + s, show.pick(arm[s]), None, 1.35 if who == 'a' else 1.15))
        parts[-1].keep = None

    for k, m, hi, res in (('top', top, top_hi, 1.0), ('legs', legs, legs_hi, 0.9), ('shoes', shoes, shoes_hi, 1.1)):
        others = [o for o in [top, legs, shoes, body, c] if o is not m and not (k == 'shoes' and o is body)]
        keep = visible(m, others, rays=32)
        keep = spread(m, keep, 1 if k != 'shoes' else 0)
        # Armpits and crotch are out of sight at address only; what the hem covers stays covered.
        if k == 'top':
            keep[:] = True
        if k == 'legs':
            keep |= m.rest[m.t][:, :, 1].mean(1) < rig.j('pelvis')[1] - 0.02
        lo = m.pick(keep)
        comp = parts_of(lo)
        size = np.bincount(comp)
        lo = lo.pick(size[comp[lo.t[:, 0]]] > 8)
        log(who, k, len(m.t), '->', len(lo.t))
        p = Part(k, hi, None, res)
        p.start, p.keep = lo, None
        if k == 'top':
            p.keep = 0.85 * (cKDTree(edge_v).query(lo.v)[0] < 0.004)
        parts.append(p)
    p = Part('collar', c, c_lo, 1.3)
    p.start, p.keep = c, None
    parts.append(p)
    p = Part('cap', capm, None, 1.2)
    lo = join([coarse, peak, button])
    lo.w = solid(len(lo.v), 'head', names)
    p.start = p.lo = pose_rigid(lo, GH, PH, H0)
    p.kinds = np.repeat([0, 1, 2], [len(coarse.t), len(peak.t), len(button.t)]), kind
    p.keep = None
    parts.append(p)
    ev = pose_rigid(Mesh(H['eyes_v'], H['eyes_t'], H['eyes_u'], None, solid(len(H['eyes_v']), 'head', names)), GH, PH, H0)
    ev = ev.pick((H['eyes_v'][H['eyes_t']].mean(1)[:, 0] > H['eyes_v'][:, 0].mean() - 0.002))
    p = Part('eyes', ev, None, 2.2)
    p.start, p.keep = ev, None
    parts.append(p)
    p = Part('mouth', pose_rigid(mouth(skull, eye, names), GH, PH, H0), None, 0.4)
    p.start, p.keep = p.hi, None
    p.lo = p.hi
    parts.append(p)
    for p in parts:
        if not hasattr(p, 'start'):
            p.start = p.hi
    hair = None
    if who == 'b':
        # Only the tail and its tie: what lies flat on the head is painted.
        m = Mesh(H['hair_v'], H['hair_t'], H['hair_u'], None, solid(len(H['hair_v']), 'head', names))
        comp = parts_of(m)
        back = np.bincount(comp, m.v[:, 0]) / np.bincount(comp) < -0.05
        hair = pose_rigid(m.pick(back[comp[m.t[:, 0]]]), GH, PH, H0)
    return parts, hair, dict(names=names, G=G, P=P, p0=p0, head=(GH, PH, H0), cap_kind=kind, cap_rim=cap_rim, cap_c=cap_c, eye=eye)


def ease_box(r, eye):
    """1 on the ears."""
    return ((np.abs(r[:, 2]) > 0.066) & (r[:, 1] > eye - 0.05) & (r[:, 1] < eye + 0.035)).astype(float)


def rim_height(rim, c):
    """Azimuth and height of the cap's rim, ready for interpolation round the head."""
    a = np.arctan2(rim[:, 2], rim[:, 0] - c[0])
    i = np.argsort(a)
    a, y = a[i], rim[i, 1]
    return np.concatenate([a - 2 * np.pi, a, a + 2 * np.pi]), np.tile(y, 3)


def norms(v):
    return v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-9)


def mouth(skull, eye, names):
    """A dark strip a little behind the lips: parted lips must not show daylight."""
    tree = skull.tree()
    y = np.linspace(eye - 0.05, eye - 0.10, 101)
    hit = [tree.ray_cast((0.3, float(h), 0.0), (-1, 0, 0)) for h in y]
    x = np.array([h[0][0] if h[0] is not None else 0 for h in hit])
    # The gap is where a ray from the front goes deepest between the lips.
    dip = x - np.maximum(np.minimum(np.maximum.accumulate(x), np.maximum.accumulate(x[::-1])[::-1]), 0)
    at = y[np.argmin(dip)]
    z = np.linspace(-0.026, 0.026, 7)
    front = []
    for q in z:
        h = [tree.ray_cast((0.3, float(at + d), float(q)), (-1, 0, 0)) for d in (-0.008, 0.008)]
        front.append(min(k[0][0] for k in h))
    front = np.array(front) - 0.006
    v = np.concatenate([np.stack([front, np.full(7, at + d), z], 1) for d in (-0.008, 0.008)])
    t = np.array([q for i in range(6) for q in ((i, i + 1, i + 8), (i, i + 8, i + 7))])
    if np.cross(v[t[0, 1]] - v[t[0, 0]], v[t[0, 2]] - v[t[0, 0]])[0] < 0:
        t = t[:, ::-1]
    uv = np.stack([v[t][..., 2], v[t][..., 1]], -1)
    return Mesh(v, t, uv, None, solid(len(v), 'head', names))


def parts_of(m):
    """Connected component of each vertex."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components

    e, _ = m.edges()
    return connected_components(coo_matrix((np.ones(len(e)), e.T), shape=(len(m.v),) * 2), directed=False)[1]
