#!/usr/bin/env python3
"""Stage 2: turn the raw downloads of one hole into game-ready layers (still in the cache).

  python tools/geo/derive.py --id grand-prismatic

Writes CACHE/<id>/derived.npz:
  chm     canopy height above ground, 0.5 m
  ground  NAIP with trees and their cast shadows removed, 0.5 m RGB
  cover   natural cover class per 0.5 m pixel (see COVER)
  water   0/1 water mask at 0.5 m
  trees   (n, 6): x, z, height, crown radius, NDVI, redness of the crown (dead or dying trees)
  dem     1 m posts, only where the survey's own ground had to be mended
and sheet.png, a gridded plan for whoever lays out the hole.
"""
from __future__ import annotations

import argparse

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage as nd
from scipy.interpolate import RBFInterpolator

from common import CACHE, load_json, save_json, survey

COVER = dict(meadow=0, dry=1, forest=2, sinter=3, mat=4, rock=5, water=6, paved=7, gravel=8, boardwalk=9)
PAVED = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "service"}


def fill_nearest(a):
    i = nd.distance_transform_edt(np.isnan(a), return_distances=False, return_indices=True)
    return a[tuple(i)]


def pull_push(img, mask, levels=9):
    """Fill masked pixels from progressively coarser averages of the unmasked ones."""
    w = (~mask).astype("f4")
    pyr = [(img * w[..., None], w)]
    for _ in range(levels):
        c, k = pyr[-1]
        h, l = (c.shape[0] + 1) // 2, (c.shape[1] + 1) // 2
        c2 = np.pad(c, ((0, h * 2 - c.shape[0]), (0, l * 2 - c.shape[1]), (0, 0)), "edge")
        k2 = np.pad(k, ((0, h * 2 - k.shape[0]), (0, l * 2 - k.shape[1])), "edge")
        pyr.append((c2.reshape(h, 2, l, 2, 3).sum((1, 3)), k2.reshape(h, 2, l, 2).sum((1, 3))))
    c, k = pyr[-1]
    out = c / np.maximum(k, 1e-6)[..., None]
    for c, k in pyr[-2::-1]:
        up = np.stack([nd.zoom(out[..., b], 2, order=1)[: c.shape[0], : c.shape[1]] for b in range(3)], -1)
        a = np.clip(k, 0, 1)[..., None]
        out = (c / np.maximum(k, 1e-6)[..., None]) * a + up * (1 - a)
    return out


def rasterize(features, n, res, size, pick):
    """Paint the features `pick` accepts; it returns None or a line width in metres (0 = fill)."""
    im = Image.new("L", (n, n))
    d = ImageDraw.Draw(im)
    for f in features:
        w = pick(f)
        if w is None or f["geom"] == "point":
            continue
        p = [((x + size / 2) / res, (z + size / 2) / res) for x, z in f["pts"]]
        if w == 0 and len(p) > 2:
            d.polygon(p, fill=1)
        elif w:
            d.line(p, fill=1, width=max(1, round(w / res)), joint="curve")
    return np.asarray(im).astype(bool)


def detect_trees(chm, res=0.5):
    hs = nd.gaussian_filter(chm, 0.8)
    top = np.zeros(chm.shape, bool)
    for lo, hi, w in ((2, 6, 3), (6, 12, 5), (12, 20, 7), (20, 60, 9)):
        r = w // 2
        fp = np.hypot(*np.mgrid[-r : r + 1, -r : r + 1]) <= w / 2
        top |= (hs == nd.maximum_filter(hs, footprint=fp)) & (hs >= lo) & (hs < hi)
    y, x = np.nonzero(top)
    h = nd.maximum_filter(chm, 3)[y, x]
    # Crown radius: walk out in 8 directions until the canopy drops below 40 % of the top or rises again.
    rad = np.zeros(len(h))
    n = chm.shape[0]
    for a in np.arange(8) * np.pi / 4:
        live, r, prev = np.ones(len(h), bool), np.full(len(h), 0.5), h.copy()
        for s in range(1, 11):
            yy = np.clip(np.round(y + np.sin(a) * s).astype(int), 0, n - 1)
            xx = np.clip(np.round(x + np.cos(a) * s).astype(int), 0, n - 1)
            c = hs[yy, xx]
            live &= (c > 0.4 * h) & (c <= prev + 0.3)
            r[live], prev = s * res, c
        rad += r / 8
    return x, y, h, np.clip(rad, 0.5, 5)


