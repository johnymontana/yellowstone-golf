/**
 * From a finger's path to a swing (docs/research/golf-physics.md, 9 and 11.2). Everything is scored on the time
 * stamps of the input events, so a dropped frame never costs a shot.
 */
import type { Rnd } from './rng.ts';
import { gauss } from './rng.ts';
import type { Difficulty, Swing } from './types.ts';

/** Screen position in CSS pixels (y down) and event.timeStamp in ms. */
export interface Sample {
  x: number;
  y: number;
  t: number;
}

export interface SwingWindow {
  /** Share of the player's error that reaches the ball. */
  err: number;
  /** Tempo error ln(down / reference) that is still perfect, and still good. */
  tempoPerfect: number;
  tempoGood: number;
  /** Within this much of the target, power snaps to it. */
  powerSnap: number;
  /** Putts: degrees of direction for a crossing one pull length off the ball. */
  putt: number;
}

export const WINDOWS: Record<Difficulty, SwingWindow> = {
  casual: { err: 0.3, tempoPerfect: 0.25, tempoGood: 0.5, powerSnap: 0.05, putt: 15 },
  standard: { err: 0.55, tempoPerfect: 0.18, tempoGood: 0.38, powerSnap: 0.025, putt: 25 },
  pro: { err: 0.8, tempoPerfect: 0.12, tempoGood: 0.28, powerSnap: 0, putt: 35 },
  sim: { err: 1, tempoPerfect: 0.08, tempoGood: 0.2, powerSnap: 0, putt: 45 },
};

export interface SwingResult extends Swing {
  backMs: number;
  downMs: number;
}

const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));

/** Pull for full power, CSS pixels. */
export const pullLength = (vw: number, vh: number, mouse: boolean): number =>
  mouse ? 220 : vh >= vw ? clamp(0.26 * vh, 150, 230) : clamp(0.42 * vh, 120, 180);

/** Where the ball line was crossed, when the backswing and the downswing began, how far back it went. */
function trace(pts: readonly Sample[], L: number): { pull: number; cross: Sample; turn: Sample; backMs: number } | null {
  if (pts.length < 3) return null;
  const a = pts[0]!;
  let top = 0;
  for (let i = 1; i < pts.length; i++) if (pts[i]!.y > pts[top]!.y) top = i;
  const pull = pts[top]!.y - a.y;
  if (pull < 0.12 * L) return null;
  let start = 0;
  while (start < top && Math.hypot(pts[start]!.x - a.x, pts[start]!.y - a.y) < 6) start++;
  let i = top + 1;
  while (i < pts.length && pts[i]!.y > a.y) i++;
  let cross: Sample;
  if (i < pts.length) {
    const p = pts[i - 1]!;
    const q = pts[i]!;
    const u = (p.y - a.y) / (p.y - q.y);
    cross = { x: p.x + u * (q.x - p.x), y: a.y, t: p.t + u * (q.t - p.t) };
  } else {
    // Lifted before the ball: carry a real flick through, cancel anything slower.
    const q = pts[pts.length - 1]!;
    const p = pts[Math.max(top, pts.length - 4)]!;
    const v = (p.y - q.y) / Math.max(1, q.t - p.t);
    if (v < 0.4 || q.y - a.y > 0.4 * pull) return null;
    const dt = (q.y - a.y) / v;
    cross = { x: q.x + ((q.x - p.x) / Math.max(1, q.t - p.t)) * dt, y: a.y, t: q.t + dt };
  }
  // The last sample still near the top starts the downswing: a pause up there is free.
  let ds = top;
  while (ds + 1 < pts.length && pts[top]!.y - pts[ds + 1]!.y < 0.05 * pull) ds++;
  return { pull, cross, turn: pts[ds]!, backMs: pts[top]!.t - pts[start]!.t };
}

const snap = (power: number, target: number, w: SwingWindow): number => (Math.abs(power - target) < w.powerSnap ? target : power);

