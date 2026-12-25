import { describe, expect, it } from 'vitest';
import type { RockDef, XZ } from '../src/course/types.ts';
import { Heightfield } from '../src/course/heightfield.ts';
import { KINDS, LOOKS, ROCK_CELLS, rockMap, rockOver, sheetsFor } from '../src/render/rock.ts';
import { covered, ringGround, type Sector } from '../src/render/sector.ts';
import { blocks } from '../src/render/talus.ts';
import { Surface } from '../src/course/surfaces.ts';
import type { Hole } from '../src/course/hole.ts';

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

describe('rock of a hole', () => {
  const rock: RockDef[] = [
    { poly: box(-500, -500, 500, 500), kind: 'breccia' },
    { poly: box(-100, -100, 100, 100), kind: 'basalt', from: 1960, to: 1980 },
  ];

  it('is the topmost polygon that reaches this height', () => {
    expect(rockOver(rock, 0, 1970, 0)).toBe(1);
    expect(rockOver(rock, 0, 1950, 0)).toBe(0);
    expect(rockOver(rock, 200, 1970, 0)).toBe(0);
    expect(rockOver(rock, 900, 1970, 0)).toBe(-1);
  });

  it('asks for the sheets of its kinds and no others', () => {
    expect(sheetsFor(rock)).toEqual(['columns', 'breccia', 'scree']);
    expect(sheetsFor([{ poly: [], kind: 'calcite' }])).toEqual(['calcite']);
  });
});

describe('fallen blocks', () => {
  // A wall 40 m high along x = 0, a slope of 35 degrees from its foot to x = 60, then a flat with a fairway.
  const n = 257;
  const height = (x: number) => (x < 0 ? 2082 : x < 60 ? 2042 - 0.7 * x : 2000);
  const field = new Float32Array(n * n).map((_, i) => height((i % n) - 128));
  const hole = {
    json: {
      id: 'test',
      rock: [{ poly: box(-128, -128, 128, 128), kind: 'breccia' }],
      tees: { gold: { at: [90, 100] } },
      pins: [[90, -100, 2000]],
    },
    n: 256,
    ground: new Heightfield(field, n, 256),
    natural: () => Surface.rock,
    distance: (_: string, x: number) => Math.max(-8, Math.min(8, x - 45)),
  } as unknown as Hole;
  const all = blocks(hole, 1000);

  it('lie on the slope below the wall and nowhere near turf', () => {
    expect(all.length).toBeGreaterThan(20);
    for (const b of all) {
      expect(b.x).toBeGreaterThan(-6);
      expect(b.x).toBeLessThan(45 - 7.8 + 0.01);
    }
  });

  it('hide nothing from whoever stands at the tee', () => {
    for (const b of all) if (Math.hypot(b.x - 90, b.z - 100) < 60) expect(b.size).toBeLessThanOrEqual(0.8);
  });

  it('are the same every time, and fewer means the largest first', () => {
    expect(blocks(hole, 1000)).toEqual(all);
    const few = blocks(hole, 10);
    expect(few).toEqual(all.slice(0, 10));
    const mean = (l: typeof all) => l.reduce((a, b) => a + b.size, 0) / l.length;
    expect(mean(few)).toBeGreaterThan(mean(all));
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
