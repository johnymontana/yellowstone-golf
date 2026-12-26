/** Working backwards with the simulator: which club, how hard, which line. No trees, no gusts, no luck. */
import { heading, type Hole } from '../course/hole.ts';
import { Surface } from '../course/surfaces.ts';
import type { XZ } from '../course/types.ts';
import { CLUBS, club as clubOf } from './clubs.ts';
import { G } from './flight.ts';
import { flat, launchFor, perfect, puttSpeed, STIMP } from './launch.ts';
import { JUMP } from './lie.ts';
import { pinOf } from './relief.ts';
import { play, RATE, type Flown } from './sim.ts';
import { strikeOf, THUMB, WINDOWS } from './swing.ts';
import { greenRoll } from './turf.ts';
import type { Air, ClubId, Difficulty, Env, Lie, ShotPlan, ShotType, Swing, V3 } from './types.ts';
import type { Wind } from './wind.ts';

const RAD = Math.PI / 180;
/** A perfect lie, for shots worked out on paper. */
export const LEVEL: Lie = {
  surface: Surface.tee,
  quality: 'tee',
  up: 0,
  side: 0,
  speed: 1,
  launch: 0,
  spin: 1,
  error: 1,
  blocked: false,
  label: '',
};
/** Longest first, without the putter. */
const BAG = CLUBS.filter((c) => c.id !== 'pt');

/** A quiet world for planning: the mean wind, nothing in the way. */
const quiet = (env: Env): Env => ({
  ...env,
  wind: (env.wind as Partial<Wind>).steady ?? env.wind,
  obstacles: [],
});

/** Carry of a full swing from a clean lie over flat ground in still air, metres: the number beside a club. */
const carries = new Map<string, number>();
export function carryOf(id: ClubId, air: Air): number {
  if (id === 'pt') return 0;
  const key = `${id} ${air.rho.toFixed(3)} ${(air.ball ?? 1).toFixed(3)}`;
  let c = carries.get(key);
  if (c === undefined) {
    const k = clubOf(id);
    c = flat({ speed: k.speed, launchDeg: k.launch, azDeg: 0, spinRpm: k.spin, axisDeg: 0 }, air).carry;
    if (carries.size > 400) carries.clear();
    carries.set(key, c);
  }
  return c;
}

/** Would a golfer take this club from this lie? */
export function usable(id: ClubId, lie: Lie): boolean {
  if (id === 'pt')
    return (
      lie.surface === Surface.green ||
      lie.surface === Surface.fringe ||
      lie.surface === Surface.fairway ||
      lie.surface === Surface.tee
    );
  const loft = clubOf(id).loft;
  if (id === 'dr') return lie.surface === Surface.tee;
  if (lie.quality === 'plugged') return loft >= 50;
  if (lie.surface === Surface.sand) return loft >= 27;
  if (lie.quality === 'down') return loft >= 30;
  if (lie.quality === 'flier' || lie.quality === 'sitting') return loft >= 22;
  return loft >= (lie.quality === 'bare' ? 18 : 15);
}

const wrap = (deg: number): number => ((deg % 360) + 360) % 360;

/** Along and right of the line from a to b. */
function split(from: V3, end: V3, bearing: number): [along: number, right: number] {
  const s = Math.sin(bearing * RAD);
  const c = -Math.cos(bearing * RAD);
  const dx = end[0] - from[0];
  const dz = end[2] - from[2];
  return [dx * s + dz * c, -dx * c + dz * s];
}

interface Solution {
  plan: ShotPlan;
  shot: Flown;
  /** Distance from the target at the end. */
  miss: number;
  /** How far full power goes past the target; negative: it does not get there. */
  over: number;
}

/** The most a shot may run after landing, as a share of its length: more than that is a ball falling down a hill. */
export const RUN: Record<ShotType, number> = {
  full: 0.2,
  knockdown: 0.35,
  stinger: 0.45,
  pitch: 0.5,
  chip: Infinity,
  flop: 0.4,
  splash: 0.6,
  putt: Infinity,
};

