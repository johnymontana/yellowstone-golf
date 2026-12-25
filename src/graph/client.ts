import { type Envelope, GraphError, type Op, type Raw, type Res, type Step } from './protocol.ts';
import workerUrl from './worker.ts?worker&url';

/** What the game logic needs from a store. The browser client and the in-process test store both provide it. */
export interface Db {
  query<T = Record<string, unknown>>(s: Step): Promise<T[]>;
  /** Rows of each statement, in order. */
  tx(steps: Step[]): Promise<Record<string, unknown>[][]>;
  /** Read-only, returns the envelope with its error instead of throwing. */
  ask(s: Step): Promise<{ env: Envelope<Record<string, unknown>>; ms: number }>;
}

export interface Timing {
  q: string;
  ms: number;
  rows: number;
  cypher: string;
}

export interface ClientOptions {
  name: string;
  statementTimeoutMs: number;
  /** No answer for this long means the worker is stuck. */
  hangMs: number;
  /** Runs after every opening, before other callers get in: loads content, restores a save. */
  prepare: (db: Db, where: 'opfs' | 'memory') => Promise<void>;
  /** The device is full. `db` can still be read: the moment to take the save out, before going on in memory. */
  onFull: (db: Db) => Promise<void>;
  onPaused: () => void;
  onRestart: () => void;
  onTiming: (t: Timing) => void;
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  hangMs: number;
  timer?: ReturnType<typeof setTimeout>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Loading content is one large transaction; a phone may need this long. */
const LOAD_MS = 90_000;
/** Opening includes the download of the engine. The game is played without it meanwhile, so patience costs nothing. */
const OPEN_MS = 300_000;
/** The worker's own small script says hello when it runs. Without that, nobody is there to be patient with. */
const START_MS = 60_000;
/** What the engine says of itself when a write did not reach the disk, which in practice means that there is no room. */
const lostFooting = (e: unknown): boolean => e instanceof GraphError && /close and reopen/i.test(e.message);
/** A worker killed in the middle of a statement holds its file locks for up to a few seconds. */
const PATIENT = 40;

function channel(name: string): BroadcastChannel | null {
  try {
    return new BroadcastChannel(name);
  } catch {
    // Missing, or refused together with all other storage.
    return null;
  }
}

/**
 * Page side of the engine: request/response over the worker, OPFS with a fallback to memory, one tab at a time
 * with takeover, and a restart when the engine traps or hangs. Protocol tested in docs/research/relate-capabilities.md.
 */
export class Client implements Db {
  where: 'opfs' | 'memory' | null = null;
  /** Another tab took the store. */
  paused = false;
  /** Another tab held the store when this one opened. */
  locked = false;
  private worker: Worker | null = null;
  private seq = 0;
  private readonly pending = new Map<number, Pending>();
  private recovering: Promise<void> | null = null;
  private failures = 0;
  private failedAt = 0;
  private closed = false;
  /** There is a store on the disk that was left for want of room. */
  private left = false;
  private hello: ReturnType<typeof setTimeout> | undefined;
  private readonly bus: BroadcastChannel | null;
  private readonly o: ClientOptions;
  /** Used by `prepare`, which must not wait for the recovery it is part of. */
  private readonly direct: Db = {
    query: (s) => this.queryNow(s),
    tx: (s) => this.txNow(s),
    ask: (s) => this.askNow(s),
  };

  constructor(o: ClientOptions) {
    this.o = o;
    this.bus = channel(`grand-loop:${o.name}`);
    if (this.bus)
      this.bus.onmessage = async (e) => {
        if (e.data !== 'release' || this.where !== 'opfs' || this.paused) return;
        this.paused = true;
        await this.send({ op: 'close' }).catch(() => {});
        this.o.onPaused();
      };
  }

  /** `steal` takes the store from another tab, which then pauses. */
  async open(steal = false): Promise<void> {
    await this.openAndPrepare(steal, steal ? 20 : 5);
  }

