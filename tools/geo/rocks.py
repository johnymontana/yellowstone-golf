#!/usr/bin/env python3
"""A mountain near enough to be looked at: a square of finer survey that takes the place of the rings there.

  python tools/geo/rocks.py --id thunderer      fetches what the design asks for into CACHE/<id>/; bake.py does the rest

A field of tools/geo/holes/<id>.json:
  "sector": {"at": [1536, 1536], "size": 3072}   middle and side of a square of its own, in local metres. Its edges lie on
        multiples of 512 inside the near ring (2048 m from the middle) and on multiples of 1024 outside it. 1 m lidar
        brought to 1025 posts, aerial photo at 2 m. Writes sector.bin, sectorlight.bin, sector.webp.
"""
from __future__ import annotations

import argparse
import math

import numpy as np
from PIL import Image
from scipy import ndimage as nd

from common import CACHE, ROOT, load_json, mosaic, save_json

POSTS = 1025


# ---------------------------------------------------------------- fetch
def fetch(d, c):
    from rasterio.enums import Resampling

    from fetch import TNM, bbox_ll, get, naip

    site = load_json(c / "site.json")
    e0, n0, src = site["e0"], site["n0"], site.setdefault("sources", {})
    if "sector" in d and not (c / "sector_rgb.npy").exists():
        (x, z), size = d["sector"]["at"], d["sector"]["size"]
        e, n, cell = e0 + x, n0 - z, size / (POSTS - 1)
        b = ",".join(f"{v:.6f}" for v in bbox_ll(e, n, size + 200))
        r = get(TNM, params={"datasets": "Digital Elevation Model (DEM) 1 meter", "bbox": b, "max": 50, "outputFormat": "JSON"})
        urls = sorted((i["downloadURL"] for i in r.json()["items"]), key=lambda u: ("Yellowstone" not in u, u))
        # Posts, so half a cell more on each side; the mean over a cell keeps a cliff where it is and its noise out.
        dem = mosaic(urls, e, n, size + cell, cell, [1], Resampling.average, -999999.0)[0]
        if np.isnan(dem).mean() > 0.2:
            raise SystemExit("no 1 m survey for this sector")
        np.save(c / "sector_dem.npy", dem)
        rgb, ids = naip(e, n, size, 2)
        np.save(c / "sector_rgb.npy", np.nan_to_num(rgb).clip(0, 255).astype("u1"))
        src["sector"] = [*urls, *ids]
        save_json(c / "site.json", site)
        print(f"sector: {dem.shape}, {np.nanmin(dem):.0f}..{np.nanmax(dem):.0f} m, {int(np.isnan(dem).sum())} empty posts")


# ---------------------------------------------------------------- bake
def at(field, cell, x, z):
    """Heights of a centred square of posts at local metres."""
    m = (field.shape[0] - 1) / 2
    return nd.map_coordinates(field, [np.asarray(z) / cell + m, np.asarray(x) / cell + m], order=1, mode="nearest")


def around(ring, x, z):
    """The rings' own ground: the finer one where there is one."""
    inside = np.maximum(np.abs(x), np.abs(z)) <= (ring["ring4"].shape[0] - 1) * 4
    return np.where(inside, at(ring["ring4"], 8.0, x, z), at(ring["ring32"], 32768 / (ring["ring32"].shape[0] - 1), x, z))


