/** The strokes of an ordinary player round the one that is meant, for the caddie, who weighs what a miss costs. */
import { Surface, type SurfaceId } from '../course/surfaces.ts';
import type { V3 } from '../physics/types.ts';

/**
 * How the strokes of a player come down round the one that was meant: standard deviations along the line and across it,
 * each with its share.
 */
export const FAN = (
  [
    [-1.3, 0.3],
    [0, 0.42],
    [1.1, 0.28],
  ] as const
).flatMap(([on, a]) =>
  (
    [
      [-2.2, 0.07],
      [-1.1, 0.24],
      [0, 0.38],
      [1.1, 0.24],
      [2.2, 0.07],
    ] as const
  ).map(([right, b]) => [a * b, right, on] as const),
);
/**
 * The few strokes that are played out in full for a spot worth considering: how far each comes down to the right and
 * beyond, in standard deviations, and what it counts. On the edge of a canyon the map alone does not tell where a ball ends.
 * They are caught a little thin, as most strokes are, and have the gusts and bounces of real ones.
 */
export const TRIAL = [
  [0, -1.3, 0.1],
  [-1.1, 0, 0.1],
  [1.1, 0, 0.1],
  [0, 1.1, 0.08],
  [-1.2, -1.1, 0.07],
  [1.2, -1.1, 0.07],
  [-1.1, 1, 0.06],
  [1.1, 1, 0.06],
  [-0.4, 0.4, 0.06],
  [0.4, -0.5, 0.06],
  [-2.1, -0.4, 0.04],
  [2.1, -0.4, 0.04],
] as const;
/** What the one that is struck as it is meant counts beside them. */
export const SURE = 0.16;
/** How well they are caught, from 0 to 1. */
export const THIN = 0.985;
export type Spread = { along: number; across: number; face: number; carry: number };
export interface Trial {
  /** Strokes still to come, with what the caddie holds against a lost ball. */
  value: number;
  /** The share of balls that are lost, how many of them among animals, and whether the one that is struck well is. */
  stray: number;
  herd: number;
  lost: boolean;
  /** Where that one ends. */
  end: V3;
}
/** `Sim.spread` is that of a practised thumb. The caddie knows that most are not. */
export { LOOSE } from '../physics/index.ts';
/** What a caddie holds against a stroke that loses this share of its balls, over what they cost: he hates to look for them. */
export const averse = (lost: number): number => lost + 3 * Math.max(0, lost - 0.08);
/** What he holds against a ball in high grass, over what it costs: between two ways as good he names the mown one. */
export const ragged = (s: SurfaceId): number =>
  s === Surface.sage || s === Surface.meadow || s === Surface.forest ? 0.3 : s === Surface.rough ? 0.1 : 0;
