import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Surface } from '../src/course/surfaces.ts';
import { Client } from '../src/graph/client.ts';
import { Atlas, type Content } from '../src/graph/content.ts';
import { Engine } from '../src/graph/engine.ts';
import { Park, type ParkOptions } from '../src/graph/park.ts';
import type { Req, Res } from '../src/graph/protocol.ts';
import { browserStore, memoryStore } from '../src/graph/store.ts';
import type { RoundSetup } from '../src/graph/types.ts';
import { record } from '../tools/graph/golfer.ts';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const wasm = readFileSync(new URL('../node_modules/@relate/relate-wasm/relate_bg.wasm', import.meta.url));
const content = JSON.parse(
  readFileSync(new URL('../public/graph/content.json', import.meta.url), 'utf8'),
) as Content;
const atlas = new Atlas(content);
const hole = content.holes[0]!.id;
const pin = content.holes[0]!.pins[0]!;
const tee = atlas.zones.get(hole)![0]!;
const setup: RoundSetup = { mode: 'hole', holes: [hole], tee: 'white', difficulty: 'standard', seed: 5 };
const swing = (park: Park, stroke: number) =>
  park.shot(
    record({
      hole,
      stroke,
      club: '7i',
      from: [tee.x, tee.z],
      to: [tee.x + stroke, tee.z + 40],
      surface: Surface.tee,
      endSurface: Surface.rough,
      pin,
    }),
  );
const shots = async (park: Park) => (await park.cypher('MATCH (s:Shot) RETURN count(s) AS n')).rows[0]?.['n'];

/** The device the workers below run on: its disk outlives them. */
const device = {
  disk: null as Engine | null,
  room: true,
  refuses: false,
  starts: true,
  workers: 0,
  alive: 0,
};
const REFUSAL = 'storage error: uncertain WAL outcome after safe LSN 23 / timestamp 24; close and reopen';

