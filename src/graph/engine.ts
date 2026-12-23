import init, { RelateDb } from '@relate/relate-wasm';
import type { InitInput } from '@relate/relate-wasm';
import { type Envelope, GraphError, type Raw, type Step } from './protocol.ts';

/**
 * The one owner of a Relate handle. Runs in the worker in the browser and directly in Node for the tests and
 * the content validator, so both exercise the same code. Everything here is synchronous except opening.
 */
export class Engine {
  private db: RelateDb | null = null;
  private memory: WebAssembly.Memory | null = null;
  private readonly wasm: InitInput;
  private timeoutMs = 0;

  constructor(wasm: InitInput) {
    this.wasm = wasm;
  }

  /** `opfs` needs a dedicated worker; a store already open elsewhere throws an error named RelateLocked. */
  async open(name: string, mode: 'opfs' | 'memory', timeoutMs: number): Promise<void> {
    this.memory ??= (await init({ module_or_path: this.wasm })).memory;
    this.close();
    this.db = mode === 'opfs' ? await RelateDb.open(`opfs://${name}`) : new RelateDb();
    this.db.setStatementTimeout((this.timeoutMs = timeoutMs));
  }

  run(s: Step, readOnly = false): Raw {
    if (!this.db) throw new GraphError('the store is not open');
    const t = performance.now();
    const json = this.db.execute(
      s.cypher,
      s.params === undefined ? null : JSON.stringify(s.params),
      readOnly ? { readOnly: true } : null,
    );
    return { json, ms: performance.now() - t };
  }

  /** All statements or none. The last entry is the commit, so callers see what durability cost. */
  tx(steps: Step[]): Raw[] {
    if (!this.db) throw new GraphError('the store is not open');
    this.db.begin();
    // The limit protects against runaway questions; loading content on a slow phone is allowed to take longer.
    this.db.setStatementTimeout(0);
    try {
      const out = steps.map((s) => {
        const r = this.run(s);
        const { error } = JSON.parse(r.json) as Envelope<unknown>;
        if (error) throw new GraphError(`${s.q}: ${error}`);
        return r;
      });
      const t = performance.now();
      this.db.commit();
      out.push({ json: '', ms: performance.now() - t });
      return out;
    } catch (e) {
      try {
        this.db.rollback();
      } catch {
        // A failed commit has already ended the transaction.
      }
      throw e;
    } finally {
      this.db.setStatementTimeout(this.timeoutMs);
    }
  }

  /** free() writes a checkpoint and releases the store's file locks. */
  close(): void {
    this.db?.free();
    this.db = null;
  }

  get memoryBytes(): number {
    return this.memory?.buffer.byteLength ?? 0;
  }
}
