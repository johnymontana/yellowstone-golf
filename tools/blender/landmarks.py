"""Cones that hot springs built: python landmarks.py <work-dir>, then
node tools/models/pack.mjs <work-dir>/landmarks.glb public/models/landmarks.glb --tex=1024 --keep-names

Liberty Cap at Mammoth (37 feet of travertine, named in 1871 for the caps of the French Revolution), Fishing Cone at
West Thumb and the cone of Beehive Geyser. Each is one skin turned around an axis: a height field over (angle, way up
the profile) gives the shape, the normal map, the cavities and the colours, so nothing has to be baked.
Units are metres; every cone stands on z = 0.
"""
from __future__ import annotations

import sys
from pathlib import Path

import bpy
import numpy as np
from PIL import Image
from scipy import ndimage as nd

WORK = Path(sys.argv[-1])


def noise3(p, seed):
    """Gradient noise in [-1, 1], vectorised."""
    rng = np.random.default_rng(seed)
    perm = np.concatenate([rng.permutation(256)] * 3)
    g = rng.normal(size=(256, 3))
    g /= np.linalg.norm(g, axis=1)[:, None]
    i = np.floor(p).astype(int)
    f = p - i
    i &= 255
    s = f * f * f * (f * (f * 6 - 15) + 10)
    out = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                h = perm[perm[perm[i[..., 0] + dx] + i[..., 1] + dy] + i[..., 2] + dz]
                w = np.where(dx, s[..., 0], 1 - s[..., 0]) * np.where(dy, s[..., 1], 1 - s[..., 1]) * np.where(dz, s[..., 2], 1 - s[..., 2])
                out = out + w * (g[h] * (f - np.array([dx, dy, dz]))).sum(-1)
    return out * 1.6


def fbm(p, seed, octaves=4):
    return sum(noise3(p * 2**k, seed + k) / 2**k for k in range(octaves)) / 1.8


def srgb(c):
    c = np.clip(c, 0, 1)
    return (np.where(c < 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055) * 255).astype("u1")


class Skin:
    """The profile [(radius, height), ...] turned around z, sampled on an image of w x h pixels, top row last on the profile."""

    def __init__(self, profile, w, h, lean=(0, 0)):
        q = np.array(profile, float)
        way = np.r_[0, np.cumsum(np.hypot(*np.diff(q, axis=0).T))]
        self.long, self.w, self.h = way[-1], w, h
        t = (np.arange(h) + 0.5) / h * way[-1]
        smooth = lambda k: nd.gaussian_filter1d(np.interp(t, way, q[:, k]), h * 0.018, mode="nearest")
        self.r, self.z = smooth(0)[:, None], smooth(1)[:, None]
        self.a = (np.arange(w) + 0.5)[None] / w * 2 * np.pi
        self.top = q[:, 1].max()
        self.lean = np.array(lean) * (np.clip(self.z / self.top, 0, 1) ** 2)[..., None]
        self.p = np.stack([self.r * np.cos(self.a), self.r * np.sin(self.a), np.broadcast_to(self.z, (h, w))], -1)
        dr, dz = np.gradient(self.r[:, 0]), np.gradient(self.z[:, 0])
        k = np.hypot(dr, dz)
        self.n = np.stack([np.broadcast_to((dz / k)[:, None], (h, w)) * np.cos(self.a), np.broadcast_to((dz / k)[:, None], (h, w)) * np.sin(self.a),
                           np.broadcast_to((-dr / k)[:, None], (h, w))], -1)

    def wrap(self, f, *a, **k):
        """Filter with the seam closed."""
        m = self.w // 4
        return f(np.concatenate([a[0][:, -m:], a[0], a[0][:, :m]], 1), *a[1:], **k, mode="nearest")[:, m:-m]


def liberty_cap():
    s = Skin([(4.6, -1.2), (4.3, 0), (3.6, 0.9), (3.05, 2.4), (2.8, 4), (2.62, 5.6), (2.3, 7.2), (1.86, 8.6), (1.36, 9.8), (0.82, 10.7), (0.4, 11.2), (0.0, 11.35)], 1024, 1024, (0.75, -0.35))
    p = s.p
    warp = fbm(p * [0.5, 0.5, 0.35], 1)
    shells = (p[..., 2] * 0.72 + warp * 1.1 + 0.35 * np.sin(s.a + 0.8)) % 1.0  # one coat of stone over the next, each with a lower lip
    lip = np.where(shells < 0.12, shells / 0.12, 1 - (shells - 0.12) / 0.88)
    thin = (p[..., 2] * 5.5 + warp * 4 + fbm(p * 1.4, 9) * 1.2) % 1.0
    flute = np.abs(fbm(p * [1.5, 1.5, 0.22], 3))
    lumps = fbm(p * 0.42, 5, 3)
    d = 0.36 * lumps + 0.24 * lip - 0.42 * flute + 0.035 * thin + 0.06 * fbm(p * 3.2, 7) + 0.02 * fbm(p * 11, 8)
    pits = np.clip(fbm(p * [6, 6, 9], 11) - 0.35, 0, 1)
    d = (d - 0.09 * pits) * np.clip(s.r / 1.1, 0.25, 1)
    tone = fbm(p * [0.8, 0.8, 0.25], 13)
    rust = np.clip(fbm(p * [1.3, 1.3, 0.16], 15) * 1.6 - 0.15, 0, 1)
    lichen = np.clip(fbm(p * 2.3, 17) * 1.4 + 0.25 * np.sin(s.a - 1.6) - 0.1, 0, 1)
    c = np.array([0.50, 0.45, 0.375]) * (1 + 0.24 * tone[..., None])
    c = c * (1 - 0.55 * rust[..., None]) + np.array([0.43, 0.29, 0.16]) * 0.55 * rust[..., None]
    c = c * (1 - 0.5 * lichen[..., None]) + np.array([0.20, 0.195, 0.175]) * 0.5 * lichen[..., None]
    return s, d, c, (80, 64), 0.5


