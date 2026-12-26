import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { HerdState, PlayLine, ShotRecord } from '../src/graph/types.ts';
import { leaning } from '../src/graph/words.ts';
import { Hole } from '../src/course/hole.ts';
import type { XZ } from '../src/course/types.ts';
import { APART, Planner } from '../src/game/plan.ts';
import { gauss, rng } from '../src/game/random.ts';
import { club, Sim } from '../src/game/sim.ts';
import { noGraph } from '../src/game/graph-null.ts';
import type { HudState } from '../src/game/view.ts';
import type { ClubId, ShotPlan, V3 } from '../src/physics/types.ts';
import { diskFetcher } from './helpers.ts';
import { newPark, PERFECT, Stand } from './stand.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const apart = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);
const heading = (from: readonly number[], to: readonly number[]) =>
  (Math.atan2(to[0]! - from[0]!, from[1]! - to[1]!) * 180) / Math.PI;
/** Metres of a full swing with this club toward a spot. */
const full = (s: Stand, id: ClubId, at: readonly number[]) => {
  const p = s.planner;
  return s.inside.sim.reachOf(
    { club: id, type: 'full', aimDeg: heading([p.ball[0], p.ball[2]], at), power: 1, shape: 0, height: 0 },
    p.ball,
    p.lie,
  );
};
const advice = (s: Stand): HudState['advice'] => (s.game as unknown as { advice: HudState['advice'] }).advice;
const herdAt = (hole: string, at: [number, number]): HerdState => ({
  id: `${hole}/bison-0`,
  species: 'bison',
  name: 'The bison',
  count: 9,
  hole,
  at,
  radius: 14,
  keep: 23,
  moved: null,
});

