"""The animals, drawn from measured proportions. Units are metres, colours are linear reflectance."""
from types import SimpleNamespace
import numpy as np
from scipy.interpolate import CubicSpline
from wildlife_build import fbm, unit
from wildlife_shape import Solid, V


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = np.asarray(t)[:, None] if np.ndim(t) == 1 else t
    return np.asarray(a) * (1 - t) + np.asarray(b) * t


def curve(pts, n):
    """Smooth path of n points through a few given ones."""
    p = np.asarray(pts, float)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    return CubicSpline(s, p)(np.linspace(0, s[-1], n))


def tube(path, radii, sides=8, up=(0, 1, 0)):
    """Swept tube with a pointed end; returns vertices and faces."""
    p, r = np.asarray(path, float), np.asarray(radii, float)
    t = unit(np.gradient(p, axis=0))
    n = np.cross(t[0], up)
    if np.linalg.norm(n) < 1e-3:
        n = np.cross(t[0], (1, 0, 0))
    v = []
    for i in range(len(p)):
        n = unit(n - t[i] * (n @ t[i]))
        a = np.arange(sides) / sides * 2 * np.pi
        v.append(p[i] + r[i] * (np.cos(a)[:, None] * n + np.sin(a)[:, None] * np.cross(t[i], n)))
    f = []
    for i in range(len(p) - 1):
        for j in range(sides):
            a, b = i * sides + j, i * sides + (j + 1) % sides
            f += [(a, b, b + sides), (a, b + sides, a + sides)]
    e = len(p) * sides
    f += [(e - sides + j, e - sides + (j + 1) % sides, e) for j in range(sides)]
    return np.vstack(v + [p[-1] + t[-1] * r[-1] * 0.6]), np.array(f)


def ball(c, r, n=7):
    v = [np.array([0, 1.0, 0])]
    for i in range(1, n - 1):
        a = np.pi * i / (n - 1)
        for j in range(n + 1):
            b = 2 * np.pi * j / (n + 1)
            v.append(np.array([np.sin(a) * np.cos(b), np.cos(a), np.sin(a) * np.sin(b)]))
    v.append(np.array([0, -1.0, 0]))
    m = n + 1
    f = [(0, 1 + (j + 1) % m, 1 + j) for j in range(m)]
    for i in range(n - 3):
        for j in range(m):
            a, b = 1 + i * m + j, 1 + i * m + (j + 1) % m
            f += [(a, b, b + m), (a, b + m, a + m)]
    e = len(v) - 1
    f += [(e, e - m + j, e - m + (j + 1) % m) for j in range(m)]
    return np.array(v) * np.asarray(r) + np.asarray(c), np.array(f)


def leaf(base, tip, face, width, cup=0.35, n=5):
    """An ear: a cupped leaf with thickness. `face` is where the open side looks."""
    base, tip = np.asarray(base, float), np.asarray(tip, float)
    ax = tip - base
    L = np.linalg.norm(ax)
    ax = ax / L
    fc = np.asarray(face, float)
    fc = unit(fc - ax * (fc @ ax))
    sd = np.cross(ax, fc)
    v, f = [], []
    for back in (0, 1):
        for i in range(n):
            t = i / (n - 1)
            w = width * (0.42 + 0.58 * np.sin(np.pi * min(t * 0.72 + 0.16, 1))) * (1 - t**4) + 0.003
            for s in (-1, -0.5, 0, 0.5, 1):
                v.append(base + ax * L * t + sd * s * w / 2 + fc * (cup * w * (s * s - 0.6) * (1 - 0.5 * t) - back * 0.014 * (1 - t) - back * 0.003))
    for back in (0, 1):
        o = back * n * 5
        for i in range(n - 1):
            for j in range(4):
                q = [(o + i * 5 + j, o + i * 5 + j + 1, o + i * 5 + j + 6), (o + i * 5 + j, o + i * 5 + j + 6, o + i * 5 + j + 5)]
                f += q if back else [x[::-1] for x in q]
    v, f = np.array(v), np.array(f)
    a = v[f[0]]
    if np.cross(a[1] - a[0], a[2] - a[0]) @ fc < 0:
        f = f[:, ::-1]
    return v, f


def both(name, v, f, bone, c, **k):
    """A part and its mirror image. `bone` may contain {} for the side."""
    lr = (lambda s: bone.format(s)) if isinstance(bone, str) else (lambda s: bone)
    return [dict(name=name, v=v, f=f, bone=lr('R'), c=c, **k), dict(name=name, v=v * [1, 1, -1], f=f[:, ::-1], bone=lr('L'), c=c, **k)]


def rig(j, r):
    """
    Skeleton from joints of the right side, and an envelope of (bone, from, to, radius) for the skin.
    j: hips, belly, chest, neck0-2, head, nose, jaw, chin, ear, tail0, tail1, tail2, f0-f4, h0-h4 (hip/shoulder to toe).
    """
    e = [('hips', j['tail0'], j['belly'] * 0.55 + j['hips'] * 0.45, r['hips']), ('belly', j['belly'] * 0.6 + j['hips'] * 0.4, j['belly'] * 0.45 + j['chest'] * 0.55, r['belly']),
         ('chest', j['belly'] * 0.4 + j['chest'] * 0.6, j['neck0'], r['chest']), ('neck0', j['neck0'], j['neck1'], r['neck0']), ('neck1', j['neck1'], j['neck2'], r['neck1']),
         ('neck2', j['neck2'], j['head'], r['neck2']), ('head', j['head'], j['nose'], r['head']), ('jaw', j['jaw'], j['chin'], r['jaw']),
         ('tail0', j['tail0'], j['tail1'], r['tail']), ('tail1', j['tail1'], j['tail2'], r['tail'])]
    m = V(1, 1, -1)
    for p in 'fh':
        for k in range(4):
            a, b = j[f'{p}{k}'], j[f'{p}{k + 1}']
            e += [(f'{p}R{k}', a, b, r[p][k]), (f'{p}L{k}', a * m, b * m, r[p][k])]
    names = ['hips', 'belly', 'chest', 'neck0', 'neck1', 'neck2', 'head', 'jaw']
    J = [j[n] for n in names] + [j['ear'] * m, j['ear'], j['tail0'], j['tail1']]
    for p in 'fh':
        for s in (m, 1):
            J += [j[f'{p}{k}'] * s for k in range(4)]
    toes = [(j[f'{p}4'] * s).tolist() for p in 'fh' for s in (m, V(1, 1, 1))]
    return e, {'joints': np.round(J, 4).tolist(), 'toes': np.round(toes, 4).tolist(), 'nose': np.round(j['nose'], 4).tolist()}


BISON = {
    #        size  legs  hump  head  wool  girth
    'bull': (1.00, 1.00, 1.00, 1.00, 1.0, 1.00),
    'cow': (0.86, 1.07, 0.80, 0.90, 0.72, 0.95),
    'calf': (0.57, 1.22, 0.42, 1.02, 0.12, 0.86),
}


