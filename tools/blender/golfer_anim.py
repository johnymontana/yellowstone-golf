"""
Golfer motion: turns motion capture of a real swing into clips for a given body and club.

Body, legs, head and arm directions come from CMU subject 64 (see golfer.py for sources). The capture
has no club, so the club is solved here: a shaft direction is authored for the known positions of a golf
swing, the lead arm carries the grip, both arms are solved to it, and the head is made to meet the ball.

Golfer space: x toward the ball (toes), y up, z away from the target. The target is at -z, so the lead
side of this right-handed golfer is -z. The origin is on the ground midway between the ankles.
"""
import numpy as np
from scipy.interpolate import CubicSpline, PchipInterpolator
from scipy.ndimage import gaussian_filter1d
from scipy.spatial.transform import Rotation as Rn

X, Y, Z = np.eye(3)
norm = lambda v: v / np.linalg.norm(v)
rv = lambda axis, deg: Rn.from_rotvec(np.asarray(axis, float) * np.radians(deg)).as_matrix()
smooth = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))


def frame(a, b):
    """Rotation whose columns are a, b made square to a, and their cross product."""
    a = norm(a)
    b = norm(b - (b @ a) * a)
    return np.stack([a, b, np.cross(a, b)], 1)


def between(a, b):
    a, b = norm(a), norm(b)
    v = np.cross(a, b)
    s = np.linalg.norm(v)
    return np.eye(3) if s < 1e-9 else Rn.from_rotvec(v / s * np.arctan2(s, a @ b)).as_matrix()


def slerp(A, B, t):
    return A @ Rn.from_rotvec(Rn.from_matrix(A.T @ B).as_rotvec() * t).as_matrix()


# ---------------------------------------------------------------- motion capture


def bvh(path, scale=0.056444):
    lines = open(path).read().split('\n')
    joints, stack, i, ci, cur = [], [], 0, 0, -1
    while not lines[i].startswith('MOTION'):
        w = lines[i].split()
        if w and w[0] in ('ROOT', 'JOINT'):
            joints.append(dict(name=w[1], parent=stack[-1] if stack else -1))
            cur = len(joints) - 1
        elif w and w[0] == 'End':
            cur = -2
        elif w and w[0] == '{':
            stack.append(cur)
        elif w and w[0] == '}':
            stack.pop()
        elif w and w[0] == 'OFFSET' and stack[-1] >= 0:
            joints[stack[-1]]['offset'] = np.array(list(map(float, w[1:4]))) * scale
        elif w and w[0] == 'CHANNELS':
            joints[stack[-1]].update(ch=w[2:], first=ci)
            ci += int(w[1])
        i += 1
    F = np.array([list(map(float, l.split())) for l in lines[i + 3 :] if l.strip()])
    P = np.zeros((len(F), len(joints), 3))
    R = np.zeros((len(F), len(joints), 3, 3))
    for q, j in enumerate(joints):
        t = np.tile(j['offset'], (len(F), 1))
        rot = np.tile(np.eye(3), (len(F), 1, 1))
        for m, c in enumerate(j['ch']):
            v = F[:, j['first'] + m]
            if 'position' in c:
                t[:, 'XYZ'.index(c[0])] += v * scale
            else:
                rot = rot @ Rn.from_euler(c[0], v[:, None], degrees=True).as_matrix()
        p = j['parent']
        R[:, q] = rot if p < 0 else R[:, p] @ rot
        P[:, q] = t if p < 0 else P[:, p] + np.einsum('nij,nj->ni', R[:, p], t)
    return P, R, {j['name']: k for k, j in enumerate(joints)}


