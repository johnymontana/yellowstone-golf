/** From what the player meant and did to the ball leaving the club (docs/research/golf-physics.md, 7 to 9). */
import { club, FACE, SHOTS, STRIKE } from './clubs.ts';
import { Ball, CALM, fly, G, RADIUS, strike } from './flight.ts';
import { greenRoll } from './turf.ts';
import type { Air, Launch, Lie, ShotPlan, Swing } from './types.ts';

const RAD = Math.PI / 180;
/** Green speed that Launch.speed of a putt refers to. */
export const STIMP = 10;
/** Nobody putts harder than this, m/s. */
const PUTT_MAX = 11;

/** What an overswing is worth: this much more ball speed at 108 %. The window for it is in game/swing.ts. */
const EXTRA = 0.03;
/** Ball speed against power, so that carry is close to linear in power. */
export const speedFromPower = (p: number): number =>
  p > 1 ? 1 + (EXTRA * Math.min(0.08, p - 1)) / 0.08 : 0.3 + 0.7 * Math.pow(Math.max(0, p), 0.85);

/** A thin strike at its worst: this much lower, with this share of the spin gone (research 8.5). */
const THIN = { launch: -5, spin: 0.3 };

/** Off the middle the head turns about the ball: at this distance and beyond no more than that, mm. */
const EDGE = 25;

/**
 * The explosion out of sand, by where the club goes in: multipliers on speed, spin and error, degrees on the launch, how
 * thin a strike still takes sand before the ball, and how much more or less a fat one costs.
 */
const SAND = {
  '-1': { speed: 0.84, spin: 0.45, launch: -3, error: 0.8, spare: 0.7, fat: 0.8 },
  '0': { speed: 1, spin: 1, launch: 0, error: 1, spare: 0.4, fat: 1 },
  '1': { speed: 1.12, spin: 2.1, launch: -1, error: 1.25, spare: 0.12, fat: 1.3 },
} as const;
/** The leading edge at the ball's equator: out of the bunker like a bullet. */
const BLADE = { speed: 2, launch: -24, spin: 0.35 };

/** From 0, sand between club and ball, to 1: none, and the ball is bladed. */
export function bladed(plan: ShotPlan, swing: Swing): number {
  if (plan.type !== 'splash') return 0;
  const thin = Math.max(0, -(swing.low ?? 0));
  return Math.min(1, Math.max(0, (thin - SAND[plan.sand ?? 0].spare) / 0.25));
}

/** The short shots: distance goes with the square of the speed, so this makes it linear in power down to a few metres. */
const touch = (p: number): number => Math.sqrt(Math.min(1.08, Math.max(0.002, p)));

/**
 * Speed of a putt that stops after d metres on a flat green. It leaves without spin, slides until it has 5/7 of
 * its speed, then rolls.
 */
export function puttSpeed(d: number, stimp: number): number {
  return Math.sqrt((2 * G * Math.max(0, d)) / (24 / 49 / 0.35 + 25 / 49 / greenRoll(stimp)));
}

export const perfect = (plan: ShotPlan): Swing => ({
  power: plan.power,
  pathDeg: 0,
  faceDeg: 0,
  strikeQ: 1,
  tempo: 0,
});

/** Horizontal distance and sideways angle (right positive) of a flight over flat ground at launch height, no wind. */
export function flat(l: Launch, air: Air): { carry: number; angle: number; side: number } {
  const b = new Ball();
  strike(b, [0, RADIUS, 0], l.speed * (air.ball ?? 1), l.launchDeg, 0, l.spinRpm, l.axisDeg);
  let y = b.y;
  let x = 0;
  let z = 0;
  for (let i = 0; i < 1500; i++) {
    y = b.y;
    x = b.x;
    z = b.z;
    fly(b, 0.01, air, CALM);
    if (b.y < RADIUS && b.vy < 0) break;
  }
  const k = y > b.y ? Math.min(1, Math.max(0, (y - RADIUS) / (y - b.y))) : 1;
  x += (b.x - x) * k;
  z += (b.z - z) * k;
  return { carry: Math.hypot(x, z), angle: Math.atan2(x, -z) / RAD, side: x };
}

/** Air of the park at 2250 m on a mild day: the shape tables are made for it. */
const PARK: Air = { rho: 0.92, mu: 1.81e-5 };
const drift = new Map<string, number>();

