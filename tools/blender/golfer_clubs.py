"""
Builds the golf clubs: python golfer_clubs.py <work dir> → <work dir>/clubs.glb, then
  node tools/models/pack.mjs <work dir>/clubs.glb public/models/clubs.glb --tex=512 --keep-names

Every part is modelled in the club's own frame, metres: the shaft runs down -y from the butt, x points to the
toe, -z is the way the face looks. Heads are built around the point where the shaft line meets the ground
(their origin), so src/render/golfer.ts puts a head at y = -length and stretches the shaft to it.
"""
import math
import sys

import bpy  # before bmesh, which it provides
import bmesh
import numpy as np
from PIL import Image

sys.path.insert(0, __file__.rsplit('/', 1)[0])
from golfer_glb import Glb

out = sys.argv[1]
rng = np.random.default_rng(4)

# ---------------------------------------------------------------- one 512 atlas
# Cells in pixels: x, y, w, h. Colour, then roughness and metalness.
CELLS = dict(
    steel=(0, 0, 128, 128), chrome=(128, 0, 128, 128), graphite=(256, 0, 128, 128), crown=(384, 0, 128, 128),
    face=(0, 128, 256, 128), rubber=(256, 128, 256, 128), black=(0, 256, 128, 64), white=(128, 256, 64, 64),
    sole=(192, 256, 192, 64), insert=(384, 256, 128, 64), bands=(0, 320, 256, 32), woodface=(256, 320, 256, 128),
)
S = 512
color = np.zeros((S, S, 3))
orm = np.ones((S, S, 3))
height = np.zeros((S, S))


def cell(name, rgb, rough, metal, relief=None, noise=0.0):
    x, y, w, h = CELLS[name]
    n = rng.normal(size=(h, w, 1)) * noise
    color[y : y + h, x : x + w] = np.asarray(rgb) * (1 + n)
    orm[y : y + h, x : x + w] = [1, rough, metal]
    if relief is not None:
        height[y : y + h, x : x + w] = relief(*np.meshgrid(np.arange(w), np.arange(h)))


brush = np.repeat(rng.normal(size=(128, 1, 1)), 128, 1) * 0.035
cell('steel', (0.56, 0.56, 0.57), 0.34, 1.0)
color[0:128, 0:128] *= 1 + brush
cell('chrome', (0.66, 0.67, 0.69), 0.14, 1.0)
cell('graphite', (0.028, 0.03, 0.034), 0.22, 0.0, noise=0.08)
cell('crown', (0.012, 0.014, 0.019), 0.10, 0.0)
cell('rubber', (0.022, 0.022, 0.023), 0.86, 0.0, lambda x, y: 0.5 * ((x + y) % 12 < 3) + 0.5 * ((x - y) % 12 < 3), noise=0.12)
cell('black', (0.015, 0.015, 0.016), 0.45, 0.0)
cell('white', (0.62, 0.62, 0.6), 0.4, 0.0)
cell('sole', (0.24, 0.245, 0.26), 0.38, 1.0)
cell('insert', (0.05, 0.05, 0.055), 0.5, 0.3, lambda x, y: 0.4 * (y % 8 < 3))
# Score lines: 4.2 mm apart, stopping short of heel and toe.
cell('face', (0.5, 0.5, 0.51), 0.42, 1.0, lambda x, y: -1.0 * ((y % 9 < 2) & (x > 44) & (x < 206) & (y > 6) & (y < 112)), noise=0.03)
x, y, w, h = CELLS['face']
color[y : y + h, x : x + w] *= np.where(height[y : y + h, x : x + w, None] < 0, 0.28, 1)
cell('woodface', (0.2, 0.2, 0.215), 0.36, 1.0, lambda x, y: -1.0 * ((y % 13 < 2) & ((x < 88) | (x > 168)) & (x > 30) & (x < 226) & (y > 18) & (y < 110)), noise=0.03)
x, y, w, h = CELLS['woodface']
color[y : y + h, x : x + w] *= np.where(height[y : y + h, x : x + w, None] < 0, 2.6, 1)
# Shaft bands: the steps of a steel shaft, a stripe near the ferrule.
cell('bands', (0.66, 0.67, 0.69), 0.16, 1.0)

