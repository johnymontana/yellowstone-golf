/**
 * From a hand to a Swing. Pull back and flick through the ball (research/golf-physics.md 9.2), a
 * three-tap meter (9.3), one tap, and putting (9.5). Everything is timed by event.timeStamp, so a
 * dropped frame never costs a shot. Pure except for `samples()`, which reads a PointerEvent.
 */
import {
  LOOSE,
  OVER,
  quality,
  strain,
  strikeOf,
  THUMB,
  WINDOWS,
  type Hands,
  type SwingWindow,
} from '../physics/swing.ts';
import type { Difficulty, Swing } from '../physics/types.ts';
import { clamp, gauss, type Rng } from './random.ts';

/** CSS pixels and event.timeStamp in ms. */
export interface Sample {
  x: number;
  y: number;
  t: number;
}

/** How forgiving the game is: the swing windows of the simulation, and the meter's, ms either side of the mark. */
export interface Assist extends SwingWindow {
  meterPerfect: number;
  meterGood: number;
}

export const ASSIST: Record<Difficulty, Assist> = {
  casual: { ...WINDOWS.casual, meterPerfect: 60, meterGood: 130 },
  standard: { ...WINDOWS.standard, meterPerfect: 35, meterGood: 80 },
  pro: { ...WINDOWS.pro, meterPerfect: 28, meterGood: 65 },
  sim: { ...WINDOWS.sim, meterPerfect: 20, meterGood: 50 },
};

/** Most a swing can be overcooked. */
export const MAX_POWER = 1 + OVER;
/** A pull shorter than this share of the full length is a change of mind. */
export const CANCEL = 0.12;
/** Movement before the backswing clock starts, px. */
const SLOP = 6;

/**
 * Thumb travel for a full swing, CSS px. It is the same wherever on the screen the thumb begins, or the hand could never
 * learn it. On a phone held upright a full pull then has room from the ball down (camera.ts). On its side there is less of
 * it, and the pull is shorter.
 */
export const pullLength = (vw: number, vh: number, mouse: boolean): number =>
  mouse ? Math.min(220, vh * 0.42) : vh >= vw ? clamp(0.26 * vh, 150, 230) : clamp(0.32 * vh, 110, 180);
/** Clear of the edge at the bottom, where the phone has gestures of its own, px. */
const FOOT = 16;
/** The lowest place on the screen from which a pull of that length still has room for all of its power. */
export const lowest = (vh: number, L: number): number => vh - FOOT - L * MAX_POWER;

export interface Stroke extends Swing {
  backMs: number;
  downMs: number;
  /** ln(downswing / reference) before the player's own rhythm is taken off. */
  rawTempo: number;
  /** What the hands did, before the level had its say: see Hands. */
  flick: number;
  cross: number;
  slows: number;
}

interface Pull {
  power: number;
  backMs: number;
  downMs: number;
  /** Sideways distance from the ball where the flick crossed it, in pull lengths; + = right. */
  lateral: number;
  /** Direction of the flick, degrees right of straight up. */
  slope: number;
  /** 1: the thumb died on its way into the ring. -1: it snatched from the top and had no more to give. */
  slows: number;
}

const snap = (p: number, target: number | null, w: number) =>
  target !== null && Math.abs(p - target) < w ? target : p;

