"""Old Faithful Inn: python course_inn.py <work-dir>

Writes <work-dir>/course-inn.glb: geometry only, one object per material. Their names match the sheets in
course-lodge.glb (logs, shingle, stone, window) and course-kit.glb (wood), and course.ts puts those on. Pack with tools/models/pack.mjs --keep-names.

The plan is the mapped footprint (OpenStreetMap) and every eave, ridge and roof height was measured from the USGS
lidar points, so the model sits on the terrain the way the building does. Lengths are metres. The working frame has
u along the front (to the right as you face away from the door), v toward the back and h above the ground at the porch.
"""
from __future__ import annotations

import math
import random
import sys
from pathlib import Path

import bpy  # first: it puts bmesh and mathutils on the path
import bmesh
from mathutils import Vector

WORK = Path(sys.argv[-1])
R = random.Random(1904)

# Hole frame of the footprint: origin of (u, v), direction of u, and the middle of the footprint's bounding box.
ORIGIN = (38.0, 300.0)
TURN = math.radians(-12.6)
MIDDLE = (29.545, 320.145)
UX = (math.cos(TURN), math.sin(TURN))
VX = (-math.sin(TURN), math.cos(TURN))

TILE = {"logs": (4.4, 2.2), "shingle": (2.24, 2.24), "stone": (1.9, 1.9), "wood": (2.0, 1.0)}
# Shingle, tint on the sheet: walls are stained dark brown, roofs have weathered to the grey of driftwood.
WALL = (0.35, 0.22, 0.14)
ROOF = (0.98, 0.96, 0.93)
LOGS = (0.92, 0.86, 0.80)
TRIM = (0.62, 0.50, 0.38)
WHITE = (0.95, 0.93, 0.88)
STONE = (0.95, 0.92, 0.90)
STRIP = 1 / 8


def strip_v(k, t):
    return (k + 0.04 + 0.92 * t) * STRIP


def world(p):
    """(u, v, h) to Blender axes: x east, y north, z up, around the middle of the footprint."""
    u, v, h = p
    x = ORIGIN[0] + u * UX[0] + v * VX[0] - MIDDLE[0]
    z = ORIGIN[1] + u * UX[1] + v * VX[1] - MIDDLE[1]
    return Vector((x, -z, h))


class Sheet:
    """Faces of one material."""

    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new("UVMap")
        self.col = self.bm.loops.layers.float_color.new("Color")
        self.mat = bpy.data.materials.new(name)

    def face(self, pts, uvs, out, tint=(1, 1, 1), shade=1.0):
        """pts in (u, v, h); uvs with v down, as in glTF; `out` is any vector that points off the visible side."""
        w = [world(p) for p in pts]
        o = world(out) - world((0, 0, 0))
        n = sum(((w[i] - w[0]).cross(w[i + 1] - w[0]) for i in range(1, len(w) - 1)), Vector())
        sh = shade if isinstance(shade, (tuple, list)) else [shade] * len(pts)
        rows = list(zip(w, uvs, sh))
        if n.dot(o) < 0:
            rows.reverse()
        if n.length < 1e-6:
            return
        f = self.bm.faces.new([self.bm.verts.new(p) for p, _, _ in rows])
        for l, (_, t, s) in zip(f.loops, rows):
            l[self.uv].uv = (t[0], 1 - t[1])
            l[self.col] = (tint[0] * s, tint[1] * s, tint[2] * s, 1)

    def object(self):
        me = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(me)
        me.materials.append(self.mat)
        me.color_attributes.active_color_index = me.color_attributes.render_color_index = 0
        o = bpy.data.objects.new(self.name, me)
        bpy.context.collection.objects.link(o)
        return o


S = {}


def add(a, b, k=1.0):
    return tuple(x + y * k for x, y in zip(a, b))


def sub(a, b):
    return tuple(x - y for x, y in zip(a, b))


