/**
 * The round as plain data and pure transitions: stroke play, penalties, picking up, the trail clock.
 * No DOM, no three.js. The whole Round is JSON, so a round survives a closed tab.
 */
import { Surface, type SurfaceId } from '../course/surfaces.ts';
import type { TeeId } from '../course/types.ts';
import type { HerdState, RoundSetup } from '../graph/types.ts';
import type { Difficulty, V3 } from '../physics/types.ts';
import { hash, pick, rng } from './random.ts';
import type { Ruling } from './rules.ts';

/** What the menus need to know about a hole without loading its land. */
export interface HoleCard {
  id: string;
  number: number;
  name: string;
  place: string;
  par: number;
  blurb: string;
  lonlat: [number, number];
  yards: Partial<Record<TeeId, number>>;
}

export interface HoleScore {
  hole: string;
  par: number;
  /** Penalties included. */
  strokes: number;
  penalties: number;
  putts: number;
  /** Tee shot on a par 4 or 5 came to rest on the fairway. Null on par 3s and before the tee shot. */
  fairway: boolean | null;
  /** On the green with two putts in hand for par. */
  green: boolean;
  done: boolean;
  pickedUp: boolean;
  /** The best score here before this one, from the same tees at the same difficulty. Set when the hole is done. */
  before?: number | null;
  /** The easiest setting used on this hole, when the difficulty was changed while playing it. */
  eased?: Difficulty;
}

/**
 * arrive   standing on the tee, camera shows the hole
 * address  ready to hit
 * flight   the ball is moving
 * holed    this hole is over, card on show
 * finished the round is over
 */
export type Phase = 'arrive' | 'address' | 'flight' | 'holed' | 'finished';

export interface Round {
  v: 1;
  id: string;
  setup: RoundSetup;
  condition: ConditionId | null;
  /** Position in setup.holes. */
  index: number;
  phase: Phase;
  scores: HoleScore[];
  ball: V3;
  surface: SurfaceId;
  /** The last stroke was a putt, or the ball lies on the green: the putter comes out. */
  putting: boolean;
  /** Trail clock, seconds since the round began. */
  clock: number;
  ruling: Ruling | null;
  /** When it was put aside, ms. */
  at?: number;
  /** Where the animals of this hole stood then. Rounds from before this was kept have none. */
  herds?: HerdState[];
}

/** Strokes over par at which the hole ends, so that no hole can trap a player. */
export const PICK_UP = 5;
/** Walking pace over open ground, m/s. */
export const WALK = 1.35;

export const teeFor = (h: Pick<HoleCard, 'yards'>, want: TeeId): TeeId => {
  const order: TeeId[] = ['gold', 'blue', 'white', 'red'];
  const have = order.filter((t) => h.yards[t] !== undefined);
  if (have.includes(want)) return want;
  const i = order.indexOf(want);
  // The nearest set of tees that this hole has, shorter first.
  return (
    have.sort((a, b) => Math.abs(order.indexOf(a) - i + 0.1) - Math.abs(order.indexOf(b) - i + 0.1))[0] ??
    want
  );
};

export function startRound(
  setup: RoundSetup,
  pars: Record<string, number>,
  condition: ConditionId | null = null,
): Round {
  if (!setup.holes.length) throw new Error('a round needs a hole');
  return {
    v: 1,
    id: `r${setup.seed.toString(36)}`,
    setup: condition === 'rut' ? { ...setup, rut: true } : setup,
    condition,
    index: 0,
    phase: 'arrive',
    scores: setup.holes.map((hole) => ({
      hole,
      par: pars[hole] ?? 4,
      strokes: 0,
      penalties: 0,
      putts: 0,
      fairway: null,
      green: false,
      done: false,
      pickedUp: false,
    })),
    ball: [0, 0, 0],
    surface: Surface.tee,
    putting: false,
    clock: 0,
    ruling: null,
  };
}

export const current = (r: Round): HoleScore => r.scores[r.index]!;
/** Number of the stroke about to be played, or in the air. */
export const strokeNo = (r: Round): number => current(r).strokes + (r.phase === 'flight' ? 0 : 1);

const need = (r: Round, ...ok: Phase[]) => {
  if (!ok.includes(r.phase)) throw new Error(`not possible while ${r.phase}`);
};
const score = (r: Round, patch: Partial<HoleScore>): HoleScore[] =>
  r.scores.map((s, i) => (i === r.index ? { ...s, ...patch } : s));