describe('the caddie', () => {
  let s: Stand;
  beforeAll(async () => {
    s = new Stand(await newPark());
  });

  it('puts the club it names into the hand, and aims there', async () => {
    for (const hole of ['midway', 'hayden', 'washburn', 'upper-basin'])
      for (const tee of ['red', 'white', 'blue', 'gold'] as const) {
        await s.tee(hole, { tee, seed: 2424 });
        const a = advice(s)!;
        const at = `${hole} ${tee}: ${a.line}`;
        expect(s.planner.plan.club, at).toBe(a.club);
        expect(s.planner.plan.type, at).toBe(a.type);
        expect(apart(s.planner.target, a.target), at).toBeLessThan(1);
        expect(a.line.toLowerCase(), at).toContain(club(a.club).name.toLowerCase());
      }
  });

  it('names no line of play with a club that does not get there', async () => {
    const short: string[] = [];
    let seen = 0;
    for (const hole of ['midway', 'hayden', 'mammoth', 'lamar'])
      for (const tee of ['white', 'gold'] as const) {
        await s.tee(hole, { tee, seed: 1 });
        for (const l of s.game.lines) {
          const at = l.points[1]!;
          const share = full(s, l.clubs[0]!, at) / apart([s.planner.ball[0], s.planner.ball[2]], at);
          seen++;
          if (share < 0.945) short.push(`${hole} ${tee} ${l.name}: ${share.toFixed(2)}`);
          expect(l.name.toLowerCase()).toContain(club(l.clubs[0]!).name.toLowerCase());
        }
      }
    expect(seen).toBeGreaterThan(8);
    expect(short).toEqual([]);
  });

  it('offers a choice off the tee, and every way works when it is struck well', async () => {
    const lost: string[] = [];
    for (const [hole, tees] of [
      ['upper-basin', ['red', 'white', 'blue', 'gold']],
      ['midway', ['white', 'gold']],
      ['mammoth', ['gold']],
      ['lamar', ['white']],
      ['washburn', ['white', 'blue']],
      ['hayden', ['gold']],
    ] as const)
      for (const tee of tees) {
        await s.tee(hole, { tee, seed: 1 });
        const p = s.planner;
        const open = s.game.lines.filter((l) => l.open);
        const at = `${hole} ${tee}: ${open.map((l) => l.name).join(' / ')}`;
        // Two that are really different, and what the caddie says is one of them.
        expect(
          open.some((l) => apart(l.points[1]!, open[0]!.points[1]!) > APART),
          at,
        ).toBe(true);
        expect(
          open.some((l) => apart(l.points[1]!, p.idea.target) <= APART),
          at,
        ).toBe(true);
        expect(new Set(open.map((l) => l.name)).size, at).toBe(open.length);
        for (const l of open) {
          if ((await p.appraise(l.clubs[0]!, 'full', l.points[1]!, async () => {})).lost)
            lost.push(`${hole} ${tee} ${l.name}`);
          expect(
            full(s, l.clubs[0]!, l.points[1]!) / apart([p.ball[0], p.ball[2]], l.points[1]!),
            `${at}, ${l.name}`,
          ).toBeGreaterThan(0.94);
        }
      }
    expect(lost).toEqual([]);
  });

  it('takes one club for the flag, in the words and on the map', async () => {
    let seen = 0;
    for (const hole of ['norris', 'west-thumb', 'lower-falls', 'mammoth'])
      for (const tee of ['white', 'blue'] as const) {
        await s.tee(hole, { tee, seed: 1 });
        const a = advice(s)!;
        for (const l of s.game.lines.filter((x) => x.open && apart(x.points[1]!, a.target) < 1)) {
          seen++;
          expect(l.clubs[0], `${hole} ${tee}: ${a.line} / ${l.name}`).toBe(a.club);
        }
      }
    expect(seen).toBeGreaterThan(5);
  });

  it('looks at where the ball comes down, not only at where it stops', async () => {
    // The hot spring of the first hole lies beside the landing, 30 m before the spot that the driver and the woods run on to.
    for (const [tee, seed] of [
      ['blue', 3],
      ['blue', 5],
      ['gold', 2],
    ] as const) {
      await s.tee('upper-basin', { tee, seed });
      const p = s.planner;
      const { sim } = s.inside;
      let lost = 0;
      for (const k of [0.95, 0.97, 1]) {
        for (let turn = -5; turn <= 5; turn++)
          if (
            sim.relief(
              sim.preview({ ...p.own, power: p.own.power * k, aimDeg: p.own.aimDeg + turn }, p.ball, p.lie),
            ).penalty
          )
            lost++;
      }
      // Of 33.
      expect(lost, advice(s)!.line).toBeLessThan(6);
    }
  });

  it('weighs what a miss costs: an ordinary player seldom loses the ball with the stroke it names', async () => {
    for (const hole of ['mammoth', 'washburn', 'midway', 'narrows', 'golden-gate', 'lake-butte'])
      for (const tee of ['red', 'gold'] as const) {
        await s.tee(hole, { tee, seed: 7, difficulty: 'standard' });
        const { ball, lie, idea, own } = s.planner;
        const { sim } = s.inside;
        // The planner's own stroke, or the one the graph remembered and the planner has weighed.
        const taken = idea as typeof idea & { power?: number };
        const plan: ShotPlan =
          taken.power === undefined
            ? own
            : {
                ...own,
                club: idea.club,
                type: idea.type,
                power: taken.power,
                aimDeg: heading([ball[0], ball[2]], idea.target) + idea.lead,
              };
        const r = rng(77);
        let lost = 0;
        for (let i = 0; i < 120; i++) {
          const swing = {
            power: plan.power * (1 + 0.015 * gauss(r)),
            faceDeg: 1.2 * gauss(r),
            pathDeg: 0.8 * gauss(r),
            strikeQ: 0.98,
            tempo: 0,
          };
          if (sim.relief(sim.shoot(plan, swing, ball, lie, 1000 + i)).strokes) lost++;
        }
        expect(lost / 120, `${hole} ${tee}: ${advice(s)!.line}`).toBeLessThan(0.23);
      }
  }, 120_000);

  it('stays on the safe side of a flag at the edge of the canyon', async () => {
    for (const seed of [1, 8, 9]) {
      await s.tee('lower-falls', { tee: 'white', seed });
      const p = s.planner;
      const a = advice(s)!;
      expect(a.line).toMatch(/to the safe side of the flag/);
      expect(p.plan.club, a.line).toBe(a.club);
      expect(p.odds(a.target).lost).toBeLessThan(p.odds([p.pin[0], p.pin[2]]).lost - 0.1);
      // At the flag is still there for whoever wants it.
      const [own, flag] = s.game.lines;
      expect([own!.kind, flag!.kind]).toEqual(['smart', 'bold']);
      expect(own!.expected).toBeLessThan(flag!.expected);
      expect(apart(own!.points[1]!, a.target)).toBeLessThan(1);
      expect(apart(flag!.points[1]!, [p.pin[0], p.pin[2]])).toBeLessThan(1);
    }
    // Where nothing is near the flag, straight at it.
    await s.tee('west-thumb', { tee: 'white', seed: 1 });
    expect(advice(s)!.line).toMatch(/to the flag/);
  });

  it('says where to start a line taken on the map, and on Casual aims there', async () => {
    for (const difficulty of ['standard', 'casual'] as const) {
      await s.tee('hayden', { tee: 'gold', seed: 1, difficulty, condition: 'south-wind' });
      const p = s.planner;
      const { idea } = p;
      const l = s.game.lines.find((x) => x.open && Math.abs(x.lead!) > 3)!;
      const words = s.game.takeLine(l);
      expect(p.plan.club).toBe(l.clubs[0]);
      expect(p.idea).toBe(idea);
      const end = s.inside.sim.preview(p.plan, p.ball, p.lie).end;
      const off = apart([end[0], end[2]], l.points[1]!);
      if (difficulty === 'casual') {
        expect(words).toBe('');
        expect(off).toBeLessThan(12);
      } else {
        // The arc leaves the wind out here, so the words do not give away how much it takes.
        expect(words).toMatch(/^ Start it to the (left|right) of that\.$/);
        expect(off).toBeGreaterThan(12);
      }
    }
  });

  it('leaves alone what the player has chosen, and gives it back when asked', async () => {
    await s.tee('hayden', { seed: 3 });
    const g = s.game;
    g.setClub('7i');
    void (g as unknown as { think(): void }).think();
    await s.settled();
    expect(s.planner.plan.club).toBe('7i');
    expect(advice(s)!.club).not.toBe('7i');
    g.takeAdvice();
    expect(s.planner.plan.club).toBe(advice(s)!.club);
    expect(apart(s.planner.target, advice(s)!.target)).toBeLessThan(1);
  });

  it('plays round animals, and says once that a line is closed', async () => {
    let told = 0;
    for (const hole of ['norris', 'lamar', 'hayden', 'mammoth']) {
      s.said.length = 0;
      await s.tee(hole, { seed: 1 });
      const at = s.planner.target;
      // A herd may stand in the way on arrival already.
      const before = s.words.filter((w) => / is closed: /.test(w));
      expect(before.length).toBeLessThan(2);
      told += before.length;
      // Where the graph has a herd of its own, that one walks into the line.
      s.game.herds = [{ ...(s.game.herds[0] ?? herdAt(hole, at)), at: [...at], radius: 14 }];
      s.said.length = 0;
      await s.at([s.planner.ball[0], s.planner.ball[2]]);
      expect(s.inside.sim.crowded(at)).toBe(true);
      expect(s.inside.sim.crowded(s.planner.target), hole).toBe(false);
      expect(s.inside.sim.crowded(advice(s)!.target), hole).toBe(false);
      const closed = s.words.filter((w) => / is closed: /.test(w));
      expect(closed.length).toBeLessThan(2);
      told += closed.length;
      for (const w of [...before, ...closed]) expect(w).toMatch(/^The \S.* is closed: the .*\.$/);
      await s.at([s.planner.ball[0], s.planner.ball[2]]);
      expect(s.words.filter((w) => / is closed: /.test(w))).toHaveLength(closed.length);
    }
    expect(told).toBeGreaterThan(1);
  });

  /** What the caddie plays from `from` on a calm day, with a ranger's cabin standing at `at`. */
  const past = (hole: Hole, pin: XZ, from: XZ, at?: XZ) => {
    if (at) {
      const [x, z] = at;
      hole.json.buildings.push({
        name: null,
        poly: [
          [x - 4, z - 4],
          [x + 4, z - 4],
          [x + 4, z + 4],
          [x - 4, z + 4],
        ],
        height: 4,
      });
    }
    const sim = new Sim(hole, [pin[0], hole.ground.height(pin[0], pin[1]), pin[1]], 'standard');
    const calm = { from: 0, speed: 0, gust: 0, seed: 1 };
    sim.set({ wind: calm, tempC: 15, stimp: 10, wet: 0.3 }, { herds: [], geysers: [], flag: true });
    const ball: V3 = [from[0], hole.ground.height(...from), from[1]];
    const p = new Planner(sim, ball, 'standard', (aim) => sim.lie(ball, aim, 1, null, false)).studied();
    const end = sim.preview(p.own, ball, p.lie).end;
    return { sim, p, end: [end[0], end[2]] as XZ };
  };
  const toward = (a: XZ, b: XZ, m: number): XZ => {
    const k = m / apart(a, b);
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  };

  it('sends nobody into a house that stands in the way', async () => {
    const hole = await Hole.load('lamar', diskFetcher);
    const [x, z] = hole.json.pins[0]!;
    const pin: XZ = [x, z];
    const from = toward(pin, hole.json.path.at(-2)!, 130);
    const { p, end } = past(hole, pin, from, toward(from, pin, 12));
    expect(apart(end, pin), p.own.club).toBeLessThan(65);
    expect(apart(end, p.idea.target), p.own.club).toBeLessThan(25);
  });

  it('leaves no ball behind a house', async () => {
    const hole = await Hole.load('lamar', diskFetcher);
    const [x, z] = hole.json.pins[0]!;
    const pin: XZ = [x, z];
    const from = toward(pin, hole.json.path.at(-2)!, 400);
    const { end } = past(hole, pin, from);
    const cabin = toward(end, pin, 14);
    const { sim, end: now, p } = past(hole, pin, from, cabin);
    expect(sim.shut(end, pin)).toBe(true);
    expect(sim.shut(now, pin), `${p.own.club} to ${now}`).toBe(false);
    expect(apart(now, pin)).toBeLessThan(apart(end, pin) + 40);
  });

  it('tells nobody to aim at a spot that is out of reach', async () => {
    const alone = new Stand();
    for (const hole of ['hayden', 'lamar', 'washburn']) {
      await alone.tee(hole, { tee: 'gold', seed: 5 });
      const a = advice(alone)!;
      expect(
        full(alone, a.club, a.target) / apart([alone.planner.ball[0], alone.planner.ball[2]], a.target),
        `${hole} ${a.line}`,
      ).toBeGreaterThan(0.97);
    }
  });

  it('has a line to offer from far off the course too', async () => {
    await s.tee('upper-basin', { seed: 1 });
    for (const p of [
      [-19.5, -240.9],
      [-60, -200],
      [20, -260],
    ] as const) {
      await s.at([...p]);
      expect(
        s.game.lines.filter((l) => l.open),
        p.join(),
      ).not.toHaveLength(0);
    }
  });

  it('keeps one of two lines that turn out to be the same', async () => {
    await s.tee('lamar', { seed: 1 });
    const g = s.game as unknown as { playable(p: unknown, l: PlayLine[]): Promise<PlayLine[]> };
    const l = s.game.lines[0]!;
    const twin: PlayLine = { ...l, id: 'twin', name: l.name.replace(/^\S+/, 'Lob wedge'), clubs: ['lw'] };
    // The planner may have added a line of its own: that one goes somewhere else.
    expect(
      (await g.playable(s.planner, [l, twin])).filter((x) => x.id === l.id || x.id === 'twin'),
    ).toHaveLength(1);
  });
});

