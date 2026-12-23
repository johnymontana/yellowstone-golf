/**
 * Golf numbers the graph needs beyond the simulation: what a lie costs, what the wind does to a number on a card,
 * how a steady amateur scatters. The build tool and the game share this file, so an edge weight and a
 * strokes-gained figure mean the same thing. Tables: docs/research/golf-physics.md 3.2, 7 and 8.2.
 */
import { type SurfaceId, type SurfaceName, surfaceName } from '../course/surfaces.ts';
import { expectedStrokes } from '../physics/strokes.ts';
import type { ClubId } from '../physics/types.ts';

/** Distance lost from each kind of ground, and how much wider the scatter gets. */
export const LIE: Record<SurfaceName, { carry: number; spread: number }> = {
  tee: { carry: 1, spread: 1 },
  fairway: { carry: 1, spread: 1 },
  fringe: { carry: 1, spread: 1 },
  green: { carry: 1, spread: 1 },
  firstCut: { carry: 0.99, spread: 1.05 },
  rough: { carry: 0.92, spread: 1.3 },
  meadow: { carry: 0.92, spread: 1.35 },
  sage: { carry: 0.88, spread: 1.5 },
  forest: { carry: 0.93, spread: 1.35 },
  sand: { carry: 0.92, spread: 1.3 },
  gravel: { carry: 0.95, spread: 1.25 },
  paved: { carry: 1, spread: 1.3 },
  boardwalk: { carry: 1, spread: 1.3 },
  rock: { carry: 1, spread: 1.3 },
  scree: { carry: 0.88, spread: 1.5 },
  sinter: { carry: 1, spread: 1.3 },
  mat: { carry: 0.8, spread: 1.6 },
  water: { carry: 0.6, spread: 2 },
  hotwater: { carry: 0.6, spread: 2 },
};
export const lieOf = (s: SurfaceId): { carry: number; spread: number } => LIE[surfaceName(s)];

/** Metres added (+) or lost (-) by a wind along the shot, `tail` in m/s. */
export function windCarry(tail: number, carry: number): number {
  const mph = tail * 2.237;
  const k = Math.min(1, carry / 110) * 0.9144;
  return mph >= 0 ? k * Math.max(0, 0.62 * mph - 0.011 * mph * mph) : -k * (0.7 * -mph + 0.035 * mph * mph);
}

/** Metres a drop adds to the flight (or a climb takes away): the ball keeps falling, ever steeper, past the level it started from. `land` is its angle on level ground. */
export const fallGain = (drop: number, land: number): number =>
  drop / Math.tan(((land + Math.max(-8, Math.min(14, drop * 0.16))) * Math.PI) / 180);

/** Clubs a caddie would hand you on this ground. */
export const canHit = (c: ClubId, s: SurfaceId): boolean => {
  const n = surfaceName(s);
  if (c === 'pt') return false;
  if (c === 'dr') return n === 'tee';
  return (c !== '3w' && c !== '5w') || n === 'tee' || n === 'fairway' || n === 'firstCut' || n === 'fringe';
};

/** Expected strokes to hole out from `m` metres. */
export const worth = (s: SurfaceId, m: number): number => expectedStrokes(m, s);

/** Scatter of the reference player: degrees, and share of the distance. */
export const SKILL = { angle: 3.4, long: 0.045, bad: 0.12, badFactor: 2.2 };

/** Small seeded generator: the same seed gives the same park to everyone. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}
export const gauss = (r: () => number): number =>
  Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
