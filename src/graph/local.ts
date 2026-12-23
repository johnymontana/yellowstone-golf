import type { InitInput } from '@relate/relate-wasm';
import type { Timing } from './client.ts';
import { Engine } from './engine.ts';
import type { Connection, Hooks } from './park.ts';
import { type Envelope, GraphError, type Raw, type Step } from './protocol.ts';

/** The engine in this process, for the tests and the content validator: the same statements without a worker around them. */
export class Local implements Connection {
  where: 'opfs' | 'memory' | null = null;
  readonly paused = false;
  readonly locked = false;
  readonly engine: Engine;
  private readonly hooks: Hooks;

  constructor(wasm: InitInput, hooks: Partial<Hooks> = {}) {
    this.engine = new Engine(wasm);
    this.hooks = {
      prepare: async () => {},
      onFull: async () => {},
      onPaused: () => {},
      onRestart: () => {},
      onTiming: () => {},
      ...hooks,
    };
  }

  async open(): Promise<void> {
    await this.engine.open('', 'memory', 2500);
    this.where = 'memory';
    await this.hooks.prepare(this, 'memory');
  }

  private told(s: Step, r: Raw): Envelope<Record<string, unknown>> {
    const env = JSON.parse(r.json) as Envelope<Record<string, unknown>>;
    if (env.error) throw new GraphError(`${s.q}: ${env.error}`);
    const t: Timing = { q: s.q, ms: r.ms, rows: env.rows.length, cypher: s.cypher };
    this.hooks.onTiming(t);
    return env;
  }

  async query<T = Record<string, unknown>>(s: Step): Promise<T[]> {
    return this.told(s, this.engine.run(s)).rows as T[];
  }
  async tx(steps: Step[]): Promise<Record<string, unknown>[][]> {
    if (!steps.length) return [];
    const raw = this.engine.tx(steps);
    this.hooks.onTiming({ q: 'commit', ms: raw.pop()!.ms, rows: 0, cypher: '' });
    return raw.map((r, i) => this.told(steps[i]!, r).rows);
  }
  async ask(s: Step): Promise<{ env: Envelope<Record<string, unknown>>; ms: number }> {
    const r = this.engine.run(s, true);
    return { env: JSON.parse(r.json) as Envelope<Record<string, unknown>>, ms: r.ms };
  }
  async close(): Promise<void> {
    this.engine.close();
  }
}