gy, gx = np.gradient(height)
n = np.stack([-gx, gy, np.ones_like(gx) * 1.1], -1)
n /= np.linalg.norm(n, axis=-1, keepdims=True)
srgb = lambda c: np.where(c <= 0.0031308, c * 12.92, 1.055 * np.clip(c, 1e-6, 1) ** (1 / 2.4) - 0.055)
for name, a in (('color', srgb(np.clip(color, 0, 1))), ('orm', orm), ('normal', n * 0.5 + 0.5)):
    Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).save(f'{out}/clubs_{name}.png')

# ---------------------------------------------------------------- modelling helpers


class Part:
    """A mesh under construction, with a material cell and cell coordinates per face corner."""

    def __init__(self):
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new('uv')

    def face(self, vs, mat, uvs=None, smooth=True):
        try:
            f = self.bm.faces.new(vs)
        except ValueError:
            return None
        f.smooth = smooth
        x, y, w, h = CELLS[mat]
        for k, l in enumerate(f.loops):
            a, b = uvs[k] if uvs else (0.5, 0.5)
            a, b = 0.03 + 0.94 * min(max(a, 0), 1), 0.03 + 0.94 * min(max(b, 0), 1)
            l[self.uv].uv = ((x + a * w) / S, 1 - (y + b * h) / S)
        return f

    def loft(self, rings, mat, cap=(True, True), closed=True, turns=1.0, mats=None):
        """rings: arrays of points, all the same length. mats(i, k) can choose a cell per quad."""
        R = [[self.bm.verts.new(p) for p in r] for r in rings]
        n = len(R[0])
        for i in range(len(R) - 1):
            for k in range(n if closed else n - 1):
                q = (k + 1) % n
                m = mats(i, k) if mats else mat
                t = lambda a: (a / n * turns) % 1.0001
                u0, u1 = k / n * turns, (k + 1) / n * turns
                u0, u1 = u0 % 1, u0 % 1 + (u1 - u0)
                v0, v1 = i / (len(R) - 1), (i + 1) / (len(R) - 1)
                self.face([R[i][k], R[i + 1][k], R[i + 1][q], R[i][q]], m, [(u0, v0), (u0, v1), (u1, v1), (u1, v0)])
        for end, c in ((0, cap[0]), (-1, cap[1])):
            if c:
                m = mats(0 if end == 0 else len(R) - 2, 0) if mats else mat
                self.face(R[end] if end == 0 else R[end][::-1], m)
        return R

    def finish(self, name, merge=1e-5, bevel=0.0, angle=40, subdiv=0):
        bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts, dist=merge)
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)
        me = bpy.data.meshes.new(name)
        self.bm.to_mesh(me)
        o = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(o)
        bpy.context.view_layer.objects.active = o
        if subdiv:
            m = o.modifiers.new('s', 'SUBSURF')
            m.levels = subdiv
        if bevel:
            m = o.modifiers.new('b', 'BEVEL')
            m.width, m.segments, m.limit_method, m.angle_limit = bevel, 2, 'ANGLE', math.radians(angle)
            m.harden_normals = True
        e = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        return mesh_arrays(e, angle)


def mesh_arrays(me, angle):
    me.set_sharp_from_angle(angle=math.radians(angle)) if hasattr(me, 'set_sharp_from_angle') else None
    me.calc_loop_triangles()
    uv = me.uv_layers[0].data
    P, N, U = [], [], []
    normals = me.corner_normals
    for t in me.loop_triangles:
        for l, v in zip(t.loops, t.vertices):
            P.append(me.vertices[v].co[:])
            N.append(normals[l].vector[:])
            U.append((uv[l].uv[0], 1 - uv[l].uv[1]))
    a = np.round(np.concatenate([P, N, U], 1), 6)
    u, inv = np.unique(a, axis=0, return_inverse=True)
    return dict(position=u[:, :3], normal=u[:, 3:6], uv=u[:, 6:], index=inv.ravel())


def tube(part, stations, mat, n=14, mats=None, turns=1.0, cap=(True, True), centre=lambda y: (0, 0)):
    """stations: (y, radius) down the shaft."""
    a = np.arange(n) / n * 2 * math.pi
    rings = [np.stack([np.cos(a) * r + centre(y)[0], np.full(n, y), np.sin(a) * r + centre(y)[1]], 1) for y, r in stations]
    return part.loft(rings, mat, cap=cap, turns=turns, mats=mats)


def ground_frame(lie):
    """Rows: world axes (toe along the ground, up, back) as vectors of the club's frame."""
    l = math.radians(lie)
    return np.array([[math.sin(l), -math.cos(l), 0], [math.cos(l), math.sin(l), 0], [0, 0, 1]])


