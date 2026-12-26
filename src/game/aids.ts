/**
 * What the player is shown before a stroke. Each level hides a little more than the one before it, so that a harder one asks
 * for more decisions and not only for a steadier hand. Every row can be set by itself.
 */
import type { Difficulty } from '../physics/types.ts';

export interface Aids {
  /** The flight: all of it, in still air, only the way it sets off, or nothing. */
  arc: 'full' | 'still' | 'start' | 'none';
  /** The ring where it lands: that of a steady hand, that of most hands, or none. */
  ring: 'steady' | 'likely' | 'none';
  /** The mark on the gauge: the power that this stroke needs, the one it would need on level ground in still air, or none. */
  mark: 'exact' | 'level' | 'none';
  /** The gauge: distances that run with the thumb, or only quarters. */
  gauge: 'live' | 'quarters';
  /** What the distance plays: worked out, wind and height beside the bare distance, or the bare distance and the wind. */
  plays: 'told' | 'parts' | 'bare';
  /** What a lie takes off the distance: exactly, between two figures, or in words. */
  lie: 'exact' | 'range' | 'words';
  /** The green: the line of the putt, a grid, a grid that fades, or a grid once one has walked round. */
  green: 'line' | 'grid' | 'fade' | 'walk';
}

export const AIDS: Record<Difficulty, Aids> = {
  casual: {
    arc: 'full',
    ring: 'steady',
    mark: 'exact',
    gauge: 'live',
    plays: 'told',
    lie: 'exact',
    green: 'line',
  },
  standard: {
    arc: 'still',
    ring: 'likely',
    mark: 'level',
    gauge: 'live',
    plays: 'told',
    lie: 'range',
    green: 'grid',
  },
  pro: {
    arc: 'start',
    ring: 'none',
    mark: 'none',
    gauge: 'quarters',
    plays: 'parts',
    lie: 'words',
    green: 'fade',
  },
  sim: {
    arc: 'none',
    ring: 'none',
    mark: 'none',
    gauge: 'quarters',
    plays: 'bare',
    lie: 'words',
    green: 'walk',
  },
};

/** The values of each row, from the most help to the least. */
export const CHOICES: { readonly [K in keyof Aids]: readonly Aids[K][] } = {
  arc: ['full', 'still', 'start', 'none'],
  ring: ['steady', 'likely', 'none'],
  mark: ['exact', 'level', 'none'],
  gauge: ['live', 'quarters'],
  plays: ['told', 'parts', 'bare'],
  lie: ['exact', 'range', 'words'],
  green: ['line', 'grid', 'fade', 'walk'],
};
export const ROWS = Object.keys(CHOICES) as (keyof Aids)[];

/** What is shown: that of the level, and over it what the player has set by hand. */
export const aidsFor = (difficulty: Difficulty, own: Partial<Aids> = {}): Aids => ({
  ...AIDS[difficulty],
  ...own,
});

/** What was stored, without rows and values that this version does not know. */
export function knownAids(own: unknown): Partial<Aids> {
  const was = (own ?? {}) as Record<string, unknown>;
  return Object.fromEntries(
    ROWS.filter((k) => (CHOICES[k] as readonly unknown[]).includes(was[k])).map((k) => [k, was[k]]),
  );
}
