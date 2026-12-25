#!/usr/bin/env python3
"""Stage 1: download everything one hole needs into the cache (nothing is written to the repo).

  python tools/geo/fetch.py --id grand-prismatic --lon -110.8382 --lat 44.5251 [--size 1024]
  python tools/geo/fetch.py --far        (once: 200 km around the park for the ranges on the skyline)

Writes CACHE/<id>/: dem1.npy (1 m lidar DEM), naip.npy (RGBN, 0.5 m), points.npz (lidar
returns above ground reduced to 0.5 m grids: dsm, intensity), ring{4,32}_dem.npy + _rgb.npy
(surroundings), osm.json, site.json. Each product is skipped when it already exists.
"""
from __future__ import annotations

import argparse
import io
import json
import time

import laspy
import numpy as np
from pyproj import Transformer

from common import CACHE, TO_LL, TO_UTM, UTM, get, load_json, mosaic, pmap, post, save_json, survey

TNM = "https://tnmaccess.nationalmap.gov/api/v1/products"
STAC = "https://planetarycomputer.microsoft.com/api/stac/v1/search"
SAS = "https://planetarycomputer.microsoft.com/api/sas/v1/token/"
EPT = "https://s3-us-west-2.amazonaws.com/usgs-lidar-public/WY_YellowstoneNP_{}_2020/"


def bbox_ll(e0, n0, size):
    h = size / 2
    lon, lat = TO_LL.transform([e0 - h, e0 + h, e0 - h, e0 + h], [n0 - h, n0 - h, n0 + h, n0 + h])
    return min(lon), min(lat), max(lon), max(lat)


def dem1(e0, n0, size):
    b = ",".join(f"{v:.6f}" for v in bbox_ll(e0, n0, size + 40))
    r = get(TNM, params={"datasets": "Digital Elevation Model (DEM) 1 meter", "bbox": b, "max": 50, "outputFormat": "JSON"})
    items = r.json()["items"]
    # Newest collection first; the park-wide 2020 lidar wins over neighbouring projects.
    items.sort(key=lambda i: ("Yellowstone" not in i["downloadURL"], i["downloadURL"]))
    urls = [i["downloadURL"] for i in items]
    if not urls:
        raise SystemExit("no 1 m DEM here")
    # size+1 posts so that post (i, j) sits exactly on local metre coordinates.
    from rasterio.enums import Resampling
    a = mosaic(urls, e0, n0, size + 1, 1.0, [1], Resampling.bilinear, -999999.0)[0]
    return a, urls


def naip(e0, n0, size, res, years=(2024, 2022, 2019)):
    f = post(STAC, json={"collections": ["naip"], "bbox": bbox_ll(e0, n0, size), "limit": 200}).json()["features"]
    f = [i for i in f if int(i["properties"]["naip:year"]) in years]
    f.sort(key=lambda i: -int(i["properties"]["naip:year"]))
    tok = get(SAS + "naip").json()["token"]
    a = mosaic([i["assets"]["image"]["href"] + "?" + tok for i in f], e0, n0, size, res, [1, 2, 3, 4])
    return a, [i["id"] for i in f]


def dem10(e0, n0, size, res):
    x0, y0, x1, y1 = bbox_ll(e0, n0, size)
    urls = []
    for la in range(int(np.floor(y0)) + 1, int(np.floor(y1)) + 2):
        for lo in range(int(np.ceil(-x1)), int(np.ceil(-x0)) + 1):
            t = f"n{la:02d}w{lo:03d}"
            urls.append(f"https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/13/TIFF/current/{t}/USGS_13_{t}.tif")
    from rasterio.enums import Resampling
    return mosaic(urls, e0, n0, size + res, res, [1], Resampling.average if res > 20 else Resampling.cubic)[0]


def sentinel(e0, n0, size, res):
    b = bbox_ll(e0, n0, size)
    q = {"collections": ["sentinel-2-l2a"], "bbox": b, "datetime": "2022-07-10/2025-09-05", "limit": 200,
         "query": {"eo:cloud_cover": {"lt": 2}}}
    f = [i for i in post(STAC, json=q).json()["features"] if i["properties"]["datetime"][5:7] in ("07", "08")]
    f.sort(key=lambda i: i["properties"]["eo:cloud_cover"])
    tok = get(SAS + "sentinel-2-l2a").json()["token"]
    a = mosaic([i["assets"]["visual"]["href"] + "?" + tok for i in f[:12]], e0, n0, size, res, [1, 2, 3])
    return a, [i["id"] for i in f[:12]]


