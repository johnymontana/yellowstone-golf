/** Long things built along a line: the viaduct at Golden Gate and the low stone walls beside a road. */
import type { Heightfield } from './heightfield.ts';
import type { Landmark, XZ } from './types.ts';

/** Half the width of the deck with its kerbs, and half that of a wall. */
export const DECK_HALF = 5.3;
export const WALL_HALF = 0.28;
export const WALL_HIGH = 0.62;

export interface Station {
  x: number;
  z: number;
  /** Unit step along the line. */
  dx: number;
  dz: number;
  /** Metres from the start. */
  s: number;
}

/** Even steps along a smooth curve through the points of a line. */
export function stations(line: readonly XZ[], step: number): Station[] {
  const at = (i: number): XZ => {
    const n = line.length;
    if (i < 0) return [2 * line[0]![0] - line[1]![0], 2 * line[0]![1] - line[1]![1]];
    if (i >= n) return [2 * line[n - 1]![0] - line[n - 2]![0], 2 * line[n - 1]![1] - line[n - 2]![1]];
    return line[i]!;
  };
  const fine: XZ[] = [];
  for (let i = 0; i < line.length - 1; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let k = 0; k < 16; k++) {
      const t = k / 16;
      const w = [
        ((-t + 2) * t - 1) * t * 0.5,
        ((3 * t - 5) * t * t + 2) * 0.5,
        ((-3 * t + 4) * t + 1) * t * 0.5,
        (t - 1) * t * t * 0.5,
      ] as const;
      const on = (m: 0 | 1) => a[m] * w[0] + b[m] * w[1] + c[m] * w[2] + d[m] * w[3];
      fine.push([on(0), on(1)]);
    }
  }
  fine.push(line.at(-1)!);
  const way = [0];
  for (let i = 1; i < fine.length; i++)
    way.push(way[i - 1]! + Math.hypot(fine[i]![0] - fine[i - 1]![0], fine[i]![1] - fine[i - 1]![1]));
  const all = way.at(-1)!;
  const n = Math.max(1, Math.round(all / step));
  const out: Station[] = [];
  for (let i = 0, k = 0; i <= n; i++) {
    const s = (all * i) / n;
    while (k < fine.length - 2 && way[k + 1]! < s) k++;
    const [p, q] = [fine[k]!, fine[k + 1]!];
    const l = way[k + 1]! - way[k]!;
    const t = (s - way[k]!) / l;
    out.push({
      x: p[0] + (q[0] - p[0]) * t,
      z: p[1] + (q[1] - p[1]) * t,
      dx: (q[0] - p[0]) / l,
      dz: (q[1] - p[1]) / l,
      s,
    });
  }
  return out;
}

/** Elevation of the road on a viaduct: an even grade between the shelves of the slope it joins. */
export function grade(line: readonly XZ[], ground: Heightfield): (share: number) => number {
  const a = ground.bare(...line[0]!)[0];
  const b = ground.bare(...line.at(-1)!)[0];
  return (k) => a + (b - a) * k;
}

/** Where a wall beside a road stands: level with the road, which is the higher ground within a step of it. */
export const wallFoot = (a: Station, ground: Heightfield): number =>
  Math.max(...[-1.4, 0, 1.4].map((o) => ground.bare(a.x - a.dz * o, a.z + a.dx * o)[0]));

export interface Block {
  poly: XZ[];
  low: number;
  /** Elevation of its top in the middle, and how much that rises for each metre east and south. */
  high: number;
  rise: XZ;
}

/** What of it a ball meets: short blocks from the ground up to the road or the top of the wall. */
export function blocks(k: Landmark, ground: Heightfield): Block[] {
  if (!k.line) return [];
  const deck = k.model === 'viaduct';
  const half = deck ? DECK_HALF : WALL_HALF;
  const p = stations(k.line, deck ? 5 : 6);
  const y = deck ? grade(k.line, ground) : null;
  return p.slice(1).map((b, i) => {
    const a = p[i]!;
    const poly: XZ[] = [
      [a.x - a.dz * half, a.z + a.dx * half],
      [b.x - b.dz * half, b.z + b.dx * half],
      [b.x + b.dz * half, b.z - b.dx * half],
      [a.x + a.dz * half, a.z - a.dx * half],
    ];
    const feet = poly.map((q) => ground.bare(...q)[0]);
    const top = (q: Station) => (y ? y(q.s / p.at(-1)!.s) : wallFoot(q, ground) + WALL_HIGH);
    const [from, to] = [top(a), top(b)];
    const high = (from + to) / 2;
    const [dx, dz] = [b.x - a.x, b.z - a.z];
    const up = (to - from) / (dx * dx + dz * dz);
    return { poly, low: Math.min(...feet, high - 1) - 0.5, high, rise: [dx * up, dz * up] };
  });
}
