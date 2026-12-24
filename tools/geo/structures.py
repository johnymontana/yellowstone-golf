"""Ground under things that stand on a hole: timber tee decks, a viaduct, pinnacles of rock.

The survey stays as it is below them. It is only cut where a deck would lie in it and where a pinnacle has a model
of its own, and takes the colour of the slope beside it where the photo shows the road of a viaduct."""
import math

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

DECK = 6.0, 4.6  # width and length of the turf on a deck, unless the design says otherwise
BOARDS = 0.5  # round the turf, as in src/course/decks.ts
CLEAR = 0.4  # joists and boards need this much room below the turf


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def size(t):
    """Width and length of a tee, metres."""
    w, l = DECK if t.get("deck") else (7, 10)
    return t.get("w", w), t.get("l", l)


def outline(t):
    """Corners of the turf of a tee."""
    x, y = t["at"]
    w, l = size(t)
    r = math.radians(t["yaw"])
    return [(x + u * math.sin(r) + v * math.cos(r), y - u * math.cos(r) + v * math.sin(r)) for u, v in ((-l / 2, -w / 2), (l / 2, -w / 2), (l / 2, w / 2), (-l / 2, w / 2))]


def decks(z, ground, tees, X, Z):
    """Give every deck its level, and take away the ground that would come through it.

    Level: `elev`, or `lift` above the mean of the ground below, but never lower than a hand above its highest part."""
    for t in tees:
        x, y = t["at"]
        w, l = size(t)
        a = math.radians(t["yaw"])
        u = np.abs((X - x) * math.sin(a) - (Z - y) * math.cos(a)) - l / 2 - BOARDS
        v = np.abs((X - x) * math.cos(a) + (Z - y) * math.sin(a)) - w / 2 - BOARDS
        out = np.hypot(np.maximum(u, 0), np.maximum(v, 0))
        under = ground[out <= 0.5]
        t["level"] = round(float(t["elev"] if "elev" in t else max(under.mean() + t.get("lift", 0.35), np.percentile(under, 95) + 0.1)), 3)
        z = np.minimum(z, t["level"] - CLEAR + np.maximum(out - 0.7, 0) * 1.2)
    return z


def below(line, half, X, Z):
    """Cells that lie within `half` metres of a line."""
    best = np.full(X.shape, 1e9)
    for (ax, az), (bx, bz) in zip(line, line[1:]):
        dx, dz = bx - ax, bz - az
        k = np.clip(((X - ax) * dx + (Z - az) * dz) / (dx * dx + dz * dz), 0, 1)
        best = np.minimum(best, np.hypot(X - ax - k * dx, Z - az - k * dz))
    return best < half


def taken(landmarks, X, Z):
    """Where no tree can stand, because rock or a road is there. The laser took some pinnacles for trees."""
    m = np.zeros(X.shape, bool)
    for k in landmarks:
        m |= below(k["line"], 6.5, X, Z) if k["model"] == "viaduct" else np.hypot(X - k["at"][0], Z - k["at"][1]) < 1.3 * k["radius"]
    return m


def mend(q, landmarks):
    """Under a viaduct photo and cover (0.5 m cells) show its road: put the slope beside it there, shuffled so that no streaks run in."""
    for k in landmarks:
        if k["model"] != "viaduct":
            continue
        n = q["cover"].shape[0]
        zz, xx = (np.mgrid[0:n, 0:n] + 0.5) / 2 - n / 4
        m = below(k["line"], 6.6, xx, zz)
        near = nd.distance_transform_edt(m, return_distances=False, return_indices=True)
        rng = np.random.default_rng(7)
        wander = [nd.gaussian_filter(rng.normal(size=(n, n)), 5) for _ in range(2)]
        src = []
        for i, w in enumerate(wander):
            out = near[i] - np.mgrid[0:n, 0:n][i]  # on past the edge, as far again as it is away
            src.append((near[i] + np.sign(out) * 3 + out * 0.6 + w / w.std() * 7).round().astype(int).clip(0, n - 1))
        # The noise may lead back under the deck: there the nearest cell outside has to do.
        back = m[src[0], src[1]]
        src = [np.where(back, near[i], src[i]) for i in (0, 1)]
        for f in ("ground", "cover"):
            q[f][m] = q[f][src[0][m], src[1][m]]