/**
 * Aim and power of one club that finish at the target, as near as it can. A ball that runs away down a slope is
 * judged by where it landed, which is all a golfer can choose there. `once`: only see whether full power gets there.
 */
function* solving(
  hole: Hole,
  env: Env,
  from: V3,
  target: XZ,
  lie: Lie,
  id: ClubId,
  type: ShotType,
  once = false,
): Generator<void, Solution> {
  const want = Math.hypot(target[0] - from[0], target[1] - from[2]);
  const bearing = heading([from[0], from[2]], target);
  const tol = Math.max(0.25, 0.004 * want);
  const run = RUN[type] * (clubOf(id).loft < 20 ? 1.6 : 1);
  let aim = bearing;
  let best: Solution | null = null;

  /** Fly it; returns metres past the target. */
  const shoot = (power: number): number => {
    const plan: ShotPlan = { club: id, type, aimDeg: aim, power, shape: 0, height: 0 };
    const l = launchFor(plan, lie, perfect(plan));
    const shot = play(hole, hole, env, from, l, { trees: false });
    const land = shot.events[0]!.at;
    const lost =
      Math.hypot(shot.end[0] - land[0], shot.end[2] - land[2]) > 8 + run * Math.max(want, shot.carry);
    const [along, right] = split(from, lost ? land : shot.end, bearing);
    const miss = Math.hypot(along - want, right) + (lost ? 4 : 0);
    if (!best || miss < best.miss) best = { plan, shot, miss, over: 0 };
    if (along > 2) aim = wrap(aim - Math.atan2(right, along) / RAD);
    return along - want;
  };

  // A tilted lie starts the ball off to one side: allow for that before the first try.
  const start = launchFor({ club: id, type, aimDeg: 0, power: 1, shape: 0, height: 0 }, lie, {
    power: 1,
    pathDeg: 0,
    faceDeg: 0,
    strikeQ: 1,
    tempo: 0,
  }).azDeg;
  aim = wrap(bearing - start);
  const over = shoot(1);
  yield;
  if (!once && over > 0) {
    let lo = 0;
    let hi = 1;
    let below = -want;
    let above = over;
    for (let i = 0; i < 16 && best!.miss > tol && hi - lo > 5e-4; i++) {
      // False position, pulled toward the middle so that a bounce that jumps does not stall it.
      const p =
        i % 3 === 2
          ? (lo + hi) / 2
          : lo + (hi - lo) * Math.min(0.92, Math.max(0.08, -below / (above - below)));
      const e = shoot(p);
      yield;
      if (e < 0) {
        lo = p;
        below = e;
      } else {
        hi = p;
        above = e;
      }
    }
  } else if (!once)
    for (let i = 0; i < 2 && best!.miss > tol; i++) {
      shoot(1);
      yield;
    }
  best!.over = over;
  return best!;
}

/** Short shots to try before a full swing, nearest first. */
function short(lie: Lie, want: number): [ClubId, ShotType][] {
  if (lie.surface === Surface.sand)
    return want < 50
      ? [
          ['lw', 'splash'],
          ['sw', 'splash'],
          ['gw', 'splash'],
          ['sw', 'pitch'],
          ['gw', 'pitch'],
        ]
      : [];
  const list: [ClubId, ShotType][] = [];
  if (
    want < 14 &&
    (lie.surface === Surface.fringe || lie.surface === Surface.fairway || lie.surface === Surface.firstCut)
  )
    list.push(['pw', 'chip']);
  if (want < 70) list.push(['lw', 'pitch'], ['sw', 'pitch'], ['gw', 'pitch'], ['pw', 'pitch']);
  return list;
}

