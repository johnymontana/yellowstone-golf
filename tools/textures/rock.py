#!/usr/bin/env python3
"""Paint five pieces of cliff, seen from the front, for the walls of canyons and mountains → public/textures/rock-*.webp.

    python tools/textures/rock.py [--look DIR]     DIR also gets each sheet lit from the side, to judge it by eye

The survey knows a wall to a metre and the photograph saw it from above. What is missing between a metre and a hand's
width is painted here: the large forms are made up (columns, buttresses, joints, ledges, rills), the breaks and the grain
come from CC0 scans of real cliffs laid over them. One tile per layer, stacked top to bottom in the order of SHEETS in
src/render/rock.ts, up is up, and every tile closes on itself:
  rock-<size>-tone.webp  colour / its mean, halved, with the dark of cracks and hollows in it
  rock-<size>-form.webp  normal x, normal y (OpenGL: right and up), height
"""
import io
import json
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates

from fx import spectrum

OUT = Path(__file__).resolve().parents[2] / "public/textures"
N = 1024
# Poly Haven, all CC0. Only their relief, their occlusion and their colour are used.
SCANS = ["marble_cliff_03", "marble_cliff_04", "marble_cliff_06", "cliff_side", "rock_face_03"]


def get(u):
    return urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "asset-pipeline/1.0"}), timeout=60).read()


def scan(i):
    f = json.loads(get(f"https://api.polyhaven.com/files/{i}"))
    pick = lambda *names: next(f[n]["1k"]["jpg"]["url"] for n in names if n in f)
    read = lambda u, m: np.asarray(Image.open(io.BytesIO(get(u))).convert(m).resize((N, N), Image.LANCZOS), "f4") / 255
    c, h, a = read(pick("Diffuse", "diffuse", "col_01"), "RGB"), read(pick("Displacement"), "L"), read(pick("AO"), "L")
    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    lo, hi = np.percentile(h, [1, 99])
    return dict(tone=lin / lin.mean((0, 1)), high=np.clip((h - lo) / (hi - lo), 0, 1) - 0.5, open=a)


def repeat(v, k, shift=(0, 0), flip=False):
    """A tile laid `k` times across, smaller, moved, and mirrored so that the same crack is not met twice."""
    v = v[:, ::-1] if flip else v
    at = [((np.arange(N) * k + shift[c] * N) % N).astype(int) for c in (0, 1)]
    return gaussian_filter(v, (k * 0.4, k * 0.4) + (0,) * (v.ndim - 2), mode="wrap")[np.ix_(*at)]


step = lambda a, b, v: (lambda t: t * t * (3 - 2 * t))(np.clip((v - a) / (b - a), 0, 1))
wrap = lambda d, t: (d + t / 2) % t - t / 2
Y, X = np.mgrid[0:N, 0:N] / N


def noise(rng, slope, lo, hi, stretch=(1, 1)):
    """`stretch` (down, across): larger numbers make shorter patches."""
    return spectrum((N, N), slope, lo, hi, rng, stretch).astype("f4")


def moved(v, dx=0, dy=0):
    return map_coordinates(v, [(Y * N + dy * N) % N, (X * N + dx * N) % N], order=1, mode="grid-wrap")


