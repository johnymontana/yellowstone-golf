"""Stone towers: python stone.py <work-dir>, then
node tools/models/pack.mjs <work-dir>/stone.glb public/models/stone.glb --keep-names

spire_a, spire_b and spire_c are pinnacles of volcanic breccia as they stand round Tower Fall: old rock of boulders and
ash that rain and frost take away grain by grain, so that harder ribs are left as fins and needles. pillar is the rock
at the lower end of the Golden Gate viaduct, which the road builders of 1900 moved aside and set on a foot of concrete.

Each is a sum of leaning columns with a rough skin, cut out of a field of distances. There are no pictures: the game
draws them with the rock of its cliffs (src/render/course-stone.ts), the colour of a vertex holds tone and hollows.
Spires are modelled 14 m high and 4 m in radius on z = 0, with a root as deep again below, for walls that fall away under them.
"""
from __future__ import annotations

import sys
from pathlib import Path

import bpy
import numpy as np
from skimage.measure import marching_cubes

sys.path.insert(0, str(Path(__file__).parent))
from noise import fbm  # noqa: E402

WORK = Path(sys.argv[-1])
ROOT = 20.0


def column(p, at, top, r, flat=1.0, turn=0.0, lean=(0, 0), blunt=0.55, neck=0.0):
    """Distance to a tapering column: `r` wide at the foot, `flat` times thinner across, its top at (at + lean, top)."""
    t = np.clip(p[..., 2] / top, -1, 1)
    x = p[..., 0] - at[0] - lean[0] * np.clip(t, 0, 1) ** 1.3
    y = p[..., 1] - at[1] - lean[1] * np.clip(t, 0, 1) ** 1.3
    c, s = np.cos(turn), np.sin(turn)
    u, v = x * c + y * s, (y * c - x * s) * flat
    # Joints cut the rock into slabs: six faces, none like the next.
    rng = np.random.default_rng(int(abs(at[0] * 37 + at[1] * 91 + top * 13)))
    sides = np.arange(6) * np.pi / 3 + rng.uniform(-0.35, 0.35, 6)
    d = np.maximum.reduce([(u * np.cos(a) + v * np.sin(a)) / k for a, k in zip(sides, rng.uniform(0.8, 1.08, 6))])
    d = 0.72 * d + 0.28 * np.hypot(u, v)
    up = np.clip(t, 0, 1)
    size = r * np.maximum(1 - up**1.7, 0) ** blunt * (1 - neck * np.exp(-(((up - 0.72) / 0.09) ** 2)))
    return np.maximum((d - size) * 0.8 / max(flat**0.5, 1), p[..., 2] - top)