export function teeUp(r: Round, tee: V3): Round {
  need(r, 'arrive');
  return { ...r, ball: tee, surface: Surface.tee, putting: false, ruling: null };
}

export function address(r: Round): Round {
  need(r, 'arrive', 'address');
  return { ...r, phase: 'address' };
}

export function strike(r: Round, putt: boolean): Round {
  need(r, 'address');
  const s = current(r);
  return {
    ...r,
    phase: 'flight',
    ruling: null,
    putting: putt,
    scores: score(r, { strokes: s.strokes + 1, putts: s.putts + (putt ? 1 : 0) }),
  };
}

export interface Outcome {
  holed: boolean;
  /** Where the ball came to rest and on what, before any relief. */
  end: V3;
  endSurface: SurfaceId;
  ruling: Ruling | null;
}

export function settle(r: Round, o: Outcome): Round {
  need(r, 'flight');
  const s = current(r);
  const penalty = o.holed ? 0 : (o.ruling?.strokes ?? 0);
  const strokes = s.strokes + penalty;
  const patch: Partial<HoleScore> = { strokes, penalties: s.penalties + penalty };
  if (s.strokes === 1 && s.par > 3)
    patch.fairway =
      !o.ruling &&
      (o.endSurface === Surface.fairway || o.endSurface === Surface.green || o.endSurface === Surface.fringe);
  const onGreen = o.holed || (o.endSurface === Surface.green && !o.ruling);
  if (onGreen && strokes - s.putts <= s.par - 2) patch.green = true;
  if (o.holed)
    return { ...r, phase: 'holed', ball: o.end, ruling: null, scores: score(r, { ...patch, done: true }) };
  const ball = o.ruling?.drop ?? o.end;
  const surface = o.ruling?.surface ?? o.endSurface;
  if (strokes >= s.par + PICK_UP) {
    return {
      ...r,
      phase: 'holed',
      ball,
      surface,
      ruling: o.ruling,
      scores: score(r, { ...patch, strokes: s.par + PICK_UP, done: true, pickedUp: true }),
    };
  }
  return {
    ...r,
    phase: 'address',
    ball,
    surface,
    putting: surface === Surface.green,
    ruling: o.ruling,
    scores: score(r, patch),
  };
}

/** The player gives up on the hole. */
export function pickUp(r: Round): Round {
  need(r, 'arrive', 'address');
  return {
    ...r,
    phase: 'holed',
    scores: score(r, { strokes: current(r).par + PICK_UP, done: true, pickedUp: true }),
  };
}

/** Unplayable lie by choice: one stroke, drop where the rules allow. */
export function takeDrop(r: Round, ruling: Ruling): Round {
  need(r, 'address');
  const s = current(r);
  const strokes = s.strokes + ruling.strokes;
  if (strokes >= s.par + PICK_UP) return pickUp(r);
  return {
    ...r,
    ball: ruling.drop,
    surface: ruling.surface,
    putting: false,
    ruling,
    scores: score(r, { strokes, penalties: s.penalties + ruling.strokes }),
  };
}

export function nextHole(r: Round): Round {
  need(r, 'holed');
  if (r.index + 1 >= r.setup.holes.length) return { ...r, phase: 'finished' };
  return { ...r, index: r.index + 1, phase: 'arrive', ruling: null, putting: false };
}

/** The hole is over: note what the best score here was until now, so that the card says the same after a break. */
export const remember = (r: Round, before: number | null): Round => ({ ...r, scores: score(r, { before }) });

const EASY: Difficulty[] = ['casual', 'standard', 'pro', 'sim'];
/** The difficulty was changed. A hole counts for the easiest setting that a stroke on it was played with. */
export function eased(r: Round, was: Difficulty, now: Difficulty): Round {
  if (was === now) return r;
  const s = current(r);
  const used = [s.eased ?? was, now].sort((a, b) => EASY.indexOf(a) - EASY.indexOf(b));
  return {
    ...r,
    setup: { ...r.setup, difficulty: now },
    scores: s.done || !s.strokes ? r.scores : score(r, { eased: used[0]! }),
  };
}

