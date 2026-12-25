"""
Builds the animals and birds: python tools/blender/wildlife.py <raw dir> [species ...]
Writes <raw dir>/animal-<species>.glb, then packs it to public/models with tools/models/pack.mjs.
Shapes are in wildlife_species.py and wildlife_birds.py; nothing here comes from other people's models.
"""
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy  # noqa: E402
from wildlife_build import build, glb  # noqa: E402
from wildlife_birds import BIRDS  # noqa: E402
from wildlife_species import SPECIES  # noqa: E402

ALL = {**SPECIES, **BIRDS}

ROOT = os.path.join(HERE, '..', '..')


def make(name, raw):
    meshes, extras = {}, {}
    for k, (kind, f) in enumerate(ALL[name].items()):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        a = f()
        levels, hair = build(a, seed=5 + k)
        for i, m in enumerate(levels):
            meshes[f'{kind}_{i}'] = m
            print(f'{name} {kind} {i}: {len(m["p"])} vertices, {len(m["f"])} triangles')
        if hair:
            meshes[f'{kind}_hair'] = hair
        extras[f'{kind}_0'] = {'rig': {**a.rig, 'height': round(a.height, 3)}}
    src = os.path.join(raw, f'animal-{name}.glb')
    glb(src, meshes, extras)
    subprocess.run(['node', os.path.join(ROOT, 'tools/models/pack.mjs'), src, os.path.join(ROOT, f'public/models/animal-{name}.glb')], check=True, cwd=ROOT)


if __name__ == '__main__':
    raw, *names = sys.argv[1:]
    os.makedirs(raw, exist_ok=True)
    for n in names or ALL:
        t = time.time()
        make(n, raw)
        print(n, f'{time.time() - t:.0f} s')