def bison(kind='bull'):
    size, leg, hump, hd, wool, girth = BISON[kind]
    s = Solid()
    Y = lambda y: size * (y * leg if y < 0.6 else y + 0.6 * (leg - 1))
    P = lambda x, y, z: V(x * size, Y(y), z * size * (girth if y > 0.6 else 1))
    line = lambda x: np.interp(x, [-1.23, -0.7, 1.18], [1.10, 1.415, 1.24])
    # Trunk: the hump stands over the forelegs and runs back to the hips in one long slope; narrow for its height.
    rows = [
        (-1.23, 1.10, 0.98, 1.04, 0.05, 2.0, 2.0),
        (-1.19, 1.20, 0.92, 1.05, 0.14, 2.0, 2.0),
        (-1.09, 1.30, 0.86, 1.06, 0.225, 2.0, 2.0),
        (-0.92, 1.375, 0.80, 1.06, 0.285, 1.95, 2.0),
        (-0.70, 1.415, 0.745, 1.05, 0.315, 1.9, 2.1),
        (-0.40, 1.46, 0.675, 1.02, 0.35, 1.85, 2.2),
        (-0.10, 1.555, 0.615, 1.00, 0.385, 1.8, 2.2),
        (0.14, 1.67, 0.57, 1.00, 0.405, 1.75, 2.2),
        (0.34, 1.765, 0.545, 1.02, 0.405, 1.72, 2.1),
        (0.52, 1.80, 0.545, 1.05, 0.39, 1.72, 2.0),
        (0.68, 1.785, 0.555, 1.07, 0.36, 1.75, 2.0),
        (0.84, 1.71, 0.58, 1.08, 0.315, 1.8, 2.0),
        (0.98, 1.59, 0.63, 1.09, 0.265, 1.85, 2.0),
        (1.10, 1.44, 0.72, 1.09, 0.20, 1.9, 2.0),
        (1.18, 1.25, 0.88, 1.08, 0.08, 2.0, 2.0),
    ]
    low = lambda x, b: b + (1 - wool) * 0.10 * step(0.2, 0.6, np.array(x)) + (1 - girth) * 0.3
    dy = 0.6 * (leg - 1)
    s.loft([(x * size, size * (dy + max(line(x), line(x) + (t - line(x)) * hump)), size * (dy + low(x, b)), size * (dy + m), w * size * girth, nu, nl) for x, t, b, m, w, nu, nl in rows], k=0.05 * size)
    # Neck, slung low from the front of the hump, and the head hung on it.
    w1 = 0.6 + 0.4 * wool
    s.capsule(P(0.90, 1.22, 0), P(1.20, 1.16, 0), 0.32 * size * w1**0.4, 0.25 * size * w1**0.5, 0.12 * size, 0.78)
    s.capsule(P(0.92, 0.86 + 0.14 * (1 - wool), 0), P(1.24, 0.84 + 0.18 * (1 - wool), 0), 0.26 * size * w1, 0.19 * size * w1, 0.12 * size, 0.66)
    o = P(1.30, 1.22, 0)
    face = 0.86 if kind == 'calf' else 1.0
    pitch = -62
    q = np.radians(pitch)
    H = lambda u, v, z: o + size * hd * V(np.cos(q) * u * face - np.sin(q) * v, np.sin(q) * u * face + np.cos(q) * v, z)
    s.loft([(x * size * hd * face, *(np.array(r[:4]) * size * hd * np.array([1, 1, 1, 0.94 if kind != 'bull' else 1])), *r[4:]) for x, *r in [
        (-0.18, 0.04, -0.03, 0.0, 0.06, 2, 2),
        (-0.13, 0.15, -0.12, 0.0, 0.15, 2, 2),
        (0.00, 0.20, -0.20, 0.02, 0.195, 2.2, 2.2),
        (0.14, 0.175, -0.21, 0.01, 0.185, 2.4, 2.2),
        (0.27, 0.125, -0.18, 0.0, 0.145, 2.5, 2.3),
        (0.40, 0.095, -0.145, -0.01, 0.112, 2.5, 2.3),
        (0.50, 0.085, -0.125, -0.01, 0.105, 2.6, 2.4),
        (0.56, 0.055, -0.095, -0.02, 0.085, 2.4, 2.3),
        (0.585, 0.0, -0.06, -0.025, 0.035, 2, 2),
    ]], k=0.06 * size, origin=o, pitch=pitch)
    z = size * hd
    if wool > 0.3:
        # Wool on the crown between the horns, beard and throat mane.
        a = 0.55 + 0.45 * wool
        s.ellipsoid(H(-0.16, 0.06, 0), V(0.22, 0.15, 0.215) * z * a, 0.07 * z, -35)
        s.ellipsoid(H(0.03, 0.10, 0), V(0.22, 0.10, 0.18) * z * a, 0.07 * z, -62)
        s.capsule(P(1.33, 0.78, 0), P(1.30, 0.78 - 0.28 * wool, 0), 0.15 * z * a, 0.05 * z, 0.08 * z, 0.66)
        s.capsule(P(1.16, 0.80, 0), P(0.98, 0.72 - 0.14 * wool, 0), 0.20 * z * a, 0.13 * z * a, 0.12 * z, 0.66)
    # Fore legs: heavy wool to the knee, then thin.
    g = size
    s.ellipsoid(P(0.58, 1.02, 0.20), V(0.29, 0.42, 0.19 * girth) * g, 0.10 * g, 10)
    s.capsule(P(0.51, 0.78, 0.235), P(0.595, 0.47, 0.215), (0.125 + 0.06 * wool) * g, (0.082 + 0.043 * wool) * g, 0.06 * g, 0.85)
    thin = 1.0 if kind != 'calf' else 1.12
    s.chain([(*P(x, y, zz), r * g * thin) for x, y, zz, r in [(0.595, 0.50, 0.205, 0.085), (0.61, 0.40, 0.20, 0.068), (0.605, 0.32, 0.20, 0.050), (0.60, 0.18, 0.20, 0.046), (0.605, 0.115, 0.20, 0.051), (0.632, 0.070, 0.20, 0.046)]], 0.03 * g)
    s.capsule(P(0.645, 0.055, 0.20), P(0.668, 0.0, 0.20), 0.050 * g, 0.066 * g, 0.012 * g, 0.92)
    # Hind legs: smooth ham, narrow hock.
    s.ellipsoid(P(-0.90, 1.00, 0.165), V(0.29, 0.31, 0.15 * girth) * g, 0.10 * g, 25)
    s.capsule(P(-0.84, 0.94, 0.19), P(-0.72, 0.78, 0.215), 0.215 * g, 0.15 * g, 0.07 * g, 0.66)
    s.capsule(P(-0.74, 0.78, 0.215), P(-0.99, 0.58, 0.20), 0.15 * g, 0.085 * g, 0.06 * g, 0.66)
    s.capsule(P(-1.04, 0.95, 0.16), P(-1.05, 0.62, 0.19), 0.165 * g, 0.075 * g, 0.07 * g, 0.62)
    s.chain([(*P(x, y, zz), r * g * thin, fl) for x, y, zz, r, fl in [(-0.98, 0.60, 0.20, 0.084, 0.75), (-1.065, 0.49, 0.195, 0.070, 0.75), (-1.055, 0.39, 0.195, 0.053, 0.8), (-1.02, 0.20, 0.195, 0.046, 1), (-1.01, 0.12, 0.195, 0.051, 1), (-0.985, 0.072, 0.195, 0.045, 1)]], 0.03 * g)
    s.capsule(P(-0.972, 0.055, 0.195), P(-0.950, 0.0, 0.195), 0.048 * g, 0.063 * g, 0.012 * g, 0.92)
    s.ellipsoid(P(-0.60, 1.30, 0.225), V(0.10, 0.07, 0.07) * g, 0.08 * g, 0)
    s.capsule(P(-0.52, 0.98, 0.30), P(-0.64, 0.80, 0.27), 0.05 * g, 0.05 * g, 0.08 * g, 0.8)
    s.ellipsoid(P(-0.40, 1.16, 0.37), V(0.17, 0.15, 0.045) * g, 0.09 * g, 20, True)
    # Flat soles.
    s.add(lambda x, y, z: y, (-1.3, -0.1, 0), (1, 0.0, 0.4), 0.0, True)

    j = dict(hips=P(-0.80, 1.16, 0), belly=P(-0.22, 1.10, 0), chest=P(0.36, 1.12, 0), neck0=P(0.72, 1.04, 0), neck1=P(0.90, 1.10, 0), neck2=P(1.05, 1.17, 0), head=H(-0.16, -0.06, 0), nose=H(0.58, -0.02, 0), jaw=H(0.10, -0.12, 0), chin=H(0.5, -0.12, 0),
             ear=H(-0.02, 0.0, 0.17), tail0=P(-1.21, 1.14, 0), tail1=P(-1.27, 0.95, 0), tail2=P(-1.27, 0.62, 0),
             f0=P(0.60, 1.20, 0.17), f1=P(0.49, 0.80, 0.215), f2=P(0.605, 0.40, 0.20), f3=P(0.605, 0.12, 0.20), f4=P(0.65, 0.0, 0.20),
             h0=P(-0.88, 1.10, 0.15), h1=P(-0.70, 0.78, 0.205), h2=P(-1.055, 0.50, 0.195), h3=P(-1.01, 0.12, 0.195), h4=P(-0.965, 0.0, 0.195))
    e, rg = rig(j, dict(hips=0.34 * g, belly=0.42 * g, chest=0.46 * g, neck0=0.36 * g, neck1=0.30 * g, neck2=0.27 * g, head=0.21 * g, jaw=0.045 * g, tail=0.03, f=[0.17 * g, 0.12 * g, 0.06 * g, 0.06 * g], h=[0.20 * g, 0.12 * g, 0.06 * g, 0.06 * g]))

    U = lambda p: p / size - [0, dy, 0]

    def regions(p):
        """Cape edge, neck, crown, beard, fore leg wool, in unscaled coordinates."""
        q = U(p)
        x, y, az = q[:, 0], q[:, 1], np.abs(q[:, 2])
        jag = fbm(q, 5, 3) * 0.10
        cape = step(-0.02, 0.26, x + jag - 0.22 * (1.25 - y) * (y < 1.25))
        neck = step(0.62, 1.05, x + jag * 0.6)
        local = p - o
        u, v = (local[:, 0] * np.cos(q0) + local[:, 1] * np.sin(q0)) / z, (-local[:, 0] * np.sin(q0) + local[:, 1] * np.cos(q0)) / z
        head = step(-0.22, -0.10, u) * (x > 1.0)
        crown = head * step(0.22, 0.02, u) * step(-0.06, 0.06, v)
        beard = step(0.96, 0.80, y) * step(0.86, 1.05, x) * step(-0.10, -0.17, v)
        legw = step(0.96, 0.80, y) * step(0.36, 0.46, y) * (x > 0.2) * (x < 0.86)
        return x, y, az, cape, neck, head, crown, beard, legw, u, v

    q0 = q

    def hair(p):
        x, y, az, cape, neck, head, crown, beard, legw, u, v = regions(p)
        belly = step(0.70, 0.58, y) * (x > 0.0) * cape
        L = 0.030 + 0.045 * cape + 0.03 * neck + 0.05 * crown + 0.12 * beard + 0.055 * legw + 0.04 * belly
        d = 0.10 + 0.75 * cape + 0.3 * neck + 0.9 * crown + 1.7 * beard + 1.1 * legw + 0.5 * belly
        facebare = head * (1 - crown) * step(0.05, 0.2, u) * (1 - beard)
        d *= 1 - 0.97 * facebare
        d *= step(0.30, 0.42, y)
        L *= 1 - 0.6 * facebare
        k = 0.35 + 0.65 * wool
        return dict(density=d * (0.25 + 0.75 * wool), length=L * size * k, width=(0.0135 + 0.003 * cape + 0.006 * beard) * size, lift=0.16 + 0.12 * cape + 0.35 * crown, hang=np.clip(0.12 + 0.18 * cape + 0.35 * neck + 0.8 * beard + 0.6 * legw + 0.5 * belly - 0.1 * crown, 0, 1), mess=0.5, vary=0.2)

    def flow(p, n):
        x, y, az, cape, neck, head, crown, beard, legw, u, v = regions(p)
        d = mix(V(-1, -0.42, 0), V(-0.55, -0.85, 0), neck)
        d = mix(d, V(-0.05, -1, 0), np.clip(step(0.88, 0.70, y) + legw, 0, 1))
        d = mix(d, V(0.45, 0.88, 0), head * (1 - crown) * (1 - beard))
        d = mix(d, V(0.55, -0.6, 0), crown)
        d = d + n * [0, 0, 0.3] * crown[:, None]
        d = mix(d, V(0.05, -1, 0), beard)
        return unit(d - n * (d * n).sum(1, keepdims=True) * 0.98 + 1e-6)

    def colour(p, n):
        x, y, az, cape, neck, head, crown, beard, legw, u, v = regions(p)
        t = fbm(U(p), 3.0, 11) * 0.5 + fbm(U(p), 11.0, 7) * 0.5
        dark, rear, tawny = V(0.0215, 0.0150, 0.0108), V(0.058, 0.0395, 0.0265), V(0.118, 0.080, 0.048)
        if kind == 'calf':
            c = mix(V(0.185, 0.088, 0.040), V(0.235, 0.130, 0.066), step(0.9, 0.6, y))
            c = mix(c, V(0.10, 0.050, 0.026), step(0.10, 0.5, u) * head * 0.6 + 0.35 * step(1.25, 1.5, y))
            c = mix(c, V(0.03, 0.02, 0.016), np.clip(step(0.50, 0.57, u) * head + step(0.11, 0.07, y + dy), 0, 1))
            return c * (1 + 0.30 * t)[:, None]
        # The cape bleaches to straw on the hump and stays near black below.
        high = step(0.95, 1.45, y + 0.12 * t)
        c = mix(rear, V(0.036, 0.0245, 0.0165), step(1.05, 0.74, y + 0.06 * t) * 0.85)
        c = mix(c, V(0.098, 0.070, 0.046), step(1.18, 1.45, y + 0.10 * t) * 0.55)
        c = mix(c, V(0.034, 0.023, 0.016), step(-0.98, -1.18, x) * 0.5)
        c = mix(c, mix(dark * 1.25, tawny, high * (0.8 if kind == 'bull' else 0.65)), cape)
        c = mix(c, dark * 1.1, np.clip(neck * step(1.52, 1.25, y) + step(1.0, 1.2, x), 0, 1))
        c = mix(c, dark * 0.8, np.clip(beard + legw * 0.9 + step(0.55, 0.42, y), 0, 1))
        c = mix(c, V(0.040, 0.023, 0.013), crown * 0.8)
        c = mix(c, V(0.014, 0.011, 0.010), step(0.46, 0.54, u) * head + step(0.10, 0.07, y + dy))
        return c * (1 + 0.42 * t)[:, None]

    x = []
    if kind != 'calf':
        b = kind == 'bull'
        horn = curve([H(-0.06, 0.03, 0.14), H(-0.055, 0.02, 0.24), H(-0.09, 0.045, 0.32 if b else 0.30), H(-0.16, 0.09, 0.345 if b else 0.315), H(-0.24, 0.125, 0.31 if b else 0.255)], 8)
        v, f = tube(horn, np.linspace(1, 0.12, 8) ** 0.75 * (0.060 if b else 0.040) * z, 8)
        x += both('horn', v, f, 'head', lambda q: mix(V(0.035, 0.03, 0.026), V(0.012, 0.010, 0.009), step(0.16 * z, 0.3 * z, np.abs(q[:, 2]))), gloss=0.7)
    v, f = leaf(H(-0.01, -0.03, 0.15), H(-0.06, -0.10, 0.33 if kind != 'calf' else 0.36), H(0.5, 0.1, 0.5) - o, 0.10 * z)
    x += both('ear', v, f, 'ear{}', (0.024, 0.015, 0.010) if kind != 'calf' else (0.15, 0.072, 0.034))
    v, f = ball(H(0.17, 0.03, 0.168 if kind != 'calf' else 0.162), 0.022 * z)
    x += both('eye', v, f, 'head', (0.004, 0.003, 0.003), gloss=1.0, near=True)
    # Tail: thin, with a tassel.
    tail = curve([P(-1.20, 1.17, 0), P(-1.265, 1.05, 0), P(-1.28, 0.88, 0), P(-1.275, 0.70, 0), P(-1.27, 0.52, 0)], 9)
    v, f = tube(tail, np.array([0.030, 0.021, 0.016, 0.013, 0.013, 0.022, 0.028, 0.022, 0.004]) * size, 6)
    x.append(dict(name='tail', v=v, f=f, bone=tail_bone(j), c=(0.05, 0.03, 0.018) if kind != 'calf' else (0.15, 0.072, 0.034)))

    def soft(p):
        q = U(p)
        return np.where(q[:, 1] < 0.55, 0.10, 0.75) * (1 - 0.75 * step(1.16, 1.24, q[:, 0]))

    keep = lambda p: 0.15 + 0.85 * np.clip(step(1.0, 1.2, U(p)[:, 0]) * 0.6 + step(0.75, 0.55, U(p)[:, 1]) * 0.45, 0, 1)
    return SimpleNamespace(solid=s, extras=x, envelope=e, rig=rg, hair=hair, flow=flow, colour=colour, wool=lambda p: np.clip(regions(p)[3] + regions(p)[5], 0, 1) * (0.35 + 0.65 * wool), gloss=lambda p: np.clip(step(0.47, 0.53, regions(p)[9]) * regions(p)[5] + step(0.09, 0.07, p[:, 1] / size), 0, 1) * 0.6,
                           soft=soft, keep=keep, rounds=70, size=size, span=3.7 * size**0.8, mid=0.1 * size, height=1.8 * size, cell=0.018 * size**0.5, locks=int(6000 * max(wool, 0.22)), levels=[2300, 800, 330])


