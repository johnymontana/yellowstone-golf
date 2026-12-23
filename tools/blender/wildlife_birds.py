"""
The birds. They use the bone slots of the four-legged animals (wildlife_build.BONES): wings sit in the front legs
(arm, forearm, hand, fingertips), legs in the hind legs (shin, foot bone, toes), the tail fan in tail0.
Origin: middle of the body for birds in the air, the waterline for swimmers, the ground for the crane.
"""
from types import SimpleNamespace
import numpy as np
from wildlife_build import B, BONES, fbm, unit
from wildlife_shape import Solid, V


def step(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = np.asarray(t)[:, None] if np.ndim(t) == 1 else t
    return np.asarray(a) * (1 - t) + np.asarray(b) * t


def bird(solid, extras, joints, envelope, colour, height, size, levels=(620, 240), cell=0.009, toes=None, rounds=14, gloss=0.0, span=None, slim=None):
    """slim: (x, y) from which head and neck keep more of their faces."""
    j = {'hips': V(0, 0, 0), **joints}
    pos = []
    for n in BONES:
        base = n[0] + n[2:] if n[0] in 'fh' and len(n) == 3 else n
        q = np.array(j.get(base, j['hips']), float)
        if len(n) == 3 and n[1] == 'L':
            q = q * [1, 1, -1]
        pos.append([round(float(x), 4) for x in q])
    foot = j.get('h3', j['hips'])
    rig = {'joints': pos, 'toes': [[round(float(x), 4) for x in foot]] * 4, 'nose': [round(float(x), 4) for x in j.get('nose', j['hips'])]}
    none = lambda p: dict(density=np.zeros(len(p)), length=np.zeros(len(p)))
    back = lambda p, n: unit(np.tile(V(-1, -0.15, 0), (len(p), 1)) - n * (n @ V(-1, -0.15, 0))[:, None] * 0.98 + 1e-6)
    return SimpleNamespace(solid=solid, extras=extras, envelope=envelope, rig=rig, hair=none, flow=back, colour=colour, wool=lambda p: np.zeros(len(p)), gloss=lambda p: np.full(len(p), gloss), soft=lambda p: np.full(len(p), 0.6),
                           keep=lambda p: np.full(len(p), 0.4) if slim is None else 0.12 + 0.8 * step(slim[1] - 0.05, slim[1] + 0.08, p[:, 1]) * step(slim[0] - 0.05, slim[0] + 0.03, p[:, 0]), rounds=rounds, size=size, span=span or size * 1.6, mid=0.0, height=height, cell=cell, locks=0, levels=list(levels))


def tube(path, r, sides=6):
    from wildlife_species import tube as t
    return t(path, r, sides)


def ball(c, r, n=5):
    from wildlife_species import ball as b
    return b(c, r, n)


def smooth(pts, n):
    from wildlife_species import curve
    return curve(pts, n)


def pair(v, f, bone, c, **k):
    """Right-hand part and its mirror image; bone(points, side) gives weights, or a name with {} for the side."""
    lr = (lambda s: bone.format(s)) if isinstance(bone, str) else (lambda s: (lambda p: bone(p, s)))
    low = k.pop('low', None)
    out = [dict(name='p', v=v, f=f, bone=lr('R'), c=c, **k), dict(name='p', v=v * [1, 1, -1], f=f[:, ::-1], bone=lr('L'), c=(lambda q: c(q * [1, 1, -1])) if callable(c) else c, **k)]
    if low:
        out[0]['low'], out[1]['low'] = low, (low[0] * [1, 1, -1], low[1][:, ::-1])
    return out


def sheet(grid, up):
    """Triangles over an (n, m, 3) grid of points, facing up or down."""
    n, m, _ = grid.shape
    i, j = np.meshgrid(np.arange(n - 1), np.arange(m - 1), indexing='ij')
    a = (i * m + j).ravel()
    f = np.concatenate([np.stack([a, a + 1, a + m + 1], 1), np.stack([a, a + m + 1, a + m], 1)])
    v = grid.reshape(-1, 3)
    if (np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])[:, 1].sum() > 0) != up:
        f = f[:, ::-1]
    return v, f


