#!/usr/bin/env python3
"""Seven pieces of cliff and debris, seen from the front, for the walls of canyons and mountains -> public/textures/rock-*.webp.

    python tools/textures/rock.py CACHE [--look DIR] [sheet ...]     DIR also gets each sheet lit from the side, to judge it by eye

The survey knows a wall to a metre and the photograph saw it from above. What is missing between a metre and a hand's
width comes from photographs of these very walls that the National Park Service gave to the public, sewn into tiles
(sew.py), and from CC0 scans of cliffs laid over forms that are made up here. Up is up, and every tile closes on itself:
  rock-<size>-<sheet>-tone.webp  colour / its mean, halved, with the dark of cracks and hollows in it
  rock-<size>-<sheet>-form.webp  normal x, normal y (OpenGL: right and up), height
CACHE keeps the pictures. Metres a tile and the depth of each relief are printed; src/render/rock.ts holds them as well.
"""
import io
import json
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import binary_dilation, gaussian_filter, map_coordinates

from fx import spectrum
from sew import level, path, relief, sew

OUT = Path(__file__).resolve().parents[2] / "public/textures"
COMMONS = "https://upload.wikimedia.org/wikipedia/commons/thumb/"
# National Park Service, public domain.
PHOTOS = {
    # Absaroka volcanic rock near Tower Fall. NPS / Diane Renkin.
    "breccia": "https://npgallery.nps.gov/GetAsset/c4f35484-f199-4b56-b0ed-1657b00bb95e/original.jpg",
    # Columnar basalt north of Tower Fall.
    "columns": COMMONS + "6/63/Columnar_basalt_%2827672013955%29.jpg/3840px-Columnar_basalt_%2827672013955%29.jpg",
    # Calcite Springs from the east side of the Yellowstone River.
    "calcite": COMMONS + "8/8a/Calcite_Springs_viewed_from_the_east_side_of_the_Yellowstone_River_%2850015951258%29.jpg/3840px-Calcite_Springs_viewed_from_the_east_side_of_the_Yellowstone_River_%2850015951258%29.jpg",
}
N = 1024
# Poly Haven, all CC0. Only their relief, their occlusion and their colour are used.
SCANS = {"marble_cliff_02": 6.8, "marble_cliff_03": 5.7, "marble_cliff_04": 12.7, "marble_cliff_06": 8.1, "cliff_side": 1.8, "rock_face_03": 2.7}  # metres


linear = lambda c: np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).astype("f4")


def get(u, cache, name):
    p = cache / name
    if not p.exists():
        cache.mkdir(parents=True, exist_ok=True)
        p.write_bytes(urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "asset-pipeline/1.0"}), timeout=120).read())
    return p.read_bytes()


def scan(i, cache):
    f = json.loads(get(f"https://api.polyhaven.com/files/{i}", cache, f"{i}.json"))
    pick = lambda *names: next(f[n]["1k"]["jpg"]["url"] for n in names if n in f)
    read = lambda u, m: np.asarray(Image.open(io.BytesIO(get(u, cache, u.split("/")[-1]))).convert(m).resize((N, N), Image.LANCZOS), "f4") / 255
    c, h, a = linear(read(pick("Diffuse", "diffuse", "col_01"), "RGB")), read(pick("Displacement"), "L"), read(pick("AO"), "L")
    lo, hi = np.percentile(h, [1, 99])
    return dict(tone=c / c.mean((0, 1)), high=np.clip((h - lo) / (hi - lo), 0, 1) - 0.5, open=a, metres=SCANS[i])


def photo(name, cache, inside, outside=(), green=None, turn=0, box=None):
    """Linear colour of a photograph and where it may be cut: inside the polygons `inside`, outside `outside`, off the
    plants. `turn`: degrees it is turned to the left, so that the slope runs down the picture."""
    im = Image.open(io.BytesIO(get(PHOTOS[name], cache, f"{name}.jpg"))).convert("RGB")
    m = Image.new("L", im.size)
    for ps, v in ((inside, 255), (outside, 0)):
        for p in ps:
            ImageDraw.Draw(m).polygon(p, fill=v)
    if turn:
        im, m = im.rotate(turn, Image.BICUBIC, expand=True), m.rotate(turn, expand=True)
    x0, y0, x1, y1 = m.getbbox()
    c, clean = linear(np.asarray(im.crop((x0, y0, x1, y1)), "f4") / 255), np.asarray(m.crop((x0, y0, x1, y1))) > 250
    leaf = gaussian_filter(c[..., 1] / np.maximum(c[..., 0], 0.02), 5)
    if green:
        clean &= ~binary_dilation(leaf > green, iterations=8)
    # Moss and small plants lose their colour and stay as shade.
    c[..., 1] = np.minimum(c[..., 1], c[..., [0, 2]].max(-1))
    return c, clean


