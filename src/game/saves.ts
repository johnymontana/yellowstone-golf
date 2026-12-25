/** Rounds put aside: one of each kind, so that a quick hole never costs a Grand Loop. */
import type { Mode } from '../graph/types.ts';
import { parseRound, type Round } from './state.ts';
import { read, readJson, write } from './store.ts';

const MODES: Mode[] = ['loop', 'hole', 'expedition'];
/** From before the kinds were kept apart: one round, of any kind. */
const OLD = 'round';
const keyOf = (m: Mode): string => `round/${m}`;

/** The latest first. */
export function savedRounds(known: Set<string>): Round[] {
  const out = MODES.flatMap((m) => parseRound(read(keyOf(m)), known) ?? []);
  const old = parseRound(read(OLD), known);
  if (old && !out.some((r) => r.setup.mode === old.setup.mode)) out.push(old);
  return out.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
}

/** Takes the place of the last round of its kind; one that is finished only makes room. */
export function putAside(r: Round, now = Date.now()): void {
  const mode = r.setup.mode;
  write(keyOf(mode), r.phase === 'finished' ? null : JSON.stringify({ ...r, at: now }));
  if (readJson<Partial<Round> | null>(OLD, null)?.setup?.mode === mode) write(OLD, null);
}
