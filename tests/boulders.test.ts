import { describe, expect, it } from 'vitest';
import type { Hole } from '../src/course/hole.ts';
import { boulders } from '../src/render/boulders.ts';

const hole = (rocks: [number, number, number][]) =>
  ({
    json: { number: 12, boulders: rocks },
    ground: { height: (x: number, z: number) => 1900 + x * 0.1 - z * 0.05 },
  }) as unknown as Hole;

describe('boulders in a creek', () => {
  it('is nothing where a hole has none', () => {
    expect(boulders(hole([]), true)).toBeNull();
    expect(boulders({ json: { number: 1 } } as unknown as Hole, true)).toBeNull();
  });

  it('lie on the bed, part of them below it, and no larger than the design says', () => {
    const g = boulders(hole([[10, 20, 2]]), true)!;
    g.computeBoundingBox();
    const { min, max } = g.boundingBox!;
    const y = 1900 + 1 - 1;
    expect(min.y).toBeLessThan(y);
    expect(max.y).toBeGreaterThan(y + 0.5);
    expect(max.y).toBeLessThan(y + 2);
    expect(max.x - min.x).toBeLessThan(2.8);
    expect([...g.attributes.normal!.array].every(Number.isFinite)).toBe(true);
  });

  it('are the same on every visit, and only the large ones on a phone', () => {
    const all: [number, number, number][] = [
      [0, 0, 0.6],
      [5, 0, 1.4],
      [9, 3, 2.2],
    ];
    const a = boulders(hole(all), true)!;
    expect(boulders(hole(all), true)!.attributes.position!.array).toEqual(a.attributes.position!.array);
    const small = boulders(hole(all), false)!;
    expect(small.index!.count).toBeLessThan(a.index!.count / 4);
    expect(boulders(hole([[0, 0, 0.6]]), false)).toBeNull();
  });
});