def clear_cars(img, paved, tol=17, edge=None):
    """Roads and lots without vehicles: pull anything unlike the asphalt around it to the local asphalt tone.
    On `edge`, the strip around a lot where cars stand with their wheels on the kerb, only what shines like a car goes."""
    if not paved.any():
        return img
    ys, xs = np.nonzero(paved)
    box = np.s_[max(ys.min() - 40, 0) : ys.max() + 40, max(xs.min() - 40, 0) : xs.max() + 40]
    v, m = img[box].astype("f4"), paved[box].astype("f4")
    w = m.copy()
    for _ in range(5):  # re-weighted local mean: settles on the most common tone nearby
        k = nd.gaussian_filter(w, 12) + 1e-4
        base = np.stack([nd.gaussian_filter(v[..., c] * w, 12) / k for c in range(3)], -1)
        off = np.abs(v - base).max(-1)
        w = m * np.exp(-((off / 14) ** 2)) + m * 1e-3
    lab, n = nd.label(nd.binary_dilation(off * m > tol))
    area = np.bincount(lab.ravel()) / 4  # square metres
    bad = nd.binary_dilation(((area > 2) & (area < (90 if tol > 17 else 1e9)) & (np.arange(n + 1) > 0))[lab], iterations=2)
    bad &= m > 0
    if edge is not None:
        car = nd.binary_opening((v.min(-1) - base.min(-1) > 38) | (np.ptp(v, axis=-1) - np.ptp(base, axis=-1) > 55), iterations=1)
        lab, n = nd.label(car & edge[box])
        short = np.bincount(lab.ravel()) / 4 < 40  # a pavement shines too, but it is long
        short[0] = False
        bad |= nd.binary_dilation(short[lab], iterations=4) & (edge[box] | (m > 0))
    a = nd.gaussian_filter(bad.astype("f4"), 0.8)[..., None]
    grain = np.random.default_rng(5).normal(0, 2.5, m.shape)[..., None]
    out = img.copy()
    out[box] = (v * (1 - a) + (base + grain) * a).clip(0, 255)
    return out


def river_from_photo(rgb, nir, dem, count, n, res=0.5):
    """Water where nobody mapped the river: green over infrared, low and level ground, and laser pulses that never came back."""
    lum = rgb @ np.array([0.299, 0.587, 0.114], "f4")
    ndwi = (rgb[..., 1] - nir) / np.maximum(rgb[..., 1] + nir, 1)
    mean = lambda v, w=5: nd.uniform_filter(v.astype("f4"), w)
    up = lambda v: nd.zoom(v, n / dem.shape[0], order=1)[:n, :n]
    low = nd.gaussian_filter(nd.minimum_filter(nd.gaussian_filter(dem, 2), 61), 20)
    above = up(nd.gaussian_filter(dem, 1) - low)
    gy, gx = np.gradient(nd.gaussian_filter(dem, 1))
    void = mean(count == 0, 9) > 0.8
    w = (above < 0.55) & (up(np.hypot(gx, gy)) < 0.12) & (((mean(ndwi) > 0.12) & (mean(lum) < 140)) | (void & (mean(ndwi) > 0.10)))
    w = nd.binary_opening(nd.binary_closing(w, iterations=5), iterations=3)
    lab, k = nd.label(w)
    area = np.bincount(lab.ravel()) * res**2
    ok = (area > 500) & (nd.sum(void, lab, np.arange(k + 1)) * res**2 > 200)
    ok[0] = False
    w = ok[lab]
    hole, _ = nd.label(~w)
    w |= (np.bincount(hole.ravel()) * res**2 < 40)[hole]
    return nd.gaussian_filter(w.astype("f4"), 2) > 0.5


