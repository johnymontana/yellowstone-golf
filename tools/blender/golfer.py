"""
Builds the two golfers and their clubs from nothing but free sources:

    python tools/blender/golfer.py --work /tmp/golfer --mocap 64_04.bvh [--who a] [--steps pose,drape] [--size 2048]
    node tools/models/pack.mjs /tmp/golfer/golfer-a.glb public/models/golfer-a.glb --tex=2048 --quality=82
    node tools/models/pack.mjs /tmp/golfer/golfer-a-lo.glb public/models/golfer-a-lo.glb --tex=1024 --quality=80
    (the same for b)
    node tools/models/pack.mjs /tmp/golfer/clubs.glb public/models/clubs.glb --tex=512

Needs bpy, numpy, scipy and Pillow; the MPFB add-on for Blender with its asset packs (bodies, skins, eyes, brows, hair,
clothes; all CC0) installed under BLENDER_USER_RESOURCES; and trial 64_04 of the CMU motion capture database as
BVH. Neither the add-on nor the capture is part of this repository. src/content/credits/golfer.json lists the authors.

Frame used throughout: x from the player's heels to the toes, y up, target at -z; metres. The player is
right-handed; the game mirrors the figure for left-handers.

Steps, each of which leaves its result in the work folder:
    people   body, skeleton and weights                      <who>_body.npz
    clothes  garments fitted to the body as built            <who>_cloth.npz
    heads    eyes, lashes, brows, hair, texture coordinates  <who>_head.npz
    pose     the address position                            <who>_pose.npz
    drape    garments settled in that position               <who>_drape.npz
    parts    fine and coarse meshes                          <who>_parts.pkl
    paint    atlas: colour, normal, occlusion/roughness      <who>_*.png
    export   rig, weights and clips                          golfer-<who>.glb, golfer-<who>-lo.glb
    clubs    shafts, grips and heads                         clubs.glb
"""
import argparse
import os
import pickle
import runpy
import sys
import time

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from golfer_anim import Capture, Rig, Swing, smooth
from golfer_clips import swings

STEPS = ['people', 'clothes', 'heads', 'pose', 'drape', 'parts', 'paint', 'export', 'clubs']
# Blender (x right, -y front, z up) to the golfer's frame.
TURN = np.array([[0, -1, 0], [0, 0, 1], [-1, 0, 0]], float)
SKIN = 13380  # the body's own vertices; helpers for fitting clothes follow them

PEOPLE = dict(
    a=dict(height=1.80, size=1.0, gender=1, age=0.58, muscle=0.6, weight=0.52, proportions=0.65, race=(0.1, 0.3, 0.6), skin='middleage_african_male/middleage_darkskinned_male_diffuse.png', brows='eyebrow001'),
    b=dict(height=1.70, size=0.965, gender=0, age=0.54, muscle=0.6, weight=0.47, proportions=0.7, race=(0.3, 0.6, 0.1), skin='young_asian_female/young_lightskinned_female_diffuse3.png', brows='eyebrow010'),
)
CLOTHES = dict(top='toigo_fisherman_sweater', legs='male_casualsuit01', shoes='shoes01')
BUDGET = dict(head=2900, hand_l=900, hand_r=900, top=3000, legs=1900, shoes=900, eyes=90, mouth=12)


def mpfb():
    import bpy

    bpy.ops.preferences.addon_enable(module='bl_ext.user_default.mpfb')
    from bl_ext.user_default.mpfb.services import HumanService, LocationService

    return bpy, HumanService, LocationService.get_user_data()


def of(bpy, kind):
    return [o for o in bpy.data.objects if o.type == kind]