/** Shot type a club would play to a target this far away. */
function typeFor(id: ClubId, lie: Lie, want: number, air: Air): ShotType {
  const c = clubOf(id);
  const carry = carryOf(id, air) * lie.speed;
  if (lie.surface === Surface.sand && want < 45 && c.types.includes('splash')) return 'splash';
  if (want < 14 && c.types.includes('chip') && lie.quality === 'clean') return 'chip';
  if (want < 0.45 * carry && c.types.includes('pitch')) return 'pitch';
  if (want < 0.25 * carry && c.types.includes('chip')) return 'chip';
  return 'full';
}

/** The result of work that could have been done in slices. */
export function finish<T>(work: Generator<unknown, T>): T {
  for (;;) {
    const n = work.next();
    if (n.done) return n.value;
  }
}

/** What a club should have to spare over the way to the target: an ordinary strike gets 96 to 97 % of what a perfect one does. */
export const SPARE = 0.025;

/** Club and power that finish at the target. Give `club` to keep the player's choice. */
export const planTo = (hole: Hole, env: Env, from: V3, target: XZ, lie: Lie, club?: ClubId): ShotPlan =>
  finish(planning(hole, env, from, target, lie, club));

/** The same with a stop after every flight: some ten of them hold up a picture. */
export function* planning(
  hole: Hole,
  env: Env,
  from: V3,
  target: XZ,
  lie: Lie,
  club?: ClubId,
  more = SPARE,
): Generator<void, ShotPlan> {
  const calm = quiet(env);
  const want = Math.hypot(target[0] - from[0], target[1] - from[2]);
  if (
    club === 'pt' ||
    (!club && lie.surface === Surface.green) ||
    (!club && lie.surface === Surface.fringe && want < 12)
  ) {
    // At the flag a putt should have the pace to drop; anywhere else it should die there.
    const [px, pz] = pinOf(hole, env);
    const p = stroke(
      hole,
      calm,
      from,
      target,
      Math.hypot(target[0] - px, target[1] - pz) < 0.3 ? holePace(env) : 0.12,
    );
    const bearing = heading([from[0], from[2]], target);
    const d = p ? p.length : want;
    const puttRange = puttRangeFor(d);
    return {
      club: 'pt',
      type: 'putt',
      aimDeg: p ? p.aimDeg : bearing,
      power: Math.min(1, d / puttRange),
      shape: 0,
      height: 0,
      puttRange,
    };
  }
  if (club)
    return (yield* solving(hole, calm, from, target, lie, club, typeFor(club, lie, want, env.air))).plan;
  for (const [id, type] of short(lie, want)) {
    if (!usable(id, lie)) continue;
    const s = yield* solving(hole, calm, from, target, lie, id, type);
    if (s.over >= 0) return s.plan;
  }
  // The shortest club that gets there with something to spare. Start from the yardage book and look on either side.
  const bag = BAG.filter((c) => usable(c.id, lie));
  const drop = from[1] - hole.ground.height(target[0], target[1]);
  const tries = new Map<number, number>();
  const over = function* (i: number): Generator<void, number> {
    let o = tries.get(i);
    if (o === undefined)
      tries.set(i, (o = (yield* solving(hole, calm, from, target, lie, bag[i]!.id, 'full', true)).over));
    return o;
  };
  const spare = want * more;
  let i = bag.length - 1;
  while (i > 0 && carryOf(bag[i]!.id, env.air) * lie.speed + drop < want) i--;
  if ((yield* over(i)) >= spare) while (i < bag.length - 1 && (yield* over(i + 1)) >= spare) i++;
  else {
    while (i > 0 && (yield* over(i)) < spare) i--;
    // A bank in front may stop the long clubs and let a lofted one through.
    if ((yield* over(i)) < spare)
      for (let k = 0; k < bag.length; k++) if ((yield* over(k)) > (yield* over(i))) i = k;
  }
  return (yield* solving(hole, calm, from, target, lie, bag[i]!.id, 'full')).plan;
}