def tail_bone(j):
    """Skin weights along the tail."""
    from wildlife_build import B, BONES

    def w(p):
        o = np.zeros((len(p), len(BONES)))
        t = np.linalg.norm(p - j['tail0'], axis=1) / np.linalg.norm(j['tail1'] - j['tail0'])
        o[:, B['hips']] = step(0.35, 0.0, t)
        o[:, B['tail1']] = step(0.6, 1.4, t)
        o[:, B['tail0']] = 1 - o.sum(1)
        return o

    return w


def hoofed(size, trunk, neck, head, nose_pitch, face, fore, hind, extra=None, neck_flat=0.74, hz=1.0):
    """
    A slender hoofed animal, drawn with the neck half way between grazing and alert so the skin bends little either way.
    trunk: loft rows. neck: (x, y, r) from chest to poll. head: poll joint (x, y). face: loft rows along the face.
    fore, hind: (x, y, z, r, flat) from shoulder or hip to the toe; the third to fifth are elbow, knee, fetlock.
    """
    s = Solid()
    k = size
    s.loft([(x * k, t * k, b * k, m * k, w * k * hz, nu, nl) for x, t, b, m, w, nu, nl in trunk], k=0.04 * k)
    for p, q in zip(neck, neck[1:]):
        s.capsule(V(p[0], p[1], 0) * k, V(q[0], q[1], 0) * k, p[2] * k, q[2] * k, 0.07 * k, neck_flat)
    o = V(head[0], head[1], 0) * k
    a = np.radians(nose_pitch)
    H = lambda u, v, z=0.0: o + k * V(np.cos(a) * u - np.sin(a) * v, np.sin(a) * u + np.cos(a) * v, z)
    s.loft([(x * k, *(np.array(r[:4]) * k), *r[4:]) for x, *r in face], k=0.035 * k, origin=o, pitch=nose_pitch)
    for leg in (fore, hind):
        top, *rest = leg
        # Shoulder and ham: flat ovals against the trunk.
        c, r, tilt = top
        s.ellipsoid(V(*c) * k, V(*r) * k, 0.07 * k, tilt)
        s.chain([(*(V(*q[:3]) * k), q[3] * k, *q[4:]) for q in rest[:-1]], 0.028 * k)
        f, h = rest[-2], rest[-1]
        s.capsule(V(h[0] - 0.012, h[1] + 0.062, h[2]) * k, V(h[0] + 0.008, 0.0, h[2]) * k, h[3] * 0.72 * k, h[3] * k, 0.01 * k, 0.85)
    if extra:
        extra(s, H, k)
    s.add(lambda x, y, z: y, (-1.6 * k, -0.1, 0), (1.6 * k, 0.0, 0.4 * k), 0.0, True)
    return s, H


