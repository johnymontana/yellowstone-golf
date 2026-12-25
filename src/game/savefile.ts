/** A saved copy: what the graph remembers and the records kept beside it, in one JSON file. */
import type { GraphApi } from '../graph/types.ts';
import { packRecords, unpackRecords } from './records.ts';
import { write } from './store.ts';

/** Why the player's record cannot be read or changed now; null when it can. */
export type Shut = 'tab' | 'loading' | 'failed';
export function shut(g: { graph: GraphApi; graphState: 'loading' | 'ready' | 'failed' }): Shut | null {
  if (g.graph.tab === 'held' || g.graph.tab === 'paused') return 'tab';
  if (g.graph.ready) return null;
  return g.graphState === 'failed' ? 'failed' : 'loading';
}

const WHY: Record<Shut, [why: string, then: string]> = {
  tab: ['Your record is open in another tab', ''],
  loading: ['Your record is still being opened', ' Try again in a moment.'],
  failed: ['Your record could not be opened', ''],
};
/** The reason in words. `not`: what did not happen because of it, "nothing was erased". */
export const shutText = (s: Shut, not: string): string => `${WHY[s][0]}, so ${not}.${WHY[s][1]}`;

/** The copy as text; empty when there is nothing to copy. Copies from before the records were kept read the same without them. */
export async function makeCopy(graph: GraphApi): Promise<string> {
  const json = await graph.exportSave().catch(() => '');
  return json ? JSON.stringify({ ...(JSON.parse(json) as object), records: packRecords() }) : '';
}

const plain = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** What each record holds. The game reads them without asking again. */
function sound(records: unknown): records is Record<string, string> {
  if (!plain(records)) return false;
  return Object.entries(records).every(([k, text]) => {
    if (typeof text !== 'string') return false;
    let v: unknown;
    try {
      v = JSON.parse(text);
    } catch {
      return false;
    }
    if (k.startsWith('best/')) return Number.isInteger(v) && (v as number) > 0;
    if (k === 'explored') return Array.isArray(v) && v.every((x) => typeof x === 'string');
    if (k === 'expeditions') return plain(v) && Object.values(v).every((x) => typeof x === 'string');
    if (k === 'rhythm') return plain(v) && Number.isFinite(v['r']) && Number.isFinite(v['n']);
    return true;
  });
}

/** Put a copy in place of what is here. False, with nothing changed, when it is not one of ours. Rounds in progress stay. */
export async function loadCopy(graph: GraphApi, text: string): Promise<boolean> {
  let all: unknown;
  try {
    all = JSON.parse(text);
  } catch {
    return false;
  }
  if (!plain(all)) return false;
  const { records, ...rest } = all;
  if (records !== undefined && !sound(records)) return false;
  if (!(await graph.importSave(JSON.stringify(rest)).catch(() => false))) return false;
  if (records !== undefined) {
    for (const k of Object.keys(packRecords())) write(k, null);
    unpackRecords(records);
  }
  return true;
}
