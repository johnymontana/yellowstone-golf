/** Before a round: which hole, which way round, which tees. The park map does the choosing where there is room. */
import type { TeeId } from '../course/types.ts';
import type { RoundSetup } from '../graph/types.ts';
import type { Game } from '../game/game.ts';
import { dayOf, expedition, loopOrder, teeFor, type ConditionId, type Expedition, type HoleCard } from '../game/state.ts';
import type { Difficulty } from '../physics/types.ts';
import { hash } from '../game/random.ts';
import { readJson, write } from '../game/store.ts';
import { button, choice, h } from './dom.ts';
import { parkView } from './maps.ts';
import type { Screens } from './screens.ts';
import { DIFFICULTY } from './settings.ts';

export type Start = (setup: RoundSetup, condition: ConditionId | null) => void;

const TEES: { value: TeeId; label: string; note: string }[] = [
  { value: 'gold', label: 'Gold', note: 'The longest. For a driver that carries 270 yards.' },
  { value: 'blue', label: 'Blue', note: 'Long.' },
  { value: 'white', label: 'White', note: 'The usual tees.' },
  { value: 'red', label: 'Red', note: 'The shortest, and the best place to start.' },
];

const seedNow = () => hash(`${Date.now()}/${Math.random()}`);
const lastTee = (): TeeId => {
  const t = readJson<TeeId>('tee', 'white');
  return TEES.some((x) => x.value === t) ? t : 'white';
};

function teeChoice(tee: TeeId, card: () => HoleCard | null, set: (t: TeeId) => void): HTMLElement {
  const c = card();
  const list = c ? TEES.filter((t) => c.yards[t.value] !== undefined) : TEES;
  const at = c ? teeFor(c, tee) : tee;
  return choice('Tees', list.map((t) => ({ ...t, note: c ? `${c.yards[t.value]} yards. ${t.note}` : t.note })), at, set);
}

/** The holes as a list, like the index of a map. */
function index(cards: HoleCard[], chosen: string, tee: () => TeeId, pick: (id: string) => void): { el: HTMLElement; mark(id: string): void } {
  const rows = new Map<string, HTMLButtonElement>();
  const best = (id: string) => readJson<number | null>(`best/${id}`, null);
  const el = h('ol', { class: 'hole-index' }, cards.map((c) => {
    const b = h('button', { type: 'button', onclick: () => pick(c.id), 'aria-pressed': String(c.id === chosen) },
      h('span', { class: 'num' }, String(c.number)),
      h('span', { class: 'hole-text' }, h('strong', null, c.name), h('span', null, c.place)),
      h('span', { class: 'hole-par' }, `Par ${c.par}`, h('span', null, best(c.id) !== null ? `Best ${best(c.id)}` : `${c.yards[teeFor(c, tee())] ?? ''} yd`)));
    rows.set(c.id, b);
    return h('li', null, b);
  }));
  return { el, mark: (id) => rows.forEach((b, k) => b.setAttribute('aria-pressed', String(k === id))) };
}

