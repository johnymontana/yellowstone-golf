"""
The golfer's movements: which swings there are, how they are timed, and what he or she does afterwards.

Swing clips are stored by phase, not by seconds: 0 address, 1 top, 2 impact, 3 finish, 4 club lowered. The game
decides how long each part takes. Within a part the phase runs evenly in time, so the club head speeds up from
the top the way a real one does.
"""
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.spatial.transform import Rotation as Rn

from golfer_anim import Club, FINGERS, Spec, Swing, X, Y, Z, between, frame, norm, rv, slerp, two_bone

PHASES = np.concatenate([np.linspace(0, 1, 17)[:-1], np.linspace(1, 2, 19)[:-1], np.linspace(2, 3, 17)[:-1], np.linspace(3, 4, 7)])

FULL = [(0.25, 38), (0.5, 108), (0.8, 203), (1, 238), (1.25, 232), (1.5, 214), (1.7, 186), (1.8, 146), (1.9, 80), (1.96, 32), (2.05, -32), (2.17, -88), (2.35, -142), (2.6, -205), (3, -292), (3.3, -276), (3.65, -205), (4, -122)]


def scaled(keys, back, through):
    """The same rhythm with a shorter backswing and follow-through."""
    return [(u, a * (back if u < 1.93 else through if u > 2.02 else 1)) for u, a in keys]


def swings(k):
    """k: size of the player. Lengths in metres, angles in degrees. See Club and Spec."""
    return dict(
        driver=(Club(1.143 * k, 57.5, 52, 0, -2, 0.050, 0.030, 0.50 * k, 0.150, flare=4), Spec(FULL, [(0.5, 52), (1, 50), (1.5, 46), (2.5, 49), (3, 52), (4, 55)], tilt=((0, 8), (1, 2), (2, 11), (3, 0)), bend=((0, 3), (1, 6), (2, 7), (2.3, 7), (3, 0)), pelvis_bend=((0, 2), (1, 4), (2, 3), (3, 0)), ext=0.945)),
        iron=(Club(0.94 * k, 62.5, 61.5, 4, 7, 0.037, 0.020, 0.42 * k, 0.03), Spec(FULL, [(0.5, 58), (1, 56), (1.5, 52), (2.5, 55), (3, 58), (4, 55)])),
        wedge=(Club(0.895 * k, 64, 63.5, 4, 8, 0.036, 0.018, 0.34 * k, 0.0), Spec(scaled(FULL, 0.94, 0.95), [(0.5, 60), (1, 58), (1.5, 54), (2.5, 57), (3, 60), (4, 57)], body=0.92, bend=((0, 17), (1, 13), (2, 17), (2.3, 15), (3, 0)))),
        pitch=(Club(0.895 * k, 64, 63.5, 5, 8, 0.036, 0.018, 0.30 * k, 0.0), Spec([(0.25, 30), (0.5, 70), (0.8, 116), (1, 130), (1.25, 126), (1.5, 106), (1.7, 74), (1.85, 34), (2.15, -30), (2.4, -72), (2.7, -104), (3, -116), (3.4, -108), (4, -70)], [(0.5, 62), (1, 61), (1.5, 60), (2.5, 61), (3, 62), (4, 62)], body=0.52, arm=0.52, bend=((0, 17), (1, 15), (2, 17), (2.3, 16), (3, 8)), lift=22, hinged=(1, 3), cup=((0, 0), (4, 0)))),
        chip=(Club(0.895 * k, 64, 65, 9, 10, 0.036, 0.018, 0.20 * k, -0.04), Spec([(0.25, 16), (0.5, 34), (0.8, 50), (1, 54), (1.3, 50), (1.6, 34), (1.85, 18), (2.15, -6), (2.5, -26), (3, -38), (3.5, -34), (4, -22)], [(0.5, 65), (1, 64), (1.5, 64), (2.5, 65), (3, 66), (4, 66)], body=0.2, arm=0.22, bend=((0, 18), (1, 18), (2, 18), (3, 14)), lift=0, hinged=())),
        putt=(Club(0.876 * k, 70, 70, 1, 1, 0.030, 0.018, 0.34 * k, 0.03), Spec([(0.5, 12), (1, 22), (1.5, 12), (2.5, -12), (3, -22), (4, -14)], [(1, 70), (3, 70), (4, 70)], body=0.0, arm=0.0, bend=((0, 18), (4, 18)), pelvis_bend=((0, 9), (4, 9)), lift=0, hinged=())),
    )


