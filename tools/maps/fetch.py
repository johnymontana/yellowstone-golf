#!/usr/bin/env python3
"""Stage 1 of the park map: download everything into the cache (nothing is written to the repo).

  YGOLF_CACHE=... python tools/maps/fetch.py

Writes CACHE/_park/: nps.pdf (the official map, public domain: linework and label positions),
{main,far}_dem.npy (3DEP), {main,far}_lc24.npy and {main,far}_lc85.npy (Annual NLCD: today, and before
the 1988 fires), roads.json (USGS National Map, highways beyond the edge of the official map).
Each product is skipped when it already exists.
"""
from __future__ import annotations

import math
import time

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_bounds
from rasterio.vrt import WarpedVRT

from frame import FAR, MAIN, PARK, R, Frame
from common import get, save_json

PDF = "https://www.nps.gov/npgallery/GetAsset/dc30085e-3713-4a8f-856b-19ac1c566066/original.pdf"
DEM = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1/TIFF/current/{0}/USGS_1_{0}.tif"
NLCD = "https://data.source.coop/kylebarron/usgs-landcover/annual-nlcd/c1/v1/cu/mosaic/Annual_NLCD_LndCov_{}_CU_C1V1.tif"
ROADS = "https://carto.nationalmap.gov/arcgis/rest/services/transportation/MapServer/9/query"
LULC = "https://services1.arcgis.com/fBc8EJBxQRMcHlei/arcgis/rest/services/YELL_VEG_LAND_COVER/FeatureServer/0/query"


def dem(f: Frame):
    """3DEP 1 arc-second tiles, averaged from their overviews."""
    tr = from_bounds(f.x0, f.y0 - f.h * f.px, f.x0 + f.w * f.px, f.y0, f.w, f.h)
    lon = lambda x: math.degrees(x / R)
    lat = lambda y: math.degrees(2 * math.atan(math.exp(y / R)) - math.pi / 2)
    west, east = lon(f.x0), lon(f.x0 + f.w * f.px)
    south, north = lat(f.y0 - f.h * f.px), lat(f.y0)
    out = np.full((f.h, f.w), np.nan, "f4")

    def one(t):
        with rasterio.open("/vsicurl/" + DEM.format(t)) as s:
            with WarpedVRT(s, crs=3857, transform=tr, width=f.w, height=f.h, resampling=Resampling.average if f.px > 60 else Resampling.cubic,
                           nodata=-999999.0) as v:
                return v.read(1)

    tiles = [f"n{la:02d}w{-lo:03d}" for la in range(math.floor(south) + 1, math.floor(north) + 2) for lo in range(math.floor(west), math.floor(east) + 1)]
    for a in map(one, tiles):
        ok = np.isnan(out) & (a > 0) & (a < 9000)
        out[ok] = a[ok]
    return out


def nlcd(f: Frame, year: int):
    tr = from_bounds(f.x0, f.y0 - f.h * f.px, f.x0 + f.w * f.px, f.y0, f.w, f.h)
    with rasterio.open("/vsicurl/" + NLCD.format(year)) as s:
        with WarpedVRT(s, crs=3857, transform=tr, width=f.w, height=f.h, resampling=Resampling.nearest if f.px < 60 else Resampling.mode) as v:
            return v.read(1)


def cover70():
    """USGS land use and land cover of the 1970s, before the fires: whole polygons with drawn edges."""
    out, k = [], 0
    while True:
        r = get(LULC, timeout=120, params=dict(where="1=1", outFields="LUCODE", outSR=3857, maxAllowableOffset=12, geometryPrecision=0, f="geojson",
                                               orderByFields="OBJECTID", resultOffset=k, resultRecordCount=200)).json()["features"]
        out += [dict(code=f["properties"]["LUCODE"], geometry=f["geometry"]) for f in r if f["geometry"]]
        k += 200
        if len(r) < 200:
            return out


def roads():
    """Highways at 1:1,000,000, for the country beyond the edge of the official map."""
    b = f"{FAR.x0},{FAR.y0 - FAR.h * FAR.px},{FAR.x0 + FAR.w * FAR.px},{FAR.y0}"
    out, k = [], 0
    while True:
        r = get(ROADS, timeout=120, params=dict(where="1=1", geometry=b, geometryType="esriGeometryEnvelope", inSR=3857, outSR=3857, outFields="*",
                                                f="geojson", resultOffset=k, resultRecordCount=1000)).json()
        out += r["features"]
        k += 1000
        if len(r["features"]) < 1000:
            return out


def main():
    PARK.mkdir(parents=True, exist_ok=True)

    def put(name, fn):
        p = PARK / name
        if p.exists():
            return
        t = time.time()
        try:
            v = fn()
        except Exception as e:  # keep the other downloads; rerun for the rest
            print(name, "FAILED", repr(e)[:300], flush=True)
            return
        if name.endswith(".npy"):
            np.save(p, v)
        elif name.endswith(".json"):
            save_json(p, v)
        else:
            p.write_bytes(v)
        print(f"{name}: {getattr(v, 'shape', len(v))} ({time.time() - t:.0f} s)", flush=True)

    put("nps.pdf", lambda: get(PDF, timeout=200).content)
    put("far_dem.npy", lambda: dem(FAR))
    put("main_dem.npy", lambda: dem(MAIN))
    for k, f in (("far", FAR), ("main", MAIN)):
        for y in (2024, 1985):
            put(f"{k}_lc{y % 100}.npy", lambda: nlcd(f, y))
    put("cover70.json", cover70)
    put("roads.json", roads)


if __name__ == "__main__":
    main()
