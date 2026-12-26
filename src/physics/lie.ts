import { along, type Hole } from '../course/hole.ts';
import {
  isThermal,
  isWater,
  Surface,
  SURFACE_LABEL,
  surfaceName,
  type SurfaceId,
} from '../course/surfaces.ts';
import type { Rnd } from './rng.ts';
import type { Lie, ShotResult } from './types.ts';
import { woodsOf } from './woods.ts';

type Quality = Lie['quality'];
/** speed, launch, spin, error, how far speed and spin may lie from that, and how the label ends */
type Row = [
  quality: Quality,
  share: number,
  speed: number,
  launch: number,
  spin: number,
  error: number,
  speedRange: number,
  spinRange: number,
  words: string,
];

/** What one may find on each surface (research 7). Shares add up to 1. */
const LIES: Partial<Record<SurfaceId, Row[]>> = {
  [Surface.tee]: [['tee', 1, 1, 0, 1, 1, 0, 0, '']],
  [Surface.green]: [['clean', 1, 1, 0, 1, 1, 0, 0, '']],
  [Surface.fringe]: [['clean', 1, 1, 0, 1, 1, 0, 0, '']],
  [Surface.fairway]: [['clean', 1, 1, 0, 1, 1, 0, 0, '']],
  [Surface.firstCut]: [['clean', 1, 0.99, 0.3, 0.9, 1.05, 0.015, 0.05, '']],
  [Surface.rough]: [
    ['flier', 0.25, 0.96, 1.5, 0.55, 1.2, 0.01, 0.12, 'grass behind the ball'],
    ['sitting', 0.3, 0.95, 0.5, 0.8, 1.2, 0.04, 0.12, 'sitting up'],
    ['down', 0.45, 0.9, 0.5, 0.7, 1.4, 0.08, 0.2, 'sitting down'],
  ],
  [Surface.meadow]: [
    ['bare', 0.35, 0.97, -1.5, 1.05, 1.2, 0.03, 0.08, 'on thin grass'],
    ['sitting', 0.4, 0.94, 0.5, 0.75, 1.3, 0.05, 0.15, 'sitting up'],
    ['down', 0.25, 0.76, 1, 0.45, 1.7, 0.12, 0.25, 'deep in the grass'],
  ],
  [Surface.sage]: [
    ['bare', 0.7, 0.93, -1.5, 0.9, 1.4, 0.04, 0.1, 'between the bushes'],
    ['down', 0.3, 0.78, 1, 0.5, 1.7, 0.12, 0.25, 'against a bush'],
  ],
  [Surface.forest]: [
    ['sitting', 0.75, 0.94, 0.5, 0.75, 1.3, 0.05, 0.15, 'on pine needles'],
    ['down', 0.25, 0.86, 0.5, 0.6, 1.5, 0.1, 0.2, 'among twigs'],
  ],
  [Surface.sand]: [['clean', 1, 0.93, -0.5, 0.85, 1.3, 0.05, 0.15, '']],
  [Surface.sinter]: [['bare', 1, 1, -3.5, 1.1, 1.3, 0.02, 0.05, '']],
  [Surface.mat]: [['down', 1, 0.8, 1, 0.55, 1.6, 0.1, 0.2, '']],
  [Surface.rock]: [['bare', 1, 1, -3.5, 1.1, 1.3, 0.02, 0.05, '']],
  [Surface.scree]: [['bare', 1, 0.9, -1.5, 0.85, 1.5, 0.08, 0.2, 'among loose stones']],
  [Surface.paved]: [['bare', 1, 1, -3.5, 1.1, 1.3, 0.02, 0.05, '']],
  [Surface.gravel]: [['bare', 1, 0.97, -1.5, 1, 1.25, 0.04, 0.1, '']],
  [Surface.boardwalk]: [['bare', 1, 1, -3.5, 1.1, 1.3, 0.02, 0.05, '']],
  [Surface.water]: [['down', 1, 0.5, 0, 0.3, 2, 0.1, 0.2, '']],
  [Surface.hotwater]: [['down', 1, 0.5, 0, 0.3, 2, 0.1, 0.2, '']],
};
const PLUGGED: Row = ['plugged', 1, 0.55, -3, 0.45, 2, 0.12, 0.2, 'plugged'];

/** A flier that jumps: this share of the balls, and the ball speed it gains, least and most: 8 to 15 yards of a 7-iron. */
export const JUMP = { share: 1 / 3, least: 0.03, most: 0.057 };

const DEG = 180 / Math.PI;