parts = {}

# ---- grips
p = Part()
tube(p, [(0.0, 0.0085), (-0.0004, 0.0118), (-0.0035, 0.0136), (-0.010, 0.0137), (-0.02, 0.0132), (-0.09, 0.0124), (-0.18, 0.0109), (-0.262, 0.0094), (-0.268, 0.0088), (-0.2695, 0.0072)], 'rubber', n=16, turns=2)
parts['grip'] = p.finish('grip')
p = Part()
n = 16
a = np.arange(n) / n * 2 * math.pi
rings = []
for y, w, d in ((0, 0.010, 0.010), (-0.0006, 0.0145, 0.0135), (-0.005, 0.0168, 0.0155), (-0.05, 0.0168, 0.0152), (-0.16, 0.0145, 0.013), (-0.262, 0.0105, 0.0098), (-0.268, 0.0085, 0.008)):
    # Flat on the side the thumbs lie on (+x).
    x = np.minimum(np.cos(a) * d, d * 0.72)
    rings.append(np.stack([x, np.full(n, y), np.sin(a) * w], 1))
p.loft(rings, 'rubber', turns=2)
parts['grip-putter'] = p.finish('grip-putter')

# ---- shafts, 1 m long from the butt; the runtime scales y
p = Part()
st = []
steps = 9
for k in range(steps):
    r = 0.0074 - (0.0074 - 0.0049) * k / (steps - 1)
    y0, y1 = -0.25 - 0.62 * k / steps, -0.25 - 0.62 * (k + 1) / steps
    st += [(y0 - 0.0006, r), (y1, r - 0.00006)]
tube(p, st + [(-1.0, 0.0048)], 'chrome', n=10, cap=(False, False))
parts['shaft-steel'] = p.finish('shaft-steel', angle=60)
p = Part()
tube(p, [(-0.25, 0.0077), (-0.5, 0.0068), (-0.75, 0.0056), (-1.0, 0.0044)], 'graphite', n=10, cap=(False, False))
parts['shaft-graphite'] = p.finish('shaft-graphite', angle=60)


def hosel(part, top, r_top, r_low, low, ferrule=0.024, mat='chrome'):
    tube(part, [(top + ferrule, 0.0052 if mat != 'graphite' else 0.0049), (top + 0.001, r_top), (top, r_top)], 'black', n=12, cap=(False, True))
    tube(part, [(top, r_top - 0.0002), (top - 0.001, r_top), ((top + low) / 2, (r_top + r_low) / 2), (low, r_low)], mat, n=12)


# ---- irons and wedges


def iron(name, loft, lie, size=1.0, sole=0.019, toe_h=0.056, heel_h=0.030, bounce=2.0, length=0.078, offset=0.003, back='sole'):
    p = Part()
    g = ground_frame(lie)
    lo = math.radians(loft)
    m = 22
    rings = []
    fuv = []
    for i in range(m):
        u = i / (m - 1)
        x = -0.004 + (length + 0.004) * u * size
        # Top line rises from the hosel to the toe, then rounds over; the leading edge rounds up at the toe.
        t = np.clip((u - 0.80) / 0.20, 0, 1)
        h = (heel_h + (toe_h - heel_h) * min(u / 0.80, 1) ** 1.15) * size
        r = 1 - math.sqrt(max(1 - t * t, 0))
        top = h - r * h * 0.50
        s = np.clip((0.10 - u) / 0.10, 0, 1)
        low = r * h * 0.40 + 0.0025 * s * size + 0.0016 * (2 * u - 1) ** 2
        w = sole * size * (0.80 + 0.30 * u) * (1 - 0.72 * r)
        tl = 0.0042 * size * (1 - 0.35 * r)
        # Profile across the head: up the face, over the top line, down the hollow back, round the sole.
        f = lambda y, d=0.0: (math.sin(lo) * 0 + (y - low) * math.tan(lo) + d)
        hs = top - low
        muscle = 0.40
        pr = [
            (low + 0.0012, f(low) + 0.0002),
            (low + hs * 0.33, f(low + hs * 0.33)),
            (low + hs * 0.66, f(low + hs * 0.66)),
            (top - 0.0008, f(top - 0.0008)),
            (top, f(top) + tl * 0.35),
            (top - 0.0007, f(top) + tl),
            (low + hs * 0.80, f(low + hs * 0.80) + tl * 1.02),
            (low + hs * (muscle + 0.08), f(low + hs * (muscle + 0.08)) + tl * 1.05),
            (low + hs * muscle, f(low + hs * muscle) + tl + (w - tl) * 0.30),
            (low + hs * 0.20, f(low + hs * 0.20) + w * 0.80),
            (low + 0.0030 + bounce * 0.0004, f(low) + w * 0.99),
            (low + 0.0008, f(low) + w * 0.86),
            (low - bounce * 0.00035, f(low) + w * 0.45),
            (low, f(low) + w * 0.12),
        ]
        ring = []
        for yy, zz in pr:
            ring.append(np.array([x, yy, zz - math.tan(lo) * 0.018 + offset]) @ g)
        rings.append(ring)

    def cellof(i, k):
        return 'face' if k < 3 else 'chrome' if k in (3, 4, 5) else 'steel' if k < 9 else 'chrome'

    R = [[p.bm.verts.new(q) for q in r] for r in rings]
    K = len(R[0])
    for i in range(m - 1):
        for k in range(K):
            q = (k + 1) % K
            u0, u1 = i / (m - 1), (i + 1) / (m - 1)
            v = lambda a: 1 - min(a, 3) / 3
            c = cellof(i, k)
            uv = [(u0, v(k)), (u0, v(k + 1)), (u1, v(k + 1)), (u1, v(k))] if c == 'face' else [(u0, k / K), (u0, (k + 1) / K), (u1, (k + 1) / K), (u1, k / K)]
            p.face([R[i][k], R[i][q], R[i + 1][q], R[i + 1][k]], c, uv)
    p.face(R[0][::-1], 'chrome')
    p.face(R[-1], 'chrome')
    hosel(p, 0.066 * size, 0.0066, 0.0070 * size, 0.012 * size)
    parts[name] = p.finish(name, angle=38)