/** How far the shot to the pin plays, metres: the distance on level ground without wind that asks for the same swing. */
export function playsLike(hole: Hole, env: Env, from: V3, pin: V3): number {
  const target: XZ = [pin[0], pin[2]];
  const want = Math.hypot(pin[0] - from[0], pin[2] - from[2]);
  const surface = hole.surfaceAt(from[0], from[2]);
  const calm = quiet(env);
  if (surface === Surface.green) {
    const s = stroke(hole, calm, from, target, 0.12);
    return s ? s.length : want;
  }
  // A ball comes down at about 40 degrees.
  const plain = want + (pin[1] - from[1]) / Math.tan(40 * RAD);
  // Far out of reach there is no swing to compare with, and no need to try them all.
  if (carryOf('dr', env.air) * 1.2 + Math.max(0, from[1] - pin[1]) * 1.2 + 20 < want) return plain;
  // The yardage is that of the club that just gets there, whatever the caddie leaves to spare.
  const plan = finish(planning(hole, env, from, target, LEVEL, undefined, 0));
  if (plan.type === 'putt') return want;
  const l = launchFor(plan, LEVEL, perfect(plan));
  const level = flat(l, env.air).carry;
  const shot = play(hole, hole, calm, from, l, { trees: false });
  const far = Math.hypot(shot.end[0] - pin[0], shot.end[2] - pin[2]);
  const plays = want + level - shot.carry;
  // Out of reach, no ground there that holds a ball, or a bank in front of the ball that cut the carry short.
  const slack = 0.3 * want + 5;
  const fair = plays > Math.min(want, plain) - slack && plays < Math.max(want, plain) + slack;
  return far < 0.12 * want + 5 && fair ? plays : plain;
}

/** Putting gauges, metres on flat ground at full pull. The first that leaves some pull to spare. */
export const PUTT_RANGES = [3.75, 7.5, 15, 31.25, 50];
export const puttRangeFor = (d: number): number =>
  PUTT_RANGES.find((r) => d <= 0.9 * r) ?? PUTT_RANGES[PUTT_RANGES.length - 1]!;

interface Stroke {
  aimDeg: number;
  /** What the putt would roll on the flat, metres. */
  length: number;
  /** Nearest the ball comes to the target, and the track offset where it does. */
  miss: number;
  at: number;
  shot: Flown;
}

