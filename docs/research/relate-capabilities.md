# Relate 1.7.0 WASM: what it can do for the game (tested)

Everything marked OK was run on `@relate/relate-wasm@1.7.0` on 2026-12-23: Cypher in Node 22, OPFS/tabs/recovery in Chrome 159 headless through a Vite 8 production build. Machine: 4-core Linux container, so treat times as desktop-class. No phone was measured. Versions: npm `latest` is 1.7.0; the source checkout we read is 1.7.1-dev, so its docs describe things 1.7.0 lacks (called out below).

## 1. Decisions

| Question | Answer |
|---|---|
| Weighted shortest path? | **Yes, native.** `CALL apoc.algo.dijkstra(start, end, 'SHOT>', 'cost') YIELD path, weight`. 1.3 ms p50 on 300 nodes / 4,000 edges; matched a JS Dijkstra on 200/200 random pairs. Use it. |
| Where does the engine run? | One dedicated Web Worker, durable store `opfs://yellowstone-golf`. Never per frame; per shot and per UI question. |
| Can it run per frame? | No need, and postMessage + JSON make it wrong for that. A trivial statement is 0.013 ms in-worker; a worker round trip is ~0.7 ms p50. |
| Save every shot as it happens? | Yes: 1.6 ms p50 in memory, 4-19 ms p50 with the OPFS flush, off the main thread. |
| Must checkpoint? | **Yes, after each hole or round** (`CALL db.checkpoint()`). None ran by itself in 5,000 shots. WAL replay costs ~1.2 ms per shot on the next open: 5,000 un-checkpointed shots took 6.4 s to open, 0.34 s after a checkpoint. |
| Two tabs? | Second opener is refused (`RelateLocked`), read-only opens included. Use the takeover protocol in section 3. |
| Ship content how? | JSON + `UNWIND` for code simplicity (~0.9 s cold in Chrome for 2,000 nodes / 6,000 rels), or a `.rl` built with Python and `cloneBundle` (0.27 s, 67 KB brotli). |
| Download size | 17.33 MB raw, 5.79 MB gzip -9, 4.40 MB brotli-9, 3.77 MB brotli-11. Load after first paint; the game must be playable before it arrives. |
| Browser floor | Chrome 102 / Firefox 111 / **Safari 16.4**: the binary's `target_features` include SIMD (Safari 16.4 [1]) and reference types; OPFS sync handles need Chrome 102, Firefox 111, Safari 15.2 [2]. |

Not in 1.7.0: `exportBundle()` (`typeof db.exportBundle === 'undefined'`; documented on main, ADR-0935), window functions, `gds.*`, A*, `apoc.algo.allSimplePaths`, k-shortest weighted paths, `apoc.text/coll/map`, triggers, CDC, `LOAD CSV`, Parquet checkpoints, sharing one store across tabs.

## 2. Benchmarks

Node 22, in-memory store, ms. Ranges are separate runs on a shared machine. "First" = first call of that statement (WASM tier-up + parse + plan). Pre-run each gameplay query once behind the loading screen.

| Workload | p50 | p95 | First | Script |
|---|---|---|---|---|
| Compile / instantiate 17 MB module | 36-52 / 20-29 | | | 07 |
| `new RelateDb()` + first query | 14-20 + 39-48 | | | 07 |
| Chrome: `init()` (localhost, no network) / OPFS open, empty store | 130-175 / 90-115 | | | drive, drive2 |
| Load 1,999 nodes + 6,000 rels (30 statements), autocommit | 221-257 | 361-466 | 618-970 | 07 |
| Same in one `begin/commit` | 171-212 | 181-222 | | 07 |
| Same in Chrome on OPFS (DDL + one tx) | | | 870-960 total | drive, drive2 |
| `openBundle` of the same content (766 KB `.rl`) | 29 | 29 | 86 | 06 |
| Chrome: `cloneBundle` into OPFS | | | 268 | drive |
| Insert 1 shot (1 node + 5-6 rels, moves LAST_SHOT) with 5,000 shots stored | 1.6 | 1.8-2.5 | 4-8 | 07 |
| Same with 15,000 shots stored | 1.54 | 1.62 | | 09 |
| Same, Chrome round trip on OPFS (3 runs) | 3.8 / 10 / 19 | 12 / 54 / 99 | | drive, drive2 |
| Caddie: dispersion for one club+lie over 5,000+ shots | 1.0 | 1.0-1.1 | 10 | 07 |
| Caddie: rank all clubs for a target distance | 2.3 | 2.5 | 6 | 07 |
| Caddie by traversal Player->Round->Shot->Club | 6.1-6.3 | 6.3-7.3 | 10 | 07 |
| Dijkstra, 300 nodes / 4,000 edges | 0.7-1.3 | 0.9-1.4 | 9-13 | 02, 11 |
| Best plan per first club (one Dijkstra per tee edge) | 9.6-10.9 | 13-18 | 29 | 03 |
| Re-cost 4,000 edges for this player | 37-44 | 42-93 | 47 | 03 |
| Load one hole's shot graph (300 / 4,000) / delete it | 113-135 / 29 | | | 11 |
| Relax cost-to-hole for all 300 nodes (Bellman-Ford loop) | 40-57 | 43-100 | | 03 |
| One value-iteration sweep (1,196 choices, 5,980 outcomes) | 18-19 | 21 | | 03 |
| Unlocks: quests available now (80 quests) | 1.7-1.8 | 1.9-2.0 | 5 | 07 |
| Unlocks: transitive prerequisites, `->*` (up to 3,139 paths) | 0.5-0.95 | 0.6-1.0 | 5 | 07 |
| Vector top-5 over 5,000 x 8-dim, index / brute force | 0.4 / 8.5-32 | 0.8-4.8 / 14-48 | 37 / 47 | 05 |
| JSON save export / import, 5,000 shots (2.9 MB) | | | 886 / 1,602 | 09 |
| Checkpoint, 7,500 nodes, memory / Chrome OPFS | | | 136-152 / 215 | 07, drive3 |