/** On the Grand Loop the player chooses where the road goes next. */
export function choose(r: Round, hole: string, par: number): Round {
  need(r, 'arrive', 'holed');
  const at = r.phase === 'holed' ? r.index + 1 : r.index;
  const holes = [...r.setup.holes];
  const j = holes.indexOf(hole, at);
  if (j < 0) return r;
  // Put in here. What was to come next still comes next after it.
  holes.splice(at, 0, ...holes.splice(j, 1));
  const scores = [...r.scores];
  scores.splice(at, 0, ...scores.splice(j, 1));
  scores[at] = { ...scores[at]!, par };
  return { ...r, setup: { ...r.setup, holes }, scores };
}

/**
 * Where the road may lead from a hole: first on along the round as it was laid out, then to the two nearest others.
 * `left`: the holes to come in the order of the round, `near`: the same by distance. The one that the round ends on is
 * kept for the end, or Old Faithful would be offered from the first green.
 */
export function forks(left: readonly string[], near: readonly string[]): string[] {
  const next = left.find((h) => near.includes(h));
  const last = left.at(-1);
  if (next === undefined) return near.slice(0, 3);
  return [next, ...near.filter((h) => h !== next && h !== last).slice(0, 2)];
}

export const pass = (r: Round, seconds: number): Round => ({ ...r, clock: r.clock + Math.max(0, seconds) });
export const walk = (r: Round, metres: number): Round => pass(r, metres / WALK);

export interface Totals {
  strokes: number;
  par: number;
  /** Relative to par over the holes finished. */
  toPar: number;
  putts: number;
  penalties: number;
  holes: number;
  fairways: [hit: number, of: number];
  greens: number;
}

export function totals(scores: HoleScore[]): Totals {
  const t: Totals = {
    strokes: 0,
    par: 0,
    toPar: 0,
    putts: 0,
    penalties: 0,
    holes: 0,
    fairways: [0, 0],
    greens: 0,
  };
  for (const s of scores) {
    if (!s.done) continue;
    t.holes++;
    t.strokes += s.strokes;
    t.par += s.par;
    t.putts += s.putts;
    t.penalties += s.penalties;
    if (s.fairway !== null) t.fairways[1]++;
    if (s.fairway) t.fairways[0]++;
    if (s.green) t.greens++;
  }
  t.toPar = t.strokes - t.par;
  return t;
}

export function scoreName(s: Pick<HoleScore, 'strokes' | 'par' | 'pickedUp'>): string {
  if (s.pickedUp) return 'Picked up';
  if (s.strokes === 1) return 'Hole in one';
  const names: Record<number, string> = {
    [-3]: 'Albatross',
    [-2]: 'Eagle',
    [-1]: 'Birdie',
    0: 'Par',
    1: 'Bogey',
    2: 'Double bogey',
    3: 'Triple bogey',
  };
  const d = s.strokes - s.par;
  return names[d] ?? `${d} over par`;
}

/** Minus sign, not hyphen. */
export const toParText = (n: number): string => (n === 0 ? 'E' : n > 0 ? `+${n}` : `\u2212${-n}`);
/** The same for a sentence. */
export const toParWords = (n: number): string =>
  n === 0 ? 'level par' : `${Math.abs(n)} ${n > 0 ? 'over' : 'under'} par`;

/* The daily Expedition */

export type ConditionId = 'south-wind' | 'cold-front' | 'rut' | 'after-rain' | 'dry-spell' | 'still';
export interface Condition {
  id: ConditionId;
  name: string;
  text: string;
  /** Overrides the hole's prevailing wind. */
  windFrom?: number;
  windScale: number;
  /** Added to the hole's temperature, degrees C. */
  warmth: number;
  stimp: number;
  wet: number;
}

