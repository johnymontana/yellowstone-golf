/** Before a round: which hole, which way round, which tees. The park map does the choosing where there is room. */
import type { TeeId } from '../course/types.ts';
import type { RoundSetup } from '../graph/types.ts';
import type { Game } from '../game/game.ts';
import {
  TEES,
  chooseTee,
  daysRunning,
  expeditionLog,
  firstTee,
  forNew,
  isNew,
  lastWeek,
  standing,
  teeNote,
} from '../game/offer.ts';
import { hash } from '../game/random.ts';
import { bestScore } from '../game/records.ts';
import {
  dayOf,
  expedition,
  loopOrder,
  teeFor,
  type ConditionId,
  type Expedition,
  type HoleCard,
  type Round,
} from '../game/state.ts';
import { dayText, holeLength, prose } from '../game/units.ts';
import type { Difficulty } from '../physics/types.ts';
import { button, choice, h, put } from './dom.ts';
import { parkView } from './maps.ts';
import type { Screens } from './screens.ts';
import { DIFFICULTY } from './settings.ts';

export type Start = (setup: RoundSetup, condition: ConditionId | null) => void;
export type Resume = (r: Round) => void;

const seedNow = () => hash(`${Date.now()}/${Math.random()}`);
const NAME: Record<TeeId, string> = { gold: 'Gold', blue: 'Blue', white: 'White', red: 'Red' };

/** Tees and difficulty side by side in one place, since the one suggests the other. */
class Terms {
  tee: TeeId;
  readonly tees = h('div');
  readonly level: HTMLElement;
  private readonly game: Game;
  private readonly card: () => HoleCard | null;
  private readonly changed: () => void;

  constructor(game: Game, card: () => HoleCard | null, changed: () => void) {
    this.game = game;
    this.card = card;
    this.changed = changed;
    this.tee = firstTee(game.settings.difficulty);
    this.level = choice(
      'Difficulty',
      DIFFICULTY,
      game.settings.difficulty,
      (v) => {
        game.change({ difficulty: v as Difficulty });
        const t = firstTee(v as Difficulty);
        if (t !== this.tee) {
          this.tee = t;
          this.show();
        }
        changed();
      },
      'choice-line',
    );
  }

  /** A first round is played from the tees offered. They stay until the player picks others: the next round is not to be a longer one unasked. */
  keep(): void {
    if (forNew()) chooseTee(this.tee);
  }

  /** Draw the tees again: another hole has other lengths. */
  show(): void {
    const c = this.card();
    const u = this.game.settings.units;
    const list = c ? TEES.filter((t) => c.yards[t] !== undefined) : TEES;
    this.tees.replaceChildren(
      choice(
        'Tees',
        list.map((t) => ({ value: t, label: NAME[t], note: teeNote(t, c, u) })),
        c ? teeFor(c, this.tee) : this.tee,
        (t) => {
          this.tee = t;
          chooseTee(t);
          this.changed();
        },
        'choice-line',
      ),
    );
  }
}

const textOf = (c: HoleCard) => [
  h('span', { class: 'num' }, String(c.number)),
  h('span', { class: 'hole-text' }, h('strong', null, c.name), h('span', null, c.place)),
  h(
    'span',
    { class: 'hole-par' },
    h('span', null, `Par ${c.par}`, h('span', { class: 'hole-best' })),
    h('span', { class: 'hole-len' }),
  ),
];

/** The holes as a list, like the index of a map. Length and best score follow the tees and the difficulty. */
function index(
  game: Game,
  cards: HoleCard[],
  tee: () => TeeId,
  pick?: (id: string) => void,
): { el: HTMLElement; mark(id: string): void; tell(): void } {
  const rows = new Map<string, HTMLElement>();
  const el = h(
    'ol',
    { class: `hole-index ${pick ? '' : 'is-plain'}` },
    cards.map((c) => {
      const kids = textOf(c);
      const row = pick
        ? h('button', { type: 'button', onclick: () => pick(c.id), 'aria-pressed': 'false' }, kids)
        : h('div', { class: 'hole-row' }, kids);
      rows.set(c.id, row);
      return h('li', null, row);
    }),
  );
  const tell = () => {
    for (const c of cards) {
      const row = rows.get(c.id)!;
      const t = teeFor(c, tee());
      const best = bestScore(c.id, t, game.settings.difficulty);
      put(row.querySelector<HTMLElement>('.hole-len')!, holeLength(c.yards[t] ?? 0, game.settings.units));
      put(row.querySelector<HTMLElement>('.hole-best')!, best === null ? '' : `, best ${best}`);
    }
  };
  return { el, tell, mark: (id) => rows.forEach((b, k) => b.setAttribute('aria-pressed', String(k === id))) };
}

