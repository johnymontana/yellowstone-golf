import type { Game } from '../game/game.ts';
import type { Settings } from '../game/settings.ts';
import { forgetRecords } from '../game/records.ts';
import { loadCopy, makeCopy, shut, shutText } from '../game/savefile.ts';
import { systemStill } from '../game/settings.ts';
import { button, choice, h, show, toggle } from './dom.ts';
import { hasKeys, keyTable } from './keys.ts';
import type { Screens } from './screens.ts';

export const DIFFICULTY = [
  { value: 'casual', label: 'Casual', note: 'Small errors, the line of a putt drawn for you.' },
  { value: 'standard', label: 'Standard', note: 'Fair errors, a putting grid with a hint.' },
  { value: 'pro', label: 'Pro', note: 'Your power is your own, and so is the read.' },
  { value: 'sim', label: 'Sim', note: 'Nothing helps you but your feet. Walk the green to see its slope.' },
] as const;

const SWING = [
  { value: 'flick', label: 'Pull and flick', note: 'Pull back, then flick up through the ball.' },
  {
    value: 'meter',
    label: 'Three taps',
    note: 'Tap low on the screen to start, again for power, again to strike.',
  },
  { value: 'tap', label: 'One tap', note: 'Tap low on the screen for a steady swing at the planned power.' },
] as const;

/** Inside another page's frame downloads may be refused. */
const framed = window.self !== window.top;