class Capture:
    """Swing 64_04: address 60, start 104, top 211, impact 264, finish 336, relaxing to 411 (120 a second)."""

    MARKS = (96.0, 211.0, 264.0, 336.0, 411.0)

    def __init__(self, path):
        P, R, ix = bvh(path)
        P, R = P[:412], R[:412]
        g = lambda a: gaussian_filter1d(a, 2.2, axis=0, mode='nearest')
        o = g(P[:, [ix['LeftFoot'], ix['RightFoot']]].mean(1))[60] * [1, 0, 1]
        P = g(P) - o
        q = lambda n: Rn.from_matrix(R[:, ix[n]] @ rv(Y, -90)).as_quat()
        def mat(n):
            a = q(n)
            for i in range(1, len(a)):
                if a[i] @ a[i - 1] < 0:
                    a[i] = -a[i]
            return Rn.from_quat(g(a)).as_matrix()
        # The capture's rest pose faces +z; mat() measures from a body facing +x.
        self.R = {k: mat(n) for k, n in dict(pelvis='Hips', chest='Spine1', head='Head', footL='LeftFoot', footR='RightFoot').items()}
        self.hip = P[:, [ix['LeftUpLeg'], ix['RightUpLeg']]].mean(1)
        self.leg = np.linalg.norm(P[0, ix['LeftUpLeg']] - P[0, ix['LeftLeg']]) + np.linalg.norm(P[0, ix['LeftFoot']] - P[0, ix['LeftLeg']])
        self.arm = {}
        self.knee = {}
        for s, side in (('l', 'Left'), ('r', 'Right')):
            a, e, w = (P[:, ix[side + k]] for k in ('Arm', 'ForeArm', 'Hand'))
            L = np.linalg.norm(e - a, axis=1) + np.linalg.norm(w - e, axis=1)
            d = w - a
            n = np.linalg.norm(d, axis=1)
            d = d / n[:, None]
            pole = e - a
            pole = pole - (pole * d).sum(1)[:, None] * d
            C = np.swapaxes(self.R['chest'], 1, 2)
            self.arm[s] = dict(dir=np.einsum('nij,nj->ni', C, d), ext=n / L, pole=np.einsum('nij,nj->ni', C, pole))
            h, k, f = (P[:, ix[side + k]] for k in ('UpLeg', 'Leg', 'Foot'))
            d = f - h
            d = d / np.linalg.norm(d, axis=1)[:, None]
            pole = k - h
            self.knee[s] = pole - (pole * d).sum(1)[:, None] * d

    def at(self, u):
        f = np.interp(u, range(5), self.MARKS) if u > 0 else 60.0
        if 0 < u < 0.12:
            f = 60 + (f - 60) * smooth(0, 0.12, u)
        i = int(min(f, 410))
        t = f - i
        lin = lambda a: a[i] * (1 - t) + a[i + 1] * t
        rot = lambda a: slerp(a[i], a[i + 1], t)
        return dict(
            {k: rot(v) for k, v in self.R.items()},
            hip=lin(self.hip) / self.leg,
            arm={s: {k: lin(v) for k, v in a.items()} for s, a in self.arm.items()},
            knee={s: lin(v) for s, v in self.knee.items()},
        )


# ---------------------------------------------------------------- body

FINGERS = ('index', 'middle', 'ring', 'pinky')


class Rig:
    """Joints of the MPFB 'game_engine' rig in golfer space, as built (arms out)."""

    def __init__(self, path):
        d = np.load(path)
        self.names = [str(n) for n in d['names']]
        self.ix = {n: i for i, n in enumerate(self.names)}
        self.p0, self.t0, self.par = d['head'], d['tail'], d['par']
        self.V, self.F, self.W = d['V'], d['F'], d['W']
        j = lambda n: self.p0[self.ix[n]]
        self.j = j
        self.l1 = np.linalg.norm(j('lowerarm_l') - j('upperarm_l'))
        self.l2 = np.linalg.norm(j('hand_l') - j('lowerarm_l'))
        self.k1 = np.linalg.norm(j('calf_l') - j('thigh_l'))
        self.k2 = np.linalg.norm(j('foot_l') - j('calf_l'))
        self.ankle = j('foot_l')[1]
        # Hand frames: d along the hand, n out of the palm, t toward the thumb side.
        self.hand = {}
        for s in 'lr':
            w = j('hand_' + s)
            d_ = norm(j('middle_01_' + s) - w)
            across = j('index_01_' + s) - j('pinky_01_' + s)
            t = norm(across - (across @ d_) * d_)
            n = np.cross(d_, t) if s == 'l' else np.cross(t, d_)
            thumb = j('thumb_03_' + s) - w
            self.hand[s] = dict(d=d_, t=t, n=n, len=np.linalg.norm(j('middle_01_' + s) - w), check=float(n @ thumb))

    def skin(self, G, P, V=None, W=None):
        V = self.V if V is None else V
        W = self.W if W is None else W
        out = np.zeros_like(V)
        for k in range(len(self.names)):
            m = W[:, k] > 1e-4
            if m.any():
                out[m] += W[m, k : k + 1] * ((V[m] - self.p0[k]) @ G[k].T + P[k])
        return out


