import { describe, expect, it } from 'vitest';
import type { Hole } from '../src/course/hole.ts';
import { sunWithBuildings } from '../src/render/built-shade.ts';

const n = 128;
/** A house ten metres square and ten high in the middle; the sun stands in the south, 45 degrees up. */
const hole = (slope: number) =>
  ({
    n,
    light: [new Uint8Array(n * n).fill(200)],
    ground: { height: (_: number, z: number) => -z * slope },
    json: {
      sun: { azimuth: 180, altitude: 45 },
      buildings: [
        {
          height: 10,
          poly: [
            [-5, -5],
            [5, -5],
            [5, 5],
            [-5, 5],
          ],
        },
      ],
    },
  }) as unknown as Hole;
const at = (p: Uint8Array, x: number, z: number) => p[Math.floor(z + n / 2) * n + Math.floor(x + n / 2)]!;

describe('shade of buildings', () => {
  it('lies north of a house when the sun stands south, as long as the house is high', () => {
    const p = sunWithBuildings(hole(0));
    expect(at(p, 0, -9)).toBe(0);
    expect(at(p, 0, -16)).toBe(200);
    expect(at(p, 0, 9)).toBe(200);
    expect(at(p, 9, -9)).toBe(200);
  });

  it('reaches further where the ground falls away, and is shorter uphill', () => {
    // z grows to the south, so a falling slope to the north has less height at smaller z.
    expect(at(sunWithBuildings(hole(-0.4)), 0, -16)).toBe(0);
    expect(at(sunWithBuildings(hole(0.4)), 0, -11.6)).toBe(200);
  });

  it('leaves the plane of a hole without buildings alone', () => {
    const h = hole(0);
    h.json.buildings = [];
    expect(sunWithBuildings(h)).toBe(h.light[0]);
  });
});