WASM memory (never shrinks): 18 MiB after init, 29 with content, 63 with 5,000 shots, 104 with 18 holes' shot graphs as well (72,000 edges), 120 after a full JSON save export. 20,000 repeated caddie queries: no growth. OPFS usage: 0.7 MiB content, 5.5 MiB with 5,000 shots in the WAL, 8.5 MiB after the checkpoint (old slots stay allocated).

Phone: unverified. Chrome's CPU throttle did not apply to the worker target, so there is no emulated figure either. Budget 4x the numbers above and measure on a real device.

## 3. Worker, OPFS, tabs, recovery

Rules established by test:

- `RelateDb.open('opfs://name')` works only in a dedicated worker; elsewhere it throws `storage error: OPFS needs a dedicated worker`. `name` is 1-64 of `[A-Za-z0-9_-]`.
- It takes 65 exclusive sync access handles (a catalog + 64 slots), so a second opener in any tab or worker, read-only or not, gets an `Error` named `RelateLocked`: `storage locked: opfs://name`.
- A closed tab frees the lock within the retry window. A worker terminated **in the middle of a statement** kept its lock longer than 750 ms and less than 6 s, so recovery retries for 6 s before it gives up.
- Every autocommitted statement is flushed before `execute` returns. Closing the tab or killing the worker without `free()` lost nothing.
- `free()` checkpoints and releases the lock. Reopening after 1,000 shots: 1,205 ms if the worker was killed, 109 ms after `free()`, 63 ms after `CALL db.checkpoint()`.
- A trap (e.g. parentheses nested 450 deep: `Maximum call stack size exceeded`) kills the instance. `isWasmTrap(err)` is true; terminate the worker and reopen. Ordinary errors come back in the envelope and leave it usable.
- `setStatementTimeout(ms)`: error `query timed out after 2s`; checked in strides, so a 50 ms limit returned at 161 ms and a 2 s limit at 2.46 s. The handle stays usable.
- `setCancelSignal(Int32Array over SharedArrayBuffer)`: error `query cancelled`, seen 6-84 ms after the flag was set. Needs COOP/COEP headers. Clear the flag only after `execute` returns; clearing it on a 50 ms timer lost the cancel. GitHub Pages cannot set headers, so rely on the timeout there.
- Chrome incognito: OPFS works. Safari Private Browsing: OPFS is unavailable [3], so the memory fallback is the normal path there.
- Safari deletes storage of sites without recent user interaction, and best-effort storage can be evicted under pressure [4]. Call `navigator.storage.persist()` after the first finished round (WebKit grants it on heuristics such as being a Home Screen app [4]) and offer the JSON save download (section 8).
- OPFS is per origin. On `<account>.github.io` every project page of that account shares it.

Vite config that works (from the build used for these tests):

```ts
export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022', assetsInlineLimit: 0 },
  optimizeDeps: { exclude: ['@relate/relate-wasm'] }, // pre-bundling breaks its .wasm URL in dev
});
```

`src/relate/protocol.ts`

```ts
export type Op =
  | { op: 'open'; name: string; mode: 'opfs' | 'memory'; signal?: Int32Array; timeoutMs: number }
  | { op: 'run'; cypher: string; params?: unknown; readOnly?: boolean }
  | { op: 'tx'; steps: { cypher: string; params?: unknown }[] }
  | { op: 'clone'; name: string; bytes: Uint8Array }
  | { op: 'close' } | { op: 'mem' };
export type Req = Op & { id: number };
export type Res = { id: number; ok: true; result: unknown } | { id: number; ok: false; message: string; trap: boolean; locked: boolean };
export interface Envelope<T> { columns: string[]; rows: T[]; stats: Record<string, number>; error: string | null; elapsed_ms?: number }
```

`src/relate/relate.worker.ts`

```ts
// Dedicated worker that owns the only RelateDb handle. OPFS sync handles exist only here.
import init, { RelateDb } from '@relate/relate-wasm';
import wasmUrl from '@relate/relate-wasm/relate_bg.wasm?url';
import { isWasmTrap } from '@relate/relate-wasm/trap.js';
import type { Req, Res } from './protocol';

let db: RelateDb | null = null;
let memory: WebAssembly.Memory | null = null;
let cancel: Int32Array | undefined;
const post = (m: Res) => (self as unknown as Worker).postMessage(m);

async function open(name: string, mode: 'opfs' | 'memory', signal: Int32Array | undefined, timeoutMs: number) {
  const t0 = performance.now();
  if (!memory) memory = (await init({ module_or_path: wasmUrl })).memory;   // streams + compiles
  const t1 = performance.now();
  db?.free(); db = null;
  db = mode === 'opfs' ? await RelateDb.open(`opfs://${name}`) : new RelateDb();
  if ((cancel = signal)) db.setCancelSignal(cancel);
  db.setStatementTimeout(timeoutMs);
  return { initMs: t1 - t0, openMs: performance.now() - t1 };
}
function run(cypher: string, params?: unknown, readOnly = false): string {
  if (!db) throw new Error('database is not open');
  try { return db.execute(cypher, params === undefined ? null : JSON.stringify(params), readOnly ? { readOnly: true } : null); }
  finally { if (cancel) Atomics.store(cancel, 0, 0); }                      // level-triggered: clear only after execute settled
}
/** All statements or none. Existence constraints are only checked at commit(). */
function tx(steps: { cypher: string; params?: unknown }[]): string[] {
  if (!db) throw new Error('database is not open');
  db.begin();
  try {
    const out: string[] = [];
    for (const s of steps) {
      const raw = run(s.cypher, s.params);
      const err = (JSON.parse(raw) as { error: string | null }).error;
      if (err) throw new Error(err);
      out.push(raw);
    }
    db.commit();
    return out;
  } catch (e) {
    try { db.rollback(); } catch { /* a failed commit() has already ended the transaction */ }
    throw e;
  }
}

