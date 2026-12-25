"""From an animal's solid to game meshes: three levels of detail, skin weights, colours, coat coordinates, hair locks."""
import json
import struct
import bpy
import numpy as np
from scipy.sparse import coo_matrix, diags
from scipy.spatial import cKDTree
from wildlife_shape import nearest

BONES = ['hips', 'belly', 'chest', 'neck0', 'neck1', 'neck2', 'head', 'jaw', 'earL', 'earR', 'tail0', 'tail1'] + [
    f'{p}{s}{k}' for p in 'fh' for s in 'LR' for k in range(4)
]
PARENT = [-1, 0, 1, 2, 3, 4, 5, 6, 6, 6, 0, 10] + sum(([2 if p == 'f' else 0, 12 + i * 4, 13 + i * 4, 14 + i * 4] for i, p in enumerate('ffhh')), [])
B = {n: i for i, n in enumerate(BONES)}
UP = np.array([0.0, 1, 0])
# Metres that 1 stands for in the packed coat coordinates and hair lengths.
UV_SPAN = 16.0
HAIR_MAX = 0.4


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def noise3(p, seed):
    """Smooth value noise, -1 to 1."""
    p = np.asarray(p) + seed * 17.31
    i = np.floor(p).astype(np.int64)
    f = p - i
    f = f * f * (3 - 2 * f)
    out = 0
    for c in range(8):
        o = np.array([c & 1, c >> 1 & 1, c >> 2 & 1])
        q = i + o
        h = (q[:, 0] * 374761393 + q[:, 1] * 668265263 + q[:, 2] * 2147483647 + seed * 1274126177) & 0xFFFFFFFF
        h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
        out = out + ((h ^ (h >> 16)) & 0xFFFF) / 65535 * np.prod(np.where(o == 1, f, 1 - f), axis=1)
    return out * 2 - 1


def fbm(p, freq, seed, octaves=3):
    return sum(noise3(np.asarray(p) * freq * 2.03**o, seed + o) * 0.55**o for o in range(octaves)) / 1.6


def thin(v, f, faces, keep=None):
    """Reduce to about `faces` triangles; keep: weight per vertex, 1 = hold on to it."""
    me = bpy.data.meshes.new('t')
    me.from_pydata(v.tolist(), [], f.tolist())
    o = bpy.data.objects.new('t', me)
    bpy.context.scene.collection.objects.link(o)
    m = o.modifiers.new('d', 'DECIMATE')
    m.ratio = min(1, faces / len(f))
    if keep is not None:
        g = o.vertex_groups.new(name='k')
        q = np.round((1 - keep) * 16) / 16
        for w in np.unique(q):
            g.add(np.nonzero(q == w)[0].tolist(), float(w), 'REPLACE')
        m.vertex_group = 'k'
        m.vertex_group_factor = 1.0
    e = o.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    e.calc_loop_triangles()
    a = np.empty(len(e.vertices) * 3)
    e.vertices.foreach_get('co', a)
    t = np.empty(len(e.loop_triangles) * 3, int)
    e.loop_triangles.foreach_get('vertices', t)
    bpy.data.objects.remove(o)
    return a.reshape(-1, 3), t.reshape(-1, 3)


def area(v, f):
    return np.linalg.norm(np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]), axis=1).sum() / 2


def mirror(v, f):
    """Whole animal from its right half; the seam is welded."""
    e = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1)
    u, n = np.unique(e, axis=0, return_counts=True)
    rim = np.zeros(len(v), bool)
    rim[u[n == 1].ravel()] = True
    rim &= v[:, 2] < 0.05
    v = v.copy()
    v[rim, 2] = 0
    idx = np.arange(len(v)) + len(v)
    idx[rim] = np.nonzero(rim)[0]
    w = np.vstack([v, v * [1, 1, -1]])
    g = np.vstack([f, idx[f][:, ::-1]])
    used, inv = np.unique(g, return_inverse=True)
    return w[used], inv.reshape(-1, 3), rim[used % len(v)] & (used < len(v))


def seg_dist(p, a, b):
    ab = b - a
    t = np.clip(((p - a) @ ab) / max(ab @ ab, 1e-9), 0, 1)
    return np.linalg.norm(p - a - t[:, None] * ab, axis=1)