def columns(s):
    """Basalt that shrank as it cooled: upright prisms of five and six sides, cracked across, some broken off."""
    rng, T = np.random.default_rng(4), 20.0
    u = X * T + 0.10 * noise(rng, 2.4, 1, 4, (1, 0.6)) + 0.02 * noise(rng, 1.6, 4, 30)
    v = Y * T
    w = rng.uniform(0.55, 1.35, 60)
    w = w[: np.searchsorted(np.cumsum(w), T)]
    e = np.r_[0, np.cumsum(w * T / w.sum())]
    c = np.clip(np.searchsorted(e, u % T, side="right") - 1, 0, len(w) - 1)
    x = ((u % T) - e[c]) / np.diff(e)[c] * 2 - 1
    a, b = np.sort(rng.uniform(-0.75, 0.75, (len(w), 2)), 1).T
    b = np.maximum(b, a + 0.35)
    turn, back = rng.uniform(-0.25, 0.25, len(w)), rng.uniform(0, 0.5, len(w))
    wide = np.diff(e)[c]
    h = np.where(x < a[c], (x - a[c]) * 1.15, np.where(x > b[c], (b[c] - x) * 1.15, 0)) + turn[c] * x
    h = h * wide * 0.5 - back[c] * 0.8
    rim = np.minimum(1 - x, 1 + x) * wide / 2
    tone = np.ones((N, N, 3)) * (0.86 + 0.28 * rng.random(len(w)))[c][..., None]
    dust, cut = np.zeros((N, N)), np.zeros((N, N))
    for k in range(len(w)):
        m = c == k
        at = np.cumsum(rng.uniform(0.35, 2.1, 40)) + rng.uniform(0, 3)
        at = at[at < T - 0.3]
        tilt = rng.uniform(-0.2, 0.2, len(at))
        y = v[m][:, None] - at - tilt * x[m][:, None] * wide[m][:, None] / 2
        cut[m] = np.exp(-((np.abs(y).min(1) / 0.03) ** 2))
        piece = (y > 0).sum(1)
        h[m] += rng.uniform(-0.05, 0.05, len(at) + 1)[piece]
        gone = rng.random(len(at) + 1) < 0.03
        gone[0] = gone[-1] = False
        lost = gone * rng.uniform(0.2, 0.6, len(at) + 1)
        h[m] -= lost[piece]
        # Rubble and dust lie where a piece is missing, on the head of the one below.
        low = np.where(gone[piece], np.min(np.where(y < 0, -y, 9), 1), 9)
        dust[m] = np.exp(-low / 0.22)
        h[m] += dust[m] * 0.25 * lost[piece]
        tone[m] *= (1 + 0.1 * rng.uniform(-1, 1, len(at) + 1))[piece][:, None]
    crack = np.exp(-((rim / 0.05) ** 2))
    h -= 0.25 * crack + 0.07 * cut
    g = repeat(s["rock_face_03"]["high"], 4) * 0.6 + repeat(s["marble_cliff_06"]["high"], 5, (0.3, 0.1), True) * 0.4
    h += 0.16 * g
    fine = repeat(s["rock_face_03"]["tone"], 4) ** 0.8
    tone = tone * fine * (1 - 0.55 * crack - 0.3 * cut)[..., None]
    lichen = step(0.9, 2.1, noise(rng, 1.3, 6, 90) + 0.5 * noise(rng, 1, 1, 5))[..., None]
    tone = tone * (1 - 0.45 * lichen) + np.array([1.5, 1.38, 0.95]) * 0.45 * lichen
    tone = tone * (1 - dust[..., None] * 0.7) + np.array([1.75, 1.5, 1.2]) * dust[..., None] * 0.7
    return h, tone, T


def buttresses(s):
    """Soft rock cut by rain: ribs that start as a spire and widen downward, sharp gullies between, small ones on the large."""
    rng, T = np.random.default_rng(8), 48.0
    sway = 0.7 * noise(rng, 2.4, 1, 6, (1, 0.5)) + 0.16 * noise(rng, 1.8, 5, 40)
    u, v = X * T + sway, Y * T
    h = np.zeros((N, N))
    for count, wide, long, high in ((22, (3.2, 6.5), (18, 38), (2.0, 3.8)), (100, (1.3, 2.8), (7, 18), (0.6, 1.3)), (420, (0.5, 1.2), (2.5, 8), (0.18, 0.42))):
        top = np.full((N, N), -9.0)
        for _ in range(count):
            at, W, L, H = rng.uniform(0, T, 2), rng.uniform(*wide), rng.uniform(*long), rng.uniform(*high)
            y = (v - at[1]) % T
            t = y / L
            x = np.abs(wrap(u - at[0], T)) / (W * (0.12 + 0.88 * np.clip(t, 0, 1) ** 0.75))
            on = H * np.minimum(1, t / 0.12 + 0.35) * (1 - step(0.7, 1.0, t)) * (1 - np.clip(x, 0, 1) ** 1.15)
            top = np.maximum(top, np.where((t <= 1) & (x < 1), on, 0))
        h += top
    beds = noise(rng, 1.4, 4, 60, (0.25, 6))
    h += 0.03 * beds + 0.06 * np.minimum(noise(rng, 1.4, 10, 120), 1.2)
    k = step(-0.4, 0.5, noise(rng, 2, 1, 5))
    a, b = s["rock_face_03"], s["marble_cliff_04"]
    g = (1 - k) * repeat(a["high"], 4) + k * repeat(b["high"], 3, (0.2, 0.4), True) * 0.8
    h += 0.55 * g
    kk = k[..., None]
    fine = (1 - kk) * repeat(a["tone"], 4) ** 0.7 + kk * repeat(b["tone"], 3, (0.2, 0.4), True) ** 0.7
    fine *= ((1 - k) * repeat(a["open"], 4) + k * repeat(b["open"], 3, (0.2, 0.4), True))[..., None] ** 0.6
    # Rain carries colour down the wall.
    run = noise(rng, 1.3, 3, 120, (9, 0.6))[..., None]
    tone = fine * (1 + 0.1 * np.clip(run, -2, 2) * np.array([0.7, 1.0, 1.35])) * (1 + 0.03 * np.clip(beds, -2, 2))[..., None]
    return h, tone, T