let queue: Promise<void> = Promise.resolve();
self.onmessage = (ev: MessageEvent<Req>) => {
  const m = ev.data;
  queue = queue.then(async () => {
    try {
      let result: unknown;
      switch (m.op) {
        case 'open': result = await open(m.name, m.mode, m.signal, m.timeoutMs); break;
        case 'run': result = run(m.cypher, m.params, m.readOnly); break;
        case 'tx': result = tx(m.steps); break;
        case 'close': db?.free(); db = null; result = true; break;           // checkpoints and releases the OPFS lock
        case 'mem': result = memory?.buffer.byteLength ?? 0; break;
        case 'clone': {                                                       // first run: fetched .rl bytes -> OPFS store
          if (!memory) memory = (await init({ module_or_path: wasmUrl })).memory;
          db?.free(); db = null;
          db = await RelateDb.cloneBundle(m.bytes, `opfs://${m.name}`); result = true; break;
        }
      }
      post({ id: m.id, ok: true, result });
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      post({ id: m.id, ok: false, message: err.message, trap: isWasmTrap(err), locked: err.name === 'RelateLocked' || /storage locked/.test(err.message) });
    }
  });
};
```

`src/relate/relate-client.ts`

```ts
// Page side: RPC to the worker, OPFS -> memory fallback, one-tab ownership with takeover, trap/hang recovery.
import type { Envelope, Op, Res } from './protocol';
export type Storage = 'opfs' | 'memory';
export type Step = { cypher: string; params?: unknown };
/** Direct access for loaders that run while the client itself is recovering. */
export interface Db { query<T = Record<string, unknown>>(cypher: string, params?: unknown): Promise<T[]>; tx(steps: Step[]): Promise<string[]> }
export interface Options { name?: string; statementTimeoutMs?: number; hangMs?: number; load?: (db: Db) => Promise<void>; onPaused?: () => void; onRestart?: (s: Storage) => void }
interface Pending { resolve: (v: unknown) => void; reject: (e: Error) => void; hangMs: number; timer?: ReturnType<typeof setTimeout> }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export class RelateError extends Error {
  constructor(message: string, readonly trap = false, readonly locked = false) { super(message); this.name = 'RelateError'; }
}

export class RelateClient implements Db {
  storage: Storage | null = null;
  fallbackReason: string | null = null;
  paused = false;                       // another tab took the store
  openInfo: unknown = null;
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private recovering: Promise<void> | null = null;
  private bus: BroadcastChannel;
  private flag = globalThis.crossOriginIsolated ? new Int32Array(new SharedArrayBuffer(4)) : undefined;
  private o: Required<Options>;

  constructor(o: Options = {}) {
    this.o = { name: 'yellowstone-golf', statementTimeoutMs: 2000, hangMs: 10_000, load: async () => {}, onPaused: () => {}, onRestart: () => {}, ...o };
    this.bus = new BroadcastChannel(`relate:${this.o.name}`);
    this.bus.onmessage = async (e) => {
      if (e.data !== 'release' || this.storage !== 'opfs' || this.paused) return;
      this.paused = true;
      await this.send({ op: 'close' }).catch(() => {});     // free(): checkpoint + release the 65 file locks
      this.o.onPaused();
    };
  }

  /** Open the store. In an empty or in-memory store, `load` (content + any saved journal) runs first. @param steal take it from another tab */
  async open(steal = false): Promise<Storage> { return this.openAndLoad(steal, steal ? 20 : 5); }
  private async openAndLoad(steal: boolean, tries: number): Promise<Storage> {
    this.storage = await this.openStore(steal, tries);
    if (this.storage === 'memory' || (await this.rawQuery<{ n: number }>('MATCH (n) RETURN count(n) AS n'))[0].n === 0) await this.o.load(this.raw);
    return this.storage;
  }
  async query<T = Record<string, unknown>>(cypher: string, params?: unknown): Promise<T[]> { await this.recovering; return this.rawQuery<T>(cypher, params); }
  async tx(steps: Step[]): Promise<string[]> { await this.recovering; return this.rawTx(steps); }
  checkpoint() { return this.query('CALL db.checkpoint()'); }
  memoryBytes() { return this.send({ op: 'mem' }) as Promise<number>; }
  close() { return this.send({ op: 'close' }); }
  /** Stop the running statement. Only on a cross-origin-isolated page; elsewhere the statement timeout is the stop. */
  cancel() { if (this.flag && this.pending.size) Atomics.store(this.flag, 0, 1); }

  private raw: Db = { query: (c, p) => this.rawQuery(c, p), tx: (s) => this.rawTx(s) };
  private async rawQuery<T>(cypher: string, params?: unknown): Promise<T[]> {
    const env = JSON.parse((await this.send({ op: 'run', cypher, params }, this.o.hangMs)) as string) as Envelope<T>;
    if (env.error) throw new RelateError(env.error);
    return env.rows;
  }
  private rawTx(steps: Step[]) { return this.send({ op: 'tx', steps }, 60_000) as Promise<string[]>; }

