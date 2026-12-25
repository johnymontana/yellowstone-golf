import { Vector3, Vector4 } from 'three';
import { describe, expect, it } from 'vitest';
import { lane } from '../src/render/grass-items.ts';

describe('the lane in which plants give way', () => {
  const ground = { height: () => 100 };
  const eye = new Vector3(10, 102, 4);

  it('runs from the ball toward the eye and stops short of it', () => {
    const { x, y, z, w } = lane(new Vector3(10, 100.9, 0), eye, ground, new Vector4());
    expect([x, y, z]).toEqual([10, 0, 10]);
    expect(w).toBeCloseTo(1.7);
    expect(lane(new Vector3(10, 100.9, 3), eye, ground, new Vector4()).w).toBeCloseTo(3.6);
  });

  it('is nowhere while the ball flies, or when there is none', () => {
    for (const ball of [null, new Vector3(10, 130, 0)])
      expect(lane(ball, eye, ground, new Vector4()).x).toBeGreaterThan(1e4);
  });
});