/** Launch from path and face, before the lie. */
function strikeAt(
  plan: ShotPlan,
  path: number,
  face: number,
  launchDeg: number,
  speed: number,
  spin: number,
): Launch {
  const s = STRIKE[plan.club];
  const loft = Math.max(2, (launchDeg - (1 - s.face) * s.attack) / s.face);
  return {
    speed,
    launchDeg,
    azDeg: s.face * face + (1 - s.face) * path,
    spinRpm: spin,
    axisDeg: Math.atan((s.axis * (face - path)) / Math.max(4, loft - s.attack)) / RAD,
  };
}

/**
 * The launch of a swing. Shape is part of the plan: the aim is turned so that a perfect draw or fade still
 * finishes on the aim line. The player's own path and face come on top, scaled by the lie.
 */
export function launchFor(plan: ShotPlan, lie: Lie, swing: Swing): Launch {
  const c = club(plan.club);
  if (plan.type === 'putt') {
    const v = puttSpeed(Math.max(0, swing.power) * (plan.puttRange ?? 10), STIMP) * swing.strikeQ;
    return {
      speed: Math.min(PUTT_MAX, v),
      launchDeg: 2,
      azDeg: turn(plan.aimDeg + swing.faceDeg),
      spinRpm: 0,
      axisDeg: 0,
      aimDeg: plan.aimDeg,
    };
  }
  const t = SHOTS[plan.type];
  const short =
    plan.type === 'pitch' || plan.type === 'chip' || plan.type === 'flop' || plan.type === 'splash';
  const p = short ? touch(swing.power) : speedFromPower(swing.power);
  const sand = SAND[plan.type === 'splash' ? (plan.sand ?? 0) : 0];
  const wild = lie.error * sand.error;
  const launchDeg = c.launch + t.launch + 2.5 * plan.height;
  const spin = c.spin * t.spin * (1 + 0.1 * plan.height);

  // Path 3.5 degrees a step, face half of it: the ball starts on one side and comes back. Enough to see, and
  // to get a driver seven metres round a tree.
  const path = -3.5 * plan.shape;
  let shapeTurn = 0;
  if (plan.shape) {
    const key = `${plan.club} ${plan.type} ${plan.height} ${plan.shape}`;
    let d = drift.get(key);
    if (d === undefined) drift.set(key, (d = shaped(plan, path, launchDeg, c.speed * t.speed, spin)));
    shapeTurn = -d;
  }
  // Tilt a lofted face sideways and it points downhill.
  const face = path / 2 + swing.faceDeg * wild - lie.side * Math.tan(c.loft * RAD);
  const l = strikeAt(plan, path + swing.pathDeg * wild, face, launchDeg, c.speed * t.speed * p, spin * p);
  const low = swing.low ?? 0;
  const blade = bladed(plan, swing);
  // Out of sand the ball rides on sand: short of blading it a thin strike only takes less of it.
  const thin = plan.type === 'splash' ? 0 : Math.max(0, -low);
  const off = Math.max(-EDGE, Math.min(EDGE, swing.off ?? 0));
  const { gear, loss } = FACE[plan.club];
  const q =
    (plan.type === 'splash' && low > 0 ? 1 - (1 - swing.strikeQ) * sand.fat : swing.strikeQ) *
    (1 - loss * (off / EDGE) ** 2) *
    sand.speed *
    (1 + (BLADE.speed - 1) * blade);
  const lift = lie.launch + 0.9 * lie.up + sand.launch + THIN.launch * thin + BLADE.launch * blade;
  return {
    speed: l.speed * q * lie.speed * (1 - 0.004 * Math.abs(lie.up)),
    launchDeg: Math.max(lie.up + 1.5, Math.min(70, l.launchDeg + lift)),
    azDeg: turn(plan.aimDeg + l.azDeg + shapeTurn),
    spinRpm:
      l.spinRpm *
      lie.spin *
      (0.6 + 0.4 * swing.strikeQ) *
      (1 - THIN.spin * thin) *
      sand.spin *
      (1 - (1 - BLADE.spin) * blade),
    axisDeg: l.axisDeg - gear * off,
    aimDeg: plan.aimDeg,
  };
}

/** Where a perfect shaped shot would land, degrees right of the start line's aim. */
function shaped(plan: ShotPlan, path: number, launchDeg: number, speed: number, spin: number): number {
  const l = strikeAt(plan, path, path / 2, launchDeg, speed, spin);
  return l.azDeg + flat(l, PARK).angle;
}

const turn = (deg: number): number => ((deg % 360) + 360) % 360;