/** Geometry and timing of a pull and flick. Null if it was not one. */
function readPull(pts: readonly Sample[], L: number): Pull | null {
  const a = pts[0];
  if (!a) return null;
  let top = 0;
  for (let i = 1; i < pts.length; i++) if (pts[i]!.y > pts[top]!.y) top = i;
  const pull = pts[top]!.y - a.y;
  if (pull < CANCEL * L) return null;
  let start = 0;
  while (start < top && Math.hypot(pts[start]!.x - a.x, pts[start]!.y - a.y) < SLOP) start++;

  let i = top + 1;
  while (i < pts.length && pts[i]!.y > a.y) i++;
  let cross: Sample;
  if (i < pts.length) {
    const p = pts[i - 1]!;
    const q = pts[i]!;
    const u = (p.y - a.y) / (p.y - q.y);
    cross = { x: p.x + u * (q.x - p.x), y: a.y, t: p.t + u * (q.t - p.t) };
  } else {
    // The thumb left the glass before the ball: carry a real flick on, or call it off.
    const q = pts[pts.length - 1]!;
    const p = pts[Math.max(top, pts.length - 4)]!;
    const v = (p.y - q.y) / Math.max(1, q.t - p.t);
    if (v < 0.4 || q.y - a.y > 0.4 * pull) return null;
    const dt = (q.y - a.y) / v;
    cross = { x: q.x + ((q.x - p.x) / Math.max(1, q.t - p.t)) * dt, y: a.y, t: q.t + dt };
  }
  // The last sample still near the top starts the downswing: waiting up there is free. A still thumb
  // sends no events, so a long gap after that sample is waiting too.
  let ds = top;
  while (ds + 1 < pts.length && pts[top]!.y - pts[ds + 1]!.y < 0.05 * pull) ds++;
  const next = pts[ds + 1];
  const t0 = next ? Math.max(pts[ds]!.t, next.t - 20) : pts[ds]!.t;
  const downMs = Math.max(1, cross.t - t0);
  return {
    power: clamp(pull / L, 0, MAX_POWER),
    backMs: pts[top]!.t - pts[start]!.t,
    downMs,
    lateral: (cross.x - a.x) / L,
    slope: (Math.atan2(cross.x - pts[ds]!.x, pts[ds]!.y - cross.y) * 180) / Math.PI,
    slows: slowing([{ ...pts[ds]!, t: t0 }, ...pts.slice(ds + 1, i), cross], downMs),
  };
}

/** A thumb that still has this share of the speed it had half-way has gone through the ball. */
const THROUGH = 0.75;
/** So much faster than its average over the first third is a snatch. */
const SNATCH = 1.2;

/**
 * How the thumb spends its speed between the top and the ring, by the way it makes in each quarter: 1 when it all but
 * stops there, -1 when it throws everything in at the top, 0 for a flick that gathers speed or holds it.
 */
function slowing(way: readonly Sample[], ms: number): number {
  const [from, to] = [way[0]!.y, way[way.length - 1]!.y];
  const all = from - to;
  if (all <= 0) return 0;
  /** Time at which this share of the way is done. */
  const when = (share: number): number => {
    const y = from - share * all;
    const k = Math.max(
      1,
      way.findIndex((p) => p.y <= y + 1e-6),
    );
    const [p, q] = [way[k - 1]!, way[k]!];
    return p.t + (p.y > q.y ? ((p.y - y) / (p.y - q.y)) * (q.t - p.t) : 0);
  };
  const t = [0, 0.25, 0.5, 0.75, 1].map(when);
  const pace = [0, 1, 2, 3].map((k) => (0.25 * ms) / Math.max(1, t[k + 1]! - t[k]!));
  const dies = clamp((THROUGH - pace[3]! / Math.max(pace[1]!, pace[2]!)) / 0.5, 0, 1);
  const snatch = 2 * clamp((0.3 * ms) / Math.max(1, when(0.3) - t[0]!) - SNATCH, 0, 0.5);
  // A thumb may do both. The more it has died by the ring, the less the start still matters.
  return dies - snatch * (1 - dies);
}

/** Slower than this is somebody putting the club back, not a swing. */
const LAZY = 900;
const reference = (backMs: number) => clamp(backMs / 3, 160, 320);

/**
 * A golfer's 3:1 rhythm is the starting point, but thumbs differ: a flick on glass is often quicker
 * than a club. So the game learns each player's usual tempo and scores how well they repeat it.
 */
