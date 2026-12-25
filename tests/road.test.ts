/** Lines on asphalt: where they find the middle of a road that the map draws beside it. */
import { describe, expect, it } from 'vitest';
import { Surface } from '../src/course/surfaces.ts';
import type { XZ } from '../src/course/types.ts';
import { roadsOf } from '../src/render/course-road.ts';

/** A road eight metres wide along x, its middle at z = 3, with a pull-out south of it from x = 20 to 50, and none from 80 to 100. */
const natural = (x: number, z: number) =>
  Math.abs(z - 3) < 4 || (x > 20 && x < 50 && z > 0 && z < 16)
    ? x > 80 && x < 100
      ? Surface.scree
      : Surface.paved
    : Surface.meadow;
const hole = (kind = 'secondary', asphalt = true) =>
  ({
    json: {
      asphalt,
      roads: [
        {
          kind,
          bridge: false,
          pts: [
            [-150, 0],
            [0, 0],
            [150, 0],
          ] as XZ[],
        },
      ],
    },
    n: 512,
    natural,
  }) as unknown as Parameters<typeof roadsOf>[0];

describe('lines on a road', () => {
  const roads = roadsOf(hole());

  it('run along the middle of the asphalt, not along the map, past pull-outs too', () => {
    expect(roads.flatMap((r) => r.middle).length).toBeGreaterThan(120);
    for (const [, z] of roads.flatMap((r) => r.middle)) expect(Math.abs(z - 3)).toBeLessThan(0.6);
  });

  it('stop where there is no asphalt', () => {
    expect(roads).toHaveLength(2);
    for (const [x] of roads.flatMap((r) => r.middle)) expect(x <= 80 || x >= 100).toBe(true);
  });

  it('are painted on roads with two lanes, and only where the asphalt was laid for them', () => {
    expect(roadsOf(hole('service'))).toEqual([]);
    expect(roadsOf(hole('secondary', false))).toEqual([]);
  });
});
