"""Asphalt on the park's roads (`asphalt: true`).

The aerial photo shows a road pale and streaked, and the map draws it up to 6 m beside its bed. A hole that is about a
road lays it itself: the line of the map moves onto the bed that the survey shows, and gets asphalt, worn tracks,
painted lines and a shoulder of gravel."""
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd
from scipy.spatial import cKDTree

from derive import COVER, PAVED

HALF = {"secondary": 3.7, "primary": 3.7, "tertiary": 3.4}  # others are service roads
SHOULDER = 1.4
ASPHALT = np.array([97.0, 96.0, 95.0])
YELLOW, WHITE = np.array([196.0, 150.0, 62.0]), np.array([205.0, 203.0, 198.0])
GRAVEL = np.array([158.0, 147.0, 128.0])

smooth = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))


def even(line, step):
    p = np.asarray(line, "f8")
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    t = np.arange(0, s[-1], step)
    return np.c_[np.interp(t, s, p[:, 0]), np.interp(t, s, p[:, 1])]


def bed(line, dem, half):
    """The same line on the flattest strip beside it: a road is level from kerb to kerb, the slopes it was cut from are not."""
    p = even(line, 2.0)
    m = dem.shape[0] // 2
    p = p[(np.abs(p) < m - 10).all(1)]
    if len(p) < 6:
        return p
    d = np.gradient(nd.gaussian_filter1d(p, 2, axis=0), axis=0)
    d /= np.hypot(*d.T)[:, None] + 1e-9
    side = np.c_[-d[:, 1], d[:, 0]]
    off = np.arange(-7, 7.01, 0.5)
    across = np.arange(-half, half + 0.01, 0.5)
    at = p[:, None, None] + side[:, None, None] * (off[None, :, None] + across[None, None])[..., None]
    h = nd.map_coordinates(dem, [at[..., 1] + m, at[..., 0] + m], order=1, mode="nearest")
    cost = np.abs(h - np.median(h, -1, keepdims=True)).mean(-1)
    cost = nd.gaussian_filter1d(cost, 3, axis=0) + 0.004 * np.abs(off)
    move = nd.gaussian_filter1d(nd.median_filter(off[cost.argmin(1)], 9, mode="nearest"), 4, mode="nearest")
    return p + side * move[:, None]


def chains(lines):
    """Ways that meet end to end as one line, so that a road does not jump where the map cuts it."""
    rest = [[tuple(p) for p in l] for l in lines]
    out = []
    while rest:
        line = rest.pop()
        joined = True
        while joined:
            joined = False
            for k in rest:
                for part in (k, k[::-1]):
                    if part[0] == line[-1]:
                        line = line + part[1:]
                    elif part[-1] == line[0]:
                        line = part[:-1] + line
                    else:
                        continue
                    rest.remove(k)
                    joined = True
                    break
                if joined:
                    break
        out.append(line)
    return out


def lay(q, dem, features, landmarks):
    """Paint photo and cover (0.5 m cells). Where a viaduct carries the road, the ground below it keeps its slope."""
    n = q["cover"].shape[0]
    m = n / 4
    spans = [even(k["line"], 0.5) for k in landmarks if k["model"] == "viaduct"]
    img, cover = q["ground"].astype("f4"), q["cover"]
    old = cover == COVER["paved"]
    lots = Image.new("L", (n, n))
    for f in features:
        if f["tags"].get("amenity") == "parking" and f["geom"] == "area":
            ImageDraw.Draw(lots).polygon([((x + m) * 2, (y + m) * 2) for x, y in f["pts"]], fill=1)
    new = np.asarray(lots) > 0
    rng = np.random.default_rng(11)
    grain = nd.gaussian_filter(rng.normal(size=(n, n)), 6)
    grain = grain / grain.std() * 3 + rng.normal(0, 1.6, (n, n))
    roads = {}
    for f in features:
        if f["geom"] == "line" and f["tags"].get("highway") in PAVED:
            roads.setdefault(HALF.get(f["tags"]["highway"], 2.8), []).append(f["pts"])
    where = lambda lo, hi: np.s_[max(lo[1], 0) : max(hi[1], 0), max(lo[0], 0) : max(hi[0], 0)]
    jobs = []
    for half, ways in sorted(roads.items()):  # the main road lies over what joins it
        for line in chains(ways):
            line = bed(line, dem, half)
            for s in spans:  # the deck has its own road, and the shelf of the slope under it is none
                line = line[(cKDTree(s).query(line)[0] > 4) & (cKDTree(s[30:-30]).query(line)[0] > 12)]
            if len(line) < 6:
                continue
            step = np.hypot(*np.diff(line, axis=0).T)
            fine = np.vstack([even(part, 0.2) for part in np.split(line, np.nonzero(step > 6)[0] + 1) if len(part) > 1])
            r = 14
            box = where(np.floor((fine.min(0) - r + m) * 2).astype(int), np.ceil((fine.max(0) + r + m) * 2).astype(int))
            yy, xx = np.mgrid[box[0].start : min(box[0].stop, n), box[1].start : min(box[1].stop, n)]
            cells = np.c_[xx.ravel() + 0.5, yy.ravel() + 0.5] / 2 - m
            d = np.minimum(cKDTree(fine).query(cells, distance_upper_bound=r)[0], r).reshape(xx.shape)
            for s in spans:
                d[(cKDTree(s).query(cells)[0] < 6.4).reshape(xx.shape)] = r
            jobs.append((box, d, half))
            # Pullouts that nobody mapped: the photo is as grey there as on the road, and it joins it.
            v = nd.uniform_filter(q["ground"][box].astype("f4"), (5, 5, 1))
            grey = (np.ptp(v, axis=-1) < 24) & (np.abs(v.mean(-1) - np.median(v.mean(-1)[d < 1.5])) < 22) & (d < r)
            lab, k = nd.label(nd.binary_opening(grey, iterations=3) | (d < half))
            touch = np.unique(lab[d < half])
            new[box] |= np.isin(lab, touch[touch > 0])
    tarred = nd.gaussian_filter(new.astype("f4"), 0.7)[..., None]
    img = img * (1 - tarred) + (ASPHALT * 1.12 + grain[..., None]) * tarred
    for box, d, half in jobs:
        cut = lambda a, b: np.clip((np.minimum(d + 0.25, b) - np.maximum(d - 0.25, a)) / 0.5, 0, 1)[..., None]
        tone = ASPHALT * (1 + 0.09 * np.exp(-(((d - 1.75) / 0.6) ** 2)))[..., None] + grain[box][..., None]
        if half > 3:
            tone = tone + (YELLOW - tone) * cut(0.05, 0.22) * 0.8
            tone = tone + (WHITE - tone) * cut(half - 0.35, half - 0.24) * 0.8
        edge = np.clip((half - d) / 0.5 + 0.5, 0, 1)[..., None]
        verge = smooth(half + SHOULDER, half + 0.3, d + grain[box] * 0.09)[..., None] * 0.7 * (1 - tarred[box])
        under = img[box] * (1 - verge) + (GRAVEL + grain[box][..., None] * 2) * verge
        img[box] = under * (1 - edge) + tone * edge
        new[box] |= d < half
    q["ground"] = img.clip(0, 255).astype("u1")
    q["cover"] = np.where(new, COVER["paved"], np.where(old, COVER["gravel"], cover))