describe('what is remembered of a stroke', () => {
  /** Notes what the graph is told. */
  const listener = () => {
    const told: ShotRecord[] = [];
    const s = new Stand({
      ...noGraph,
      ready: true,
      shot: async (r) => (told.push(r), { id: '', found: [], herdsMoved: [] }),
    });
    return { s, told };
  };

  it('is no lean when the swings were straight, whatever slope and wind did', async () => {
    let bent = 0;
    for (const hole of ['lamar', 'hayden', 'upper-basin', 'norris', 'lower-falls']) {
      const { s, told } = listener();
      const ends: number[] = [];
      for (const seed of [101, 202, 303, 404, 505, 606]) {
        await s.tee(hole, { seed });
        s.game.hit({ ...PERFECT, power: s.planner.plan.power });
        await s.until(() => told.length > ends.length);
        const { aimDeg } = s.planner.plan;
        const [r, a] = [told.at(-1)!.result, (aimDeg * Math.PI) / 180];
        ends.push((r.end[0] - r.start[0]) * Math.cos(a) + (r.end[2] - r.start[2]) * Math.sin(a));
      }
      const mean = (x: number[]) => x.reduce((p, q) => p + q, 0) / x.length;
      const carry = mean(told.map((t) => t.result.carry));
      expect(leaning(mean(told.map((t) => t.result.side)), carry), hole).toBeNull();
      if (leaning(mean(ends), carry)) bent++;
    }
    // The ground and the wind of these holes would have been taken for a habit.
    expect(bent).toBeGreaterThan(2);
  });

  it("is a lean when it was the player's hands", async () => {
    const { s, told } = listener();
    await s.tee('norris', { seed: 5 });
    s.game.hit({ ...PERFECT, power: s.planner.plan.power, faceDeg: 5 });
    await s.until(() => told.length > 0);
    expect(leaning(told[0]!.result.side, told[0]!.result.carry)).toMatch(/right/);
  });
});
