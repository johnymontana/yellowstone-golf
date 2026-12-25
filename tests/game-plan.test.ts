/** The caddie's own thought: how long it holds the page up, where it aims from every tee, and where a lost ball is dropped. */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { Hole } from '../src/course/hole.ts';
import { Surface } from '../src/course/surfaces.ts';
import type { HoleJson, TeeId, XZ } from '../src/course/types.ts';
import { loadCards } from '../src/game/course.ts';
import { Planner } from '../src/game/plan.ts';
import { Sim } from '../src/game/sim.ts';
import type { Difficulty, V3 } from '../src/physics/types.ts';
import { play } from '../src/physics/sim.ts';
import { diskFetcher } from './helpers.ts';

vi.mock('../src/physics/sim.ts', { spy: true });
vi.setConfig({ testTimeout: 120_000 });

const flights = () => vi.mocked(play).mock.calls.length;
const cards = await loadCards(diskFetcher);
const rest = () => Promise.resolve();
/** Only what tools/geo wrote is played. What a design says about the rules can be looked at before the next bake. */
const design = (id: string) =>
  JSON.parse(readFileSync(new URL(`../tools/geo/holes/${id}.json`, import.meta.url), 'utf8')) as HoleJson;

function sim(hole: Hole, seed: number, difficulty: Difficulty = 'standard'): Sim {
  const p = hole.json.pins[seed % hole.json.pins.length]!;
  const s = new Sim(hole, [p[0], hole.ground.height(p[0], p[1]), p[1]], difficulty);
  const w = hole.json.wind;
  s.set(
    { wind: { from: w.from, speed: (w.min + w.max) / 2, gust: w.max, seed }, tempC: 14, stimp: 10, wet: 0.3 },
    { herds: [], geysers: [], flag: true },
  );
  return s;
}
const planner = (s: Sim, at: XZ, difficulty: Difficulty = 'standard'): Planner => {
  const ball: V3 = [at[0], s.hole.ground.height(at[0], at[1]) + 0.02135, at[1]];
  return new Planner(s, ball, difficulty, (aim) => s.lie(ball, aim, 7, null, false));
};

describe.each(cards.map((c) => [c.id, c] as const))('from the tees of %s', (id, card) => {
  it('thinks in small pieces, and aims where the ball stays', async () => {
    const hole = await Hole.load(id, diskFetcher);
    for (const tee of Object.keys(card.yards) as TeeId[]) {
      const s = sim(hole, 3);
      vi.mocked(play).mockClear();
      const p = planner(s, hole.json.tees[tee]!.at);
      // Before the first picture from the ball: a phone takes 2 to 5 ms for each.
      expect(flights(), `${tee}: before the picture`).toBeLessThanOrEqual(50);
      let [most, before] = [0, flights()];
      await p.study(
        () => {
          most = Math.max(most, flights() - before);
          before = flights();
          return rest();
        },
        () => true,
        () => false,
      );
      expect(most, `${tee}: at one go`).toBeLessThanOrEqual(12);
      expect(flights(), `${tee}: in all`).toBeLessThan(420);
      // On Standard the marker stands where a stroke straight at it holds, or nearly as well as the best one does.
      const right = await p.value({ ...p.own }, p.idea.target, rest);
      const given = await p.value({ ...p.plan }, p.target, rest);
      const at = `${tee}: ${p.plan.club} to ${p.target.map(Math.round).join()}, lead ${p.lead.toFixed(0)}`;
      expect(given.stray, at).toBeLessThan(right.stray + 0.35);
      expect(right.stray, at).toBeLessThan(0.3);
    }
  });

  it.runIf(card.par === 3)('plays at the flag of a par 3, or at its safe side', async () => {
    const hole = await Hole.load(id, diskFetcher);
    for (const tee of Object.keys(card.yards) as TeeId[])
      for (let seed = 0; seed < hole.json.pins.length; seed++) {
        const p = planner(sim(hole, seed), hole.json.tees[tee]!.at).studied();
        const d = Math.hypot(p.target[0] - p.ball[0], p.target[1] - p.ball[2]);
        expect(Math.abs(d - p.toPin), `${tee}, pin ${seed}: ${p.plan.club}`).toBeLessThan(12);
      }
  });
});

describe('a ball at the bottom of a canyon', () => {
  it('is dropped up where play goes on, and not where it was struck', async () => {
    for (const [id, tee] of [
      ['golden-gate', 'white'],
      ['lower-falls', 'gold'],
    ] as const) {
      const hole = await Hole.load(id, diskFetcher);
      hole.json.canyon = design(id).canyon;
      const { below } = hole.json.canyon!;
      const s = sim(hole, 0);
      const from = hole.json.tees[tee]!.at;
      let lost = 0;
      // Off line to both sides, until some have gone down.
      for (let k = -14; k <= 14; k++) {
        const p = planner(s, from);
        const r = s.shoot(
          { ...p.own, aimDeg: p.own.aimDeg + k * 3 },
          { power: p.own.power * (0.7 + 0.02 * k), faceDeg: 0, pathDeg: 0, strikeQ: 1, tempo: 0 },
          p.ball,
          p.lie,
          k,
        );
        const f = s.relief(r);
        if (r.holed || r.end[1] > below || r.events.some((e) => e.kind === 'out')) {
          expect(f.edge ?? false).toBe(false);
          continue;
        }
        lost++;
        expect(f).toMatchObject({ penalty: 'unplayable', strokes: 1, edge: true });
        const [x, y, z] = f.next;
        expect(y, `${id}: dropped at ${x.toFixed(0)}, ${z.toFixed(0)}`).toBeGreaterThan(below);
        expect(hole.surfaceAt(x, z)).not.toBe(Surface.green);
        // From there the caddie knows a stroke that stays up.
        const next = planner(s, [x, z]).studied();
        const { stray } = await next.value({ ...next.own }, next.idea.target, rest);
        expect(stray, `${id}: ${next.own.club} from ${x.toFixed(0)}, ${z.toFixed(0)}`).toBeLessThan(0.3);
      }
      expect(lost, id).toBeGreaterThan(0);
    }
  });
});
