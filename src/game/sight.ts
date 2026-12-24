/**
 * The thing people came to see at a hole (`sight` in hole.json), and how the lens frames it: alone before the fly-over,
 * beside the line of play at the ball, and behind the green when the ball is in the hole.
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
}

export interface Pose {
  eye: V3;
  look: V3;
  fov: number;
}

/** Most the lens turns away from the line of play, degrees. */
const TURN = 6;
/** Degrees of air above the top of a sight, or above the horizon. */
const AIR = 3;
/** Share of the picture's half height that the band at its head leaves free; a phone held sideways is not tall. */
const head = (aspect: number): number => (aspect > 1.9 ? 0.74 : 0.86);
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
    return { at: [g.at[0], low + g.height * 0.4, g.at[1]], low, top: low + g.height * 0.8 };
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
  const top = rise(eye, s.at, s.top);
  const tall = top - rise(eye, s.at, s.low);
  if (tall > 1.5) {
    const fov = portrait ? clamp(tall / 0.42, 34, 66) : clamp(tall / 0.42, 28, 50);
    return { eye, look: ahead(eye, s.at, top - tall / 2), fov };
  }
  const fov = portrait ? 60 : 44;
  // A mountain nearly fills the picture; over a lake or a valley the horizon stands in its upper third.
  const middle = top > 6 ? top - 0.24 * fov : Math.min(-0.12 * fov, top + 0.06 * fov);
  return { eye, look: ahead(eye, s.at, middle), fov };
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

/** The green with the sight behind it, from above: high over a pool, which is a thin line from the side, low before a mountain. */
export function parting(room: Room, pin: V3, s: Sight, aspect: number): Pose {
  const portrait = aspect < 0.9;
  const d = flat(pin, s.at) || 1;
  const pool = s.top - pin[1] < 8 && d < 130;
  const [back, up] = pool ? [14 + d * 0.3, clamp(d * 0.5 + 6, 14, 40)] : [26, 7];
  const h = Math.atan2(s.at[0] - pin[0], -(s.at[2] - pin[2]));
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
        Math.max(0, y - pin[1] - up) * 0.04;
      if (hidden < least) [least, eye] = [hidden, [x, y, z]];
      if (!hidden) break;
    }
  const e = eye!;
  const [low, high] = [rise(e, pin), Math.max(rise(e, s.at, s.top), pool ? -90 : 3)];
  // Seen past a corner the two stand side by side: the lens looks between them.
  const [dp, ds] = [flat(e, pin), flat(e, s.at)];
  const to = [0, 2].map((i) => [(pin[i]! - e[i]!) / dp, (s.at[i]! - e[i]!) / ds] as const);
  const apart = Math.acos(clamp(to[0]![0] * to[0]![1] + to[1]![0] * to[1]![1], -1, 1));
  const mid = (i: 0 | 1) => e[i * 2]! + (to[i]![0] + to[i]![1]) * 50;
  const across = (2 * Math.atan(Math.tan(apart / 2 + 5 * DEG) / aspect)) / DEG;
  const fov = clamp(Math.max((high - low + 9) / 0.66, across), portrait ? 52 : 36, portrait ? 78 : 60);
  return { eye: e, look: ahead(e, [mid(0), 0, mid(1)], (low + high) / 2), fov };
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

/**
 * What the lens gives so that the sight stands in the picture while the ball stays in it. The line of play and the sight
 * share the frame of an upright phone; what stands high is met by letting the ball sink toward the foot of the picture,
 * by opening the lens and by lowering it. `plain`: the stance without a sight, `player`: degrees from the line to his
 * back, negative to the left; the lens does not turn so far that it cuts him off.
 */
export function glance(
  ball: V3,
  aimDeg: number,
  s: Sight,
  aspect: number,
  player: number,
  plain: Stance,
): Stance & { turn: number } {
  const portrait = aspect < 0.9;
  const { dist, up, fov, sit } = plain;
  const [dx, dz] = along(aimDeg);
  const eye: V3 = [ball[0] - dx * dist, ball[1] + up, ball[2] - dz * dist];
  const az = Math.atan2(s.at[0] - eye[0], -(s.at[2] - eye[2])) / DEG;
  const off = ((az - aimDeg + 900) % 360) - 180;
  const wide = Math.atan(Math.tan((fov * DEG) / 2) * aspect) / DEG;
  const reach = portrait ? wide + TURN : wide;
  const share = smooth(reach * 1.5, reach, Math.abs(off));
  if (!share) return { ...plain, turn: 0 };
  const least = portrait ? 0.17 : 0.13;
  const need = Math.max(rise(eye, s.at, s.top), 0) + AIR;
  const at = (k: number): Stance => ({
    dist,
    up: up * lerp(1, 0.72, k * k * share),
    fov: fov + OPEN[portrait ? 0 : 1] * k * k * share,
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
  if (!portrait) return { ...at(k), turn: 0 };
  const free = Math.min(TURN, Math.max(0, wide - Math.abs(player)));
  const [left, right] = player < 0 ? [TURN, free] : [free, TURN];
  return { ...at(k), turn: clamp(off / 2, -left, right) * share };
}