export const RHYTHM = -0.25;
/** Quickest and slowest rhythm that is taken for a habit. */
const TEMPOS = [-1.1, 0.4] as const;
export function learnRhythm(rhythm: number, raw: number, swings: number): number {
  const usual = clamp(raw, ...TEMPOS);
  // The first swings count a little more than the later ones. One far outside what thumbs do was a slip or a try, and
  // says next to nothing about the next.
  const weight = (0.12 + 0.12 / (1 + swings)) * Math.max(0.05, 1 - Math.abs(raw - usual) / 0.3);
  return clamp(rhythm + clamp(usual - rhythm, -0.6, 0.6) * weight, ...TEMPOS);
}

/** `pts`: pointerdown up to the first sample past the ball. Null when the swing was called off. */
export function evaluateSwing(
  pts: readonly Sample[],
  L: number,
  d: Assist,
  target: number | null = 1,
  lefty = false,
  rhythm = RHYTHM,
): Stroke | null {
  const p = readPull(pts, L);
  if (!p || p.downMs > LAZY) return null;
  const rawTempo = Math.log(p.downMs / reference(p.backMs));
  const hands: Hands = {
    power: snap(p.power, target, d.powerSnap),
    flick: p.slope,
    cross: p.lateral,
    tempo: rawTempo - rhythm,
    slows: p.slows,
  };
  return {
    ...strikeOf(hands, d, lefty),
    rawTempo,
    backMs: p.backMs,
    downMs: p.downMs,
    flick: p.slope,
    cross: p.lateral,
    slows: p.slows,
  };
}

/** Putts: distance from the pull, direction from where the thumb crossed the ball. Tempo is free. */
export function evaluatePutt(
  pts: readonly Sample[],
  L: number,
  d: Assist,
  target: number | null = 1,
): Stroke | null {
  const p = readPull(pts, L);
  if (!p || p.downMs > LAZY * 1.6) return null;
  const faceDeg = clamp(d.putt * p.lateral, -12, 12);
  return {
    power: snap(p.power, target, d.powerSnap),
    pathDeg: faceDeg,
    faceDeg,
    strikeQ: 1,
    tempo: 0,
    rawTempo: 0,
    backMs: p.backMs,
    downMs: p.downMs,
    flick: p.slope,
    cross: p.lateral,
    slows: 0,
  };
}

/** Follows one pointer from the ball to the ball. Feed it samples; it reports the backswing and the strike. */
export class PullFlick {
  readonly pts: Sample[] = [];
  L = 200;
  power = 0;
  /** Sideways offset of the thumb, px. */
  dx = 0;
  active = false;
  private top = 0;

  begin(s: Sample, L: number): void {
    this.pts.length = 0;
    this.pts.push(s);
    this.L = L;
    this.power = this.top = this.dx = 0;
    this.active = true;
  }

  /** Returns 'through' once the thumb has passed the ball on the way up. */
  add(s: Sample): 'back' | 'down' | 'through' {
    const a = this.pts[0]!;
    this.pts.push(s);
    this.dx = s.x - a.x;
    this.power = clamp((s.y - a.y) / this.L, 0, MAX_POWER);
    this.top = Math.max(this.top, this.power);
    if (this.top >= CANCEL && s.y <= a.y) {
      this.active = false;
      return 'through';
    }
    return this.top - this.power > 0.06 ? 'down' : 'back';
  }

  /** Farthest pull so far. */
  get peak(): number {
    return this.top;
  }

  end(): void {
    this.active = false;
  }
}

/** Every position the browser saw since the last event, with its own time. */
export function samples(e: PointerEvent): Sample[] {
  const list = e.getCoalescedEvents?.() ?? [];
  return (list.length ? list : [e]).map((c) => ({
    x: c.clientX,
    y: c.clientY,
    t: c.timeStamp || e.timeStamp,
  }));
}

/** Rise to full power, then to 108 %, then the fall to the impact mark. Milliseconds. */
export interface MeterTiming {
  rise: number;
  over: number;
  fall: number;
}
export const METER: MeterTiming = { rise: 1000, over: 200, fall: 700 };

/** Tap to start, tap for power, tap to strike. Time comes from the caller. */
export class Meter {
  phase: 'idle' | 'rise' | 'fall' = 'idle';
  power = 0;
  readonly timing: MeterTiming;
  private t0 = 0;