def skin(v, f, a):
    """Nearest bone by envelope, then let the borders diffuse: wide on the trunk, narrow on the legs."""
    d = np.full((len(v), len(BONES)), 1e3)
    for name, p, q, r in a.envelope:
        p, q = np.asarray(p, float), np.asarray(q, float)
        d[:, B[name]] = np.minimum(d[:, B[name]], seg_dist(v, p, q) / r)
    # A leg only claims its own side.
    for n in BONES[12:]:
        wrong = v[:, 2] > 0.01 if n[1] == 'L' else v[:, 2] < -0.01
        d[wrong, B[n]] = 1e3
    w = np.zeros_like(d)
    w[np.arange(len(v)), d.argmin(1)] = 1
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    m = coo_matrix((np.ones(len(e) * 2), (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])), (len(v), len(v))).tocsr()
    m = diags(1 / np.maximum(np.asarray(m.sum(1)).ravel(), 1)) @ m
    lam = np.clip(a.soft(v), 0.02, 0.9)[:, None]
    for _ in range(a.rounds):
        w += lam * (m @ w - w)
    return w


def coat_uv(p, n, f, flow):
    """
    Coat coordinates in metres: u runs with the hair, v across it. Each face is projected along the axis it
    faces most, so nothing is stretched; faces that change axis get their own vertices.
    """
    fn = unit(np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]]))
    axis = np.abs(fn).argmax(1)
    side = np.where(fn[np.arange(len(f)), axis] > 0, 1, 0)
    chart = axis * 2 + side
    key = (f * 6 + chart[:, None]).ravel()
    u, inv = np.unique(key, return_inverse=True)
    vi, ch = u // 6, u % 6
    # Mean hair direction of each chart in its plane, by region so legs and body differ.
    q = p[vi]
    A = np.array([[2, 1], [0, 2], [0, 1]])[ch // 2]
    d = flow(q, n[vi])
    d2 = np.stack([d[np.arange(len(q)), A[:, 0]], d[np.arange(len(q)), A[:, 1]]], 1)
    # One turn for a whole chart: backwards and a little down on the flanks, straight down on front and rear.
    turn = np.zeros((6, 2))
    for c in range(6):
        if (ch == c).any():
            turn[c] = unit(d2[ch == c].mean(0))
    t = turn[ch]
    xy = np.stack([q[np.arange(len(q)), A[:, 0]], q[np.arange(len(q)), A[:, 1]]], 1)
    uv = np.stack([(xy * t).sum(1), xy[:, 0] * -t[:, 1] + xy[:, 1] * t[:, 0]], 1) + ch[:, None] * 0.37
    return vi, inv.reshape(-1, 3), uv


def grow(a, v, f, count, rng):
    """
    Hair locks rooted on the surface, one record each: root, normal, direction of the lower and the upper half,
    length, width. The game turns each into a tapered strip: real geometry, so outlines are ragged without alpha tests.
    """
    p0, p1, p2 = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    area = np.linalg.norm(np.cross(p1 - p0, p2 - p0), axis=1) / 2
    dens = np.clip(a.hair((p0 + p1 + p2) / 3)['density'], 0, None) * area
    if dens.sum() < 1e-9 or count == 0:
        return None
    k = rng.choice(len(f), count, p=dens / dens.sum())
    r = rng.random((count, 2))
    r = np.where(r.sum(1, keepdims=True) > 1, 1 - r, r)
    p = p0[k] + (p1[k] - p0[k]) * r[:, :1] + (p2[k] - p0[k]) * r[:, 1:]
    p = a.solid.snap(p, 2)
    m = a.solid.grad(p)
    h = a.hair(p)
    ln = h['length'] * rng.uniform(0.65, 1.3, count)
    wd = h['width'] * rng.uniform(0.7, 1.35, count)
    d = a.flow(p, m)
    d = unit(d - m * (d * m).sum(1, keepdims=True))
    turn = rng.normal(0, h['mess'], count)[:, None]
    d = d * np.cos(turn) + np.cross(m, d) * np.sin(turn)
    s = np.cross(m, d)
    lift = (h['lift'] * rng.uniform(0.5, 1.4, count))[:, None]
    hang = np.broadcast_to(h['hang'], count)[:, None]
    e1 = unit(d + m * lift)
    e2 = unit(d * (1 - hang) + m * lift * 0.35 * (1 - hang) - UP * hang * 1.15 + s * rng.normal(0, 0.28, count)[:, None])
    tone = np.clip(1 + rng.normal(0, h['vary'], count), 0.45, 1.7)[:, None]
    return dict(p=p - m * 0.012, n=m, e1=e1, e2=e2, len=ln, wid=wd, c=a.colour(p, m) * tone, ao=a.solid.openness(p, m), wool=a.wool(p))


def expand(h, part=1.0, widen=1.0):
    """The strips as the game builds them (src/render/wildlife-body.ts); used for previews."""
    n = int(len(h['p']) * part)
    p, m, e1, e2 = (h[k][:n] for k in ('p', 'n', 'e1', 'e2'))
    ln, wd = h['len'][:n, None] * (1 + (widen - 1) * 0.25), h['wid'][:n, None] * widen
    s = unit(np.cross(m, e1))
    half = s * wd / 2
    mid = p + e1 * ln * 0.5
    P = np.stack([p - half, p + half, mid - half * 0.85, mid + half * 0.85, mid + e2 * ln * 0.55], 1).reshape(-1, 3)
    q = np.arange(n)[:, None] * 5
    c = (h['c'][:n, None, :] * np.array([0.72, 0.72, 1, 1, 1.28])[None, :, None]).reshape(-1, 3)
    return P, np.concatenate([q + [0, 1, 3], q + [0, 3, 2], q + [2, 3, 4]]), c, np.repeat(h['ao'][:n], 5)


def top4(w):
    i = np.argsort(-w, 1)[:, :4]
    x = np.take_along_axis(w, i, 1)
    x[x < 0.02] = 0
    x /= x.sum(1, keepdims=True)
    i[x == 0] = 0
    return i.astype(np.uint8), x


def build(a, seed=1):
    """One attribute dict per level of detail in a.levels (faces of the half body), then the hair."""
    hv, hf = a.solid.mesh(a.cell)
    dv, df, _ = mirror(hv, hf)
    dw = skin(dv, df, a)
    tree = cKDTree(dv)
    out = []
    # Height of the underside at the chest and at the flank: how far the animal sinks when it lies down.
    under = lambda x: dv[(np.abs(dv[:, 0] - x) < 0.06 * a.size) & (np.abs(dv[:, 2]) < 0.05 * a.size), 1].min()
    a.rig['keel'] = [round(float(under(a.rig['joints'][B[n]][0])), 4) for n in ('chest', 'belly')]
    keep = np.clip(a.keep(hv), 0, 1)
    for li, faces in enumerate(a.levels):
        last = li == len(a.levels) - 1
        # With few faces to spend, a firm hold on the face would leave none for the body.
        v, f = thin(hv, hf, faces, 0.15 + 0.3 * keep if last else keep)
        lost = 1 - area(v, f) / area(hv, hf)
        assert lost < 0.12, f'level {li} lost {lost:.0%} of its surface'
        v[v[:, 2] < 1e-4, 2] = 0
        v, f, rim = mirror(v, f)
        v = a.solid.snap(v)
        v[rim, 2] = 0
        n = a.solid.grad(v)
        if last:
            # Seen from far there is no hair, so the outline includes it.
            h = a.hair(v)
            v = v + n * (h['length'] * np.clip(h['density'], 0, 1) * 0.4)[:, None]
        vi, f, uv = coat_uv(v, n, f, a.flow)
        p, n = v[vi], n[vi]
        ch = [dict(p=p, n=n, f=f, uv=uv, c=a.colour(p, n), ao=a.solid.openness(p, n), wool=a.wool(p), gloss=a.gloss(p), w=dw[tree.query(p)[1]])]
        for x in a.extras:
            if last and x.get('near'):
                continue
            q, t = (x['v'], x['f']) if li == 0 or 'low' not in x else x['low']
            nn = np.zeros_like(q)
            fn = np.cross(q[t[:, 1]] - q[t[:, 0]], q[t[:, 2]] - q[t[:, 0]])
            for j in range(3):
                np.add.at(nn, t[:, j], fn)
            w = np.zeros((len(q), len(BONES)))
            if callable(x['bone']):
                w = x['bone'](q)
            else:
                w[:, B[x['bone']]] = 1
            c = x['c'](q) if callable(x['c']) else np.tile(np.asarray(x['c'], float), (len(q), 1))
            ch.append(dict(p=q, n=unit(nn), f=t, uv=q[:, :2] + q[:, 2:] * 0.5, c=c, ao=np.full(len(q), 0.85), wool=np.full(len(q), x.get('wool', 0.0)), gloss=np.full(len(q), x.get('gloss', 0.0)), w=w))
        o = {k: np.concatenate([c[k] for c in ch]) for k in ch[0] if k != 'f'}
        base = np.cumsum([0] + [len(c['p']) for c in ch])
        o['f'] = np.concatenate([c['f'] + b for c, b in zip(ch, base)])
        o['j'], o['w'] = top4(o['w'])
        out.append(o)
    g = grow(a, dv, df, a.locks, np.random.default_rng(seed))
    if g:
        g['j'], g['w'] = top4(dw[tree.query(g['p'])[1]])
    return out, g


def glb(path, meshes, extras):
    """meshes: name -> attributes. Only what the game reads; tools/models/pack.mjs shrinks it."""
    blob, views, acc, ms, nodes = bytearray(), [], [], [], []

    def put(arr, kind, comp, target=None, norm=False, bounds=False):
        while len(blob) % 4:
            blob.append(0)
        views.append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': arr.nbytes, **({'target': target} if target else {})})
        blob.extend(arr.tobytes())
        acc.append({'bufferView': len(views) - 1, 'componentType': comp, 'count': len(arr), 'type': kind, **({'normalized': True} if norm else {}), **({'min': arr.min(0).tolist(), 'max': arr.max(0).tolist()} if bounds else {})})
        return len(acc) - 1

    f4 = lambda x: np.ascontiguousarray(x, np.float32)
    # Everything in 0-1 so the packer can quantise it; the game multiplies back.
    for name, m in meshes.items():
        hair = 'len' in m
        at = {
            'POSITION': put(f4(m['p']), 'VEC3', 5126, 34962, bounds=True),
            'NORMAL': put(f4(m['n']), 'VEC3', 5126, 34962),
            # Square root coding keeps dark fur smooth in 8 bits.
            'COLOR_0': put(f4(np.sqrt(np.clip(m['c'], 0, 1))), 'VEC3', 5126, 34962),
            'JOINTS_0': put(np.ascontiguousarray(m['j'], np.uint8), 'VEC4', 5121, 34962),
            'WEIGHTS_0': put(f4(m['w']), 'VEC4', 5126, 34962),
            'TEXCOORD_1': put(f4(np.stack([m['ao'], np.clip(m['wool'], 0, 1)], 1)), 'VEC2', 5126, 34962),
        }
        if hair:
            i8 = lambda x: np.ascontiguousarray(np.pad(np.round(np.clip(x, -1, 1) * 127), ((0, 0), (0, 1))), np.int8)
            at['TEXCOORD_0'] = put(f4(np.clip(np.stack([m['len'], m['wid'] * 4], 1) / HAIR_MAX, 0, 1)), 'VEC2', 5126, 34962)
            at['_LOW'] = put(i8(m['e1']), 'VEC4', 5120, 34962, norm=True)
            at['_TIP'] = put(i8(m['e2']), 'VEC4', 5120, 34962, norm=True)
            ms.append({'name': name, 'primitives': [{'attributes': at, 'mode': 0, 'material': 0}]})
        else:
            at['TEXCOORD_0'] = put(f4(m['uv'] / UV_SPAN + 0.5), 'VEC2', 5126, 34962)
            at['TEXCOORD_2'] = put(f4(np.stack([m['gloss'], m['gloss']], 1)), 'VEC2', 5126, 34962)
            ms.append({'name': name, 'primitives': [{'attributes': at, 'indices': put(np.ascontiguousarray(m['f'], np.uint32).reshape(-1, 1), 'SCALAR', 5125, 34963), 'material': 0}]})
        nodes.append({'name': name, 'mesh': len(ms) - 1, **({'extras': extras[name]} if name in extras else {})})
    while len(blob) % 4:
        blob.append(0)
    js = json.dumps({'asset': {'version': '2.0', 'generator': 'tools/blender/wildlife.py'}, 'scene': 0, 'scenes': [{'nodes': list(range(len(nodes)))}], 'nodes': nodes, 'meshes': ms, 'materials': [{'name': 'coat'}], 'accessors': acc, 'bufferViews': views, 'buffers': [{'byteLength': len(blob)}]}).encode()
    js += b' ' * (-len(js) % 4)
    with open(path, 'wb') as o:
        o.write(struct.pack('<III', 0x46546C67, 2, 20 + len(js) + 8 + len(blob)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(blob), 0x004E4942) + bytes(blob))