/** Line and length of a putt that crosses the target at `pace` m/s. null: no putt gets near. */
function stroke(hole: Hole, env: Env, from: V3, target: XZ, pace: number): Stroke | null {
  const want = Math.hypot(target[0] - from[0], target[1] - from[2]);
  if (want < 0.01 || want > 70) return null;
  const bearing = heading([from[0], from[2]], target);
  const s = Math.sin(bearing * RAD);
  const c = -Math.cos(bearing * RAD);
  const drag = 2 * G * greenRoll(env.stimp);
  // Energy: a metre more of putt adds the same v^2 at the target whatever the slope.
  const gain = (25 / 49) * puttSpeed(1, env.stimp) ** 2;
  let aim = bearing;
  let length = want + pace ** 2 / drag;
  let best: Stroke | null = null;
  let lastAim = NaN;
  let lastOff = 0;
  let turn = 1;
  let score = Infinity;
  /** Miss at the target seen from the ball, degrees right, and the speed error there as v^2. */
  let angle = 0;
  let e = 0;
  const roll = (): void => {
    const plan: ShotPlan = {
      club: 'pt',
      type: 'putt',
      aimDeg: aim,
      power: 1,
      shape: 0,
      height: 0,
      puttRange: length,
    };
    const shot = play(hole, hole, env, from, launchFor(plan, LEVEL, perfect(plan)), {
      putt: true,
      trees: false,
    });
    const t = shot.track;
    let near = Infinity;
    let at = 0;
    for (let o = 0; o < t.length; o += 4) {
      const q = (t[o + 1]! - target[0]) ** 2 + (t[o + 3]! - target[1]) ** 2;
      if (q < near) {
        near = q;
        at = o;
      }
    }
    near = Math.sqrt(near);
    const ex = t[at + 1]! - target[0];
    const ez = t[at + 3]! - target[1];
    const off = -ex * c + ez * s;
    const short = Math.max(0, -(ex * s + ez * c));
    let v = 0;
    if (at < t.length - 4) {
      const o = Math.max(0, at - 4);
      v = (Math.hypot(t[at + 5]! - t[o + 1]!, t[at + 7]! - t[o + 3]!) * RATE * 4) / (at + 4 - o);
    }
    e = v > 0 ? v * v - pace * pace : -pace * pace - drag * short;
    angle = Math.atan2(off, Math.max(0.3 * want, want - short)) / RAD;
    const worth = near + 0.15 * Math.abs(e);
    if (worth < score) {
      score = worth;
      best = { aimDeg: wrap(aim), length, miss: near, at, shot };
    }
  };

  for (let k = 0; k < 14; k++) {
    roll();
    if (best!.miss < 0.006 && Math.abs(e) < 0.05) return best;
    // How much the finish answers to the aim: more than one to one where the green falls away.
    if (k > 0 && Math.abs(aim - lastAim) > 0.02)
      turn = Math.min(4, Math.max(0.6, (angle - lastOff) / (aim - lastAim)));
    lastAim = aim;
    lastOff = angle;
    aim -= Math.min(12, Math.max(-12, angle / turn));
    length = Math.max(0.02, length - Math.min(length * 0.6, Math.max(-want, e / gain)));
  }
  if (best!.miss < 0.02) return best;
  // Tiers and saddles upset the steps above. Keep the pace and close in on the line from both sides.
  length = best!.length;
  const mid = (aim = best!.aimDeg);
  roll();
  const side = Math.sign(angle);
  for (const wide of [0.3, 1, 3]) {
    let lo = mid;
    let hi = (aim = mid - side * wide);
    roll();
    if (Math.sign(angle) === side) continue;
    for (let k = 0; k < 11 && best!.miss > 0.01; k++) {
      aim = (lo + hi) / 2;
      roll();
      if (Math.sign(angle) === side) lo = aim;
      else hi = aim;
    }
    break;
  }
  return best;
}

/** How far past the hole a good putt would roll, metres. */
const PAST = 0.45;

const holePace = (env: Env): number => Math.sqrt(2 * greenRoll(env.stimp) * G * PAST);

/** The read: line, pace and path of a putt that drops, or null when nothing gets near. */
export function puttLine(
  hole: Hole,
  env: Env,
  from: V3,
  pin: V3,
): { aimDeg: number; power: number; puttRange: number; points: V3[] } | null {
  const calm = quiet(env);
  const s = stroke(hole, calm, from, [pin[0], pin[2]], holePace(env));
  if (!s || s.miss > 0.3) return null;
  const puttRange = puttRangeFor(s.length);
  const points: V3[] = [];
  const t = s.shot.track;
  let gone = Infinity;
  for (let o = 0; o <= s.at; o += 4) {
    const p: V3 = [t[o + 1]!, t[o + 2]!, t[o + 3]!];
    const l = points[points.length - 1];
    gone = l ? Math.hypot(p[0] - l[0], p[2] - l[2]) : Infinity;
    if (gone >= 0.2 || o === s.at) points.push(p);
  }
  return { aimDeg: s.aimDeg, power: s.length / puttRange, puttRange, points };
}

/** One standard deviation of the power, by how much the difficulty snaps and forgives. */
const POWER: Record<Difficulty, number> = { casual: 0.01, standard: 0.015, pro: 0.022, sim: 0.028 };

export interface Scatter {
  /** One standard deviation of where the ball lands on level ground, metres along and across the line. */
  along: number;
  across: number;
  /** The same for what the lie does to the distance, whoever plays from it. */
  chance: number;
  /** How far it flies there, and the degrees of open face that alone would carry it `across` off the line. */
  carry: number;
  face: number;
}