def people(who, work):
    import bpy

    p = PEOPLE[who]
    lo, hi = 0.35, 0.85
    for _ in range(7):
        h = (lo + hi) / 2
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy, human, _ = mpfb()
        macro = {k: p[k] for k in ('gender', 'age', 'muscle', 'weight', 'proportions')}
        macro.update(height=h, cupsize=0.45, firmness=0.7, race=dict(zip(('asian', 'caucasian', 'african'), p['race'])))
        body = human.create_human(macro_detail_dict=macro)
        v = body.evaluated_get(bpy.context.evaluated_depsgraph_get()).data.vertices
        z = [q.co.z for q in v][:SKIN]
        if max(z) - min(z) > p['height']:
            hi = h
        else:
            lo = h
    rig = human.add_builtin_rig(body, 'game_engine')
    bones = rig.data.bones
    names = [b.name for b in bones]
    for m in body.modifiers:
        m.show_viewport = False
    bpy.context.view_layer.update()
    e = body.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    V = np.array([q.co for q in e.vertices])[:SKIN] @ TURN.T
    F = np.array([quad(p.vertices) for p in body.data.polygons if max(p.vertices) < SKIN])
    W = weights(body, names, SKIN)
    np.savez(f'{work}/{who}_body.npz', V=V, F=F, W=W, names=names, head=np.array([b.head_local for b in bones]) @ TURN.T, tail=np.array([b.tail_local for b in bones]) @ TURN.T, par=np.array([names.index(b.parent.name) if b.parent else -1 for b in bones]))
    for m in body.modifiers:
        m.show_viewport = True
    bpy.ops.wm.save_as_mainfile(filepath=f'{work}/{who}.blend')
    print(who, 'height', round(max(z) - min(z), 3))


def quad(f):
    """Triangles carry their last corner twice."""
    f = list(f)
    return f if len(f) == 4 else f + [f[-1]]


def weights(o, names, n):
    w = np.zeros((n, len(names)), np.float32)
    group = {g.index: names.index(g.name) for g in o.vertex_groups if g.name in names}
    for v in o.data.vertices[:n]:
        for g in v.groups:
            if g.group in group:
                w[v.index, group[g.group]] += g.weight
    return w / np.maximum(w.sum(1, keepdims=True), 1e-6)


def opened(who, work):
    import bpy

    bpy.ops.wm.open_mainfile(filepath=f'{work}/{who}.blend')
    bpy, human, data = mpfb()
    return bpy, human, data, of(bpy, 'MESH')[0]


def clothes(who, work):
    bpy, human, data, body = opened(who, work)
    names = [str(n) for n in np.load(f'{work}/{who}_body.npz')['names']]
    out = {}
    for k, f in CLOTHES.items():
        o = human.add_mhclo_asset(f'{data}/clothes/{f}/{f}.mhclo', body, asset_type='Clothes', subdiv_levels=0, material_type='MAKESKIN')
        bpy.context.view_layer.update()
        me = o.data
        uv = me.uv_layers[0].data
        polys = [p for p in me.polygons if len(p.vertices) <= 4]
        out[k + '_v'] = np.array([q.co for q in me.vertices]) @ TURN.T
        out[k + '_f'] = np.array([quad(p.vertices) for p in polys])
        out[k + '_u'] = np.array([quad([tuple(uv[l].uv) for l in p.loop_indices]) for p in polys])
        out[k + '_w'] = weights(o, names, len(me.vertices))
    np.savez(f'{work}/{who}_cloth.npz', **out)


def heads(who, work):
    _, human, data, body = opened(who, work)
    b = PEOPLE[who]['brows']
    assets = dict(eyes=('eyes/low-poly/low-poly', 'Eyes'), lashes=('eyelashes/eyelashes02/eyelashes02', 'Eyelashes'), brows=(f'eyebrows/{b}/{b}', 'Eyebrows'))
    if who == 'b':
        assets['hair'] = ('hair/ponytail01/ponytail01', 'Hair')
    out = {}
    for n, (path, kind) in assets.items():
        me = human.add_mhclo_asset(f'{data}/{path}.mhclo', body, asset_type=kind, subdiv_levels=0, material_type='MAKESKIN').data
        me.calc_loop_triangles()
        uv = me.uv_layers[0].data
        out[n + '_v'] = np.array([q.co for q in me.vertices]) @ TURN.T
        out[n + '_t'] = np.array([list(t.vertices) for t in me.loop_triangles])
        out[n + '_u'] = np.array([[list(uv[l].uv) for l in t.loops] for t in me.loop_triangles], np.float32)
    uv = body.data.uv_layers[0].data
    polys = [p for p in body.data.polygons if max(p.vertices) < SKIN]
    out['body_f'] = np.array([quad(p.vertices) for p in polys])
    out['body_u'] = np.array([quad([tuple(uv[l].uv) for l in p.loop_indices]) for p in polys], np.float32)
    np.savez(f'{work}/{who}_head.npz', **out)


