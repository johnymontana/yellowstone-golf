/**
 * The thing people came to see at a hole (`sight` in hole.json), and how the lens frames it: alone before the fly-over,
 * beside the line of play at the ball, alone again when the player looks over at it, and behind the green when the ball
 * is in the hole.
 */
import { along, type Hole } from '../course/hole.ts';
import type { V3 } from '../physics/types.ts';
import { clamp, lerp, smooth } from './random.ts';
import type { Room } from './room.ts';

export const DEG = Math.PI / 180;

export interface Sight {
  /** The middle of it. */
  at: V3;
  /** Elevation of its foot and of its top; the same for a mountain or a lake, of which only one point is given. */
  low: number;
  top: number;
  /** The geyser whose column it is. */
  vent?: string;
  /** A pool beside the green: from the height of a player a thin line, from above all its colours. */
  pool?: boolean;
}

export interface Pose {
  eye: V3;
  look: V3;
  fov: number;
}

/** Most the lens turns away from the line of play, degrees, unless the design says otherwise. */
export const TURN = 8;
/** Metres from the line of play to the back of the player, and degrees of air behind him. */
const PLAYER = 1.15;
const BEHIND = 0.7;
/** Half the width of the picture in which a sight belongs, and in which it is still seen. */
const FAIR = 0.7;
const EDGE = 0.88;
/** On a wide screen: the half in which it needs no turn of the lens. */
const CALM = 0.44;
/** What an upright phone gives at most to have a sight beside the line of play: a longer way back, and degrees of opening. */
const STEP = 0.45;
const WIDER = 12;
/** The narrowest opening for a look over: a fall far down a canyon is brought closer, as the eye does it. */
const NARROW = 22;
/** Degrees of air above the top of a sight, or above the horizon. */
const AIR = 3;
/**
 * Share of the picture's half height that is free of words: the band at its head and, on an upright phone, the distance
 * and the wind, which stand side by side below it. A phone held sideways is not tall.
 */
const head = (aspect: number): number => (aspect > 1.9 ? 0.74 : aspect < 0.9 ? 0.64 : 0.86);
/** Degrees the lens opens at most to take in what stands high, on an upright phone and on a wide screen. */
const OPEN = [10, 14] as const;

const flat = (a: V3, b: V3): number => Math.hypot(b[0] - a[0], b[2] - a[2]);
const rise = (a: V3, b: V3, y = b[1]): number => Math.atan2(y - a[1], flat(a, b)) / DEG;
const xyz = (p: V3) => ({ x: p[0], y: p[1], z: p[2] });

/** The sight with the height that the falls or the geyser at its place are known to have. */
export function sightOf(hole: Hole): Sight | null {
  const { sight, falls, geysers } = hole.json;
  if (!sight) return null;
  const [x, z, y] = sight.at;
  const by = (p: readonly number[], r: number) => Math.hypot(p[0]! - x, p[1]! - z) < r;
  const f = falls?.find((k) => by(k.top, 80) || by(k.bottom, 80));
  if (f) {
    const [low, top] = [f.bottom[2], f.top[2]];
    return { at: [(f.top[0] + f.bottom[0]) / 2, (low + top) / 2, (f.top[1] + f.bottom[1]) / 2], low, top };
  }
  const g = geysers?.find((k) => by(k.at, 20));
  if (g) {
    const low = hole.ground.height(...g.at);
    return { at: [g.at[0], low + g.height * 0.4, g.at[1]], low, top: low + g.height * 0.8, vent: g.id };
  }
  return { at: [x, y, z], low: y, top: y };
}

/** A point `m` metres from the eye that stands where the lens has to look, `up` degrees above level. */
function ahead(eye: V3, to: V3, up: number, m = 60): V3 {
  const d = flat(eye, to) || 1;
  return [
    eye[0] + ((to[0] - eye[0]) / d) * m,
    eye[1] + Math.tan(up * DEG) * m,
    eye[2] + ((to[2] - eye[2]) / d) * m,
  ];
}