def frame(p, o, pitch, k):
    """Coordinates along the face and above it, in units of the animal's size."""
    a = np.radians(pitch)
    d = p - o
    return (d[:, 0] * np.cos(a) + d[:, 1] * np.sin(a)) / k, (-d[:, 0] * np.sin(a) + d[:, 1] * np.cos(a)) / k


def seg(x, y, a, b):
    """Distance in the side view to the line a-b."""
    ax, ay = b[0] - a[0], b[1] - a[1]
    t = np.clip(((x - a[0]) * ax + (y - a[1]) * ay) / (ax * ax + ay * ay), 0, 1)
    return np.hypot(x - a[0] - t * ax, y - a[1] - t * ay), t


def tine(points, r0, r1, n=6, sides=5):
    return tube(curve(points, n), np.linspace(r0, r1, n), sides)


def join(parts):
    v, f, b = [], [], 0
    for p, q in parts:
        v.append(p)
        f.append(q + b)
        b += len(p)
    return np.vstack(v), np.vstack(f)


def flow_smooth(k, head_o, pitch, neck_x):
    """Short hair: back along the trunk, down the legs, down and back on the neck, up from the nose on the face."""

    def flow(p, n):
        x, y = p[:, 0] / k, p[:, 1] / k
        u, v = frame(p, head_o, pitch, k)
        d = mix(V(-1, -0.30, 0), V(-0.05, -1, 0), step(0.62, 0.50, y))
        d = mix(d, V(-0.75, -0.75, 0), step(neck_x, neck_x + 0.2, x))
        d = mix(d, V(-np.cos(np.radians(pitch)), -np.sin(np.radians(pitch)), 0), step(-0.02, 0.05, u) * (x > neck_x))
        return unit(d - n * (d * n).sum(1, keepdims=True) * 0.98 + 1e-6)

    return flow