def pose(who, work, mocap):
    rig = Rig(f'{work}/{who}_body.npz')
    sw = Swing(rig, Capture(mocap), *swings(PEOPLE[who]['size'])['iron'])
    q = sw.pose(0)
    print(who, q['info'], sw.warn)
    np.savez(f'{work}/{who}_pose.npz', G=q['G'], P=q['P'], R=q['club'][0], butt=q['club'][1], ball=sw.ball)


def drape(who, work):
    from golfer_cloth import Body, Cloth, drape as settle, dual_skin, limb_weights, outside, folds, quad_normals, sew, soften, split_weights, subdivide, twist_names, unfold, with_twist, wrapped
    from golfer_mesh import from_quads

    rig, Q, C = Rig(f'{work}/{who}_body.npz'), np.load(f'{work}/{who}_pose.npz'), np.load(f'{work}/{who}_cloth.npz')
    G1, P1, ix = Q['G'], Q['P'], rig.ix
    names = rig.names + twist_names()
    G, P, p0 = with_twist(rig, G1, P1)

    def garment(k, sub, keep=None):
        v, F, U, w = (C[f'{k}_{a}'] for a in 'vfuw')
        if keep is not None:
            m = keep(v, F, U)
            F, U = F[m], U[m]
        used = np.unique(F)
        new = np.full(len(v), -1)
        new[used] = np.arange(len(used))
        v, w, F = v[used], w[used], new[F]
        for _ in range(sub):
            v, F, U, w = subdivide(v, F, U, w)
        if k == 'top':
            v, F, w = sew(v, F, w)
        return v, F, U, split_weights(rig, v, w)

    # The body at address. Skinning alone leaves the shoulders too square: relax them.
    bw = split_weights(rig, rig.V, rig.W)
    body = Body(rig.F, bw, names)
    body.update(rig.V)
    bx = dual_skin(G, P, p0, rig.V, bw)
    edges = Cloth(rig.V, rig.F).E
    lw = limb_weights(names, bw)
    mid = {q: P1[ix['upperarm_' + q]] * 0.72 + P1[ix['lowerarm_' + q]] * 0.28 for q in 'lr'}
    k = np.zeros(len(bx))
    for i, q in enumerate('lr'):
        k = np.maximum(k, (1 - smooth(0.06, 0.15, np.linalg.norm(bx - mid[q], axis=1))) * (lw[:, 1 + i] + lw[:, 0]))
    soften(bx, edges, k * 0.5, 30)
    out = dict(body_v=bx, body_w=bw)

    # Shoes are stiff; the source garments end in socks, which go.
    top = 0.105 if who == 'a' else 0.10
    sv, sF, sU, sw = garment('shoes', 0, lambda v, F, U: v[F][:, :, 1].max(1) < top)
    sx = dual_skin(G, P, p0, sv, sw)
    out.update(shoes_v=sx, shoes_r=sv, shoes_f=sF, shoes_u=sU, shoes_w=sw)
    foot = np.stack([P1[ix['foot_l']], P1[ix['foot_r']]])
    middle = lambda p: foot[np.argmin(np.abs(p[:, None, 2] - foot[None, :, 2]), 1)] * [1, 0, 1] + [0, 0.03, 0]
    shoe = outside(sx, sF, sv[:, 1] > 0.035, 0.004, about=middle)

    # Trousers: the part of the suit's texture between waistband and hem.
    v, F, U, w = garment('legs', 0, lambda v, F, U: (U.mean(1)[:, 0] > 0.355) & (U.mean(1)[:, 0] < 0.712))
    waist = v[:, 1].max()
    pin = smooth(waist - 0.09, waist - 0.015, v[:, 1])
    touch = limb_weights(names, w) > 0.05
    gap = np.full(len(v), 0.004)
    low = v[:, 1] < 0.2
    x, _, cl = settle(rig, body, rig.V, bw, v, F, w, G1, P1, pin, gap, touch, (1, 0.35, 0.35, 0.25), 1.0, steps=36, settle=30, iters=8, extra=lambda x: shoe(x, low), final=bx)
    for _ in range(3):
        soften(x, cl.E, (1 - smooth(0.12, 0.2, v[:, 1])) * 0.4, 4)
        body.push(x, touch, gap * 0.6)
        shoe(x, low)
    def open_folds(x, name, v, w, E):
        k = folds(rig, name, v)
        x += (unfold(G, P, p0, v, w)[0] - x) * k[:, None]
        soften(x, E, 1.6 * k * (1 - k), 8)

    open_folds(x, 'legs', v, w, cl.E)
    out.update(legs_v=x, legs_r=v, legs_f=F, legs_u=U, legs_w=w)
    belt = (v[:, 1] > waist - 0.2) & (v[:, 1] < waist - 0.03)
    hips, close = (outside(x, F, belt, g) for g in (0.007, 0.002))

    # Pullover, a little looser than its model away from cuffs, collar and hem.
    v, F, U, w = garment('top', 1)
    neck, reach = v[:, 1].max(), np.abs(v[:, 2])
    cuff = reach.max()
    loose = 0.007 * (1 - smooth(neck - 0.12, neck - 0.05, v[:, 1])) * (1 - smooth(cuff - 0.10, cuff - 0.05, reach))
    v = v + quad_normals(v, F)[0] * loose[:, None]
    pin = np.maximum(smooth(neck - 0.06, neck - 0.02, v[:, 1]) * (reach < 0.15), 0.6 * smooth(cuff - 0.06, cuff - 0.02, reach))
    touch = limb_weights(names, w) > 0.08
    arms = touch[:, 1:3].any(1)
    gap = np.full(len(v), 0.0045)
    x, _, cl = settle(rig, body, rig.V, bw, v, F, w, G1, P1, pin, gap, touch, (1, 0.3, 0.3, 0.25), 1.0, steps=36, settle=30, iters=8, extra=lambda x: hips(x, ~arms), final=bx)
    soften(x, cl.E, np.full(len(x), 0.3), 1)
    body.push(x, touch, gap)
    # The sleeve heads are cut for arms held out and leave corners on the shoulders, and cloth gathers over the belt at
    # the back. There the pullover simply follows the body.
    flat = np.zeros((len(rig.F), 4, 2))
    lie = wrapped(from_quads(rig.V, rig.F, flat, rig.V, bw), from_quads(bx, rig.F, flat, rig.V, bw), v)
    # Room for the trousers underneath.
    lie += quad_normals(lie, F)[0] * (0.003 + 0.009 * (1 - smooth(waist - 0.03, waist + 0.05, v[:, 1])) * ~arms)[:, None]
    k = np.zeros(len(v))
    for q in 'lr':
        k = np.maximum(k, 1 - smooth(0.13, 0.21, np.linalg.norm(v - rig.j('upperarm_' + q) - [0, 0.03, 0], axis=1)))
    sy = rig.j('upperarm_l')[1]
    k = np.maximum(k, smooth(sy - 0.12, sy - 0.03, v[:, 1]) * (reach < 0.2))
    back = 1 - smooth(-0.03, 0.03, v[:, 0])
    k = np.maximum(k, 0.92 * back * ~arms)
    # Creases stay under the arms, where cloth has nowhere else to go.
    for q in 'lr':
        pit = rig.j('upperarm_' + q) + [0, -0.09, -0.02 if q == 'r' else 0.02]
        k *= 1 - 0.8 * (1 - smooth(0.03, 0.08, np.linalg.norm(v - pit, axis=1)))
    x += (lie - x) * k[:, None]
    for _ in range(3):
        soften(x, cl.E, 0.12 + 0.2 * k * (1 - k) * 4, 4)
        y = x.copy()
        body.push(y, touch, gap)
        x += (y - x) * (1 - k)[:, None]
    k = (1 - smooth(waist - 0.02, waist + 0.05, v[:, 1])) * ~arms
    for _ in range(4):
        hips(x, ~arms)
        soften(x, cl.E, k * 0.45, 5)
    close(x, ~arms)
    open_folds(x, 'top', v, w, cl.E)
    out.update(top_v=x, top_r=v, top_f=F, top_u=U, top_w=w)
    # What the hem hides of the trousers draws back, so that it cannot show when hips and chest turn against each other.
    hem = v[:, 1].min()
    r = out['legs_r']
    out['legs_v'] = out['legs_v'] - quad_normals(out['legs_v'], out['legs_f'])[0] * 0.012 * smooth(hem + 0.005, hem + 0.05, r[:, 1])[:, None]
    np.savez(f'{work}/{who}_drape.npz', **out)


