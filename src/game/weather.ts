import type { Condition } from './state.ts';
import { hash, rng } from './random.ts';

export interface Wind {
  /** Degrees it blows from. */
  from: number;
  speed: number;
  gust: number;
}

const MIN = 60;
const TURN = 2 * Math.PI;

/**
 * The wind on a hole at a time of the trail clock. The round's seed draws it once for each hole; from there it swells,
 * drops and turns a little over the hour, never to a new draw, so nobody can wait for better numbers. Same seed, same
 * clock: same wind for everyone.
 */
export function windAt(
  seed: number,
  hole: string,
  usual: { from: number; min: number; max: number },
  c: Condition | null,
  clock: number,
): Wind {
  const q = rng(hash(`${seed}/${hole}/wind/0`));
  const from = (c?.windFrom ?? usual.from) + (q() - 0.5) * 50;
  const speed = (usual.min + (usual.max - usual.min) * q() ** 1.3) * (c?.windScale ?? 1);
  const gust = 1.25 + 0.35 * q();
  const wave = (minutes: number) => Math.sin(TURN * (clock / (minutes * MIN) + q()));
  const now = speed * (1 + 0.14 * wave(53) + 0.05 * wave(23));
  return { from: (from + 8 * wave(67) + 3 * wave(29) + 360) % 360, speed: now, gust: now * gust };
}