/** The sight alone. `eye` is given by the design, or lies above the tee, as high as it takes to see over what is there. */
export function opening(hole: Hole, room: Room, s: Sight, portrait: boolean): Pose {
  const { from, look } = hole.json.sight!;
  let eye: V3 | null = from ? [from[0], from[2], from[1]] : null;
  if (eye && look) {
    const to: V3 = [look[0], look[2], look[1]];
    return { eye, look: ahead(eye, to, rise(eye, to)), fov: portrait ? 60 : 44 };
  }
  if (!eye) {
    const [x, z] = Object.values(hole.json.tees)[0]!.at;
    const y = room.ground(x, z);
    const d = Math.hypot(s.at[0] - x, s.at[2] - z) || 1;
    // A step before the ball: the player, who is ready to swing, would stand in the picture with half his body.
    const over = (up: number): V3 => [x + ((s.at[0] - x) / d) * 2, y + up, z + ((s.at[2] - z) / d) * 2];
    const clear = (e: V3) =>
      !room.between(xyz(e), xyz(s.at)) && !room.between(xyz(e), { ...xyz(s.at), y: s.top });
    eye = over([4, 6, 9, 13, 18, 24].find((up) => clear(over(up))) ?? 9);
  }
  return { eye, ...facing(eye, s, portrait) };
}

/** How the lens looks at the sight alone from `eye`; `least`: the narrowest it may go for one that is small from there. */
function facing(
  eye: V3,
  s: Sight,
  portrait: boolean,
  least = portrait ? 34 : 28,
): Pick<Pose, 'look' | 'fov'> {
  const top = rise(eye, s.at, s.top);
  const tall = top - rise(eye, s.at, s.low);
  if (tall > 1.5) {
    const fov = clamp(tall / 0.42, least, portrait ? 66 : 50);
    return { look: ahead(eye, s.at, top - tall / 2), fov };
  }
  if (s.pool) return { look: ahead(eye, s.at, top), fov: portrait ? 44 : 30 };
  const fov = portrait ? 60 : 44;
  // A mountain nearly fills the picture; over a lake or a valley the horizon stands in its upper third.
  const middle = top > 6 ? top - 0.24 * fov : Math.min(-0.12 * fov, top + 0.06 * fov);
  return { look: ahead(eye, s.at, middle), fov };
}

/** The way into the opening view: a slow rise and a breath closer. `u` runs from 0 to 1. */
export function drawNear({ eye, look, fov }: Pose, u: number): Pose {
  const left = (1 - Math.min(1, u)) ** 2;
  const move: V3 = [(eye[0] - look[0]) * 0.02 * left, -1.2 * left, (eye[2] - look[2]) * 0.02 * left];
  const by = (p: V3): V3 => [p[0] + move[0], p[1] + move[1], p[2] + move[2]];
  return { eye: by(eye), look: by(look), fov: fov * (1 + 0.07 * left) };
}

/** Share of a way at a share of its time: from rest to rest, at one speed in between. */
export function fromRest(t: number): number {
  const ramp = 0.14;
  const end = Math.min(t, 1 - t);
  const u = end < ramp ? (end * end) / (2 * ramp) : end - ramp / 2;
  return (t < 0.5 ? u : 1 - ramp - u) / (1 - ramp);
}

/**
 * The way from the opening view to the line of play (`sight.way`), as points for the lens and for what it looks at: along
 * the road into the picture, always toward where the way leads next. `on`: where the fly-over goes on from there.
 */
export function wayIn(from: Pose, way: readonly (readonly [number, number, number])[], on: V3[]) {
  const cam: V3[] = [from.eye, ...way.map(([x, z, y]): V3 => [x, y, z])];
  const all = [...cam, ...on];
  const reach = 80;
  const eye = cam.map((c, i): V3 => {
    let k = i + 1;
    while (k < all.length - 1 && flat(c, all[k]!) < reach) k++;
    const to = all[k]!;
    return ahead(c, to, rise(c, to, to[1] - 20), Math.min(reach, flat(c, to)));
  });
  eye[0] = from.look;
  return { cam, eye };
}

/**
 * The green with the sight behind it, from above: high over a pool, which is a thin line from the side, low before a mountain.
 * `beside`: something else that belongs in the picture. The two stand on either side of the flag.
 */