  constructor(timing: MeterTiming = METER) {
    this.timing = timing;
  }

  start(t: number): void {
    this.phase = 'rise';
    this.t0 = t;
    this.power = 0;
  }

  private rising(t: number): number {
    const { rise, over } = this.timing;
    const e = t - this.t0;
    if (e <= rise) return Math.max(0, e / rise);
    if (e <= rise + over) return 1 + ((e - rise) / over) * (MAX_POWER - 1);
    // Nobody tapped: the needle comes down again.
    return Math.max(0, MAX_POWER * (1 - (e - rise - over) / rise));
  }

  /** Where the needle is: 0-1.08 of the scale, and below zero just after the impact mark. */
  needle(t: number): number {
    if (this.phase === 'rise') return this.rising(t);
    if (this.phase === 'fall') return this.power * (1 - (t - this.t0) / this.timing.fall);
    return 0;
  }

  /** The needle ran out: 'cancel' while setting power, 'late' when the strike never came. */
  expired(t: number): 'cancel' | 'late' | null {
    if (this.phase === 'rise' && t - this.t0 > 2 * this.timing.rise + this.timing.over) return 'cancel';
    if (this.phase === 'fall' && t - this.t0 > this.timing.fall + 320) return 'late';
    return null;
  }

  /** Second tap returns null and holds the power; the third returns ms late (negative = early). */
  tap(t: number): number | null {
    if (this.phase === 'rise') {
      this.power = this.rising(t);
      this.phase = 'fall';
      this.t0 = t;
      return null;
    }
    const late = t - this.t0 - this.timing.fall;
    this.phase = 'idle';
    return late;
  }

  reset(): void {
    this.phase = 'idle';
    this.power = 0;
  }
}

/** A strike `late` ms from the mark. The path stays with the shape the player chose. */
export function meterSwing(
  power: number,
  late: number,
  d: Assist,
  target: number | null,
  lefty = false,
): Swing {
  const p = snap(power, target, d.powerSnap);
  const over = strain(p);
  const beyond = (w: number) => Math.sign(late) * Math.max(0, Math.abs(late) - w * (1 - over / 3));
  const miss = beyond(d.meterPerfect);
  const faceDeg = clamp((lefty ? -1 : 1) * d.err * (1 + over / 2) * 6 * (miss / 80), -8, 8);
  // Early the club has not got down to the ball yet, late it has met the ground first.
  const low = clamp(beyond(d.meterGood) / 300, -1, 1);
  const strikeQ = clamp(
    quality(low) - (0.04 * Math.abs(miss)) / Math.max(1, d.meterGood - d.meterPerfect),
    0.6,
    1,
  );
  return { power: p, pathDeg: 0, faceDeg, strikeQ, tempo: late / 1000, low };
}
export const meterPutt = (power: number, late: number, d: Assist, target: number | null): Swing => {
  const miss = Math.sign(late) * Math.max(0, Math.abs(late) - d.meterPerfect);
  const faceDeg = clamp((d.putt * miss) / 1600, -6, 6);
  return { power: snap(power, target, d.powerSnap), pathDeg: faceDeg, faceDeg, strikeQ: 1, tempo: 0 };
};

/** One tap has the hands of an ordinary player, and a little less luck: whoever flicks as well as most does better. */
const TAP = LOOSE * 1.08;

/** One tap: the planned shot, struck as an ordinary thumb strikes it. */
export function oneTap(
  target: number,
  putt: boolean,
  r: Rng,
  difficulty: Difficulty = 'casual',
  lefty = false,
): Swing {
  const d = ASSIST[difficulty];
  const some = (sd: number) => gauss(r) * sd * TAP;
  const power = clamp(target + some(THUMB.power), target * 0.8, MAX_POWER);
  const cross = some(THUMB.cross);
  if (putt) {
    const f = clamp(d.putt * cross, -12, 12);
    return { power, pathDeg: f, faceDeg: f, strikeQ: 1, tempo: 0 };
  }
  // Now and then a thumb dies on its way.
  const left = 0.95 - Math.abs(some(THUMB.slows));
  return strikeOf(
    {
      power,
      flick: some(THUMB.flick),
      cross,
      tempo: some(THUMB.tempo),
      slows: clamp((THROUGH - left) / 0.5, 0, 1),
    },
    d,
    lefty,
  );
}