class Club:
    """length: butt to the ground along the shaft. lie: built angle. play: shaft angle at address."""

    def __init__(self, length, lie, play, lean0, lean, reach, face_h, stance, ball_z, flare=0.0, hang=0.0):
        self.length, self.lie, self.play = length, lie, play
        # Shaft lean toward the target at address and at impact, degrees.
        self.lean0, self.lean = lean0, lean
        # Middle of the face from the point where the shaft line meets the ground: toward the toe, and up.
        self.reach, self.face_h = reach, face_h
        self.stance, self.ball_z = stance, ball_z
        self.flare, self.hang = flare, hang

    def face(self):
        """Middle of the face in the club's own frame (y up the shaft from the butt, x to the toe, z away from the target)."""
        l = np.radians(self.lie)
        return np.array([self.reach * np.sin(l) + self.face_h * np.cos(l), -self.length - self.reach * np.cos(l) + self.face_h * np.sin(l), 0.0])


BALL_R = 0.02135


def two_bone(a, t, l1, l2, pole):
    """Middle joint of a limb from a to t bending toward pole; t is pulled in when out of reach."""
    d = t - a
    n = np.linalg.norm(d)
    r = min(n, (l1 + l2) * 0.9995)
    d = d / n
    x = (l1 * l1 - l2 * l2 + r * r) / (2 * r)
    h = np.sqrt(max(l1 * l1 - x * x, 0))
    p = norm(pole - (pole @ d) * d)
    return a + d * x + p * h, a + d * r


class Grip:
    """
    How each hand holds the club. across: angle of the shaft over the palm, turned from square toward the
    fingertips; along: distance of the hand from the butt; roll: how far the palm is turned round the shaft
    from square to the target; out, up: where the shaft lies, from the wrist, in metres.
    """

    def __init__(self, across, along, roll, up, out):
        self.across, self.along, self.roll, self.up, self.out = across, along, roll, up, out


GRIPS = dict(l=Grip(27, 0.062, -20, 0.066, 0.026), r=Grip(24, 0.142, -14, 0.082, 0.027))


def hand_in_club(rig, s, grips=GRIPS):
    """Rotation of the hand bone and position of the wrist in the club's frame."""
    h, g = rig.hand[s], grips[s]
    a = np.radians(g.across)
    # The shaft runs from the heel of the hand to the first finger: thumb side points down the shaft.
    down = np.cos(a) * h['t'] + np.sin(a) * h['d']
    # Lead palm faces away from the target (+z), trail palm toward it (-z).
    want = rv(Y, g.roll) @ (Z if s == 'l' else -Z)
    R = frame(-Y, want) @ frame(down, h['n']).T
    on = h['d'] * g.up + h['n'] * g.out  # point of the shaft axis under the middle of the hand, from the wrist
    return R, np.array([0, -g.along, 0]) - R @ on