/** Tempos to look at, in standard deviations. */
const TEMPOS = [-2.4, -1.8, -1.2, -0.6, 0, 0.6, 1.2, 1.8, 2.4];

/** How the strokes of a practised thumb scatter. Give `plan` for a shot other than the full swing of the club. */
export function spread(id: ClubId, lie: Lie, difficulty: Difficulty, plan?: ShotPlan): Scatter {
  const w = WINDOWS[difficulty];
  if (id === 'pt') {
    const d = plan ? plan.power * (plan.puttRange ?? 10) : 10;
    const face = w.putt * THUMB.cross;
    return {
      along: Math.max(0.05, 0.03 * d),
      across: d * Math.tan(face * RAD),
      chance: 0,
      carry: d,
      face,
    };
  }
  const air = { rho: 0.92, mu: 1.81e-5 };
  const p: ShotPlan = { club: id, type: 'full', power: 1, shape: 0, height: 0, ...plan, aimDeg: 0 };
  const from = (d: Partial<Swing>, on = lie): { carry: number; side: number } => {
    const l = launchFor(p, on, { ...perfect(p), ...d });
    const f = flat(l, air);
    const a = (l.azDeg > 180 ? l.azDeg - 360 : l.azDeg) + f.angle;
    return { carry: f.carry, side: f.carry * Math.sin(a * RAD) };
  };
  // Response of carry and side to a small error, then the errors' own spread.
  const base = from({});
  const face = from({ faceDeg: 1 });
  const path = from({ pathDeg: 1 });
  const less = from({ power: p.power * 0.97 });
  const sp = 0.4 * THUMB.flick * w.err;
  const sf = w.err * 38 * THUMB.cross;
  // Tempo is free inside its window and turns into fat and thin strikes outside it: that takes a look at each.
  const sum = { n: 0, carry: 0, carry2: 0, side2: 0 };
  for (const t of TEMPOS) {
    const g = Math.exp((-t * t) / 2);
    const hands = { power: Math.min(1, p.power), flick: 0, cross: 0, tempo: t * THUMB.tempo, slows: 0 };
    const { faceDeg, strikeQ, low } = strikeOf(hands, w);
    const f = strikeQ === 1 && !faceDeg ? base : from({ faceDeg, strikeQ, low });
    sum.n += g;
    sum.carry += g * f.carry;
    sum.carry2 += g * f.carry ** 2;
    sum.side2 += g * (f.side - base.side) ** 2;
  }
  const mean = sum.carry / sum.n;
  const mix = (k: 'carry' | 'side', tempo: number): number =>
    Math.hypot(
      sf * (face[k] - base[k]),
      sp * (path[k] - base[k] + 0.45 * (face[k] - base[k])),
      (POWER[difficulty] / 0.03) * (less[k] - base[k]),
      tempo,
    );
  const across = Math.max(0.5, mix('side', Math.sqrt(sum.side2 / sum.n)));
  let chance = 0;
  if (lie.range && w.luck) {
    const { speed, jump } = lie.range;
    const gain = (JUMP.least + JUMP.most) / 2;
    const more = from({}, { ...lie, speed: lie.speed * 1.03 }).carry - base.carry;
    const sd = Math.hypot(speed / Math.sqrt(3), jump ? gain * Math.sqrt(JUMP.share * (1 - JUMP.share)) : 0);
    chance = (more / 0.03) * sd * w.luck;
  }
  return {
    along: Math.max(0.5, mix('carry', Math.sqrt(Math.max(0, sum.carry2 / sum.n - mean ** 2)))),
    across,
    chance,
    carry: base.carry,
    face: across / Math.max(0.01, face.side - base.side),
  };
}

/** Speed at which a putt of this plan leaves on a green of the given stimp, m/s. For sounds and read-outs. */
export const puttPace = (plan: ShotPlan, stimp = STIMP): number =>
  puttSpeed(plan.power * (plan.puttRange ?? 10), stimp);
