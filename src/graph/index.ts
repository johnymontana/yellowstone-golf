/**
 * The game's memory: an embedded Relate graph behind GraphApi. Importing this file costs little; the engine
 * (a worker and about 6 MB of WebAssembly, compressed) is fetched by boot(), after the first playable frame.
 */
import { fileUrl } from '../course/files.ts';
import { Client } from './client.ts';
import type { Content } from './content.ts';
import { Park } from './park.ts';
import { browserStore } from './store.ts';
import { type Units, speak } from './words.ts';

export type * from './types.ts';
export type { Units };

export interface GraphOptions {
  units?: Units;
  /** Readiness, storage or tab ownership changed. */
  onChange?: () => void;
}

/** The full object: GraphApi with its optional parts present. */
export type Graph = Park & { setUnits(u: Units): void };

export function createGraph(o: GraphOptions = {}): Graph {
  if (o.units) speak(o.units);
  const park = new Park({
    connect: (hooks) => new Client({ name: 'grand-loop', statementTimeoutMs: 2500, hangMs: 12_000, ...hooks }),
    content: async () => {
      const r = await fetch(fileUrl('graph/content.json'));
      if (!r.ok) throw new Error(`graph/content.json: HTTP ${r.status}`);
      return (await r.json()) as Content;
    },
    store: browserStore,
    // Best-effort storage can be evicted. Asked for once there is something to lose.
    onWorthKeeping: () => {
      try {
        void navigator.storage?.persist?.().catch(() => false);
      } catch {
        // Some browsers throw at the very name in a private window.
      }
    },
    onChange: o.onChange,
  });
  // A hidden tab may never come back. The checkpoint after each hole covers the rest.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && park.ready && park.storage === 'opfs') void park.rest();
  });
  return Object.assign(park, { setUnits: speak });
}