def snap_river(mapped, dem, n, res=0.5):
    """A mapped river drawn some metres off its bed: keep the ground that lies at the level of its middle."""
    z = nd.map_coordinates(dem, np.mgrid[0:n, 0:n] * res + res / 2, order=1, mode="nearest").astype("f4")
    gy, gx = np.gradient(nd.gaussian_filter(dem, 1))
    slope = nd.zoom(np.hypot(gx, gy), n / dem.shape[0], order=1)[:n, :n]
    core = nd.binary_erosion(mapped, iterations=40) & (slope < 0.03)
    k = nd.gaussian_filter(core.astype("f4"), 60)
    level = nd.gaussian_filter(np.where(core, z, 0).astype("f4"), 60) / np.maximum(k, 1e-9)
    level = level[tuple(nd.distance_transform_edt(k < 1e-4, return_distances=False, return_indices=True))]
    lab, _ = nd.label((z < level + 0.35) & nd.binary_dilation(mapped, iterations=24))
    keep = np.unique(lab[core])
    w = np.isin(lab, keep[keep > 0])
    w = nd.binary_opening(nd.binary_closing(w, iterations=4), iterations=3)
    hole, _ = nd.label(~w)
    return w | (np.bincount(hole.ravel()) * res**2 < 60)[hole]


def straighten(naip, pairs, res=0.5, room=40):
    """Pull a photo that was rectified over a wrong height back onto the ground: steam stood in for the ground when
    the picture was made. `pairs` hold [x, z, x, z]: a point on the ground, and where the photo shows it."""
    q = np.asarray(pairs, float)
    n = naip.shape[-1]
    lo, hi = q[:, :2].min(0) - room, q[:, :2].max(0) + room
    ring = [(x, z) for x in np.linspace(lo[0], hi[0], 13) for z in (lo[1], hi[1])] + [(x, z) for z in np.linspace(lo[1], hi[1], 13) for x in (lo[0], hi[0])]
    pull = RBFInterpolator(np.vstack([q[:, :2], np.unique(ring, axis=0)]), np.vstack([q[:, 2:] - q[:, :2], np.zeros((len(np.unique(ring, axis=0)), 2))]), smoothing=20)
    i0, i1 = np.round((np.array([lo, hi]) + n * res / 2) / res).astype(int)
    xs, zs = np.arange(i0[0], i1[0]), np.arange(i0[1], i1[1])
    X, Z = np.meshgrid((xs + 0.5) * res - n * res / 2, (zs + 0.5) * res - n * res / 2)
    d = pull(np.c_[X[::8, ::8].ravel(), Z[::8, ::8].ravel()]).reshape(*X[::8, ::8].shape, 2)
    d = np.stack([nd.map_coordinates(d[..., k], np.mgrid[0 : len(zs), 0 : len(xs)] / 8, order=1, mode="nearest") for k in (0, 1)], -1)
    e = lambda m: np.minimum(np.arange(m), np.arange(m)[::-1]) * res / 12
    d *= np.clip(np.minimum.outer(e(len(zs)), e(len(xs))), 0, 1)[..., None]
    rows, cols = np.meshgrid(zs, xs, indexing="ij")
    out = naip.copy()
    box = np.s_[zs[0] : zs[-1] + 1, xs[0] : xs[-1] + 1]
    for b in range(naip.shape[0]):
        out[b][box] = nd.map_coordinates(naip[b], [rows + d[..., 1] / res, cols + d[..., 0] / res], order=1, mode="nearest")
    return out