def sentinel_far(e0, n0, size, res):
    """The clearest late summer scene of every Sentinel-2 tile, each read from its 160 m overview."""
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.transform import from_origin
    from rasterio.warp import reproject

    best = {}
    for month in ("2022-08", "2023-08", "2024-08", "2023-09"):
        q = {"collections": ["sentinel-2-l2a"], "bbox": bbox_ll(e0, n0, size), "limit": 200,
             "datetime": f"{month}-01T00:00:00Z/{month}-{'15' if month.endswith('09') else '31'}T00:00:00Z", "query": {"eo:cloud_cover": {"lt": 3}}}
        for i in post(STAC, json=q).json()["features"]:
            p = i["properties"]
            # Tiles cut by the swath have empty corners: a full tile beats a slightly clearer part of one.
            best.setdefault(p["s2:mgrs_tile"], {})[p["datetime"]] = (p["eo:cloud_cover"] + 0.3 * p.get("s2:nodata_pixel_percentage", 0), i)
    f = sorted((v for t in best.values() for v in sorted(t.values(), key=lambda k: k[0])[:2]), key=lambda k: k[0])
    tok = get(SAS + "sentinel-2-l2a").json()["token"]

    def small(i):
        with rasterio.open("/vsicurl/" + i["assets"]["visual"]["href"] + "?" + tok) as s:
            k = 16
            return s.read([1, 2, 3], out_shape=(3, s.height // k, s.width // k)), s.transform * s.transform.scale(s.width / (s.width // k), s.height / (s.height // k)), s.crs

    n = int(round(size / res))
    tr = from_origin(e0 - size / 2, n0 + size / 2, res, res)
    out = np.full((3, n, n), np.nan, "f4")
    for a, t, crs in pmap(small, [i for _, i in f], 6):
        b = np.zeros((3, n, n), "f4")
        reproject(a.astype("f4"), b, src_transform=t, src_crs=crs, src_nodata=0, dst_transform=tr, dst_crs=UTM, dst_nodata=0, resampling=Resampling.bilinear)
        take = np.isnan(out[0]) & (b.min(0) > 0)
        out[:, take] = b[:, take]
    return out, [i["id"] for _, i in f]


def far():
    """200 km around the middle of the nine holes at 128 m: bake.py cuts each hole's far country from it."""
    d = CACHE / "_far"
    d.mkdir(parents=True, exist_ok=True)
    e0, n0, size = 537000, 4949000, 204800
    if not (d / "dem.npy").exists():
        np.save(d / "dem.npy", dem10(e0, n0, size, 128))
    z, src = sentinel_far(e0, n0, size, 128)
    np.save(d / "rgb.npy", np.nan_to_num(z).clip(0, 255).astype("u1"))
    save_json(d / "site.json", dict(e0=e0, n0=n0, size=size, res=128, sentinel=src))
    print(f"far country: {int(np.isnan(z[0]).sum())} empty pixels, {len(src)} scenes")


def lidar(e0, n0, size, res=0.5, depth=11):
    """Grid the lidar cloud: highest return, lowest ground, point count and mean intensity per cell."""
    n = int(round(size / res))
    h = size / 2
    b = (e0 - h, n0 - h, e0 + h, n0 + h)
    fwd, inv = Transformer.from_crs(UTM, 3857, always_xy=True), Transformer.from_crs(3857, UTM, always_xy=True)
    X, Y = fwd.transform([b[0], b[2], b[0], b[2]], [b[1], b[1], b[3], b[3]])
    q = min(X), min(Y), max(X), max(Y)
    top = np.full((n, n), -np.inf, "f4")
    veg = np.full((n, n), -np.inf, "f4")
    gnd = np.full((n, n), np.inf, "f4")
    inten, cnt = np.zeros((n, n), "f8"), np.zeros((n, n), "i4")
    used = []
    for block in (1, 2, 3):
        base = EPT.format(block)
        m = get(base + "ept.json").json()
        B, w0 = m["bounds"], m["bounds"][3] - m["bounds"][0]

        def hget(k, base=base):
            r = get(base + f"ept-hierarchy/{k}.json")
            return r.json() if r else {}

        hier, keys, stack = hget("0-0-0-0"), [], [(0, 0, 0, 0)]
        while stack:
            need = ["-".join(map(str, k)) for k in stack if hier.get("-".join(map(str, k))) == -1]
            for d in pmap(hget, need, 16):
                hier.update(d)
            nxt = []
            for k in stack:
                s = "-".join(map(str, k))
                if (hier.get(s) or 0) <= 0:
                    continue
                d, i, j, l = k
                w = w0 / 2**d
                bx, by = B[0] + i * w, B[1] + j * w
                if bx > q[2] or bx + w < q[0] or by > q[3] or by + w < q[1]:
                    continue
                keys.append(s)
                if d < depth:
                    nxt += [(d + 1, 2 * i + a, 2 * j + c, 2 * l + e) for a in (0, 1) for c in (0, 1) for e in (0, 1)]
            stack = nxt
        if len(keys) < 12:  # only the coarse overview nodes touch this square
            continue
        used.append(f"WY_YellowstoneNP_{block}_2020:{len(keys)} nodes")

        def one(k, base=base):
            f = laspy.read(io.BytesIO(get(base + f"ept-data/{k}.laz").content))
            x, y, z = np.asarray(f.x), np.asarray(f.y), np.asarray(f.z)
            c = np.asarray(f.classification)
            ok = (x >= q[0]) & (x <= q[2]) & (y >= q[1]) & (y <= q[3]) & (c != 7) & (c != 18)
            if not ok.any():
                return None
            E, N = inv.transform(x[ok], y[ok])
            ix, iy = np.floor((E - b[0]) / res).astype("i4"), np.floor((b[3] - N) / res).astype("i4")
            g = (ix >= 0) & (ix < n) & (iy >= 0) & (iy < n)
            return ix[g], iy[g], z[ok][g].astype("f4"), c[ok][g], np.asarray(f.intensity)[ok][g]

        for s in range(0, len(keys), 96):
            for r in pmap(one, keys[s:s + 96], 12):
                if r is None:
                    continue
                ix, iy, z, c, it = r
                np.maximum.at(top, (iy, ix), z)
                g, v = c == 2, (c == 1) | (c == 3) | (c == 4) | (c == 5)
                np.minimum.at(gnd, (iy[g], ix[g]), z[g])
                np.maximum.at(veg, (iy[v], ix[v]), z[v])
                np.add.at(inten, (iy, ix), it)
                np.add.at(cnt, (iy, ix), 1)
    if not used:
        raise SystemExit("no lidar here")
    nan = lambda a: np.where(np.isfinite(a), a, np.nan).astype("f4")
    return dict(top=nan(top), veg=nan(veg), gnd=nan(gnd), intensity=(inten / np.maximum(cnt, 1)).astype("f4"), count=cnt), used


def osm(e0, n0, size):
    """Everything OpenStreetMap maps in the square, in local metres (x east, z south).

    Returns {"features": [{id, kind, tags, geom: "point"|"line"|"area", pts: [[x, z], ...]}]}.
    Multipolygon relations become one area per outer ring.
    """
    w, s, e, n = bbox_ll(e0, n0, size)
    d = get("https://api.openstreetmap.org/api/0.6/map.json", params={"bbox": f"{w:.6f},{s:.6f},{e:.6f},{n:.6f}"}).json()
    el = d["elements"]
    # The bbox call returns only the member ways that touch the square. Large lakes and rivers
    # need their full outline to close, so fetch those relations whole.
    have = {i["id"] for i in el if i["type"] == "way"}
    for r in [i for i in el if i["type"] == "relation" and i.get("tags", {}).get("type") == "multipolygon"]:
        if r["tags"].get("natural") == "water" and any(m["type"] == "way" and m["ref"] not in have for m in r["members"]):
            full = get(f"https://api.openstreetmap.org/api/0.6/relation/{r['id']}/full.json")
            el += full.json()["elements"] if full else []
    nodes = {i["id"]: i for i in el if i["type"] == "node"}
    ids = list(nodes)
    E, N = TO_UTM.transform([nodes[i]["lon"] for i in ids], [nodes[i]["lat"] for i in ids])
    xz = {i: [round(x - e0, 2), round(n0 - y, 2)] for i, x, y in zip(ids, E, N)}
    ways = {i["id"]: i for i in el if i["type"] == "way"}
    out = []
    for i in nodes.values():
        if i.get("tags"):
            out.append(dict(id=i["id"], kind="node", tags=i["tags"], geom="point", pts=[xz[i["id"]]]))

    def add(i, kind, tags, refs):
        pts = [xz[r] for r in refs if r in xz]
        if len(pts) < 2:
            return
        closed = refs[0] == refs[-1] and len(pts) > 3
        area = closed and "highway" not in tags and "barrier" not in tags
        out.append(dict(id=i, kind=kind, tags=tags, geom="area" if area else "line", pts=pts))

    for i in ways.values():
        if i.get("tags"):
            add(i["id"], "way", i["tags"], i["nodes"])
    rels = {i["id"]: i for i in el if i["type"] == "relation" and i.get("tags", {}).get("type") == "multipolygon"}
    for r in rels.values():
        segs = [list(ways[m["ref"]]["nodes"]) for m in r["members"]
                if m["type"] == "way" and m.get("role") != "inner" and m["ref"] in ways]
        while segs:
            ring = segs.pop()
            grew = True
            while grew and ring[0] != ring[-1]:
                grew = False
                for k, g in enumerate(segs):
                    if g[0] == ring[-1] or g[-1] == ring[-1]:
                        ring += (g if g[0] == ring[-1] else g[::-1])[1:]
                        segs.pop(k)
                        grew = True
                        break
            add(r["id"], "relation", r["tags"], ring)
    return {"attribution": "OpenStreetMap contributors, ODbL 1.0", "features": out}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--far", action="store_true", help="fetch the shared far country and stop")
    ap.add_argument("--id")
    ap.add_argument("--lon", type=float)
    ap.add_argument("--lat", type=float)
    ap.add_argument("--size", type=int, default=1024)
    ap.add_argument("--only", nargs="*", help="subset of: dem1 naip lidar ring4 ring32 osm")
    a = ap.parse_args()
    if a.far:
        return far()
    if not a.id or a.lon is None or a.lat is None:
        ap.error("--id, --lon and --lat are needed (or --far)")
    d = CACHE / a.id
    d.mkdir(parents=True, exist_ok=True)
    e0, n0 = (round(v) for v in TO_UTM.transform(a.lon, a.lat))
    site = load_json(d / "site.json") if (d / "site.json").exists() else {}
    if site and (site["e0"], site["n0"], site["size"]) != (e0, n0, a.size):
        raise SystemExit(f"{d} was fetched for another square; remove it first")
    site.update(id=a.id, lon=a.lon, lat=a.lat, e0=e0, n0=n0, size=a.size, epsg=UTM)
    src = site.setdefault("sources", {})

    # Trees are always counted on the newest photo; the picture itself may have to be an older one.
    year = survey(a.id).get("photo")
    years = (year,) if year else (2024, 2022, 2019)

    def put(name, z):
        np.save(d / name, z)

    def job_dem1():
        z, src["dem1"] = dem1(e0, n0, a.size)
        put("dem1.npy", z)
        return f"{z.shape} {np.nanmin(z):.1f}..{np.nanmax(z):.1f} m, {int(np.isnan(z).sum())} empty"

    def job_naip():
        z, src["naip"] = naip(e0, n0, a.size, 0.5, years)
        put("naip.npy", np.nan_to_num(z).clip(0, 255).astype("u1"))
        return f"{z.shape}, {int(np.isnan(z[0]).sum())} empty"

    def job_lidar():
        z, src["lidar"] = lidar(e0, n0, a.size)
        np.savez_compressed(d / "points.npz", **z)
        return f"{int(z['count'].sum()) / 1e6:.1f} M returns from {src['lidar']}"

    def job_ring4():
        put("ring4_dem.npy", dem10(e0, n0, 4096, 8))
        z, src["ring4"] = naip(e0, n0, 4096, 2, years)
        if year:
            t, src["ring4_trees"] = naip(e0, n0, 4096, 2)
            put("ring4_trees.npy", np.nan_to_num(t).clip(0, 255).astype("u1"))
        put("ring4_rgb.npy", np.nan_to_num(z).clip(0, 255).astype("u1"))
        return f"{int(np.isnan(z[0]).sum())} empty"

    def job_ring32():
        put("ring32_dem.npy", dem10(e0, n0, 32768, 64))
        z, src["ring32"] = sentinel(e0, n0, 32768, 16)
        put("ring32_rgb.npy", np.nan_to_num(z).clip(0, 255).astype("u1"))
        return f"{int(np.isnan(z[0]).sum())} empty"

    def job_osm():
        z = osm(e0, n0, a.size)
        (d / "osm.json").write_text(json.dumps(z))
        return f"{len(z['features'])} features"

    jobs = {"dem1": (job_dem1, "dem1.npy"), "naip": (job_naip, "naip.npy"), "lidar": (job_lidar, "points.npz"),
            "ring4": (job_ring4, "ring4_rgb.npy"), "ring32": (job_ring32, "ring32_rgb.npy"), "osm": (job_osm, "osm.json")}
    todo = [k for k, (_, f) in jobs.items() if (not a.only or k in a.only) and not (d / f).exists()]
    failed = []

    def run(k):
        t = time.time()
        try:
            print(f"{a.id} {k}: {jobs[k][0]()} ({time.time() - t:.0f} s)", flush=True)
        except Exception as err:  # keep the other downloads; report at the end
            failed.append(k)
            print(f"{a.id} {k}: FAILED {err!r}", flush=True)

    pmap(run, todo, 6)
    save_json(d / "site.json", site)
    if failed:
        raise SystemExit(f"{a.id}: rerun for {', '.join(failed)}")


if __name__ == "__main__":
    main()
