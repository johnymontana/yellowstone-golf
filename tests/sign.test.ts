/** The wooden signs beside the tees: the lettering has room, and both posts stand on something. */
import { describe, expect, it } from 'vitest';
import { Hole } from '../src/course/hole.ts';
import { signSpot } from '../src/render/course.ts';
import { lineWidth, signColumns } from '../src/render/course-sign.ts';
import { diskFetcher, holeIds } from './helpers.ts';

describe('the hole signs', () => {
  it('begin the name after the number, with one digit or two', () => {
    for (let n = 1; n <= 18; n++) {
      const at = signColumns(n);
      const half = (lineWidth(String(n)) * at.high) / 20 + 13.5;
      expect(at.number - half, `${n} off the board`).toBeGreaterThan(45);
      expect(at.name - 10 - (at.number + half), `${n} runs into the name`).toBeGreaterThan(30);
      // The name keeps more than half of the board.
      expect(at.name).toBeLessThan(420);
    }
  });

  it('do not stand over an edge', async () => {
    for (const id of await holeIds()) {
      const hole = await Hole.load(id, diskFetcher);
      for (const [name, t] of Object.entries(hole.json.tees)) {
        const spot = signSpot(hole, t.at, t.yaw);
        if (!spot) continue;
        const [x, z] = spot.at;
        const [dx, dz] = [t.at[0] - x, t.at[1] - z];
        const l = Math.hypot(dx, dz);
        const y = hole.ground.height(x, z);
        for (const s of [-0.84, 0.84]) {
          const gap = y - hole.ground.height(x - (dz / l) * s, z + (dx / l) * s);
          expect(Math.abs(gap), `${id} ${name}`).toBeLessThan(1.1);
        }
      }
    }
  });
});