def cobbles(q, creek):
    """The photo of a creek lies some metres beside the creek of the laser, white and blue on what is a bank now: its
    stones stay there, its foam becomes dry gravel."""
    f = q["ground"].astype("f4")
    lum = f.mean(-1)
    pale = (f[..., 2] > 0.84 * f[..., 0]) & (lum > 90)
    w = np.clip(nd.gaussian_filter(nd.binary_dilation(pale, iterations=2).astype("f4"), 1.2) * 1.4, 0, 1)
    w *= smooth(16, 11, nd.distance_transform_edt(~creek) / 2)
    dry = np.clip(118 + (lum - 140) * 0.42, 66, 165)[..., None] / 128 * np.array([142, 131, 112], "f4")
    q["ground"] = (f + (dry - f) * w[..., None]).round().astype("u1")


def stumps(z, landmarks, top, X, Z):
    """Pinnacles with a model: 1 m posts turn them into cones. Take the cone away down to the foot of the model, whose
    tip then stands where the highest echo of the laser came from."""
    half = (z.shape[0] - 1) / 2
    for k in landmarks:
        if not k["model"].startswith("spire"):
            continue
        x, y = k["at"]
        i, j = int((y + half) * 2), int((x + half) * 2)
        tip = k["top"] if "top" in k else float(np.nanpercentile(top[i - 3 : i + 4, j - 3 : j + 4], 96))
        foot = tip - k["height"]
        out = np.hypot(X - x, Z - y) / k["radius"]
        z = np.where(out < 1.15, np.minimum(z, foot + 2.5 * np.clip(out - 0.5, 0, None) / 0.65 * np.clip(z - foot, 0, 4) / 2.5), z)
    return z


def near_line(p, lines):
    """Distance from a point to the nearest of some lines, and the direction of that line there."""
    best = (1e9, (1.0, 0.0))
    for line in lines:
        for a, b in zip(line, line[1:]):
            dx, dz = b[0] - a[0], b[1] - a[1]
            l2 = dx * dx + dz * dz
            if l2 < 1e-6:
                continue
            k = min(max(((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2, 0), 1)
            d = math.hypot(p[0] - a[0] - k * dx, p[1] - a[1] - k * dz)
            if d < best[0]:
                best = (d, (dx / math.sqrt(l2), dz / math.sqrt(l2)))
    return best


def seats(features, half):
    """Benches of the map as lines. One mapped as a point stands along the path beside it."""
    ways = [f["pts"] for f in features if f["geom"] == "line" and f["tags"].get("highway")]
    out = []
    for f in features:
        p = f["pts"]
        if f["tags"].get("amenity") != "bench" or max(abs(c) for q in p for c in q) > half - 4:
            continue
        if f["geom"] == "point":
            u = near_line(p[0], ways)[1]
            p = [(p[0][0] - 0.9 * u[0], p[0][1] - 0.9 * u[1]), (p[0][0] + 0.9 * u[0], p[0][1] + 0.9 * u[1])]
        out.append([[round(float(c), 2) for c in q] for q in p])
    return out


def is_platform(f):
    """The boardwalk round Old Faithful is mapped twice: as lines, and as the outline of its boards."""
    return f["geom"] != "point" and f["tags"].get("area") == "yes" and f["tags"].get("surface") == "wood" and len(f["pts"]) > 3


def platforms(features, walks, measured=()):
    """Takes the walks that lie on a mapped platform out of `walks` and gives them the width it has there.
    `measured`: lines of the design, with their width."""
    out = [dict(k) for k in measured]
    # The map can be metres off at a cliff: lines read from the survey take the place of those beside them.
    if measured:
        walks[:] = [w for w in walks if np.mean([near_line(p, [k["line"] for k in measured])[0] < 12 for p in w]) < 0.5]
    for f in filter(is_platform, features):
        edge = np.array(f["pts"], float)
        x, z = edge.min(0) - 2
        w, h = (edge.max(0) - edge.min(0) + 4).astype(int) * 4
        im = Image.new("L", (int(w), int(h)))
        ImageDraw.Draw(im).polygon([((a - x) * 4, (b - z) * 4) for a, b in edge], fill=1)
        room = nd.distance_transform_edt(np.asarray(im)) / 4
        for line in list(walks):
            p = [(a[0] + (b[0] - a[0]) * k / 8, a[1] + (b[1] - a[1]) * k / 8) for a, b in zip(line, line[1:]) for k in range(8)]
            r = [room[j, i] if 0 <= (i := int((q[0] - x) * 4)) < w and 0 <= (j := int((q[1] - z) * 4)) < h else 0 for q in p]
            if np.mean(np.array(r) > 0.3) > 0.8:
                walks.remove(line)
                out.append(dict(line=line, half=round(float(np.median(r)), 2)))
    return out