def elk(kind='cow'):
    bull = kind == 'bull'
    k = 1.0 if bull else 0.88
    trunk = [
        (-0.885, 1.20, 1.06, 1.12, 0.04, 2, 2), (-0.86, 1.30, 0.98, 1.12, 0.12, 2, 2), (-0.78, 1.375, 0.92, 1.12, 0.175, 2, 2), (-0.62, 1.42, 0.90, 1.13, 0.215, 2, 2.1),
        (-0.42, 1.415, 0.875, 1.12, 0.235, 2.1, 2.2), (-0.15, 1.395, 0.825, 1.10, 0.262, 2.1, 2.2), (0.10, 1.40, 0.785, 1.08, 0.268, 2.0, 2.2), (0.28, 1.445, 0.755, 1.07, 0.25, 1.8, 2.1),
        (0.42, 1.475, 0.755, 1.07, 0.225, 1.7, 2.0), (0.55, 1.45, 0.79, 1.10, 0.195, 1.8, 2.0), (0.66, 1.39, 0.87, 1.13, 0.15, 1.9, 2.0), (0.73, 1.30, 1.00, 1.15, 0.07, 2, 2),
    ]
    n = 1.0 if bull else 0.74
    neck = [(0.50, 1.20, 0.235 * n**0.4), (0.72, 1.315, 0.195 * n), (0.96, 1.43, 0.158 * n), (1.17, 1.525, 0.122 * n**0.8)]
    head = (1.18, 1.53)
    pitch = -34
    face = [(-0.10, 0.03, -0.03, 0, 0.03, 2, 2), (-0.075, 0.075, -0.065, 0, 0.068, 2, 2), (0.0, 0.10, -0.10, 0.01, 0.082, 2.1, 2.2), (0.09, 0.092, -0.115, 0.0, 0.083, 2.2, 2.2), (0.19, 0.062, -0.105, -0.01, 0.066, 2.3, 2.2),
            (0.30, 0.044, -0.085, -0.015, 0.049, 2.3, 2.2), (0.40, 0.040, -0.075, -0.018, 0.046, 2.4, 2.3), (0.450, 0.022, -0.062, -0.02, 0.038, 2.2, 2.2), (0.468, -0.005, -0.04, -0.022, 0.015, 2, 2)]
    fore = [((0.42, 1.10, 0.150), (0.18, 0.31, 0.095), 18), (0.38, 0.98, 0.155, 0.130, 0.72), (0.350, 0.86, 0.160, 0.100, 0.75), (0.380, 0.71, 0.152, 0.062, 0.88), (0.40, 0.50, 0.143, 0.044), (0.40, 0.43, 0.143, 0.033), (0.40, 0.20, 0.143, 0.0275), (0.405, 0.125, 0.143, 0.036), (0.43, 0.075, 0.143, 0.031), (0.45, 0.0, 0.143, 0.047)]
    hind = [((-0.63, 1.12, 0.115), (0.225, 0.27, 0.105), 30), (-0.60, 1.05, 0.13, 0.165, 0.62), (-0.44, 0.90, 0.155, 0.105, 0.62), (-0.63, 0.735, 0.150, 0.080, 0.7), (-0.80, 0.585, 0.143, 0.047, 0.75), (-0.795, 0.50, 0.143, 0.037, 0.85), (-0.765, 0.20, 0.143, 0.0295), (-0.76, 0.125, 0.143, 0.037), (-0.735, 0.075, 0.143, 0.032), (-0.715, 0.0, 0.143, 0.047)]

    def extra(s, H, k):
        s.capsule(V(-0.75, 1.08, 0.110) * k, V(-0.69, 0.77, 0.145) * k, 0.150 * k, 0.085 * k, 0.09 * k, 0.65)
        s.ellipsoid(H(0.40, -0.012, 0), V(0.055, 0.045, 0.05) * k, 0.02 * k, pitch)
        # Shoulder blade, triceps, point of the hip, fold of the flank.
        s.capsule(V(0.36, 1.40, 0.115) * k, V(0.52, 1.12, 0.190) * k, 0.045 * k, 0.055 * k, 0.05 * k, 0.8)
        s.ellipsoid(V(0.36, 1.02, 0.185) * k, V(0.10, 0.13, 0.06) * k, 0.05 * k, 40)
        s.ellipsoid(V(-0.46, 1.345, 0.155) * k, V(0.07, 0.05, 0.05) * k, 0.05 * k, 0)
        s.capsule(V(-0.33, 1.02, 0.225) * k, V(-0.40, 0.90, 0.205) * k, 0.03 * k, 0.035 * k, 0.05 * k, 0.8)
        s.ellipsoid(V(-0.30, 1.22, 0.262) * k, V(0.12, 0.11, 0.030) * k, 0.06 * k, 20, True)
        s.ellipsoid(H(0.07, 0.045, 0.058), V(0.05, 0.028, 0.026) * k, 0.02 * k, pitch)
        if bull:
            s.ellipsoid(V(0.80, 1.20, 0) * k, V(0.27, 0.17, 0.10) * k, 0.09 * k, 24)

    s, H = hoofed(k, trunk, neck, head, pitch, face, fore, hind, extra)
    P = lambda x, y, z=0.0: V(x, y, z) * k
    o = P(*head)
    j = dict(hips=P(-0.58, 1.18), belly=P(-0.18, 1.12), chest=P(0.20, 1.12), neck0=P(0.46, 1.17), neck1=P(0.70, 1.29), neck2=P(0.94, 1.41), head=H(-0.05, -0.02), nose=H(0.45, -0.035), jaw=H(0.05, -0.075), chin=H(0.42, -0.08),
             ear=H(-0.045, 0.065, 0.055), tail0=P(-0.865, 1.20), tail1=P(-0.905, 1.12), tail2=P(-0.91, 1.04), f0=P(0.42, 1.22, 0.12), f1=P(0.345, 0.87, 0.155), f2=P(0.40, 0.49, 0.143), f3=P(0.405, 0.125, 0.143), f4=P(0.45, 0.0, 0.143),
             h0=P(-0.60, 1.16, 0.11), h1=P(-0.44, 0.88, 0.155), h2=P(-0.805, 0.575, 0.143), h3=P(-0.76, 0.125, 0.143), h4=P(-0.715, 0.0, 0.143))
    e, rg = rig(j, dict(hips=0.27 * k, belly=0.30 * k, chest=0.30 * k, neck0=0.21 * k, neck1=0.17 * k, neck2=0.13 * k, head=0.10 * k, jaw=0.022 * k, tail=0.03, f=[0.12 * k, 0.065 * k, 0.036 * k, 0.036 * k], h=[0.15 * k, 0.085 * k, 0.04 * k, 0.036 * k]))

    def colour(p, n):
        x, y, az = p[:, 0] / k, p[:, 1] / k, np.abs(p[:, 2]) / k
        u, v = frame(p, o, pitch, k)
        t = fbm(p / k, 4.0, 21) * 0.6 + fbm(p / k, 14.0, 23) * 0.4
        body = V(0.245, 0.165, 0.098) if bull else V(0.205, 0.132, 0.078)
        dark = V(0.050, 0.030, 0.018) if bull else V(0.088, 0.052, 0.030)
        c = mix(body, body * 0.62, step(1.06, 0.86, y + 0.05 * t))
        c = mix(c, body * 0.80, step(1.36, 1.44, y) * step(0.3, 0.0, np.abs(az)) * 0.6)
        nk = step(0.46, 0.66, x + 0.10 * (1.2 - y) + 0.05 * t)
        c = mix(c, dark, nk * (0.95 if bull else 0.72))
        c = mix(c, dark * 1.35, step(-0.05, 0.10, u) * (x > 0.9) * 0.6)
        c = mix(c, V(0.055, 0.034, 0.021), step(0.86, 0.70, y))
        c = mix(c, V(0.080, 0.050, 0.030), step(0.92, 0.80, y) * step(0.12, 0.04, az) * 0.8)
        # The pale rump, edged darker.
        d = np.hypot(x + 0.90, (y - 1.19) * 0.82)
        c = mix(c, body * 0.6, step(0.36, 0.29, d + 0.02 * t) * 0.7)
        c = mix(c, V(0.50, 0.40, 0.27), step(0.285, 0.245, d + 0.02 * t))
        c = mix(c, V(0.016, 0.013, 0.012), np.clip(step(0.435, 0.455, u) * (x > 1) + step(0.062, 0.045, y), 0, 1))
        c = mix(c, V(0.20, 0.15, 0.10), step(-0.05, -0.075, v) * step(0.30, 0.40, u) * step(0.45, 0.43, u) * 0.7)
        return c * (1 + 0.26 * t)[:, None]

    mane = lambda p: step(0.50, 0.68, p[:, 0] / k) * step(1.16, 1.02, p[:, 0] / k) * step(0.05, -0.02, (p[:, 1] / k - 1.17) - 0.47 * (p[:, 0] / k - 0.5) - (0.03 if bull else -0.02))

    def hair(p):
        m = mane(p)
        x = p[:, 0] / k
        # The rump is smooth and pale: locks would only sparkle on it.
        d = (0.08 + (1.6 if bull else 0.7) * m) * step(-0.55, -0.40, x)
        d = d * step(0.72, 0.86, p[:, 1] / k) * step(1.24, 1.14, x)
        return dict(density=d, length=(0.022 + (0.075 if bull else 0.035) * m) * k, width=(0.011 + 0.004 * m) * k, lift=0.14 + 0.1 * m, hang=0.1 + 0.6 * m, mess=0.35, vary=0.16)

    x = []
    if bull:
        beam = curve([H(-0.02, 0.075, 0.045), H(-0.08, 0.18, 0.12), H(-0.25, 0.37, 0.26), H(-0.52, 0.56, 0.37), H(-0.82, 0.70, 0.41), H(-1.08, 0.84, 0.34)], 15)
        at = lambda i: beam[i]
        up = H(0, 1) - o
        fw = H(1, 0) - o
        zz = V(0, 0, 1)
        T = [(1, 0.34, 0.72, 0.18, 0.10, 0.42), (2, 0.32, 0.62, 0.34, 0.16, 0.42), (5, 0.29, 0.42, 0.62, 0.12, 0.30), (8, 0.44, 0.08, 0.95, 0.06, 0.16), (11, 0.26, -0.08, 1.0, -0.02, 0.08)]

        def rack(sides, few):
            q = [tube(beam[::2] if few else beam, np.linspace(0.031, 0.010, 15)[::2] if few else np.linspace(0.031, 0.010, 15), sides)]
            for i, L, f, u2, z2, lift in T:
                b = at(i)
                q.append(tine([b, b + (fw * f + up * u2 + zz * z2) * L * 0.5, b + (fw * f * 0.92 + up * (u2 + lift) + zz * z2 * 0.8) * L], 0.019, 0.005, 3 if few else 6, sides))
            return join(q)

        v, f = rack(6, False)
        low = rack(3, True)
        lm = (low[0] * [1, 1, -1], low[1][:, ::-1])
        tip = lambda q: mix(V(0.115, 0.075, 0.046), V(0.42, 0.34, 0.24), step(0.55, 0.95, np.linalg.norm(q - o, axis=1) / k) * 0.35)
        r = both('antler', v, f, 'head', tip, gloss=0.6)
        r[0]['low'], r[1]['low'] = low, lm
        x += r
    v, f = leaf(H(-0.045, 0.055, 0.055), H(-0.13, 0.125, 0.20), H(0.8, 0.3, 0.6) - o, 0.085 * k)
    x += both('ear', v, f, 'ear{}', V(0.10, 0.062, 0.038))
    v, f = ball(H(0.095, 0.045, 0.078), 0.016 * k, 6)
    x += both('eye', v, f, 'head', (0.004, 0.003, 0.003), gloss=1.0, near=True)
    v, f = tube(curve([P(-0.86, 1.23), P(-0.90, 1.17), P(-0.915, 1.08)], 5), np.array([0.024, 0.026, 0.024, 0.018, 0.005]) * k, 6)
    x.append(dict(name='tail', v=v, f=f, bone=tail_bone(j), c=V(0.45, 0.35, 0.23)))
    soft = lambda p: np.where(p[:, 1] / k < 0.72, 0.08, 0.7) * (1 - 0.8 * step(1.12, 1.2, p[:, 0] / k))
    keep = lambda p: 0.1 + 0.9 * np.clip(step(1.02, 1.15, p[:, 0] / k) * 0.55 + step(0.9, 0.6, p[:, 1] / k) * 0.5, 0, 1)
    return SimpleNamespace(solid=s, extras=x, envelope=e, rig=rg, hair=hair, flow=flow_smooth(k, o, pitch, 0.6), colour=colour, wool=lambda p: mane(p) * 0.7, gloss=lambda p: np.clip(step(0.44, 0.455, frame(p, o, pitch, k)[0]) * (p[:, 0] > k) + step(0.06, 0.05, p[:, 1] / k), 0, 1) * 0.6,
                           soft=soft, keep=keep, rounds=60, size=k, span=3.6 * k, mid=0.25 * k, height=1.475 * k, cell=0.0135 * k**0.5, locks=2200 if bull else 700, levels=[2200, 760, 330])