def join(s, z, ring, half, band=72):
    """Ease the edges of the sector onto the ground around it, then give the rings its heights, so that trees, shadows
    and normals that still come from them agree with what is drawn."""
    from bake import smooth

    (cx, cz), size = s["at"], s["size"]
    n = z.shape[0]
    a = np.linspace(-size / 2, size / 2, n)
    X, Z = np.meshgrid(a + cx, a + cz)
    edge = np.minimum(size / 2 - np.abs(X - cx), size / 2 - np.abs(Z - cz))
    square = np.hypot(np.maximum(np.abs(X) - half, 0), np.maximum(np.abs(Z) - half, 0))
    out = around(ring, X, Z)
    # Two surveys may differ by a constant.
    z = z + np.float32(np.median((out - z)[edge < band]))
    w = smooth(0, band, np.minimum(edge, square))
    z = (out * (1 - w) + z * w).astype("f4")
    for k, whole in (("ring4", 4096), ("ring32", 32768)):
        f = ring[k]
        cell = whole / (f.shape[0] - 1)
        b = np.arange(f.shape[0]) * cell - whole / 2
        x, y = np.meshgrid(b, b)
        inner = (np.maximum(np.abs(x - cx), np.abs(y - cz)) < size / 2 - 1) & (np.maximum(np.abs(x), np.abs(y)) > (half if k == "ring4" else 2048))
        t = nd.gaussian_filter(z, cell / (size / (n - 1)) * 0.3)
        g = (n - 1) / size
        f[inner] = nd.map_coordinates(t, [(y[inner] - cz + size / 2) * g, (x[inner] - cx + size / 2) * g], order=1)
    return z


def light(z, cell, az, alt, sun_cells, sky_cells):
    """Sun and sky at the middle of every cell of a height field, for the cells its own ground can shade."""
    from bake import march, smooth

    ta = math.tan(math.radians(alt))
    sun = smooth(-0.025, 0.025, ta - np.maximum(march(z, az, sun_cells, cell), 0))
    sky = np.mean([1 - np.sin(np.arctan(np.maximum(march(z, k, sky_cells, cell), 0))) for k in range(0, 360, 30)], 0)
    mid = lambda f: (f[:-1, :-1] + f[1:, :-1] + f[:-1, 1:] + f[1:, 1:]) / 4
    return mid(sun), mid(sky)


def treeline(tree, z, cell=8.0, at=(2820.0, 2960.0)):
    """Fewer and fewer trees below the tree line, none above it, and none on faces too steep for one: a cliff in shade is as dark
    in the photograph as a wood. `z`: posts, one more a side than `tree` has cells; both lines run ragged."""
    m = (z[:-1, :-1] + z[1:, :-1] + z[:-1, 1:] + z[1:, 1:]) / 4
    gz, gx = np.gradient(nd.gaussian_filter(m, 1.0), cell)
    slope = np.hypot(gx, gz)
    rough = nd.gaussian_filter(np.random.default_rng(7).standard_normal(m.shape).astype("f4"), 6)
    m = m + rough / rough.std() * 45
    return tree * np.clip((at[1] - m) / (at[1] - at[0]), 0, 1) * np.clip((1.35 - slope) / 0.35, 0, 1)