def join(parts):
    v, f, b = [], [], 0
    for p, q in parts:
        v.append(p)
        f.append(q + b)
        b += len(p)
    return np.vstack(v), np.vstack(f)


def wing(arm, hand, tips, widths, camber=0.018, thick=0.012, few=False):
    """
    arm: stations (z, leading x, trailing x, y) from the shoulder to the wrist. hand: base points of the flight
    feathers from the wrist outward, as (z, x, y) at both ends. tips: path of the feather tips, inner to outer.
    widths: half width of the inner and the outer feather. Returns upper and lower skins.
    """
    arm = np.asarray(arm, float)
    ns, nc = (4, 3) if few else (9, 6)
    s = np.linspace(0, 1, ns)
    at = np.linspace(0, 1, len(arm))
    from scipy.interpolate import PchipInterpolator
    q = PchipInterpolator(at, arm)(s)
    c = np.linspace(0, 1, nc)
    x = q[:, 1:2] + (q[:, 2:3] - q[:, 1:2]) * c
    y = q[:, 3:4] + camber * 4 * c * (1 - c)
    body = thick * np.sqrt(np.clip(c, 0, 1)) * (1 - c) * 2.6
    z = np.repeat(q[:, :1], nc, 1)
    top = sheet(np.stack([x, y + body * 0.6 + 0.0015, z], 2), True)
    bot = sheet(np.stack([x, y - body * 0.4 - 0.0015, z], 2), False)
    ups, downs = [top], [bot]
    n = len(tips)
    T = np.asarray(tips, float)
    idx = range(0, n, 2) if few else range(n)
    for i in idx:
        t = i / (n - 1)
        a = np.array([hand[0][1] + (hand[1][1] - hand[0][1]) * t, hand[0][2] + (hand[1][2] - hand[0][2]) * t, hand[0][0] + (hand[1][0] - hand[0][0]) * t])
        e = np.array([T[i][1], T[i][2], T[i][0]])
        w = (widths[0] + (widths[1] - widths[0]) * t) * (1.8 if few else 1)
        k = np.linspace(0, 1, 3 if few else 6)
        d = e - a
        side = unit(np.cross(d, V(0, 1, 0)))
        mid = a + d * k[:, None] + V(0, 1, 0) * (0.10 * np.linalg.norm(d) * (k * (1 - k)))[:, None] - side * (0.05 * np.linalg.norm(d) * k * (1 - k) * 4)[:, None]
        # Narrow where the tips stand apart, round at the end.
        prof = w * (0.75 + 0.25 * np.sin(np.pi * np.clip(k * 1.1, 0, 1))) * (1 - 0.35 * t * step(0.45, 0.7, k)) * np.sqrt(np.clip(1.02 - k**6, 0.03, 1))
        g = np.stack([mid - side * prof[:, None], mid + side * prof[:, None]], 1)
        lift = V(0, 0.0022, 0) * (n - i) * 0.5
        ups.append(sheet(g + lift + V(0, 0.001, 0), True))
        downs.append(sheet(g + lift - V(0, 0.001, 0), False))
    return join(ups), join(downs)


def wing_weights(z1, z2, z3, soft=0.03):
    """Arm up to z1, forearm up to the wrist at z2, hand, fingertips from z3."""

    def w(p, side):
        z = np.abs(p[:, 2])
        o = np.zeros((len(p), len(BONES)))
        a, b, c = step(z1 - soft, z1 + soft, z), step(z2 - soft, z2 + soft, z), step(z3 - soft * 2, z3 + soft * 3, z)
        o[:, B[f'f{side}0']] = 1 - a
        o[:, B[f'f{side}1']] = a * (1 - b)
        o[:, B[f'f{side}2']] = b * (1 - c)
        o[:, B[f'f{side}3']] = b * c
        return o

    return w