def pronghorn(kind='doe'):
    buck = kind == 'buck'
    k = 1.0 if buck else 0.94
    trunk = [
        (-0.565, 0.755, 0.66, 0.70, 0.03, 2, 2), (-0.545, 0.81, 0.61, 0.70, 0.085, 2, 2), (-0.48, 0.855, 0.575, 0.70, 0.125, 2, 2), (-0.36, 0.882, 0.565, 0.70, 0.145, 2, 2.1),
        (-0.20, 0.875, 0.55, 0.69, 0.157, 2.1, 2.2), (0.00, 0.868, 0.51, 0.67, 0.172, 2.1, 2.2), (0.15, 0.875, 0.47, 0.66, 0.170, 2.0, 2.1), (0.27, 0.89, 0.455, 0.66, 0.150, 1.8, 2.0),
        (0.37, 0.875, 0.49, 0.67, 0.120, 1.8, 2.0), (0.44, 0.83, 0.55, 0.69, 0.085, 1.9, 2.0), (0.48, 0.77, 0.62, 0.70, 0.03, 2, 2),
    ]
    neck = [(0.33, 0.73, 0.140), (0.46, 0.80, 0.108), (0.60, 0.88, 0.085), (0.715, 0.95, 0.072)]
    head = (0.725, 0.955)
    pitch = -30
    face = [(-0.062, 0.02, -0.02, 0, 0.02, 2, 2), (-0.045, 0.048, -0.045, 0, 0.045, 2, 2), (0.0, 0.066, -0.068, 0.005, 0.056, 2.1, 2.2), (0.06, 0.062, -0.075, 0.0, 0.058, 2.2, 2.2), (0.12, 0.042, -0.068, -0.005, 0.046, 2.3, 2.2),
            (0.19, 0.030, -0.055, -0.01, 0.033, 2.3, 2.2), (0.245, 0.026, -0.047, -0.01, 0.029, 2.4, 2.3), (0.275, 0.012, -0.036, -0.012, 0.022, 2.2, 2.2), (0.285, -0.004, -0.022, -0.012, 0.008, 2, 2)]
    fore = [((0.27, 0.66, 0.092), (0.105, 0.185, 0.058), 18), (0.24, 0.58, 0.095, 0.075, 0.7), (0.225, 0.51, 0.095, 0.056, 0.75), (0.245, 0.41, 0.090, 0.033, 0.9), (0.255, 0.30, 0.086, 0.026), (0.255, 0.255, 0.086, 0.0195), (0.255, 0.11, 0.086, 0.0165), (0.257, 0.075, 0.086, 0.022), (0.27, 0.045, 0.086, 0.019), (0.283, 0.0, 0.086, 0.028)]
    hind = [((-0.40, 0.70, 0.073), (0.135, 0.165, 0.066), 30), (-0.38, 0.65, 0.082, 0.102, 0.62), (-0.285, 0.565, 0.098, 0.068, 0.62), (-0.40, 0.455, 0.094, 0.047, 0.7), (-0.515, 0.36, 0.088, 0.0275, 0.75), (-0.51, 0.305, 0.088, 0.022, 0.85), (-0.49, 0.115, 0.088, 0.0175), (-0.488, 0.075, 0.088, 0.0225), (-0.473, 0.045, 0.088, 0.0195), (-0.46, 0.0, 0.088, 0.028)]

    def extra(s, H, k):
        s.capsule(V(-0.475, 0.67, 0.070) * k, V(-0.44, 0.475, 0.090) * k, 0.092 * k, 0.052 * k, 0.055 * k, 0.65)
        s.ellipsoid(H(0.045, 0.030, 0.043), V(0.032, 0.020, 0.018) * k, 0.012 * k, pitch)
        s.capsule(V(0.23, 0.845, 0.072) * k, V(0.335, 0.67, 0.118) * k, 0.028 * k, 0.034 * k, 0.03 * k, 0.8)
        s.ellipsoid(V(0.232, 0.61, 0.112) * k, V(0.06, 0.08, 0.038) * k, 0.03 * k, 40)
        s.ellipsoid(V(-0.265, 0.835, 0.095) * k, V(0.042, 0.03, 0.03) * k, 0.03 * k, 0)
        s.ellipsoid(V(-0.19, 0.76, 0.160) * k, V(0.075, 0.07, 0.018) * k, 0.04 * k, 20, True)

    s, H = hoofed(k, trunk, neck, head, pitch, face, fore, hind, extra)
    P = lambda x, y, z=0.0: V(x, y, z) * k
    o = P(*head)
    j = dict(hips=P(-0.36, 0.73), belly=P(-0.10, 0.70), chest=P(0.13, 0.70), neck0=P(0.30, 0.715), neck1=P(0.44, 0.79), neck2=P(0.58, 0.87), head=H(-0.03, -0.01), nose=H(0.275, -0.02), jaw=H(0.03, -0.05), chin=H(0.26, -0.05),
             ear=H(-0.03, 0.045, 0.036), tail0=P(-0.55, 0.77), tail1=P(-0.58, 0.72), tail2=P(-0.59, 0.67), f0=P(0.27, 0.74, 0.075), f1=P(0.225, 0.515, 0.095), f2=P(0.255, 0.295, 0.086), f3=P(0.257, 0.075, 0.086), f4=P(0.283, 0.0, 0.086),
             h0=P(-0.385, 0.71, 0.07), h1=P(-0.285, 0.555, 0.098), h2=P(-0.515, 0.355, 0.088), h3=P(-0.488, 0.075, 0.088), h4=P(-0.46, 0.0, 0.088))
    e, rg = rig(j, dict(hips=0.17 * k, belly=0.19 * k, chest=0.19 * k, neck0=0.125 * k, neck1=0.095 * k, neck2=0.075 * k, head=0.062 * k, jaw=0.014 * k, tail=0.02, f=[0.075 * k, 0.04 * k, 0.022 * k, 0.022 * k], h=[0.095 * k, 0.052 * k, 0.025 * k, 0.022 * k]))

    def colour(p, n):
        x, y, az = p[:, 0] / k, p[:, 1] / k, np.abs(p[:, 2]) / k
        u, v = frame(p, o, pitch, k)
        t = fbm(p / k, 7.0, 31) * 0.6 + fbm(p / k, 22.0, 33) * 0.4
        tan, white = V(0.300, 0.172, 0.088), V(0.60, 0.54, 0.45)
        c = np.tile(tan, (len(p), 1))
        # White belly and lower flank, cut straight; white rump; two white bars on the throat.
        c = mix(c, white, step(0.655, 0.635, y + 0.012 * t - 0.10 * np.clip(x + 0.05, 0, 1)) * step(0.42, 0.47, y) * step(0.24, 0.17, x) * step(-0.40, -0.30, x))
        c = mix(c, white, step(0.10, 0.06, az) * step(0.66, 0.60, y) * step(0.30, 0.2, x))
        d = np.hypot(x + 0.565, (y - 0.745) * 0.85)
        c = mix(c, white * 1.05, step(0.165, 0.145, d + 0.01 * t))
        front = step(0.012, -0.02, (y - 0.73) - 0.57 * (x - 0.33))
        for b in (0.475, 0.60):
            c = mix(c, white, step(0.032, 0.020, np.abs(x - b + 0.3 * (y - 0.75))) * front * (u < 0.03))
        c = mix(c, white, step(0.36, 0.40, x) * step(0.62, 0.58, y))
        c = mix(c, white * 0.9, step(-0.028, -0.042, v) * step(-0.02, 0.01, u) * step(0.27, 0.24, u))
        if buck:
            c = mix(c, V(0.020, 0.015, 0.012), step(0.075, 0.10, u) * step(-0.028, -0.010, v) * 0.95)
            c = mix(c, V(0.020, 0.015, 0.012), step(0.030, 0.018, np.hypot(u - 0.015, v + 0.055)))
        else:
            c = mix(c, V(0.07, 0.045, 0.03), step(0.17, 0.25, u))
        c = mix(c, tan * 0.85, step(0.45, 0.38, y))
        c = mix(c, V(0.02, 0.016, 0.014), np.clip(step(0.265, 0.277, u) + step(0.040, 0.028, y), 0, 1))
        c = mix(c, V(0.11, 0.065, 0.036), step(0.03, 0.0, np.abs((y - 0.84) - 0.57 * (x - 0.42))) * step(0.36, 0.42, x) * 0.5)
        return c * (1 + 0.18 * t)[:, None]

    def hair(p):
        x, y = p[:, 0] / k, p[:, 1] / k
        ridge = step(0.05, 0.02, np.abs(p[:, 2]) / k) * step(0.30, 0.38, x) * step(0.72, 0.66, x) * (y > 0.80)
        d = 0.08 * step(-0.42, -0.30, x) + 1.2 * ridge
        return dict(density=d * step(0.42, 0.52, y) * step(0.72, 0.68, x), length=(0.016 + 0.03 * ridge) * k, width=np.full(len(p), 0.007 * k), lift=0.14 + 0.5 * ridge, hang=np.full(len(p), 0.1), mess=0.3, vary=0.12)

    x = []
    z = V(0, 0, 1)
    if buck:
        main = [H(0.015, 0.055, 0.040), H(0.0, 0.16, 0.058), H(-0.02, 0.26, 0.085), H(-0.055, 0.335, 0.085), H(-0.095, 0.345, 0.055)]
        prong = [H(0.0, 0.17, 0.060), H(0.045, 0.215, 0.075), H(0.065, 0.255, 0.078)]
        horns = join([tine(main, 0.024, 0.005, 8, 7), tine(prong, 0.017, 0.004, 4, 5)])
    else:
        horns = tine([H(0.0, 0.05, 0.038), H(-0.015, 0.10, 0.045), H(-0.03, 0.135, 0.045)], 0.010, 0.003, 4, 5)
    x += both('horn', *horns, 'head', (0.018, 0.015, 0.013), gloss=0.5)
    v, f = leaf(H(-0.03, 0.045, 0.036), H(-0.085, 0.135, 0.085), H(0.8, 0.2, 0.5) - o, 0.048 * k)
    x += both('ear', v, f, 'ear{}', V(0.24, 0.15, 0.085))
    v, f = ball(H(0.050, 0.028, 0.055), 0.0145 * k, 6)
    x += both('eye', v, f, 'head', (0.004, 0.003, 0.003), gloss=1.0, near=True)
    v, f = tube(curve([P(-0.545, 0.79), P(-0.58, 0.745), P(-0.592, 0.69)], 5), np.array([0.018, 0.022, 0.02, 0.014, 0.004]) * k, 6)
    x.append(dict(name='tail', v=v, f=f, bone=tail_bone(j), c=V(0.50, 0.43, 0.34)))
    soft = lambda p: np.where(p[:, 1] / k < 0.42, 0.10, 0.7) * (1 - 0.8 * step(0.69, 0.73, p[:, 0] / k))
    keep = lambda p: 0.3 + 0.7 * np.clip(step(0.60, 0.70, p[:, 0] / k) * 0.6 + step(0.56, 0.4, p[:, 1] / k) * 0.4, 0, 1)
    return SimpleNamespace(solid=s, extras=x, envelope=e, rig=rg, hair=hair, flow=flow_smooth(k * 0.62, o, pitch, 0.6), colour=colour, wool=lambda p: np.zeros(len(p)), gloss=lambda p: np.clip(step(0.268, 0.278, frame(p, o, pitch, k)[0]) + step(0.036, 0.028, p[:, 1] / k), 0, 1) * 0.6,
                           soft=soft, keep=keep, rounds=60, size=k, span=2.2 * k, mid=0.16 * k, height=0.89 * k, cell=0.0085, locks=700, levels=[2300, 760, 330])


