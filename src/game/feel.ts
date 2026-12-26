/** What a hand feels of the swing, on a device that can shake: Android's browsers do, an iPhone's do not. */
import type { Swing } from '../physics/types.ts';
import { SLIGHT } from './swing.ts';

/** Milliseconds on, off, on, and so forth. */
export type Buzz = readonly number[];

/** The marks on the way back: the power that is marked, all of the swing, and the turn at the top. */
export const MARKS = {
  mark: [9],
  full: [7, 45, 7],
  top: [16],
} as const satisfies Record<string, Buzz>;
export type Mark = keyof typeof MARKS;

/** One short knock for a clean strike, a long dull one for a fat one, a sting for a thin one, two uneven ones off the rim. */
export function strikeBuzz(s: Swing, putt: boolean, bladed = false): Buzz {
  if (putt) return [8];
  const low = s.low ?? 0;
  if (bladed) return [8, 22, 8, 22, 8, 22, 8];
  if (low >= SLIGHT) return [Math.round(45 + 95 * Math.min(1, low * 2))];
  if (low <= -SLIGHT) return [8, 26, 8, 26, 8];
  if (Math.abs(s.off ?? 0) >= 7) return [10, 38, 26];
  return s.strikeQ > 0.985 ? [18] : [28];
}

/** Shake, if the device can and the player wants it. */
export function buzz(b: Buzz, wanted: boolean): void {
  if (!wanted || typeof navigator === 'undefined') return;
  navigator.vibrate?.([...b]);
}
