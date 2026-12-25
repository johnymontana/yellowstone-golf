/** Which holes a round goes over: the whole card, one side of it, or those the player picks. */
import type { RoundSetup } from '../graph/types.ts';
import type { HoleCard } from './state.ts';
import { readJson, write } from './store.ts';

/** Holes on one side of a card: Out is the first side, In the second. */
export const SIDE = 9;

export type Stretch = 'all' | 'out' | 'in' | 'own';
type Numbered = Pick<HoleCard, 'id' | 'number'>;

export const isOut = (h: Pick<HoleCard, 'number'>): boolean => h.number <= SIDE;

/** The holes in order of number, one list for each side of the card that has any. */
export function sides<T extends Pick<HoleCard, 'number'>>(
  holes: readonly T[],
): { out: boolean; holes: T[] }[] {
  const all = [...holes].sort((a, b) => a.number - b.number);
  return [true, false]
    .map((out) => ({ out, holes: all.filter((h) => isOut(h) === out) }))
    .filter((s) => s.holes.length);
}

/** Ids of the holes of a stretch, in order of number. */
export function holesOf<T extends Numbered>(
  cards: readonly T[],
  s: Stretch,
  own: readonly string[] = [],
): T[] {
  const ok = (h: T) => (s === 'all' ? true : s === 'own' ? own.includes(h.id) : isOut(h) === (s === 'out'));
  return [...cards].sort((a, b) => a.number - b.number).filter(ok);
}

/** The stretch that a list of holes is, in whatever order they are played. */
export function stretchOf(holes: readonly string[], cards: readonly Numbered[]): Stretch {
  const same = (s: Stretch) => {
    const want = holesOf(cards, s);
    return want.length === holes.length && want.every((h) => holes.includes(h.id));
  };
  return (['all', 'out', 'in'] as const).find(same) ?? 'own';
}

/** What a round is called on the card and in the menus. */
export function roundName(setup: Pick<RoundSetup, 'mode' | 'holes'>, cards: readonly HoleCard[]): string {
  if (setup.mode === 'expedition') return 'Expedition';
  if (setup.mode === 'hole') return cards.find((c) => c.id === setup.holes[0])?.name ?? 'One hole';
  const s = stretchOf(setup.holes, cards);
  return s === 'all'
    ? 'Grand Loop'
    : s === 'out'
      ? 'Front nine'
      : s === 'in'
        ? 'Back nine'
        : `${setup.holes.length} of ${cards.length} holes`;
}

/** What the player chose last time. A choice, not a record: it stays on this device. */
export function lastStretch(cards: readonly Numbered[]): { of: Stretch; own: string[] } {
  const s = readJson<{ of?: Stretch; own?: unknown } | null>('stretch', null);
  const own = Array.isArray(s?.own) ? s.own.filter((id) => cards.some((c) => c.id === id)) : [];
  const of = s?.of && ['all', 'out', 'in', 'own'].includes(s.of) ? s.of : 'all';
  return { of: holesOf(cards, of, own).length ? of : 'all', own };
}
export const keepStretch = (of: Stretch, own: readonly string[]): void =>
  write('stretch', JSON.stringify({ of, own }));