def bighorn(kind='ewe'):
    ram = kind == 'ram'
    k = 1.0 if ram else 0.84
    trunk = [
        (-0.62, 0.83, 0.70, 0.76, 0.04, 2, 2), (-0.60, 0.90, 0.64, 0.76, 0.11, 2, 2), (-0.52, 0.955, 0.60, 0.76, 0.16, 2, 2), (-0.38, 0.985, 0.585, 0.76, 0.19, 2, 2.1),
        (-0.20, 0.975, 0.565, 0.75, 0.21, 2.1, 2.2), (0.02, 0.97, 0.53, 0.73, 0.225, 2.1, 2.2), (0.18, 0.99, 0.505, 0.72, 0.220, 2.0, 2.1), (0.31, 1.005, 0.50, 0.72, 0.195, 1.8, 2.0),
        (0.43, 0.985, 0.535, 0.74, 0.160, 1.8, 2.0), (0.51, 0.94, 0.60, 0.76, 0.115, 1.9, 2.0), (0.56, 0.86, 0.68, 0.77, 0.04, 2, 2),
    ]
    b = 1.0 if ram else 0.82
    neck = [(0.37, 0.80, 0.185 * b), (0.52, 0.89, 0.155 * b), (0.66, 0.985, 0.130 * b), (0.775, 1.06, 0.108 * b)]
    head = (0.79, 1.07)
    pitch = -40
    face = [(-0.085, 0.03, -0.03, 0, 0.03, 2, 2), (-0.06, 0.07, -0.06, 0, 0.066, 2, 2), (0.0, 0.092, -0.09, 0.008, 0.078, 2.2, 2.2), (0.07, 0.082, -0.095, 0.0, 0.074, 2.3, 2.2), (0.14, 0.056, -0.085, -0.005, 0.056, 2.3, 2.2),
            (0.21, 0.042, -0.07, -0.01, 0.044, 2.3, 2.2), (0.27, 0.036, -0.060, -0.012, 0.040, 2.4, 2.3), (0.31, 0.016, -0.046, -0.014, 0.030, 2.2, 2.2), (0.322, -0.004, -0.028, -0.014, 0.012, 2, 2)]
    fore = [((0.30, 0.74, 0.120), (0.13, 0.21, 0.075), 18), (0.27, 0.65, 0.125, 0.098, 0.72), (0.25, 0.565, 0.125, 0.074, 0.75), (0.275, 0.46, 0.120, 0.047, 0.9), (0.285, 0.335, 0.115, 0.036), (0.285, 0.285, 0.115, 0.028), (0.285, 0.13, 0.115, 0.024), (0.288, 0.085, 0.115, 0.031), (0.303, 0.052, 0.115, 0.027), (0.318, 0.0, 0.115, 0.038)]
    hind = [((-0.43, 0.77, 0.095), (0.165, 0.19, 0.085), 30), (-0.41, 0.72, 0.105, 0.128, 0.62), (-0.30, 0.61, 0.125, 0.085, 0.64), (-0.43, 0.495, 0.120, 0.060, 0.7), (-0.55, 0.385, 0.115, 0.038, 0.75), (-0.545, 0.325, 0.115, 0.031, 0.85), (-0.525, 0.13, 0.115, 0.025), (-0.522, 0.085, 0.115, 0.031), (-0.505, 0.052, 0.115, 0.027), (-0.49, 0.0, 0.115, 0.038)]

    def extra(s, H, k):
        s.capsule(V(-0.515, 0.73, 0.088) * k, V(-0.47, 0.515, 0.115) * k, 0.112 * k, 0.065 * k, 0.065 * k, 0.65)
        s.capsule(V(0.26, 0.95, 0.10) * k, V(0.38, 0.76, 0.155) * k, 0.034 * k, 0.042 * k, 0.04 * k, 0.8)
        s.ellipsoid(V(0.26, 0.69, 0.150) * k, V(0.075, 0.095, 0.045) * k, 0.04 * k, 40)
        s.ellipsoid(V(-0.30, 0.93, 0.125) * k, V(0.05, 0.035, 0.035) * k, 0.04 * k, 0)
        s.ellipsoid(V(-0.21, 0.84, 0.212) * k, V(0.09, 0.08, 0.022) * k, 0.045 * k, 20, True)
        if ram:
            s.ellipsoid(H(0.0, 0.075, 0), V(0.075, 0.045, 0.075) * k, 0.03 * k, pitch)

    s, H = hoofed(k, trunk, neck, head, pitch, face, fore, hind, extra, hz=1.0)
    P = lambda x, y, z=0.0: V(x, y, z) * k
    o = P(*head)
    j = dict(hips=P(-0.40, 0.81), belly=P(-0.11, 0.77), chest=P(0.15, 0.77), neck0=P(0.33, 0.785), neck1=P(0.49, 0.875), neck2=P(0.64, 0.97), head=H(-0.04, -0.015), nose=H(0.31, -0.025), jaw=H(0.035, -0.065), chin=H(0.29, -0.065),
             ear=H(-0.045, 0.03, 0.062), tail0=P(-0.605, 0.86), tail1=P(-0.635, 0.80), tail2=P(-0.64, 0.75), f0=P(0.30, 0.83, 0.10), f1=P(0.25, 0.57, 0.125), f2=P(0.285, 0.33, 0.115), f3=P(0.288, 0.085, 0.115), f4=P(0.318, 0.0, 0.115),
             h0=P(-0.415, 0.79, 0.09), h1=P(-0.30, 0.60, 0.125), h2=P(-0.55, 0.38, 0.115), h3=P(-0.522, 0.085, 0.115), h4=P(-0.49, 0.0, 0.115))
    e, rg = rig(j, dict(hips=0.22 * k, belly=0.25 * k, chest=0.24 * k, neck0=0.17 * k, neck1=0.14 * k, neck2=0.115 * k, head=0.09 * k, jaw=0.018 * k, tail=0.025, f=[0.10 * k, 0.055 * k, 0.03 * k, 0.03 * k], h=[0.12 * k, 0.068 * k, 0.033 * k, 0.03 * k]))

    def colour(p, n):
        x, y, az = p[:, 0] / k, p[:, 1] / k, np.abs(p[:, 2]) / k
        u, v = frame(p, o, pitch, k)
        t = fbm(p / k, 6.0, 41) * 0.6 + fbm(p / k, 20.0, 43) * 0.4
        coat = V(0.160, 0.108, 0.070) if ram else V(0.205, 0.148, 0.100)
        white = V(0.56, 0.51, 0.44)
        c = mix(coat, coat * 0.62, step(0.70, 0.52, y + 0.04 * t))
        c = mix(c, coat * 0.8, step(0.42, 0.62, x) * (0.8 if ram else 0.3))
        c = mix(c, white * 0.9, step(0.10, 0.05, az) * step(0.62, 0.56, y) * step(0.34, 0.22, x))
        c = mix(c, coat * 0.42, step(0.50, 0.40, y))
        # White down the back of every leg.
        lx = np.where(x > -0.1, 0.275, np.interp(y, [0, 0.38, 0.6], [-0.53, -0.565, -0.52]))
        c = mix(c, white * 0.85, step(0.0, -0.016, x - lx) * step(0.52, 0.44, y))
        d = np.hypot(x + 0.62, (y - 0.80) * 0.85)
        c = mix(c, white * 1.05, step(0.175, 0.150, d + 0.012 * t))
        c = mix(c, white * 0.95, step(0.20, 0.255, u))
        c = mix(c, V(0.03, 0.024, 0.021), np.clip(step(0.305, 0.316, u) * 0.8 + step(0.050, 0.036, y), 0, 1))
        return c * (1 + 0.20 * t)[:, None]

    def hair(p):
        x, y = p[:, 0] / k, p[:, 1] / k
        return dict(density=(0.15 * step(-0.46, -0.34, x) + 0.4 * step(0.40, 0.56, x)) * step(0.5, 0.6, y) * step(0.78, 0.72, x), length=np.full(len(p), 0.022 * k), width=np.full(len(p), 0.009 * k), lift=np.full(len(p), 0.16), hang=np.full(len(p), 0.15), mess=0.35, vary=0.13)

    x = []
    if ram:
        # Near full curl: back, down, forward and up beside the eye, drifting outward.
        c0 = H(-0.05, -0.045)
        n = 17
        a = np.radians(np.linspace(72, 388, n))
        r = np.linspace(0.148, 0.128, n)
        path = np.array([c0 + k * V(np.cos(b) * q * 1.05, np.sin(b) * q, 0.052 + 0.115 * (i / (n - 1)) ** 0.8 + 0.03 * np.sin(np.pi * i / (n - 1))) for i, (b, q) in enumerate(zip(a, r))])
        rad = np.interp(np.linspace(0, 1, n), [0, 0.5, 0.85, 1], [0.060, 0.047, 0.026, 0.008]) * k
        v, f = tube(path, rad, 8)
        v[: n * 8] += (np.sin(np.repeat(np.arange(n), 8) * 2.4) * 0.05)[:, None] * (v[: n * 8] - np.repeat(path, 8, 0))
        r2 = both('horn', v, f, 'head', lambda q: mix(V(0.165, 0.118, 0.074), V(0.09, 0.062, 0.040), 0.5 + 0.5 * fbm(q, 30, 5)), gloss=0.35)
        lo = tube(path[::3], rad[::3], 5)
        r2[0]['low'], r2[1]['low'] = lo, (lo[0] * [1, 1, -1], lo[1][:, ::-1])
        x += r2
    else:
        x += both('horn', *tine([H(-0.01, 0.075, 0.035), H(-0.07, 0.16, 0.05), H(-0.16, 0.20, 0.07)], 0.018, 0.005, 6, 6), 'head', (0.10, 0.072, 0.048), gloss=0.35)
    v, f = leaf(H(-0.045, 0.02, 0.062), H(-0.105, 0.03, 0.155), H(0.8, 0.3, 0.3) - o, 0.05 * k)
    x += both('ear', v, f, 'ear{}', V(0.17, 0.12, 0.08))
    v, f = ball(H(0.065, 0.035, 0.070), 0.0145 * k, 6)
    x += both('eye', v, f, 'head', (0.012, 0.007, 0.004), gloss=1.0, near=True)
    v, f = tube(curve([P(-0.60, 0.875), P(-0.64, 0.83), P(-0.648, 0.77)], 4), np.array([0.018, 0.018, 0.014, 0.004]) * k, 6)
    x.append(dict(name='tail', v=v, f=f, bone=tail_bone(j), c=V(0.055, 0.038, 0.026)))
    soft = lambda p: np.where(p[:, 1] / k < 0.47, 0.10, 0.7) * (1 - 0.8 * step(0.74, 0.79, p[:, 0] / k))
    keep = lambda p: 0.3 + 0.7 * np.clip(step(0.62, 0.76, p[:, 0] / k) * 0.6 + step(0.6, 0.42, p[:, 1] / k) * 0.4, 0, 1)
    return SimpleNamespace(solid=s, extras=x, envelope=e, rig=rg, hair=hair, flow=flow_smooth(k * 0.72, o, pitch, 0.6), colour=colour, wool=lambda p: np.full(len(p), 0.1), gloss=lambda p: np.clip(step(0.308, 0.318, frame(p, o, pitch, k)[0]) + step(0.045, 0.036, p[:, 1] / k), 0, 1) * 0.5,
                           soft=soft, keep=keep, rounds=60, size=k, span=2.4 * k, mid=0.16 * k, height=1.0 * k, cell=0.0095, locks=900, levels=[2200, 760, 330])


SPECIES = {
    'bison': {k: (lambda k=k: bison(k)) for k in BISON},
    'elk': {k: (lambda k=k: elk(k)) for k in ('cow', 'bull')},
    'pronghorn': {k: (lambda k=k: pronghorn(k)) for k in ('doe', 'buck')},
    'bighorn': {k: (lambda k=k: bighorn(k)) for k in ('ewe', 'ram')},
}
