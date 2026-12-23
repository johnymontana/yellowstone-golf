"""Course furniture and the building materials: python course_kit.py <work-dir>  (after course_tex.py)

Writes <work-dir>/course-kit.glb (props that share the wood sheet) and <work-dir>/course-lodge.glb
(four materials on small quads: logs, shingle, stone, window). Pack both with tools/models/pack.mjs --keep-names.
Units are metres. Every prop stands on z = 0 and faces -y (+z in the game).
"""
from __future__ import annotations

import math
import random
import sys
from pathlib import Path

import bpy  # first: it puts bmesh and mathutils on the path
import bmesh
from mathutils import Matrix, Vector, noise

WORK = Path(sys.argv[-1])
R = random.Random(5)
STRIP = 128 / 1024


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def image_material(name, color, normal=None, orm=None, rough=0.85):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    t = m.node_tree
    b = next(n for n in t.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = 0

    def tex(f, data):
        n = t.nodes.new("ShaderNodeTexImage")
        n.image = bpy.data.images.load(str(WORK / f))
        if data:
            n.image.colorspace_settings.name = "Non-Color"
        return n

    t.links.new(tex(color, False).outputs["Color"], b.inputs["Base Color"])
    if normal:
        k = t.nodes.new("ShaderNodeNormalMap")
        t.links.new(tex(normal, True).outputs["Color"], k.inputs["Color"])
        t.links.new(k.outputs["Normal"], b.inputs["Normal"])
    if orm:
        s = t.nodes.new("ShaderNodeSeparateColor")
        t.links.new(tex(orm, True).outputs["Color"], s.inputs["Color"])
        t.links.new(s.outputs["Green"], b.inputs["Roughness"])
    return m


def plain(name, rgb, rough):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Base Color"].default_value = (*rgb, 1)
    b.inputs["Roughness"].default_value = rough
    return m


def strip_v(k, t):
    """v of the wood sheet: strip k from the top, t in 0-1 across it, clear of its neighbours."""
    return 1 - (k + 0.04 + 0.92 * t) * STRIP


class Mesh:
    """Collects faces with uvs in one bmesh, then becomes an object."""

    def __init__(self):
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new("UVMap")
        self.mats = []

    def mat(self, m):
        if m not in self.mats:
            self.mats.append(m)
        return self.mats.index(m)

    def face(self, pts, uvs, mat, smooth=False):
        f = self.bm.faces.new([self.bm.verts.new(p) for p in pts])
        f.material_index = self.mat(mat)
        f.smooth = smooth
        for l, t in zip(f.loops, uvs):
            l[self.uv].uv = t
        return f

    def grid(self, rows, uvs, mat, closed=False, smooth=True):
        """Quads over rows of points; uvs has the same layout (one more column when closed)."""
        vs = [[self.bm.verts.new(p) for p in r] for r in rows]
        n = len(rows[0])
        for i in range(len(rows) - 1):
            for j in range(n if closed else n - 1):
                k = (j + 1) % n
                f = self.bm.faces.new([vs[i][j], vs[i][k], vs[i + 1][k], vs[i + 1][j]])
                f.material_index = self.mat(mat)
                f.smooth = smooth
                for l, (a, b) in zip(f.loops, ((i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j))):
                    l[self.uv].uv = uvs[a][b]
        return vs

    def log(self, a, b, r0, r1, mat, strip=6, seg=14, rings=5, wob=0.02, u0=None, caps=(True, True), end=0, bevel=0.06, slant=None, seed=None):
        """A peeled trunk from a to b. slant tilts the far cut: a normal for the plane through b."""
        a, b = Vector(a), Vector(b)
        ax = (b - a).normalized()
        side = ax.cross(Vector((0, 0, 1)) if abs(ax.z) < 0.9 else Vector((1, 0, 0))).normalized()
        up = ax.cross(side)
        L = (b - a).length
        u0 = R.random() if u0 is None else u0
        seed = R.random() * 100 if seed is None else seed
        ts = [0.0] + [i / rings for i in range(rings + 1)] + [1.0]
        rows, uvs = [], []
        for i, t in enumerate(ts):
            rad = r0 + (r1 - r0) * t
            k = 1 - bevel if i in (0, len(ts) - 1) else 1.0
            inset = 0 if i in (0, len(ts) - 1) else bevel * rad * (1 if i == 1 else -1 if i == len(ts) - 2 else 0) / L
            row = []
            for j in range(seg):
                w = 2 * math.pi * j / seg
                d = side * math.cos(w) + up * math.sin(w)
                q = 1 + wob * noise.noise(d * 1.3 + Vector((t * L * 2, seed, 0)))
                p = a + ax * (L * (t + inset)) + d * rad * k * q
                if slant is not None and t > 0.5:
                    n = Vector(slant).normalized()
                    c = b + ax * (L * inset if i == len(ts) - 2 else 0)
                    p = p - ax * ((p - c).dot(n) / ax.dot(n))
                row.append(p)
            rows.append(row)
            uvs.append([(u0 + (t + inset) * L / 2.0, strip_v(strip, j / seg)) for j in range(seg + 1)])
        vs = self.grid(rows, uvs, mat, closed=True)
        for which, row, on in ((0, vs[0], caps[0]), (1, vs[-1], caps[1])):
            if not on:
                continue
            vv = [self.bm.verts.new(v.co) for v in row]
            f = self.bm.faces.new(vv if which else vv[::-1])
            f.material_index = self.mat(mat)
            for l in f.loops:
                j = vv.index(l.vert)
                w = 2 * math.pi * j / seg
                l[self.uv].uv = ((0.5 + 0.44 * math.cos(w) + end) * STRIP, STRIP * (0.5 + 0.44 * math.sin(w)))
        return self

    def board(self, lo, hi, mat, strip=0, along="x", u0=None, bevel=0.004, skip=()):
        """A sawn board: box with softened edges, grain along x, y or z."""
        lo, hi = Vector(lo), Vector(hi)
        i = "xyz".index(along)
        u0 = R.random() if u0 is None else u0
        c, h = (lo + hi) / 2, (hi - lo) / 2
        b2 = bmesh.new()
        bmesh.ops.create_cube(b2, size=2)
        for v in b2.verts:
            v.co = Vector(v.co[k] * h[k] for k in range(3)) + c
        if bevel:
            bmesh.ops.bevel(b2, geom=list(b2.edges), offset=bevel, segments=1, affect="EDGES")
        b2.normal_update()
        for f in b2.faces:
            n = f.normal
            if any(n[k] * s > 0.9 for k, s in skip):
                continue
            ax = max(range(3), key=lambda k: abs(n[k]))
            if ax == i:  # end grain
                a, b = [k for k in range(3) if k != i]
                uv = [((1 + 0.5 + 0.40 * (p.co[a] - c[a]) / max(h[a], h[b])) * STRIP, STRIP * (0.5 + 0.40 * (p.co[b] - c[b]) / max(h[a], h[b]))) for p in f.verts]
            else:
                w = 3 - i - ax
                uv = [(u0 + (p.co[i] - lo[i]) / 2.0, strip_v(strip, min(max((p.co[w] - lo[w]) / max(hi[w] - lo[w], 0.09), 0), 1))) for p in f.verts]
            self.face([p.co.copy() for p in f.verts], uv, mat)
        b2.free()
        return self

    def lathe(self, prof, mat, uv, seg=12, at=(0, 0, 0)):
        rows = [[(at[0] + r * math.cos(2 * math.pi * j / seg), at[1] + r * math.sin(2 * math.pi * j / seg), at[2] + z) for j in range(seg)] for r, z in prof]
        uvs = [[(uv[0] + 0.02 * j / seg, uv[1] + 0.02 * i / len(prof)) for j in range(seg + 1)] for i in range(len(prof))]
        self.grid(rows, uvs, mat, closed=True)
        return self

    def object(self, name, merge=True):
        if merge:
            bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts, dist=1e-5)
        me = bpy.data.meshes.new(name)
        self.bm.to_mesh(me)
        self.bm.free()
        for m in self.mats:
            me.materials.append(m)
        o = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(o)
        return o


