/**
 * How each kind of ground takes a landing and a rolling ball (docs/research/golf-physics.md, 5 and 6). Green and
 * fairway are calibrated to published tests; the rest are design values set to give plausible run.
 */
import { Surface, type SurfaceId } from '../course/surfaces.ts';

export interface Turf {
  /** Share of forward momentum lost per m/s of impact: the ball ploughs the turf. */
  plough: number;
  /** Restitution for soft and hard impacts, and the speed that separates them. */
  e0: number;
  vs: number;
  ei: number;
  /** Friction during the impact, and share of the ploughing loss that also stops the spin. */
  mu: number;
  q: number;
  /** Rolling resistance. */
  roll: number;
  /** Unevenness: one standard deviation of the slope the ball meets, degrees. */
  bumpy: number;
}

const row = (
  plough: number,
  e0: number,
  vs: number,
  ei: number,
  mu: number,
  q: number,
  roll: number,
  bumpy: number,
): Turf => ({ plough, e0, vs, ei, mu, q, roll, bumpy });

/** Dry, usual and soaked. */
const GREEN = [
  row(0.032, 0.49, 13, 0.145, 0.21, 0.3, 0, 0.7),
  row(0.036, 0.46, 11.7, 0.12, 0.2, 0.3, 0, 0.7),
  row(0.05, 0.5, 7.5, 0.09, 0.35, 0.8, 0, 0.7),
] as const;
const FAIRWAY = [
  row(0.0245, 0.67, 15.8, 0.17, 0.2, 0.3, 0.095, 1.5),
  row(0.029, 0.61, 15, 0.18, 0.19, 0.3, 0.11, 1.5),
  row(0.045, 0.53, 11, 0.15, 0.4, 0.6, 0.14, 1.5),
] as const;
/** Env.wet of the middle column. */
export const USUAL_WET = 0.4;

const OTHER: Record<number, Turf> = {
  [Surface.firstCut]: row(0.032, 0.53, 12.5, 0.155, 0.27, 0.45, 0.17, 2.5),
  [Surface.rough]: row(0.036, 0.45, 10, 0.13, 0.35, 0.6, 0.3, 4),
  [Surface.meadow]: row(0.033, 0.52, 13, 0.16, 0.35, 0.5, 0.24, 4),
  [Surface.sage]: row(0.036, 0.5, 14, 0.18, 0.45, 0.5, 0.3, 8),
  [Surface.forest]: row(0.035, 0.46, 11, 0.14, 0.38, 0.5, 0.26, 6),
  [Surface.sand]: row(0.05, 0.15, 5, 0.02, 0.55, 1, 0.5, 2),
  [Surface.sinter]: row(0.012, 0.7, 25, 0.3, 0.35, 0.1, 0.07, 4),
  [Surface.mat]: row(0.055, 0.08, 3, 0, 0.7, 1, 0.9, 1),
  [Surface.rock]: row(0, 0.8, 60, 0.45, 0.35, 0, 0.1, 12),
  [Surface.scree]: row(0.015, 0.6, 30, 0.3, 0.5, 0.2, 0.3, 14),
  [Surface.paved]: row(0, 0.78, 60, 0.45, 0.4, 0, 0.03, 0.5),
  [Surface.gravel]: row(0.012, 0.66, 40, 0.28, 0.4, 0.1, 0.09, 4),
  [Surface.boardwalk]: row(0.004, 0.62, 40, 0.3, 0.4, 0, 0.06, 3),
  // The ball stops at the surface of water; these are never used, but a table without holes is safer.
  [Surface.water]: row(0.055, 0.08, 3, 0, 0.7, 1, 0.9, 0),
  [Surface.hotwater]: row(0.055, 0.08, 3, 0, 0.7, 1, 0.9, 0),
};
/** Soil that rain softens. */
const SOFTENS = new Set<number>([
  Surface.firstCut,
  Surface.rough,
  Surface.meadow,
  Surface.sage,
  Surface.forest,
  Surface.sand,
]);

const mix = (a: Turf, b: Turf, k: number): Turf =>
  Object.fromEntries(
    Object.keys(a).map((n) => [n, a[n as keyof Turf] * (1 - k) + b[n as keyof Turf] * k]),
  ) as unknown as Turf;

const between = (t: readonly [Turf, Turf, Turf], wet: number): Turf =>
  wet <= USUAL_WET ? mix(t[0], t[1], wet / USUAL_WET) : mix(t[1], t[2], (wet - USUAL_WET) / (1 - USUAL_WET));

/** Rolling resistance of a green from its stimpmeter reading in feet. */
export const greenRoll = (stimp: number): number => 0.56 / stimp;

const cache = new Map<string, Turf[]>();

/** Turf by surface id for a green speed and a wetness. */
export function turfTable(stimp: number, wetness: number): Turf[] {
  const wet = Math.min(1, Math.max(0, wetness));
  const key = `${stimp} ${wet}`;
  const known = cache.get(key);
  if (known) return known;
  const t: Turf[] = [];
  const fairway = between(FAIRWAY, wet);
  t[Surface.fairway] = fairway;
  t[Surface.tee] = fairway;
  t[Surface.green] = { ...between(GREEN, wet), roll: greenRoll(stimp) };
  t[Surface.fringe] = { ...fairway, roll: (fairway.roll + greenRoll(stimp)) / 2, bumpy: 1 };
  for (const [id, r] of Object.entries(OTHER)) {
    const k = SOFTENS.has(+id) ? wet - USUAL_WET : 0;
    t[+id] = {
      ...r,
      plough: r.plough * (1 + 0.4 * k),
      e0: r.e0 * (1 - 0.4 * k),
      ei: r.ei * (1 - 0.4 * k),
      roll: r.roll * (1 + 0.35 * k),
    };
  }
  if (cache.size > 16) cache.clear();
  cache.set(key, t);
  return t;
}

/** Surfaces a ball knocks on rather than thuds into. */
export const isHard = (s: SurfaceId): boolean =>
  s === Surface.rock ||
  s === Surface.paved ||
  s === Surface.boardwalk ||
  s === Surface.gravel ||
  s === Surface.scree ||
  s === Surface.sinter;