export const CONDITIONS: Condition[] = [
  {
    id: 'south-wind',
    name: 'Wind from the south',
    text: 'A warm wind up the valley, stronger than usual. Holes that play north shorten.',
    windFrom: 190,
    windScale: 1.7,
    warmth: 4,
    stimp: 10,
    wet: 0.2,
  },
  {
    id: 'cold-front',
    name: 'Cold front',
    text: 'Gusts from the north-west and cold, thick air. Take one more club.',
    windFrom: 315,
    windScale: 2,
    warmth: -12,
    stimp: 9.5,
    wet: 0.35,
  },
  {
    id: 'rut',
    name: 'Elk rut',
    text: 'Bulls are bugling, and on some holes the elk stand close to the line. Cool mornings, and a lighter wind than usual.',
    windScale: 0.8,
    warmth: -4,
    stimp: 10,
    wet: 0.25,
  },
  {
    id: 'after-rain',
    name: 'After rain',
    text: 'Soft ground. The ball stops where it lands, and putts are slow.',
    windScale: 0.7,
    warmth: -3,
    stimp: 8.5,
    wet: 0.75,
  },
  {
    id: 'dry-spell',
    name: 'Dry spell',
    text: 'Three weeks without rain. The ball runs a long way, and the greens are quick.',
    windScale: 1,
    warmth: 6,
    stimp: 11.5,
    wet: 0,
  },
  {
    id: 'still',
    name: 'Cold and still',
    text: 'No wind to read. Steam stands straight up, and cold air costs you a few yards.',
    windScale: 0.15,
    warmth: -9,
    stimp: 10,
    wet: 0.3,
  },
];
export const conditionOf = (id: ConditionId | null): Condition | null =>
  CONDITIONS.find((c) => c.id === id) ?? null;

export interface Expedition {
  day: string;
  seed: number;
  holes: string[];
  condition: Condition;
}

/** Calendar day where the player is, as YYYY-MM-DD. */
export const dayOf = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Three holes in a row by number, upwards or downwards, with one condition: the same for everyone on that day, and none of
 * them from the day before.
 */
export function expedition(day: string, holes: Pick<HoleCard, 'id' | 'number'>[]): Expedition {
  const seed = hash(`grand-loop/${day}`);
  const r = rng(seed);
  const ring = [...holes].sort((a, b) => a.number - b.number || a.id.localeCompare(b.id)).map((h) => h.id);
  const n = Math.min(3, ring.length);
  r();
  const dir = r() < 0.5 ? 1 : -1;
  const first = stage(day, ring.length, n);
  const trio = Array.from({ length: n }, (_, i) => ring[(first + i) % ring.length]!);
  return { day, seed, holes: dir > 0 ? trio : trio.reverse(), condition: pick(r, CONDITIONS) };
}

/** Where on the ring a day's `n` holes begin. Each day goes on from the last one by at least `n`, all the way round at most. */
function stage(day: string, ring: number, n: number): number {
  const days =
    Math.abs(Math.round((Date.parse(`${day}T00:00:00Z`) - Date.UTC(2026, 0, 1)) / 86_400_000)) || 0;
  const r = rng(hash('grand-loop/stages'));
  const [least, most] = [n, Math.max(n, ring - n)];
  let at = Math.floor(r() * ring);
  for (let i = 0; i < days; i++) at += least + Math.floor(r() * (most - least + 1));
  return at % ring;
}

/** Order of these holes from a starting hole, by number or the other way round, the last joined to the first. */
export function loopOrder(holes: Pick<HoleCard, 'id' | 'number'>[], start: string, dir: 1 | -1): string[] {
  const ring = [...holes].sort((a, b) => a.number - b.number).map((h) => h.id);
  const i = Math.max(0, ring.indexOf(start));
  return ring.map((_, k) => ring[(((i + dir * k) % ring.length) + ring.length) % ring.length]!);
}

/** Phases a round can be put aside in. On `holed` the card is still to be answered. */
const SAVED = new Set<Phase>(['arrive', 'address', 'flight', 'holed']);

const isHerd = (h: HerdState): boolean =>
  typeof h.id === 'string' && h.at.length === 2 && [...h.at, h.radius, h.keep].every(Number.isFinite);

/** A saved round is only trusted if it has the right shape. */
export function parseRound(json: string | null, known: Set<string>): Round | null {
  if (!json) return null;
  try {
    const r = JSON.parse(json) as Round;
    const ok =
      r.v === 1 &&
      SAVED.has(r.phase) &&
      Array.isArray(r.scores) &&
      r.scores.length === r.setup.holes.length &&
      r.scores[r.index] &&
      r.setup.holes.every((h) => known.has(h)) &&
      r.ball.length === 3 &&
      r.ball.every(Number.isFinite) &&
      (r.herds === undefined || r.herds.every(isHerd));
    if (!ok) return null;
    // A ball in the air when the tab closed: play that stroke again.
    if (r.phase === 'flight')
      return {
        ...r,
        phase: 'address',
        scores: score(r, {
          strokes: Math.max(0, current(r).strokes - 1),
          putts: Math.max(0, current(r).putts - (r.putting ? 1 : 0)),
        }),
      };
    return r;
  } catch {
    return null;
  }
}
