import { describe, expect, it } from 'vitest';
import type { RockDef, XZ } from '../src/course/types.ts';
import { Heightfield } from '../src/course/heightfield.ts';
import { KINDS, LOOKS, ROCK_CELLS, rockMap } from '../src/render/rock.ts';
import { covered, ringGround, type Sector } from '../src/render/sector.ts';

const box = (x0: number, z0: number, x1: number, z1: number): XZ[] => [
  [x0, z0],
  [x1, z0],
  [x1, z1],
  [x0, z1],
];
/** The polygons over a place, topmost first, as their numbers in the list. */
const over = (map: Uint8Array, size: number, x: number, z: number, at: XZ = [0, 0]) => {
  const cell = (v: number) => Math.floor(((v + size / 2) / size) * ROCK_CELLS);
  const i = (cell(z - at[1]) * ROCK_CELLS + cell(x - at[0])) * 4;
  return [...map.subarray(i, i + 4)].filter((n) => n).map((n) => n - 1);
};

describe('map of rock', () => {
  const rock: RockDef[] = [
    { poly: box(-2048, -2048, 2048, 2048), kind: 'rhyolite' },
    { poly: box(-100, -100, 100, 100), kind: 'basalt', from: 1960, to: 1980 },
    { poly: box(0, 0, 300, 300), kind: 'calcite' },
  ];

  it('names the polygons over a place, the last of the list first', () => {
    const m = rockMap(rock, 1024);
    expect(over(m, 1024, 50, 50)).toEqual([2, 1, 0]);
    expect(over(m, 1024, -50, 50)).toEqual([1, 0]);
    expect(over(m, 1024, 200, 200)).toEqual([2, 0]);
    expect(over(m, 1024, 400, -400)).toEqual([0]);
  });

  it('keeps x east and z south, also around another middle', () => {
    const m = rockMap(rock, 3072, [1536, 1536]);
    expect(over(m, 3072, 200, 100, [1536, 1536])).toEqual([2, 0]);
    expect(over(m, 3072, 2100, 100, [1536, 1536])).toEqual([]);
  });

  it('follows a polygon with a bay in it', () => {
    const bay: XZ[] = [
      [-200, -200],
      [200, -200],
      [200, 200],
      [100, 200],
      [100, -100],
      [-100, -100],
      [-100, 200],
      [-200, 200],
    ];
    const m = rockMap([{ poly: bay, kind: 'tuff' }], 1024);
    expect(over(m, 1024, 0, 100)).toEqual([]);
    expect(over(m, 1024, 150, 100)).toEqual([0]);
    expect(over(m, 1024, -150, 100)).toEqual([0]);
    expect(over(m, 1024, 0, -150)).toEqual([0]);
  });

  it('has room for four at one place and keeps the topmost', () => {
    const m = rockMap(
      Array.from({ length: 6 }, () => ({ poly: box(-9, -9, 9, 9), kind: 'tuff' as const })),
      1024,
    );
    expect(over(m, 1024, 0, 0)).toEqual([5, 4, 3, 2]);
  });
});

it('no rock is so pale that the sun burns it out', () => {
  for (const k of KINDS)
    for (const tone of [...LOOKS[k].tones, LOOKS[k].fan])
      expect(Math.max(...tone), k).toBeLessThanOrEqual(0.6);
});

it('a sector takes only whole chunks out of the rings', () => {
  const s = { at: [1536, 1536], field: new Heightfield(new Float32Array(4), 2, 3072) } as unknown as Sector;
  expect(covered(s, 0, 0, 512)).toBe(true);
  expect(covered(s, 2560, 2560, 512)).toBe(true);
  expect(covered(s, -512, 0, 512)).toBe(false);
  expect(covered(s, 2560, 0, 1024)).toBe(false);
  expect(covered(null, 0, 0, 512)).toBe(false);
});

it('trees of the ring stand on the sector where there is one', () => {
  const flat = (y: number, size: number) => new Heightfield(new Float32Array(9).fill(y), 3, size);
  const g = ringGround(flat(2000, 4096), { at: [1536, 1536], field: flat(2500, 3072) } as unknown as Sector);
  expect(g.height(100, 100)).toBe(2500);
  expect(g.height(-100, 100)).toBe(2000);
  expect(ringGround(g, null)).toBe(g);
});
