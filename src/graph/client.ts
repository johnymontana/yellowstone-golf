import { type Envelope, GraphError, type Op, type Raw, type Res, type Step } from './protocol.ts';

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
  private readonly bus: BroadcastChannel | null;
  private readonly o: ClientOptions;
  /** Used by `prepare`, which must not wait for the recovery it is part of. */
  private readonly direct: Db = { query: (s) => this.queryNow(s), tx: (s) => this.txNow(s), ask: (s) => this.askNow(s) };

  constructor(o: ClientOptions) {
    this.o = o;
    this.bus = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(`grand-loop:${o.name}`);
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

  async query<T = Record<string, unknown>>(s: Step): Promise<T[]> {
    await this.recovering;
    return this.queryNow<T>(s);
  }

  async tx(steps: Step[]): Promise<Record<string, unknown>[][]> {
    await this.recovering;
    return this.txNow(steps);
  }

  async ask(s: Step): Promise<{ env: Envelope<Record<string, unknown>>; ms: number }> {
    await this.recovering;
    return this.askNow(s);
  }

  memoryBytes(): Promise<number> {
    return this.send({ op: 'mem' }) as Promise<number>;
  }

  async close(): Promise<void> {
    if (this.worker && !this.paused) await this.send({ op: 'close' }, 3000).catch(() => {});
    this.worker?.terminate();
    this.worker = null;
    this.bus?.close();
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

  private async openAndPrepare(steal: boolean, tries: number): Promise<void> {
    this.where = await this.openStore(steal, tries);
    await this.o.prepare(this.direct, this.where);
  }

  private async openStore(steal: boolean, tries: number): Promise<'opfs' | 'memory'> {
    const once = (mode: 'opfs' | 'memory') => this.send({ op: 'open', name: this.o.name, mode, timeoutMs: this.o.statementTimeoutMs }, OPEN_MS);
    this.paused = false;
    this.locked = false;
    for (let i = 0; i < tries; i++) {
      try {
        await once('opfs');
        return 'opfs';
      } catch (e) {
        // Not locked means there is no OPFS here (private window, old browser) or the store cannot be read.
        if (!(e instanceof GraphError) || !e.locked) break;
        this.locked = i === tries - 1;
        if (steal && i === 0) this.bus?.postMessage('release');
        await sleep(150);
      }
    }
    await once('memory');
    return 'memory';
  }

  /** The instance is dead (trap) or stuck: new worker, reopen. OPFS keeps every committed statement. */
  private recover(): Promise<void> {
    return (this.recovering ??= (async () => {
      // A worker killed in the middle of a statement holds its file locks for up to a few seconds.
      const tries = this.where === 'opfs' ? 40 : 1;
      this.stopWorker('the engine was restarted');
      // A crash now and then, from a question typed into the lens for instance, is not a broken engine. One after the other is.
      const now = Date.now();
      this.failures = now - this.failedAt < 60_000 ? this.failures + 1 : 1;
      this.failedAt = now;
      if (this.failures > 5) throw new GraphError('the engine keeps failing');
      await this.openAndPrepare(false, tries);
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
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'graph' });
    w.onmessage = (e: MessageEvent<Res>) => {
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
    w.onerror = (e) => {
      const why = e.message || 'the engine worker failed to start';
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new GraphError(why));
      }
      this.pending.clear();
    };
    return w;
  }
}