def close_hand(rig, s, grips=GRIPS, radius=(0.0128, 0.0118), finger=0.0082):
    """
    Finger joints for a hand holding the club: rotations of each finger bone from the pose as built, in the
    frame of the hand as built. Each finger is curled until its bones lie on the surface of the grip.
    """
    from scipy.optimize import least_squares

    h, j, i = rig.hand[s], rig.j, rig.ix
    R, off = hand_in_club(rig, s, grips)
    wrist = j('hand_' + s)
    size = h['len'] / 0.114
    finger = finger * (0.4 + 0.6 * size)
    # The club's axes seen from the hand as built.
    o = wrist - R.T @ off
    ax, up, sq = (R.T @ v for v in (Y, X, Z))
    r = radius[0] if s == 'l' else radius[1]
    axial = lambda p: (p - o) @ ax
    radial = lambda p: (p - o) - axial(p) * ax
    out = {}
    curl = norm(np.cross(h['d'], h['n']))
    for n in FINGERS:
        J = [j(f'{n}_0{k}_{s}') for k in (1, 2, 3)] + [rig.t0[i[f'{n}_03_{s}']]]

        def chain(q):
            A = rv(h['n'], q[3]) @ rv(curl, q[0])
            B = A @ rv(curl, q[1])
            C = B @ rv(curl, q[2])
            p1 = J[0] + A @ (J[1] - J[0])
            p2 = p1 + B @ (J[2] - J[1])
            return (A, B, C), (J[0], p1, p2, p2 + C @ (J[3] - J[2]))

        def cost(q):
            _, p = chain(q)
            e = []
            for a, b, w in ((0, 1, 0.5), (1, 2, 1.0), (2, 3, 1.0)):
                for t in (0.5, 1.0):
                    e.append((np.linalg.norm(radial(p[a] * (1 - t) + p[b] * t)) - r - finger) * 900 * w)
            return np.array(e + [(q[2] - 0.55 * q[1]) * 0.02, (q[0] - 45) * 0.01, q[3] * 0.12])

        # Try several starts: a finger can also rest on the wrong side of the shaft.
        best = min((least_squares(cost, x0, bounds=([-5, 0, 0, -9], [95, 110, 75, 9])) for x0 in ([30, 50, 30, 0], [60, 60, 40, 0], [10, 80, 50, 0])), key=lambda b: b.cost)
        out[n] = chain(best.x)[0]
    J = [j(f'thumb_0{k}_{s}') for k in (1, 2, 3)] + [rig.t0[i[f'thumb_03_{s}']]]
    bend = norm(np.cross(J[3] - J[1], h['n']))
    # Thumb pads: on top of the grip, the lead one a little to the trail side, the trail one to the lead side.
    turn = 24 if s == 'l' else 38
    tip_at = -(grips[s].along + (0.047 if s == 'l' else 0.040) * size)

    def thumb(q):
        A = Rn.from_rotvec(np.radians(q[:3])).as_matrix()
        B = A @ rv(bend, q[3])
        C = B @ rv(bend, q[4])
        p1 = J[0] + A @ (J[1] - J[0])
        p2 = p1 + B @ (J[2] - J[1])
        return (A, B, C), (J[0], p1, p2, p2 + C @ (J[3] - J[2]))

    side = np.cos(np.radians(turn)) * up + np.sin(np.radians(turn)) * sq * (1 if s == 'l' else -1)

    def cost(q):
        _, p = thumb(q)
        e = [(np.linalg.norm(radial(p[3])) - r - finger * 1.05) * 900, (np.linalg.norm(radial(p[2])) - r - finger * 1.5) * 700]
        pad = (p[2] + p[3]) / 2
        e += list((norm(radial(pad)) - side) * 7) + [(axial(p[3]) - tip_at) * 400]
        return np.array(e + list(np.asarray(q[:3]) * 0.03) + [q[3] * 0.05, q[4] * 0.05])

    best = min((least_squares(cost, x0, bounds=([-70] * 3 + [-25, -30], [70] * 3 + [55, 60])) for x0 in ([0, 0, 0, 5, 5], [20, 0, 20, 5, 5], [-20, 20, 0, 5, 5], [0, -25, 20, 5, 5])), key=lambda b: b.cost)
    out['thumb'] = thumb(best.x)[0]
    return out


class Spec:
    """Shape of one kind of swing. Angles at marks u = 0 address, 1 top, 2 impact, 3 finish, 4 relaxed."""

    def __init__(self, alpha, beta=None, body=1.0, turn=(-14, 12, 0), bend=((0, 11), (1, 9), (2, 15), (2.3, 13), (3, 0)), pelvis_bend=((0, 6), (1, 5), (2, 7), (3, 0)), drop=((0, 0), (2, 0.0), (3, 0)), tilt=((0, 5), (1, 0), (2, 5), (3, 0)), through=3.0, lift=68.0, open_=0.0, arm=1.0, hinged=(0.6, 0.8, 1, 1.25, 1.5, 2.5, 2.75, 3, 3.5, 4), cup=((0, 0), (4, 0)), ext=0.975):
        self.alpha, self.beta, self.body, self.turn, self.bend, self.pelvis_bend, self.drop, self.tilt = alpha, beta or [], body, turn, bend, pelvis_bend, drop, tilt
        self.through, self.lift, self.open_, self.arm = through, lift, open_, arm
        self.hinged, self.cup, self.ext = hinged, cup, ext