  private async openStore(steal: boolean, tries: number): Promise<Storage> {
    const once = (mode: Storage) => this.send({ op: 'open', name: this.o.name, mode, signal: this.flag, timeoutMs: this.o.statementTimeoutMs });
    this.fallbackReason = null; this.paused = false;
    for (let i = 0; i < tries; i++) {
      try { this.openInfo = await once('opfs'); return 'opfs'; } catch (e) {
        const err = e as RelateError;
        this.fallbackReason = err.message;
        if (!err.locked) break;                              // no OPFS here (Safari private window, old browser)
        if (steal && i === 0) this.bus.postMessage('release');
        await sleep(150);                                    // a closed tab frees its handles within a few 100 ms, a worker killed mid-statement later
      }
    }
    this.openInfo = await once('memory');
    return 'memory';
  }
  /** The instance is dead (trap) or stuck: new worker, reopen. OPFS keeps every committed statement. */
  recover(): Promise<void> {
    return (this.recovering ??= (async () => {
      const tries = this.storage === 'opfs' ? 40 : 5;        // 6 s: never drop to memory just because the old worker is slow to die
      this.worker?.terminate(); this.worker = null;
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new RelateError('engine restarted', true)); }
      this.pending.clear();
      this.o.onRestart(await this.openAndLoad(false, tries));
    })().finally(() => { this.recovering = null; }));
  }
  /** The worker answers in order, so only the oldest request is running: only it gets a watchdog. */
  private watch() {
    const head = this.pending.entries().next().value as [number, Pending] | undefined;
    if (!head || head[1].timer || !head[1].hangMs) return;
    const [id, p] = head;
    p.timer = setTimeout(() => { if (this.pending.delete(id)) { p.reject(new RelateError(`no answer in ${p.hangMs} ms`, true)); void this.recover(); } }, p.hangMs);
  }
  private send(op: Op, hangMs = 0): Promise<unknown> {
    const w = (this.worker ??= this.spawn());
    const id = ++this.seq;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject, hangMs }); this.watch(); w.postMessage({ ...op, id }); });
  }
  private spawn(): Worker {
    const w = new Worker(new URL('./relate.worker.ts', import.meta.url), { type: 'module', name: 'relate' });
    w.onmessage = (e: MessageEvent<Res>) => {
      const m = e.data, p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id); clearTimeout(p.timer); this.watch();
      if (m.ok) return p.resolve(m.result);
      p.reject(new RelateError(m.message, m.trap, m.locked));
      if (m.trap) void this.recover();
    };
    w.onerror = (e) => { for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new RelateError(e.message || 'the engine worker failed to start')); } this.pending.clear(); };
    return w;
  }
}
```

Use:

```ts
const db = new RelateClient({
  load: async (d) => { /* DDL, then d.tx([...content batches]), then replay a saved journal if you keep one */ },
  onPaused: () => showOverlay('Playing in another tab'),       // button: await db.open(true) takes it back
  onRestart: () => invalidateCaddieCache(),
});
if (await db.open() === 'memory' && db.fallbackReason?.includes('storage locked')) offerTakeover(); // button: db.open(true)
document.addEventListener('visibilitychange', () => { if (document.hidden && !db.paused) db.checkpoint().catch(() => {}); });
```

Tested in Chrome: open + load; second tab falls back to memory (0.8 s); takeover (0.35 s, the first tab pauses); take back; close without `free()` and reopen (0.4 s); trap then automatic recovery; hang watchdog then recovery on the same OPFS store (2.2 s); cancel; memory-mode recovery re-running `load`.

While `db.paused` is true every query rejects with `database is not open`; check it before saving a shot. In memory mode progress is lost with the tab. Say so in the UI and offer the JSON export.

Lazy loading: the wasm must not block play. Show the course first, then `requestIdleCallback(() => db.open())`. Until it resolves, use built-in club averages and buffer shots in an array, then flush them with `db.tx`. Add a service worker or `Cache-Control: immutable` on the hashed file so the 4-6 MB is fetched once. GitHub Pages does gzip `.wasm` (checked: https://webassembly.github.io/wabt/demo/libwabt.wasm returned `content-encoding: gzip`, `max-age=600`); whether it still does so for a 17 MB file is unverified, so check the response header after the first deploy. A host that serves precompressed brotli saves about 2 MB more.

## 4. Schema and writes

```cypher
CREATE CONSTRAINT hole_id IF NOT EXISTS FOR (h:Hole) REQUIRE h.id IS UNIQUE;
CREATE CONSTRAINT club_id IF NOT EXISTS FOR (c:Club) REQUIRE c.id IS UNIQUE;
CREATE CONSTRAINT lie_id IF NOT EXISTS FOR (l:Lie) REQUIRE l.id IS UNIQUE;
CREATE CONSTRAINT zone_id IF NOT EXISTS FOR (z:Zone) REQUIRE z.id IS UNIQUE;
CREATE CONSTRAINT player_id IF NOT EXISTS FOR (p:Player) REQUIRE p.id IS UNIQUE;
CREATE CONSTRAINT round_id IF NOT EXISTS FOR (r:Round) REQUIRE r.id IS UNIQUE;
CREATE CONSTRAINT shot_id IF NOT EXISTS FOR (s:Shot) REQUIRE s.id IS UNIQUE;
CREATE CONSTRAINT pos_id IF NOT EXISTS FOR (p:Pos) REQUIRE p.id IS UNIQUE;
CREATE CONSTRAINT quest_id IF NOT EXISTS FOR (q:Quest) REQUIRE q.id IS UNIQUE;
CREATE CONSTRAINT shot_carry IF NOT EXISTS FOR (s:Shot) REQUIRE s.carry IS :: FLOAT;
CREATE INDEX shot_club_lie IF NOT EXISTS FOR (s:Shot) ON (s.club, s.lie);
CREATE INDEX pos_hole IF NOT EXISTS FOR (p:Pos) ON (p.hole);
CREATE FULLTEXT INDEX fact_text IF NOT EXISTS FOR (f:Fact) ON EACH [f.text];
CREATE VECTOR INDEX hole_vec IF NOT EXISTS FOR (h:Hole) ON (h.vec) OPTIONS {indexConfig: {`vector.dimensions`: 6, `vector.similarity_function`: 'cosine'}};
```

Also OK: `IS NODE KEY`, `IS NOT NULL`, `CREATE POINT INDEX`, `CREATE TEXT INDEX`, relationship indexes, `SHOW CONSTRAINTS YIELD ...`, `SHOW INDEXES YIELD ...`. A uniqueness constraint brings its own index. The `(club, lie)` index is planned as a seek on `club` only; still 1 ms.

Batches, one statement per label and per (type, start label, end label). Labels are interpolated from a fixed list, values are always parameters:

```js
db.execute('UNWIND $rows AS row CREATE (h:Hole) SET h = row', JSON.stringify({ rows }));
db.execute('UNWIND $rows AS e MATCH (a:Hole {id:e.a}) MATCH (b:Zone {id:e.b}) CREATE (a)-[r:HAS_ZONE]->(b) SET r = e.p', JSON.stringify({ rows }));
// content upgrade that keeps the player's relationships (235 ms for 1,999 nodes):
db.execute('UNWIND $rows AS row MERGE (h:Hole {id:row.id}) SET h += row', JSON.stringify({ rows }));
```

Insert one shot (the benchmarked statement):

```cypher
MATCH (r:Round {id:$round}), (c:Club {id:$club}), (l:Lie {id:$lie}), (z:Zone {id:$zone})
OPTIONAL MATCH (r)-[last:LAST_SHOT]->(prev:Shot)
CREATE (s:Shot {id:$id, n:$n, club:$club, lie:$lie, at:datetime(),
  carry:toFloat($carry), total:toFloat($total), side:toFloat($side), wind:toFloat($wind), sg:toFloat($sg)})