def blend(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b * (1 - h) + a * h - k * h * (1 - h)


def rough(p, seed, deep=1.0):
    """Runnels down the rock, ledges across it, and the boulders in its paste."""
    warp = fbm(p * 0.25, seed + 9, 2)[..., None] * 0.8
    q = p + warp
    run = np.abs(fbm(q * [0.75, 0.75, 0.10], seed, 3))
    ledge = fbm(q * [0.22, 0.22, 0.75], seed + 1, 3)
    clast = np.abs(fbm(q * 1.15, seed + 2, 3))
    return deep * (0.85 * run + 0.34 * ledge - 0.18 * clast)


SPIRES = {
    # A blade with a lower one on each side, the outer one leaning.
    "spire_a": (5, 0.22, [((-0.5, 0.1), 14.0, 2.7, 1.9, 0.35, (0.5, 0.2), 0.7, 0.0), ((1.9, 0.6), 10.4, 1.9, 1.7, 0.5, (0.5, 0.3), 0.7, 0.0),
                          ((-2.5, -0.6), 8.2, 1.7, 1.6, 0.1, (-0.6, -0.1), 0.65, 0.0), ((0.4, -1.5), 5.0, 2.2, 1.3, 0.9, (0.2, -0.4), 0.6, 0.0), ((0, 0), 2.6, 3.9, 1.2, 0.4, (0, 0), 0.4, 0.0)]),
    # A finger that stands on a block, thick to the top.
    "spire_b": (23, 0.2, [((0.2, 0.0), 14.0, 1.65, 1.3, 1.1, (0.35, -0.35), 0.5, 0.16), ((-0.5, 0.3), 8.6, 2.6, 1.4, 0.3, (0.2, 0.1), 0.5, 0.0), ((-1.7, 1.1), 6.8, 1.7, 1.4, 0.2, (-0.35, 0.35), 0.6, 0.0),
                           ((1.5, -1.5), 5.2, 1.8, 1.4, 1.9, (0.5, -0.4), 0.55, 0.0), ((0, 0), 3.0, 3.9, 1.05, 0.0, (0, 0), 0.4, 0.0)]),
    # A broken wall of five.
    "spire_c": (41, 0.22, [((-0.3, -0.3), 14.0, 2.7, 1.4, 1.45, (-0.3, 0.5), 0.52, 0.0), ((-2.4, 0.5), 11.0, 2.1, 1.4, 1.2, (-0.3, 0.2), 0.5, 0.0), ((1.7, 0.3), 12.2, 2.3, 1.5, 1.3, (0.3, 0.0), 0.52, 0.0),
                           ((3.1, -0.6), 7.6, 1.8, 1.4, 1.0, (0.4, -0.2), 0.5, 0.0), ((-0.9, 2.2), 6.0, 1.9, 1.3, 2.2, (-0.2, 0.6), 0.5, 0.0), ((0, 0), 3.0, 4.0, 1.15, 0.3, (0, 0), 0.4, 0.0)]),
}


def spire(p, seed, k, columns):
    d = None
    for at, top, r, flat, turn, lean, blunt, neck in columns:
        c = column(p, at, top, r, flat, turn, lean, blunt, neck)
        d = c if d is None else blend(c, d, k)
    # The tips are thin: there the skin has to be finer.
    return d + rough(p, seed) * np.interp(p[..., 2], [-ROOT, 0, 9, 14], [1.1, 1.0, 0.75, 0.45])


def pillar(p):
    """3.9 m of rock on a square foot of concrete that goes down the slope."""
    x, y, z = p[..., 0], p[..., 1], p[..., 2]
    lean = 0.12 * z
    q = np.maximum.reduce([np.abs((x - lean) * 0.88 + y * 0.47) - np.interp(z, [0, 1.2, 3.0, 3.9], [0.95, 1.18, 0.95, 0.45]),
                           np.abs(y * 0.88 - (x - lean) * 0.47) - np.interp(z, [0, 1.5, 3.2, 3.9], [0.78, 0.98, 0.7, 0.35]), z - 3.9 + 0.3 * np.abs(x), 0.35 - z])
    rock = q + 0.22 * fbm(p * 1.1, 71, 3) + 0.16 * np.abs(fbm(p * [1.6, 1.6, 0.5], 73, 3))
    foot = np.maximum.reduce([np.abs(x) - 0.72 - 0.03 * np.clip(-z, 0, 9), np.abs(y) - 0.72 - 0.03 * np.clip(-z, 0, 9), z - 0.55])
    return np.minimum(rock, foot)


def mesh(name, f, box, cell, faces, tone):
    """The skin of the field f inside a box, thinned out, with the normals and the hollows of the field itself."""
    lo, hi = np.array(box, float)
    n = np.ceil((hi - lo) / cell).astype(int) + 1
    g = lo + np.stack(np.meshgrid(*[np.arange(k) for k in n], indexing="ij"), -1) * cell
    v, t, _, _ = marching_cubes(f(g).astype("f4"), 0.0)
    m = bpy.data.meshes.new(name)
    m.from_pydata((lo + v * cell).tolist(), [], t[:, ::-1].tolist())
    o = bpy.data.objects.new(name, m)
    bpy.context.scene.collection.objects.link(o)
    d = o.modifiers.new("thin", "DECIMATE")
    d.ratio = min(1, faces / len(t))
    o.data = m = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    o.modifiers.clear()
    m.name = name
    m.validate()
    q = np.array([k.co for k in m.vertices])
    e = 0.12
    nn = np.stack([f(q + e * a) - f(q - e * a) for a in np.eye(3)], -1)
    nn /= np.maximum(np.linalg.norm(nn, axis=-1), 1e-6)[:, None]
    # marching_cubes and the field must agree which side is out.
    m.update()
    if np.mean([np.dot(k.vector, nn[i]) for i, k in enumerate(m.vertex_normals)]) < 0:
        m.flip_normals()
    m.polygons.foreach_set("use_smooth", [True] * len(m.polygons))
    m.update()
    geo = np.array([k.vector for k in m.vertex_normals])
    mix = nn * 0.6 + geo * 0.4
    m.normals_split_custom_set_from_vertices((mix / np.linalg.norm(mix, axis=1)[:, None]).tolist())
    sky = np.mean([np.clip(f(q + nn * s + [0, 0, 0.35 * s]) / s, 0, 1) for s in (0.35, 0.8, 1.7, 3.2)], 0)
    c = tone(q, nn) * (0.42 + 0.58 * np.clip(sky * 1.5, 0, 1))[:, None]
    a = m.color_attributes.new("Color", "FLOAT_COLOR", "POINT")
    a.data.foreach_set("color", np.c_[np.clip(c, 0, 1), np.ones(len(c))].ravel())
    m.materials.append(bpy.data.materials.new("stone"))
    print(name, len(m.polygons), "faces", q.min(0).round(1), q.max(0).round(1))


def breccia(seed):
    def tone(q, n):
        """Buff ash with grey and rusty bands; the sun has bleached the tops, runnels are stained."""
        band = fbm(q * [0.12, 0.12, 0.45], seed + 5, 3)[:, None]
        rust = np.clip(fbm(q * [0.35, 0.35, 0.12], seed + 6, 3) * 1.5, 0, 1)[:, None]
        c = np.array([0.72, 0.66, 0.54]) * (1 + 0.28 * band)
        c = c * (1 - 0.35 * rust) + np.array([0.62, 0.47, 0.30]) * 0.35 * rust
        return c * np.interp(q[:, 2], [-ROOT, 0, 14], [0.8, 0.9, 1.06])[:, None]

    return tone


def tuff(q, n):
    stone = np.array([0.78, 0.66, 0.50]) * (1 + 0.25 * fbm(q * 0.9, 81, 3)[:, None])
    return np.where((q[:, 2] < 0.45)[:, None], np.array([0.56, 0.54, 0.50]), stone)


bpy.ops.wm.read_factory_settings(use_empty=True)
WORK.mkdir(parents=True, exist_ok=True)
for name, (seed, k, columns) in SPIRES.items():
    mesh(name, lambda p, s=seed, k=k, c=columns: spire(p, s, k, c), ((-8, -8, -ROOT), (8, 8, 15)), 0.22, 7600, breccia(seed))
mesh("pillar", pillar, ((-2.6, -2.6, -4.5), (2.6, 2.6, 4.6)), 0.09, 1600, tuff)
bpy.ops.export_scene.gltf(filepath=str(WORK / "stone.glb"), export_format="GLB", export_apply=True, export_animations=False, export_vertex_color="ACTIVE", export_all_vertex_colors=True)