/** What became of a stroke because of the hands: slope, wind and a shape that was asked for are no part of it. */
export interface Finish {
  /** Metres right (+) or left of where the same stroke ends when it is struck straight. */
  side: number;
  /** How much of that the direction in which it set off accounts for. The rest is curve. */
  start: number;
  /** Metres from the ball to where it ended. */
  length: number;
  /** Out of the bunker without any sand. */
  bladed?: boolean;
}

/** Nobody calls a ball crooked that ends this close to its line: three yards, or less from close by. */
const near = (f: Finish): number => Math.min(2.74, 0.05 * f.length);

/** The name a golfer gives to the way a ball flew. Empty: straight. */
export function flightWord(f: Finish, lefty = false): string {
  const hand = lefty ? -1 : 1;
  const [side, start, curve] = [f.side * hand, f.start * hand, (f.side - f.start) * hand];
  if (Math.abs(side) <= near(f))
    return Math.abs(curve) > Math.max(near(f), 0.02 * f.length)
      ? `a touch of ${curve < 0 ? 'draw' : 'fade'}`
      : '';
  const wide = Math.abs(side) > Math.max(5.5, 0.06 * f.length);
  const bend = curve < 0 ? (wide ? 'hook' : 'draw') : wide ? 'slice' : 'fade';
  const off = start < 0 ? 'pull' : 'push';
  const curved = curve * side > 0 && Math.abs(curve) > 0.4 * Math.abs(side);
  const started = start * side > 0 && Math.abs(start) > 0.4 * Math.abs(side);
  return curved && started ? `${off} ${bend}` : curved ? bend : off;
}

/** From here on a strike is called a little heavy or a little thin, and from the second on fat or thin. */
export const SLIGHT = 0.06;
const PLAIN = 0.25;
/** Millimetres off the middle of the face that are worth a word. */
const RIM = 7;

/** How the club met the ball. */
export function contactWord(s: Swing, lefty = false, blade = false): string {
  const low = s.low ?? 0;
  if (blade) return 'Bladed';
  if (Math.abs(low) >= PLAIN) return low > 0 ? 'Fat' : 'Thin';
  if (Math.abs(low) >= SLIGHT) return low > 0 ? 'A little heavy' : 'A little thin';
  const out = (s.off ?? 0) * (lefty ? -1 : 1);
  if (Math.abs(out) >= RIM) return out > 0 ? 'Off the toe' : 'Off the heel';
  return s.strikeQ > 0.985 ? 'Pure' : 'Solid';
}

/** The tempo by the windows of the level that is played. `full`: outside the good one, not only outside the perfect one. */
export function tempoWord(s: Swing, d: SwingWindow, full = true): string {
  const w = (full ? d.tempoGood : d.tempoPerfect) * (1 - strain(s.power) / 3);
  return Math.abs(s.tempo) <= w ? '' : s.tempo < 0 ? 'quick' : 'slow';
}

/**
 * What to call the stroke: how it was struck, then how the ball flew. A push goes to the right of a right-handed golfer's
 * line and to the left of a left-handed one's.
 */
export function strikeWords(s: Swing, putt: boolean, d: SwingWindow, f: Finish, lefty = false): string {
  if (putt) {
    const off = f.start * (lefty ? -1 : 1);
    // Half the width of the hole.
    if (Math.abs(off) < 0.054) return 'Rolled true';
    return `${off > 0 ? 'Pushed' : 'Pulled'}${Math.abs(off) < 0.2 ? ' a little' : ''}`;
  }
  const why = [tempoWord(s, d), flightWord(f, lefty)].filter(Boolean).join(', ');
  const hit = contactWord(s, lefty, f.bladed);
  return why ? `${hit}: ${why}` : hit;
}
