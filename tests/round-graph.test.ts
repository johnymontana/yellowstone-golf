/** The graph comes late, fails, or loses its past: what was played reaches it all the same, once and in order. */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Content } from '../src/graph/content.ts';
import type { Park } from '../src/graph/park.ts';
import type { GraphApi, HerdState, RoundSetup } from '../src/graph/types.ts';
import { Diary } from '../src/game/diary.ts';
import { forgetRecords } from '../src/game/records.ts';
import { parkOf } from '../tools/graph/golfer.ts';
import { freshDevice, visit, type Visit } from './headless.ts';
import { graphs } from './headless-modules.ts';

vi.mock('../src/game/modules.ts', async (real) => (await import('./headless-modules.ts')).modules(real));
vi.setConfig({ testTimeout: 40_000 });

const wasm = readFileSync(new URL('../node_modules/@relate/relate-wasm/relate_bg.wasm', import.meta.url));
const content = JSON.parse(
  readFileSync(new URL('../public/graph/content.json', import.meta.url), 'utf8'),
) as Content;
const setup = (mode: RoundSetup['mode'], holes: string[], seed = 5): RoundSetup => ({
  mode,
  holes,
  tee: 'white',
  difficulty: 'standard',
  seed,
});

const online: (() => void)[] = [];
beforeEach(() => {
  freshDevice();
  online.length = 0;
  vi.stubGlobal(
    'addEventListener',
    (type: string, f: () => void) => void (type === 'online' && online.push(f)),
  );
});

/** The real graph, whose content arrives when the test says so. */
function late(): { park: Park; arrive: () => void } {
  let arrive = () => {};
  const waits = new Promise<Content>((r) => (arrive = () => r(content)));
  const park = parkOf(content, wasm, { content: () => waits });
  graphs.make = () => park;
  return { park, arrive };
}
const now = (): Park => {
  const park = parkOf(content, wasm);
  graphs.make = () => park;
  return park;
};
const ask = async (p: Park, q: string) => {
  const a = await p.cypher(q);
  expect(a.error).toBeNull();
  return a.rows;
};
const strokes = (p: Park) =>
  ask(p, 'MATCH (r:Round)-[:HAS_SHOT]->(s:Shot) RETURN s.hole AS hole, s.k AS k ORDER BY s.seq');
const flush = () => new Promise((r) => setTimeout(r, 0));

/** To the card, a few strokes and then into the pocket. */
function playHole(v: Visit, n = 2): void {
  v.settle();
  for (let i = 0; i < n && v.game.stage === 'aim'; i++) v.stroke(0.6);
  if (v.game.stage === 'aim') v.game.pickUp();
}
/** What the graph should know of the strokes on a hole. */
const told = (v: Visit, hole: string) =>
  Array.from({ length: v.hits[hole]! }, (_, i) => ({ hole, k: i + 1 }));

/** A graph that writes down what it is told. */
function scribe(o: Partial<GraphApi> = {}): { told: unknown[][]; api: GraphApi } {
  const told: unknown[][] = [];
  const say =
    <T>(name: string, answer: T) =>
    (...a: unknown[]) => (told.push([name, ...a]), Promise.resolve(answer));
  const api = {
    ready: true,
    storage: 'memory',
    tab: 'mine',
    boot: async () => true,
    startRound: say('startRound', 'r1'),
    arrive: say('arrive', { known: true, herds: [], forecasts: [], traces: [] }),
    eruption: say('eruption', undefined),
    see: say('see', []),
    shot: say('shot', { id: 's', found: [], herdsMoved: [] }),
    finishHole: say('finishHole', undefined),
    finishRound: say('finishRound', null),
    advise: async () => null,
    lines: async () => [],
    roads: async () => [],
    why: async () => [],
    journal: async () => [],
    best: async () => null,
    ...o,
  } as unknown as GraphApi;
  graphs.make = () => api;
  return { told, api };
}