def fan(x0, half0, length, spread, y, n=11, few=False):
    """Tail: length(t) for t from -1 to 1 across, opening by `spread` radians to each side."""
    t = np.linspace(-1, 1, 5 if few else n)
    k = np.linspace(0, 1, 2 if few else 4)
    g = []
    for a in t:
        L = length(abs(a))
        d = V(-np.cos(a * spread), 0, np.sin(a * spread))
        g.append(V(x0, y, a * half0) + d * (k * L)[:, None] + V(0, 1, 0) * (-0.02 * (a * a) - 0.012 * k)[:, None])
    g = np.array(g)
    return sheet(g + V(0, 0.002, 0), True), sheet(g - V(0, 0.002, 0), False)


def osprey():
    s = Solid()
    s.loft([(-0.175, 0.016, -0.010, 0, 0.018, 2, 2), (-0.12, 0.030, -0.030, 0, 0.040, 2, 2), (-0.03, 0.045, -0.052, -0.004, 0.056, 2, 2), (0.06, 0.047, -0.056, -0.004, 0.057, 2, 2), (0.125, 0.040, -0.042, 0, 0.043, 2, 2), (0.165, 0.036, -0.027, 0.004, 0.032, 2, 2),
            (0.200, 0.038, -0.024, 0.006, 0.030, 2, 2), (0.230, 0.026, -0.016, 0.003, 0.019, 2, 2), (0.242, 0.014, -0.008, 0.002, 0.007, 2, 2)], k=0.02)
    brown, white, grey = V(0.050, 0.035, 0.025), V(0.56, 0.53, 0.48), V(0.20, 0.175, 0.145)

    def colour(p, n):
        x, y, z = p.T
        t = fbm(p, 40, 3)
        c = mix(white, brown, step(-0.004, 0.014, y + 0.004 * t))
        head = step(0.150, 0.168, x)
        c = mix(c, white, head)
        c = mix(c, brown, head * step(0.011, 0.007, np.abs(y - 0.008 - 0.1 * (0.2 - x))) * step(0.012, 0.018, np.abs(z)))
        return c * (1 + 0.12 * t)[:, None]

    arm = [(0.030, 0.080, -0.085, 0.030), (0.13, 0.105, -0.085, 0.062), (0.24, 0.135, -0.065, 0.092), (0.34, 0.152, -0.050, 0.106), (0.415, 0.156, -0.048, 0.104), (0.500, 0.150, 0.030, 0.099), (0.570, 0.130, 0.085, 0.091)]
    hand = ((0.385, 0.100, 0.104), (0.510, 0.132, 0.099))
    tips = [(0.43, -0.072, 0.098), (0.495, -0.083, 0.094), (0.565, -0.085, 0.088), (0.63, -0.078, 0.080), (0.69, -0.060, 0.070), (0.745, -0.034, 0.058), (0.785, -0.002, 0.046), (0.800, 0.030, 0.038), (0.785, 0.062, 0.034), (0.735, 0.090, 0.038)]
    top, bot = wing(arm, hand, tips, (0.030, 0.0175))
    lt, lb = wing(arm, hand, tips, (0.030, 0.019), few=True)
    lead = lambda z: np.interp(z, [a[0] for a in arm] + [0.74, 0.80], [a[1] for a in arm] + [0.10, 0.04])

    def under(p):
        x, z = p[:, 0], np.abs(p[:, 2])
        d = lead(z) - x
        bars = 0.5 + 0.5 * np.sin(d * 230)
        c = mix(white, mix(grey, white * 0.8, bars), step(0.075, 0.095, d))
        c = mix(c, brown * 1.3, step(0.055, 0.03, np.hypot((z - 0.405) * 0.8, d - 0.045)))
        c = mix(c, brown * 1.4, step(0.62, 0.70, z) * step(-0.01, 0.03, d) * 0.9)
        return mix(c, brown * 1.5, step(0.17, 0.19, d) * step(0.42, 0.38, z) * 0.7)

    over = lambda p: brown * (1 + 0.30 * fbm(p, 26, 5) + 0.12 * step(0.07, 0.10, lead(np.abs(p[:, 2])) - p[:, 0]))[:, None]
    w = wing_weights(0.20, 0.40, 0.62)
    x = pair(*top, w, over, low=lt) + pair(*bot, w, under, low=lb)
    tl = lambda t: 0.205 - 0.012 * t
    (tu, td), (ltu, ltd) = fan(-0.140, 0.036, tl, 0.42, 0.006), fan(-0.140, 0.036, tl, 0.42, 0.006, few=True)
    band = lambda p: mix(brown * 1.2, white * 0.75, 0.55 * (0.5 + 0.5 * np.sin(np.hypot(p[:, 0] + 0.15, p[:, 2]) * 190)) * step(0.02, 0.05, np.abs(p[:, 2])))
    x += [dict(name='tail', v=tu[0], f=tu[1], bone='tail0', c=band, low=ltu), dict(name='tail', v=td[0], f=td[1], bone='tail0', c=lambda p: mix(band(p), white, 0.45), low=ltd)]
    v, f = tube(smooth([V(0.232, 0.010, 0), V(0.255, 0.008, 0), V(0.268, -0.006, 0)], 5), np.array([0.011, 0.010, 0.008, 0.005, 0.002]))
    x.append(dict(name='bill', v=v, f=f, bone='head', c=(0.015, 0.014, 0.014), gloss=0.6))
    j = dict(hips=V(0, 0, 0), neck0=V(0.11, 0, 0), neck1=V(0.13, 0, 0), neck2=V(0.15, 0, 0), head=V(0.165, 0.004, 0), nose=V(0.265, 0, 0), tail0=V(-0.145, 0.004, 0), f0=V(0.02, 0.030, 0.035), f1=V(0.03, 0.082, 0.20), f2=V(0.08, 0.104, 0.40), f3=V(0.05, 0.075, 0.62))
    return bird(s, x, j, [('hips', V(-0.17, 0, 0), V(0.12, 0, 0), 0.06), ('head', V(0.175, 0.006, 0), V(0.24, 0.004, 0), 0.03)], colour, 0.45, 1.0, (520, 180), 0.0065)


