import { describe, expect, it, vi } from 'vitest';
import { Surface } from '../src/course/surfaces.ts';
import type { GeyserClock } from '../src/game/geysers.ts';
import { rollPace } from '../src/game/game.ts';
import { noGraph } from '../src/game/graph-null.ts';
import { rule } from '../src/game/rules.ts';
import type { HudState } from '../src/game/view.ts';
import type { CausalStep, GraphApi, HerdState } from '../src/graph/types.ts';
import { CLUBS } from '../src/physics/clubs.ts';
import type { ShotResult, V3 } from '../src/physics/types.ts';
import { newPark, PERFECT, Stand } from './stand.ts';

vi.setConfig({ testTimeout: 60_000 });

const graph = (o: Partial<GraphApi>): GraphApi => ({ ...noGraph, ready: true, ...o });
const advice = (s: Stand): HudState['advice'] => (s.game as unknown as { advice: HudState['advice'] }).advice;
const herd = (id: string, at: [number, number]): HerdState => ({
  id,
  species: 'elk',
  name: 'The elk',
  count: 5,
  hole: 'x',
  at,
  radius: 12,
  keep: 23,
  moved: null,
});

describe('waiting and dropping', () => {
  it('lets the clock run and the wind drift, not draw again', async () => {
    const s = new Stand();
    await s.tee('hayden', { seed: 9 });
    const { wind } = s.inside;
    const clock = s.game.round!.clock;
    await Promise.all([s.game.wait('five'), s.until(() => s.game.round!.clock > clock + 200)]);
    expect(Math.abs(s.inside.wind.speed / wind.speed - 1)).toBeLessThan(0.2);
    expect(s.inside.wind.speed).not.toBe(wind.speed);
    expect(s.words.at(-1)).toMatch(/later/);
  });

  it('meets every stroke with a gust of its own, and the same ones when the round is played again', async () => {
    const s = new Stand();
    // The first shot of the hole, asked for again after each stroke: only the gusts can make it another.
    const round = async () => {
      await s.tee('lamar', { seed: 10, condition: 'south-wind' });
      const { ball, lie, plan } = s.planner;
      const first = { ...plan };
      const sides: number[] = [];
      for (let i = 0; i < 3; i++) {
        if (i) await s.play();
        (s.game as unknown as { setEnv(): void }).setEnv();
        sides.push(s.inside.sim.shoot(first, { ...PERFECT, power: first.power }, ball, lie, 7).side);
      }
      return sides;
    };
    const sides = await round();
    expect(Math.max(...sides) - Math.min(...sides)).toBeGreaterThan(1);
    expect(await round()).toEqual(sides);
  });

  it('takes one at a time, and no swing in between', async () => {
    const s = new Stand();
    await s.tee('hayden', { seed: 9 });
    const g = s.game;
    const clock = g.round!.clock;
    const both = Promise.all([g.wait('five'), g.wait('five')]);
    g.drop();
    g.backswing(0.5);
    expect(g.stage).toBe('aim');
    expect(g.hit({ ...PERFECT })).toBe(false);
    expect(g.round!.phase).toBe('address');
    await Promise.all([both, s.until(() => g.round!.clock > clock + 200)]);
    await s.until(() => s.words.some((w) => /later/.test(w)));
    expect(g.round!.clock - clock).toBeLessThan(400);
    expect(g.round!.scores[0]!.strokes).toBe(0);
    // And all of it works again.
    expect(g.hit({ ...PERFECT })).toBe(true);
  });
});

describe('an eruption', () => {
  const chain: CausalStep[] = [
    { text: 'a', ref: { label: 'Feature', id: 'a' }, rel: 'because' },
    { text: 'b', ref: { label: 'Feature', id: 'b' }, rel: null },
  ];
  const watched = async (why: GraphApi['why']) => {
    const s = new Stand(graph({ why }));
    await s.tee('upper-basin', { seed: 4 });
    const up = () => s.said.find((e) => e.type === 'say' && / is going up\.$/.test(e.text));
    await s.until(() => {
      if (s.game.stage === 'aim' && !up())
        s.game.round = { ...s.game.round!, clock: s.game.round!.clock + 5 };
      return !!up();
    }, 120);
    return up() as { ref?: unknown };
  };
  it('offers "Why?" when the graph has an answer', async () => {
    expect((await watched(async () => chain)).ref).toMatchObject({ label: 'Feature' });
  });
  it('and leaves it out when there is none', async () => {
    expect((await watched(async () => [])).ref).toBeNull();
  });
  it("puts the sign of the big one on the strip, with the graph's words", async () => {
    const text = "Beehive's Indicator is running. Beehive follows a few minutes later.";
    const forecasts: GraphApi['forecasts'] = async () => [
      {
        geyser: 'beehive',
        name: 'Beehive',
        hole: 'upper-basin',
        next: null,
        window: null,
        text: '',
        signs: [{ geyser: 'beehives-indicator', name: '', text }],
        ref: { label: 'Feature', id: 'beehive' },
      },
    ];
    const s = new Stand(graph({ forecasts }));
    await s.tee('upper-basin', { seed: 4 });
    const clock = (s.game as unknown as { geysers: { erupting(t: number): { id: string }[] } }).geysers;
    let t = s.game.round!.clock;
    while (!clock.erupting(t).some((g) => g.id === 'beehives-indicator')) t += 20;
    s.game.round = { ...s.game.round!, clock: t };
    s.game.step(1 / 60);
    await s.settled();
    await s.until(() => s.game.hud.geyser?.text === text, 3);
    expect(s.game.hud.geyser).toMatchObject({ state: 'preplay', wait: 'Wait for it' });
  });
});