/** The slope under the stance along a heading and to its right, degrees: a plane through a 1.5 m square. */
export function stance(hole: Hole, x: number, z: number, aimDeg: number): { up: number; side: number } {
  let gx = 0;
  let gz = 0;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const h = hole.ground.height(x + 0.75 * i, z + 0.75 * j);
      gx += i * h;
      gz += j * h;
    }
  }
  // Least squares over the nine points: sum of i^2 is 6, spacing 0.75 m.
  gx /= 6 * 0.75;
  gz /= 6 * 0.75;
  const [ax, az] = along(aimDeg);
  return { up: Math.atan(gx * ax + gz * az) * DEG, side: Math.atan(-gx * az + gz * ax) * DEG };
}

/**
 * What the ball lies on and how it lies. `rnd` picks among the lies a surface can give; it is asked exactly once.
 * `last` is the shot that put the ball here: it tells whether it plugged.
 */
export function lieAt(
  hole: Hole,
  x: number,
  z: number,
  aimDeg: number,
  rnd: Rnd,
  last?: ShotResult,
  lefty = false,
): Lie {
  const surface = hole.surfaceAt(x, z);
  // A tee is level: the golfer finds the flat part of it.
  const { up, side } = surface === Surface.tee ? { up: 0, side: 0 } : stance(hole, x, z, aimDeg);
  let r = rnd();
  const rows = LIES[surface] ?? LIES[Surface.meadow]!;
  let row = rows[rows.length - 1]!;
  for (const k of rows) {
    if (r < k[1]) {
      row = k;
      break;
    }
    r -= k[1];
  }
  if (surface === Surface.sand && last && plugged(last, x, z)) row = PLUGGED;
  const [quality, , speed, launch, spin, error, speedRange, spinRange, words] = row;

  let label: string = SURFACE_LABEL[surfaceName(surface)];
  if (words) label += `, ${words}`;
  const feet = lefty ? -side : side;
  const slope: string[] = [];
  if (up > 3) slope.push('uphill');
  else if (up < -3) slope.push('downhill');
  if (feet > 3) slope.push('ball above your feet');
  else if (feet < -3) slope.push('ball below your feet');

  let blocked = Math.abs(up) > 25 || Math.abs(side) > 20 || isThermal(surface) || isWater(surface);
  const tree = surface === Surface.green ? null : treeAhead(hole, x, z, aimDeg);
  if (tree !== null) {
    blocked ||= tree;
    slope.length = Math.min(slope.length, 1);
    slope.push(tree ? 'a trunk in the way' : 'against a tree');
  }
  if (slope.length) label += `, ${slope.join(', ')}`;
  return {
    surface,
    quality,
    up,
    side,
    speed: tree === false ? speed * 0.85 : speed,
    launch,
    spin,
    error: error * (1 + 0.03 * (Math.abs(up) + Math.abs(side))) * (tree === false ? 1.4 : 1),
    ...(speedRange && { range: { speed: speedRange, spin: spinRange, jump: quality === 'flier' } }),
    blocked,
    label,
  };
}

/**
 * How the ball comes out this time: speed and spin drawn from the range of the lie. Everything that plans a stroke works
 * with the lie as it is given; only the strike itself draws. `luck`: the share of the chance that is played with.
 */
export function drawLie(lie: Lie, rnd: Rnd, luck = 1): Lie {
  const { range, ...sure } = lie;
  if (!range || !luck) return sure;
  const either = () => (2 * rnd() - 1) * luck;
  const speed = lie.speed * (1 + range.speed * either());
  const spin = lie.spin * (1 + range.spin * either());
  const jumps = range.jump && rnd() < JUMP.share;
  return {
    ...sure,
    speed: jumps ? speed * (1 + (JUMP.least + (JUMP.most - JUMP.least) * rnd()) * luck) : speed,
    spin,
  };
}

/** The ball stopped dead where it hit the sand. */
const plugged = (s: ShotResult, x: number, z: number): boolean =>
  Math.hypot(s.end[0] - x, s.end[2] - z) < 0.05 &&
  s.events.some((e) => e.kind === 'sand' && e.speed > 14 && Math.hypot(e.at[0] - x, e.at[2] - z) < 0.02);

/** A trunk farther off than this is not in the way of a swing, metres. */
export const NEAR_TRUNK = 1.2;
/** true: a trunk blocks the start line. false: one stands where the club swings. null: clear. */
function treeAhead(hole: Hole, x: number, z: number, aimDeg: number): boolean | null {
  const w = woodsOf(hole);
  const [ax, az] = along(aimDeg);
  let found: boolean | null = null;
  hole.trees.near(x, z, NEAR_TRUNK, (i) => {
    const dx = hole.trees.x[i]! - x;
    const dz = hole.trees.z[i]! - z;
    const r = w.trunk[i]! + 0.03;
    const on = dx * ax + dz * az;
    const off = Math.abs(dx * az - dz * ax);
    if (on > 0 && off < r) found = true;
    else if (found === null && Math.hypot(dx, dz) < 0.6 + r) found = false;
  });
  return found;
}