STEEL = (2.6 * STRIP, 0.06)
WHITE = (4.6 * STRIP, 0.06)
GREY = (6.6 * STRIP, 0.06)


def ao(objs, dist=0.6, ground=True, samples=24, floor=0.35):
    """Bake ambient occlusion into vertex colours, with the ground under the prop."""
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = samples
    if sc.world is None:
        sc.world = bpy.data.worlds.new("w")
    sc.world.light_settings.distance = dist
    g = None
    if ground:
        bpy.ops.mesh.primitive_plane_add(size=60)
        g = bpy.context.object
    for o in objs:
        a = o.data.color_attributes.new("Color", "FLOAT_COLOR", "CORNER")
        o.data.color_attributes.active_color = a
        for k in objs:
            k.hide_render = k is not o
        bpy.ops.object.select_all(action="DESELECT")
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.bake(type="AO", target="VERTEX_COLORS")
        for c in a.data:
            v = max(c.color[0], 0) ** 0.8
            v = floor + (1 - floor) * v
            c.color = (v, v, v, 1)
    for k in objs:
        k.hide_render = False
    if g:
        bpy.data.objects.remove(g)


def export(path, objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB", use_selection=True, export_yup=True, export_apply=True,
                              export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_tangents=False)


def props():
    wood = image_material("wood", "wood_color.png", "wood_normal.png")
    inlay = plain("inlay", (0.8, 0.8, 0.8), 0.45)
    face = plain("face", (0.2, 0.1, 0.06), 0.7)
    out = []

    # Tee marker: a stump cut on the slant, an enamel disc let into the cut.
    m = Mesh()
    n = Vector((0, -0.62, 1)).normalized()
    top = Vector((0, 0, 0.165))
    m.log((0, 0, -0.06), top, 0.068, 0.064, wood, seg=24, rings=3, wob=0.05, slant=n, bevel=0.07, caps=(False, True))
    e1 = Vector((1, 0, 0))
    e2 = n.cross(e1)
    ring = lambda r, z: [top + n * z + (e1 * math.cos(2 * math.pi * j / 28) + e2 * math.sin(2 * math.pi * j / 28)) * r for j in range(28)]
    flat = lambda k: [[(0.5, 0.5)] * 29 for _ in range(k)]
    m.grid([ring(0.036, 0.0006), ring(0.036, 0.0035), ring(0.0335, 0.0048), ring(0.0005, 0.0056)], flat(4), inlay, closed=True)
    out.append(m.object("marker"))

    # Bench: half a log on two cradles.
    m = Mesh()
    rows, uvs = [], []
    seg, L, rad = 16, 1.75, 0.2
    ts = [0, 0.012, 0.2, 0.4, 0.6, 0.8, 0.988, 1]
    for i, t in enumerate(ts):
        k = 0.95 if i in (0, len(ts) - 1) else 1
        row = []
        for j in range(seg + 1):
            w = math.pi + math.pi * j / seg
            q = 1 + 0.04 * noise.noise(Vector((t * 4, math.cos(w), math.sin(w))))
            row.append(((t - 0.5) * L, math.cos(w) * rad * k * q, 0.43 + math.sin(w) * rad * k * q * 0.92 + 0.012 * math.sin(t * 7)))
        rows.append(row)
        uvs.append([(t * L / 2, strip_v(6, j / seg)) for j in range(seg + 1)])
    m.grid(rows, uvs, wood)
    for s in range(3):  # sawn top, worn in the middle
        y0, y1 = -rad + s * 2 * rad / 3, -rad + (s + 1) * 2 * rad / 3
        tops = [[((t - 0.5) * L, y, 0.43 + 0.012 * math.sin(t * 7) - 0.006 * math.sin(math.pi * t) * (1 - (y / rad) ** 2)) for y in (y1, y0)] for t in ts]
        m.grid(tops, [[(0.13 + t * L / 2, strip_v(4, (2 - s) / 3 + q / 3)) for q in (0, 1)] for t in ts], wood)
    for k in (0, -1):
        c = [Vector(p) for p in rows[k]]
        f = c if k else c[::-1]
        m.face(f, [((0.5 + 0.44 * (p.y / rad)) * STRIP, STRIP * (0.5 + 0.44 * (p.z - 0.43 + rad / 2) / rad)) for p in f], wood)
    for x in (-0.55, 0.55):
        m.log((x, -0.25, 0.115), (x, 0.25, 0.115), 0.125, 0.125, wood, seg=16, rings=2, wob=0.03)
    out.append(m.object("bench"))

    # Hole sign: two posts, a thick routed board between them.
    m = Mesh()
    W, H0, H1, T = 1.5, 0.62, 1.32, 0.055
    for x in (-W / 2 - 0.085, W / 2 + 0.085):
        m.log((x, 0, -0.1), (x, 0, 1.5), 0.082, 0.074, wood, seg=16, rings=5, wob=0.035, bevel=0.22, caps=(False, True))
    n = 16
    top_z = lambda t: H1 + 0.05 * math.sin(math.pi * t)
    cols = []
    for i in range(n + 1):
        t = i / n
        x = (t - 0.5) * W
        b = 0.012
        cols.append([(x, T / 2 - b, H0), (x, T / 2, H0 + b), (x, T / 2, top_z(t) - b), (x, T / 2 - b, top_z(t)), (x, -T / 2 + b, top_z(t)), (x, -T / 2, top_z(t) - b), (x, -T / 2, H0 + b), (x, -T / 2 + b, H0)])
    fr = [[cols[i][5], cols[i][6]] for i in range(n + 1)]
    fu = [[(i / n, 1.0), (i / n, 0.0)] for i in range(n + 1)]
    m.grid(fr, fu, face, smooth=False)
    back = [[cols[i][k] for k in (6, 7, 0, 1, 2, 3, 4, 5)] for i in range(n + 1)]
    m.grid(back, [[(i / n * W / 2, strip_v(6, k / 7)) for k in range(8)] for i in range(n + 1)], wood, smooth=False)
    for x in (-W / 2 - 0.02, W / 2 + 0.02):
        for z in (0.78, 1.18):
            m.log((x - 0.1, -0.02, z), (x + 0.1, -0.02, z), 0.012, 0.012, wood, seg=8, rings=1, wob=0)
    out.append(m.object("sign"))

    # Bunker rake, lying on its tines: ash handle, dark head.
    m = Mesh()
    m.log((0, 0, 0.055), (0, 1.62, 0.030), 0.0135, 0.0125, wood, seg=8, rings=4, wob=0.0, bevel=0.3)
    m.board((-0.29, -0.03, 0.045), (0.29, 0.012, 0.075), wood, strip=6, along="x", bevel=0.006)
    for i in range(13):
        x = -0.27 + i * 0.045
        m.lathe([(0.001, -0.012), (0.0065, 0.0), (0.008, 0.05)], wood, STEEL, seg=5, at=(x, -0.01, 0))
    out.append(m.object("rake"))

    # Flagstick: 2.13 m of tapered fibreglass above the green, ferrule and knob.
    m = Mesh()
    m.lathe([(0.0095, -0.10), (0.0095, 0.22), (0.0085, 0.9), (0.0065, 1.55), (0.0055, 2.10), (0.0055, 2.112), (0.0085, 2.116), (0.0095, 2.122), (0.0085, 2.128), (0.0005, 2.132)], wood, WHITE, seg=10)
    out.append(m.object("pole"))
    ao(out)

    # Parts that course.ts repeats by the thousand: no baked occlusion.
    m = Mesh()
    m.board((-1, -0.069, -0.045), (1, 0.069, 0), wood, strip=0, u0=0.0, bevel=0.005, skip=((2, -1),))
    plank = m.object("plank")
    m = Mesh()
    m.log((0, 0, 0), (0, 0, 1), 1.0, 0.94, wood, seg=10, rings=1, wob=0.0, u0=0.1, caps=(False, True), end=1, bevel=0.0)
    log = m.object("log")
    white = lambda o: [setattr(c, "color", (1, 1, 1, 1)) for c in o.data.color_attributes.new("Color", "FLOAT_COLOR", "CORNER").data]
    for o in (plank, log):
        white(o)
        o.data.color_attributes.active_color = o.data.color_attributes[0]
    export(WORK / "course-kit.glb", out + [plank, log])
    for o in out + [plank, log]:
        print(o.name, len(o.data.polygons), "faces")


def materials():
    reset()
    objs = []
    for i, (n, orm, rough) in enumerate((("logs", None, 0.8), ("shingle", None, 0.92), ("stone", None, 0.93), ("window", "window_orm.png", 0.7))):
        mat = image_material(n, f"{n}_color.png", f"{n}_normal.png", orm, rough)
        m = Mesh()
        m.face([(i, 0, 0), (i + 0.5, 0, 0), (i + 0.5, 0, 0.5), (i, 0, 0.5)], [(0, 0), (1, 0), (1, 1), (0, 1)], mat)
        objs.append(m.object(n))
    export(WORK / "course-lodge.glb", objs)


if __name__ == "__main__":
    reset()
    props()
    materials()
