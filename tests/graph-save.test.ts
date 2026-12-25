import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { Surface } from '../src/course/surfaces.ts';
import { Atlas, type Content } from '../src/graph/content.ts';
import type { Client, Db } from '../src/graph/client.ts';
import { placeHerds } from '../src/graph/herds.ts';
import { Local } from '../src/graph/local.ts';
import { Park } from '../src/graph/park.ts';
import { memoryStore } from '../src/graph/store.ts';
import type { RoundSetup } from '../src/graph/types.ts';
import { parkOf, play, record } from '../tools/graph/golfer.ts';

// The machine that runs these may be busy with other things.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const wasm = readFileSync(new URL('../node_modules/@relate/relate-wasm/relate_bg.wasm', import.meta.url));
const content = JSON.parse(
  readFileSync(new URL('../public/graph/content.json', import.meta.url), 'utf8'),
) as Content;
const atlas = new Atlas(content);
const holes = content.holes.map((h) => h.id).slice(0, 3);
const setup = (seed: number): RoundSetup => ({
  mode: 'loop',
  holes,
  tee: 'white',
  difficulty: 'standard',
  seed,
});
const time = () => {
  let t = Date.parse('2026-06-01T15:00:00Z');
  return () => new Date((t += 40));
};

async function round(park: Park, seed: number): Promise<void> {
  await park.startRound(setup(seed));
  for (const hole of holes) {
    await park.arrive(hole, 0);
    const out = await play(park, atlas, hole, seed);
    await park.finishHole(hole, out.strokes, out.putts);
  }
  await park.finishRound();
}
const facts = async (park: Park) => ({
  journal: (await park.journal()).map(({ id, state, links, foundAt }) => ({ id, state, links, foundAt })),
  best: await Promise.all(holes.map((h) => park.best(h))),
  shots: (await park.cypher('MATCH (:Round)-[:HAS_SHOT]->(s:Shot)-[:FROM]->(z:Zone) RETURN count(s) AS n'))
    .rows[0]!['n'],
  next: (await park.cypher('MATCH (:Shot)-[r:NEXT]->(:Shot) RETURN count(r) AS n')).rows[0]!['n'],
});