def parts(who, work):
    from golfer_cloth import fold_normals, with_twist
    from golfer_mesh import decimate, transfer
    from golfer_parts import build

    rig = Rig(f'{work}/{who}_body.npz')
    Q, D, H = (np.load(f'{work}/{who}_{n}.npz') for n in ('pose', 'drape', 'head'))
    ps, hair, meta = build(who, rig, Q['G'], Q['P'], D, H)
    skel = with_twist(rig, Q['G'], Q['P'])
    for p in ps:
        if p.lo is None:
            p.lo = decimate(p.start, BUDGET[p.name], p.keep)
        if p.name in ('top', 'legs'):
            fold_normals(p.lo, transfer(p.lo.as_built(), p.hi.as_built(), p.hi.w), p.name, rig, skel)
            fold_normals(p.hi, p.hi.w, p.name, rig, skel)
        print(who, p.name, len(p.hi.t), '->', len(p.lo.t))
    pickle.dump((ps, hair, meta), open(f'{work}/{who}_parts.pkl', 'wb'))


def paint(who, work, size):
    import golfer_paint as gp

    data = mpfb()[2]
    p = PEOPLE[who]
    suit, shoe = f'{data}/clothes/male_casualsuit01/male_casualsuit01', f'{data}/clothes/shoes01/shoes01'
    files = dict(skin=f"{data}/skins/{p['skin']}", legs=suit + '_diffuse.png', legs_n=suit + '_normal.png', shoes=shoe + '_diffuse.png', shoes_n=shoe + '_normal.png', brows=f"{data}/eyebrows/{p['brows']}/{p['brows']}.png", eyes=f'{data}/eyes/materials/brown_eye.png')
    ps, hair, meta = pickle.load(open(f'{work}/{who}_parts.pkl', 'rb'))
    gp.pack(ps)
    gp.paint(who, ps, meta, files, np.load(f'{work}/{who}_head.npz'), Rig(f'{work}/{who}_body.npz'), size, work)
    if hair is not None:
        gp.paint_hair(dict(hair=f'{data}/hair/ponytail01/ponytail01_diffuse.png'), gp.LOOK[who], work, who)
    pickle.dump((ps, hair, meta), open(f'{work}/{who}_packed.pkl', 'wb'))


