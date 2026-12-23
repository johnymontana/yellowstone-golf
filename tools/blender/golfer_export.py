"""
Writes the golfer to GLB: skinned meshes, one node per joint, and the clips.

The rig is flat on purpose. Every joint is a direct child of the root, its rest rotation is zero at the address
pose, and clips hold rotations in the golfer's own space. The game (src/render/golfer.ts) knows the joint tree from
the root node's extras and works out positions itself, because it has to bend arms and legs to the club and the
ground anyway.
"""
import numpy as np
from scipy.spatial.transform import Rotation as Rn

from golfer_anim import FINGERS, norm, smooth
from golfer_clips import PHASES, Stand, make_swings, reaction, reactions, warp
from golfer_cloth import fold_normals, twist_names, with_twist
from golfer_glb import Glb
from golfer_mesh import decimate, transfer

FLIP = np.array([1.0, -1.0])
TWIST_PARENT = {'upperarm_tw': 'clavicle', 'lowerarm_tw1': 'lowerarm', 'lowerarm_tw2': 'lowerarm', 'thigh_tw': 'pelvis'}


def quats(R):
    """x y z w, each on the same side as the one before."""
    q = Rn.from_matrix(np.asarray(R)).as_quat()
    for i in range(1, len(q)):
        if q[i] @ q[i - 1] < 0:
            q[i] = -q[i]
    return q


def corners(m, w, keep=4):
    """Triangle soup to an indexed mesh, split where uvs are cut; the four strongest weights of each vertex."""
    key = np.concatenate([m.t.reshape(-1, 1), np.round(m.uv.reshape(-1, 2) * 65536)], 1).astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    v = m.t.reshape(-1)[first]
    n = m.normals()
    j = np.argsort(-w[v], 1)[:, :keep]
    ww = np.take_along_axis(w[v], j, 1)
    ww /= ww.sum(1, keepdims=True)
    return dict(position=m.v[v], normal=n[v], uv=m.uv.reshape(-1, 2)[first] * FLIP + [0, 1], joints=np.where(ww > 0, j, 0), weights=ww, index=inv.reshape(-1))


def clips(rig, cap, k, G0):
    """All movements as rotations from the address pose, plus what the game needs to know about each."""
    names = rig.names
    body = [n for n in names if n != 'Root' and n.rsplit('_', 2)[0] not in FINGERS + ('thumb',)]
    ix = [names.index(n) for n in body]
    S = make_swings(rig, cap, k)
    out, info = {}, {}
    for n, sw in S.items():
        f = warp(sw)
        ps = [sw.pose(f(p)) for p in PHASES]
        out[n] = (PHASES, ps)
        info[n] = dict(length=sw.club.length, ball=sw.ball.tolist(), stance=sw.club.stance, face=sw.club.face().tolist())
        assert not [w for w in sw.warn if float(w.split()[2]) < -0.02], (n, sw.warn)
    st = Stand(S['iron'])
    fist = {}
    for n, keys in reactions().items():
        t, ps = reaction(st, keys)
        out[n] = (t, ps)
        fist[n] = [[a, b['fist']] for a, b in keys]
    tracks = {}
    for n, (t, ps) in out.items():
        R = np.array([q['G'] for q in ps])
        rel = np.einsum('tkij,klj->tkil', R, G0)
        tr = [(b, 'rotation', quats(rel[:, i])) for b, i in zip(body, ix)]
        tr.append(('pelvis', 'translation', np.array([q['P'][names.index('pelvis')] for q in ps])))
        tr.append(('club', 'rotation', quats([q['club'][0] for q in ps])))
        tr.append(('club', 'translation', np.array([q['club'][1] for q in ps])))
        tracks[n] = (t, tr)
    sw = S['iron']
    grip = {}
    for s in 'lr':
        Rh, off = sw.H[s]
        grip[s] = dict(at=off.tolist(), turn=Rn.from_matrix(Rh @ G0[names.index('hand_' + s)].T).as_quat().tolist())
    hands = {}
    H = G0[names.index('hand_r')]
    for label, pose in (('relax', st.relax), ('fist', st.fist)):
        hands[label] = {f'{f}_0{j + 1}_r': Rn.from_matrix(H @ pose[f][j] @ sw.fingers['r'][f][j].T @ H.T).as_quat().tolist() for f in FINGERS + ('thumb',) for j in range(3)}
    return tracks, dict(swings=info, grip=grip, hands=hands, fist=fist)