export function parting(room: Room, pin: V3, s: Sight, aspect: number, beside: Sight | null = null): Pose {
  const portrait = aspect < 0.9;
  const d = flat(pin, s.at) || 1;
  const pool = s.top - pin[1] < 8 && d < 130;
  const [back, up] = pool ? [14 + d * 0.3, clamp(d * 0.5 + 6, 14, 40)] : [26, 7];
  const toward = Math.atan2(s.at[0] - pin[0], -(s.at[2] - pin[2]));
  // Degrees from the flag to either of two.
  const pair = beside ? offLine(pin, beside.at, toward / DEG) / 2 : 0;
  const h = toward + pair * DEG;
  // A pool is as wide as it is famous: no tree may stand before its rim either.
  const w = pool ? 6 : 0;
  const rims: V3[] = [-w, 0, w].map((k) => [
    s.at[0] + Math.cos(h) * k,
    (s.at[1] + s.top) / 2,
    s.at[2] + Math.sin(h) * k,
  ]);
  let eye: V3 | null = null;
  let least = Infinity;
  for (const more of [0, 5, 11])
    for (const turn of [0, 12, -12, 26, -26]) {
      const a = h + turn * DEG;
      const x = pin[0] - Math.sin(a) * back;
      const z = pin[2] + Math.cos(a) * back;
      const y = Math.max(pin[1] + up + more, room.ground(x, z) + 2.5, room.canopyTop(x, z, 3) + 3);
      const e = { x, y, z };
      const hidden =
        room.between(e, { x: pin[0], y: pin[1] + 1, z: pin[2] }) * 2 +
        rims.reduce((n, p) => n + room.between(e, xyz(p)), 0) / 3 +
        (beside ? room.between(e, { ...xyz(beside.at), y: beside.top }) / 3 : 0) +
        (beside ? Math.abs(turn) * 0.04 : 0) +
        Math.max(0, y - pin[1] - up) * 0.04;
      if (hidden < least) [least, eye] = [hidden, [x, y, z]];
      if (!hidden) break;
    }
  const e = eye!;
  const [low, high] = [rise(e, pin), Math.max(rise(e, s.at, s.top), pool ? -90 : 3)];
  // Seen past a corner the two stand side by side: the lens looks between them. With a pair, at the flag.
  const [dp, ds] = [flat(e, pin), flat(e, s.at)];
  const to = [0, 2].map((i) => [(pin[i]! - e[i]!) / dp, (s.at[i]! - e[i]!) / ds] as const);
  const apart = Math.acos(clamp(to[0]![0] * to[0]![1] + to[1]![0] * to[1]![1], -1, 1));
  const mid = (i: 0 | 1) => e[i * 2]! + (to[i]![0] + to[i]![1]) * 50;
  const aside = beside ? Math.abs(pair) * DEG : apart / 2;
  const across = (2 * Math.atan(Math.tan(aside + 5 * DEG) / aspect)) / DEG;
  const fov = clamp(Math.max((high - low + 9) / 0.66, across), portrait ? 52 : 36, portrait ? 78 : 60);
  const between: V3 = beside ? pin : [mid(0), 0, mid(1)];
  return { eye: e, look: ahead(e, between, (low + high) / 2), fov };
}

/** From one view into another: up first, clear of the player and of what stands round the green, and turning on the way. */
export function turnAway(from: Pose, to: Pose, u: number): Pose {
  const away = smooth(0.06, 1, u);
  const eye: V3 = [
    lerp(from.eye[0], to.eye[0], away),
    lerp(from.eye[1], to.eye[1], smooth(0, 0.8, u)),
    lerp(from.eye[2], to.eye[2], away),
  ];
  const yaw = (p: Pose) => Math.atan2(p.look[0] - p.eye[0], p.look[2] - p.eye[2]);
  const k = smooth(0, 0.85, u);
  const turn = yaw(to) - yaw(from);
  const az = yaw(from) + Math.atan2(Math.sin(turn), Math.cos(turn)) * k;
  const pitch = lerp(rise(from.eye, from.look), rise(to.eye, to.look), k);
  return {
    eye,
    look: [eye[0] + Math.sin(az) * 60, eye[1] + Math.tan(pitch * DEG) * 60, eye[2] + Math.cos(az) * 60],
    fov: lerp(from.fov, to.fov, k),
  };
}

