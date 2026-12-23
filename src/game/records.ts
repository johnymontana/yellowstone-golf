/** What is kept outside the graph: best scores, holes seen, Expeditions played. */
import type { TeeId } from '../course/types.ts';
import type { Difficulty } from '../physics/types.ts';
import { keys, read, readJson, write } from './store.ts';

const bestKey = (hole: string, tee: TeeId, difficulty: Difficulty): string =>
  `best/${hole}/${tee}/${difficulty}`;

/** Fewest strokes on a hole from this tee at this difficulty. Scores from before the two were told apart count as white, Standard. */
export function bestScore(hole: string, tee: TeeId, difficulty: Difficulty): number | null {
  const now = readJson<number | null>(bestKey(hole, tee, difficulty), null);
  const old =
    tee === 'white' && difficulty === 'standard' ? readJson<number | null>(`best/${hole}`, null) : null;
  return now === null ? old : old === null ? now : Math.min(now, old);
}

export function setBest(hole: string, tee: TeeId, difficulty: Difficulty, strokes: number): void {
  const was = bestScore(hole, tee, difficulty);
  if (was === null || strokes < was) write(bestKey(hole, tee, difficulty), String(strokes));
}

/** The keys that are a record of play, and not a choice the player made. */
const isRecord = (k: string): boolean =>
  /^(best\/|round(\/|$)|waiting\/|explored$|expeditions$|played$|rhythm$)/.test(k);
/** Rounds under way, and what the graph has not heard yet, stay on this device. */
const travels = (k: string): boolean => isRecord(k) && !/^(round|waiting)/.test(k);

/** Records that travel with a saved copy: all but the rounds in progress. */
export function packRecords(): Record<string, string> {
  return Object.fromEntries(
    keys()
      .filter(travels)
      .map((k) => [k, read(k)!]),
  );
}

export function unpackRecords(data: unknown): void {
  if (!data || typeof data !== 'object') return;
  for (const [k, v] of Object.entries(data))
    if (travels(k) && typeof v === 'string' && v.length < 20_000) write(k, v);
}

export function forgetRecords(): void {
  for (const k of keys()) if (isRecord(k)) write(k, null);
}