class Swing:
    def __init__(self, rig, cap, club, spec, grips=GRIPS):
        self.rig, self.cap, self.club, self.spec = rig, cap, club, spec
        self.H = {s: hand_in_club(rig, s, grips) for s in 'lr'}
        self.fingers = {s: close_hand(rig, s, grips) for s in 'lr'}
        self.warn = []
        self.base = cap.at(0)
        self._solve()

    # ---- trunk and legs

    def trunk(self, u):
        c, b, sp = self.cap.at(u), self.base, self.spec
        k = sp.body
        part = lambda n: slerp(b[n], c[n], k)
        bend, pb, tilt = (np.interp(u, *zip(*k)) for k in (sp.bend, sp.pelvis_bend, sp.tilt))
        turn = np.interp(u, (0, 1, 2, 3, 4), (0, sp.turn[0], sp.turn[1], sp.turn[2], 0)) if u > 0 else 0
        pelvis = rv(Z, -pb) @ part('pelvis')
        chest = rv(Z, -bend) @ part('chest') @ rv(Y, turn * min(k * 1.2, 1)) @ rv(X, tilt)
        hd = part('head')
        hip = b['hip'] + (c['hip'] - b['hip']) * k
        return c, pelvis, chest, hd, hip

    def feet(self, u):
        r, cl, sp = self.rig, self.club, self.spec
        out = {}
        z = cl.stance / 2
        out['l'] = (np.array([0, r.ankle, -z]), rv(Y, 22 + cl.flare), np.eye(3))
        lift = sp.lift * smooth(1.55, 2.75, u) if sp.lift else 0.0
        yaw = -8 + (50 * smooth(1.8, 2.8, u) * min(sp.lift / 60, 1) if sp.lift else 0)
        Ry = rv(Y, yaw)
        toe = np.array([0, r.ankle, z]) + rv(Y, -8) @ ((r.t0[r.ix['ball_r']] - r.j('foot_r')) * [1, 0, 1] + [0.0, -r.ankle, 0])
        bend = min(lift, 38.0) * (1 - 0.35 * smooth(45, 70, lift))
        Rf = Ry @ rv(Z, -lift)
        Rt = Ry @ rv(Z, -(lift - bend))
        ball, tip = r.j('ball_r'), r.t0[r.ix['ball_r']] * [1, 0, 1]
        pb = toe - Rt @ (tip - ball)
        out['r'] = (pb - Rf @ (ball - r.j('foot_r')), Rf, Rt)
        return out

    def body(self, u):
        """Everything but the arms. Returns rotations and positions for all joints."""
        r = self.rig
        c, Gp, Gc, Gh, hip = self.trunk(u)
        n = len(r.names)
        G = np.tile(np.eye(3), (n, 1, 1))
        P = r.p0.copy()
        leg = r.k1 + r.k2
        mid = (r.j('thigh_l') + r.j('thigh_r')) / 2
        ankle_mc = 0.072 / self.cap.leg
        h = np.array([hip[0] * leg, r.ankle + (hip[1] - ankle_mc) * leg * 0.985 - np.interp(u, *zip(*self.spec.drop)), hip[2] * leg])
        feet = self.feet(u)
        for _ in range(4):
            far = 0
            for s in 'lr':
                t = h + Gp @ (r.j('thigh_' + s) - mid)
                d = np.linalg.norm(t - feet[s][0]) - leg * 0.992
                far = max(far, d)
            if far <= 0:
                break
            h[1] -= far * 1.05
        i = r.ix
        P[i['pelvis']] = h + Gp @ (r.j('pelvis') - mid)
        G[i['pelvis']] = G[i['Root']] = Gp
        for name, k in (('spine_01', 0.3), ('spine_02', 0.68), ('spine_03', 1.0)):
            self._child(G, P, name, slerp(Gp, Gc, k))
        self._child(G, P, 'neck_01', slerp(Gc, Gh, 0.45))
        self._child(G, P, 'head', Gh)
        for s in 'lr':
            hipj = P[i['pelvis']] + Gp @ (r.j('thigh_' + s) - r.j('pelvis'))
            ank, Rf, Rt = feet[s]
            pole = c['knee'][s] + Rf @ X * 0.05 * [1, 0, 1]
            kn, ank = two_bone(hipj, ank, r.k1, r.k2, pole)
            up0, lo0 = r.j('calf_' + s) - r.j('thigh_' + s), r.j('foot_' + s) - r.j('calf_' + s)
            # Knees are almost straight as built: use the forward direction as the bending plane.
            G[i['thigh_' + s]] = frame(kn - hipj, pole) @ frame(up0, X).T
            G[i['calf_' + s]] = frame(ank - kn, pole) @ frame(lo0, X).T
            P[i['thigh_' + s]], P[i['calf_' + s]], P[i['foot_' + s]] = hipj, kn, ank
            G[i['foot_' + s]] = Rf
            self._child(G, P, 'ball_' + s, Rt)
        return c, G, P, Gc

    def _child(self, G, P, name, R):
        i = self.rig.ix[name]
        p = self.rig.par[i]
        P[i] = P[p] + G[p] @ (self.rig.p0[i] - self.rig.p0[p])
        G[i] = R

    # ---- shoulders and arms

    def clavicle(self, s, Gc, u_dir):
        """The shoulder blade follows a raised or crossing arm."""
        d = Gc.T @ u_dir
        side = -1 if s == 'l' else 1
        out = d[2] * side
        # Bodies are built with the arms held out; hanging arms let the shoulders drop.
        raise_ = 26 * smooth(-0.45, 0.85, d[1]) - 9 * (1 - smooth(-0.9, -0.2, d[1]))
        fwd = 26 * smooth(-0.05, 0.95, -out) - 14 * smooth(0.35, 1.0, out)
        # Lift about the forward axis, protract about the vertical one.
        return Gc @ rv(Y, side * fwd) @ rv(X, -side * raise_)

    def shoulder(self, s, G, P, Gc, u_dir):
        i = self.rig.ix
        self._child(G, P, 'clavicle_' + s, self.clavicle(s, Gc, u_dir))
        self._child(G, P, 'upperarm_' + s, np.eye(3))
        return P[i['upperarm_' + s]].copy()

    def arm(self, s, G, P, Gc, wrist, Rhand, pole):
        r, i = self.rig, self.rig.ix
        a = P[i['upperarm_' + s]]
        d = np.linalg.norm(wrist - a) / (r.l1 + r.l2)
        if d > 0.995:
            # Let the shoulder give up to 4 cm before the arm is called too short.
            give = min((d - 0.995) * (r.l1 + r.l2), 0.04)
            c = P[i['clavicle_' + s]]
            R = between(a - c, a + norm(wrist - a) * give * 1.3 - c)
            self._child(G, P, 'clavicle_' + s, R @ G[i['clavicle_' + s]])
            self._child(G, P, 'upperarm_' + s, np.eye(3))
            a = P[i['upperarm_' + s]]
        e, w = two_bone(a, wrist, r.l1, r.l2, Gc @ pole)
        up0, lo0 = r.j('lowerarm_' + s) - r.j('upperarm_' + s), r.j('hand_' + s) - r.j('lowerarm_' + s)
        h0 = np.cross(up0, lo0)
        h1 = np.cross(Gc @ pole, w - a) * -1
        h1 = norm(np.cross(e - a, w - e)) if np.linalg.norm(np.cross(e - a, w - e)) > 2e-4 else norm(h1)
        G[i['upperarm_' + s]] = frame(e - a, h1) @ frame(up0, h0).T
        G[i['lowerarm_' + s]] = frame(w - e, h1) @ frame(lo0, h0).T
        P[i['lowerarm_' + s]], P[i['hand_' + s]] = e, w
        G[i['hand_' + s]] = Rhand
        for n in FINGERS + ('thumb',):
            for k in range(3):
                self._child(G, P, f'{n}_0{k + 1}_{s}', Rhand @ self.fingers[s][n][k])
        return float(np.linalg.norm(w - wrist)), e, w

    # ---- the club

    def plane(self, alpha, beta):
        """Shaft direction, butt to head: alpha round the swing from straight down, beta tilt of the plane."""
        b, a = np.radians(beta), np.radians(alpha)
        up = np.array([-np.cos(b), np.sin(b), 0])
        return norm(-up * np.cos(a) + Z * np.sin(a))

    def square(self, s, open_=0.0):
        """Club frame with the face square to the target (or open) and the shaft along s."""
        z = Z - (Z @ s) * s
        return np.stack([np.cross(-s, norm(z)), -s, norm(z)], 1) @ rv(Y, -open_)

    def flat(self, s, fore, side='l'):
        """Club frame that keeps a wrist flat for this shaft and forearm direction."""
        Rh = self.H[side][0]
        h = self.rig.hand[side]
        d = Rh @ h['d']
        want = fore - (fore @ s) * s
        have = d + (d @ Y) * -Y
        a = np.arctan2(have[0], have[2])  # azimuth of the hand round the club's own y
        x0 = norm(want)
        # Club x axis such that the hand direction projects onto `want`.
        B = np.stack([np.cross(-s, x0), -s, x0], 1)  # columns: x', y, z' with z' along want
        return B @ rv(Y, -np.degrees(a))

    def ball_point(self):
        return self.club.face() + [0, 0, -BALL_R]

    def _solve(self):
        cl, r = self.club, self.rig
        L = r.l1 + r.l2
        c, G, P, Gc = self.body(0)
        ext = min(c['arm']['l']['ext'], self.spec.ext)
        sh = self.shoulder('l', G, P, Gc, Gc @ c['arm']['l']['dir'])
        s = self.plane(cl.lean0, cl.play)
        R0 = self.square(s, self.spec.open_)
        Rh, off = self.H['l']
        # Butt height follows from the club standing on the ground; find how far out the hands hang.
        y = cl.length * -s[1] + cl.hang
        z = -cl.ball_z  # ball ahead of the middle of the stance
        ball_local = R0 @ self.ball_point()
        z_butt = z - ball_local[2]
        w = R0 @ off + [0, y, z_butt]
        dy, dz = w[1] - sh[1], w[2] - sh[2]
        q = (ext * L) ** 2 - dy * dy - dz * dz
        if q < 0:
            self.warn.append(f'address reach {q:.3f}')
        w[0] = sh[0] + np.sqrt(max(q, 0))
        self.butt0 = w - R0 @ off
        self.ball = self.butt0 + ball_local
        self.R0 = R0
        self.a0 = Gc.T @ norm(w - sh)
        self.ext0 = ext
        # Impact: same ball, shaft leaning, plane angle chosen so the lead arm is just long enough.
        c, G, P, Gc = self.body(2)
        ext2 = 1.01  # the shoulder reaches the rest
        dirw = Gc @ c['arm']['l']['dir']
        lo, hi = cl.play - 6, cl.play + 16
        def miss(beta):
            s2 = self.plane(cl.lean, beta)
            R2 = self.square(s2, self.spec.open_)
            butt = self.ball - R2 @ self.ball_point()
            w2 = butt + R2 @ off
            d = dirw
            for _ in range(3):
                sh2 = self.shoulder('l', G, P, Gc, d)
                d = norm(w2 - sh2)
            return np.linalg.norm(w2 - sh2) - ext2 * L, s2, R2, butt, d
        # There can be two answers; take the one with the hands about where they were at address.
        grid = np.arange(lo - 6, hi, 0.5)
        f = np.array([miss(x)[0] for x in grid])
        roots = [i for i in range(len(f) - 1) if f[i] * f[i + 1] <= 0]
        self.roots = [round(float(grid[i]), 1) for i in roots]
        if roots:
            i = min(roots, key=lambda i: abs(grid[i] - cl.play + 2))
            lo, hi, f0 = grid[i], grid[i + 1], f[i]
            for _ in range(16):
                m = (lo + hi) / 2
                if (miss(m)[0] > 0) == (f0 > 0):
                    lo = m
                else:
                    hi = m
        else:
            m = grid[np.argmin(np.abs(f))]
        self.beta2 = m
        e, s2, R2, butt, d = miss(m)
        if abs(e) > 0.004:
            self.warn.append(f'impact reach {e:.3f} beta {m:.1f}')
        self.R2, self.butt2, self.a2, self.ext2 = R2, butt, Gc.T @ d, ext2
        al = [(0, cl.lean0)] + [k for k in self.spec.alpha if k[0] < 2] + [(2, cl.lean)] + [k for k in self.spec.alpha if k[0] > 2]
        be = [(0, cl.play)] + [k for k in self.spec.beta if k[0] < 2] + [(2, self.beta2)] + [k for k in self.spec.beta if k[0] > 2]
        self.fa = PchipInterpolator(*zip(*al))
        self.fb = PchipInterpolator(*zip(*be))
        # The face is square at address and impact. In between the forearms turn it so that the lead wrist stays
        # flat, which is well defined only once the wrists are hinged.
        r = [(0, self._roll(0, self.R0)), (2, self._roll(2, self.R2))]
        r += [(u, np.interp(u, *zip(*self.spec.cup)) + self.flat_roll(u)) for u in self.spec.hinged]
        u, r = zip(*sorted(r))
        self.fr = PchipInterpolator(u, np.degrees(np.unwrap(np.radians(r))))

    def _fore(self, u):
        """Lead forearm direction and shoulder for a phase, with the arm direction corrected to meet the ball."""
        c, G, P, Gc = self.body(u)
        sp = self.spec
        a = self.base['arm']['l']['dir'] + (c['arm']['l']['dir'] - self.base['arm']['l']['dir']) * sp.arm
        a = norm(a)
        r0 = Rn.from_matrix(between(norm(self.base['arm']['l']['dir']), self.a0)).as_rotvec()
        m2 = norm(self.base['arm']['l']['dir'] + (self.cap.at(2)['arm']['l']['dir'] - self.base['arm']['l']['dir']) * sp.arm)
        r2 = Rn.from_matrix(between(m2, self.a2)).as_rotvec()
        w0, w2 = 1 - smooth(0, 0.7, u), smooth(1.25, 2, u) * (1 - smooth(2.05, 2.8, u))
        a = Rn.from_rotvec(r0 * w0 + r2 * w2).as_matrix() @ a
        # A short swing does not fold the lead arm the way a full finish does.
        fold = 0.985 + (c['arm']['l']['ext'] - 0.985) * sp.arm**1.5
        ext = fold if u > 2.12 else np.interp(u, (0, 0.6, 1, 1.5, 2, 2.12), (self.ext0, 0.972, 0.955, 0.965, self.ext2, 0.985))
        if 2.12 < u < 2.45:
            ext = 0.985 + (fold - 0.985) * smooth(2.12, 2.45, u)
        d = Gc @ a
        sh = self.shoulder('l', G, P, Gc, d)
        w = sh + d * ext * (self.rig.l1 + self.rig.l2)
        pole = c['arm']['l']['pole']
        e, w = two_bone(sh, w, self.rig.l1, self.rig.l2, Gc @ (norm(pole) + [0, -0.4, 0]))
        return c, G, P, Gc, sh, e, w

    def arc(self, u):
        """Club frame with the face square to the swing arc; at the bottom of the arc that is square to the target."""
        a, b = np.radians(float(self.fa(u))), np.radians(float(self.fb(u)))
        up = np.array([-np.cos(b), np.sin(b), 0])
        s = -up * np.cos(a) + Z * np.sin(a)
        t = up * np.sin(a) + Z * np.cos(a)
        return np.stack([np.cross(-s, t), -s, t], 1)

    def _roll(self, u, R):
        """Angle of a club frame round its shaft, from square to the arc."""
        return np.degrees(Rn.from_matrix(self.arc(u).T @ R).as_rotvec()[1])

    def flat_roll(self, u):
        """Roll that keeps the lead wrist flat, or after impact the trail wrist."""
        _, G, P, Gc, _, e, w = self._fore(u)
        A = self.arc(u)
        if u <= 2:
            return self._roll(u, self.flat(-A[:, 1], norm(w - e)))
        i, r, c = self.rig.ix, self.rig, self.cap.at(u)
        a = self.shoulder('r', G, P, Gc, Gc @ c['arm']['r']['dir'])
        roll = 70.0
        for _ in range(12):
            R = A @ rv(Y, roll)
            wr = w - R @ self.H['l'][1] + R @ self.H['r'][1]
            e, wr = two_bone(a, wr, r.l1, r.l2, Gc @ c['arm']['r']['pole'])
            f = self._roll(u, self.flat(-A[:, 1], norm(wr - e), 'r'))
            roll += ((f - roll + 180) % 360 - 180) * 0.5
        return roll

    def pose(self, u):
        c, G, P, Gc, sh, e, w = self._fore(u)
        R = self.arc(u) @ rv(Y, float(self.fr(u)))
        s = -R[:, 1]
        Rh, off = self.H['l']
        butt = w - R @ off
        info = {}
        pl = c['arm']['l']['pole']
        i = self.rig.ix
        Rr, offr = self.H['r']
        self.shoulder('r', G, P, Gc, Gc @ c['arm']['r']['dir'])
        # When the trail arm cannot reach, the hands come in toward it and the lead elbow folds.
        for _ in range(4):
            d = butt + R @ offr - P[i['upperarm_r']]
            far = np.linalg.norm(d) - (self.rig.l1 + self.rig.l2) * (1.03 if u > 0.3 else 1.06)
            if far > 0:
                butt = butt - norm(d) * far
        w = butt + R @ off
        info['missl'] = self.arm('l', G, P, Gc, w, R @ Rh, norm(pl) + [0, -0.4, 0])[0]
        wr = butt + R @ offr
        info['missr'] = self.arm('r', G, P, Gc, wr, R @ Rr, c['arm']['r']['pole'])[0]
        info['cock'] = np.degrees(np.arccos(np.clip(norm(w - e) @ s, -1, 1)))
        return dict(G=G, P=P, club=(R, butt), info=info)