CREATE (r)-[:HAS_SHOT]->(s), (s)-[:WITH]->(c), (s)-[:FROM_LIE]->(l), (s)-[:LANDED_IN]->(z)
DELETE last
CREATE (r)-[:LAST_SHOT]->(s)
FOREACH (p IN CASE WHEN prev IS NULL THEN [] ELSE [prev] END | CREATE (p)-[:NEXT_SHOT]->(s))
RETURN s.id AS id
```

If any of the four `MATCH`es finds nothing, the statement writes nothing and returns 0 rows with no error. Check `rows.length === 1`.

Transactions: `db.begin()`, `db.commit()` (returns `relate:<n>`, or `undefined` if nothing was written), `db.rollback()`. A failed statement fails the transaction (`transaction failed; rollback required`). `NOT NULL` constraints are checked at `commit()`, not at the statement, and a failed `commit()` already ends the transaction, so a following `rollback()` throws `no transaction`. `executeScript('a; b')` is not atomic: it stops at the first error and keeps the earlier statements.

Graph types work and reject bad data, with two limits: one start label and one end label per relationship type (`duplicate identifying label` otherwise), and `ALTER CURRENT GRAPH TYPE SET` drops every earlier constraint, so run it first. Undeclared labels, types and properties stay allowed. For this game separate constraints are simpler; use a graph type in the content build as a validator:

```cypher
ALTER CURRENT GRAPH TYPE SET {
  (:Course => {id :: STRING IS KEY, name :: STRING NOT NULL}),
  (:Hole => {id :: STRING IS KEY, par :: INTEGER NOT NULL}),
  (:Course)-[:HAS_HOLE => {num :: INTEGER}]->(:Hole)
}
```

## 5. Shot planning (weighted paths)

Signature: `apoc.algo.dijkstra(startNode, endNode, relTypesAndDirections, weightPropertyName, defaultWeight = null) :: (path, weight)`. Filter grammar: `'SHOT>'`, `'<SHOT'`, `'SHOT'`, `'SHOT>|NEXT>'`, `''`. Weights must be finite and >= 0 (`invalid edge weight -1 on property 'neg'`). An edge **without** the property is skipped unless `defaultWeight` is given. Unreachable gives no row; `OPTIONAL CALL` gives `null`.

```cypher
MATCH (s:Pos {id:$s}), (t:Pos {id:$t})
CALL apoc.algo.dijkstra(s, t, 'SHOT>', 'cost') YIELD path, weight
RETURN weight, [n IN nodes(path) | n.id] AS ids,
       [r IN relationships(path) | {club: r.club, carry: r.carry, cost: r.cost}] AS shots