/** Where the lens stands and how it looks at the ball: metres behind and above it, field of view, height of the ball in the picture. */
export interface Stance {
  dist: number;
  up: number;
  fov: number;
  sit: number;
}

/** Degrees from the line of play, right (+) or left, to something seen from the lens. */
export const offLine = (eye: V3, to: V3, aimDeg: number): number =>
  ((Math.atan2(to[0] - eye[0], -(to[2] - eye[2])) / DEG - aimDeg + 900) % 360) - 180;

/** Half the width of the picture in degrees, or that of a share of it. */
const half = (fov: number, aspect: number, share = 1): number =>
  Math.atan(share * Math.tan((fov * DEG) / 2) * aspect) / DEG;

/**
 * What the lens gives so that the sight stands in the picture while the ball stays in it. The line of play and the sight
 * share the frame: the lens turns between them, and where an upright phone is too narrow for that it steps back and opens
 * until the player still fits in beside the line. What stands high is met by letting the ball sink toward the foot of the
 * picture, by opening the lens and by lowering it. `plain`: the stance without a sight; `side`: where the player stands,
 * -1 left of the line, 1 right of it; `most`: degrees the lens may turn.
 */
export function glance(
  ball: V3,
  aimDeg: number,
  s: Sight,
  aspect: number,
  side: -1 | 1,
  plain: Stance,
  most = TURN,
): Stance & { turn: number } {
  const portrait = aspect < 0.9;
  const { up, sit } = plain;
  const [dx, dz] = along(aimDeg);
  const from = (dist: number): V3 => [ball[0] - dx * dist, ball[1] + up, ball[2] - dz * dist];
  const off = offLine(from(plain.dist), s.at, aimDeg);
  const far = Math.abs(off);
  // Turned away from the player, the lens would cut him off.
  const away = Math.sign(off) !== side;
  const back = (k: number) => plain.dist * (1 + STEP * k);
  const open = (k: number) => plain.fov + WIDER * k;
  // On an upright phone the ball leaves the middle by a quarter of the picture at most.
  const quarter = (k: number) => (portrait ? half(open(k), aspect, 0.47) : 90);
  const turns = (k: number) =>
    away
      ? clamp(
          half(open(k), aspect) - Math.atan2(PLAYER, back(k)) / DEG - BEHIND,
          0,
          Math.min(most, quarter(k)),
        )
      : Math.min(most, quarter(k), half(open(k), aspect, 0.8));
  const reach = (k: number, share: number) => half(open(k), aspect, share) + turns(k);
  let aside = 0;
  if (portrait && far > reach(0, FAIR)) {
    aside = 1;
    if (far < reach(1, FAIR)) {
      let lo = 0;
      for (let i = 0; i < 12; i++) {
        const m = (lo + aside) / 2;
        if (reach(m, FAIR) < far) lo = m;
        else aside = m;
      }
    }
  }
  // Out of reach on every way: the lens lets go of it as the aim turns on. A phone that has stepped back for nothing would
  // only show the edge of the tee.
  // A design that allows a longer turn wants its sight even near the edge of the picture.
  const wanted = portrait && most > TURN;
  const limit = portrait ? reach(1, wanted ? 0.94 : FAIR) : reach(0, EDGE) * 1.2;
  const share = smooth(limit, limit * (wanted ? 0.93 : 0.85), far);
  if (!share) return { ...plain, turn: 0 };
  aside *= share;
  const dist = back(aside);
  const fov = open(aside);
  const eye = from(dist);
  const least = portrait ? 0.17 : 0.13;
  const need = Math.max(rise(eye, s.at, s.top), 0) + AIR;
  const at = (k: number): Stance => ({
    dist,
    up: up * lerp(1, 0.72, k * k * share),
    fov: Math.max(fov, plain.fov + OPEN[portrait ? 0 : 1] * k * k * share),
    sit: Math.min(sit, lerp(sit, least, clamp(k * 1.5, 0, 1) * share)),
  });
  const highest = (k: number) => {
    const g = at(k);
    const t = Math.tan((g.fov * DEG) / 2);
    return (Math.atan((1 - 2 * g.sit) * t) - Math.atan2(g.up, dist) + Math.atan(head(aspect) * t)) / DEG;
  };
  let k = highest(0) >= need ? 0 : 1;
  if (k && highest(1) > need) {
    let lo = 0;
    for (let i = 0; i < 14; i++) {
      const m = (lo + k) / 2;
      if (highest(m) < need) lo = m;
      else k = m;
    }
  }
  const g = at(k);
  const want = portrait
    ? Math.max(far / 2, far - half(g.fov, aspect, FAIR))
    : far - half(g.fov, aspect, CALM);
  return { ...g, turn: Math.sign(off) * clamp(want, 0, turns(aside)) * share };
}