def false_ponds(lidar_water, mapped, ndwi, res=0.5):
    """Flat ground that is no water: a pan of sinter or a sheet of mat lies as level as a pond, and where steam
    swallowed the laser the survey pressed its water flat over dry land. Water that nobody mapped must show in the photo."""
    own = nd.binary_opening(lidar_water & ~nd.binary_dilation(mapped, iterations=4), iterations=3)
    lab, k = nd.label(own)
    index = np.arange(k + 1)
    bad = (np.bincount(lab.ravel()) * res**2 > 40) & (np.asarray(nd.median(nd.uniform_filter(ndwi, 5), lab, index)) < 0.08)
    bad[0] = False
    return nd.binary_dilation(bad[lab], iterations=7) & lidar_water & ~mapped


def mend_ground(dem, pond, water, gnd):
    """Put the laser's own ground back where the survey pressed dry land flat. `gnd` has two cells a metre, `dem` posts."""
    n = dem.shape[0]
    around = lambda v: np.pad(v, 1).reshape(n, 2, n, 2)  # the four cells around every post
    at = (np.mgrid[0 : gnd.shape[0], 0 : gnd.shape[1]] + 0.5) / 2
    low = nd.binary_dilation(np.nan_to_num(gnd - nd.map_coordinates(dem, at, order=1, mode="nearest")) > 0.6, iterations=3)
    # Into every arm of it, and past the rim, where laser and survey agree again.
    dry = nd.binary_dilation(nd.binary_propagation(pond, mask=(low | pond) & ~water), iterations=14) & ~water
    here = around(dry).any((1, 3)) & ~around(water).any((1, 3))
    hit = around(dry & ~np.isnan(gnd))
    k = nd.gaussian_filter(hit.sum((1, 3)).astype("f4"), 1.0)
    z = nd.gaussian_filter((around(np.nan_to_num(gnd)) * hit).sum((1, 3)).astype("f4"), 1.0) / np.maximum(k, 1e-6)
    w = np.clip(nd.gaussian_filter(here.astype("f4"), 0.8) * 2 - 0.6, 0, 1) * here * (k > 0.05)
    return (dem * (1 - w) + z * w).astype("f4")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--id", required=True)
    a = ap.parse_args()
    d = CACHE / a.id
    site = load_json(d / "site.json")
    size, res = site["size"], 0.5
    n = int(size / res)
    osm = load_json(d / "osm.json")["features"]
    dem = np.load(d / "dem1.npy")
    dem = fill_nearest(dem) if np.isnan(dem).any() else dem
    p = np.load(d / "points.npz")
    how = survey(a.id)
    naip = np.load(d / "naip.npy").astype("f4")
    if "warp" in how:
        naip = straighten(naip, how["warp"])
    rgb, nir = np.moveaxis(naip[:3], 0, 2), naip[3]
    if how.get("river") == "photo":
        found = river_from_photo(rgb, nir, dem, p["count"], n)
    rgb = np.minimum(rgb * how.get("gain", 1), 250) if "gain" in how else rgb
    lum = rgb @ np.array([0.299, 0.587, 0.114], "f4")
    ndvi = (nir - rgb[..., 0]) / np.maximum(nir + rgb[..., 0], 1)

    # Water: mapped polygons, plus lidar-flat ground that returns almost nothing.
    is_water = lambda t: t.get("natural") in ("water", "hot_spring") or t.get("waterway") in ("riverbank",)
    gy, gx = np.gradient(dem)
    slope = np.hypot(gx, gy)
    slope2 = nd.zoom(slope, n / slope.shape[0], order=1)[:n, :n]
    # Some mapped "springs" are placeholder outlines around a whole basin, or say so in their name: real pools are flat in the lidar.
    for f in [f for f in osm if f["geom"] == "area" and is_water(f["tags"])]:
        m = rasterize([f], n, res, size, lambda _: 0)
        area = m.sum() * res**2
        if f["tags"].get("natural") == "hot_spring" and ((area > 400 and (slope2[m] < 0.02).mean() < 0.5) or "Numerous" in f["tags"].get("name", "")):
            f["tags"]["natural"] = "thermal_area"
            f["tags"]["_edited"] = "yes"
    if any("_edited" in f["tags"] for f in osm):
        save_json(d / "osm.json", {"attribution": "OpenStreetMap contributors, ODbL 1.0", "features": osm})
    mapped = rasterize(osm, n, res, size, lambda f: 0 if f["geom"] == "area" and is_water(f["tags"]) else None)
    flat = nd.zoom((nd.maximum_filter(slope, 5) < 0.004).astype("f4"), n / slope.shape[0], order=0)[:n, :n] > 0.5
    blob = nd.binary_opening(flat, iterations=4)
    lab, k = nd.label(blob)
    area = np.bincount(lab.ravel())
    keep = area > 200 / res**2
    keep[0] = False
    ndwi = (rgb[..., 1] - nir) / np.maximum(rgb[..., 1] + nir, 1)
    wet = np.asarray(nd.mean(ndwi, lab, np.arange(k + 1)))
    lidar_water = (keep & (wet > -0.05))[lab]
    pond = false_ponds(lidar_water, mapped, ndwi)
    lidar_water &= ~pond
    water = nd.binary_closing(mapped | nd.binary_dilation(lidar_water, iterations=3), iterations=2)
    if how.get("river") == "photo":
        water |= found
    elif how.get("river") == "snap":
        water = snap_river(water, dem, n)
    mended = pond.any()
    if mended:
        dem = mend_ground(dem, pond, water, p["gnd"])
        slope2 = nd.zoom(np.hypot(*np.gradient(dem)), n / slope.shape[0], order=1)[:n, :n]

    # Ground at 0.5 m from the DEM posts, canopy height from the highest vegetation return.
    g = nd.map_coordinates(dem, np.mgrid[0:n, 0:n] * res + res / 2, order=1, mode="nearest").astype("f4")
    chm = np.nan_to_num(p["veg"] - g).clip(0, 60)
    single = chm - nd.median_filter(chm, 5) > 8  # birds, wires and steam: lone spikes
    chm[single] = 0
    chm = np.maximum(chm, nd.median_filter(chm, 3))
    # Steam, crater rims and overhangs return points above the interpolated ground but are not green.
    soft_nd, soft_l = nd.uniform_filter(ndvi, 7), nd.uniform_filter(lum, 7)
    chm[((soft_nd < 0.03) & (soft_l > 125)) | (soft_nd < -0.12)] = 0
    if mended:  # around the pool whose steam misled the survey, only low growth in the green is a tree
        green = nd.uniform_filter((soft_nd > 0.09).astype("f4"), 25)
        chm[nd.binary_dilation(pond | mapped, iterations=30) & nd.binary_dilation(pond, iterations=90) & ((green < 0.2) | (chm > 14))] = 0
    buildings = rasterize(osm, n, res, size, lambda f: 0 if "building" in f["tags"] else None)
    bridges = rasterize(osm, n, res, size, lambda f: 6 if "bridge" in f["tags"] else None)
    chm[nd.binary_dilation(buildings | bridges, iterations=3)] = 0
    chm[water] = 0

    tx, ty, th, tr = detect_trees(chm)
    red = rgb[..., 0] / np.maximum(rgb[..., 1], 1)
    mean3 = lambda q: nd.uniform_filter(q, 5)[ty, tx]
    trees = np.c_[(tx + 0.5) * res - size / 2, (ty + 0.5) * res - size / 2, th, tr, mean3(ndvi), mean3(red)].astype("f4")

    # Remove trees from the photo. Shadows are dark pixels that reach out from a crown.
    canopy = nd.binary_dilation(chm > 1.3, iterations=3)
    # Steam that blew out the photo is not ground either.
    canopy |= nd.binary_dilation(nd.binary_opening(rgb.min(-1) > 246, iterations=2), iterations=7) & ~water
    bright = nd.gaussian_filter(np.where(canopy, 0, lum), 24) / np.maximum(nd.gaussian_filter((~canopy).astype("f4"), 24), 1e-3)
    dark = lum < 0.72 * bright
    near = nd.binary_dilation(canopy, iterations=int(9 / res))
    # Whole slopes in shade read blue: skylight without sun. Treat those as shadow anywhere.
    shade = (lum < 95) & (rgb[..., 2] > rgb[..., 0] * 1.02) & nd.binary_dilation(canopy, iterations=60)
    shadow = nd.binary_dilation(((dark & near) | shade) & ~water, iterations=2)
    hide = (canopy | shadow) & ~water
    base = pull_push(rgb, hide)
    rng = np.random.default_rng(7)
    # Give the fill the grain of the ground around it, and forest floor its brown litter.
    grain = sum(nd.gaussian_filter(rng.normal(size=(n, n)), s) * s * w for s, w in ((0.7, 5), (2, 7), (6, 9)))
    litter = np.array([104, 94, 74], "f4")
    dens = nd.gaussian_filter((chm > 1.3).astype("f4"), 8)
    k = (hide * np.clip(dens * 1.5, 0, 0.75))[..., None]
    fill = base * (1 - k) + litter * k + grain[..., None]
    soft = nd.gaussian_filter(hide.astype("f4"), 1.2)[..., None]
    ground = (rgb * (1 - soft) + fill * soft).clip(0, 255)

    # Cover classes from colour, slope, canopy and the map.
    G = nd.uniform_filter(ground, (3, 3, 1))
    gl = G @ np.array([0.299, 0.587, 0.114], "f4")
    sat = (G.max(-1) - G.min(-1)) / np.maximum(G.max(-1), 1)
    nv = nd.uniform_filter(ndvi, 3)
    s2 = slope2
    cover = np.full((n, n), COVER["dry"], "u1")
    cover[(nv > 0.12)] = COVER["meadow"]
    sinter = (gl > 165) & (sat < 0.24)
    cover[sinter] = COVER["sinter"]
    hot = rasterize(osm, n, res, size, lambda f: 0 if f["tags"].get("natural") == "hot_spring" else None)
    if hot.any() or sinter.mean() > 0.02:
        near_hot = nd.binary_dilation(hot | nd.binary_opening(sinter, iterations=3), iterations=60)
        cover[near_hot & (sat > 0.3) & (G[..., 0] > G[..., 2] * 1.35) & (gl > 95) & (nv < 0.1)] = COVER["mat"]
    cover[dens > 0.3] = COVER["forest"]
    cover[(s2 > 0.75) & (dens < 0.35)] = COVER["rock"]
    way = lambda ks, w: rasterize(osm, n, res, size, lambda f: w if f["tags"].get("highway") in ks else None)
    cover[way({"path", "track", "footway"}, 2.0)] = COVER["gravel"]
    board = rasterize(osm, n, res, size, lambda f: 2.4 if f["tags"].get("surface") in ("wood", "boardwalk") or f["tags"].get("bridge") == "boardwalk" else None)
    cover[board] = COVER["boardwalk"]
    cover[way(PAVED, 7.0) | rasterize(osm, n, res, size, lambda f: 0 if f["tags"].get("amenity") == "parking" else None)] = COVER["paved"]
    cover[water] = COVER["water"]

    road = nd.binary_dilation(cover == COVER["paved"], iterations=2)
    lots = rasterize(osm, n, res, size, lambda f: 0 if f["tags"].get("amenity") == "parking" else None)
    kerb = nd.binary_dilation(lots, iterations=12) & ~road & ~nd.binary_dilation(buildings, iterations=4) & (chm < 1)
    ground = clear_cars(ground, road, edge=kerb)
    pumps = np.ones((n, n), bool)
    for f in osm:
        if f["tags"].get("amenity") == "fuel" and f["geom"] == "point":
            pumps &= np.hypot(*(np.mgrid[0:n, 0:n] * res - size / 2 - np.array(f["pts"][0])[::-1, None, None])) > 17
    ground = clear_cars(ground, ~pumps & ~nd.binary_dilation(road | buildings, iterations=2) & (chm < 1))
    shoulder = nd.binary_dilation(road, iterations=16) & ~road & ~nd.binary_dilation(water, iterations=4) & (chm < 1)
    ground = clear_cars(ground, shoulder, 30)

    np.savez_compressed(d / "derived.npz", chm=chm.astype("f2"), ground=ground.astype("u1"), cover=cover, water=water, trees=trees, **({"dem": dem} if mended else {}))
    sheet(d, size, dem, rgb, osm)
    names = {v: k for k, v in COVER.items()}
    share = {names[i]: round(float(c), 3) for i, c in enumerate(np.bincount(cover.ravel(), minlength=10) / n**2) if c > 0.001}
    print(f"{a.id}: {len(trees)} trees, median {np.median(th) if len(th) else 0:.1f} m; cover {share}")