export function openSetup(screens: Screens, game: Game, mode: 'loop' | 'hole', start: Start): void {
  screens.open({ title: mode === 'loop' ? 'Grand Loop' : 'One hole', full: true, cls: 'sheet-setup' }, () => {
    let tee = lastTee();
    let dir: 1 | -1 = 1;
    let hole = game.hole && game.cardMap.has(game.hole.json.id) && mode === 'hole' ? game.hole.json.id : game.cards[0]!.id;
    const card = () => game.cardMap.get(hole)!;
    const blurb = h('div', { class: 'setup-blurb' });
    const tees = h('div');
    const go = button('', () => {
      write('tee', JSON.stringify(tee));
      const holes = mode === 'loop' ? loopOrder(game.cards, hole, dir) : [hole];
      start({ mode, holes, tee, difficulty: game.settings.difficulty, seed: seedNow() }, null);
    });
    const map = parkView(game, (id) => pick(id));
    const list = index(game.cards, hole, () => tee, (id) => pick(id));
    const pick = (id: string) => {
      if (!game.cardMap.has(id)) return;
      hole = id;
      list.mark(id);
      const c = card();
      blurb.replaceChildren(h('h3', null, h('span', { class: 'num' }, String(c.number)), ' ', c.name), h('p', { class: 'reading' }, c.blurb));
      tees.replaceChildren(teeChoice(tee, () => (mode === 'hole' ? c : null), (t) => (tee = t)));
      go.textContent = mode === 'loop' ? `Start at ${c.name}` : `Play ${c.name}`;
      void map.ready.then((m) => m?.setCurrent(id));
    };
    pick(hole);
    return {
      el: h('div', { class: 'page setup' },
        h('div', { class: 'setup-map' }, map.el),
        h('div', { class: 'setup-side' },
          h('p', { class: 'reading' }, mode === 'loop' ? 'Nine holes, joined by the park road. Start anywhere; after each hole you choose which way the road goes.' : 'Pick a hole on the map or in the list.'),
          list.el, blurb,
          mode === 'loop' ? choice('Direction', [{ value: 1, label: 'Clockwise' }, { value: -1, label: 'The other way' }], 1, (v) => (dir = v as 1 | -1)) : null,
          tees,
          choice('Difficulty', DIFFICULTY, game.settings.difficulty, (v) => game.change({ difficulty: v as Difficulty })),
          h('div', { class: 'actions actions-stick' }, go))),
      close: map.destroy,
    };
  });
}

/** The daily Expedition: same three holes and weather for everyone today. */
export function openExpedition(screens: Screens, game: Game, start: Start): void {
  const e: Expedition = expedition(dayOf(new Date()), game.cards);
  screens.open({ title: 'Expedition', side: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }), full: true, cls: 'sheet-setup' }, () => {
    let tee = lastTee();
    const map = parkView(game, () => {});
    void map.ready.then((m) => {
      if (m && e.holes.length > 1) m.setRoute(e.holes[0]!, e.holes.slice(1), 1);
      m?.setCurrent(e.holes[0]!);
    });
    const find = h('p', { class: 'reading' });
    // One thing to find, the same for everyone: a named feature of the last hole.
    const ask = () => void quarry(game, e).then((q) => {
      if (q) find.replaceChildren(h('strong', null, 'One thing to find: '), `${q.name}, on the last hole.${q.found ? ' You have met it before.' : ''}`);
    });
    ask();
    const off = game.listen((x) => {
      if (x.type === 'graph') ask();
    });
    const done = readJson<Record<string, string>>('expeditions', {})[e.day];
    return {
      el: h('div', { class: 'page setup' },
        h('div', { class: 'setup-map' }, map.el),
        h('div', { class: 'setup-side' },
          h('p', { class: 'lead' }, e.condition.name), h('p', { class: 'reading' }, e.condition.text),
          h('ol', { class: 'hole-index is-plain' }, e.holes.map((id) => {
            const c = game.cardMap.get(id)!;
            return h('li', null, h('span', { class: 'num' }, String(c.number)), h('span', { class: 'hole-text' }, h('strong', null, c.name), h('span', null, c.place)), h('span', { class: 'hole-par' }, `Par ${c.par}`, h('span', null, `${c.yards[teeFor(c, tee)] ?? ''} yd`)));
          })),
          find,
          h('p', { class: 'quiet' }, done ? `You have played today: ${done}. Playing again does not change it.` : 'The same holes and weather for everyone today. A new one tomorrow.'),
          teeChoice(tee, () => null, (t) => (tee = t)),
          h('div', { class: 'actions actions-stick' }, button('Set out', () => {
            write('tee', JSON.stringify(tee));
            start({ mode: 'expedition', holes: e.holes, tee, difficulty: game.settings.difficulty, seed: e.seed }, e.condition.id);
          })))),
      close: () => {
        off();
        map.destroy();
      },
    };
  });
}

/** What today's Expedition asks everyone to find: one of the things to be met on its last hole. */
export async function quarry(game: Game, e: Expedition): Promise<{ name: string; found: boolean } | null> {
  try {
    const hole = e.holes[e.holes.length - 1]!;
    const seen = (await game.graph.sights?.(hole)) ?? [];
    const list = seen.filter((s) => s.how !== 'ball').sort((a, b) => a.id.localeCompare(b.id));
    const s = list[e.seed % list.length];
    return s ? { name: s.name, found: s.found } : null;
  } catch {
    return null;
  }
}
