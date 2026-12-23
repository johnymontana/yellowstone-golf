/** What is put before the player ahead of a round: which hole and tees, and what is known of rounds before. */
import type { TeeId } from '../course/types.ts';
import type { Difficulty } from '../physics/types.ts';
import { current, toParWords, totals, type HoleCard, type Round } from './state.ts';
import { keys, read, readJson, write } from './store.ts';
import { holeLength, type Units } from './units.ts';

export const TEES: readonly TeeId[] = ['gold', 'blue', 'white', 'red'];

/** Tees that suit a difficulty in this thin air, where a good drive flies 290 to 330 yards. */
const SUITS: Record<Difficulty, TeeId> = { casual: 'red', standard: 'blue', pro: 'gold', sim: 'gold' };

/** The tees the player picked, if ever. */
function chosenTee(): TeeId | null {
  const t = readJson<TeeId | null>('tees', null);
  if (t) return TEES.includes(t) ? t : null;
  // Until now the tees were stored with every start, chosen or not. White was what everyone got.
  const old = readJson<TeeId | null>('tee', null);
  return old && old !== 'white' && TEES.includes(old) ? old : null;
}
export const chooseTee = (t: TeeId): void => write('tees', JSON.stringify(t));

/** Nobody has finished a hole here yet. */
export const isNew = (): boolean => !keys().some((k) => k.startsWith('best/') && read(k) !== null);

/** The tees to begin with. A first hole is played from the front, unless the player has said otherwise. */
export const firstTee = (d: Difficulty): TeeId => chosenTee() ?? (isNew() ? 'red' : SUITS[d]);
/** Whether the offer is the one for a first hole. */
export const forNew = (): boolean => isNew() && chosenTee() === null;

const DRIVE = 320;
const NOTES: Record<TeeId, string> = {
  gold: 'The longest. On a par 4, a good drive leaves a full shot.',
  blue: 'Long. On a par 4, a good drive leaves a short iron or a wedge.',
  white: 'Shorter. On a par 4, a good drive leaves a wedge or less.',
  red: 'The shortest. On a par 4, a good drive comes close to the green.',
};

/** What a set of tees means for the player: on one hole, or over a whole round. */
export function teeNote(tee: TeeId, card: Pick<HoleCard, 'par' | 'yards'> | null, u: Units): string {
  if (!card) return NOTES[tee];
  const yards = card.yards[tee] ?? 0;
  const all = holeLength(yards, u);
  if (card.par < 4) return `${all} to the green.`;
  const left = yards - DRIVE;
  // Rounded in the player's own unit: this is a rule of thumb.
  const about = holeLength(left, u).replace(/^\d+/, (n) => String(Math.round(Number(n) / 10) * 10));
  return `${all}. ${left < 35 ? 'A good drive comes close to the green.' : `A good drive leaves about ${about}.`}`;
}

/** Where a saved round stands: "at hole 7, 3 over par". */
export function standing(r: Round, cards: Map<string, HoleCard>): string {
  const s = current(r);
  const t = totals(r.scores);
  const at = `${r.phase === 'holed' ? 'after' : 'at'} hole ${cards.get(s.hole)?.number ?? r.index + 1}`;
  if (t.holes) return `${at}, ${toParWords(t.toPar)}`;
  return s.strokes ? `${at}, ${s.strokes} ${s.strokes === 1 ? 'stroke' : 'strokes'} played` : at;
}

/* Expeditions played, from what is stored: a readable result for each day */

export type ExpeditionLog = Record<string, string>;
export const expeditionLog = (): ExpeditionLog => {
  const log = readJson<unknown>('expeditions', {});
  return log && typeof log === 'object'
    ? Object.fromEntries(Object.entries(log).filter(([, v]) => typeof v === 'string'))
    : {};
};

/** The day before, by the calendar and not by 24 hours: clocks change. */
const before = (day: string, n: number): string => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10);
};

/** The last seven days with their results, today first. */
export const lastWeek = (day: string, log: ExpeditionLog): { day: string; result: string | null }[] =>
  Array.from({ length: 7 }, (_, i) => before(day, i)).map((d) => ({ day: d, result: log[d] ?? null }));

/** Days in a row up to today, or up to yesterday while today is still to be played. */
export function daysRunning(day: string, log: ExpeditionLog): number {
  let n = 0;
  while (log[before(day, n + (log[day] ? 0 : 1))]) n++;
  return n;
}