class Putt(Swing):
    """The putting stroke: shoulders, arms and putter rock as one piece about the upper chest."""

    def pose(self, u):
        q = super().pose(0)
        r, i = self.rig, self.rig.ix
        a = float(PchipInterpolator(*zip(*sorted([(0, 0), (2, 0)] + list(self.spec.alpha))))(u))
        G, P = q['G'], q['P']
        R, butt = q['club']
        axis = norm(np.cross(R[:, 1], Z))
        axis = axis if axis[0] < 0 else -axis
        pivot = (P[i['upperarm_l']] + P[i['upperarm_r']]) / 2 + [0, 0.02, 0]
        T = Rn.from_rotvec(np.radians(a) * axis).as_matrix()
        half = Rn.from_rotvec(np.radians(a * 0.45) * axis).as_matrix()
        arms = [k for k, n in enumerate(r.names) if n[-2:] in ('_l', '_r') and not n.startswith(('thigh', 'calf', 'foot', 'ball'))]
        for k in arms:
            G[k] = T @ G[k]
            P[k] = pivot + T @ (P[k] - pivot)
        G[i['spine_03']] = half @ G[i['spine_03']]
        # Clavicles stay on the ribcage; the shoulders take up the small difference.
        for s in 'lr':
            c = i['clavicle_' + s]
            P[c] = P[i['spine_03']] + G[i['spine_03']] @ (r.p0[c] - r.p0[i['spine_03']])
            want = P[i['upperarm_' + s]] - P[c]
            have = G[c] @ (r.p0[i['upperarm_' + s]] - r.p0[c])
            G[c] = between(have, want) @ G[c]
        q['club'] = (T @ R, pivot + T @ (butt - pivot))
        return q


def make_swings(rig, cap, k):
    return {n: (Putt if n == 'putt' else Swing)(rig, cap, c, s) for n, (c, s) in swings(k).items()}


def warp(sw):
    """Phase → mark u of the solver, so that the shaft angle follows a natural speed from top to finish."""
    if isinstance(sw, Putt):
        return lambda p: p
    a1, a2, a3 = (float(sw.fa(u)) for u in (1, 2, 3))
    down, up = np.linspace(1, 2, 400), np.linspace(2, 3, 400)
    fd, fu = np.minimum.accumulate(sw.fa(down)), np.minimum.accumulate(sw.fa(up))
    big = abs(a1 - a2) / 230
    after = 3.0 if big > 0.7 else 2.4

    def f(p):
        if p <= 1 or p >= 3:
            return p
        if p <= 2:
            x = p - 1
            a = a1 + (a2 - a1) * (0.05 * x + 0.95 * x**2.0)
            return float(np.interp(-a, -fd, down))
        y = p - 2
        a = a2 + (a3 - a2) * (1 - (1 - y) ** after)
        return float(np.interp(-a, -fu, up))

    return f


# ---------------------------------------------------------------- standing and reacting


def curl(rig, s, a, thumb=(10, 10, 8)):
    """Finger rotations relative to the hand for given joint angles."""
    h = rig.hand[s]
    out = {}
    axis = norm(np.cross(h['d'], h['n']))
    for f in FINGERS:
        t = 0
        out[f] = []
        for q in a:
            t += q
            out[f].append(Rn.from_rotvec(np.radians(t) * axis).as_matrix())
    out['thumb'] = []
    t = 0
    d = norm(rig.t0[rig.ix['thumb_03_' + s]] - rig.j('thumb_01_' + s))
    ax = norm(np.cross(d, norm(h['n'] * 0.7 - h['t'] * 0.6)))
    for q in thumb:
        t += q
        out['thumb'].append(Rn.from_rotvec(np.radians(t) * ax).as_matrix())
    return out