```

Player-aware costs: write a second property once per hole (44 ms for 4,000 edges) and name it in the call. Set it to `null` for clubs not in the bag and those edges vanish.

```cypher
MATCH (:Pos {hole:$hole})-[r:SHOT]->(b:Pos)
SET r.cost_me = r.cost * toFloat($k[r.club]) + CASE b.lie WHEN 'bunker' THEN 0.3 ELSE 0.0 END
```

`$k` is `{dr: 1.2, '5i': 1.05, ...}`. A club missing from `$k` yields `null`, which removes its edges.

"What if I lay up?": best plan for each first club (11 ms):

```cypher
MATCH (s:Pos {id:$s})-[r:SHOT]->(b:Pos), (t:Pos {id:$t})
CALL apoc.algo.dijkstra(b, t, 'SHOT>', 'cost') YIELD path, weight
WITH r.club AS club, r.cost + weight AS total, [b.id] + [n IN tail(nodes(path)) | n.id] AS route
ORDER BY total
WITH club, collect({total: total, route: route})[0] AS best
RETURN club, best.total AS strokes, best.route AS route ORDER BY strokes
```

Risk-aware planning (expected strokes over a dispersion of landings) is not a shortest path. Model `(:Pos)-[:OPTION]->(:Choice {club})-[:OUTCOME {p}]->(:Pos)`, start with `v = 0` at the hole and a high value (8) elsewhere, and repeat this sweep 8-12 times (19 ms each for 1,196 choices). Do it once per hole at load or in the content build:

```cypher
MATCH (a:Pos)-[:OPTION]->(c:Choice)-[o:OUTCOME]->(b:Pos)
WITH a, c, 1.0 + sum(o.p * b.v) AS qv
WITH a, min(qv) AS v SET a.v = v
RETURN count(a) AS n
```

Then rank clubs from where the ball lies with `MATCH (a:Pos {id:$s})-[:OPTION]->(c)-[o:OUTCOME]->(b) RETURN c.club AS club, 1.0 + sum(o.p*b.v) AS strokes ORDER BY strokes`.

Alternatives tested, all slower or weaker than Dijkstra:

| Pattern | Result |
|---|---|
| Enumerate `-[r:SHOT]->{1,2}` / `{1,3}` + `reduce` + `ORDER BY cost LIMIT 1` | 1.4 / 10.8 ms p50; grows by out-degree (~13x) per hop |
| `{1,4}` with `WHERE allReduce(c = 0.0, e IN r \| c + e.cost, c <= $budget)` | prunes while walking: 1.4 / 4.0 / 12.5 ms at budgets 2.0 / 2.6 / 3.0. The only way here to get the k cheapest routes |
| Relaxation in one statement: `UNWIND range(1,6) AS i CALL (i) { ... SET a.w = v ... }` | 85 ms, correct |
| `ANY SHORTEST`, `SHORTEST k`, `ALL SHORTEST`, `shortestPath()` | hop count only, never cost |

Load shot graphs one hole at a time with ids like `hole7/p12`, delete the previous hole's: `MATCH (p:Pos {hole:$old}) DETACH DELETE p`.

## 6. Caddie, unlocks, discovery

```cypher
MATCH (s:Shot {club:$club, lie:$lie})
WITH count(s) AS n, avg(s.carry) AS carry, stDev(s.carry) AS sdCarry, avg(s.side) AS bias, stDev(s.side) AS sdSide,
     percentileCont(s.carry, 0.1) AS p10, percentileCont(s.carry, 0.9) AS p90, avg(s.sg) AS sg
RETURN n, carry, sdCarry, bias, sdSide, p10, p90, sg
```

With no matching shots this returns one row with `n = 0` and null averages; with one shot `stDev` is 0. Blend with a prior until n is about 10.

```cypher
MATCH (s:Shot {lie:$lie})
WITH s.club AS club, count(s) AS n, avg(s.carry) AS carry, stDev(s.carry) AS sdCarry, avg(s.side) AS bias, stDev(s.side) AS sdSide
WHERE n >= 5 AND abs(carry - toFloat($target)) < 2.5 * sdCarry + 10
RETURN club, n, carry, sdCarry, bias, sdSide ORDER BY abs(carry - toFloat($target)) LIMIT 3
```

Unlocks: everything whose direct requirements are all met, then what is still missing for one goal:

```cypher
MATCH (p:Player {id:$me})
MATCH (g:Quest) WHERE NOT EXISTS { (p)-[:COMPLETED]->(g) }
  AND NOT EXISTS { MATCH (g)-[:REQUIRES]->(pre:Quest) WHERE NOT EXISTS { (p)-[:COMPLETED]->(pre) } }
RETURN g.id AS id, g.xp AS xp ORDER BY xp DESC
```

```cypher
MATCH (g:Quest {id:$goal})-[:REQUIRES]->*(pre:Quest)
WITH DISTINCT pre
MATCH (p:Player {id:$me}) WHERE NOT EXISTS { (p)-[:COMPLETED]->(pre) }
RETURN count(pre) AS missing, collect(pre.id) AS ids
```

`->*` includes the goal itself; use `->+` to exclude it. Reach and depth without walking every path: `MATCH p = ANY SHORTEST (g:Quest {id:$goal})-[:REQUIRES]->+(pre:Quest) RETURN count(pre) AS n, max(length(p)) AS depth` (0.12 ms).

Similar holes (0.18 ms brute force for 54 holes, so no index is needed at our size); set `h.vec = vector(h.sg, 6, FLOAT32)` once:

```cypher
MATCH (me:Hole {id:$hole})
MATCH (h:Hole) WHERE h <> me
RETURN h.id AS id, vector.similarity.cosine(h.vec, me.vec) AS s ORDER BY s DESC LIMIT 3
```

```cypher
MATCH (h:Hole) SEARCH h IN (VECTOR INDEX hole_vec FOR $v LIMIT 4) SCORE AS s
RETURN h.id AS id, s
```

Cosine is rescaled to `(1 + cos) / 2`: 0.5 means unrelated. A zero vector is refused.

Full-text guide search. `LIMIT` is mandatory. Strip or escape `+ - ! ( ) { } [ ] ^ " ~ * ? : \ /` in typed text and skip empty input (`Invalid fulltext query '': the query is empty`). `term*`, `term~`, `"a phrase"`, `AND` work. Set the index option `` `fulltext.analyzer`: 'english' `` for stemming.

```cypher
MATCH (f:Fact) SEARCH f IN (FULLTEXT INDEX fact_text FOR $q LIMIT 5) SCORE AS s
MATCH (f)-[:ABOUT]->(x:Feature)
RETURN f.text AS text, x.name AS place, s ORDER BY s DESC
```

Geyser clock:

```cypher
MATCH (f:Feature {id:$feature})
WITH f.lastEruption + duration({minutes:f.meanMin}) AS next
RETURN next, duration.inSeconds(datetime($now), next).minutes AS inMinutes
```

