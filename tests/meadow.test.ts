/** Plants of particular places: where they may grow, and how grass turns to straw. */
import { describe, expect, it } from 'vitest';
import { Areas, inside } from '../src/course/plants.ts';
import type { Hole } from '../src/course/hole.ts';
import { Surface } from '../src/course/surfaces.ts';
import type { XZ } from '../src/course/types.ts';
import { cure, Meadow } from '../src/render/meadow.ts';

const square: XZ[] = [
  [0, 0],
  [40, 0],
  [40, 40],
  [0, 40],
];

describe('areas', () => {
  it('know how deep inside a point lies', () => {
    expect(inside(square, 20, 20)).toBeCloseTo(20);
    expect(inside(square, 5, 30)).toBeCloseTo(5);
    expect(inside(square, 50, 20)).toBeCloseTo(-10);
    expect(inside(square, 43, 44)).toBeCloseTo(-5);
  });

  it('fade over their border', () => {
    const a = new Areas([square], 5);
    expect(a.at(20, 20)).toBe(1);
    expect(a.at(0, 20)).toBeCloseTo(0.5);
    expect(a.at(-3, 20)).toBe(0);
    expect(a.at(-3, 20, 4)).toBeGreaterThan(0.5);
    expect(a.at(500, 500, 4)).toBe(0);
  });
});

describe('cured grass', () => {
  const after = (c: number[], k: number) => {
    cure(c, k);
    return c;
  };

  it('is untouched where a hole says nothing', () => {
    expect(after([0.1, 0.13, 0.05], 0)).toEqual([0.1, 0.13, 0.05]);
  });

  it('turns from green to gold and keeps its lightness', () => {
    const green = [0.1, 0.13, 0.05];
    const gold = after([...green], 1);
    expect(gold[0]!).toBeGreaterThan(gold[1]!);
    expect(gold[1]!).toBeGreaterThan(gold[2]!);
    const light = (c: number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    expect(light(gold) / light(green)).toBeCloseTo(1, 1);
  });

  it('leaves dark forest alone', () => {
    expect(after([0.012, 0.018, 0.01], 1)).toEqual([0.012, 0.018, 0.01]);
  });
});

describe('gravel', () => {
  const n = 128;
  const hole = (cured?: number) =>
    ({
      n,
      natural: () => Surface.gravel,
      json: {
        plants: { cured },
        light: { date: '09-28' },
        roads: [
          {
            kind: 'path',
            pts: [
              [-60, 0],
              [60, 0],
            ],
          },
        ],
        streams: [
          {
            kind: 'river',
            pts: [
              [-60, 50],
              [60, 50],
            ],
          },
        ],
      },
    }) as unknown as Hole;

  it('of an open slope carries thin grass, that of a trail or a river bar none', () => {
    const m = Meadow.of(hole(0.7))!;
    expect(m.thin(0, -20)).toBe(true);
    expect(m.thin(0, 0)).toBe(false);
    expect(m.thin(0, 40)).toBe(false);
  });

  it('stays bare on a hole without cured grass', () => {
    expect(Meadow.of(hole())!.thin(0, -20)).toBe(false);
  });
});
