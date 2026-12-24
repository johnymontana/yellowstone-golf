/** Wet meadow: where the ground counts as wet, and what colour it takes. */
import { describe, expect, it } from 'vitest';
import type { Hole } from '../src/course/hole.ts';
import { Heightfield } from '../src/course/heightfield.ts';
import type { XZ } from '../src/course/types.ts';
import { DAMP, moisture, soak } from '../src/render/marsh.ts';

const N = 128;
const meadow: XZ[] = [
  [-50, -50],
  [50, -50],
  [50, 50],
  [-50, 50],
];
/** A flat with one hollow, half a metre deep, at (20, 20), and a pool at (-20, -20). */
function flat(wet?: { poly: XZ[] }[]): Hole {
  const posts = new Float32Array((N + 1) ** 2);
  for (let j = 0; j <= N; j++)
    for (let i = 0; i <= N; i++)
      posts[j * (N + 1) + i] = 100 - 0.5 * Math.exp(-((i - 84) ** 2 + (j - 84) ** 2) / 18);
  const water = new Uint8Array(N * N);
  for (let j = 41; j < 47; j++) for (let i = 41; i < 47; i++) water[j * N + i] = 255;
  const none = new Uint8Array(N * N);
  return {
    n: N,
    json: { plants: wet ? { wet } : {} },
    ground: new Heightfield(posts, N + 1, N),
    light: [none, none, water],
  } as unknown as Hole;
}
const at = (p: Uint8Array, x: number, z: number) => p[(z + N / 2) * N + x + N / 2]! / 255;

describe('moisture', () => {
  it('is not worked out for a hole without wet meadow', () => {
    expect(moisture(flat())).toBeNull();
    expect(moisture(flat([]))).toBeNull();
  });

  it('is deepest in hollows and beside water, and nothing outside', () => {
    const p = moisture(flat([{ poly: meadow }]))!;
    expect(at(p, 20, 20)).toBeGreaterThan(0.95);
    expect(at(p, -20, -24)).toBeGreaterThan(0.8);
    expect(at(p, 20, -20)).toBeGreaterThanOrEqual(DAMP * 0.98);
    expect(at(p, 20, -20)).toBeLessThan(0.8);
    let outside = 0;
    for (let z = -N / 2; z < N / 2; z++) for (let x = -N / 2; x < -N / 2 + 5; x++) outside += at(p, x, z);
    expect(outside).toBe(0);
  });

  it('is read once for a hole', () => {
    const h = flat([{ poly: meadow }]);
    expect(moisture(h)).toBe(moisture(h));
  });
});

describe('the colour of wet ground', () => {
  const dry = [0.13, 0.12, 0.05];
  const after = (wet: number, cured = 0, hand = 0.5) => {
    const c = [...dry];
    soak(c, wet, cured, hand, 0.4, 0);
    return c;
  };
  const light = (c: number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;

  it('leaves dry ground alone', () => {
    expect(after(0)).toEqual(dry);
  });

  it('is green in July and rust-coloured at the end of September', () => {
    const july = after(0.5);
    expect(july[1]!).toBeGreaterThan(july[0]! * 1.2);
    const fall = after(0.5, 1);
    expect(fall[0]!).toBeGreaterThan(fall[1]!);
  });

  it('goes dark in the hollows', () => {
    expect(light(after(1))).toBeLessThan(light(after(0.5)) * 0.75);
  });
});
