import { AIDS, type Aids } from '../game/aids.ts';
import type { Game } from '../game/game.ts';
import type { Settings } from '../game/settings.ts';
import { forgetRecords } from '../game/records.ts';
import { loadCopy, makeCopy, shut, shutText } from '../game/savefile.ts';
import { systemStill } from '../game/settings.ts';
import { button, choice, h, show, toggle } from './dom.ts';
import { hasKeys, keyTable } from './keys.ts';
import { offlineSection } from './offline.ts';
import type { Screens } from './screens.ts';

export const DIFFICULTY = [
  {
    value: 'casual',
    label: 'Casual',
    note: 'Small errors. Flight, power and the line of a putt are drawn for you.',
  },
  {
    value: 'standard',
    label: 'Standard',
    note: 'Fair errors. The arc leaves out the wind and the gauge is for level ground: the rest is up to you.',
  },
  {
    value: 'pro',
    label: 'Pro',
    note: 'Larger errors. You see your start line, the wind and the height, and a grid that fades.',
  },
  {
    value: 'sim',
    label: 'Sim',
    note: 'A distance, the wind and your feet. Walk the green to see its slope.',
  },
] as const;

const SWING = [
  { value: 'flick', label: 'Pull and flick', note: 'Pull back, then flick up through the ball.' },
  {
    value: 'meter',
    label: 'Three taps',
    note: 'Tap low on the screen to start, again for power, again to strike.',
  },
  {
    value: 'tap',
    label: 'One tap',
    note: 'Tap low on the screen: an ordinary swing at the distance you are told.',
  },
] as const;

/** The aids one by one. The words of a value also say what the level itself shows. */
const AID: { [K in keyof Aids]: { name: string; are: readonly [Aids[K], label: string, note: string][] } } = {
  arc: {
    name: 'Flight',
    are: [
      ['full', 'All of it', 'The whole flight, with the wind in it.'],
      ['still', 'No wind', 'The flight as it would be in still air.'],
      ['start', 'Start line', 'Only the way it sets off.'],
      ['none', 'None', 'No flight.'],
    ],
  },
  ring: {
    name: 'Landing ring',
    are: [
      ['steady', 'Steady hand', 'Two of three balls of a practised hand.'],
      ['likely', 'Likely miss', 'Two of three balls of most hands.'],
      ['none', 'None', 'No ring.'],
    ],
  },
  mark: {
    name: 'Power mark',
    are: [
      ['exact', 'Exact', 'The power that this stroke needs.'],
      ['level', 'Level and calm', 'The power for level ground in still air.'],
      ['none', 'None', 'No mark.'],
    ],
  },
  gauge: {
    name: 'Gauge',
    are: [
      ['live', 'Distance', 'The distance runs along with your pull.'],
      ['quarters', 'Quarters', 'Quarters of a swing.'],
    ],
  },
  plays: {
    name: 'Distance',
    are: [
      ['told', 'As it plays', 'What the distance plays with wind and height.'],
      ['parts', 'Wind and height', 'The bare distance, and wind and height beside it.'],
      ['bare', 'Bare', 'The bare distance and the wind.'],
    ],
  },
  lie: {
    name: 'Lie',
    are: [
      ['exact', 'To the yard', 'What the lie takes off, to the yard.'],
      ['range', 'A range', 'What the lie may take off, from and to.'],
      ['words', 'In words', 'How the ball lies, in words.'],
    ],
  },
  green: {
    name: 'Green',
    are: [
      ['line', 'The line', 'The line of the putt.'],
      ['grid', 'Grid', 'A grid with beads that run downhill.'],
      ['fade', 'Grid that fades', 'A grid for six seconds. Walk round to see it again.'],
      ['walk', 'Walk it', 'A grid once you have walked round.'],
    ],
  },
};

/** No aid has a value of this name. */
const BY_LEVEL = 'by-level';

/** One row for each aid, on "By level" until the player sets it. */
function aidRows(game: Game): HTMLElement[] {
  const { difficulty } = game.settings;
  const level = DIFFICULTY.find((d) => d.value === difficulty)!.label;
  return (Object.keys(AID) as (keyof Aids)[]).map((k) => {
    const are = AID[k].are as readonly (readonly [string, string, string])[];
    const own = are.find(([v]) => v === AIDS[difficulty][k])!;
    return choice<string>(
      AID[k].name,
      [
        { value: BY_LEVEL, label: 'By level', note: `${level}: ${own[2]}` },
        ...are.map(([value, label, note]) => ({ value, label, note })),
      ],
      game.settings.aids[k] ?? BY_LEVEL,
      (v) => {
        const { [k]: _, ...rest } = game.settings.aids;
        game.change({ aids: v === BY_LEVEL ? rest : { ...rest, [k]: v } });
      },
    );
  });
}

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
    const aids = h('div', null, aidRows(game));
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
    const offline = offlineSection(game);
    return {
      el: h(
        'div',
        { class: 'page settings' },
        choice('Difficulty', DIFFICULTY, s.difficulty, (v) => {
          set({ difficulty: v });
          aids.replaceChildren(...aidRows(game));
        }),
        h(
          'details',
          { class: 'aids', open: Object.keys(s.aids).length > 0 },
          h('summary', null, 'What you are shown before a stroke'),
          h('p', { class: 'quiet' }, 'Each row follows the difficulty until you set it yourself.'),
          aids,
        ),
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
        'vibrate' in navigator
          ? toggle('Feel the swing', 'Short knocks at the mark, at the top and at the strike', s.buzz, (v) =>
              set({ buzz: v }),
            )
          : null,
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
        offline.el,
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
      close: () => {
        off();
        offline.close();
      },
    };
  });
}