class Stand:
    """Upright after the shot, turned toward the target, club hanging from the lead hand."""

    def __init__(self, sw):
        self.sw, self.rig = sw, sw.rig
        self.relax = curl(self.rig, 'r', (20, 24, 16))
        self.fist = curl(self.rig, 'r', (72, 88, 50), (30, 32, 30))

    def hand(self, s, d, n):
        h = self.rig.hand[s]
        d = norm(d)
        n = norm(n - (n @ d) * d)
        return np.stack([d, np.cross(n, d), n], 1) @ np.stack([h['d'], np.cross(h['n'], h['d']), h['n']], 1).T

    def pose(self, turn, lean, head, sag, trail, fist, roll):
        """
        turn: pelvis, chest, head toward the target. lean: pelvis, chest forward. head: nod, tilt.
        trail: hand position from the shoulder in arm lengths, fingers' direction, palm direction, elbow direction, all in
        the chest's own frame.
        """
        r, i, sw = self.rig, self.rig.ix, self.sw
        n = len(r.names)
        G, P = np.tile(np.eye(3), (n, 1, 1)), r.p0.copy()
        # Turning to the target (-z) from +x is a positive turn about y.
        Gp = rv(Y, turn[0]) @ rv(Z, -lean[0]) @ rv(X, roll)
        Gc = rv(Y, turn[1]) @ rv(Z, -lean[1]) @ rv(X, -roll * 0.5)
        Gh = rv(Y, turn[2]) @ rv(Z, -head[0]) @ rv(X, head[1])
        f0 = sw.feet(4)
        feet = {'l': f0['l']}
        # Trail foot: its ball stays where the swing left it, the heel comes down.
        Rf = rv(Y, 44)
        ball = f0['r'][0] + f0['r'][1] @ (r.j('ball_r') - r.j('foot_r'))
        ball = ball * [1, 0, 1] + [0, r.j('ball_r')[1], 0]
        feet['r'] = (ball - Rf @ (r.j('ball_r') - r.j('foot_r')), Rf, Rf)
        mid = (r.j('thigh_l') + r.j('thigh_r')) / 2
        leg = r.k1 + r.k2
        c = (feet['l'][0] * 0.62 + feet['r'][0] * 0.38) * [1, 0, 1]
        h = c + Gp @ np.array([-0.02, 0, 0]) + [0, r.ankle + leg - sag, 0]
        for _ in range(4):
            far = max(np.linalg.norm(h + Gp @ (r.j('thigh_' + s) - mid) - feet[s][0]) - leg * 0.996 for s in 'lr')
            if far <= 0:
                break
            h[1] -= far
        P[i['pelvis']] = h + Gp @ (r.j('pelvis') - mid)
        G[i['pelvis']] = G[i['Root']] = Gp
        for name, k in (('spine_01', 0.3), ('spine_02', 0.68), ('spine_03', 1.0)):
            sw._child(G, P, name, slerp(Gp, Gc, k))
        sw._child(G, P, 'neck_01', slerp(Gc, Gh, 0.45))
        sw._child(G, P, 'head', Gh)
        for s in 'lr':
            hip = P[i['pelvis']] + Gp @ (r.j('thigh_' + s) - r.j('pelvis'))
            ank, Rf, Rt = feet[s]
            pole = Rf @ X * 0.8 + Gp @ X * 0.4
            kn, ank = two_bone(hip, ank, r.k1, r.k2, pole)
            up0, lo0 = r.j('calf_' + s) - r.j('thigh_' + s), r.j('foot_' + s) - r.j('calf_' + s)
            G[i['thigh_' + s]] = frame(kn - hip, pole) @ frame(up0, X).T
            G[i['calf_' + s]] = frame(ank - kn, pole) @ frame(lo0, X).T
            P[i['thigh_' + s]], P[i['calf_' + s]], P[i['foot_' + s]] = hip, kn, ank
            G[i['foot_' + s]] = Rf
            sw._child(G, P, 'ball_' + s, Rt)
        L = r.l1 + r.l2
        # Lead arm with the club: grip as in the swing, head just off the grass in front of the lead foot.
        d = norm([0.10, -1, -0.16])
        sh = sw.shoulder('l', G, P, Gc, Gc @ d)
        w = sh + Gc @ d * L * 0.975
        Rh, off = sw.H['l']
        best = None
        side = Gc @ -Z
        drop = min((w[1] + 0.03) / (sw.club.length + 0.02), 0.97)
        out = norm((Gc @ np.array([1.0, 0, -0.35])) * [1, 0, 1])
        s = norm(out * np.sqrt(1 - drop * drop) - Y * drop)
        for a in range(0, 360, 5):
            R = sw.square(s) @ rv(Y, a)
            H = R @ Rh
            h = r.hand['l']
            score = (H @ h['n']) @ -side * 1.0 + (H @ h['d']) @ norm(w - sh) * 0.6
            if best is None or score > best[0]:
                best = (score, R)
        R = best[1]
        butt = w - R @ off
        sw.arm('l', G, P, Gc, w, R @ Rh, np.array([-0.8, 0, -0.45]))
        # Trail arm.
        fingers = {k: [slerp(self.relax[k][j], self.fist[k][j], fist) for j in range(3)] for k in self.relax}
        at, d, nn, pole = (np.array(a, float) for a in trail)
        sh = sw.shoulder('r', G, P, Gc, Gc @ norm(at))
        w = sh + Gc @ at * L
        H = self.hand('r', Gc @ d, Gc @ nn)
        keep = sw.fingers['r']
        sw.fingers['r'] = fingers
        sw.arm('r', G, P, Gc, w, H, pole)
        sw.fingers['r'] = keep
        return dict(G=G, P=P, club=(R, butt))


