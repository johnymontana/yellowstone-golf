/** Which squares of ground a coarse mesh would draw with a row of teeth for a brink. */
import { describe, expect, it } from 'vitest';
import { meshError } from '../src/render/terrain.ts';

const field = (height: (x: number, z: number) => number) => ({ post: height });

describe('how far a coarse mesh is off the ground', () => {
  it('is nothing on a slope, however steep, and little on rolling ground', () => {
    expect(
      meshError(
        field((x, z) => 1.5 * x - 0.7 * z),
        0,
        0,
        64,
      ),
    ).toBeCloseTo(0);
    expect(
      meshError(
        field((x, z) => 4 * Math.sin(x / 20) * Math.cos(z / 25)),
        0,
        0,
        64,
      ),
    ).toBeLessThan(0.5);
  });

  it('is metres where a cliff runs through the square, whichever way', () => {
    const cliff = (d: number) => (d > 0 ? 12 : 0);
    expect(
      meshError(
        field((x, z) => cliff(x + z * 0.6 - 40)),
        0,
        0,
        64,
      ),
    ).toBeGreaterThan(3);
    expect(
      meshError(
        field((x, z) => cliff(x - z * 0.6 - 10)),
        0,
        0,
        64,
      ),
    ).toBeGreaterThan(3);
  });
});