iron('iron-long', 24, 61.5, 1.0, sole=0.020, toe_h=0.054, heel_h=0.027)
iron('iron-mid', 33, 62.5, 1.0, sole=0.020, toe_h=0.056, heel_h=0.028)
iron('iron-short', 43, 63.5, 1.0, sole=0.021, toe_h=0.058, heel_h=0.029, bounce=4)
iron('wedge', 56, 64, 1.0, sole=0.024, toe_h=0.061, heel_h=0.030, bounce=9, length=0.080)

# ---- woods: a pear-shaped shell. Direction (azimuth, elevation) → radius along a superellipse, cut by the face.


def wood(name, loft, lie, width, depth, tall, cg, crown_h, sole_flat, roll=0.28, graph=True):
    p = Part()
    g = ground_frame(lie)
    lo = math.radians(loft)
    nu, nv = 40, 18
    face_z = -0.006

    def outline(a):
        # Seen from above: broad and round at the back, fuller toward the toe.
        x, z = math.cos(a), math.sin(a)
        if z >= 0:
            r = 1 / (abs(x) ** 2.15 + abs(z) ** 2.15) ** (1 / 2.15)
            return x * r * width / 2 * (1.0 + 0.04 * x), z * r * depth * 0.80 * (1 - 0.10 * abs(x - 0.25))
        r = 1 / (abs(x) ** 3.2 + abs(z) ** 3.2) ** (1 / 3.2)
        return x * r * width / 2 * (1.0 + 0.04 * x), z * r * depth * 0.20

    rings = []
    for j in range(nv + 1):
        e = -math.pi / 2 + math.pi * j / nv
        ring = []
        for k in range(nu):
            a = 2 * math.pi * k / nu
            ox, oz = outline(a)
            c = abs(math.cos(e)) ** (0.62 if e > 0 else 0.42)
            s = math.sin(e)
            back = max(oz * c, 0) / (depth * 0.8)
            up = crown_h * (1 - 0.40 * back * back)
            dn = (tall - crown_h) * (1 - 0.55 * back ** 1.5)
            y = s * up if s > 0 else -(abs(s) ** 0.9) * dn
            if s < 0 and abs(s) > sole_flat:
                y = -dn * (0.97 + 0.03 * (abs(s) - sole_flat) / (1 - sole_flat))
            x_, z_ = ox * c, oz * c
            # The face: a plane leaning back by the loft, slightly bulged.
            zf = -depth * 0.20 + math.tan(lo) * y + (x_ * x_ + y * y) / (2 * roll)
            hit = z_ < zf or (z_ < -depth * 0.12)
            z_ = max(z_, zf) if z_ < zf else z_
            ring.append((x_, y, z_, z_ <= zf + 1e-4))
        rings.append(ring)
    V = {}

    def vert(j, k):
        key = (j, k % nu)
        if key not in V:
            x_, y_, z_, _ = rings[j][k % nu]
            # Face centre ends up `cg` toward the toe from where the shaft line meets the ground.
            q = np.array([x_ + cg, y_ + (tall - crown_h), z_ + depth * 0.20 + face_z])
            V[key] = p.bm.verts.new(q @ g)
        return V[key]

    for j in range(nv):
        for k in range(nu):
            q = [(j, k), (j + 1, k), (j + 1, k + 1), (j, k + 1)]
            r = [rings[a][b % nu] for a, b in q]
            on = sum(t[3] for t in r) >= 4
            mid_y = sum(t[1] for t in r) / 4
            mat = 'woodface' if on else ('crown' if mid_y > -0.12 * tall else 'sole')
            uv = [((t[0] / width) + 0.5, 0.5 - t[1] / tall) for t in r]
            p.face([vert(*a) for a in q], mat, uv)
    hosel(p, 0.066 if tall > 0.05 else 0.052, 0.0068, 0.0082, 0.037 if tall > 0.05 else 0.026, mat='crown')
    parts[name] = p.finish(name, merge=1e-4, angle=48)