Wildlife draw: `MATCH (s:Species)-[r:SEEN_ON]->(h:Hole {id:$hole}) WITH s, r.p * rand() AS w ORDER BY w DESC LIMIT 1 RETURN s.name AS name`. `rand()` cannot be seeded; draw in JS when a replay must match.

Spatial: `point({longitude, latitude})` distances are metres on a sphere; `point({x, y, z})` is Euclidean and suits our local metre grid. `point.distance`, `point.withinBBox` and `CREATE POINT INDEX` work. Pass points as maps and build them in Cypher (`point($p)`). There are no polygons: test "which zone is the ball in" in JS and pass the zone id.

## 7. Language matrix

OK: quantified paths with group variables `((x)-[r:NEXT]->(y)){1,5}`, inline `WHERE`, `*1..3`; `COUNT{}`, `EXISTS{}`, `COLLECT{}`; `CALL (h) { ... }`, `OPTIONAL CALL`, `CALL {...} IN TRANSACTIONS`; `CASE` (all forms); list and pattern comprehensions, `reduce`, `all/any/none`, slices, map projection, `{a:1} + {b:2}`; `coll.sort/max/min/distinct/indexOf/zip/flatten/insert/remove`; `avg/stDev/stDevP/percentileCont/percentileDisc`; `LET`, `FILTER`, `NEXT`, `UNION`; `FOREACH`; dynamic labels `:$($label)`, types `-[r:$($t)]->`, keys `n[$k]`; `datetime`, `duration`, time zones; `randomUUID()`; `round(x, 2)`; `EXPLAIN` (with `notifications` such as `Unknown label` for typos), `PROFILE` (`envelope.plan`), `db.classify()`.

Exact failures:

| Written | Error | Write instead |
|---|---|---|
| `MATCH p = SHORTEST 1 BY sum(r.cost) ...` | `syntax error: parse error: expected a pattern` | `apoc.algo.dijkstra` |
| `CALL apoc.algo.aStar(...)`, `gds.*`, `allSimplePaths` | `syntax error: ProcedureNotFound: apoc.algo.aStar` | dijkstra, or bounded `{1,n}` |
| `rank() OVER (ORDER BY x)` | `parse error: unexpected token "OVER"` | `collect` after `ORDER BY`, then `UNWIND range(...)` |
| `MATCH (h) WHEN h.par = 3 THEN ...` | `parse error: unexpected token "WHEN"` | `CASE`, or `CALL (h) { WHEN ... THEN RETURN ... ELSE RETURN ... }` |
| `{1,$n}` | `expected RightBrace, got "n" (Parameter)` | interpolate a checked integer |
| `*1..$n` | `InvalidParameterUse: ...` | same, or open with preview `varlen-param-bounds` |
| `{1,600}` | `TraversalDepthExceeded: This query allows paths up to 600 hops...` | lower it, or `maxTraversalDepth` option |
| `SET n.m = {a:1}`, list of lists, `[1,'a']` | `type error: InvalidPropertyType` | flatten, or store `JSON.stringify` text |
| `loft: $l` with `46` under `IS :: FLOAT` | `ConstraintValidationFailed: ... to be of type `FLOAT`, but was of type `INTEGER`` | `toFloat($l)` |
| `MERGE (n:Hole {id:$id})`, null id | `MergeReadOwnWrites: cannot MERGE with null properties` | check in JS |
| missing or `undefined` parameter | `ParameterMissing: Expected parameter(s): id` | pass `null` |
| `exists(n.x)` | `InvalidPropertyExistence: ...no longer supported` | `n.x IS NOT NULL` |
| `RETURN k, avg(x) ORDER BY s.n` | `UndefinedVariable: variable 's' not defined` | order by returned columns |
| `WITH s.club, count(*) AS n` | `NoExpressionAlias` | alias it |
| `vector_distance([..],[..],COSINE)` | `InvalidArgumentType: expected a VECTOR` | wrap in `vector(l, dim, FLOAT32)`; `vector.similarity.*` accepts lists |
| `BEGIN` / `COMMIT` as Cypher | `parse error: unexpected token "BEGIN"` | `db.begin()` |
| `CREATE CONSTRAINT` twice without `IF NOT EXISTS` | `EquivalentSchemaRuleAlreadyExists` | `IF NOT EXISTS` |

Traps with no error:

- **`MATCH (n) RETURN count(n) AS n, COUNT { ()-->() } AS e`** evaluates the subquery once per row: over 5 s (never finished) at 7,000 nodes / 31,000 rels. Write `MATCH (n) WITH count(n) AS n RETURN n, COUNT { ()-->() } AS e` (17 ms).
- JSON has one number type: `3.0` arrives as INTEGER and `7/2` is 3. Put `toFloat()` on every float parameter used in division or under a FLOAT constraint.
- `NaN` and `Infinity` parameters become `null`. `MATCH (h {id:null})` matches nothing.
- `SET n = $row` drops null keys. `SET n = row` also replaces everything; use `+=` to merge.
- `Map`/`Set`/`Date` parameters do not survive `JSON.stringify` usefully; send ISO text and wrap in `datetime()`.
- Integers above 2^53 need `parseEnvelope` from `@relate/relate-wasm/envelope.js`.
- Paths return as a flat list `[node, rel, node, ...]`; vectors as `{type, dim, values}`; temporals as ISO text; points as maps.

The "ops" in relate-examples (`profile`, `checks`) are **not engine features**. They are messages of that app's own worker (`examples/02-wasm-text2cypher/web/engine.js`): `profile` runs counting queries per label and property, `checks` runs data-quality queries. Our worker needs only `open/run/tx/clone/close/mem`.