describe('a full swing', () => {
  it('comes with what the caddie remembers of the club that goes into the hand', async () => {
    const memory: Record<string, string> = {};
    for (const c of CLUBS) memory[c.id] = `Your last three from here flew ${c.id}.`;
    const told: [string, string | null][] = [];
    const s = new Stand(
      graph({
        // A seven-iron does not get there: the game looks for the club that does.
        advise: async ({ hole, at }) => {
          const { pins } = s.game.hole!.json;
          expect(hole).toBe('midway');
          const [dx, dz] = [pins[0]![0] - at[0], pins[0]![1] - at[2]];
          const f = 230 / Math.hypot(dx, dz);
          return {
            club: '7i',
            type: 'full',
            target: [at[0] + dx * f, at[2] + dz * f],
            line: '7-iron. 250 yards to the fairway. Your last three from here flew 160, a little left.',
            evidence: [],
            memory,
            ref: { label: 'Advice', id: 'a1' },
          };
        },
        amend: (_, line, other) => void told.push([line, other]),
      }),
    );
    await s.tee('midway', { seed: 2 });
    await s.settled();
    const a = advice(s)!;
    expect(a.club).not.toBe('7i');
    expect(a.line).toContain(` ${memory[a.club]}`);
    expect(a.line.match(/Your last/g)).toHaveLength(1);
    expect(told.at(-1)).toEqual([a.line, a.club]);
  });
});

describe('a long way down', () => {
  it('is shown as it is at first, then faster, and nobody waits half a minute for a ball in a canyon', () => {
    // A 3-wood off the ridge at Washburn: down after 7.4 seconds, at rest after 43.
    const [land, rest] = [7.4, 43.3];
    let [t, seconds] = [0, 0];
    for (; t < rest; seconds += 1 / 60) t += rollPace(t - land) / 60;
    expect(seconds).toBeLessThan(22);
    expect([-1, 0, 4.9].map(rollPace)).toEqual([1, 1, 1]);
    for (let u = 0; u < 60; u++) expect(rollPace(u + 1)).toBeGreaterThanOrEqual(rollPace(u));
  });
});

describe('a vent that splashes', () => {
  it('stops when the clock says so, also after a wait past the whole eruption and in a new round', async () => {
    const s = new Stand();
    const splashing = new Map<string, boolean>();
    const geysers = { setPower: () => {}, setPreplay: (id: string, on: boolean) => splashing.set(id, on) };
    (s.game as unknown as { cast: { ask: unknown } }).cast.ask = (part: string, f: (a: unknown) => unknown) =>
      part === 'geysers' && f(geysers);
    await s.tee('upper-basin', { seed: 4 });
    const { geysers: clock } = s.game as unknown as { geysers: GeyserClock };
    const id = 'old-faithful';
    const splash = () => {
      let t = s.game.round!.clock;
      while (!clock.erupting(t).some((g) => g.id === id)) t++;
      s.game.round = { ...s.game.round!, clock: t - 5 };
      s.game.step(1 / 60);
    };
    splash();
    expect(splashing.get(id)).toBe(true);
    await Promise.all([s.game.wait('five'), s.until(() => s.words.some((w) => /later/.test(w)))]);
    const t = s.game.round!.clock;
    expect([clock.power(id, t), clock.preplay(id, t)]).toEqual([0, false]);
    expect(splashing.get(id)).toBe(false);

    splashing.set(id, true);
    await s.tee('upper-basin', { seed: 5 });
    expect(splashing.get(id)).toBe(
      (s.game as unknown as { geysers: GeyserClock }).geysers.preplay(id, s.game.round!.clock),
    );
  });
});