  query<T = Record<string, unknown>>(s: Step): Promise<T[]> {
    return this.steady(() => this.queryNow<T>(s));
  }

  tx(steps: Step[]): Promise<Record<string, unknown>[][]> {
    return this.steady(() => this.txNow(steps));
  }

  async ask(s: Step): Promise<{ env: Envelope<Record<string, unknown>>; ms: number }> {
    await this.recovering;
    return this.askNow(s);
  }

  memoryBytes(): Promise<number> {
    return this.send({ op: 'mem' }) as Promise<number>;
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.worker && !this.paused) await this.send({ op: 'close' }, 3000).catch(() => {});
    this.stopWorker('the engine was closed');
    this.bus?.close();
  }

  /** Erase the store that a full disk still holds, and begin again there. Throws if it cannot be erased. */
  async forget(): Promise<void> {
    if (!this.left) return;
    this.stopWorker('starting again');
    const all = await (await navigator.storage.getDirectory()).getDirectoryHandle('relate');
    for (let i = 0; ; i++)
      try {
        await all.removeEntry(this.o.name, { recursive: true });
        break;
      } catch (e) {
        // The worker that has just been stopped lets go of its files a moment later.
        if (i > PATIENT) throw e;
        await sleep(150);
      }
    this.left = false;
    await this.openAndPrepare(false, PATIENT);
  }

  /**
   * A write that did not reach the disk leaves the store refusing everything, reads included, until it is opened
   * again. Open it again and try once more; if the disk still says no, take what is there along and go on in memory.
   */
  private async steady<T>(f: () => Promise<T>): Promise<T> {
    await this.recovering;
    for (let go = 0; ; go++)
      try {
        return await f();
      } catch (e) {
        if (!lostFooting(e) || go > 1) throw e;
        await this.recover(go > 0);
      }
  }

  private async askNow(step: Step): Promise<{ env: Envelope<Record<string, unknown>>; ms: number }> {
    const r = (await this.send({ op: 'run', step, readOnly: true }, this.o.hangMs)) as Raw;
    return { env: JSON.parse(r.json) as Envelope<Record<string, unknown>>, ms: r.ms };
  }

  private async queryNow<T>(step: Step): Promise<T[]> {
    const r = (await this.send({ op: 'run', step }, this.o.hangMs)) as Raw;
    const env = JSON.parse(r.json) as Envelope<T>;
    if (env.error) throw new GraphError(`${step.q}: ${env.error}`);
    this.o.onTiming({ q: step.q, ms: r.ms, rows: env.rows.length, cypher: step.cypher });
    return env.rows;
  }

  private async txNow(steps: Step[]): Promise<Record<string, unknown>[][]> {
    if (!steps.length) return [];
    const raw = (await this.send({ op: 'tx', steps }, LOAD_MS)) as Raw[];
    const commit = raw.pop()!;
    const out = raw.map((r, i) => {
      const env = JSON.parse(r.json) as Envelope<Record<string, unknown>>;
      this.o.onTiming({ q: steps[i]!.q, ms: r.ms, rows: env.rows.length, cypher: steps[i]!.cypher });
      return env.rows;
    });
    this.o.onTiming({ q: 'commit', ms: commit.ms, rows: 0, cypher: '' });
    return out;
  }

  private async openAndPrepare(steal: boolean, tries: number, full = false): Promise<void> {
    this.where = null;
    let where = await this.openStore(steal, tries);
    if (where === 'opfs' && !full)
      try {
        await this.o.prepare(this.direct, where);
        this.where = where;
        return;
      } catch (e) {
        if (!lostFooting(e)) throw e;
        this.stopWorker('the device is full');
        where = await this.openStore(false, PATIENT);
      }
    if (where === 'opfs') {
      await this.o.onFull(this.direct);
      this.stopWorker('the device is full');
      this.left = true;
      await this.openIn('memory');
      where = 'memory';
    }
    await this.o.prepare(this.direct, where);
    this.where = where;
  }

