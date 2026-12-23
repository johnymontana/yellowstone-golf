#!/usr/bin/env python3
"""Pack CC0 ground scans into the detail strips the terrain shader reads → public/textures/ground-*.webp.

Two sizes, 1024 and 512 px a tile (phones load the small one). One tile per layer, stacked top to bottom in the order of DETAIL in src/render/terrain.ts:
  ground-<size>-color.webp   albedo / its mean, halved (so 0.5 leaves the aerial photo's colour unchanged)
  ground-<size>-surface.webp normal x, normal y (OpenGL), roughness
  ground-<size>-relief.webp  height, ambient occlusion, 0
"""
import io
import json
import sys
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parents[2] / "public/textures"
S = 1024
# layer: (source, id). "ph" = polyhaven.com, "acg" = ambientcg.com. All CC0.
LAYERS = dict(
    turf=("acg", "Grass004"), grass=("acg", "Grass001"), dry=("ph", "grass_path_3"), litter=("ph", "forest_ground_04"),
    sinter=("ph", "coral_mud_01"), rock=("ph", "lichen_rock"), sand=("ph", "gravelly_sand"), gravel=("ph", "gravel_ground_01"),
)


def get(u):
    r = urllib.request.Request(u, headers={"User-Agent": "asset-pipeline/1.0"})
    return urllib.request.urlopen(r, timeout=60).read()


def load(b, mode):
    return np.asarray(Image.open(io.BytesIO(b)).convert(mode).resize((S, S), Image.LANCZOS), "f4") / 255


def polyhaven(i):
    f = json.loads(get(f"https://api.polyhaven.com/files/{i}"))
    pick = lambda *names: next(f[n]["1k"]["jpg"]["url"] for n in names if n in f)
    urls = [pick("Diffuse", "diffuse", "col_01"), pick("nor_gl"), pick("Rough"), pick("Displacement"), pick("AO")]
    with ThreadPoolExecutor(5) as ex:
        c, n, r, h, a = ex.map(get, urls)
    return load(c, "RGB"), load(n, "RGB"), load(r, "L"), load(h, "L"), load(a, "L")


def ambientcg(i):
    z = zipfile.ZipFile(io.BytesIO(get(f"https://ambientcg.com/get?file={i}_1K-JPG.zip")))
    rd = lambda s: next((z.read(n) for n in z.namelist() if s in n and n.endswith(".jpg")), None)
    ao = rd("AmbientOcclusion")
    return (load(rd("Color"), "RGB"), load(rd("NormalGL"), "RGB"), load(rd("Roughness"), "L"), load(rd("Displacement"), "L"),
            load(ao, "L") if ao else np.ones((S, S), "f4"))


def main():
    with ThreadPoolExecutor(8) as ex:
        maps = list(ex.map(lambda v: (polyhaven if v[0] == "ph" else ambientcg)(v[1]), LAYERS.values()))
    col, sur, rel = [], [], []
    for name, (c, n, r, h, a) in zip(LAYERS, maps):
        lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
        ratio = lin / lin.mean((0, 1))
        grey = ratio.mean(-1, keepdims=True)
        ratio = grey + (ratio - grey) * 0.5  # keep half the scan's own hue variation
        col.append(np.clip(ratio * 0.5, 0, 1))
        sur.append(np.dstack([n[..., 0], n[..., 1], r]))
        lo, hi = np.percentile(h, [1, 99])
        rel.append(np.dstack([np.clip((h - lo) / max(hi - lo, 1e-3), 0, 1), a, np.zeros_like(a)]))
        print(f"{name:7s} contrast {ratio.std():.2f} rough {r.mean():.2f}", file=sys.stderr)
    for size in (1024, 512):
        for f, v, q in (("color", col, 82), ("surface", sur, 84), ("relief", rel, 78)):
            p = OUT / f"ground-{size}-{f}.webp"
            im = Image.fromarray((np.vstack(v) * 255).round().astype("u1"))
            im.resize((size, size * len(LAYERS)), Image.BOX).save(p, quality=q, method=6)
            print(p.name, p.stat().st_size // 1024, "KB")


main()