/** Ball speed kept at a tempo error beyond perfect (te), beyond good (bad), and at an overswing. */
const quality = (te: number, bad: number, power: number): number =>
  clamp(1 - 0.1 * Math.abs(te) - 0.35 * bad - Math.max(0, power - 1), 0.7, 1);

/**
 * Pull back, flick through. `pts`: pointer down to the first sample past the ball line. `L`: pullLength().
 * Returns null for a cancelled swing.
 */
export function evaluateSwing(pts: readonly Sample[], L: number, difficulty: Difficulty, targetPower = 1, rightHanded = true): SwingResult | null {
  const w = WINDOWS[difficulty];
  const s = trace(pts, L);
  if (!s) return null;
  const downMs = Math.max(1, s.cross.t - s.turn.t);
  const tempo = Math.log(downMs / clamp(s.backMs / 3, 160, 320));
  const te = Math.sign(tempo) * Math.max(0, Math.abs(tempo) - w.tempoPerfect);
  // Flicked to the right; crossed right of the ball.
  const slope = (Math.atan2(s.cross.x - s.turn.x, s.turn.y - s.cross.y) * 180) / Math.PI;
  const lateral = (s.cross.x - pts[0]!.x) / L;
  const pathDeg = clamp(0.4 * slope, -7, 7) * w.err;
  const faceDeg = 0.45 * pathDeg + w.err * clamp(38 * lateral + (rightHanded ? 4 : -4) * te, -8, 8);
  const power = snap(clamp(s.pull / L, 0, 1.08), targetPower, w);
  const strikeQ = quality(te, Math.max(0, Math.abs(tempo) - w.tempoGood), power);
  return { power, tempo, pathDeg, faceDeg, strikeQ, backMs: s.backMs, downMs };
}

/** The same gesture on the green: length is distance, tempo does not count, crossing off the ball pushes or pulls. */
export function evaluatePutt(pts: readonly Sample[], L: number, difficulty: Difficulty, targetPower = 1): SwingResult | null {
  const w = WINDOWS[difficulty];
  const s = trace(pts, L);
  if (!s) return null;
  const faceDeg = clamp((w.putt * (s.cross.x - pts[0]!.x)) / L, -8, 8);
  const power = snap(clamp(s.pull / L, 0, 1), targetPower, w);
  return { power, tempo: 0, pathDeg: 0, faceDeg, strikeQ: 1, backMs: s.backMs, downMs: Math.max(1, s.cross.t - s.turn.t) };
}

/**
 * Three-tap meter: power at the second tap, and how late the third tap was, in ms (negative = early).
 * `perfectMs` and `goodMs` come from the accessibility settings.
 */
export function evaluateMeter(power: number, lateMs: number, difficulty: Difficulty, targetPower = 1, perfectMs = 35, goodMs = 80, rightHanded = true): Swing {
  const w = WINDOWS[difficulty];
  const p = snap(clamp(power, 0, 1.08), targetPower, w);
  const beyond = Math.max(0, Math.abs(lateMs) - perfectMs) / goodMs;
  const miss = Math.sign(lateMs) * Math.min(8, 6 * beyond) * w.err;
  const strikeQ = quality(beyond, Math.max(0, Math.abs(lateMs) / goodMs - 1) * 0.3, p);
  return { power: p, tempo: Math.sign(lateMs) * beyond, pathDeg: 0, faceDeg: rightHanded ? miss : -miss, strikeQ };
}

/** One-tap play: the target power, with the scatter of a Casual swing. */
export function oneTap(targetPower: number, rnd: Rnd): Swing {
  const pathDeg = 1.6 * WINDOWS.casual.err * gauss(rnd);
  return {
    power: targetPower * (1 + 0.01 * gauss(rnd)), tempo: 0, pathDeg,
    faceDeg: 0.45 * pathDeg + 1.14 * WINDOWS.casual.err * gauss(rnd), strikeQ: 1 - 0.01 * Math.abs(gauss(rnd)),
  };
}