def raven():
    s = Solid()
    s.loft([(-0.165, 0.018, -0.014, 0, 0.022, 2, 2), (-0.11, 0.036, -0.036, 0, 0.044, 2, 2), (-0.03, 0.050, -0.056, -0.004, 0.058, 2, 2), (0.05, 0.049, -0.060, -0.005, 0.058, 2, 2), (0.115, 0.043, -0.050, -0.002, 0.046, 2, 2), (0.155, 0.041, -0.040, 0.002, 0.038, 2, 2),
            (0.195, 0.040, -0.030, 0.005, 0.034, 2, 2), (0.225, 0.028, -0.020, 0.003, 0.021, 2, 2), (0.238, 0.014, -0.010, 0.001, 0.008, 2, 2)], k=0.02)
    black = V(0.0125, 0.0125, 0.0145)
    colour = lambda p, n: black * (1 + 0.35 * fbm(p, 45, 3))[:, None]
    arm = [(0.030, 0.085, -0.090, 0.034), (0.10, 0.105, -0.095, 0.048), (0.17, 0.128, -0.085, 0.060), (0.24, 0.142, -0.080, 0.068), (0.295, 0.146, -0.085, 0.070), (0.365, 0.138, 0.010, 0.070), (0.420, 0.120, 0.072, 0.070)]
    hand = ((0.270, 0.085, 0.070), (0.375, 0.122, 0.070))
    tips = [(0.305, -0.100, 0.068), (0.365, -0.118, 0.068), (0.415, -0.122, 0.069), (0.465, -0.112, 0.070), (0.510, -0.088, 0.072), (0.550, -0.052, 0.074), (0.580, -0.008, 0.076), (0.590, 0.036, 0.076), (0.570, 0.074, 0.074), (0.515, 0.098, 0.072)]
    top, bot = wing(arm, hand, tips, (0.029, 0.0155))
    lt, lb = wing(arm, hand, tips, (0.029, 0.017), few=True)
    w = wing_weights(0.145, 0.285, 0.44, 0.025)
    over = lambda p: black * (1 + 0.5 * fbm(p, 30, 5))[:, None]
    # From below the flight feathers let some light through and look paler than the lining.
    under = lambda p: mix(black, V(0.030, 0.030, 0.033), step(0.02, -0.03, p[:, 0]))
    x = pair(*top, w, over, low=lt, gloss=0.35) + pair(*bot, w, under, low=lb, gloss=0.2)
    tl = lambda t: 0.235 - 0.085 * t**1.4
    (tu, td), (ltu, ltd) = fan(-0.130, 0.038, tl, 0.40, 0.004), fan(-0.130, 0.038, tl, 0.40, 0.004, few=True)
    x += [dict(name='tail', v=tu[0], f=tu[1], bone='tail0', c=over, low=ltu, gloss=0.3), dict(name='tail', v=td[0], f=td[1], bone='tail0', c=under, low=ltd, gloss=0.2)]
    v, f = tube(smooth([V(0.222, 0.004, 0), V(0.265, 0.004, 0), V(0.300, -0.010, 0)], 5), np.array([0.017, 0.016, 0.013, 0.009, 0.003]))
    x.append(dict(name='bill', v=v, f=f, bone='head', c=(0.013, 0.013, 0.014), gloss=0.6))
    j = dict(hips=V(0, 0, 0), neck0=V(0.11, 0, 0), neck1=V(0.13, 0, 0), neck2=V(0.14, 0, 0), head=V(0.155, 0.003, 0), nose=V(0.30, -0.005, 0), tail0=V(-0.135, 0.004, 0), f0=V(0.02, 0.034, 0.035), f1=V(0.03, 0.056, 0.145), f2=V(0.07, 0.070, 0.285), f3=V(0.03, 0.070, 0.44))
    return bird(s, x, j, [('hips', V(-0.16, 0, 0), V(0.11, 0, 0), 0.06), ('head', V(0.17, 0.004, 0), V(0.23, 0.002, 0), 0.036)], colour, 0.40, 0.8, (460, 160), 0.0065)


