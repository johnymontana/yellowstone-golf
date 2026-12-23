import type { Game } from '../game/game.ts';
import type { Settings } from '../game/settings.ts';
import { systemStill } from '../game/settings.ts';
import { button, choice, h, toggle } from './dom.ts';
import type { Screens } from './screens.ts';

export const DIFFICULTY = [
  { value: 'casual', label: 'Casual', note: 'Small errors, the line of a putt drawn for you.' },
  { value: 'standard', label: 'Standard', note: 'Fair errors, a putting grid with a hint.' },
  { value: 'pro', label: 'Pro', note: 'Your power is your own, and so is the read.' },
  { value: 'sim', label: 'Sim', note: 'Nothing helps you but your feet. Walk the green to see its slope.' },
] as const;

const SWING = [
  { value: 'flick', label: 'Pull and flick', note: 'Pull back, then flick up through the ball.' },
  { value: 'meter', label: 'Three taps', note: 'Tap to start, tap for power, tap to strike.' },
  { value: 'tap', label: 'One tap', note: 'Tap once for a steady swing at the planned power.' },
] as const;

/** Inside another page's frame downloads may be refused. */
const framed = window.self !== window.top;

export function openSettings(screens: Screens, game: Game, onLarge: () => void): void {
  screens.open({ title: 'Settings' }, () => {
    const set = (p: Partial<Settings>) => game.change(p);
    const s = game.settings;
    const pace = choice('Speed of the meter', [{ value: 1, label: 'Normal' }, { value: 1.5, label: 'Slower' }, { value: 2.2, label: 'Slowest' }], s.meterPace, (v) => set({ meterPace: v as Settings['meterPace'] }));
    pace.hidden = s.swing !== 'meter';
    const save = h('p', { class: 'quiet', role: 'status' });
    const file = h('input', { type: 'file', accept: 'application/json,.json', class: 'hidden-text', tabindex: '-1', 'aria-hidden': 'true', onchange: async (e: Event) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (!f) return;
      await load(await f.text());
    } });
    const load = async (text: string) => {
      const ok = await game.graph.importSave(text).catch(() => false);
      save.textContent = ok ? 'Your journal and shots are back.' : 'That is not a Grand Loop save.';
      if (ok) paper.hidden = true;
    };
    // In a frame the save travels as text.
    const text = h('textarea', { rows: '4', spellcheck: 'false', 'aria-label': 'The save as text' });
    const paper = h('div', { class: 'save-text' }, text, button('Load this text', () => void load(text.value), 'button button-plain'));
    paper.hidden = true;
    const show = (json: string) => {
      text.value = json;
      paper.hidden = false;
    };
    let sure = false;
    const wipe = button('Forget everything', async () => {
      if (!sure) {
        sure = true;
        wipe.textContent = 'Tap again to erase shots and journal';
        return;
      }
      await game.graph.reset().catch(() => {});
      wipe.textContent = 'Forget everything';
      sure = false;
      save.textContent = 'Shots and journal erased.';
    }, 'text-button');
    return {
      el: h('div', { class: 'page settings' },
        choice('Difficulty', DIFFICULTY, s.difficulty, (v) => set({ difficulty: v })),
        choice('Swing', SWING, s.swing, (v) => { set({ swing: v }); pace.hidden = v !== 'meter'; }),
        pace,
        choice('Golfer', [{ value: 'a', label: 'In navy', note: 'From the next hole on.' }, { value: 'b', label: 'In red', note: 'From the next hole on.' }], s.golfer, (v) => set({ golfer: v })),
        toggle('Left-handed', 'Turns the golfer and the gauge round', s.lefty, (v) => set({ lefty: v })),
        choice('Distances', [{ value: 'yards', label: 'Yards and feet' }, { value: 'metres', label: 'Metres' }], s.units, (v) => set({ units: v })),
        h('label', { class: 'slider' }, h('span', null, 'Sound'), h('input', { type: 'range', min: '0', max: '1', step: '0.05', value: String(s.volume), oninput: (e: Event) => set({ volume: Number((e.target as HTMLInputElement).value) }) })),
        choice('Picture', [
          { value: 'auto', label: 'Automatic', note: `Now ${game.world?.quality.tier ?? 'unknown'}. The choice takes effect when the game is opened again.` },
          { value: 'low', label: 'Low', note: 'For older phones. Takes effect when the game is opened again.' },
          { value: 'medium', label: 'Medium', note: 'Takes effect when the game is opened again.' },
          { value: 'high', label: 'High', note: 'For a computer with its own graphics card. Takes effect when the game is opened again.' },
        ], s.quality, (v) => set({ quality: v })),
        toggle('Reduce motion', 'Cuts and still views instead of camera moves', s.still ?? systemStill(), (v) => set({ still: v })),
        toggle('Larger controls', 'Bigger buttons and type, longer pull', s.large, (v) => { set({ large: v }); onLarge(); }),
        h('section', { class: 'save' }, h('h3', null, 'Your record'), h('p', { class: 'quiet' }, 'Shots and finds are kept on this device only.'),
          h('div', { class: 'actions' },
            button('Save a copy', async () => {
              const json = await game.graph.exportSave().catch(() => '');
              if (!json) {
                save.textContent = 'There is nothing to save yet.';
                return;
              }
              if (framed) {
                const copied = await navigator.clipboard.writeText(json).then(() => true, () => false);
                if (!copied) show(json);
                save.textContent = copied ? 'Copied. Paste it into a note or a file and keep it.' : 'Copy this text and keep it.';
                return;
              }
              const a = h('a', { href: URL.createObjectURL(new Blob([json], { type: 'application/json' })), download: 'grand-loop.json' });
              a.click();
              setTimeout(() => URL.revokeObjectURL(a.href), 1000);
            }, 'button button-plain'),
            button('Load a copy', () => (framed ? show('') : file.click()), 'button button-plain'), file),
          paper,
          wipe, save)),
    };
  });
}