def toned(rgb, s, pictures):
    """The sector's photograph in the colours of the rings' around it: flown on another day, a meadow would change colour at the
    edge. Only the broad tone is taken over, wholly at the edges and by half in the middle. Along a ragged edge a few
    hundred metres wide the finer photograph gives way to theirs: a line where the forest turns sharp is seen from the tee."""
    from bake import smooth

    n, size = rgb.shape[0], s["size"]
    a = (np.arange(n) + 0.5) * size / n - size / 2
    X, Z = np.meshgrid(a + s["at"][0], a + s["at"][1])
    pick = lambda im, whole: np.stack([nd.map_coordinates(im[..., k], [(v + whole / 2) * im.shape[0] / whole - 0.5 for v in (Z, X)], order=1, mode="nearest") for k in range(3)], -1)
    edge = size / 2 - np.maximum(np.abs(X - s["at"][0]), np.abs(Z - s["at"][1]))
    # Where the near ring ends the country changes from one photograph to another: at once at the edge, softly further in.
    soft = np.clip(edge, 1, 250)
    inside = smooth(-1, 1, (2048 - np.maximum(np.abs(X), np.abs(Z))) / soft)[..., None]
    # terrain.ts lifts the satellite's pixels less than the aeroplane's (`space` and `grade`); the sector is drawn as the latter.
    far = 255 * 1.034 * (pick(pictures["ring32"], 32768).clip(0, 255) / 255) ** 0.893
    want = pick(pictures["ring4"], 4096) * inside + far * (1 - inside)
    broad = lambda v: nd.gaussian_filter(v, (90 * n / size, 90 * n / size, 0), mode="nearest") + 6
    ratio = np.clip(broad(want) / broad(rgb), 0.55, 1.8)
    fine = rgb * ratio ** (0.5 + 0.5 * np.clip(1.25 - edge / 500, 0, 1))[..., None]
    torn = nd.gaussian_filter(np.random.default_rng(11).standard_normal((n // 8 + 1, n // 8 + 1)).astype("f4"), 5)
    torn = nd.zoom(torn / torn.std(), 8, order=1)[:n, :n] * 45
    # Trees and stones keep to the finer picture longest: the change runs along them and not across.
    grain = rgb.mean(-1) - nd.uniform_filter(rgb.mean(-1), 25)
    w = smooth(20, 300, edge + (torn - grain * 1.5) * np.clip(edge / 80, 0, 1))[..., None]
    return want * (1 - w) + fine * w


def sector(d, c, out, ring, pictures, sun):
    """Write the sector's files. Returns what hole.json says about it."""
    from bake import fill_nearest, pack8, write_height, smooth

    s = d["sector"]
    dem = np.load(c / "sector_dem.npy")
    dem = fill_nearest(dem) if np.isnan(dem).any() else dem
    half = load_json(c / "site.json")["size"] / 2
    z = join(s, dem, ring, half)
    cell = s["size"] / (z.shape[0] - 1)
    # Its own shadows, and those of the country around it.
    lit, sky = light(z, cell, *sun, 420, 90)
    wide, _ = light(ring["ring32"], 32768 / (ring["ring32"].shape[0] - 1), *sun, 160, 2)
    n = lit.shape[0]
    a = (np.arange(n) + 0.5) * cell - s["size"] / 2
    X, Z = np.meshgrid(a + s["at"][0], a + s["at"][1])
    lit = np.minimum(lit, smooth(0.0, 0.7, at(wide, 32768 / wide.shape[0], X - 16, Z - 16)))
    rgb = np.load(c / "sector_rgb.npy").astype("f4")
    k = rgb.shape[1] / n
    small = lambda v: nd.zoom(nd.uniform_filter(v, 3), 1 / k, order=1)[:n, :n]
    ndwi = small((rgb[1] - rgb[3]) / np.maximum(rgb[1] + rgb[3], 1))
    lum = small(rgb[:3].mean(0))
    gy, gx = np.gradient(nd.gaussian_filter(z, 3), cell)
    water = ((ndwi > 0.12) & (lum > 22) & (lum < 175)) * smooth(0.1, 0.04, np.hypot(gx, gy)[:-1, :-1])
    lab, m = nd.label(water > 0.5)
    water = water * (np.bincount(lab.ravel()) >= 60)[lab] * (lab > 0)
    u8 = lambda v: np.clip(np.round(v * 255), 0, 255).astype("u1")
    q8 = lambda v: (u8(v) // 6 * 6 + (u8(v) > 250) * 3).astype("u1")
    (out / "sectorlight.bin").write_bytes(pack8(q8(nd.gaussian_filter(lit, 0.6)), q8(nd.gaussian_filter(sky, 0.8)), u8(water)))
    im = toned(np.moveaxis(rgb[:3], 0, 2), s, pictures).clip(0, 255).astype("u1")
    Image.fromarray(im).save(out / "sector.webp", quality=68, method=6)
    return dict(at=s["at"], size=s["size"], **write_height(out / "sector.bin", z, 0.15))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--id", required=True)
    a = ap.parse_args()
    fetch(load_json(ROOT / "tools/geo/holes" / f"{a.id}.json"), CACHE / a.id)


if __name__ == "__main__":
    main()
