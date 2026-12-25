import { describe, expect, it } from 'vitest';
import { Heightfield } from '../src/course/heightfield.ts';
import { Hole, along, heading } from '../src/course/hole.ts';
import { diskFetcher, holeIds } from './helpers.ts';

describe('heightfield', () => {
  it('passes through its posts and reproduces a plane with its slope', () => {
    const n = 33;
    const d = new Float32Array(n * n);
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) d[j * n + i] = 100 + 0.1 * (i - 16) - 0.05 * (j - 16);
    const h = new Heightfield(d, n, 32);
    expect(h.height(3, -4)).toBeCloseTo(100.5, 5);
    const [y, gx, gz] = h.sample(2.37, 5.81);
    expect(y).toBeCloseTo(100 + 0.237 - 0.2905, 4);
    expect(gx).toBeCloseTo(0.1, 4);
    expect(gz).toBeCloseTo(-0.05, 4);
    expect(h.raycast(0, 110, 0, 0, 90, 0)).toBeCloseTo(0.5, 2);
  });
});

it('compass helpers agree', () => {
  expect(heading([0, 0], [0, -10])).toBe(0);
  expect(heading([0, 0], [10, 0])).toBe(90);
  expect(along(180)[1]).toBeCloseTo(1);
});

describe.each(await holeIds())('hole %s', (id) => {
  it('decodes, and its tees, pins and trees sit where the design says', async () => {
    const h = await Hole.load(id, diskFetcher);
    for (const t of Object.values(h.json.tees)) {
      expect(h.ground.height(...t.at)).toBeCloseTo(t.y, 1);
      expect(h.surfaceAt(...t.at)).toBe(20);
    }
    for (const [x, z, y] of h.json.pins) {
      expect(h.surfaceAt(x, z)).toBe(21);
      expect(h.ground.height(x, z)).toBeCloseTo(y, 1);
      const [, gx, gz] = h.ground.sample(x, z);
      expect(Math.hypot(gx, gz), 'a pin needs a puttable slope').toBeLessThan(0.05);
    }
    expect(h.trees.count).toBe(h.json.trees);
    let seen = 0;
    h.trees.near(0, 0, h.n, () => seen++);
    expect(seen).toBe(h.trees.count);
  });
});