describe('a graph that comes late', () => {
  it('hears of a whole round that was over before it came', async () => {
    const { park, arrive } = late();
    const v = await visit();
    const boot = v.game.bootGraph();
    expect(v.game.graphState).toBe('loading');
    await v.game.begin(setup('hole', ['norris']));
    playHole(v);
    await v.next();
    expect(v.last('finished')).toBeTruthy();
    v.game.leave();
    arrive();
    await boot;
    expect(v.game.graphState).toBe('ready');
    expect(park.trouble).toBeNull();
    expect(await strokes(park)).toEqual(told(v, 'norris'));
    expect(await ask(park, 'MATCH (r:Round) RETURN r.done AS done, r.mode AS mode')).toEqual([
      { done: true, mode: 'hole' },
    ]);
    expect(await ask(park, 'MATCH (:Round)-[:HAS_CARD]->(c:Card) RETURN c.hole AS hole')).toEqual([
      { hole: 'norris' },
    ]);
  });

  it('counts the strokes of every hole on their own, and goes on with the round in play', async () => {
    const { park, arrive } = late();
    const v = await visit();
    const boot = v.game.bootGraph();
    await v.game.begin(setup('loop', ['norris', 'west-thumb', 'midway']));
    playHole(v);
    await v.next('west-thumb');
    v.settle();
    v.stroke(0.6);
    arrive();
    await boot;
    v.stroke(0.4);
    await park.journal();
    expect(v.hits['west-thumb']).toBe(2);
    expect(await strokes(park)).toEqual([...told(v, 'norris'), ...told(v, 'west-thumb')]);
    expect(park.trouble).toBeNull();
    expect(await ask(park, 'MATCH (r:Round) RETURN count(r) AS n')).toEqual([{ n: 1 }]);
    // The caddie speaks at once, without a new stroke.
    expect(v.game.hud.advice).toBeTruthy();
  });

  it('hears of it even when the page was closed before it came', async () => {
    late();
    const a = await visit();
    void a.game.bootGraph();
    await a.game.begin(setup('hole', ['norris']));
    playHole(a);
    await a.next();
    a.game.leave();
    const park = now();
    const b = await visit();
    await b.game.bootGraph();
    expect(await strokes(park)).toEqual(told(a, 'norris'));
    // Told once, not again.
    const next = scribe();
    const c = await visit();
    await c.game.bootGraph();
    expect(next.told).toEqual([]);
  });

  it('forgets what waits with everything else', async () => {
    late();
    const a = await visit();
    void a.game.bootGraph();
    await a.game.begin(setup('hole', ['norris']));
    a.settle();
    a.stroke(0.6);
    a.game.leave();
    forgetRecords();
    const { told } = scribe();
    const b = await visit();
    await b.game.bootGraph();
    expect(told).toEqual([]);
    expect(b.game.savedAll()).toEqual([]);
  });
});

describe('the diary', () => {
  it('gives up eruptions before strokes when it is full', async () => {
    const d = new Diary();
    await d.graph.startRound(setup('hole', ['norris']));
    await d.graph.arrive('norris', 0);
    for (let i = 0; i < 700; i++) await d.graph.eruption('steamboat', 'norris', i, 'began');
    await d.graph.finishHole('norris', 4, 2);
    const s = scribe();
    expect(
      await d.into(
        s.api,
        () => {},
        () => {},
      ),
    ).toBe(true);
    expect(s.told).toHaveLength(600);
    expect([s.told[0]![0], s.told[1]![0], s.told.at(-1)![0]]).toEqual(['startRound', 'arrive', 'finishHole']);
  });

  it('starts with the round and the hole again when the graph went away in the middle', async () => {
    const d = new Diary();
    await d.graph.startRound(setup('loop', ['norris', 'midway']), false);
    await d.graph.arrive('norris', 0);
    await d.graph.finishHole('norris', 4, 2);
    await d.graph.arrive('midway', 60);
    await d.graph.finishHole('midway', 5, 2);
    const bad = scribe();
    const last = bad.api.arrive.bind(bad.api);
    bad.api.arrive = (h, c) => (((bad.api as { ready: boolean }).ready = h !== 'midway'), last(h, c));
    expect(
      await d.into(
        bad.api,
        () => {},
        () => {},
      ),
    ).toBe(false);
    const good = scribe();
    // From the store, as after a reload.
    expect(
      await new Diary(1).into(
        good.api,
        () => {},
        () => {},
      ),
    ).toBe(true);
    expect(good.told.map((t) => t.slice(0, 2))).toEqual([
      ['startRound', setup('loop', ['norris', 'midway'])],
      ['arrive', 'norris'],
      ['arrive', 'midway'],
      ['finishHole', 'midway'],
    ]);
    expect(good.told[0]![2]).toBe(true);
  });
});