def lerp(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def beam(a, b, w, h, tint=TRIM, shade=1.0, strip=6, faces="tfbu", side=None):
    """Squared timber with its top centre line on a-b. faces: top, front, back, under."""
    d = sub(b, a)
    L = math.sqrt(sum(x * x for x in d))
    s = side or (-d[1], d[0], 0)
    n = math.sqrt(sum(x * x for x in s)) or 1
    s = tuple(x / n * w / 2 for x in s)
    u0 = R.random()
    u1 = u0 + L / 2
    v0, v1 = strip_v(strip, 0.15), strip_v(strip, 0.85)
    uv = [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
    lo = (0, 0, -h)
    m = S["wood"]
    if "t" in faces:
        m.face([add(a, s), add(b, s), add(b, s, -1), add(a, s, -1)], uv, (0, 0, 1), tint, shade)
    if "f" in faces:
        m.face([add(a, s), add(b, s), add(add(b, s), lo), add(add(a, s), lo)], uv, s, tint, shade * 0.9)
    if "b" in faces:
        m.face([add(a, s, -1), add(b, s, -1), add(add(b, s, -1), lo), add(add(a, s, -1), lo)], uv, (-s[0], -s[1], 0), tint, shade * 0.9)
    if "u" in faces:
        m.face([add(add(a, s), lo), add(add(b, s), lo), add(add(b, s, -1), lo), add(add(a, s, -1), lo)], uv, (0, 0, -1), tint, shade * 0.4)


def log(a, b, r, seg=8, tint=TRIM, shade=1.0, caps=True):
    a, b = Vector(a), Vector(b)
    ax = (b - a).normalized()
    s = ax.cross(Vector((0, 0, 1)) if abs(ax.z) < 0.9 else Vector((1, 0, 0))).normalized()
    t = ax.cross(s)
    L = (b - a).length
    u0 = R.random()
    ring = [s * math.cos(2 * math.pi * i / seg) + t * math.sin(2 * math.pi * i / seg) for i in range(seg)]
    m = S["wood"]
    for i in range(seg):
        p, q = ring[i], ring[(i + 1) % seg]
        k = shade * (0.72 + 0.28 * max((p + q).z / 2, 0) if abs(ax.z) < 0.9 else 1)
        m.face([a + p * r, a + q * r, b + q * r, b + p * r], [(u0, strip_v(6, i / seg)), (u0, strip_v(6, (i + 1) / seg)), (u0 + L / 2, strip_v(6, (i + 1) / seg)), (u0 + L / 2, strip_v(6, i / seg))], tuple(p + q), tint, k)
    if caps:
        for c, d in ((a, -ax), (b, ax)):
            m.face([c + p * r for p in ring], [(0.0625 + 0.055 * math.cos(2 * math.pi * i / seg), 0.9375 + 0.055 * math.sin(2 * math.pi * i / seg)) for i in range(seg)], tuple(d), (0.8, 0.72, 0.6), shade)


CELL = {"diamond": (0, 0), "sash": (0.5, 0), "door": (0, 0.5), "vent": (0.5, 0.5)}


def opening(c, along, out, w, h, kind, trim=WHITE, sill=True):
    """A window or door centred on c (bottom middle, on the wall), `along` and `out` unit vectors."""
    e = 0.05
    p = add(c, out, e)
    a, b = add(p, along, -w / 2), add(p, along, w / 2)
    x, y = CELL[kind]
    uv = lambda s, t: (x + 0.004 + s * 0.492, y + 0.004 + t * 0.492)
    S["window"].face([a, b, add(b, (0, 0, h)), add(a, (0, 0, h))], [uv(0, 1), uv(1, 1), uv(1, 0), uv(0, 0)], out, (1, 1, 1), (1, 1, 0.78, 0.78))
    if sill:
        q = add(c, out, 0.06)
        beam(add(add(q, along, -w / 2 - 0.14), (0, 0, h + 0.15)), add(add(q, along, w / 2 + 0.14), (0, 0, h + 0.15)), 0.18, 0.15, trim, 0.8, side=out, faces="tfu")
        beam(add(q, along, -w / 2 - 0.08), add(q, along, w / 2 + 0.08), 0.2, 0.09, trim, 0.8, side=out, faces="tfu")


def wall(a, b, y0, y1, out, rows, tint=None, eave=0.45):
    """Upright wall from a to b (u, v pairs). rows: (sheet, up to height) from the bottom."""
    L = math.hypot(b[0] - a[0], b[1] - a[1])
    s0 = a[0] + a[1]
    y = y0
    for name, top in rows:
        top = min(top, y1)
        if top <= y + 1e-3:
            continue
        cuts = [y] + [c for c in (y0 + 0.9, y1 - 1.1) if y + 0.2 < c < top - 0.05] + [top]
        tu, tv = TILE[name]
        for lo, hi in zip(cuts, cuts[1:]):
            k = lambda h: (0.66 + 0.34 * min(1, (h - y0) / 0.9)) * (1 - eave * max(0, 1 - (y1 - h) / 1.1))
            S[name].face([(*a, lo), (*b, lo), (*b, hi), (*a, hi)], [(s0 / tu, -lo / tv), ((s0 + L) / tu, -lo / tv), ((s0 + L) / tu, -hi / tv), (s0 / tu, -hi / tv)], (*out, 0), tint or {"logs": LOGS, "shingle": WALL, "stone": STONE}[name], (k(lo), k(lo), k(hi), k(hi)))
        y = top


def row(a, b, y, out, gap, w, h, kind, trim=WHITE, skip=(), margin=1.0, every=1):
    """Evenly spaced openings along a wall."""
    L = math.hypot(b[0] - a[0], b[1] - a[1])
    n = max(0, int((L - 2 * margin + gap - w) / gap))
    al = ((b[0] - a[0]) / L, (b[1] - a[1]) / L, 0)
    for i in range(0, n, every):
        d = L / 2 + (i - (n - 1) / 2) * gap
        u, v = a[0] + al[0] * d, a[1] + al[1] * d
        if any(p <= d <= q for p, q in skip):
            continue
        opening((u, v, y), al, (*out, 0), w, h, kind, trim)


class Roof:
    """A gable roof: ridge along s at t = mid. to(s, t, h) gives (u, v, h)."""

    def __init__(self, along_u, s0, s1, mid, half, eave, ridge):
        self.along_u, self.s0, self.s1, self.mid, self.half, self.eave, self.ridge = along_u, s0, s1, mid, half, eave, ridge
        self.k = (ridge - eave) / half

    def to(self, s, t, h):
        return (s, t, h) if self.along_u else (t, s, h)

    def vec(self, s, t, h=0.0):
        return (s, t, h) if self.along_u else (t, s, h)

    def at(self, t):
        """Roof height over t."""
        return self.ridge - self.k * abs(t - self.mid)

    def slope(self, side, s0=None, s1=None, over=0.8, ends=(0.6, 0.6), top=0.0, tint=ROOF, th=0.2, barge=True):
        s0 = self.s0 if s0 is None else s0
        s1 = self.s1 if s1 is None else s1
        e0, e1 = s0 - ends[0], s1 + ends[1]
        t0 = self.mid + side * top
        te = self.mid + side * (self.half + over)
        ye, yt = self.at(te) + th, self.at(t0) + th
        L = math.hypot(te - t0, yt - ye)
        n = self.vec(0, side * self.k, 1.0)
        m = S["shingle"]
        # Bands keep long slopes from reading as one flat card: each has its own weathering.
        bands = max(1, round(L / 5))
        for i in range(bands):
            a, b = i / bands, (i + 1) / bands
            p = lambda s, f: self.to(s, t0 + (te - t0) * f, yt + (ye - yt) * f)
            sh = lambda f: 1.06 - 0.16 * f
            m.face([p(e0, b), p(e1, b), p(e1, a), p(e0, a)], [(e0 / 2.24, L * b / 2.24), (e1 / 2.24, L * b / 2.24), (e1 / 2.24, L * a / 2.24), (e0 / 2.24, L * a / 2.24)], n, tint, (sh(b), sh(b), sh(a), sh(a)))
        dn = (0, 0, -th - 0.02)
        A, B, C, D = self.to(e0, te, ye), self.to(e1, te, ye), self.to(e1, t0, yt), self.to(e0, t0, yt)
        w = S["wood"]
        uv = [(e0 / 2, strip_v(6, 0.2)), (e1 / 2, strip_v(6, 0.2)), (e1 / 2, strip_v(6, 0.8)), (e0 / 2, strip_v(6, 0.8))]
        w.face([add(q, dn) for q in (A, B, C, D)], uv, (-n[0], -n[1], -1), TRIM, 0.3)
        w.face([A, B, add(B, (0, 0, -0.26)), add(A, (0, 0, -0.26))], uv, self.vec(0, side), TRIM, 0.85)
        if barge:
            for s, d, p, q in ((e0, -1, A, D), (e1, 1, B, C)):
                w.face([p, q, add(q, (0, 0, -0.36)), add(p, (0, 0, -0.36))], [(0, strip_v(6, 0.2)), (L / 2, strip_v(6, 0.2)), (L / 2, strip_v(6, 0.8)), (0, strip_v(6, 0.8))], self.vec(d, 0), TRIM, 0.9)
        # Rafter tails under the eave.
        n_t = int((s1 - s0) / 1.25)
        for i in range(n_t + 1):
            s = s0 + (s1 - s0) * i / max(n_t, 1)
            a = self.to(s, te - side * 0.12, self.at(te - side * 0.12) - 0.02)
            b = self.to(s, te - side * (over + 0.35), self.at(te - side * (over + 0.35)) - 0.02)
            log(a, b, 0.085, 5, TRIM, 0.6, caps=False)

    def gable(self, s, d, y0=None, t0=None, t1=None, rows=(), base=None, purlins=True, tint=WALL):
        """End wall above the eaves, with its windows given as (t, h, w, h, kind)."""
        t0 = self.mid - self.half if t0 is None else t0
        t1 = self.mid + self.half if t1 is None else t1
        pts = [(t0, self.at(t0))]
        if t0 < self.mid < t1:
            pts.append((self.mid, self.ridge))
        pts.append((t1, self.at(t1)))
        # Fan of upright strips, so shade can follow the rake.
        n = max(4, int((t1 - t0) / 1.6))
        ts = sorted({t0, t1, *([self.mid] if t0 < self.mid < t1 else []), *(t0 + (t1 - t0) * i / n for i in range(n + 1))})
        y = min(self.eave, self.at(t0), self.at(t1)) if y0 is None else y0
        for a, b in zip(ts, ts[1:]):
            ha, hb = self.at(a), self.at(b)
            sa, sb = max(ha - 1.0, y), max(hb - 1.0, y)
            f = lambda t, h: (t / 2.24, -h / 2.24)
            S["shingle"].face([self.to(s, a, y), self.to(s, b, y), self.to(s, b, sb), self.to(s, a, sa)], [f(a, y), f(b, y), f(b, sb), f(a, sa)], self.vec(d, 0), tint, 0.98)
            S["shingle"].face([self.to(s, a, sa), self.to(s, b, sb), self.to(s, b, hb), self.to(s, a, ha)], [f(a, sa), f(b, sb), f(b, hb), f(a, ha)], self.vec(d, 0), tint, (0.98, 0.98, 0.5, 0.5))
        al = self.vec(0, 1)
        for t, h, w, hh, kind in rows:
            opening(self.to(s, t, h), al, self.vec(d, 0), w, hh, kind)
        if purlins:
            for i in range(9):
                f = -0.96 + 1.92 * i / 8
                t = self.mid + f * self.half
                if t0 - 0.1 <= t <= t1 + 0.1:
                    h = self.at(t) - 0.14
                    log(self.to(s - d * 0.2, t, h), self.to(s + d * 0.78, t, h), 0.15, 6, TRIM, 0.85)

    def dormer(self, side, s, face_t, w, eave, ridge=None, kind="diamond", n=1, win=(0.9, 1.25), sill=0.55, over=0.45, rise=0.55, tint=ROOF):
        """
        A dormer on one slope: its front stands over `face_t` metres from the ridge line, `w` wide. With `ridge` it
        is a gabled dormer; without, a shed dormer whose roof climbs back at `rise`.
        """
        f = self.mid + side * face_t
        base = self.at(f)
        out = self.vec(0, side)
        al = self.vec(1, 0)
        a, b = s - w / 2, s + w / 2
        back = lambda h: self.mid + side * max((self.ridge - h) / self.k, 0)
        P = self.to
        sh = S["shingle"]
        q = lambda x, y: (x / 2.24, -y / 2.24)
        sh.face([P(a, f, base), P(b, f, base), P(b, f, eave), P(a, f, eave)], [q(a, base), q(b, base), q(b, eave), q(a, eave)], out, WALL, (0.7, 0.7, 0.9, 0.9))
        # Corner boards.
        for x in (a, b):
            beam(P(x, f, eave), P(x, f + side * 0.001, base - 0.1), 0.16, 0.0, TRIM, faces="")
            log(P(x, f, base - 0.1), P(x, f, eave), 0.09, 6, TRIM, 0.95, caps=False)
        for x, d in ((a, -1), (b, 1)):
            sh.face([P(x, f, base), P(x, f, eave), P(x, back(eave), eave)], [q(f, base), q(f, eave), q(back(eave), eave)], self.vec(d, 0), WALL, (0.6, 0.9, 0.7))
        if ridge:
            top = back(ridge)
            sh.face([P(a, f, eave), P(b, f, eave), P(s, f, ridge)], [q(a, eave), q(b, eave), q(s, ridge)], out, WALL, (0.9, 0.9, 0.6))
            k = (ridge - eave) / (w / 2)
            th = 0.12
            for x, d in ((a, -1), (b, 1)):
                xo, ho = x + d * over, eave - over * k
                fo = f + side * over
                L = math.hypot(w / 2 + over, ridge - ho)
                A, B, C, D = P(xo, fo, ho + th), P(s, fo, ridge + th), P(s, top, ridge + th), P(xo, back(ho + th), ho + th)
                sh.face([A, B, C, D], [(fo / 2.24, L / 2.24), (fo / 2.24, 0), (top / 2.24, 0), (back(ho) / 2.24, L / 2.24)], self.vec(d * k, 0, 1), tint, (0.92, 1.05, 1.0, 0.85))
                dn = (0, 0, -th - 0.02)
                uv = [(0, strip_v(6, 0.2)), (L / 2, strip_v(6, 0.2)), (L / 2, strip_v(6, 0.8)), (0, strip_v(6, 0.8))]
                S["wood"].face([add(A, dn), add(B, dn), add(P(s, f, ridge), (0, 0, -0.02)), add(P(xo, f, ho), (0, 0, -0.02))], uv, self.vec(-d * k, 0, -1), TRIM, 0.35)
                S["wood"].face([A, B, add(B, (0, 0, -0.24)), add(A, (0, 0, -0.24))], uv, out, TRIM, 1.0)
                S["wood"].face([A, D, add(D, (0, 0, -0.16)), add(A, (0, 0, -0.16))], uv, self.vec(d, 0), TRIM, 0.8)
        else:
            bt = self.mid + side * max((self.ridge - eave + face_t * rise) / (self.k + rise) if self.k + rise else 0, 0)
            # Where a roof rising from the front eave at `rise` meets the main slope.
            t = max((self.ridge - eave - rise * face_t) / (self.k - rise), 0.0)
            bt = self.mid + side * t
            hb = self.at(bt)
            fo = f + side * over
            ho = eave - over * rise
            A, B, C, D = P(a - over * 0.7, fo, ho + 0.14), P(b + over * 0.7, fo, ho + 0.14), P(b + over * 0.7, bt, hb + 0.14), P(a - over * 0.7, bt, hb + 0.14)
            L = math.hypot(face_t - t, hb - ho)
            sh.face([A, B, C, D], [(a / 2.24, L / 2.24), (b / 2.24, L / 2.24), (b / 2.24, 0), (a / 2.24, 0)], self.vec(0, side * rise, 1), tint, (0.92, 0.92, 1.03, 1.03))
            uv = [(0, strip_v(6, 0.2)), (w / 2, strip_v(6, 0.2)), (w / 2, strip_v(6, 0.8)), (0, strip_v(6, 0.8))]
            S["wood"].face([A, B, add(B, (0, 0, -0.24)), add(A, (0, 0, -0.24))], uv, out, TRIM, 1.0)
            S["wood"].face([add(A, (0, 0, -0.18)), add(B, (0, 0, -0.18)), P(b, f, eave - 0.03), P(a, f, eave - 0.03)], uv, (0, 0, -1), TRIM, 0.35)
            for x, d in ((a, -1), (b, 1)):
                sh.face([P(x, f, eave), P(x, back(eave), eave), P(x, bt, hb)], [q(f, eave), q(back(eave), eave), q(bt, hb)], self.vec(d, 0), WALL, (0.8, 0.8, 0.6))
                S["wood"].face([A if d < 0 else B, D if d < 0 else C, add(D if d < 0 else C, (0, 0, -0.2)), add(A if d < 0 else B, (0, 0, -0.2))], uv, self.vec(d, 0), TRIM, 0.85)
        ww, hh = win
        for i in range(n):
            x = s + (i - (n - 1) / 2) * (w - 0.5) / n
            opening(P(x, f, base + sill), al, out, min(ww, (w - 0.5) / n - 0.12), hh, kind)


def rail(a, b, h=1.0, gap=1.9, tint=TRIM):
    """Rustic log railing."""
    L = math.dist(a, b)
    n = max(1, round(L / gap))
    for i in range(n + 1):
        p = lerp(a, b, i / n)
        log(p, add(p, (0, 0, h + 0.08)), 0.075, 6, tint)
    for y in (h, h * 0.35):
        log(add(a, (0, 0, y)), add(b, (0, 0, y)), 0.06, 6, tint, caps=False)
    m = max(1, round(L / 0.55))
    for i in range(m):
        p, q = lerp(a, b, (i + 0.1) / m), lerp(a, b, (i + 0.9) / m)
        up = i % 2
        log(add(p, (0, 0, h * (0.35 if up else 0.97))), add(q, (0, 0, h * (0.97 if up else 0.35))), 0.035, 5, tint, 0.9, caps=False)


def flat(poly, ground, top, tint=(0.42, 0.42, 0.43), storeys=(), skirt=1.5, parapet=0.25, kind="sash", base="stone", gap=2.5, skip=(), roof=True):
    """A flat-roofed wing on an outline: stone footing, shingle walls and a steep shingled skirt under the roof edge."""
    a = sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(poly, poly[1:] + poly[:1]))
    n = len(poly)
    inset = []
    for i in range(n):
        p, c, q = poly[i - 1], poly[i], poly[(i + 1) % n]
        n0, n1 = normal(p, c, a), normal(c, q, a)
        d = 1 + n0[0] * n1[0] + n0[1] * n1[1]
        inset.append(((n0[0] + n1[0]) / d, (n0[1] + n1[1]) / d))
    if roof:
        S["wood"].face([(*p, top - 0.05) for p in poly], [(p[0] / 9, strip_v(2, 0.5)) for p in poly], (0, 0, 1), tint, 1)
    for i in range(n):
        if i in skip:
            continue
        p, q = poly[i], poly[(i + 1) % n]
        o = normal(p, q, a)
        L = math.dist(p, q)
        y1 = top - skirt
        wall(p, q, ground, y1, o, [(base, ground + 1.0), ("shingle", 99)])
        if skirt:
            # The skirt flares out over the wall below.
            e = 0.5
            lo = [add((*p, 0), (*inset[i], 0), e), add((*q, 0), (*inset[(i + 1) % n], 0), e)]
            k = lambda t: (t[0], t[1], y1 - 0.15)
            s0 = p[0] + p[1]
            S["shingle"].face([k(lo[0]), k(lo[1]), (*q, top), (*p, top)], [(s0 / 2.24, 0.8), ((s0 + L) / 2.24, 0.8), ((s0 + L) / 2.24, 0), (s0 / 2.24, 0)], (*o, 0.4), ROOF, (0.9, 0.9, 1, 1))
            S["wood"].face([k(lo[0]), k(lo[1]), (*q, y1 - 0.15), (*p, y1 - 0.15)], [(0, strip_v(6, 0.2)), (L / 2, strip_v(6, 0.2)), (L / 2, strip_v(6, 0.8)), (0, strip_v(6, 0.8))], (0, 0, -1), TRIM, 0.35)
            beam(add(k(lo[0]), (0, 0, 0.06)), add(k(lo[1]), (0, 0, 0.06)), 0.12, 0.22, TRIM, 0.95, side=(*o, 0), faces="fu")
        beam((*p, top + parapet), (*q, top + parapet), 0.34, parapet + 0.15, TRIM, 0.9, side=(*o, 0), faces="tfbu")
        for y in storeys:
            if y + 1.4 < y1:
                row(p, q, y, o, gap, 1.0, 1.35, kind)


def normal(p, q, area):
    d = (q[0] - p[0], q[1] - p[1])
    L = math.hypot(*d) or 1
    s = 1 if area > 0 else -1
    return (d[1] / L * s, -d[0] / L * s)


def chimney(u, v, w, d, y0, y1, cap=True):
    wd = (w / 2, d / 2)
    for k, (lo, hi, g) in enumerate(((y0, y1 - 1.0, 1.0), (y1 - 1.0, y1 - 0.75, 1.1), (y1 - 0.75, y1 - 0.2, 0.98), (y1 - 0.2, y1, 1.16))):
        a, b = wd[0] * g, wd[1] * g
        c = [(u - a, v - b), (u + a, v - b), (u + a, v + b), (u - a, v + b)]
        for i in range(4):
            p, q = c[i], c[(i + 1) % 4]
            o = ((p[0] + q[0]) / 2 - u, (p[1] + q[1]) / 2 - v)
            wall(p, q, lo, hi, o, [("stone", 99)], (0.92, 0.84, 0.80), eave=0.1)
        for y, s in ((hi, 1), (lo, -1)):
            S["stone"].face([(*p, y) for p in c], [((p[0] - u) / 1.9, (p[1] - v) / 1.9) for p in c], (0, 0, s), (0.9, 0.84, 0.8), 0.95 if s > 0 else 0.4)
    if cap:
        for i in (-1, 1):
            c = [(u + i * w * 0.22 + a * w * 0.15, v + b * d * 0.3) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
            S["stone"].face([(*p, y1 + 0.02) for p in c], [(0, 0), (0.2, 0), (0.2, 0.2), (0, 0.2)], (0, 0, 1), (1, 1, 1), 0.03)


# ------------------------------------------------------------------ the building

FLAGS = []


def old_house():
    mid, half, eave, ridge = -1.2, 19.0, 6.4, 25.2
    r = Roof(True, -10.4, 19.6, mid, half, eave, ridge)
    ground = -0.3
    north, south = mid - half, mid + half
    # Front slope is wider than the back one: the back is notched where the wings pass behind.
    r.slope(-1, over=1.1, ends=(1.1, 1.1), top=1.7)
    r.slope(1, s0=-8.6, s1=16.4, over=0.9, ends=(0.9, 0.9), top=1.7)
    # Front and back walls: log ground storey, shingle above.
    wall((-10.4, north), (19.6, north), ground, eave, (0, -1), [("stone", 0.6), ("logs", 3.9), ("shingle", 99)], eave=0.6)
    wall((-8.6, south), (16.4, south), ground, eave, (0, 1), [("stone", 0.6), ("logs", 3.9), ("shingle", 99)])
    for u in (-7.6, -4.2, 13.4, 16.8):
        opening((u, north, 1.3), (1, 0, 0), (0, -1, 0), 1.9, 1.7, "diamond")
    # The door: a great plank leaf between side lights.
    for u, k in ((3.4, "door"), (5.6, "door"), (1.4, "diamond"), (7.6, "diamond")):
        opening((u, north, 0.62 if k == "door" else 1.3), (1, 0, 0), (0, -1, 0), 2.1 if k == "door" else 1.3, 2.5 if k == "door" else 1.7, k, TRIM)
    # Gable ends. The part ahead of the ridge is wider than the part behind it.
    for s, d, b in ((-10.4, -1, -8.6), (19.6, 1, 16.4)):
        front = []
        for h, ts in ((6.9, (-17.5, -14.6, -11.7, -8.8, -5.6)), (10.4, (-13.2, -10.2, -7.2, -4.4)), (14.0, (-9.6, -6.8, -4.2)), (17.6, (-5.8, -3.4)), (20.9, (-3.0,))):
            front += [(t, h, 1.05, 1.45, "diamond") for t in ts]
        r.gable(s, d, y0=eave, t1=-1.2, rows=front)
        wall((s, north), (s, -1.2), ground, eave, (d, 0), [("stone", 0.6), ("logs", 3.9), ("shingle", 99)], eave=0.0)
        rear = []
        for h, ts in ((6.9, (3.2, 6.2, 9.2, 12.2, 15.2)), (10.4, (2.4, 5.2, 8.0, 10.8)), (14.0, (1.8, 4.4, 7.2)), (17.6, (1.4, 3.8))):
            rear += [(t, h, 1.05, 1.45, "diamond") for t in ts]
        r.gable(b, d, y0=eave, t0=-1.2, rows=rear)
        wall((b, -1.2), (b, south), ground, eave, (d, 0), [("stone", 0.6), ("logs", 3.9), ("shingle", 99)], eave=0.0)
        # The step between them.
        q = lambda x, y: (x / 2.24, -y / 2.24)
        S["shingle"].face([(s, -1.2, 6), (b, -1.2, 6), (b, -1.2, ridge), (s, -1.2, ridge)], [q(s, 6), q(b, 6), q(b, ridge), q(s, ridge)], (0, 1, 0), WALL, 0.8)
    # Front dormers: five along the eaves, a long one above between a pair, three small ones near the top.
    for s in (-7.0, -1.3, 4.6, 10.5, 16.2):
        r.dormer(-1, s, 17.6, 3.5, 10.0, 11.75, n=2, win=(1.25, 1.3), sill=0.75, over=0.6)
    r.dormer(-1, 4.6, 12.2, 12.6, 15.5, None, n=6, win=(1.35, 1.3), sill=0.8, over=0.7, rise=0.42)
    for s in (-7.4, 16.6):
        r.dormer(-1, s, 11.9, 2.7, 16.0, 17.6, n=1, win=(1.3, 1.35), sill=0.8, over=0.55)
    for s in (-2.6, 4.6, 11.8):
        r.dormer(-1, s, 6.6, 2.2, 20.9, 22.2, n=1, win=(1.1, 1.05), sill=0.55, over=0.45)
    # Back dormers.
    for s in (-5.8, 13.4):
        r.dormer(1, s, 12.0, 3.0, 15.4, 17.1, n=1, win=(1.3, 1.3), sill=0.7, over=0.5)
    for s in (13.0, -1.5):
        r.dormer(1, s, 5.8, 2.6, 21.5, 22.9, n=1, win=(1.1, 1.05), sill=0.5, over=0.45)
    # Widow's walk: a railed deck along the ridge, and the flagstaffs.
    top = ridge + 0.55
    w0, w1, d0, d1 = -10.6, 17.6, mid - 1.95, mid + 1.95
    S["wood"].face([(w0, d0, top), (w1, d0, top), (w1, d1, top), (w0, d1, top)], [(0, strip_v(1, 0.1)), (14, strip_v(1, 0.1)), (14, strip_v(1, 0.9)), (0, strip_v(1, 0.9))], (0, 0, 1), (0.8, 0.76, 0.7), 1)
    S["wood"].face([(w0, d0, top - 0.24), (w1, d0, top - 0.24), (w1, d1, top - 0.24), (w0, d1, top - 0.24)], [(0, strip_v(6, 0.1)), (14, strip_v(6, 0.1)), (14, strip_v(6, 0.9)), (0, strip_v(6, 0.9))], (0, 0, -1), TRIM, 0.3)
    for v in (d0, d1):
        beam((w0, v, top), (w1, v, top), 0.2, 0.3)
        rail((w0, v, top), (w1, v, top), 1.05, 2.0)
        for i in range(9):
            u = w0 + 0.5 + (w1 - w0 - 1) * i / 8
            s = -1 if v == d0 else 1
            log((u, v - s * 0.1, top - 0.25), (u, v - s * 0.9 + s * 1.9, r.at(v + s * 1.0) - 0.05), 0.09, 6)
    for u in (w0, w1):
        beam((u, d0, top), (u, d1, top), 0.2, 0.3)
        rail((u, d0, top), (u, d1, top), 1.05, 1.9)
    for i in range(6):
        u = w0 + 0.9 + (w1 - w0 - 1.8) * i / 5
        tall = 6.4 if i in (0, 5) else 5.2
        log((u, d0 + 0.25, top - 0.2), (u, d0 + 0.25, top + tall), 0.055, 6, (1.5, 1.45, 1.35))
        FLAGS.append((u, d0 + 0.25, top + tall - 0.12))
    chimney(6.4, 11.4, 2.9, 3.3, 8.0, 29.2)


def porch():
    """The porte-cochere: a flat deck on crossed-log piers, open underneath, railed above."""
    a, b, v0, v1, y = -10.3, 18.6, -28.0, -20.2, 4.25
    S["wood"].face([(a, v0, y), (b, v0, y), (b, v1, y), (a, v1, y)], [(0, strip_v(1, 0.05)), (14, strip_v(1, 0.05)), (14, strip_v(1, 0.95)), (0, strip_v(1, 0.95))], (0, 0, 1), (0.72, 0.68, 0.62), 1)
    S["wood"].face([(a, v0, y - 0.3), (b, v0, y - 0.3), (b, v1, y - 0.3), (a, v1, y - 0.3)], [(0, strip_v(0, 0.05)), (14, strip_v(0, 0.05)), (14, strip_v(0, 0.95)), (0, strip_v(0, 0.95))], (0, 0, -1), TRIM, 0.32)
    for i in range(24):
        u = a + (b - a) * i / 23
        log((u, v0 - 0.7, y - 0.24), (u, v1, y - 0.24), 0.13, 6, TRIM, 0.8)
    for v in (v0 + 0.3, (v0 + v1) / 2):
        log((a - 0.5, v, y - 0.55), (b + 0.5, v, y - 0.55), 0.22, 8, TRIM, 0.9)
    for u in (a, b):
        beam((u, v0, y), (u, v1, y), 0.26, 0.4)
    beam((a, v0, y), (b, v0, y), 0.26, 0.4)
    rail((a, v0, y), (b, v0, y), 1.0, 2.05)
    rail((a, v0, y), (a, v1, y), 1.0, 2.0)
    rail((b, v0, y), (b, v1, y), 1.0, 2.0)
    n = 6
    for i in range(n):
        u = a + 0.4 + (b - a - 0.8) * i / (n - 1)
        for v in (v0 + 0.3, (v0 + v1) / 2):
            # Pier of stacked logs, two ways about, on a stone foot; knees up to the beam.
            c = 0.62
            box = [(u - c, v - c), (u + c, v - c), (u + c, v + c), (u - c, v + c)]
            for k in range(4):
                p, q = box[k], box[(k + 1) % 4]
                wall(p, q, -0.4, 0.75, ((p[0] + q[0]) / 2 - u, (p[1] + q[1]) / 2 - v), [("stone", 99)], eave=0.1)
            S["stone"].face([(*p, 0.75) for p in box], [(p[0] / 1.9, p[1] / 1.9) for p in box], (0, 0, 1), STONE, 0.9)
            y0 = 0.88
            j = 0
            while y0 < y - 0.95:
                for s in (-0.36, 0.36):
                    if j % 2:
                        log((u - 0.66, v + s, y0), (u + 0.66, v + s, y0), 0.135, 7, TRIM, 0.95)
                    else:
                        log((u + s, v - 0.66, y0), (u + s, v + 0.66, y0), 0.135, 7, TRIM, 0.95)
                y0 += 0.245
                j += 1
            for s in (-1, 1):
                log((u + s * 0.3, v, y - 1.7), (u + s * 1.7, v, y - 0.7), 0.11, 6, TRIM, 0.9)
    # Doors onto the deck, and the log screen under the eaves.
    for u in (-6.4, -3.0, 11.6, 15.6):
        opening((u, -20.2, 4.35), (1, 0, 0), (0, -1, 0), 1.2, 1.75, "diamond")
    opening((4.6, -20.2, 4.28), (1, 0, 0), (0, -1, 0), 1.5, 2.05, "door")


def low_wings():
    rows = [("stone", 1.5), ("logs", 3.4), ("shingle", 99)]
    # East: ridge along u, a cross gable at its end, dormers both sides.
    e = Roof(True, 19.0, 55.0, -0.6, 8.9, 6.4, 13.9)
    e.slope(-1, s1=41.6, ends=(0, 0), over=0.7)
    e.slope(-1, s0=54.4, s1=55.0, ends=(0, 0.7), over=0.7)
    e.slope(1, ends=(0, 0.7), over=0.7)
    e.gable(55.0, 1, rows=[(t, h, 1.0, 1.4, "diamond") for h, ts in ((7.0, (-5.4, -2.2, 1.0, 4.2)), (10.2, (-2.0, 0.8))) for t in ts])
    wall((19.6, -9.5), (41.1, -9.5), 0.6, 6.4, (0, -1), rows)
    wall((16.4, 8.3), (55.0, 8.3), 0.6, 6.4, (0, 1), rows)
    wall((55.0, -13.5), (55.0, 8.3), 0.6, 6.4, (1, 0), rows, eave=0.1)
    row((20.4, -9.5), (41.1, -9.5), 1.9, (0, -1), 2.7, 1.1, 1.4, "diamond")
    row((20.4, -9.5), (41.1, -9.5), 4.3, (0, -1), 2.7, 1.1, 1.3, "diamond")
    for y in (1.9, 4.3):
        row((17.4, 8.3), (43.0, 8.3), y, (0, 1), 2.7, 1.1, 1.35, "diamond")
        row((55.0, -13.5), (55.0, 8.3), y, (1, 0), 2.7, 1.1, 1.35, "diamond")
    x = Roof(False, -13.5, -0.6, 48.0, 7.0, 6.3, 13.0)
    x.slope(-1, ends=(0.7, 0), over=0.6)
    x.slope(1, ends=(0.7, 0), over=0.6)
    x.gable(-13.5, -1, rows=[(t, h, 1.0, 1.4, "diamond") for h, ts in ((7.0, (44.6, 48.0, 51.4)), (9.9, (48.0,))) for t in ts])
    wall((41.0, -13.5), (55.0, -13.5), 0.6, 6.3, (0, -1), rows, eave=0.1)
    wall((41.0, -13.5), (41.0, -9.5), 0.6, 6.3, (-1, 0), rows)
    for y in (1.9, 4.3):
        row((41.0, -13.5), (55.0, -13.5), y, (0, -1), 2.7, 1.1, 1.35, "diamond")
    for s in (23.4, 37.0):
        e.dormer(-1, s, 7.4, 4.4, 9.9, 12.4, n=2, win=(1.25, 1.35), sill=1.0, over=0.5)
    e.dormer(-1, 30.0, 7.4, 3.2, 9.6, 11.3, n=1, win=(1.4, 1.35), sill=0.9, over=0.5)
    for s in (25.6, 35.0, 44.4):
        e.dormer(1, s, 7.2, 3.6, 10.0, 12.0, n=2, win=(1.2, 1.35), sill=1.0, over=0.5)
    e.dormer(1, 51.3, 7.4, 3.0, 9.2, 10.7, n=1, win=(1.3, 1.3), sill=0.8, over=0.5)
    chimney(30.5, -0.2, 1.5, 1.1, 11.0, 15.6)

    # West, much the same, with long shed dormers behind and the elbow to the 1920s wing.
    w = Roof(True, -43.0, -9.8, -0.6, 8.9, 6.4, 13.9)
    w.slope(-1, s1=-9.8, ends=(0, 0), over=0.7)
    w.slope(1, s1=-8.6, ends=(0, 0), over=0.7)
    rows = [("stone", 0.9), ("logs", 3.4), ("shingle", 99)]
    wall((-20.6, -9.5), (-10.4, -9.5), -0.8, 6.4, (0, -1), rows)
    wall((-43.0, -9.5), (-34.0, -9.5), -0.8, 6.4, (0, -1), rows)
    wall((-43.0, 8.3), (-8.6, 8.3), -0.8, 6.4, (0, 1), rows)
    for y in (1.4, 4.2):
        row((-20.6, -9.5), (-10.4, -9.5), y, (0, -1), 2.7, 1.1, 1.35, "diamond")
        row((-41.0, -9.5), (-34.0, -9.5), y, (0, -1), 2.7, 1.1, 1.35, "diamond")
    row((-41.0, 8.3), (-15.0, 8.3), 5.0, (0, 1), 2.7, 1.1, 1.2, "diamond")
    c = Roof(False, -14.2, -0.6, -27.3, 6.7, 6.2, 12.5)
    c.slope(-1, ends=(0.7, 0), over=0.6)
    c.slope(1, ends=(0.7, 0), over=0.6)
    c.gable(-14.2, -1, rows=[(t, h, 1.0, 1.4, "diamond") for h, ts in ((6.9, (-30.4, -27.3, -24.2)), (9.7, (-27.3,))) for t in ts])
    wall((-34.0, -14.2), (-20.6, -14.2), -0.8, 6.2, (0, -1), rows, eave=0.1)
    wall((-34.0, -14.2), (-34.0, -9.0), -0.8, 6.2, (-1, 0), rows)
    wall((-20.6, -14.2), (-20.6, -9.0), -0.8, 6.2, (1, 0), rows)
    for y in (1.4, 4.2):
        row((-34.0, -14.2), (-20.6, -14.2), y, (0, -1), 2.7, 1.1, 1.35, "diamond")
    w.dormer(-1, -15.5, 7.4, 3.6, 9.8, 11.8, n=2, win=(1.25, 1.35), sill=0.95, over=0.5)
    w.dormer(-1, -37.4, 7.4, 3.6, 9.9, 12.1, n=2, win=(1.25, 1.35), sill=0.95, over=0.5)
    for s in (-13.4, -19.7, -26.0, -32.2, -38.2):
        w.dormer(1, s, 6.9, 5.2, 9.95, None, n=3, win=(1.2, 1.35), sill=0.9, over=0.45, rise=0.6)
    # Elbow: the ridge turns toward the northwest and drops into the flat wing.
    p0, p1 = (-40.0, -0.6), (-54.5, -12.2)
    d = (p1[0] - p0[0], p1[1] - p0[1])
    L = math.hypot(*d)
    d = (d[0] / L, d[1] / L)
    n = (d[1], -d[0])
    hw = 6.6
    ridge, eave = 12.9, 6.6
    q = lambda s, t, h: (p0[0] + d[0] * s + n[0] * t, p0[1] + d[1] * s + n[1] * t, h)
    for s in (-1, 1):
        k = (ridge - eave) / hw
        t = s * (hw + 0.6)
        a, b, c0, e0 = q(-3, t, eave - 0.6 * k), q(L + 1, t, eave - 0.6 * k), q(L + 1, 0, ridge), q(-1, 0, ridge)
        S["shingle"].face([a, b, c0, e0], [(-3 / 2.24, 4.3), ((L + 1) / 2.24, 4.3), ((L + 1) / 2.24, 0), (-1 / 2.24, 0)], (n[0] * s, n[1] * s, 1), ROOF, (0.92, 0.92, 1.05, 1.05))
        beam(add(a, (0, 0, 0.1)), add(b, (0, 0, 0.1)), 0.16, 0.26)
        a, b = q(-2, s * hw, 0)[:2], q(L + 1, s * hw, 0)[:2]
        wall(a, b, -0.9, eave, (n[0] * s, n[1] * s), rows)
        for y in (1.4, 4.2):
            row(a, b, y, (n[0] * s, n[1] * s), 2.6, 1.1, 1.35, "diamond", margin=2.0)
    a, b, c0 = q(L + 0.6, -hw, eave), q(L + 0.6, hw, eave), q(L + 0.6, 0, ridge)
    S["shingle"].face([a, b, c0], [(0, 0), (5.9, 0), (2.9, -2.8)], (*d, 0), WALL, 0.9)


def flat_wings():
    # West wing of 1927: a long arm and a Y at the end.
    flat([(-50.8, -18.0), (-58.5, -17.0), (-93.1, -28.6), (-94.6, -30.2), (-100.8, -64.4), (-116.6, -61.3), (-110.7, -28.5), (-124.6, -13.0), (-113.2, -3.8), (-101.5, -15.0), (-98.5, -15.8), (-63.4, -4.1), (-54.5, -4.6)], -4.6, 10.0, storeys=(-1.6, 1.4, 4.4, 6.9), skirt=1.3, gap=2.55)
    # East wing of 1913: four storeys, and the low passage to it.
    flat([(39.2, 21.7), (57.2, 61.4), (74.9, 100.4), (92.2, 92.6), (56.4, 14.0)], 0.7, 12.4, storeys=(1.9, 4.6, 7.3), skirt=2.4, gap=2.55)
    y = 10.35
    for a, b, o in (((39.2, 21.7), (74.9, 100.4), (-0.91, 0.413)), ((92.2, 92.6), (56.4, 14.0), (0.91, -0.413))):
        # Windows of the top storey stand in the skirt.
        row(add((*a, 0), (*o, 0), 0.28)[:2], add((*b, 0), (*o, 0), 0.28)[:2], y, o, 2.55, 1.0, 1.25, "sash")
    flat([(43.0, 7.6), (43.0, 20.6), (52.0, 16.6), (52.0, 7.6)], 0.7, 7.3, storeys=(1.9, 4.6), skirt=0.6, skip=(1, 3))


def rear():
    grey = (0.46, 0.47, 0.49)
    stone = [("stone", 0.6), ("logs", 3.4), ("shingle", 99)]
    # Dining room and its bow, the service roofs, the kitchens.
    flat([(-40.0, 8.0), (-40.0, 21.2), (-28.4, 21.2), (-28.4, 17.0), (-14.0, 17.0), (-8.0, 17.0), (-8.0, 8.0)], -1.4, 4.7, grey, storeys=(0.6,), skirt=0, gap=3.0, skip=(3, 4, 5, 6))
    flat([(-47.9, 21.2), (-47.9, 32.0), (-28.0, 32.0), (-28.0, 21.2)], -1.4, 5.8, grey, storeys=(0.6, 3.4), skirt=0, gap=3.0, skip=(1, 2))
    flat([(-14.2, 17.0), (-14.2, 46.0), (-10.0, 46.0), (-10.0, 52.0), (9.4, 52.2), (9.6, 36.6), (7.4, 36.6), (7.4, 17.0)], -0.6, 5.0, grey, storeys=(1.2,), skirt=0, gap=2.9, skip=(0, 6, 7))
    d = Roof(False, 15.0, 37.2, 0.0, 7.7, 7.6, 12.7)
    d.slope(-1, ends=(0, 0.8), over=0.8)
    d.slope(1, ends=(0, 0.8), over=0.8)
    d.gable(37.2, 1, y0=5.0, rows=[(t, 7.7, 1.15, 1.5, "diamond") for t in (-3.4, 0.0, 3.4)] + [(0.0, 10.2, 0.9, 1.1, "vent")])
    wall((-7.7, 17.0), (-7.7, 37.2), -0.6, 7.6, (-1, 0), stone)
    wall((7.7, 17.0), (7.7, 37.2), -0.6, 7.6, (1, 0), stone)
    row((7.7, 17.0), (7.7, 37.2), 5.6, (1, 0), 2.6, 1.3, 1.5, "diamond")
    row((-7.7, 17.0), (-7.7, 37.2), 5.6, (-1, 0), 2.6, 1.3, 1.5, "diamond")
    # The bow of 1927: big panes on a stone sill.
    bow = [(12.0, 16.2)] + [(12.4 + 10.0 * math.cos(w), 26.6 + 10.0 * math.sin(w)) for w in (math.radians(a) for a in range(-66, 91, 13))] + [(7.4, 36.6), (7.4, 16.2)]
    flat(bow, -0.6, 5.2, grey, storeys=(1.3,), skirt=0, gap=1.7, skip=(len(bow) - 2, len(bow) - 3), kind="sash")
    k = Roof(False, 16.8, 46.6, -21.3, 7.2, 6.6, 13.5)
    k.slope(-1, ends=(0.8, 0.8), over=0.7)
    k.slope(1, ends=(0.8, 0.8), over=0.7)
    k.gable(16.8, -1, y0=4.7, rows=[(t, 7.0, 1.0, 1.4, "sash") for t in (-24.6, -21.3, -18.0)])
    k.gable(46.6, 1, rows=[(t, h, 1.0, 1.4, "sash") for h, ts in ((7.0, (-24.6, -21.3, -18.0)), (9.8, (-21.3,))) for t in ts])
    wall((-28.5, 16.8), (-28.5, 46.6), -1.4, 6.6, (-1, 0), stone)
    wall((-14.1, 16.8), (-14.1, 46.6), -1.4, 6.6, (1, 0), stone)
    wall((-28.5, 46.6), (-14.1, 46.6), -1.4, 6.6, (0, 1), stone, eave=0.1)
    row((-28.5, 46.6), (-14.1, 46.6), 0.6, (0, 1), 2.9, 1.1, 1.4, "sash")
    row((-28.5, 46.6), (-14.1, 46.6), 3.7, (0, 1), 2.9, 1.1, 1.4, "sash")
    x = Roof(True, -48.0, -21.3, 39.4, 7.4, 6.8, 13.9)
    x.slope(-1, ends=(0.8, 0), over=0.7)
    x.slope(1, ends=(0.8, 0), over=0.7)
    x.gable(-48.0, -1, rows=[(t, h, 1.0, 1.4, "sash") for h, ts in ((7.2, (36.0, 39.4, 42.8)), (10.0, (39.4,))) for t in ts])
    wall((-48.0, 32.0), (-48.0, 46.8), -1.4, 6.8, (-1, 0), stone, eave=0.1)
    wall((-48.0, 46.8), (-28.5, 46.8), -1.4, 6.8, (0, 1), stone)
    wall((-48.0, 32.0), (-28.5, 32.0), 4.0, 6.8, (0, -1), [("shingle", 99)])
    for y in (0.6, 3.7):
        row((-48.0, 32.0), (-48.0, 46.8), y, (-1, 0), 2.9, 1.1, 1.4, "sash")
        row((-48.0, 46.8), (-28.5, 46.8), y, (0, 1), 2.9, 1.1, 1.4, "sash")
    chimney(-0.5, 35.4, 1.5, 1.1, 10.0, 14.3)


bpy.ops.wm.read_factory_settings(use_empty=True)
for n in ("logs", "shingle", "stone", "window", "wood"):
    S[n] = Sheet(n)
old_house()
porch()
low_wings()
flat_wings()
rear()
for s in S.values():
    o = s.object()
    print(s.name, len(o.data.polygons), "faces")
bpy.ops.export_scene.gltf(filepath=str(WORK / "course-inn.glb"), export_format="GLB", export_yup=True, export_normals=True, export_materials="EXPORT", export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_animations=False)
for f in FLAGS:
    p = world(f)
    print("flag", [round(p.x, 2), round(p.z, 2), round(-p.y, 2)])