wood('driver', 10.5, 57.5, 0.122, 0.112, 0.062, 0.040, 0.034, 0.55)
wood('wood', 16, 57, 0.100, 0.086, 0.040, 0.034, 0.022, 0.6, roll=0.24)
wood('hybrid', 22, 58.5, 0.090, 0.058, 0.038, 0.031, 0.020, 0.6, roll=0.24)

# ---- putter: a small mallet with a face insert and two wings


def putter():
    p = Part()
    lie = 70
    g = ground_frame(lie)
    # Box sections from the face back; x along the face, y up. Shaft enters near the heel with a short bend.
    cg = 0.012
    H, L = 0.025, 0.104

    def block(x0, x1, y0, y1, z0, z1, mat, top=None):
        c = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        a = [p.bm.verts.new(np.array([x + cg, y, z0]) @ g) for x, y in c]
        b = [p.bm.verts.new(np.array([x + cg, y, z1]) @ g) for x, y in c]
        p.face(a[::-1], 'insert' if mat == 'faceblock' else mat, [(0, 1), (1, 1), (1, 0), (0, 0)][::-1], smooth=False)
        p.face(b, 'black' if mat == 'faceblock' else mat, smooth=False)
        for k in range(4):
            q = (k + 1) % 4
            p.face([a[k], a[q], b[q], b[k]], 'black' if mat == 'faceblock' else (top if top and k == 2 else mat), smooth=False)

    block(-L / 2, L / 2, 0.0015, H, -0.0125, 0.006, 'faceblock')
    block(-L / 2 + 0.004, -L / 2 + 0.030, 0.002, 0.019, 0.006, 0.066, 'black')
    block(L / 2 - 0.030, L / 2 - 0.004, 0.002, 0.019, 0.006, 0.066, 'black')
    block(-0.024, 0.024, 0.002, 0.008, 0.006, 0.058, 'sole')
    block(-0.0008, 0.0008, 0.0081, 0.0086, 0.007, 0.057, 'white')
    # Neck: from the shaft line down into the heel side of the head.
    n = 10
    a = np.arange(n) / n * 2 * math.pi
    pts = [np.array([0, 0.075, 0]), np.array([0, 0.045, 0.0]), np.array([0.0, 0.030, 0.0])]
    rings = [np.stack([np.cos(a) * 0.0046 + q[0], np.full(n, q[1]), np.sin(a) * 0.0046 + q[2]], 1) for q in pts]
    rings.append(rings[-1] * [1, 0, 1] + [0.004, 0.018, 0])
    p.loft(rings, 'chrome')
    parts['putter'] = p.finish('putter', bevel=0.0022, angle=35)


putter()

# ---------------------------------------------------------------- write
glb = Glb()
mat = glb.material('club', *(glb.image(f'{out}/clubs_{k}.png') for k in ('color', 'normal', 'orm')))
for name, m in parts.items():
    glb.node(name=name, mesh=glb.mesh(name, [dict(material=mat, **m)]))
    lo, hi = m['position'].min(0), m['position'].max(0)
    print(f"{name:15s} {len(m['index']) // 3:5d} tris  {np.round(lo, 3)} {np.round(hi, 3)}")
glb.save(f'{out}/clubs.glb')