def throat(s, neck, k):
    """Neck through (x, y, radius) points, resampled so no joint shows."""
    q = smooth([V(x, y, r) for x, y, r in neck], 15)
    for i, (a, b) in enumerate(zip(q, q[1:])):
        s.capsule(V(a[0], a[1], 0), V(b[0], b[1], 0), a[2], b[2], k if i < 4 else 0.004)


def swimmer(hull, saddle, neck, joints, head_rows, pitch, colour, size, extras, height, tail=None):
    s = Solid()
    s.loft(hull, k=0.05)
    for c, r, p in saddle:
        s.ellipsoid(V(*c), V(*r), 0.05, p)
    throat(s, neck, 0.05)
    o = V(neck[-1][0], neck[-1][1], 0)
    s.loft(head_rows, k=0.018, origin=o, pitch=pitch)
    if tail:
        tail(s)
    j = joints
    e = [('hips', V(-0.5, 0.12, 0), V(0.22, 0.10, 0), 0.24), ('neck0', j['neck0'], j['neck1'], 0.07), ('neck1', j['neck1'], j['neck2'], 0.05), ('neck2', j['neck2'], j['head'], 0.045), ('head', j['head'], j['nose'], 0.045)]
    return bird(s, extras, j, e, colour, height, size, (1000, 330), 0.0105, rounds=26, gloss=0.4, span=1.5, slim=(0.28, 0.30))


