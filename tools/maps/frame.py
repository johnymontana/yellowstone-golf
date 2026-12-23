"""Frames of the park map. Web Mercator (EPSG:3857), as in the official map, so north is straight up and
longitude and latitude turn into pixels with one line of code in the browser."""
from __future__ import annotations

import math
import sys
from dataclasses import dataclass
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "geo"))
from common import CACHE  # noqa: E402

PARK = CACHE / "_park"
R = 6378137.0


@dataclass(frozen=True)
class Frame:
    x0: float  # west edge, EPSG:3857 metres
    y0: float  # north edge
    px: float  # metres per pixel
    w: int
    h: int

    def pix(self, x, y):
        return (x - self.x0) / self.px, (self.y0 - y) / self.px

    def lonlat(self, lon, lat):
        return self.pix(R * math.radians(lon), R * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)))


#: The sheet: the park with its gateway towns, 182 km of Mercator metres square, about 32 m of ground per pixel.
MAIN = Frame(x0=-12391000.0, y0=5653200.0, px=44.5, w=4096, h=4096)
#: The country around it, for wide windows, five times coarser.
FAR = Frame(x0=-12520150.0, y0=5692200.0, px=222.5, w=1980, h=1170)
