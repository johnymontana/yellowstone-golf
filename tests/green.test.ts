import { expect, it } from 'vitest';
import { Hole } from '../src/course/hole.ts';
import { Planner } from '../src/game/plan.ts';
import { Sim } from '../src/game/sim.ts';
import type { V3 } from '../src/physics/types.ts';
import { flagPace } from '../src/render/course.ts';
import { diskFetcher } from './helpers.ts';

it('lets putts drop as well with the flag in as without it', async () => {
  const hole = await Hole.load('midway', diskFetcher);
  const [x, z] = hole.json.pins[0]!;
  const pin: V3 = [x, hole.ground.height(x, z), z];
  const play = (flag: boolean) => {
    const sim = new Sim(hole, pin, 'standard');
    sim.set(
      { wind: { from: 250, speed: 2, gust: 3, seed: 1 }, tempC: 14, stimp: 10, wet: 0.3 },
      { herds: [], geysers: [], flag },
    );
    let [holed, stick] = [0, 0];
    for (const d of [3.5, 5, 8])
      for (let a = 0; a < 6.2; a += 0.785) {
        const [bx, bz] = [x + Math.sin(a) * d, z + Math.cos(a) * d];
        const ball: V3 = [bx, hole.ground.height(bx, bz), bz];
        const p = new Planner(sim, ball, 'standard', (aim) => sim.lie(ball, aim, 1, null, false));
        if (!p.read) continue;
        const r = sim.shoot(
          { ...p.plan, aimDeg: p.read.aimDeg },
          { power: p.plan.power, pathDeg: 0, faceDeg: 0, strikeQ: 1, tempo: 0 },
          ball,
          p.lie,
          1,
        );
        if (r.holed) holed++;
        if (r.events.some((e) => e.kind === 'flagstick')) stick++;
      }
    return { holed, stick };
  };
  const [stays, out] = [play(true), play(false)];
  expect(stays.stick).toBeGreaterThan(3);
  expect(out.stick).toBe(0);
  expect(stays.holed).toBeGreaterThanOrEqual(out.holed);
});

it('works out the cloth of the flag only where somebody can see it move', () => {
  expect(flagPace(0, 400, false)).toBe(1);
  expect(flagPace(9, 12, true)).toBe(1);
  expect(flagPace(9, 90, true)).toBeLessThan(0.5);
  expect(flagPace(9, 90, false)).toBe(0);
  expect(flagPace(9, 300, true)).toBe(0);
});