def repeat(v, k, shift=(0, 0), flip=False):
    """A tile laid `k` times across, smaller, moved, and mirrored so that the same crack is not met twice."""
    v = v[:, ::-1] if flip else v
    at = [((np.arange(N) * k + shift[c] * N) % N).astype(int) for c in (0, 1)]
    return gaussian_filter(v, (k * 0.4, k * 0.4) + (0,) * (v.ndim - 2), mode="wrap")[np.ix_(*at)]


step = lambda a, b, v: (lambda t: t * t * (3 - 2 * t))(np.clip((v - a) / (b - a), 0, 1))
wrap = lambda d, t: (d + t / 2) % t - t / 2
Y, X = np.mgrid[0:N, 0:N] / N


def noise(rng, slope, lo, hi, stretch=(1, 1)):
    """`stretch` (down, across): larger numbers make longer patches."""
    return spectrum((N, N), slope, lo, hi, rng, stretch).astype("f4")


def moved(v, dx=0, dy=0):
    return map_coordinates(v, [(Y * N + dy * N) % N, (X * N + dx * N) % N], order=1, mode="grid-wrap")


def columns(s, cache):
    """Basalt that shrank as it cooled. The band is cut out along its top and foot, and two stretches of it stand on one another."""
    T, wide, high = 18.0, 1440, 640
    c, _ = photo("columns", cache, [[(0, 780), (3840, 780), (3840, 1560), (0, 1560)]])
    x = np.arange(c.shape[1])
    top = np.interp(x, [0, 700, 1500, 2400, 3840], [145, 78, 58, 95, 75])
    foot = np.interp(x, [0, 700, 1500, 2300, 2700, 3300, 3840], [595, 680, 715, 728, 705, 660, 620])
    # Young firs stand before the foot of its left part.
    foot = np.where(x < 2230, top + (foot - top) * 0.85, foot)
    at = [top + (foot - top) * np.linspace(0, 1, high)[:, None], np.broadcast_to(x.astype("f8"), (high, len(x)))]
    c = np.stack([map_coordinates(c[..., k], at, order=1) for k in range(3)], -1)
    clean = np.ones(c.shape[:2], bool)
    # Columns of one tone: whole bays of another would be met again and again.
    v = np.log(level(c, clean, 190, 0.6) + 0.015)
    lap, rows = 96, []
    for first in (2290, 640):
        # A stretch that begins and ends at a gap: the seam finds it.
        a = v[:, first : first + wide + lap].copy()
        cut = path(gaussian_filter(((a[:, :lap] - a[:, -lap:]) ** 2).sum(-1), 1.2))[:, None]
        m = np.clip((np.arange(lap) - cut) / 3 + 0.5, 0, 1)[..., None]
        a[:, :lap] = a[:, -lap:] * (1 - m) + a[:, :lap] * m
        rows.append(np.roll(a[:, :wide], 517 * len(rows), 1))
    t = np.concatenate(rows)
    t = np.stack([np.asarray(Image.fromarray(t[..., k]).resize((N, N), Image.LANCZOS)) for k in range(3)], -1)
    tone = np.exp(t) - 0.015
    # The sun stood to the right and high.
    return 0.17 * relief(tone, T, (0.75, 0.65)), tone, T, 0.3