describe('the save', () => {
  it('goes out and comes back the same, on another device', async () => {
    const a = parkOf(content, wasm, { now: time() });
    await a.boot();
    await round(a, 5);
    const json = await a.exportSave();
    expect(JSON.parse(json)).toMatchObject({ game: 'grand-loop', format: 1 });
    const b = parkOf(content, wasm, { now: time() });
    await b.boot();
    await round(b, 9);
    expect(await b.importSave(json)).toBe(true);
    expect(await facts(b)).toEqual(await facts(a));
    expect(b.trouble).toBeNull();
    await round(b, 6);
    expect(b.trouble).toBeNull();
  });

  it('refuses what is not a save and leaves everything as it was', async () => {
    const park = parkOf(content, wasm, { now: time() });
    await park.boot();
    await round(park, 5);
    const before = await facts(park);
    const good = JSON.parse(await park.exportSave()) as {
      nodes: [string, Record<string, unknown>][];
      rels: unknown[][];
    };
    const bad = [
      '',
      'null',
      '[]',
      '{"game":"grand-loop"}',
      JSON.stringify({ ...good, nodes: [['Shot) DETACH DELETE n //', { id: 'x' }]] }),
      JSON.stringify({ ...good, rels: [['X]->() DELETE n //', 'Shot', 'a', 'Zone', 'b', {}]] }),
      JSON.stringify({ ...good, nodes: [...good.nodes, ['Hole', { id: 'mine' }]] }),
      // Two things with one id: the engine's constraint says no, and the transaction leaves nothing behind.
      JSON.stringify({ ...good, nodes: [...good.nodes, good.nodes[0]!] }),
    ];
    for (const json of bad) expect(await park.importSave(json)).toBe(false);
    expect(await facts(park)).toEqual(before);
  });

  it('starts again on reset', async () => {
    const store = memoryStore();
    const park = parkOf(content, wasm, { now: time(), store });
    await park.boot();
    await round(park, 5);
    expect(await store.read()).toBeTruthy();
    await park.reset();
    expect((await facts(park)).shots).toBe(0);
    expect((await park.journal()).every((e) => e.state === 'clue')).toBe(true);
    expect(park.trouble).toBeNull();
    await round(park, 6);
    expect(park.trouble).toBeNull();
  });

  it("survives without the engine's own storage: the copy is read at the next start", async () => {
    const store = memoryStore();
    const a = parkOf(content, wasm, { now: time(), store });
    await a.boot();
    expect(a.storage).toBe('idb');
    await round(a, 5);
    const before = await facts(a);
    const b = parkOf(content, wasm, { now: time(), store });
    await b.boot();
    expect(await facts(b)).toEqual(before);
  });

  it('puts a damaged copy aside and lets the player go on', async () => {
    const kept: Record<string, string> = {};
    const store = {
      ...memoryStore(),
      read: async () => broken,
      write: async (j: string, k = 'latest') => ((kept[k] = j), true),
    };
    const a = parkOf(content, wasm, { now: time() });
    await a.boot();
    await round(a, 5);
    const s = JSON.parse(await a.exportSave()) as { nodes: unknown[] };
    const broken = JSON.stringify({ ...s, nodes: [...s.nodes, s.nodes[0]] });
    const b = parkOf(content, wasm, { now: time(), store });
    expect(await b.boot()).toBe(true);
    expect((await facts(b)).shots).toBe(0);
    expect(kept['set-aside']).toBe(broken);
  });

  it('fits a course that has been redrawn since', async () => {
    const store = memoryStore();
    const a = parkOf(content, wasm, { now: time(), store });
    await a.boot();
    await round(a, 5);
    const before = await facts(a);
    const c = structuredClone(content);
    c.version = 'later';
    // Every zone has a new name, one feature and one hole are gone.
    for (const h of c.holes)
      h.zones = h.zones.map((z) => (z[0] === 'cup' ? z : ([`new-${z[0]}`, ...z.slice(1)] as typeof z)));
    const b = parkOf(c, wasm, { now: time(), store });
    expect(await b.boot()).toBe(true);
    expect(b.trouble).toBeNull();
    expect((await facts(b)).shots).toBe(before.shots);
    await round(b, 6);
    expect(b.trouble).toBeNull();
  });
});

describe('a crash', () => {
  it('in a store that lives only in memory brings back everything written since the last save', async () => {
    let db!: Local & { prepare: (db: Db) => Promise<void> };
    const park = new Park({
      connect: (h) =>
        (db = Object.assign(new Local(wasm, h), { prepare: (d: Db) => h.prepare(d, 'memory') })),
      content: async () => content,
      store: memoryStore(),
      now: time(),
    });
    await park.boot();
    await round(park, 5);
    // Into the next round, and the engine dies between two holes' saves.
    await park.startRound(setup(6));
    await park.arrive(holes[0]!, 0);
    const z = atlas.zones.get(holes[0]!)![0]!;
    const pin = content.holes[0]!.pins[0]!;
    await park.shot(
      record({
        hole: holes[0]!,
        stroke: 1,
        club: '7i',
        from: [z.x, z.z],
        to: [z.x + 20, z.z],
        surface: Surface.tee,
        endSurface: Surface.rough,
        pin,
      }),
    );
    const before = await facts(park);
    await db.engine.open('', 'memory', 2500);
    await db.prepare(db);
    expect(await facts(park)).toEqual(before);
    expect(park.trouble).toBeNull();
  });
});