def joints(s):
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
    return h, fine * (1 - 0.4 * gap)[..., None] * (1 + 0.09 * np.clip(run, -2, 2) * np.array([0.8, 1.0, 1.4])), T


def ledges(s):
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
    return h, tone * (1 - 0.25 * np.where(face, step(0.55, 1.0, t / share), 0))[..., None], T


def rills(s):
    """Loose or crusted slope: water has combed it into rills that run together downhill, stones have stayed on it."""
    rng, T = np.random.default_rng(31), 40.0
    sway = 0.008 * noise(rng, 2.2, 1, 7, (1, 0.7))
    ridge = lambda lo, hi, pull: 1 - np.minimum(np.abs(moved(noise(rng, 1.2, lo, hi, (pull, 1)), sway)), 1.6)
    a, b, c = ridge(4, 16, 13), ridge(10, 40, 10), ridge(28, 100, 7)
    h = 0.75 * a + 0.34 * b * (0.5 + 0.5 * step(-0.4, 0.8, a)) + 0.12 * c
    lumps = np.maximum(noise(rng, 1.1, 16, 160) - 1.0, 0)
    h += 0.10 * lumps + 0.018 * noise(rng, 0.8, 60, 300) + 0.22 * repeat(s["rock_face_03"]["high"], 6)
    run = noise(rng, 1.3, 3, 140, (10, 0.7))[..., None]
    patch = noise(rng, 1.8, 2, 30, (1.6, 1))[..., None]
    tone = repeat(s["rock_face_03"]["tone"], 6) ** 0.6 * (1 + 0.09 * np.clip(run, -2, 2) * np.array([0.6, 1.0, 1.5]))
    tone *= 1 + 0.08 * np.clip(patch, -2, 2) * np.array([0.5, 0.9, 1.6]) + 0.1 * np.clip(a - 0.3, -1, 1)[..., None]
    return h, tone, T


SHEETS = dict(columns=columns, buttresses=buttresses, joints=joints, ledges=ledges, rills=rills)


def finish(h, tone, T):
    """Normals from the relief, the dark of hollows into the colour, both around a mean of one."""
    m = T / N
    gx, gy = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * m), (np.roll(h, 1, 0) - np.roll(h, -1, 0)) / (2 * m)
    # Steeper than two to one is an edge, and an edge a pixel wide only glitters.
    k = 1 / np.sqrt(1 + (gx**2 + gy**2) / 2.2**2)
    gx, gy = gx * k, gy * k
    l = 1 / np.sqrt(1 + gx**2 + gy**2)
    hollow = sum(np.maximum(gaussian_filter(h, r / m, mode="wrap") - h, 0) / r for r in (0.12, 0.5, 2.0))
    tone = tone * np.exp(-1.5 * hollow)[..., None]
    grey = tone.mean(-1, keepdims=True)
    tone = grey + (tone - grey) * 0.75
    tone = tone / tone.mean((0, 1))
    lo, hi = np.percentile(h, [0.5, 99.5])
    return np.clip(tone * 0.5, 0, 1), np.dstack([-gx * l * 0.5 + 0.5, -gy * l * 0.5 + 0.5, np.clip((h - lo) / (hi - lo), 0, 1)]), hi - lo


def main():
    look = Path(sys.argv[sys.argv.index("--look") + 1]) if "--look" in sys.argv else None
    with ThreadPoolExecutor(6) as ex:
        scans = dict(zip(SCANS, ex.map(scan, SCANS)))
    tones, forms = [], []
    for name, make in SHEETS.items():
        h, tone, T = make(scans)
        c, f, deep = finish(h, tone, T)
        tones.append(c)
        forms.append(f)
        print(f"{name:10s} {T:.0f} m a tile, relief {deep:.2f} m, contrast {c.std() * 2:.2f}", file=sys.stderr)
        if look:
            n = f[..., :2] * 2 - 1
            z = np.sqrt(np.maximum(1 - (n**2).sum(-1), 0))
            lit = np.maximum(n[..., 0] * -0.62 + n[..., 1] * 0.45 + z * 0.64, 0)
            im = (np.clip(c * 0.55 * (0.25 + 1.1 * lit)[..., None] * 1.3, 0, 1) ** (1 / 2.2) * 255).astype("u1")
            look.mkdir(parents=True, exist_ok=True)
            Image.fromarray(im).save(look / f"{name}.png")
    for size in (1024, 512):
        for f, v, q in (("tone", tones, 46 if size == N else 66), ("form", forms, 54 if size == N else 74)):
            p = OUT / f"rock-{size}-{f}.webp"
            im = Image.fromarray((np.vstack(v) * 255).round().astype("u1"))
            im.resize((size, size * len(SHEETS)), Image.BOX).save(p, quality=q, method=6)
            print(p.name, p.stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main()
