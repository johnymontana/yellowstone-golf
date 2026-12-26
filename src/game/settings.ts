import type { Difficulty } from '../physics/types.ts';
import type { Tier } from '../render/quality.ts';
import { knownAids, type Aids } from './aids.ts';
import { readJson, write } from './store.ts';

export type SwingMethod = 'flick' | 'meter' | 'tap';

export interface Settings {
  difficulty: Difficulty;
  swing: SwingMethod;
  lefty: boolean;
  /** Which of the two figures plays. */
  golfer: 'a' | 'b';
  units: 'yards' | 'metres';
  /** 0-1 */
  volume: number;
  quality: 'auto' | Tier;
  /** Null follows the device. */
  still: boolean | null;
  large: boolean;
  /** Slower meter for players who need more time. */
  meterPace: 1 | 1.5 | 2.2;
  /** Aids set by hand; the others follow the level. */
  aids: Partial<Aids>;
  /** Feel the swing, on a device that can shake. */
  buzz: boolean;
}

export const DEFAULTS: Settings = {
  difficulty: 'standard',
  swing: 'flick',
  lefty: false,
  golfer: 'a',
  units: 'yards',
  volume: 0.8,
  quality: 'auto',
  still: null,
  large: false,
  meterPace: 1,
  aids: {},
  buzz: true,
};

export function loadSettings(): Settings {
  const s = { ...DEFAULTS, ...readJson<Partial<Settings>>('settings', {}) };
  const one = <K extends keyof Settings>(k: K, ok: readonly Settings[K][]) => {
    if (!ok.includes(s[k])) s[k] = DEFAULTS[k];
  };
  one('difficulty', ['casual', 'standard', 'pro', 'sim']);
  one('swing', ['flick', 'meter', 'tap']);
  one('golfer', ['a', 'b']);
  one('units', ['yards', 'metres']);
  one('quality', ['auto', 'low', 'medium', 'high']);
  one('meterPace', [1, 1.5, 2.2]);
  s.aids = knownAids(s.aids);
  s.buzz = s.buzz !== false;
  if (!(s.volume >= 0 && s.volume <= 1)) s.volume = DEFAULTS.volume;
  return s;
}

export const saveSettings = (s: Settings): void => write('settings', JSON.stringify(s));

export const systemStill = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
export const isStill = (s: Settings): boolean => s.still ?? systemStill();