/** worker.ts on the same engine, with a disk that can run full and a script that can fail to load. */
class Bench {
  onmessage: ((e: { data: Res }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  private engine: Engine | null = null;
  private gone = false;
  private queue: Promise<void> = Promise.resolve();
  constructor() {
    device.workers++;
    device.alive++;
    if (device.starts) this.say({ id: 0, ok: true, result: 'hello' });
    else setTimeout(() => this.gone || this.onerror?.({ message: '' }), 5);
  }
  private say(data: Res): void {
    setTimeout(() => this.gone || this.onmessage?.({ data }), 0);
  }
  terminate(): void {
    if (!this.gone) device.alive--;
    this.gone = true;
  }
  postMessage(m: Req): void {
    if (!device.starts) return;
    this.queue = this.queue.then(async () => {
      try {
        this.say({ id: m.id, ok: true, result: await this.handle(m) });
      } catch (e) {
        this.say({ id: m.id, ok: false, message: (e as Error).message, trap: false, locked: false });
      }
    });
  }
  private async handle(m: Req): Promise<unknown> {
    if (m.op === 'open') {
      if (m.mode === 'opfs') {
        device.refuses = false;
        if (!device.disk) await (device.disk = new Engine(wasm)).open('', 'memory', m.timeoutMs);
        this.engine = device.disk;
      } else await (this.engine = new Engine(wasm)).open('', 'memory', m.timeoutMs);
      return;
    }
    if (m.op === 'close' || m.op === 'mem') return 0;
    const onDisk = this.engine === device.disk;
    if (onDisk && !device.room && (m.op === 'tx' || /CREATE|SET|MERGE|DELETE|checkpoint/.test(m.step.cypher)))
      device.refuses = true;
    if (onDisk && device.refuses) {
      if (m.op === 'tx') throw new Error(REFUSAL);
      return { json: JSON.stringify({ columns: [], rows: [], stats: {}, error: REFUSAL }), ms: 0 };
    }
    return m.op === 'tx' ? this.engine!.tx(m.steps) : this.engine!.run(m.step, m.readOnly);
  }
}

function browserPark(o: Partial<ParkOptions> = {}): Park {
  vi.stubGlobal('Worker', Bench);
  return new Park({
    connect: (h) => new Client({ name: 'test', statementTimeoutMs: 2500, hangMs: 12_000, ...h }),
    content: async () => content,
    store: memoryStore(),
    ...o,
  });
}
const fresh = () =>
  Object.assign(device, { disk: null, room: true, refuses: false, starts: true, workers: 0, alive: 0 });
afterEach(() => vi.unstubAllGlobals());

describe('a full device', () => {
  it('reopens once, and goes on where the disk takes the write after all', async () => {
    fresh();
    const park = browserPark();
    expect(await park.boot()).toBe(true);
    await park.startRound(setup);
    await park.arrive(hole, 0);
    expect((await swing(park, 1)).id).toBeTruthy();
    device.refuses = true;
    expect((await swing(park, 2)).id).toBeTruthy();
    expect(await shots(park)).toBe(2);
    expect(park).toMatchObject({ full: false, storage: 'opfs', ready: true });
    await park.close();
  });

  it('goes on in memory with everything so far, says so once, and leaves the disk as it was', async () => {
    fresh();
    const told: boolean[] = [];
    let park!: Park;
    park = browserPark({ onChange: () => told.push(park.full) });
    await park.boot();
    await park.startRound(setup);
    await park.arrive(hole, 0);
    await swing(park, 1);
    const [found] = await park.see(content.features.find((f) => f.starter)!.id, hole, 'near');
    const journal = await park.journal();
    told.length = 0;
    device.room = false;
    expect((await swing(park, 2)).id).toBeTruthy();
    expect((await swing(park, 3)).id).toBeTruthy();
    expect(park).toMatchObject({ full: true, storage: 'memory', ready: true });
    expect(told.filter(Boolean).length).toBe(1);
    expect(await shots(park)).toBe(3);
    expect((await park.journal()).filter((e) => e.state === 'found').map((e) => e.id)).toContain(found!.id);
    expect((await park.journal()).length).toBeGreaterThanOrEqual(journal.length);
    await park.finishHole(hole, 4, 1);
    expect(await park.finishRound()).toBeTruthy();
    expect(JSON.parse(await park.exportSave())).toMatchObject({ game: 'grand-loop' });
    await park.close();
    // The next visit finds what had reached the disk.
    device.room = true;
    const next = browserPark();
    await next.boot();
    expect(await shots(next)).toBe(1);
    expect(next).toMatchObject({ full: false, storage: 'opfs' });
    await next.close();
  });

  it('starts in memory where there is not even room for the park', async () => {
    fresh();
    device.room = false;
    const park = browserPark();
    expect(await park.boot()).toBe(true);
    expect(park).toMatchObject({ full: true, storage: 'memory' });
    await park.startRound(setup);
    await park.arrive(hole, 0);
    expect((await swing(park, 1)).id).toBeTruthy();
    await park.close();
  });

  it('notices when the copy beside a store in memory cannot be written', async () => {
    fresh();
    let room = true;
    const store = { ...memoryStore(), write: async () => room };
    vi.stubGlobal('Worker', Bench);
    const { parkOf } = await import('../tools/graph/golfer.ts');
    const park = parkOf(content, wasm, { store });
    await park.boot();
    expect(park).toMatchObject({ storage: 'idb', full: false });
    room = false;
    await park.startRound(setup);
    await park.arrive(hole, 0);
    await park.finishHole(hole, 4, 1);
    expect(park).toMatchObject({ storage: 'memory', full: true });
  });
});

describe('an engine that does not start', () => {
  it('is given up at once, and the next try gets a new worker', async () => {
    fresh();
    device.starts = false;
    const park = browserPark();
    const t = performance.now();
    expect(await park.boot()).toBe(false);
    expect(performance.now() - t).toBeLessThan(5000);
    expect(device.alive).toBe(0);
    expect(await park.boot()).toBe(false);
    device.starts = true;
    expect(await park.boot()).toBe(true);
    expect(park.ready).toBe(true);
    expect(await park.boot()).toBe(true);
    await park.close();
    expect(device.alive).toBe(0);
  });

  it('starts where the browser throws at the very names of its storage', async () => {
    fresh();
    const real = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      get: () => {
        throw new Error('denied');
      },
    });
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        constructor() {
          throw new Error('denied');
        }
      },
    );
    try {
      const park = browserPark({ store: browserStore });
      expect(await browserStore.read()).toBeNull();
      expect(await park.boot()).toBe(true);
      await park.close();
    } finally {
      if (real) Object.defineProperty(globalThis, 'indexedDB', real);
      else delete (globalThis as { indexedDB?: unknown }).indexedDB;
    }
  });
});