  private openIn(mode: 'opfs' | 'memory'): Promise<unknown> {
    return this.send({ op: 'open', name: this.o.name, mode, timeoutMs: this.o.statementTimeoutMs }, OPEN_MS);
  }

  private async openStore(steal: boolean, tries: number): Promise<'opfs' | 'memory'> {
    this.paused = false;
    this.locked = false;
    for (let i = 0; i < tries; i++) {
      try {
        await this.openIn('opfs');
        return 'opfs';
      } catch (e) {
        // Not locked means there is no OPFS here (private window, old browser) or the store cannot be read.
        if (!(e instanceof GraphError) || !e.locked) break;
        this.locked = i === tries - 1;
        if (steal && i === 0) this.bus?.postMessage('release');
        await sleep(150);
      }
    }
    await this.openIn('memory');
    return 'memory';
  }

  /** The instance is dead (trap), stuck or refuses: new worker, reopen. OPFS keeps every committed statement. */
  private recover(full = false): Promise<void> {
    if (this.closed) return Promise.resolve();
    return (this.recovering ??= (async () => {
      const tries = this.where === 'opfs' ? PATIENT : 1;
      this.stopWorker('the engine was restarted');
      // A crash now and then, from a question typed into the lens for instance, is not a broken engine. One after the other is.
      const now = Date.now();
      this.failures = now - this.failedAt < 60_000 ? this.failures + 1 : 1;
      this.failedAt = now;
      if (this.failures > 5) throw new GraphError('the engine keeps failing');
      await this.openAndPrepare(false, tries, full);
      this.o.onRestart();
    })()
      .catch((e: unknown) => {
        this.stopWorker(String(e));
        this.where = null;
        this.o.onRestart();
      })
      .finally(() => {
        this.recovering = null;
      }));
  }

  private stopWorker(why: string): void {
    clearTimeout(this.hello);
    this.worker?.terminate();
    this.worker = null;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new GraphError(why, true));
    }
    this.pending.clear();
  }

  /** The worker answers in order, so only the oldest request is running and only it gets a watchdog. */
  private watch(): void {
    const head = this.pending.entries().next().value;
    if (!head || head[1].timer || !head[1].hangMs) return;
    const [id, p] = head;
    p.timer = setTimeout(() => {
      if (!this.pending.delete(id)) return;
      p.reject(new GraphError(`no answer in ${p.hangMs} ms`, true));
      void this.recover();
    }, p.hangMs);
  }

  private send(op: Op, hangMs = 0): Promise<unknown> {
    const w = (this.worker ??= this.spawn());
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, hangMs });
      this.watch();
      w.postMessage({ ...op, id });
    });
  }

  private spawn(): Worker {
    let w: Worker;
    try {
      w = new Worker(workerUrl, { type: 'module', name: 'graph' });
    } catch {
      // A frame without an origin of its own may start a worker only from a text it brings along. As a blob, a module does not start there.
      w = new Worker(
        `data:text/javascript,${encodeURIComponent(`import ${JSON.stringify(new URL(workerUrl, location.href).href)};`)}`,
        { type: 'module', name: 'graph' },
      );
    }
    // A worker that cannot start, or that died, answers nobody. Dropped at once, the next request gets a new one.
    const dead = (why: string) => {
      if (this.worker !== w) return;
      this.stopWorker(why);
      if (this.where) void this.recover();
    };
    this.hello = setTimeout(() => dead('the engine worker did not start'), START_MS);
    w.onmessage = (e: MessageEvent<Res>) => {
      clearTimeout(this.hello);
      const m = e.data;
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      this.watch();
      if (m.ok) return p.resolve(m.result);
      p.reject(new GraphError(m.message, m.trap, m.locked));
      if (m.trap) void this.recover();
    };
    w.onerror = (e) => dead(e.message || 'the engine worker failed to start');
    return w;
  }
}
