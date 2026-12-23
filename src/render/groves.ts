/**
 * Aspens, willows and the trunks a fire left standing: which model stands for which, and the clones of an aspen wood.
 * Their models and textures (flora-groves) are loaded only where the trees of a hole ask for them.
 */
import { TreeKind } from '../course/trees.ts';
import { CLONES } from './foliage.ts';

/** Order of the models. The colour of leaves in foliage.ts goes by it: four aspens, two willows, then bare wood. */
export const GROVES = [
  'aspen_0', // in a closed grove
  'aspen_1', // on its own
  'aspen_2', // bent by snow when it was young
  'aspen_3', // young
  'willow_0',
  'willow_1',
  'burnt_0', // a spar with its tip
  'burnt_1', // snapped, with splinters
  'burnt_2', // still with most of its branches
  'burnt_3', // the top hangs beside the trunk
  'burnt_4', // a stump
] as const;
/** First model without leaves. */
export const LEAFLESS = 6;
/** Trunks on the ground: with its roots, snapped, half burnt, washed ashore. */
export const GROVE_LOGS = ['log_0', 'log_1', 'log_2', 'log_3'] as const;

export const isGrove = (kind: number): boolean =>
  kind === TreeKind.aspen || kind === TreeKind.willow || kind === TreeKind.burnt;

/** Models that may stand for a tree up to a height, each with its share. The last row holds for all that are taller. */
type Row = [upTo: number, ...choice: [model: number, share: number][]];
const BURNT: Row[] = [
  [4, [10, 1]],
  [9, [7, 0.86], [9, 0.14]],
  [13, [7, 0.34], [9, 0.08], [6, 0.28], [8, 0.3]],
  [Infinity, [6, 0.5], [8, 0.4], [7, 0.1]],
];
const WILLOW: Row[] = [
  [2.4, [4, 0.65], [5, 0.35]],
  [Infinity, [5, 0.7], [4, 0.3]],
];
const CROWDED: Row[] = [
  [5.8, [3, 1]],
  [Infinity, [0, 0.62], [2, 0.38]],
];
const ALONE: Row[] = [
  [5.8, [3, 1]],
  [Infinity, [1, 0.7], [2, 0.3]],
];

export function pickGrove(kind: number, h: number, _r: number, crowd: number, rnd: number): number {
  const rows =
    kind === TreeKind.willow ? WILLOW : kind === TreeKind.burnt ? BURNT : crowd > 3 ? CROWDED : ALONE;
  const [, ...choice] = rows.find(([upTo]) => h < upTo)!;
  for (const [model, share] of choice) if ((rnd -= share) < 0) return model;
  return choice[0]![0];
}

const at = (i: number, j: number) => {
  const s = Math.sin(i * 41.3 + j * 289.1) * 9973.31;
  return s - Math.floor(s);
};

/**
 * The random number of an aspen: its clone in the high part and itself in the low one. Clones are patches some 40 m
 * wide with ragged borders, as the roots grew.
 */
export function cloneAt(x: number, z: number, own: number): number {
  const u = x / 42 + 0.55 * Math.sin(z / 17 + 1.3) + 0.2 * Math.sin(z / 6.1);
  const v = z / 42 + 0.55 * Math.sin(x / 19 + 0.4) + 0.2 * Math.sin(x / 5.3);
  let best = 9;
  let id = 0;
  for (let j = Math.floor(v) - 1; j <= Math.floor(v) + 1; j++)
    for (let i = Math.floor(u) - 1; i <= Math.floor(u) + 1; i++) {
      const d = Math.hypot(i + at(i, j) - u, j + at(j + 7, i) - v);
      if (d < best) [best, id] = [d, Math.floor(at(i + 3, j - 5) * CLONES)];
    }
  return (id + 0.02 + 0.96 * own) / CLONES;
}