/** What the lens needs to know of the ball to look over at the sight from there. */
export interface Stood {
  ball: V3;
  aimDeg: number;
  side: -1 | 1;
}

/** Degrees the lens leans to a fall behind the ball in the air: to the side, and up. */
const LEAN = [15, 16] as const;

/**
 * Where to look instead of at `to`, so that a fall behind the ball in the air stays in the picture: as far to its side and
 * up to its top as the lens may lean, and not at all where it stands far out of the picture.
 */
export function lean(eye: V3, to: V3, fov: number, aspect: number, s: Sight): V3 {
  const yaw = Math.atan2(to[0] - eye[0], -(to[2] - eye[2])) / DEG;
  const off = offLine(eye, s.at, yaw);
  const near = smooth(half(fov, aspect) + LEAN[0] + 12, half(fov, aspect) + LEAN[0] - 4, Math.abs(off));
  if (!near) return to;
  const side = clamp(Math.abs(off) - half(fov, aspect, FAIR), 0, LEAN[0]) * Math.sign(off) * near;
  const pitch = rise(eye, to);
  const head = Math.atan(0.8 * Math.tan((fov * DEG) / 2)) / DEG;
  const up = clamp(rise(eye, s.at, s.top) - pitch - head, 0, LEAN[1]) * near;
  const [dx, dz] = along(yaw + side);
  const d = flat(eye, to) || 1;
  return [eye[0] + dx * d, eye[1] + Math.tan((pitch + up) * DEG) * d, eye[2] + dz * d];
}

/**
 * The view when the player looks over at the sight from the ball: from where the lens stands anyway, higher if ground,
 * trees or he himself are in the way, or from a step past the ball. Null: it is not seen from here.
 */
export function lookOver(room: Room, from: Pose, s: Sight, aspect: number, p: Stood): Pose | null {
  const portrait = aspect < 0.9;
  const [bx, by, bz] = p.ball;
  const d = Math.hypot(s.at[0] - bx, s.at[2] - bz) || 1;
  const past: V3 = [bx + ((s.at[0] - bx) / d) * 2.5, by + 1.9, bz + ((s.at[2] - bz) / d) * 2.5];
  const [dx, dz] = along(p.aimDeg);
  const him: V3 = [bx - dz * p.side * PLAYER * 0.8, by + 1.9, bz + dx * p.side * PLAYER * 0.8];
  // The way past the ball is free only on the side where he does not stand.
  const spots: V3[] = Math.sign(offLine(p.ball, s.at, p.aimDeg)) === p.side ? [from.eye] : [from.eye, past];
  let best: Pose | null = null;
  let least = 2.6;
  for (const up of s.pool ? [6.5, 10, 14] : [0, 1.2, 2.5, 4, 6.5, 10])
    for (const [i, at] of spots.entries()) {
      const eye: V3 = [at[0], at[1] + up, at[2]];
      const pose = { eye, ...facing(eye, s, portrait, NARROW) };
      const [w, h] = [half(pose.fov, aspect), pose.fov / 2];
      const aim = rise(eye, pose.look);
      const beside = Math.abs(offLine(eye, him, Math.atan2(s.at[0] - eye[0], -(s.at[2] - eye[2])) / DEG));
      const cut = beside < w + 6 && rise(eye, him) > aim - h ? 1.5 : 0;
      const hidden = [s.top, (s.low + s.top) / 2, s.low].map((y) =>
        room.between(xyz(eye), { ...xyz(s.at), y }),
      );
      const cost = hidden[0]! + hidden[1]! * 0.7 + hidden[2]! * 0.12 + cut + up * 0.07 + i * 0.1;
      if (cost < least) [least, best] = [cost, pose];
    }
  return best;
}