describe('a long career', () => {
  it('keeps the newest shots, folds the rest into averages, and stays small', async () => {
    const now = time();
    const park = parkOf(content, wasm, { now });
    await park.boot();
    // Thirty-two rounds of one hole with forty strokes each: 1,280 strokes against a cap of 1,000.
    const hole = holes[0]!;
    const z = atlas.zones.get(hole)!.find((q) => q.kind === 'fairway')!;
    const pin = content.holes[0]!.pins[0]!;
    for (let r = 0; r < 32; r++) {
      await park.startRound(setup(r));
      await park.arrive(hole, 0);
      for (let k = 1; k <= 40; k++)
        await park.shot(
          record({
            hole,
            stroke: k,
            club: '9i',
            from: [z.x, z.z],
            to: [z.x + 100, z.z + k],
            surface: Surface.fairway,
            endSurface: Surface.fairway,
            pin,
          }),
        );
      await park.finishHole(hole, 40, 0);
      await park.finishRound();
    }
    expect(park.trouble).toBeNull();
    const one = async (q: string) => (await park.cypher(q)).rows[0]!['n'] as number;
    const left = await one('MATCH (s:Shot) RETURN count(s) AS n');
    // The cap, and the few strokes that explain a find or a herd.
    expect(left).toBeLessThanOrEqual(1000 + content.features.length);
    expect(left).toBeGreaterThan(900);
    // Nothing is lost from the averages.
    expect(left + (await one('MATCH ()-[t:TALLY]->() RETURN sum(t.n) AS n'))).toBeGreaterThanOrEqual(1280);
    expect(await one('MATCH (r:Round) RETURN count(r) AS n')).toBe(32);
    const save = await park.exportSave();
    expect(save.length).toBeLessThan(1_500_000);
    const slow = [...park.timings].filter((t) => t.ms > 1500);
    expect(slow).toEqual([]);
  });
});

describe('the longest drive', () => {
  it('stays the record after its stroke has been folded away', async () => {
    const park = parkOf(content, wasm, { now: time() });
    await park.boot();
    const hole = holes[0]!;
    const z = atlas.zones.get(hole)![0]!;
    const pin = content.holes[0]!.pins[0]!;
    let seed = 0;
    const round = async (far: number, more: number) => {
      // Without a herd here: a stroke that disturbs one is kept for telling, too.
      do seed++;
      while (placeHerds(atlas, seed).some((p) => p.ground.startsWith(`${hole}/`)));
      await park.startRound(setup(seed));
      await park.arrive(hole, 0);
      // Other strokes first: one that led to a find is kept for telling.
      for (let k = 1; k < more; k++)
        await park.shot(
          record({
            hole,
            stroke: k,
            club: '9i',
            from: [z.x, z.z],
            to: [z.x + 100, z.z + (k % 50)],
            surface: Surface.fairway,
            endSurface: Surface.fairway,
            pin,
          }),
        );
      await park.shot(
        record({
          hole,
          stroke: more,
          club: 'dr',
          from: [z.x, z.z],
          to: [z.x, z.z + far],
          surface: Surface.tee,
          endSurface: Surface.fairway,
          pin,
        }),
      );
      await park.finishHole(hole, more, 0);
      return (await park.finishRound())!.firsts.join('. ');
    };
    await round(370, 400);
    await round(300, 400);
    await round(310, 400);
    expect((await park.cypher('MATCH (s:Shot) WHERE s.total > 360 RETURN count(s) AS n')).rows[0]!['n']).toBe(
      0,
    );
    expect(await round(340, 1)).not.toMatch(/longest/);
    const b = parkOf(content, wasm, { now: time() });
    await b.boot();
    expect(await b.importSave(await park.exportSave())).toBe(true);
    expect((await b.cypher(`MATCH (p:Player) RETURN p.longest AS n`)).rows[0]!['n']).toBe(370);
    expect(await round(380, 1)).toMatch(/Your longest drive to finish on a fairway: 416 yards/);
    expect(park.trouble).toBeNull();
  });
});

// The browser client has the same surface as the in-process one.
export type Same = Client extends Pick<Local, 'query' | 'tx' | 'ask' | 'open' | 'close'> ? true : never;