/** A round of this kind that was put aside comes before a new one, which would end it. */
function putAside(game: Game, mode: RoundSetup['mode'], resume: Resume): HTMLElement | null {
  const r = game.savedAll().find((x) => x.setup.mode === mode);
  if (!r) return null;
  // The last hole is played: only the end of the round is left to see. A single hole has none worth going back for.
  const over = r.phase === 'holed' && r.index + 1 >= r.setup.holes.length;
  if (over && mode === 'hole') return null;
  const today = dayOf(new Date());
  const of =
    r.setup.day && r.setup.day !== today
      ? `This is the Expedition of ${dayText(r.setup.day.slice(5))}. `
      : '';
  return h(
    'div',
    { class: 'setup-saved' },
    button(over ? 'Finish the round' : `Carry on ${standing(r, game.cardMap)}`, () => resume(r)),
    h('p', { class: 'quiet' }, `${of}Starting a new one below ends it.`),
  );
}

const direct =
  (screens: Screens, game: Game): Resume =>
  (r) => {
    screens.clear();
    void game.resume(r);
  };

export function openSetup(
  screens: Screens,
  game: Game,
  mode: 'loop' | 'hole',
  start: Start,
  resume: Resume = direct(screens, game),
): void {
  screens.open({ title: mode === 'loop' ? 'Grand Loop' : 'One hole', full: true, cls: 'sheet-setup' }, () => {
    const u = game.settings.units;
    let dir: 1 | -1 = 1;
    // The hole behind the title is the one offered, but nobody's first hole should be a hard one.
    let hole =
      game.hole && game.cardMap.has(game.hole.json.id) && mode === 'hole' && !isNew()
        ? game.hole.json.id
        : game.cards[0]!.id;
    const card = () => game.cardMap.get(hole)!;
    const terms = new Terms(
      game,
      () => (mode === 'hole' ? card() : null),
      () => list.tell(),
    );
    const list = index(
      game,
      game.cards,
      () => terms.tee,
      (id) => pick(id),
    );
    const blurb = h('div', { class: 'setup-blurb' });
    const go = button('', () => {
      const holes = mode === 'loop' ? loopOrder(game.cards, hole, dir) : [hole];
      terms.keep();
      start({ mode, holes, tee: terms.tee, difficulty: game.settings.difficulty, seed: seedNow() }, null);
    });
    const map = parkView(screens, game, (id) => pick(id));
    const pick = (id: string) => {
      if (!game.cardMap.has(id)) return;
      hole = id;
      list.mark(id);
      const c = card();
      blurb.replaceChildren(
        h('h3', null, h('span', { class: 'num' }, String(c.number)), ' ', c.name),
        h('p', { class: 'reading' }, prose(c.blurb, u)),
      );
      terms.show();
      go.textContent = mode === 'loop' ? `Start at ${c.name}` : `Play ${c.name}`;
      void map.ready.then((m) => m?.setCurrent(id));
    };
    pick(hole);
    list.tell();
    // Hole 1 from the red tees is what a new player finds chosen, and why.
    const first = !forNew()
      ? ''
      : mode === 'loop'
        ? ' The red tees are a good start: there is less to carry.'
        : 'New here? Hole 1 from the red tees is a good start: there is less to carry.';
    return {
      el: h(
        'div',
        { class: 'page setup' },
        h('div', { class: 'setup-map' }, map.el),
        h(
          'div',
          { class: 'setup-side setup-two' },
          h(
            'div',
            { class: 'setup-top' },
            putAside(game, mode, resume),
            h(
              'p',
              { class: 'reading' },
              mode === 'loop'
                ? `Nine holes, joined by the park road. Start anywhere; after each hole you choose which way the road goes.${first}`
                : first || 'Pick a hole on the map or in the list.',
            ),
          ),
          h('div', { class: 'setup-pick' }, list.el),
          h(
            'div',
            { class: 'setup-how' },
            blurb,
            terms.tees,
            terms.level,
            mode === 'loop'
              ? choice(
                  'Direction',
                  [
                    { value: 1, label: 'Clockwise' },
                    { value: -1, label: 'The other way' },
                  ],
                  1,
                  (v) => (dir = v as 1 | -1),
                  'choice-line choice-way',
                )
              : null,
            h('div', { class: 'actions actions-stick' }, go),
          ),
        ),
      ),
      close: map.destroy,
    };
  });
}

