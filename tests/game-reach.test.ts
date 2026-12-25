/** The mark on the swing gauge: it stays where it is when a club or an aim is touched and put back, and a swing to it gets there. */
import { describe, expect, it } from 'vitest';
import { Hole } from '../src/course/hole.ts';
import type { TeeId } from '../src/course/types.ts';
import { loadCards } from '../src/game/course.ts';
import { Planner } from '../src/game/plan.ts';
import { hash } from '../src/game/random.ts';
import { Sim } from '../src/game/sim.ts';
import type { V3 } from '../src/physics/types.ts';
import { diskFetcher } from './helpers.ts';

const cards = await loadCards(diskFetcher);
const SEEDS = [77, 23757];

/** A tee shot as the game sets it up. */
function tee(hole: Hole, name: TeeId, seed: number): { sim: Sim; p: Planner } {
  const j = hole.json;
  const pin = j.pins[hash(`${seed}/${j.id}`) % j.pins.length]!;
  const sim = new Sim(hole, [pin[0], hole.ground.height(pin[0], pin[1]), pin[1]], 'standard');
  const w = j.wind;
  sim.set(
    {
      wind: {
        from: w.from + (seed % 40) - 20,
        speed: w.min + ((w.max - w.min) * (seed % 7)) / 7,
        gust: w.max,
        seed,
      },
      tempC: 14,
      stimp: 10,
      wet: 0.35,
    },
    { herds: [], geysers: [], flag: true },
  );
  const t = j.tees[name]!.at;
  const ball: V3 = [t[0], hole.ground.height(t[0], t[1]), t[1]];
  const p = new Planner(sim, ball, 'standard', (aim) => sim.lie(ball, aim, seed, null, false)).studied();
  p.update(true);
  return { sim, p };
}

const away = (a: V3, b: readonly number[]): number => Math.hypot(b[0]! - a[0], b[b.length - 1]! - a[2]);

describe('the power mark', () => {
  it('stays put when the club or the aim is touched, and tells the truth', async () => {
    let cases = 0;
    const moved: string[] = [];
    const wrong: string[] = [];
    for (const c of cards) {
      const hole = await Hole.load(c.id, diskFetcher);
      // One of the winds at each tee, turn about: with 18 holes both would be a minute's work.
      for (const [i, t] of (Object.keys(c.yards) as TeeId[]).entries()) {
        const seed = SEEDS[(i + c.number) % SEEDS.length]!;
        const { p } = tee(hole, t, seed);
        const { club, type, power } = p.plan;
        const check = (what: string) => {
          p.update(true);
          cases++;
          const tag = `${c.id} ${t} ${seed} ${what}: ${club} ${power.toFixed(3)} to ${p.plan.power.toFixed(3)}`;
          if (Math.abs(p.plan.power - power) > 0.05) moved.push(tag);
          // In a wood or against a wall the preview shows what is in the way.
          const r = p.preview!;
          if (r.events.some((e) => e.kind === 'canopy' || e.kind === 'trunk' || e.kind === 'building'))
            return;
          const mark = Math.min(away(p.ball, p.target), p.reach);
          const miss = Math.min(
            Math.abs(away(p.ball, r.end) - mark),
            Math.abs(away(p.ball, r.events[0]!.at) - mark),
          );
          if (miss > 25) wrong.push(`${tag}, ${miss.toFixed(0)} m from the mark`);
        };
        p.step(1);
        p.step(-1);
        p.setClub(club, type);
        check('club forward and back');
        p.nudge(1, 0);
        check('aim 1 right');
        p.nudge(-2, 0);
        check('aim 1 left');
      }
    }
    // Where a ledge or a hard road stands in the way, one degree can really ask for another swing.
    expect(moved.length, moved.join('\n')).toBeLessThanOrEqual(cases * 0.05);
    expect(wrong.length, wrong.join('\n')).toBeLessThanOrEqual(cases * 0.01);
  }, 120_000);

  it('does not count the fall into the canyon at Red Rock', async () => {
    const hole = await Hole.load('lower-falls', diskFetcher);
    for (const t of ['gold', 'blue', 'white', 'red'] as const)
      for (const seed of [1, 2424, 15838, 23757]) {
        const { p, sim } = tee(hole, t, seed);
        for (const turn of [0, 1, -1]) {
          p.nudge(turn, 0);
          p.update(true);
          const tag = `${t} ${seed} ${turn}`;
          // One club more and an easy swing is an answer here, a tap over the edge is none.
          expect(p.plan.power, tag).toBeGreaterThan(0.5);
          expect(away(p.ball, p.preview!.end), tag).toBeLessThan(p.toPin + 25);
          expect(p.preview!.end[1], tag).toBeGreaterThan(p.pin[1] - 25);
          // Labels rise with the pull, and the target's own stands where it belongs among them.
          const g = p.scale('yards', 'standard');
          const row = [
            ...g.marks.map((m) => ({ at: m.at, d: Number(m.label) })),
            { at: g.target!, d: parseInt(g.targetLabel) },
          ].sort((a, b) => a.at - b.at);
          for (let i = 1; i < row.length; i++)
            expect(row[i]!.d, `${tag}: ${JSON.stringify(row)}`).toBeGreaterThanOrEqual(row[i - 1]!.d - 1);
        }
        // The number beside a club: what it carries on the level, and what the drop to the green adds. Never the river.
        for (const id of ['pw', 'gw', 'sw'] as const) {
          p.setClub(id);
          expect(p.reach, `${t} ${seed} ${id}`).toBeLessThan(sim.carry(id) * 1.6);
        }
      }
  }, 60_000);
});