def geyserite(seed, profile, size, knob, warm):
    s = Skin(profile, size, size)
    p = s.p
    beads = np.abs(fbm(p * knob, seed, 3))
    d = 0.10 * fbm(p * 1.1, seed + 3, 3) - 0.10 * beads + 0.012 * fbm(p * 14, seed + 5)
    d *= np.clip(s.r / 0.6, 0.3, 1)
    stain = np.clip(fbm(p * [2, 2, 0.7], seed + 7) * 1.5, 0, 1)[..., None]
    c = np.array([0.60, 0.565, 0.50]) * (1 + 0.2 * fbm(p * 1.7, seed + 9)[..., None])
    c = c * (1 - 0.6 * stain * warm) + np.array([0.46, 0.27, 0.11]) * 0.6 * stain * warm
    inner = np.clip((np.arange(size)[:, None] / size - 0.8) / 0.12, 0, 1)[..., None]  # down the vent
    return s, d, c * (1 - 0.86 * inner), (40, 32), 0.35


def build(name, s, d, c, grid, cavity):
    base = s.wrap(nd.gaussian_filter, d, (s.h * 0.012, s.w * 0.012))
    fine = d - base
    du = 2 * np.pi * np.maximum(s.r, 0.25) / s.w
    gx = (np.roll(fine, -1, 1) - np.roll(fine, 1, 1)) / (2 * du)
    gy = np.gradient(fine, s.long / s.h, axis=0)
    n = np.stack([-gx, -gy, np.ones_like(gx)], -1)
    n /= np.linalg.norm(n, axis=-1)[..., None]
    hollow = np.clip((s.wrap(nd.gaussian_filter, d, s.h * 0.02) - d) / 0.12, 0, 1)
    c = c * (1 - cavity * hollow[..., None])
    out = WORK / f"{name}-color.png", WORK / f"{name}-normal.png"
    Image.fromarray(srgb(c)[::-1]).save(out[0])
    Image.fromarray(((n * 0.5 + 0.5) * 255).round().astype("u1")[::-1]).save(out[1])

    nu, nv = grid
    iv = np.linspace(0, s.h - 1, nv + 1).round().astype(int)
    iu = (np.arange(nu + 1) * s.w / nu).astype(int) % s.w
    q = (s.p + s.n * base[..., None])[iv][:, iu]
    q[..., :2] += s.lean[iv]
    if s.r[-1] < 0.12:
        q[-1] = q[-1].mean(0)
    v = q.reshape(-1, 3)
    f = [(j * (nu + 1) + i, j * (nu + 1) + i + 1, (j + 1) * (nu + 1) + i + 1, (j + 1) * (nu + 1) + i) for j in range(nv) for i in range(nu)]
    m = bpy.data.meshes.new(name)
    m.from_pydata(v.tolist(), [], f)
    uv = m.uv_layers.new(name="UVMap")
    for k, loop in enumerate(m.loops):
        j, i = divmod(loop.vertex_index, nu + 1)
        uv.data[k].uv = (i / nu, (iv[j] + 0.5) / s.h)
    m.polygons.foreach_set("use_smooth", [True] * len(m.polygons))
    # Smooth across the seam: both columns take the mean of their normals.
    m.update()
    nn = np.array([k.vector for k in m.vertex_normals]).reshape(nv + 1, nu + 1, 3)
    seam = nn[:, 0] + nn[:, -1]
    nn[:, 0] = nn[:, -1] = seam / np.linalg.norm(seam, axis=1)[:, None]
    m.normals_split_custom_set_from_vertices(nn.reshape(-1, 3).tolist())

    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    t = mat.node_tree
    b = next(k for k in t.nodes if k.type == "BSDF_PRINCIPLED")
    b.inputs["Roughness"].default_value = 0.92
    b.inputs["Metallic"].default_value = 0
    tc, tn, nm = t.nodes.new("ShaderNodeTexImage"), t.nodes.new("ShaderNodeTexImage"), t.nodes.new("ShaderNodeNormalMap")
    tc.image, tn.image = bpy.data.images.load(str(out[0])), bpy.data.images.load(str(out[1]))
    tn.image.colorspace_settings.name = "Non-Color"
    t.links.new(tc.outputs["Color"], b.inputs["Base Color"])
    t.links.new(tn.outputs["Color"], nm.inputs["Color"])
    t.links.new(nm.outputs["Normal"], b.inputs["Normal"])
    m.materials.append(mat)
    bpy.context.scene.collection.objects.link(bpy.data.objects.new(name, m))


bpy.ops.wm.read_factory_settings(use_empty=True)
WORK.mkdir(parents=True, exist_ok=True)
build("liberty-cap", *liberty_cap())
build("fishing-cone", *geyserite(31, [(3.4, -1.4), (3.0, -0.4), (2.55, 0.1), (2.0, 0.5), (1.5, 0.85), (1.15, 1.05), (0.95, 1.1), (0.75, 1.0), (0.55, 0.6), (0.5, 0.2)], 512, 1.9, 0.9))
build("beehive", *geyserite(51, [(2.0, -0.6), (1.5, 0), (1.15, 0.35), (0.98, 0.75), (0.8, 1.05), (0.6, 1.22), (0.42, 1.22), (0.3, 1.05), (0.26, 0.6), (0.25, 0.3)], 512, 3.2, 0.5))
bpy.ops.export_scene.gltf(filepath=str(WORK / "landmarks.glb"), export_format="GLB", export_apply=True, export_animations=False)