def write(files, who, parts, hair, rig, cap, k, pose, pictures, log=print):
    """files: (path, triangle budget of the whole figure); None keeps the coarse parts as they are."""
    names = rig.names + twist_names()
    G, P, p0 = skel = with_twist(rig, pose['G'], pose['P'])
    parents = [names[p] if p >= 0 else None for p in rig.par] + [TWIST_PARENT[n[:-2]] + ('' if TWIST_PARENT[n[:-2]] == 'pelvis' else n[-2:]) for n in twist_names()]
    joints = list(names)
    if hair is not None:
        # The ponytail hangs from where it leaves the cap.
        h = rig.ix['head']
        up = G[h] @ np.array([0.0, 1, 0])
        high = hair.v @ up
        tie = hair.v[high > high.max() - 0.03].mean(0)
        joints.append('ponytail')
        parents.append('head')
        P = np.concatenate([P, tie[None]])
    tracks, info = clips(rig, cap, k, pose['G'])
    G0 = pose['G']
    ax = lambda a, b: norm(rig.p0[rig.ix[b]] - rig.p0[rig.ix[a]])
    info['twist'] = {}
    for s in 'lr':
        info['twist']['upperarm_tw_' + s] = (G0[rig.ix['clavicle_' + s]] @ ax('upperarm_' + s, 'lowerarm_' + s)).tolist()
        info['twist']['thigh_tw_' + s] = (G0[rig.ix['pelvis']] @ ax('thigh_' + s, 'calf_' + s)).tolist()
    GH = G0[rig.ix['head']]
    info['face'] = (GH @ [1.0, 0, 0]).tolist()
    if hair is not None:
        info['tail'] = dict(dir=(GH @ norm([-0.12, -1.0, 0])).tolist(), length=0.24)
    for path, tris in files:
        g = Glb()
        pic = {n: g.image(p) for n, p in pictures.items()}
        mat = g.material('golfer', pic['color'], pic['normal'], pic['orm'], doubleSided=True)
        prims = []
        total = sum(len(p.lo.t) for p in parts)
        for p in parts:
            lo = p.lo
            if tris:
                n = max(int(len(lo.t) * tris / total), 40)
                if p.name in ('eyes', 'mouth'):
                    n = min(len(lo.t), 60)
                elif p.name == 'cap':
                    n = int(n * 1.15)
                lo = decimate(lo, n)
            w = transfer(lo.as_built(), p.hi.as_built(), p.hi.w)
            if p.name in ('top', 'legs'):
                fold_normals(lo, w, p.name, rig, skel)
            if hair is not None:
                w = np.concatenate([w, np.zeros((len(w), 1))], 1)
            prims.append(corners(lo, w))
        at = 0
        merged = {}
        for q in prims:
            q['index'] = q['index'] + at
            at += len(q['position'])
        for f in ('position', 'normal', 'uv', 'joints', 'weights', 'index'):
            merged[f] = np.concatenate([q[f] for q in prims])
        root = g.node(name='golfer')
        nodes = [g.node(root, name=n, translation=P[i].tolist()) for i, n in enumerate(joints)]
        g.node(root, name='club')
        bind = np.tile(np.eye(4), (len(joints), 1, 1))
        bind[:, :3, 3] = -P
        skin = g.skin(nodes, bind, root)
        g.node(root, name='body', mesh=g.mesh('body', [dict(merged, material=mat)]), skin=skin)
        count = len(merged['index']) // 3
        if hair is not None:
            lo = decimate(hair, 700 if tris else 1500)
            w = np.zeros((len(lo.v), len(joints)))
            loose = smooth(0.0, 0.10, -(lo.v - tie) @ up)
            w[:, joints.index('ponytail')] = loose
            w[:, joints.index('head')] = 1 - loose
            hm = g.material('hair', pic['hair'], metal=0.0, rough=0.5, alphaMode='MASK', alphaCutoff=0.4, doubleSided=True)
            q = corners(lo, w)
            g.node(root, name='hair', mesh=g.mesh('hair', [dict(q, material=hm)]), skin=skin)
            count += len(q['index']) // 3
        where = {n: nodes[i] for i, n in enumerate(joints)}
        where['club'] = root + 1 + len(joints)
        for n, (t, tr) in tracks.items():
            g.clip(n, t, [(where[b], path_, v) for b, path_, v in tr])
        g.j['nodes'][root]['extras'] = dict(joints=joints, parents=[joints.index(p) if p else -1 for p in parents], height=round(float(rig.V[:, 1].max()), 3), **info)
        g.save(path)
        log(who, path, count, 'triangles', len(merged['position']), 'vertices')