def pillars(rng, T, size, open_):
    """Upright cells about `size` metres (wide, high): how open the joint between two is, by `open_` tenths of a metre, and how
    far each stands out."""
    cols, rows = round(T / size[0]), round(T / size[1])
    u = X * cols + (0.24 * noise(rng, 2.0, 1, 8, (1.4, 0.6)) + 0.03 * noise(rng, 1.4, 8, 60)) * 1.0
    v = Y * rows + 0.16 * noise(rng, 2.0, 1, 8)
    px, py = rng.uniform(0.15, 0.85, (rows, cols)), rng.uniform(0, 1, (rows, cols))
    out = rng.uniform(-0.5, 0.5, (rows, cols))
    one, two, high = np.full((N, N), 9.0), np.full((N, N), 9.0), np.zeros((N, N))
    side, other = np.zeros((N, N)), np.zeros((N, N))
    ju, jv = np.floor(u).astype(int), np.floor(v).astype(int)
    for dy in range(-2, 3):
        for dx in range(-2, 3):
            i, j = ju + dx, jv + dy
            d = np.hypot(i + px[j % rows, i % cols] - u, (j + py[j % rows, i % cols] - v) * 1.15)
            near = d < one
            x = i + px[j % rows, i % cols] - u
            other = np.where(near, side, np.where(d < two, x, other))
            side = np.where(near, x, side)
            two = np.where(near, one, np.minimum(two, d))
            high = np.where(near, out[j % rows, i % cols], high)
            one = np.where(near, d, one)
    # Metres from the joint. One between two that stand on each other is shut.
    d = (two - one) * size[0] / 2
    w = 0.1 * open_
    return np.exp(-((d / w) ** 1.5)) * step(0.25, 0.75, np.abs(side - other)), (1 - np.exp(-d / (0.16 * size[0]))) * (1 + 0.5 * high) + 0.25 * high


def breccia(s, cache):
    """Rubble of old volcanoes, set hard: knobs and pits in a grey-brown paste, a few deep joints, pale and blue-green beds."""
    rng, T = np.random.default_rng(3), 32.0
    at = lambda *p: [(300 + 2 * x, 600 + 2 * y) for x, y in p]
    c, clean = photo(
        "breccia",
        cache,
        [
            at((225, 320), (400, 330), (430, 300), (600, 330), (780, 360), (795, 740), (690, 740), (640, 640), (610, 700), (490, 690), (440, 780), (235, 730)),
            at((380, 1100), (560, 1090), (720, 1080), (870, 1060), (1165, 1010), (1160, 1230), (1060, 1330), (860, 1420), (860, 1530), (300, 1540), (300, 1420)),
            at((830, 180), (1090, 240), (1100, 420), (1060, 690), (940, 740), (900, 560), (830, 400)),
            at((460, 720), (620, 700), (720, 860), (720, 1020), (560, 1040), (380, 1040), (400, 900)),
            at((1180, 400), (1290, 360), (1290, 900), (1180, 960)),
        ],
        green=1.12,
    )
    # Haze has made it pale and blue.
    v = np.log(level(c, clean, 150, 0.85) + 0.02)
    v = (v - v[clean].mean(0)) * 1.75
    grey = v.mean(-1, keepdims=True)
    v = grey + (v - grey) * 0.6
    tone = np.exp(sew(v, clean, N, 340, 100, rng))
    h = 0.12 * relief(tone, T, (0.5, 0.8))
    # Upright pillars a few metres wide, rounded, with deep joints between them that open here and are shut there.
    gap, bulge = pillars(rng, T, (4.6, 13.0), 0.9)
    gap = gap * np.clip(0.45 + 0.6 * noise(rng, 1.8, 1, 9, (0.7, 1)), 0, 1)
    small, _ = pillars(rng, T, (2.0, 5.0), 0.5)
    small = small * np.clip(0.9 * noise(rng, 1.8, 2, 12, (0.7, 1)) - 0.3, 0, 1)
    # Below a bed that is harder than the next the wall falls back.
    v = Y * T + 0.5 * noise(rng, 2.2, 1, 7, (0.5, 1))
    bed = np.interp(v % T, np.r_[0, np.sort(rng.uniform(1, T - 1, 11)), T], np.r_[0, rng.uniform(-0.2, 0.2, 11), 0])
    h += bed + 0.9 * bulge - 0.5 * gap - 0.25 * small
    return h, tone * (1 - 0.8 * gap)[..., None] * (1 - 0.45 * small)[..., None], T, 0.7