def swan():
    neck = [(0.22, 0.10, 0.115), (0.335, 0.185, 0.082), (0.372, 0.32, 0.052), (0.355, 0.48, 0.040), (0.350, 0.64, 0.036), (0.375, 0.79, 0.036), (0.405, 0.845, 0.036)]
    hull = [(-0.60, 0.150, 0.105, 0.13, 0.020, 2, 2), (-0.52, 0.185, 0.030, 0.12, 0.085, 2, 2), (-0.36, 0.250, -0.050, 0.10, 0.175, 2, 2), (-0.12, 0.285, -0.105, 0.08, 0.225, 2, 2.2), (0.10, 0.270, -0.115, 0.07, 0.220, 2, 2.2), (0.26, 0.215, -0.100, 0.06, 0.170, 2, 2.1), (0.37, 0.140, -0.050, 0.05, 0.090, 2, 2), (0.405, 0.095, 0.0, 0.05, 0.030, 2, 2)]
    head = [(-0.035, 0.018, -0.018, 0, 0.018, 2, 2), (0.0, 0.038, -0.030, 0, 0.032, 2, 2), (0.045, 0.036, -0.030, 0, 0.030, 2, 2), (0.085, 0.022, -0.026, -0.003, 0.022, 2, 2), (0.135, 0.004, -0.024, -0.010, 0.017, 2, 2), (0.170, -0.006, -0.022, -0.014, 0.013, 2, 2), (0.180, -0.012, -0.018, -0.015, 0.006, 2, 2)]
    pitch = -14
    o, a = V(0.405, 0.845, 0), np.radians(pitch)

    def colour(p, n):
        d = p - o
        u, v = d[:, 0] * np.cos(a) + d[:, 1] * np.sin(a), -d[:, 0] * np.sin(a) + d[:, 1] * np.cos(a)
        t = fbm(p, 12, 3)
        c = mix(V(0.66, 0.645, 0.61), V(0.72, 0.71, 0.69), step(-0.3, 0.5, t))
        # Iron in the mud stains head and upper neck; the wing coverts lie in rows of soft shade.
        c = mix(c, V(0.56, 0.44, 0.29), step(0.62, 0.86, p[:, 1]) * 0.55)
        rows = 0.5 + 0.5 * np.sin(p[:, 0] * 74 + p[:, 1] * 34 + 3 * t)
        c = c * (1 - 0.13 * rows * step(0.10, 0.18, p[:, 1]) * step(0.18, 0.05, p[:, 0]))[:, None]
        c = mix(c, V(0.40, 0.38, 0.33), step(0.03, -0.01, p[:, 1]) * 0.5)
        bill = step(0.066, 0.074, u + 0.5 * np.clip(v, 0, 1) - 0.0) * (p[:, 1] > 0.6)
        return mix(c, V(0.014, 0.013, 0.013), np.clip(bill + step(0.0065, 0.004, np.hypot(u - 0.052, v - 0.010)), 0, 1))

    j = dict(hips=V(0, 0.05, 0), neck0=V(0.31, 0.13, 0), neck1=V(0.38, 0.31, 0), neck2=V(0.352, 0.56, 0), head=V(0.385, 0.815, 0), nose=V(0.575, 0.80, 0))
    return swimmer(hull, [((-0.14, 0.20, 0.110), (0.36, 0.105, 0.105), 6), ((-0.42, 0.205, 0.040), (0.20, 0.055, 0.050), 12)], neck, j, head, pitch, colour, 1.0, [], 0.90)


