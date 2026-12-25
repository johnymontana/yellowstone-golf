/** Play every hole with the caddie's own suggestions: nobody may get stuck, and the plan must be a sane one. */
import { describe, expect, it } from 'vitest';
import type { HoleCard } from '../src/game/state.ts';
import { Hole } from '../src/course/hole.ts';
import { isThermal, isWater } from '../src/course/surfaces.ts';
import type { TeeId } from '../src/course/types.ts';
import { loadCards } from '../src/game/course.ts';
import { Planner } from '../src/game/plan.ts';
import { rule } from '../src/game/rules.ts';
import { Sim } from '../src/game/sim.ts';
import * as S from '../src/game/state.ts';
import type { ShotResult, V3 } from '../src/physics/types.ts';
import { diskFetcher } from './helpers.ts';

const cards: HoleCard[] = await loadCards(diskFetcher);

interface Log {
  strokes: number;
  penalties: number;
  pickedUp: boolean;
  notes: string[];
}

/** One hole, struck cleanly every time; `miss` adds an ordinary player's error in degrees. */
function play(hole: Hole, card: HoleCard, tee: TeeId, seed: number, miss = 0): Log {
  const p = hole.json.pins[seed % hole.json.pins.length]!;
  const pin: V3 = [p[0], hole.ground.height(p[0], p[1]), p[1]];
  const sim = new Sim(hole, pin, 'standard');
  const w = hole.json.wind;
  sim.set(
    { wind: { from: w.from, speed: (w.min + w.max) / 2, gust: w.max, seed }, tempC: 14, stimp: 10, wet: 0.3 },
    { herds: [], geysers: [], flag: true },
  );
  let r = S.startRound(
    { mode: 'hole', holes: [card.id], tee, difficulty: 'standard', seed },
    { [card.id]: card.par },
    null,
  );
  const t = hole.json.tees[S.teeFor(card, tee)]!;
  r = S.address(S.teeUp(r, [t.at[0], hole.ground.height(...t.at), t.at[1]]));
  const at = (x: number, z: number) => hole.surfaceAt(x, z);
  const notes: string[] = [];
  let last: ShotResult | null = null;
  for (let i = 0; i < 40 && r.phase === 'address'; i++) {
    const plan = new Planner(sim, r.ball, 'standard', (aim) =>
      sim.lie(r.ball, aim, seed * 100 + i, last, false),
    ).studied();
    plan.update(true);
    if (plan.lie.blocked) {
      r = S.takeDrop(r, rule(sim.unplayable(r.ball, last?.start ?? r.ball), r.ball, r.surface, [], at)!);
      notes.push('drop');
      // The stroke it costs may be the last one allowed.
      if (r.phase !== 'holed') r = S.address(r);
      continue;
    }
    if (!plan.onGreen) {
      const s = at(...plan.target);
      expect(isThermal(s) || isWater(s), `${card.id}: aims at bad ground`).toBe(false);
      // The preview shows where slope and wind take the ball; a player turns until it lands right.
      if (!plan.led) plan.plan.aimDeg += plan.lead;
    } else if (plan.read) {
      plan.plan.aimDeg = plan.read.aimDeg;
      plan.plan.power = Math.min(1, (plan.read.power * plan.read.puttRange) / plan.plan.puttRange!);
    }
    const putt = plan.putting;
    r = S.strike(r, putt);
    const out = sim.shoot(
      plan.plan,
      {
        power: plan.plan.power,
        faceDeg: miss * Math.sin(seed * 7 + i * 2.3),
        pathDeg: miss * 0.6 * Math.cos(seed * 3 + i),
        strikeQ: 0.97,
        tempo: 0,
      },
      r.ball,
      plan.lie,
      seed * 1000 + i,
    );
    notes.push(
      `${plan.plan.club}/${plan.plan.type} ${Math.round(plan.toPin)}m ${plan.lie.label} (${Math.round(out.start[1])} m up, aim ${Math.round(Math.hypot(plan.target[0] - out.start[0], plan.target[1] - out.start[2]))}) -> ${out.penalty ?? out.endSurface} ${Math.round(out.total)}m, ${Math.round(out.end[1])} up`,
    );
    last = out;
    r = S.settle(r, {
      holed: out.holed,
      end: out.end,
      endSurface: out.endSurface,
      ruling: rule(sim.relief(out), out.end, out.endSurface, [], at),
    });
    if (r.phase !== 'holed') r = S.address(r);
  }
  const s = r.scores[0]!;
  return { strokes: s.strokes, penalties: s.penalties, pickedUp: s.pickedUp, notes };
}

describe.each(cards.map((c) => [c.id, c] as const))('%s', (id, card) => {
  it('can be played by its own caddie', async () => {
    const hole = await Hole.load(id, diskFetcher);
    const tees = Object.keys(card.yards) as TeeId[];
    const clean = tees.map((t, i) => play(hole, card, t, i + 1));
    const loose = [1, 2, 3].map((s) => play(hole, card, 'white', s + 10, 1.6));
    const say = (l: Log[]) =>
      l.map((x) => `${x.strokes} (${x.penalties} pen): ${x.notes.join('; ')}`).join('\n');
    if (process.env.PLAY_LOG)
      console.log(`${id}, par ${card.par}\nclean\n${say(clean)}\nloose\n${say(loose)}`);
    // A mountain top may beat a clean striker once, not as a rule.
    expect(clean.filter((c) => c.pickedUp).length, say(clean)).toBeLessThanOrEqual(1);
    const mean = clean.reduce((n, c) => n + c.strokes, 0) / clean.length;
    expect(mean, say(clean)).toBeLessThanOrEqual(card.par + 1.5);
  }, 60_000);
});