/** What has been played this week, from the results already stored. */
function week(day: string): HTMLElement {
  const log = expeditionLog();
  const n = daysRunning(day, log);
  const name = (d: string, i: number) => (i === 0 ? 'Today' : i === 1 ? 'Yesterday' : dayText(d.slice(5)));
  return h(
    'section',
    { class: 'week' },
    h('h3', null, n > 1 ? `The last seven days, ${n} in a row` : 'The last seven days'),
    h(
      'dl',
      null,
      lastWeek(day, log).map((x, i) =>
        h(
          'div',
          { class: x.result ? '' : 'is-open' },
          h('dt', null, name(x.day, i)),
          h('dd', null, x.result ?? (i === 0 ? 'Still to play' : 'Not played')),
        ),
      ),
    ),
  );
}

/** The daily Expedition: same three holes and weather for everyone today. */
export function openExpedition(
  screens: Screens,
  game: Game,
  start: Start,
  resume: Resume = direct(screens, game),
): void {
  const e: Expedition = expedition(dayOf(new Date()), game.cards);
  screens.open(
    {
      title: 'Expedition',
      side: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }),
      full: true,
      cls: 'sheet-setup',
    },
    () => {
      const cards = e.holes.map((id) => game.cardMap.get(id)!);
      const terms = new Terms(
        game,
        () => null,
        () => list.tell(),
      );
      const list = index(game, cards, () => terms.tee);
      terms.show();
      list.tell();
      const map = parkView(screens, game, () => {});
      void map.ready.then((m) => {
        if (m && e.holes.length > 1) m.setRoute(e.holes[0]!, e.holes.slice(1), 1);
        m?.setCurrent(e.holes[0]!);
      });
      const find = h('p', { class: 'reading setup-find' });
      // One thing to find, the same for everyone: a named feature of the last hole.
      const ask = () =>
        void quarry(game, e).then((q) => {
          if (q)
            find.replaceChildren(
              h('strong', null, 'One thing to find: '),
              `${q.name}, on the last hole.${q.found ? ' You have met it before.' : ''}`,
            );
        });
      ask();
      const off = game.listen((x) => {
        if (x.type === 'graph') ask();
      });
      const done = expeditionLog()[e.day];
      return {
        el: h(
          'div',
          { class: 'page setup' },
          h('div', { class: 'setup-map' }, map.el),
          h(
            'div',
            { class: 'setup-side setup-two setup-day' },
            h(
              'div',
              { class: 'setup-top' },
              putAside(game, 'expedition', resume),
              h('p', { class: 'lead' }, e.condition.name),
              h('p', { class: 'reading' }, e.condition.text),
            ),
            h('div', { class: 'setup-pick' }, list.el, find),
            h(
              'div',
              { class: 'setup-how' },
              terms.tees,
              terms.level,
              week(e.day),
              h(
                'p',
                { class: 'quiet' },
                done
                  ? 'You have played today. Playing again does not change the result.'
                  : 'The same holes and weather for everyone today. A new one tomorrow.',
              ),
              h(
                'div',
                { class: 'actions actions-stick' },
                button('Set out', () => {
                  terms.keep();
                  start(
                    {
                      mode: 'expedition',
                      holes: e.holes,
                      tee: terms.tee,
                      difficulty: game.settings.difficulty,
                      seed: e.seed,
                      day: e.day,
                    },
                    e.condition.id,
                  );
                }),
              ),
            ),
          ),
        ),
        close: () => {
          off();
          map.destroy();
        },
      };
    },
  );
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