def pelican():
    neck = [(0.20, 0.14, 0.130), (0.345, 0.205, 0.096), (0.405, 0.33, 0.062), (0.385, 0.46, 0.045), (0.385, 0.55, 0.042), (0.425, 0.605, 0.042)]
    hull = [(-0.55, 0.175, 0.125, 0.15, 0.020, 2, 2), (-0.47, 0.220, 0.050, 0.14, 0.090, 2, 2), (-0.30, 0.290, -0.030, 0.12, 0.185, 2, 2), (-0.08, 0.325, -0.080, 0.10, 0.235, 2, 2.2), (0.12, 0.305, -0.085, 0.09, 0.225, 2, 2.2), (0.27, 0.245, -0.065, 0.08, 0.170, 2, 2.1), (0.37, 0.170, -0.020, 0.07, 0.090, 2, 2), (0.40, 0.12, 0.03, 0.07, 0.030, 2, 2)]
    head = [(-0.045, 0.018, -0.018, 0, 0.018, 2, 2), (0.0, 0.044, -0.034, 0, 0.036, 2, 2), (0.045, 0.038, -0.034, 0, 0.032, 2, 2), (0.085, 0.020, -0.036, -0.004, 0.024, 2, 2), (0.16, 0.012, -0.046, -0.004, 0.021, 2.4, 1.7), (0.26, 0.008, -0.036, -0.004, 0.018, 2.4, 1.7), (0.345, 0.003, -0.020, -0.006, 0.013, 2.4, 1.8), (0.372, -0.004, -0.020, -0.010, 0.006, 2, 2)]
    pitch = -50
    o, a = V(0.425, 0.605, 0), np.radians(pitch)

    def colour(p, n):
        d = p - o
        u, v = d[:, 0] * np.cos(a) + d[:, 1] * np.sin(a), -d[:, 0] * np.sin(a) + d[:, 1] * np.cos(a)
        t = fbm(p, 12, 3)
        c = mix(V(0.66, 0.645, 0.60), V(0.73, 0.72, 0.69), step(-0.3, 0.5, t))
        rows = 0.5 + 0.5 * np.sin(p[:, 0] * 70 + p[:, 1] * 36 + 3 * t)
        c = c * (1 - 0.13 * rows * step(0.12, 0.2, p[:, 1]) * step(0.18, 0.05, p[:, 0]))[:, None]
        # Folded flight feathers: a black edge along the flank toward the tail.
        edge = step(0.026, 0.012, np.abs(p[:, 1] - 0.125 - 0.16 * (-0.2 - p[:, 0]))) * step(-0.20, -0.30, p[:, 0]) * step(0.03, 0.06, np.abs(p[:, 2]) + 0.2 * step(-0.45, -0.52, p[:, 0]))
        c = mix(c, V(0.018, 0.017, 0.017), edge)
        c = mix(c, V(0.40, 0.38, 0.33), step(0.03, -0.01, p[:, 1]) * 0.5)
        on = (u > 0.02) & (np.abs(v) < 0.06) & (p[:, 0] > 0.41)
        c = mix(c, mix(V(0.56, 0.235, 0.050), V(0.60, 0.33, 0.12), step(0.0, -0.03, v)), step(0.060, 0.074, u) * on)
        return mix(c, V(0.012, 0.011, 0.011), step(0.007, 0.0045, np.hypot(u - 0.046, v - 0.012)) * on)

    j = dict(hips=V(0, 0.06, 0), neck0=V(0.31, 0.17, 0), neck1=V(0.425, 0.31, 0), neck2=V(0.385, 0.48, 0), head=V(0.405, 0.58, 0), nose=V(0.66, 0.32, 0))
    return swimmer(hull, [((-0.12, 0.225, 0.115), (0.34, 0.110, 0.110), 6), ((-0.40, 0.225, 0.040), (0.17, 0.055, 0.050), 12)], neck, j, head, pitch, colour, 1.0, [], 0.68)