describe('a graph that fails', () => {
  it('is asked for again when the connection comes back, and then hears everything', async () => {
    const bad = parkOf(content, wasm, { content: () => Promise.reject(new Error('offline')) });
    graphs.make = () => bad;
    const v = await visit();
    await v.game.bootGraph();
    expect(v.game.graphState).toBe('failed');
    await v.game.begin(setup('hole', ['norris']));
    v.settle();
    v.stroke(0.6);
    const good = now();
    online[0]!();
    expect(v.game.graphState).toBe('loading');
    await vi.waitFor(() => expect(v.game.graphState).toBe('ready'), { timeout: 30_000 });
    expect(await strokes(good)).toEqual(told(v, 'norris'));
    expect(v.game.graph).toBe(good);
  });

  it('is asked for again by itself after a while, and by the player at any time', async () => {
    const v = await visit();
    vi.useFakeTimers();
    try {
      let asked = 0;
      graphs.make = () => (
        asked++,
        parkOf(content, wasm, { content: () => Promise.reject(new Error('offline')) })
      );
      await v.game.bootGraph();
      await vi.advanceTimersByTimeAsync(9_000);
      expect(asked).toBe(1);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(asked).toBe(2);
      v.game.retryGraph();
      v.game.retryGraph();
      await vi.advanceTimersByTimeAsync(10);
      expect(asked).toBe(3);
      expect(v.game.graphState).toBe('failed');
      await vi.advanceTimersByTimeAsync(3_600_000);
      expect(asked).toBeLessThan(6);
      const { told } = scribe();
      v.game.retryGraph();
      await vi.advanceTimersByTimeAsync(10);
      expect(v.game.graphState).toBe('ready');
      expect(told).toEqual([]);
      await vi.advanceTimersByTimeAsync(3_600_000);
      expect(asked).toBeLessThan(6);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is replaced when it dies during play, and nothing is lost in between', async () => {
    const first = scribe();
    let change = () => {};
    graphs.make = (f) => ((change = f), first.api);
    const v = await visit();
    await v.game.bootGraph();
    await v.game.begin(setup('hole', ['norris']));
    v.settle();
    await flush();
    v.stroke(0.6);
    expect(first.told.filter((t) => t[0] === 'shot')).toHaveLength(v.hits.norris!);
    (first.api as { ready: boolean }).ready = false;
    change();
    expect(v.game.graphState).toBe('failed');
    const before = v.hits.norris!;
    v.stroke(0.4);
    const second = scribe();
    v.game.retryGraph();
    await vi.waitFor(() => expect(v.game.graphState).toBe('ready'));
    await flush();
    expect(second.told.slice(0, 2).map((t) => t[0])).toEqual(['startRound', 'arrive']);
    // The same round, carried on.
    expect(second.told[0]![2]).toBe(true);
    expect(second.told.filter((t) => t[0] === 'shot')).toHaveLength(v.hits.norris! - before);
  });
});

describe('which round the graph is told of', () => {
  it('is a new one for a new round, and an open one only for a round carried on', async () => {
    const { told } = scribe();
    const v = await visit();
    await v.game.bootGraph();
    const starts = () => told.filter((t) => t[0] === 'startRound').map((t) => t[2]);
    await v.game.begin(setup('hole', ['norris']));
    v.settle();
    v.game.leave();
    await v.game.resume(v.game.saved()!);
    await v.game.again();
    expect(starts()).toEqual([false, true, false]);
    v.settle();
    await v.game.recordReplaced();
    expect(starts()).toEqual([false, true, false, true]);
    expect(told.at(-1)![0]).toBe('arrive');
  });

  it('is told of the round in play after everything was forgotten, and what was seen here can be found again', async () => {
    const sight = { id: 'mine', how: 'near', at: [0, 0], r: 1e6, found: false };
    const { told } = scribe({ sights: async () => [sight] as never });
    const v = await visit();
    await v.game.bootGraph();
    await v.game.begin(setup('hole', ['norris']));
    v.settle();
    v.stroke(0.6);
    await flush();
    const seen = () => told.filter((t) => t[0] === 'see').length;
    expect(seen()).toBe(1);
    v.game.leave();
    await v.game.resume(v.game.saved()!);
    forgetRecords();
    expect(v.game.savedAll()).toEqual([]);
    await v.game.recordReplaced();
    // The hole goes on, so it is saved again.
    expect(v.game.saved()!.scores[0]!.strokes).toBe(v.game.hud.stroke - 1);
    expect(v.events.at(-1)!.type).not.toBe('finished');
    v.stroke(0.4);
    await flush();
    expect(seen()).toBe(2);
  });
});

describe('the herds', () => {
  const herd = (id: string): HerdState => ({
    id,
    species: 'bison',
    name: 'Bison',
    count: 3,
    hole: 'norris',
    at: [0, 0],
    radius: 10,
    keep: 25,
    moved: null,
  });

  it('are those of the graph as soon as it knows the hole, even when there are none', async () => {
    const v = await visit('norris');
    const usual = v.game.herds.length;
    scribe({ arrive: async () => ({ known: false, herds: [], forecasts: [], traces: [] }) });
    await v.game.bootGraph();
    await v.game.begin(setup('hole', ['norris']));
    await flush();
    expect(v.game.herds).toHaveLength(usual);
    scribe({ arrive: async () => ({ known: true, herds: [], forecasts: [], traces: [] }) });
    const w = await visit('norris');
    await w.game.bootGraph();
    await w.game.begin(setup('hole', ['norris']));
    await flush();
    expect(w.game.stage).toBe('intro');
    expect(w.game.herds).toEqual([]);
  });

  it('do not appear in front of a player who is aiming: they wait for the walk', async () => {
    let answer = (_: HerdState[]) => {};
    const v = await visit('norris');
    scribe({
      arrive: () =>
        new Promise((r) => (answer = (herds) => r({ known: true, herds, forecasts: [], traces: [] }))),
    });
    await v.game.bootGraph();
    await v.game.begin(setup('hole', ['norris']));
    v.settle();
    const usual = v.game.herds;
    answer([herd('new')]);
    await flush();
    expect(v.game.herds).toEqual(usual);
    v.stroke(0.6);
    expect(v.game.herds.map((h) => h.id)).toEqual(['new']);
  });

  it('close a line only where they can be seen', async () => {
    let answer = (_: HerdState[]) => {};
    const asked: string[][] = [];
    const v = await visit('norris');
    scribe({
      arrive: () =>
        new Promise((r) => (answer = (herds) => r({ known: true, herds, forecasts: [], traces: [] }))),
      lines: async (_hole, _from, closed) => {
        asked.push((closed.herds ?? []).map((h) => h.id));
        return [];
      },
    });
    await v.game.bootGraph();
    await v.game.begin(setup('hole', ['norris']));
    v.settle();
    answer([herd('new')]);
    await flush();
    await (v.game as unknown as { think(): Promise<void> }).think();
    expect(v.game.herds.map((h) => h.id)).not.toContain('new');
    expect(asked.flat()).not.toContain('new');
  });

  it('stand where they stood when a round is carried on', async () => {
    const v = await visit('norris');
    scribe({ arrive: async () => ({ known: true, herds: [herd('new')], forecasts: [], traces: [] }) });
    await v.game.bootGraph();
    await v.game.begin(setup('hole', ['norris']));
    await flush();
    v.settle();
    v.stroke(0.6);
    const w = await visit('norris');
    await w.game.resume(w.game.saved()!);
    expect(w.game.herds).toEqual(v.game.herds);
    expect(w.game.herds.map((h) => h.id)).toEqual(['new']);
  });
});
