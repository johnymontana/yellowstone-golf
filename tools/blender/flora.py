"""
Trees and ground plants, rebuilt from CC0 sources (src/content/credits/flora.json).

  python flora.py trees  <src-dir> <out-dir>     branch atlas (PNG), its web textures, and flora-trees.glb
  python flora.py ground <src-dir> <out-dir>     plant atlas, rock scans, their web textures, and flora-ground.glb
  python flora.py groves <src-dir> <out-dir>     aspens, willows and burnt trees: atlas, web textures, flora-groves.glb
  python flora.py herbs  <src-dir> <out-dir>     web textures of the plants of wet meadows, spring rims and beaches
  (atlas, meshes, textures, gmeshes and vmeshes run single steps)

<src-dir> holds the Poly Haven downloads, one folder per id: pine_sapling_medium, fir_sapling_medium,
bark_platanus, bark_brown_01, shrub_04, namaqualand_boulder_03, namaqualand_boulder_05. Afterwards:
  node tools/models/pack.mjs <out>/flora-trees.glb public/models/flora-trees.glb
  node tools/models/pack.mjs <out>/flora-ground.glb public/models/flora-ground.glb
  node tools/models/pack.mjs <out>/flora-groves.glb public/models/flora-groves.glb
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import numpy as np


def to_object(name, arrays, extras):
    p, n, uv, f, tri = arrays
    me = bpy.data.meshes.new(name)
    me.from_pydata(p.tolist(), [], tri.tolist())
    me.uv_layers.new(name="UVMap").data.foreach_set("uv", uv[tri.ravel()].astype("f4").ravel())
    a = me.attributes.new("_flora", "FLOAT_COLOR", "POINT")
    a.data.foreach_set("color", f.astype("f4").ravel())
    me.polygons.foreach_set("use_smooth", np.ones(len(tri), bool))
    me.normals_split_custom_set_from_vertices(n.tolist())
    me.update()
    o = bpy.data.objects.new(name, me)
    for k, v in extras.items():
        o[k] = v
    bpy.context.scene.collection.objects.link(o)
    return o


def export(path):
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", export_yup=True, export_attributes=True, export_vertex_color="NONE", export_extras=True, export_materials="NONE", export_animations=False)


def web(png, out, name, size, quality, mode="RGB"):
    from PIL import Image

    im = Image.open(png).convert(mode)
    if im.width != size:
        im = im.resize((size, im.height * size // im.width), Image.LANCZOS)
    im.save(f"{out}/{name}.webp", quality=quality, method=6)
    print(name, os.path.getsize(f"{out}/{name}.webp") // 1024, "KB")


def branch_textures(build, out):
    """Colour, alpha and normals as three opaque files: a browser may throw away colour under transparent pixels."""
    from PIL import Image

    rgba = Image.open(f"{build}/branches_color.png")
    rgba.getchannel("A").save(f"{build}/branches_alpha.png")
    rgba.convert("RGB").save(f"{build}/branches_rgb.png")
    web(f"{build}/branches_rgb.png", out, "flora-branches-color", 2048, 80)
    web(f"{build}/branches_alpha.png", out, "flora-branches-alpha", 2048, 70, "L")
    web(f"{build}/branches_surface.png", out, "flora-branches-normal", 1024, 82)


def trees(out):
    from flora_trees import all_trees

    bpy.ops.wm.read_factory_settings(use_empty=True)
    for name, t in all_trees().items():
        for lod, m in enumerate(t.lods):
            a = m.arrays()
            to_object(f"{name}_lod{lod}", a, {"height": float(t.H), "radius": float(t.R)})
            print(f"{name}_lod{lod}: {len(a[4])} triangles, {len(a[0])} vertices")
    export(f"{out}/flora-trees.glb")


def groves(src, out, web_out, paint):
    import flora_groves
    from PIL import Image

    if paint:
        flora_groves.atlas(f"{src}/bark_brown_01", out)
        rgba = Image.open(f"{out}/groves_color.png")
        rgba.getchannel("A").save(f"{out}/groves_alpha.png")
        rgba.convert("RGB").save(f"{out}/groves_rgb.png")
        web(f"{out}/groves_rgb.png", web_out, "flora-groves-color", 2048, 80)
        web(f"{out}/groves_alpha.png", web_out, "flora-groves-alpha", 2048, 66, "L")
        web(f"{out}/groves_surface.png", web_out, "flora-groves-normal", 1024, 84)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for name, t in flora_groves.all_groves().items():
        for lod, m in enumerate(t.lods):
            a = m.arrays()
            to_object(f"{name}_lod{lod}", a, {"height": float(t.H), "radius": float(t.R)})
            print(f"{name}_lod{lod}: {len(a[4])} triangles, {len(a[0])} vertices")
    export(f"{out}/flora-groves.glb")


def herbs(out, web_out):
    import flora_herbs

    flora_herbs.atlas(out)
    web(f"{out}/herbs_rgb.png", web_out, "flora-herbs-color", 1024, 82)
    web(f"{out}/herbs_alpha.png", web_out, "flora-herbs-alpha", 1024, 76, "L")


def ground(src, out, web_out, paint):
    import flora_ground
    from PIL import Image

    if paint:
        flora_ground.atlas(f"{src}/pine_sapling_medium", f"{src}/fir_sapling_medium/textures", f"{src}/shrub_04/textures", f"{src}/bark_brown_01", out)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    link = bpy.context.scene.collection.objects.link
    for name, (lods, height, radius) in flora_ground.meshes().items():
        for lod, m in enumerate(lods):
            a = m.arrays()
            to_object(f"{name}_lod{lod}", a, {"height": height, "radius": radius})
            print(f"{name}_lod{lod}: {len(a[4])} triangles")
    for name, a, extras in flora_ground.rocks(src, out, link):
        to_object(name, a, extras)
        print(f"{name}: {len(a[4])} triangles, {len(a[0])} vertices")
    export(f"{out}/flora-ground.glb")
    rgba = Image.open(f"{out}/ground_color.png")
    rgba.getchannel("A").save(f"{out}/ground_alpha.png")
    rgba.convert("RGB").save(f"{out}/ground_rgb.png")
    web(f"{out}/ground_rgb.png", web_out, "flora-ground-color", 1024, 82)
    web(f"{out}/ground_alpha.png", web_out, "flora-ground-alpha", 1024, 76, "L")
    web(f"{out}/rock_color.png", web_out, "flora-rock-color", 1024, 82)
    web(f"{out}/rock_normal.png", web_out, "flora-rock-normal", 1024, 82)


if __name__ == "__main__":
    what, src, out = sys.argv[-3:]
    os.makedirs(out, exist_ok=True)
    if what in ("atlas", "trees"):
        if what == "trees" or not os.path.exists(f"{out}/branches_color.png"):
            import flora_atlas

            flora_atlas.build(f"{src}/pine_sapling_medium", f"{src}/fir_sapling_medium/textures", f"{src}/bark_platanus", f"{src}/bark_brown_01", out)
    if what in ("trees", "meshes"):
        trees(out)
    if what in ("trees", "textures"):
        branch_textures(out, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../public/textures"))
    if what in ("ground", "gmeshes"):
        ground(src, out, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../public/textures"), what == "ground")
    if what in ("groves", "vmeshes"):
        groves(src, out, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../public/textures"), what == "groves")
    if what == "herbs":
        herbs(out, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../public/textures"))
