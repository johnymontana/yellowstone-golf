/** From what the player meant and did to the ball leaving the club (docs/research/golf-physics.md, 7 to 9). */
import { club, SHOTS, STRIKE } from './clubs.ts';
import { Ball, CALM, fly, G, RADIUS, strike } from './flight.ts';
import { greenRoll } from './turf.ts';
import type { Air, Launch, Lie, ShotPlan, Swing } from './types.ts';

const RAD = Math.PI / 180;
/** Green speed that Launch.speed of a putt refers to. */
export const STIMP = 10;
/** Nobody putts harder than this, m/s. */
const PUTT_MAX = 11;

/** Ball speed against power, so that carry is close to linear in power. */
export const speedFromPower = (p: number): number =>
  0.3 + 0.7 * Math.pow(Math.min(1.08, Math.max(0, p)), 0.85);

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
  const face = path / 2 + swing.faceDeg * lie.error - lie.side * Math.tan(c.loft * RAD);
  const l = strikeAt(
    plan,
    path + swing.pathDeg * lie.error,
    face,
    launchDeg,
    c.speed * t.speed * p,
    spin * p,
  );
  const dyn = Math.max(lie.up + 1.5, Math.min(70, l.launchDeg + lie.launch + 0.9 * lie.up));
  return {
    speed: l.speed * swing.strikeQ * lie.speed * (1 - 0.004 * Math.abs(lie.up)),
    launchDeg: dyn,
    azDeg: turn(plan.aimDeg + l.azDeg + shapeTurn),
    spinRpm: l.spinRpm * lie.spin * (0.6 + 0.4 * swing.strikeQ),
    axisDeg: l.axisDeg,
    aimDeg: plan.aimDeg,
  };
}

/** Where a perfect shaped shot would land, degrees right of the start line's aim. */
function shaped(plan: ShotPlan, path: number, launchDeg: number, speed: number, spin: number): number {
  const l = strikeAt(plan, path, path / 2, launchDeg, speed, spin);
  return l.azDeg + flat(l, PARK).angle;
}

const turn = (deg: number): number => ((deg % 360) + 360) % 360;