def export(who, work, mocap):
    from golfer_export import write

    rig, Q, cap = Rig(f'{work}/{who}_body.npz'), dict(np.load(f'{work}/{who}_pose.npz')), Capture(mocap)
    ps, hair, _ = pickle.load(open(f'{work}/{who}_packed.pkl', 'rb'))
    pictures = {n: f'{work}/{who}_{n}.png' for n in ('color', 'normal', 'orm')}
    if hair is not None:
        pictures['hair'] = f'{work}/{who}_hair.png'
    write([(f'{work}/golfer-{who}.glb', None), (f'{work}/golfer-{who}-lo.glb', 4900 if hair is None else 4400)], who, ps, hair, rig, cap, PEOPLE[who]['size'], Q, pictures)


if __name__ == '__main__':
    a = argparse.ArgumentParser()
    a.add_argument('--work', required=True)
    a.add_argument('--mocap', required=True)
    a.add_argument('--who', default='ab')
    a.add_argument('--steps', default=','.join(STEPS))
    a.add_argument('--size', type=int, default=2048)
    o = a.parse_args()
    os.makedirs(o.work, exist_ok=True)
    more = dict(pose=(o.mocap,), export=(o.mocap,), paint=(o.size,))
    for step in o.steps.split(','):
        if step == 'clubs':
            sys.argv = ['golfer_clubs.py', o.work]
            runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'golfer_clubs.py'), run_name='__main__')
            continue
        for who in o.who:
            t = time.time()
            globals()[step](who, o.work, *more.get(step, ()))
            print(f'{who} {step} {time.time() - t:.0f} s', flush=True)