/** `onLook`: something changed that the whole page shows. */
export function openSettings(screens: Screens, game: Game, onLook: () => void): void {
  screens.open({ title: 'Settings' }, () => {
    const set = (p: Partial<Settings>) => game.change(p);
    const s = game.settings;
    const pace = choice(
      'Speed of the meter',
      [
        { value: 1, label: 'Normal' },
        { value: 1.5, label: 'Slower' },
        { value: 2.2, label: 'Slowest' },
      ],
      s.meterPace,
      (v) => set({ meterPace: v as Settings['meterPace'] }),
    );
    pace.hidden = s.swing !== 'meter';
    const keys = h('div', null, keyTable(s));
    const save = h('p', { class: 'quiet', role: 'status' });
    /** Says so and answers false when the record is out of reach. `not`: what did not happen. */
    const open = (not: string): boolean => {
      const why = shut(game);
      if (why) save.textContent = shutText(why, not);
      return !why;
    };
    const file = h('input', {
      type: 'file',
      accept: 'application/json,.json',
      class: 'hidden-text',
      tabindex: '-1',
      'aria-hidden': 'true',
      onchange: async (e: Event) => {
        const input = e.target as HTMLInputElement;
        const f = input.files?.[0];
        if (!f) return;
        await load(await f.text());
        // The same file may be chosen again.
        input.value = '';
      },
    });
    const load = async (text: string) => {
      if (!open('nothing was loaded')) return;
      const ok = await loadCopy(game.graph, text);
      if (ok) {
        await game.recordReplaced();
        shown(false);
      }
      save.textContent = ok
        ? 'Your journal, shots and best scores are back.'
        : open('nothing was loaded')
          ? 'That is not a Grand Loop copy. Nothing was changed.'
          : save.textContent;
    };
    // In a frame the save travels as text.
    const text = h('textarea', { rows: '4', spellcheck: 'false', 'aria-label': 'The copy as text' });
    const paper = h(
      'div',
      { class: 'save-text', hidden: true },
      text,
      button('Load this text', () => void load(text.value), 'button button-plain'),
    );
    const shown = (on: boolean, json = '') => {
      text.value = json;
      show(paper, on);
    };
    let sure = false;
    const wipe = button(
      'Forget everything',
      async () => {
        if (!open('nothing was erased')) return;
        if (!sure) {
          sure = true;
          wipe.textContent = 'Tap again to erase shots, journal, scores and rounds';
          return;
        }
        const ok = await game.graph.reset().catch(() => false);
        wipe.textContent = 'Forget everything';
        sure = false;
        if (!ok) {
          if (open('nothing was erased')) save.textContent = shutText('failed', 'nothing was erased');
          return;
        }
        forgetRecords();
        await game.recordReplaced();
        save.textContent = `Shots, journal, best scores and saved rounds are erased. Your settings stay${game.round ? ', and the round you are in goes on' : ''}.`;
      },
      'text-button',
    );
    const here = h(
      'div',
      { class: 'save-here' },
      h(
        'p',
        null,
        'This game is open in another tab, which keeps the record. Strokes here are not remembered.',
      ),
      button(
        'Play here',
        async () => {
          await game.bringHere();
          state();
        },
        'button button-plain',
      ),
    );
    const full = h(
      'p',
      { class: 'save-here' },
      'This device has no room left. What you do from now on is remembered only until you close the game.',
    );
    const state = () => {
      show(here, shut(game) === 'tab');
      show(full, game.graph.full === true);
    };
    state();
    const off = game.listen((e) => {
      if (e.type === 'graph' || e.type === 'tab') state();
    });
    return {
      el: h(
        'div',
        { class: 'page settings' },
        choice('Difficulty', DIFFICULTY, s.difficulty, (v) => set({ difficulty: v })),
        choice('Swing', SWING, s.swing, (v) => {
          set({ swing: v });
          pace.hidden = v !== 'meter';
          keys.replaceChildren(keyTable(game.settings));
        }),
        pace,
        choice(
          'Golfer',
          [
            { value: 'a', label: 'In navy', note: 'From the next hole on.' },
            { value: 'b', label: 'In red', note: 'From the next hole on.' },
          ],
          s.golfer,
          (v) => set({ golfer: v }),
        ),
        toggle('Left-handed', 'Turns the golfer and the gauge round', s.lefty, (v) => {
          set({ lefty: v });
          onLook();
        }),
        choice(
          'Distances',
          [
            { value: 'yards', label: 'Yards and feet' },
            { value: 'metres', label: 'Metres' },
          ],
          s.units,
          (v) => set({ units: v }),
        ),
        h(
          'label',
          { class: 'slider' },
          h('span', null, 'Sound'),
          h('input', {
            type: 'range',
            min: '0',
            max: '1',
            step: '0.05',
            value: String(s.volume),
            oninput: (e: Event) => set({ volume: Number((e.target as HTMLInputElement).value) }),
          }),
        ),
        choice(
          'Picture',
          [
            {
              value: 'auto',
              label: 'Automatic',
              note: `Now ${game.world?.quality.tier ?? 'unknown'}. The choice takes effect when the game is opened again.`,
            },
            {
              value: 'low',
              label: 'Low',
              note: 'For older phones. Takes effect when the game is opened again.',
            },
            { value: 'medium', label: 'Medium', note: 'Takes effect when the game is opened again.' },
            {
              value: 'high',
              label: 'High',
              note: 'For a computer with its own graphics card. Takes effect when the game is opened again.',
            },
          ],
          s.quality,
          (v) => set({ quality: v }),
        ),
        toggle(
          'Reduce motion',
          'Cuts and still views instead of camera moves',
          s.still ?? systemStill(),
          (v) => {
            set({ still: v });
            onLook();
          },
        ),
        toggle('Larger controls', 'Bigger buttons and type, longer pull', s.large, (v) => {
          set({ large: v });
          onLook();
        }),
        h(
          'section',
          { class: 'save' },
          h('h3', null, 'Your record'),
          h(
            'p',
            { class: 'quiet' },
            'Shots, finds and best scores are kept on this device only. Loading a copy puts it in place of what is here.',
          ),
          here,
          full,
          h(
            'div',
            { class: 'actions' },
            button(
              'Save a copy',
              async () => {
                if (!open('no copy was made')) return;
                const json = await makeCopy(game.graph);
                if (!json) {
                  save.textContent = 'The copy could not be made. Nothing was changed.';
                  return;
                }
                if (framed) {
                  const copied = await navigator.clipboard.writeText(json).then(
                    () => true,
                    () => false,
                  );
                  if (!copied) shown(true, json);
                  save.textContent = copied
                    ? 'Copied. Paste it into a note or a file and keep it.'
                    : 'Copy this text and keep it.';
                  return;
                }
                const a = h('a', {
                  href: URL.createObjectURL(new Blob([json], { type: 'application/json' })),
                  download: 'grand-loop.json',
                });
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 1000);
              },
              'button button-plain',
            ),
            button('Load a copy', () => (framed ? shown(true) : file.click()), 'button button-plain'),
            file,
          ),
          paper,
          wipe,
          save,
        ),
        hasKeys() ? h('section', { class: 'save' }, h('h3', null, 'Keys'), keys) : null,
      ),
      close: off,
    };
  });
}