SIDE = ((0.114, -0.945, 0.161), (0.24, -1, 0.02), (-0.25, 0, -1.0), (-0.9, 0, 0.35))
FIST = ((0.60, 0.05, 0.05), (0.35, 1.0, -0.35), (-1, 0.1, -0.5), (-0.1, -1, 0.5))
FIST_LOW = ((0.50, -0.30, 0.12), (0.75, 0.75, -0.35), (-0.7, 0.4, -0.6), (-0.3, -1, 0.5))
HIGH = ((0.42, 0.86, 0.14), (0.12, 1.0, -0.1), (0.2, 0, -1), (0.5, 0.0, 0.9))
HIP = ((0.10, -0.60, 0.10), (0.80, -0.5, -0.35), (-0.15, -0.2, -1), (-0.65, 0, 0.9))


QUIET = dict(turn=(48, 60, 78), lean=(0, 2), head=(6, 0), sag=0.012, trail=SIDE, fist=0.0, roll=0.0)


def reactions():
    """name: list of (seconds, pose settings). The first and last key are the quiet stand."""
    q = QUIET
    up = dict(q, turn=(48, 58, 74), lean=(-1, -3), head=(2, 0), trail=FIST, fist=1.0)
    low = dict(q, turn=(48, 60, 76), lean=(1, 5), head=(12, 0), trail=FIST_LOW, fist=1.0)
    high = dict(q, turn=(44, 50, 66), lean=(-3, -7), head=(-6, 0), trail=HIGH, fist=1.0, sag=0.004)
    hip = dict(q, turn=(46, 54, 62), lean=(2, 9), head=(30, 0), trail=HIP, sag=0.03, roll=2.5)
    return dict(
        good=[(0, q), (0.34, up), (0.50, low), (0.74, up), (0.90, low), (1.35, dict(low, lean=(0, 3), head=(6, 0))), (2.2, q)],
        holed=[(0, q), (0.24, dict(low, sag=0.05, lean=(2, 8))), (0.52, high), (0.70, dict(high, lean=(-2, -5))), (0.88, high), (1.7, dict(high, lean=(-2, -5), turn=(46, 54, 70))), (2.15, low), (3.1, q)],
        bad=[(0, q), (0.55, dict(q, turn=(46, 56, 66), lean=(1, 7), head=(26, 0), sag=0.02)), (1.05, hip), (1.45, dict(hip, turn=(46, 54, 50))), (1.85, dict(hip, turn=(46, 54, 74))), (2.25, dict(hip, turn=(46, 54, 54))), (2.7, dict(hip, head=(22, 0))), (3.8, q)],
    )


def flat(k):
    return np.concatenate([np.ravel(np.array(k[n], float)) for n in QUIET])


def unflat(v):
    out, i = {}, 0
    for n, d in QUIET.items():
        a = np.array(d, float)
        out[n] = v[i : i + a.size].reshape(a.shape) if a.shape else float(v[i])
        i += a.size
    return out


def reaction(stand, keys, rate=20):
    """(times, poses) of a reaction, the settings eased from key to key."""
    t, k = zip(*keys)
    f = PchipInterpolator(t, np.array([flat(x) for x in k]))
    times = np.linspace(0, t[-1], int(t[-1] * rate) + 1)
    return times, [stand.pose(**unflat(f(x))) for x in times]
