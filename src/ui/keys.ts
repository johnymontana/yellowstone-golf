/** The keys, for those who have some. What they do is decided in src/game/input.ts and in App.key(). */
import type { Settings } from '../game/settings.ts';
import { h } from './dom.ts';
import type { Screens } from './screens.ts';

let used = false;
if (typeof addEventListener === 'function')
  addEventListener(
    'keydown',
    (e) => {
      // The keyboard on the glass sends events too, into a text field.
      if (
        e.isTrusted &&
        !(e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))
      )
        used = true;
    },
    { capture: true },
  );

/** A mouse stands on a table beside a keyboard; a phone has neither. */
export const hasKeys = (): boolean => used || matchMedia('(any-pointer: fine)').matches;

const swing: Record<Settings['swing'], string> = {
  flick: 'Swing in three presses: start, power, strike',
  meter: 'Swing in three presses: start, power, strike',
  tap: 'Swing at the planned power',
};

export const keyList = (s: Pick<Settings, 'swing'>): [keys: string[], does: string][] => [
  [['Space'], swing[s.swing]],
  [['Space', 'Enter'], 'Skip the fly-over or the flight'],
  [['A', 'D', '\u2190', '\u2192'], 'Turn the aim left or right'],
  [['W', 'S', '\u2191', '\u2193'], 'Aim farther or nearer, off the green'],
  [['Shift'], 'With the keys above: slowly'],
  [['Q', 'E'], 'Longer or shorter club. The mouse wheel does the same'],
  [['1', '\u2013', '5'], 'Kind of shot, in the order of the shot sheet'],
  [['Z', 'X'], 'Bend it more to the left, more to the right'],
  [['F'], 'Look round, and back. The aim keys and the wheel then move the camera'],
  [['R'], 'See the last shot again'],
  [['M'], 'Hole map when it is your shot, else the park map'],
  [['+', '\u2212'], 'On a map: closer, wider. The arrow keys move it'],
  [['J'], 'Field journal'],
  [['C'], 'Scorecard'],
  [['`'], 'Look underneath: the memory of the game'],
  [['Esc'], 'Back, or the menu'],
];

export const keyTable = (s: Pick<Settings, 'swing'>): HTMLElement =>
  h(
    'dl',
    { class: 'keys' },
    keyList(s).map(([k, does]) =>
      h(
        'div',
        null,
        h(
          'dt',
          null,
          k.map((x) => (x === '\u2013' ? x : h('kbd', null, x))),
        ),
        h('dd', null, does),
      ),
    ),
  );

export function openKeys(screens: Screens, s: Pick<Settings, 'swing'>): void {
  screens.open({ title: 'Keys', cls: 'sheet-slip' }, () => ({
    el: h('div', { class: 'page' }, keyTable(s)),
  }));
}