## 8. Save files and content bundles

1.7.0 cannot export a store from the browser. JSON export and import through Cypher, tested as a round trip of 5,000 shots:

```js
const SAVE = ['Player', 'Round', 'Shot'];
const nodes = await db.query('MATCH (n) WHERE any(l IN labels(n) WHERE l IN $save) RETURN labels(n)[0] AS l, properties(n) AS p', { save: SAVE });
const rels = await db.query('MATCH (a)-[r]->(b) WHERE any(l IN labels(a) WHERE l IN $save) RETURN type(r) AS t, labels(a)[0] AS al, a.id AS a, labels(b)[0] AS bl, b.id AS b, properties(r) AS p', { save: SAVE });
// import: group by label / (t,al,bl), whitelist the names, then in one tx:
//   UNWIND $rows AS row CREATE (n:Shot) SET n = row.p SET n.at = datetime(row.p.at)      <- temporals come back as text
//   UNWIND $rows AS e MATCH (a:Round {id:e.a}) MATCH (b:Shot {id:e.b}) CREATE (a)-[r:HAS_SHOT]->(b) SET r = e.p
```

Build a `.rl` in Python (`pip install relate-db`, import name `relate`, 1.7.0). The native default checkpoint is Parquet, which the browser refuses (`parquet snapshot codec is not compiled into this build ... republish the bundle with relate clone --to-snapshot-format json SOURCE DEST.rl`), so transcode:

```python
import relate, pathlib
db = relate.connect('content.parquet.rl')
db.execute("CREATE CONSTRAINT hole_id FOR (h:Hole) REQUIRE h.id IS UNIQUE")
db.execute("UNWIND $rows AS row CREATE (h:Hole) SET h = row", {"rows": holes})
db.execute("CALL db.checkpoint()"); db.close()
relate.Database.clone_from_bytes(pathlib.Path('content.parquet.rl').read_bytes(), 'content.rl', to_snapshot_format='json')
```

Setting `RELATE_SNAPSHOT_FORMAT=json` in the environment before `import relate` writes a browser-readable `.rl` directly. Both open in WASM with constraints and full-text indexes intact. Two builds of the same content were byte-identical, so the file can be committed. 1,999 nodes / 6,000 rels: 766 KB, 107 KB gzip, 67 KB brotli (the source JSON is 606 KB, 85 KB gzip).

- `RelateDb.openBundle(bytes)`: read-only, in memory, works anywhere. Writes fail with `WriteOnReadOnlyAccessDatabase`.
- `await RelateDb.cloneBundle(bytes, 'opfs://name')`: worker only, writable, only into a name that holds no store (`clone destination already exists`).
- One worker can hold several handles, but a query sees one store. Player data must link to holes and clubs, so keep both in one store.

Recommended: JSON content + `UNWIND` in `load`, with a `(:Meta {id:'content', version})` node; on a version change, `MERGE ... SET +=` the content nodes. Move to `cloneBundle` only if first-run load is a problem on phones.

## 9. What relate-dungeon shows

Relate's own demo game (`extensions/relate-dungeon/src/game.rs`) keeps all state in the store and holds none in the process: each verb is one or a few statements, a move is `DELETE l CREATE (p)-[:LOCATION]->(next)` in one statement, locks are `(:Item)-[:UNLOCKS]->(:Room)`, seeding is idempotent `MERGE` in one transaction, and rel types come from a closed vocabulary, never from player text. After a `DELETE`, carry endpoints with `WITH DISTINCT`: its source warns that an endpoint out of scope can create a null edge silently. The same shapes fit rounds, unlocks and inventory here.

## 10. Risks

- WAL growth without checkpoints slows the next open (section 1).
- Neo4j Labs project: no support commitment assumed; twelve npm versions in five weeks. Pin `1.7.0` exactly and re-run the scripts before upgrading.
- Losing OPFS means losing progress. Persist request + JSON export.
- The engine is a single-writer, whole-graph-in-RAM design (`docs/limitations.md`); at our size that is fine.

Unverified: phone timings; Safari and Firefox behaviour (only Chrome was run); lock release time on Safari; whether browsers cache compiled WASM of this size across visits.

## Sources and scripts

Local: `@relate/relate-wasm` README and `.d.ts`; relate repo `docs/limitations.md`, `docs/api/wasm/spec.md`, `docs/reference/cypher-syntax.md`, ADR-0145, 0823, 0835, 0836, 0870, 0935; relate-examples `NOTES.md` (01, 02, 03); relate-book `web/src/engine`. Overview: https://neo4j.com/labs/genai-ecosystem/relate/ , https://relatedb.ai/ , https://lyonwj.com/blog/relate-embedded-graph-database-ios

1. https://github.com/mdn/browser-compat-data/blob/main/webassembly/fixed-width-SIMD.json (Chrome 91, Firefox 89, Safari 16.4)
2. https://github.com/mdn/browser-compat-data/blob/main/api/FileSystemFileHandle.json ; exclusive lock: https://developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle/createSyncAccessHandle
3. https://webkit.org/blog/12257/the-file-system-access-api-with-origin-private-file-system/
4. https://webkit.org/blog/14403/updates-to-storage-policy/ ; https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria

Scripts in `/tmp/claude-0/s/905186966229/scratchpad/relate-cap/` (temporary): `h.mjs` harness, `gamedata.mjs` content + history + queries, `graphgen.mjs` shot graph + reference Dijkstra, `01-basic` to `11-final`, `build_bundle.py`, `web/` (the Vite app above, `serve.mjs`, and `drive.mjs` to `drive6.mjs`: tabs, OPFS timing, WAL, recovery, `free()`), `verify-doc.mjs` (runs every Cypher block of this file).