def sheet(d, size, dem, rgb, osm):
    """Imagery + 2 m contours + 100 m grid in local metres, for placing tees, greens and fairways."""
    n = rgb.shape[0]
    s = n / size
    z = nd.zoom(nd.gaussian_filter(dem, 1.5), n / dem.shape[0], order=1)[:n, :n]
    gy, gx = np.gradient(z, 1 / s)
    shade = np.clip(0.85 + 0.9 * (-gx * -0.7 - gy * -0.7) / np.sqrt(1 + gx**2 + gy**2), 0.45, 1.25)
    im = np.clip(rgb * shade[..., None], 0, 255)
    for step, c, w in ((2, (255, 255, 255), 0.25), (10, (255, 240, 120), 0.8)):
        q = np.floor(z / step)
        e = (q != np.roll(q, 1, 0)) | (q != np.roll(q, 1, 1))
        im[e] = im[e] * (1 - w) + np.array(c) * w
    im = Image.fromarray(im.astype("u1"))
    dr = ImageDraw.Draw(im, "RGBA")
    f = ImageFont.load_default(20)
    for v in range(-int(size // 200) * 100, int(size // 200) * 100 + 1, 100):
        p = (v + size / 2) * s
        dr.line([(p, 0), (p, n)], fill=(0, 255, 255, 110 if v else 220))
        dr.line([(0, p), (n, p)], fill=(0, 255, 255, 110 if v else 220))
        for xy in ((p + 3, 2), (2, p + 2)):
            dr.text(xy, f"{v}", font=f, fill="white", stroke_width=2, stroke_fill="black")
        for u in range(-int(size // 200) * 100, int(size // 200) * 100 + 1, 200):
            i, j = min(int(p), n - 1), min(int((u + size / 2) * s), n - 1)
            dr.text((i + 3, j - 20), f"{z[j, i]:.0f}m", font=ImageFont.load_default(15), fill=(255, 240, 120), stroke_width=2, stroke_fill="black")
    for t in osm:
        nm = t["tags"].get("name")
        if nm and t["geom"] in ("point", "area") and t["tags"].get("natural"):
            x, y = np.mean(t["pts"], 0)
            x, y = (x + size / 2) * s, (y + size / 2) * s
            if 0 < x < n and 0 < y < n:
                dr.ellipse((x - 4, y - 4, x + 4, y + 4), fill="red")
                dr.text((x + 7, y - 10), nm, font=ImageFont.load_default(18), fill="white", stroke_width=2, stroke_fill="black")
    im.save(d / "sheet.png")


if __name__ == "__main__":
    main()