def rhyolite(s, cache):
    """Lava cooked soft by hot water: broken outcrops, chalky ledges and ribs between chutes. No picture of the canyon was
    near enough, so broken marble stands in for its stones."""
    rng, T = np.random.default_rng(8), 40.0
    # Scans side by side at their true size, each a few times over so that a piece may cross their edges.
    parts, side = [], 860
    for name, k in (("marble_cliff_02", 1.0), ("marble_cliff_04", 1.0), ("marble_cliff_06", 1.0), ("marble_cliff_03", 1.0)):
        a = s[name]
        size = round(a["metres"] * k * N / T)
        lay = lambda v: np.asarray(Image.fromarray(v.astype("f4")).resize((size, size), Image.BOX))
        v = np.log(np.dstack([lay(a["tone"][..., c]) for c in range(3)]) * lay(a["open"])[..., None] ** 0.7 + 0.02)
        v = np.dstack([v - v.mean((0, 1)), lay(a["high"]) * 1.2])
        parts.append(np.tile(v, (side // size + 1, side // size + 1, 1))[:side, :side])
    v = np.concatenate([np.concatenate(parts[:2], 1), np.concatenate(parts[2:], 1)])
    clean = np.ones(v.shape[:2], bool)
    clean[side - 1 : side + 1], clean[:, side - 1 : side + 1] = False, False
    v = sew(v, clean, N, 230, 66, rng, tries=260)
    # Their own colour is not the canyon's: a third of it is enough to tell one stone from the next.
    grey = v[..., :3].mean(-1, keepdims=True)
    fine, high = np.exp(grey * 1.0 + (v[..., :3] - grey) * 0.35), v[..., 3]
    # Outcrops stand out of their own crumbs, taller than wide; their edges break where the stone does.
    big = noise(rng, 2.0, 1, 24, (1.7, 0.8))
    out = step(-0.35, 0.35, big + 0.3 * noise(rng, 1.4, 6, 60, (1.6, 0.8)) + 1.5 * high)
    gap, bulge = pillars(rng, T, (3.4, 8.0), 1.0)
    h = 1.1 * np.clip(big + 0.4, -0.6, 1.8) + 0.8 * bulge * out - 0.4 * gap * out
    tone = np.exp(np.log(fine) * (0.4 + 0.75 * out)[..., None]) * (1 - 0.7 * gap * out)[..., None]
    # Chutes are filled with pale crumbs.
    crumbs = 1.16 + 0.05 * noise(rng, 0.6, 60, 400)
    tone = tone * out[..., None] + (crumbs * (0.75 + 0.25 * fine.mean(-1)))[..., None] * (1 - out)[..., None]
    return h + 1.1 * high * (0.12 + 0.88 * out), tone, T, 0.9


def scree(s, cache):
    """Sand and stones at rest on a slope, as below the lava of Overhanging Cliff."""
    rng, T = np.random.default_rng(5), 14.0
    c, clean = photo(
        "columns",
        cache,
        [
            [(560, 1540), (930, 1540), (1000, 1700), (900, 2000), (880, 2540), (620, 2540), (560, 2000)],
            [(1500, 1560), (1980, 1580), (2000, 1760), (1900, 2000), (1650, 1640), (1500, 1620)],
            [(2480, 1600), (3160, 1580), (3300, 2000), (3100, 2250), (3000, 2250), (2650, 2000), (2480, 1960)],
            [(1600, 2050), (1850, 2000), (1850, 2540), (1600, 2540)],
            [(2150, 2280), (2360, 2300), (2700, 2500), (2100, 2540)],
        ],
        green=0.9,
    )
    v = np.log(level(c, clean, 110, 0.9) + 0.03)
    tone = np.exp(sew(v, clean, N, 220, 64, rng)) - 0.03
    # What hides between the stones is dark, not red; the shrubs that slipped through are dry.
    grey = tone.mean(-1, keepdims=True)
    tone = np.maximum(grey + (tone - grey) * 0.4 * np.clip(grey / grey.mean(), 0.2, 1), 0.02)
    tone = tone / np.maximum(tone.mean(-1, keepdims=True) / np.maximum(grey, 0.35 * grey.mean()), 1e-3)
    return 0.05 * relief(tone, T, (0.5, 0.8), broad=1.2), tone, T, 0.5


def calcite(s, cache):
    """The crust of Calcite Springs: white and cream, washed down the slope, with stones that have rolled onto it."""
    rng, T = np.random.default_rng(5), 14.0
    c, clean = photo(
        "calcite",
        cache,
        [[(1640, 2560), (1850, 2150), (2300, 1700), (2900, 1330), (3300, 1150), (3840, 1000), (3840, 1620), (3450, 1780), (3230, 2010), (3060, 2150), (2950, 2560)]],
        [[(2690, 2080), (2880, 2080), (2880, 2240), (2690, 2240)], [(2880, 1420), (3080, 1440), (3080, 1640), (2900, 1640)]],
        turn=50,
    )
    # The sun stood to the left. In the game all sheets are lit from the right.
    c, clean = c[:, ::-1], clean[:, ::-1]
    v = np.log(level(c, clean, 90, 0.92) + 0.03)
    tone = np.maximum(np.exp(sew(v, clean, N, 330, 96, rng)) - 0.03, 0.01) ** 1.4
    return 0.05 * relief(tone, T, (0.3, 0.9), broad=1.2), tone, T, 0.5


def joints(s, cache):
    """Welded tuff: upright joints some metres apart, benches across, blocks that stand out or have fallen."""
    rng, T = np.random.default_rng(15), 36.0
    u = X * T + 0.5 * noise(rng, 2.2, 1, 8, (1, 0.6)) + 0.08 * noise(rng, 1.5, 6, 60)
    v = Y * T + 0.6 * noise(rng, 2.2, 1, 8, (0.6, 1)) + 0.1 * noise(rng, 1.5, 6, 60)
    h = np.zeros((N, N))
    gap = np.zeros((N, N))
    for (lo, hi), (vl, vh), deep, cut in (((3.5, 7.5), (6, 12), 0.9, 0.22), ((1.1, 2.6), (1.4, 3.6), 0.34, 0.09)):
        w = rng.uniform(lo, hi, 80)
        w = w[: max(2, np.searchsorted(np.cumsum(w), T))]
        e = np.r_[0, np.cumsum(w * T / w.sum())]
        c = np.clip(np.searchsorted(e, u % T, side="right") - 1, 0, len(w) - 1)
        rim = np.minimum((u % T) - e[c], e[c + 1] - (u % T))
        for k in range(len(w)):
            m = c == k
            z = rng.uniform(vl, vh, 60)
            z = z[: max(2, np.searchsorted(np.cumsum(z), T))]
            f = np.r_[0, np.cumsum(z * T / z.sum())]
            y = (v[m] + 37 * k * lo) % T
            q = np.clip(np.searchsorted(f, y, side="right") - 1, 0, len(z) - 1)
            h[m] += rng.uniform(-deep, deep, len(z))[q]
            bed = np.minimum(y - f[q], f[q + 1] - y)
            gap[m] = np.maximum(gap[m], np.exp(-((bed / (cut * 0.7)) ** 2)) * 0.8)
        gap = np.maximum(gap, np.exp(-((rim / cut) ** 2)))
        # A joint opens here and is closed there.
        gap *= np.clip(0.55 + 0.5 * noise(rng, 1.6, 2, 16), 0.05, 1)
    h -= gap * 0.45
    k = step(-0.3, 0.4, noise(rng, 2, 1, 5))
    a, b = s["marble_cliff_06"], s["marble_cliff_03"]
    h += 0.9 * ((1 - k) * repeat(a["high"], 4) + k * repeat(b["high"], 5, (0.35, 0.2), True)) + 0.15 * noise(rng, 1.5, 8, 90)
    kk = k[..., None]
    fine = (1 - kk) * repeat(a["tone"], 4) ** 0.75 + kk * repeat(b["tone"], 5, (0.35, 0.2), True) ** 0.75
    fine *= ((1 - k) * repeat(a["open"], 4) + k * repeat(b["open"], 5, (0.35, 0.2), True))[..., None] ** 0.7
    run = noise(rng, 1.3, 3, 120, (8, 0.6))[..., None]
    return h, fine * (1 - 0.4 * gap)[..., None] * (1 + 0.09 * np.clip(run, -2, 2) * np.array([0.8, 1.0, 1.4])), T, 1.5


def ledges(s, cache):
    """Lava and breccia, flow on flow: a band of cliff, a slope of its own rubble, the next band. Gullies cut through all."""
    rng, T = np.random.default_rng(23), 90.0
    gully = np.abs(noise(rng, 1.9, 1, 10, (3.6, 0.8)))
    notch = np.exp(-((gully / 0.26) ** 2))
    v = Y * T + 1.8 * noise(rng, 2.0, 1, 9, (0.5, 1)) + 0.5 * noise(rng, 1.5, 6, 70) - 2.6 * notch
    z = rng.uniform(3.5, 9.5, 30)
    z = z[: np.searchsorted(np.cumsum(z), T)]
    f = np.r_[0, np.cumsum(z * T / z.sum())]
    q = np.clip(np.searchsorted(f, v % T, side="right") - 1, 0, len(z) - 1)
    t = ((v % T) - f[q]) / np.diff(f)[q]  # 0 at the brink of a band, 1 at the foot of its rubble
    share = rng.uniform(0.28, 0.6, len(z))[q]
    face = t < share
    much = np.clip(0.75 + 0.55 * noise(rng, 2.0, 1, 7, (0.7, 1)), 0.1, 1.5) * rng.uniform(0.6, 1.25, len(z))[q] * np.diff(f)[q]
    h = -0.42 * much * np.where(face, t / share, (1 - t) / (1 - share))
    flute = noise(rng, 1.4, 14, 120, (4.5, 1))
    h += np.where(face, 0.42 * flute, 0.1 * noise(rng, 1.0, 20, 200)) - 1.3 * notch
    h = gaussian_filter(h, 0.7, mode="wrap")
    a = s["cliff_side"]
    h += np.where(face, 1.0, 0.25) * 1.1 * repeat(a["high"], 5)
    kind = np.stack([1.04 + 0.1 * rng.normal(size=len(z)), 1 + 0.05 * rng.normal(size=len(z)), 0.97 + 0.07 * rng.normal(size=len(z))], -1)[q]
    grey = repeat(a["tone"], 5).mean(-1, keepdims=True) ** 0.8
    fine = grey * repeat(s["marble_cliff_06"]["tone"], 7, (0.1, 0.6), True).mean(-1, keepdims=True) ** 0.5
    rubble = np.array([1.38, 1.3, 1.2]) * (1 + 0.12 * noise(rng, 0.7, 40, 400))[..., None]
    k = step(share - 0.05, share + 0.12, t)[..., None]
    tone = fine * kind * 0.8 * (1 - k) + rubble * k
    return h, tone * (1 - 0.25 * np.where(face, step(0.55, 1.0, t / share), 0))[..., None], T, 1.5


SHEETS = dict(columns=columns, breccia=breccia, rhyolite=rhyolite, joints=joints, ledges=ledges, scree=scree, calcite=calcite)


def finish(h, tone, T, dark):
    """Normals from the relief, the dark of hollows into the colour by `dark`, both around a mean of one."""
    m = T / N
    gx, gy = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * m), (np.roll(h, 1, 0) - np.roll(h, -1, 0)) / (2 * m)
    # Steeper than two to one is an edge, and an edge a pixel wide only glitters.
    k = 1 / np.sqrt(1 + (gx**2 + gy**2) / 2.2**2)
    gx, gy = gx * k, gy * k
    l = 1 / np.sqrt(1 + gx**2 + gy**2)
    hollow = sum(np.maximum(gaussian_filter(h, r / m, mode="wrap") - h, 0) / r for r in (0.12, 0.5, 2.0))
    tone = tone / tone.mean((0, 1)) * np.exp(-dark * hollow)[..., None]
    grey = tone.mean(-1, keepdims=True)
    tone = grey + (tone - grey) * 0.75
    tone = tone / tone.mean((0, 1))
    lo, hi = np.percentile(h, [0.5, 99.5])
    return np.clip(tone * 0.5, 0, 1), np.dstack([-gx * l * 0.5 + 0.5, -gy * l * 0.5 + 0.5, np.clip((h - lo) / (hi - lo), 0, 1)]), hi - lo


def main():
    args = sys.argv[1:]
    look = Path(args.pop(args.index("--look") + 1)) if "--look" in args else None
    args = [a for a in args if a != "--look"]
    cache = Path(args.pop(0))
    with ThreadPoolExecutor(6) as ex:
        scans = dict(zip(SCANS, ex.map(lambda i: scan(i, cache), SCANS)))
    for name in args or SHEETS:
        h, tone, T, dark = SHEETS[name](scans, cache)
        c, f, deep = finish(h, tone, T, dark)
        print(f"{name:10s} {T:.0f} m a tile, relief {deep:.2f} m, contrast {c.std() * 2:.2f}", file=sys.stderr)
        if look:
            n = f[..., :2] * 2 - 1
            z = np.sqrt(np.maximum(1 - (n**2).sum(-1), 0))
            lit = np.maximum(n[..., 0] * -0.62 + n[..., 1] * 0.45 + z * 0.64, 0)
            im = (np.clip(c * 0.55 * (0.25 + 1.1 * lit)[..., None] * 1.3, 0, 1) ** (1 / 2.2) * 255).astype("u1")
            look.mkdir(parents=True, exist_ok=True)
            Image.fromarray(im).save(look / f"{name}.png")
        for size in (1024, 512):
            for part, v, q in (("tone", c, 62 if size == N else 72), ("form", f, 62 if size == N else 78)):
                p = OUT / f"rock-{size}-{name}-{part}.webp"
                im = Image.fromarray((v * 255).round().astype("u1"))
                im.resize((size, size), Image.BOX).save(p, quality=q, method=6)
                print(p.name, p.stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main()