def crane():
    s = Solid()
    s.loft([(-0.30, 0.715, 0.630, 0.67, 0.030, 2, 2), (-0.22, 0.780, 0.585, 0.68, 0.085, 2, 2), (-0.06, 0.835, 0.560, 0.70, 0.120, 2, 2.1), (0.09, 0.838, 0.585, 0.71, 0.110, 2, 2.1), (0.19, 0.805, 0.640, 0.72, 0.068, 2, 2), (0.24, 0.765, 0.690, 0.73, 0.025, 2, 2)], k=0.04)
    # The bustle: long wing feathers drooping over the tail.
    s.ellipsoid(V(-0.29, 0.655, 0.0), V(0.155, 0.062, 0.066), 0.05, 42)
    s.ellipsoid(V(-0.06, 0.745, 0.075), V(0.22, 0.075, 0.055), 0.04, 14)
    s.capsule(V(-0.03, 0.62, 0.052), V(-0.035, 0.47, 0.052), 0.048, 0.016, 0.03)
    neck = [(0.17, 0.745, 0.062), (0.27, 0.835, 0.044), (0.315, 0.94, 0.032), (0.318, 1.05, 0.0265), (0.345, 1.125, 0.026), (0.370, 1.145, 0.026)]
    throat(s, neck, 0.03)
    o, a = V(0.370, 1.145, 0), np.radians(-10)
    s.loft([(-0.030, 0.014, -0.014, 0, 0.014, 2, 2), (0.0, 0.027, -0.024, 0, 0.024, 2, 2), (0.034, 0.022, -0.020, 0, 0.020, 2, 2), (0.060, 0.010, -0.011, -0.001, 0.010, 2, 2), (0.068, 0.004, -0.006, -0.001, 0.004, 2, 2)], k=0.012, origin=o, pitch=-10)

    def colour(p, n):
        d = p - o
        u, v = d[:, 0] * np.cos(a) + d[:, 1] * np.sin(a), -d[:, 0] * np.sin(a) + d[:, 1] * np.cos(a)
        t = fbm(p, 9, 3)
        c = mix(V(0.235, 0.225, 0.215), V(0.31, 0.295, 0.28), step(-0.4, 0.5, t))
        # They paint themselves with rusty mud.
        c = mix(c, V(0.255, 0.150, 0.080), step(-0.05, 0.45, fbm(p, 5, 9)) * step(0.85, 0.75, p[:, 1]) * 0.75)
        c = c * (1 - 0.16 * (0.5 + 0.5 * np.sin(p[:, 0] * 90 + p[:, 1] * 50 + 2 * t)) * step(0.15, 0.0, p[:, 0]))[:, None]
        c = mix(c, V(0.040, 0.037, 0.036), step(0.60, 0.50, p[:, 1]) + step(0.60, 0.56, p[:, 1]) * step(-0.30, -0.38, p[:, 0]))
        hd = p[:, 1] > 1.08
        c = mix(c, V(0.50, 0.485, 0.46), step(0.004, -0.008, v) * step(-0.03, 0.0, u) * hd)
        c = mix(c, V(0.330, 0.030, 0.022), step(0.006, 0.013, v) * step(0.0, 0.016, u) * hd)
        return np.clip(c, 0, 1)

    x = []
    v, f = tube(smooth([o + V(0.058, -0.010, 0), o + V(0.115, -0.022, 0), o + V(0.172, -0.036, 0)], 4), np.array([0.0090, 0.0075, 0.0055, 0.002]))
    x.append(dict(name='bill', v=v, f=f, bone='head', c=(0.050, 0.046, 0.042), gloss=0.4))
    leg = V(0.018, 0.017, 0.016)
    hip, ankle, foot = V(-0.03, 0.60, 0.052), V(-0.045, 0.335, 0.052), V(-0.015, 0.018, 0.052)
    v, f = tube([hip * 0.62 + ankle * 0.38, ankle + V(0, 0.03, 0), ankle], np.array([0.012, 0.0095, 0.0125]), 6)
    x += pair(v, f, 'h{}0', leg, gloss=0.3)
    v, f = tube([ankle, ankle * 0.93 + foot * 0.07, ankle * 0.5 + foot * 0.5, foot], np.array([0.0125, 0.0085, 0.0075, 0.0085]), 6)
    x += pair(v, f, 'h{}1', leg, gloss=0.3)
    toe = [tube([foot + V(-0.008, 0, 0), foot + V(np.cos(b) * 0.045, -0.006, np.sin(b) * 0.045), foot + V(np.cos(b) * 0.088, -0.014, np.sin(b) * 0.088)], np.array([0.0075, 0.0055, 0.003]), 4) for b in (-0.5, 0.0, 0.5)]
    x += pair(*join(toe), 'h{}2', leg, gloss=0.3)
    j = dict(hips=V(0, 0.68, 0), neck0=V(0.18, 0.76, 0), neck1=V(0.285, 0.875, 0), neck2=V(0.317, 1.0, 0), head=V(0.350, 1.128, 0), nose=V(0.54, 1.105, 0), tail0=V(-0.22, 0.70, 0), h0=hip, h1=ankle, h2=foot, h3=V(0.0, 0.0, 0.052))
    e = [('hips', V(-0.30, 0.66, 0), V(0.12, 0.72, 0), 0.12), ('neck0', j['neck0'], j['neck1'], 0.055), ('neck1', j['neck1'], j['neck2'], 0.04), ('neck2', j['neck2'], j['head'], 0.032), ('head', j['head'], V(0.43, 1.135, 0), 0.03), ('hR0', V(-0.03, 0.56, 0.052), V(-0.035, 0.45, 0.052), 0.035), ('hL0', V(-0.03, 0.56, -0.052), V(-0.035, 0.45, -0.052), 0.035)]
    return bird(s, x, j, e, colour, 1.17, 1.0, (900, 300), 0.0085, rounds=20, gloss=0.25, slim=(0.22, 0.86))


BIRDS = {f.__name__: {f.__name__: f} for f in (osprey, raven, swan, pelican, crane)}
