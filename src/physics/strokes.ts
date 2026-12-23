/** Expected strokes of a tour player (docs/research/golf-physics.md, 8.3), for strokes gained and the caddie. */
import { Surface, type SurfaceId } from '../course/surfaces.ts';

const YARDS = [
  10, 20, 30, 40, 60, 80, 100, 120, 140, 160, 180, 200, 240, 280, 320, 360, 400, 440, 480, 520, 560, 600,
];
const TEE = [
  2.18, 2.4, 2.52, 2.6, 2.7, 2.75, 2.92, 2.99, 2.97, 2.99, 3.05, 3.12, 3.25, 3.65, 3.79, 3.92, 3.99, 4.08,
  4.28, 4.54, 4.74, 4.82,
];
const FAIRWAY = [
  2.18, 2.4, 2.52, 2.6, 2.7, 2.75, 2.8, 2.85, 2.91, 2.98, 3.08, 3.19, 3.45, 3.69, 3.84, 3.95, 4.11, 4.27,
  4.42, 4.58, 4.74, 4.89,
];
const ROUGH = [
  2.34, 2.59, 2.7, 2.78, 2.91, 2.96, 3.02, 3.08, 3.15, 3.23, 3.31, 3.42, 3.64, 3.83, 3.95, 4.11, 4.3, 4.49,
  4.68, 4.87, 5.06, 5.25,
];
const SAND = [
  2.43, 2.53, 2.66, 2.82, 3.15, 3.24, 3.23, 3.21, 3.22, 3.28, 3.4, 3.55, 3.84, 4.0, 4.12, 4.41, 4.69, 4.97,
  5.25, 5.54, 5.82, 6.1,
];
const RECOVERY = [
  3.45, 3.51, 3.57, 3.71, 3.83, 3.84, 3.8, 3.78, 3.8, 3.81, 3.82, 3.87, 3.97, 4.1, 4.31, 4.56, 4.75, 4.94,
  5.13, 5.32, 5.51, 5.7,
];
const FEET = [0, 1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30, 40, 50, 60, 75, 150];
const PUTTS = [1, 1, 1.01, 1.05, 1.15, 1.26, 1.36, 1.52, 1.63, 1.79, 1.88, 1.98, 2.06, 2.14, 2.22, 2.32, 2.8];

/** The tables are for sea level; the ball flies about this much farther here. */
const ALTITUDE = 1.07;

function table(xs: number[], ys: number[], x: number): number {
  let i = 1;
  while (i < xs.length - 1 && xs[i]! < x) i++;
  const k = (x - xs[i - 1]!) / (xs[i]! - xs[i - 1]!);
  // Straight on beyond the last row; no lower than the first.
  return k <= 0 ? ys[0]! : ys[i - 1]! + (ys[i]! - ys[i - 1]!) * k;
}

/** Strokes to hole out from `dist` metres, surface under the ball. 0 when holed. */
export function expectedStrokes(dist: number, surface: SurfaceId): number {
  if (dist <= 0) return 0;
  if (surface === Surface.green) return table(FEET, PUTTS, dist / 0.3048);
  const yd = dist / 0.9144 / ALTITUDE;
  const column =
    surface === Surface.tee
      ? TEE
      : surface === Surface.fairway || surface === Surface.fringe
        ? FAIRWAY
        : surface === Surface.firstCut ||
            surface === Surface.rough ||
            surface === Surface.meadow ||
            surface === Surface.gravel
          ? ROUGH
          : surface === Surface.sand
            ? SAND
            : RECOVERY;
  // Inside ten yards the tables stop: ease toward a tap-in.
  if (yd < YARDS[0]!) return 1 + (column[0]! - 1) * Math.sqrt(yd / YARDS[0]!);
  return table(YARDS, column, yd);
}