describe('a putt', () => {
  const green = async (s: Stand, difficulty: 'casual' | 'pro' = 'casual') => {
    await s.tee('norris', { seed: 2, difficulty });
    const [x, , z] = s.inside.pin;
    const hole = s.game.hole!;
    const at = [
      [6, 0],
      [0, 6],
      [-6, 0],
      [0, -6],
    ]
      .map(([a, b]) => [x + a!, z + b!] as [number, number])
      .find((p) => hole.surfaceAt(...p) === Surface.green)!;
    await s.at(at);
  };
  const memory = 'Your last four from about here finished 3 feet short.';
  const told: string[] = [];
  const wise = graph({
    advise: async () => ({
      club: 'pt',
      type: 'putt',
      target: [0, 0],
      line: `20 feet. ${memory}`,
      evidence: [
        { shot: 'a', round: 'r', club: 'pt', carry: 0, side: 0, surface: Surface.green, when: 'today' },
      ],
      ref: { label: 'Advice', id: 'a1' },
    }),
    amend: (_, line) => void told.push(line),
  });

  it('comes with what the caddie remembers of such putts', async () => {
    const s = new Stand(wise);
    await green(s);
    const a = advice(s)!;
    expect(a.line).toMatch(/^(Straight in|Aim )/);
    expect(a.line.endsWith(` ${memory}`)).toBe(true);
    expect(a.ref).toEqual({ label: 'Advice', id: 'a1' });
    // "Why?" quotes what was said.
    expect(told.at(-1)).toBe(a.line);
    // Two lines on a phone.
    expect(a.line.length).toBeLessThan(100);
  });

  it('gets no hint where the player asked for none', async () => {
    const s = new Stand(wise);
    await green(s, 'pro');
    expect(advice(s)).toBeNull();
  });

  it('breaks "a cup", never "1 cups"', async () => {
    const s = new Stand();
    await green(s);
    const p = s.planner;
    const straight = (Math.atan2(s.inside.pin[0] - p.ball[0], p.ball[2] - s.inside.pin[2]) * 180) / Math.PI;
    const said: string[] = [];
    for (let cups = 0; cups < 8; cups += 0.1) {
      Object.assign(p, {
        read: { ...p.read!, aimDeg: straight + (Math.atan((cups * 0.108) / p.toPin) * 180) / Math.PI },
      });
      said.push((s.game as unknown as { plainAdvice(p: unknown): { line: string } }).plainAdvice(p).line);
    }
    expect(said.some((l) => l.startsWith('Aim a cup right'))).toBe(true);
    expect(said.some((l) => l.startsWith('Aim 2 cups right'))).toBe(true);
    expect(said.filter((l) => /\b1 cups|\b0 cups/.test(l))).toEqual([]);
  });
});

describe('animals and buildings', () => {
  it('sends away the herd that was hit, and leaves the others where they are', async () => {
    const s = new Stand();
    await s.tee('hayden', { seed: 1 });
    const g = s.game as unknown as { herds: HerdState[]; happen(e: unknown, r: ShotResult): void };
    g.herds = [herd('near', [0, 0]), herd('far', [300, 0])];
    g.happen({ t: 1, kind: 'herd', at: [5, 0, 5], ref: 'near' }, {} as ShotResult);
    expect(g.herds[0]!.at).not.toEqual([0, 0]);
    expect(g.herds[1]!.at).toEqual([300, 0]);
  });

  it('is in the way of the next stroke where the herd is seen, not where it was thought to go', async () => {
    // Where the herd stands comes from the seed and the whole course, and what is in between can hold up the ball. So a
    // few rounds are tried until a stroke has met one.
    for (let seed = 1; ; seed++) {
      expect(seed, 'no stroke at a herd has met it').toBeLessThan(6);
      // The engine works in a thread of its own: its answer comes when the player is at the ball already.
      const park = await newPark();
      const shot: GraphApi['shot'] = async (r) => {
        const a = await park.shot(r);
        await new Promise((done) => setTimeout(done, 200));
        return a;
      };
      const s = new Stand(
        new Proxy(park, {
          get: (t, k) =>
            k === 'shot'
              ? shot
              : typeof Reflect.get(t, k) === 'function'
                ? (Reflect.get(t, k) as () => unknown).bind(t)
                : Reflect.get(t, k),
        }),
      );
      await s.tee('hayden', { seed, difficulty: 'standard' });
      const g = s.game;
      const herd = g.herds[0]!;
      const [x, z] = [g.round!.ball[0] - herd.at[0], g.round!.ball[2] - herd.at[1]];
      const far = (herd.radius + 90) / Math.hypot(x, z);
      await s.at([herd.at[0] + x * far, herd.at[1] + z * far]);
      g.aimAt(herd.at);
      await s.play();
      if (!s.said.some((e) => e.type === 'ruling' && e.ruling.herd === herd.id)) continue;
      const seen = g.herds.map((h) => [h.id, h.at]);
      expect(seen).not.toContainEqual([herd.id, herd.at]);
      const { herds } = s.inside.sim as unknown as { herds: typeof g.herds };
      expect(herds.map((h) => [h.id, h.at])).toEqual(seen);
      return;
    }
  });

  it('names what the ball stopped by as it was when the ruling was made', () => {
    const end: V3 = [0, 0, 0];
    const free = { penalty: null, strokes: 0 as const, free: true, next: [9, 0, 0] as V3 };
    const turf = () => Surface.fairway;
    const [then, now] = [herd('a', [10, 0]), herd('a', [200, 0])];
    // The elk have walked on by the time the player is told.
    expect(rule({ ...free, herds: [then] }, end, Surface.rough, [now], turf)).toMatchObject({
      kind: 'room',
      herd: 'a',
    });
    expect(rule({ ...free, beside: 'Liberty Cap' }, end, Surface.rough, [], turf)!.text).toContain(
      'by Liberty Cap',
    );
    expect(rule(free, end, Surface.rough, [], turf)!.text).not.toContain('building');
    expect(rule(free, end, Surface.paved, [], turf)!.text).toContain('by the road');
  });
});
