"""Shared helpers for the Yellowstone geodata pipeline.

Frame: every hole is a square in UTM 12N (EPSG:26912, metres). Rasters are north-up,
row 0 = north. The game's local frame is x = east, y = up, z = south, origin at the
square's centre, so  x = E - E0  and  z = N0 - N.
"""
from __future__ import annotations

import json
import math
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import rasterio
import requests
from pyproj import Transformer
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT

ROOT = Path(__file__).resolve().parents[2]
CACHE = Path(os.environ.get("YGOLF_CACHE", ROOT / ".cache" / "geo"))
UTM = 26912
TO_UTM = Transformer.from_crs(4326, UTM, always_xy=True)
TO_LL = Transformer.from_crs(UTM, 4326, always_xy=True)

os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
os.environ.setdefault("CPL_VSIL_CURL_ALLOWED_EXTENSIONS", ".tif")
os.environ.setdefault("GDAL_HTTP_MAX_RETRY", "4")
os.environ.setdefault("GDAL_HTTP_RETRY_DELAY", "1")

_s = requests.Session()
_s.mount("https://", requests.adapters.HTTPAdapter(pool_maxsize=32))
_s.headers["User-Agent"] = "geodata-pipeline/1.0"


def get(url: str, tries: int = 5, timeout: int = 45, **kw) -> requests.Response | None:
    """GET with backoff. None for a missing object, raises once the retries run out."""
    last: object = None
    for k in range(tries):
        try:
            r = _s.get(url, timeout=timeout, **kw)
            if r.ok:
                return r
            if r.status_code in (403, 404):
                return None
            last = r.status_code
        except requests.RequestException as e:
            last = e
        time.sleep(1.5**k)
    raise RuntimeError(f"GET failed after {tries} tries ({last}): {url.split('?')[0]}")


def post(url: str, tries: int = 5, timeout: int = 60, **kw) -> requests.Response:
    last: object = None
    for k in range(tries):
        try:
            r = _s.post(url, timeout=timeout, **kw)
            if r.ok:
                return r
            last = r.status_code
        except requests.RequestException as e:
            last = e
        time.sleep(1.5**k)
    raise RuntimeError(f"POST failed after {tries} tries ({last}): {url}")


def mosaic(urls: list[str], e0: float, n0: float, size: float, res: float, bands: list[int],
           resampling: Resampling = Resampling.cubic, nodata: float | None = None) -> np.ndarray:
    """Resample `urls` (first one wins, later ones fill holes) to a centred square grid.

    Returns float32 (bands, n, n) with NaN where nothing covers the pixel.
    """
    n = int(round(size / res))
    tr = from_origin(e0 - size / 2, n0 + size / 2, res, res)
    out = np.full((len(bands), n, n), np.nan, "f4")
    for u in urls:
        if not np.isnan(out[0]).any():
            break
        with rasterio.open("/vsicurl/" + u) as src:
            nd = nodata if nodata is not None else src.nodata
            with WarpedVRT(src, crs=UTM, transform=tr, width=n, height=n, resampling=resampling,
                           nodata=nd, add_alpha=nd is None) as v:
                a = v.read(bands).astype("f4")
                ok = v.read(v.count) > 0 if nd is None else a[0] != nd
        hole = np.isnan(out[0]) & ok
        out[:, hole] = a[:, hole]
    return out


def survey(hole: str) -> dict:
    """How to read the surveys at one hole: the "survey" part of its design, if there is one yet.

    photo  year of the aerial photo, where the newest no longer matches the lidar (a river that has moved)
    gain   brightness factor for that photo
    river  "photo" finds unmapped water in the photo, "snap" moves a mapped river onto its bed
    warp   [[x, z, x, z], ...]: points on the ground and where the photo shows them, where steam bent the picture
    """
    p = ROOT / "tools" / "geo" / "holes" / f"{hole}.json"
    return load_json(p).get("survey", {}) if p.exists() else {}


#: OpenStreetMap's slips, and names that no map should carry (None). Both the bake and the plates ask `proper`,
#: so a new download or a new bake cannot bring them back.
NAMES = {
    "Staem Vents": "Steam Vents", "Scissor Springs": "Scissors Springs", "BlueLemon": "Blue Lemon", "Pot O Gold": "Pot O' Gold",
    "Juniper street": "Juniper Street", "Barrack street": "Barrack Street",
    # The crater and the geyser in it, mapped one on the other under two names.
    "Giantess": "Giantess Geyser", "Dome": "Dome Geyser", "Turquoise Spring": "Turquoise Pool",
    "North Triplet": "North Triplet Geyser", "Three Crater": "Three Crater Spring", "Topaz": "Topaz Spring",
    "Viewpoint to the cascade": None,
}
SLUR = re.compile(r"chinam[ae]n|squaw|negro|papoose|redskin|\bjap\b", re.I)


def proper(name: str | None) -> str | None:
    """A name as it may stand on a map: slips put right, slurs gone. The place itself stays, without a name."""
    name = (name or "").strip()
    return None if not name or SLUR.search(name) else NAMES.get(name, name)


def local(lon: float, lat: float, site: dict) -> tuple[float, float]:
    e, n = TO_UTM.transform(lon, lat)
    return e - site["e0"], site["n0"] - n


def load_json(p: Path) -> dict:
    return json.loads(Path(p).read_text())


def save_json(p: Path, d: object) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(d, indent=1, ensure_ascii=False) + "\n")


def pmap(fn, items, n=12):
    with ThreadPoolExecutor(n) as ex:
        return list(ex.map(fn, items))
