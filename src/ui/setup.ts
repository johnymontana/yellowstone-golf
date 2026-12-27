/** Before a round: which hole, which way round, which tees. The park map does the choosing where there is room. */
import type { TeeId } from '../course/types.ts';
import type { RoundSetup } from '../graph/types.ts';
import { cap, count } from '../graph/words.ts';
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
import { SIDE, holesOf, keepStretch, lastStretch, roundName, sides, type Stretch } from '../game/stretch.ts';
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
import { reach, reachText } from './offline.ts';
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
function index(game: Game, cards: HoleCard[], tee: () => TeeId): { el: HTMLElement; tell(): void } {
  const rows = new Map<string, HTMLElement>();
  const el = h(
    'ol',
    { class: 'hole-index is-plain' },
    cards.map((c) => {
      const row = h('div', { class: 'hole-row' }, textOf(c));
      rows.set(c.id, row);
      return h('li', null, row);
    }),
  );
  const tell = () => {
    for (const c of cards) {
      const row = rows.get(c.id)!;
      const t = teeFor(c, tee());
      const best = bestScore(c.id, t, game.settings.difficulty);
      put(
        row.querySelector<HTMLElement>('.hole-len')!,
        reach(c.id) || holeLength(c.yards[t] ?? 0, game.settings.units),
      );
      put(row.querySelector<HTMLElement>('.hole-best')!, best === null ? '' : `, best ${best}`);
    }
  };
  return { el, tell };
}

/** A round of this kind that was put aside comes before a new one, which would end it. */
function putAside(game: Game, mode: RoundSetup['mode'], resume: Resume): HTMLElement | null {
  const r = game.savedAll().find((x) => x.setup.mode === mode);
  if (!r) return null;
  // The last hole is played: only the end of the round is left to see. A single hole has none worth going back for.
  const over = r.phase === 'holed' && r.index + 1 >= r.setup.holes.length;
  if (over && mode === 'hole') return null;
  const today = dayOf(new Date());
  const name = roundName(r.setup, game.cards);
  const of =
    r.setup.day && r.setup.day !== today
      ? `This is the Expedition of ${dayText(r.setup.day.slice(5))}. `
      : mode === 'loop' && name !== 'Grand Loop'
        ? `This is a round over ${/nine$/.test(name) ? `the ${name.toLowerCase()}` : name}. `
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

const RANGE = (cards: readonly HoleCard[]) => `${cards[0]!.name} to ${cards[cards.length - 1]!.name}`;

/**
 * All holes in one look: the two sides of the card beside each other, as on paper. What is chosen is one hole, or for a
 * round of one's own any number of them.
 */
function board(
  game: Game,
  tee: () => TeeId,
  pick: (id: string) => void,
): { el: HTMLElement; mark(first: string | null, played: readonly string[]): void; tell(): void } {
  const rows = new Map<string, HTMLElement>();
  const heads: [HTMLElement, HoleCard[]][] = [];
  const both = sides(game.cards);
  const el = h(
    'div',
    { class: `board ${both.length > 1 ? 'is-two' : ''}` },
    both.map(({ out, holes }) => {
      const sum = h('span');
      heads.push([sum, holes]);
      return h(
        'section',
        null,
        both.length > 1 ? h('h3', null, h('strong', null, out ? 'Out' : 'In'), sum) : null,
        h(
          'ol',
          { class: 'hole-index is-tight' },
          holes.map((c) => {
            const row = h(
              'button',
              { type: 'button', onclick: () => pick(c.id), 'aria-pressed': 'false' },
              h('span', { class: 'num' }, String(c.number)),
              h('span', { class: 'hole-text' }, h('strong', null, c.name), h('span', { class: 'hole-len' })),
            );
            rows.set(c.id, row);
            return h('li', null, row);
          }),
        ),
      );
    }),
  );
  const tell = () => {
    const u = game.settings.units;
    const yards = (c: HoleCard) => c.yards[teeFor(c, tee())] ?? 0;
    for (const c of game.cards) {
      const best = bestScore(c.id, teeFor(c, tee()), game.settings.difficulty);
      put(
        rows.get(c.id)!.querySelector<HTMLElement>('.hole-len')!,
        reach(c.id) ||
          `Par\u00a0${c.par}, ${holeLength(yards(c), u)}${best === null ? '' : `, best ${best}`}`,
      );
    }
    for (const [e, holes] of heads)
      put(
        e,
        `Par ${holes.reduce((n, c) => n + c.par, 0)}, ${holeLength(
          holes.reduce((n, c) => n + yards(c), 0),
          u,
        ).replace(/\d+/, (n) => Number(n).toLocaleString('en-US'))}`,
      );
  };
  return {
    el,
    tell,
    mark: (first, played) => {
      for (const [id, b] of rows) {
        const on = played.length > 1 ? played.includes(id) : id === first;
        b.setAttribute('aria-pressed', String(first === null ? played.includes(id) : id === first));
        b.classList.toggle('is-away', played.length > 0 && !on);
      }
    },
  };
}

export function openSetup(
  screens: Screens,
  game: Game,
  mode: 'loop' | 'hole',
  start: Start,
  resume: Resume = direct(screens, game),
): void {
  screens.open({ title: mode === 'loop' ? 'Grand Loop' : 'One hole', full: true, cls: 'sheet-setup' }, () => {
    const u = game.settings.units;
    const long = mode === 'loop' && game.cards.length > SIDE;
    const last = lastStretch(game.cards);
    let of: Stretch = long ? last.of : 'all';
    let own = last.own;
    let dir: 1 | -1 = 1;
    // The hole behind the title is the one offered, but nobody's first hole should be a hard one.
    let hole =
      game.hole && game.cardMap.has(game.hole.json.id) && mode === 'hole' && !isNew()
        ? game.hole.json.id
        : holesOf(game.cards, of, own)[0]!.id;
    // Without a network, one that will open.
    if (reach(hole)) hole = holesOf(game.cards, of, own).find((c) => !reach(c.id))?.id ?? hole;
    const card = () => game.cardMap.get(hole)!;
    const played = () => (mode === 'hole' ? [hole] : holesOf(game.cards, of, own).map((c) => c.id));
    const terms = new Terms(
      game,
      () => (mode === 'hole' ? card() : null),
      () => list.tell(),
    );
    const list = board(
      game,
      () => terms.tee,
      (id) => pick(id),
    );
    const blurb = h('div', { class: 'setup-blurb' });
    const go = button('', () => {
      const ids = played();
      if (!ids.length) return;
      const holes =
        mode === 'loop'
          ? loopOrder(
              game.cards.filter((c) => ids.includes(c.id)),
              hole,
              dir,
            )
          : ids;
      terms.keep();
      if (long) keepStretch(of, own);
      start({ mode, holes, tee: terms.tee, difficulty: game.settings.difficulty, seed: seedNow() }, null);
    });
    const map = parkView(screens, game, (id) => pick(id));
    const show = () => {
      const ids = played();
      const c = card();
      list.mark(of === 'own' ? null : hole, mode === 'hole' ? [] : ids);
      blurb.replaceChildren(
        h('h3', null, h('span', { class: 'num' }, String(c.number)), ' ', c.name),
        h('p', { class: 'setup-place' }, c.place),
        h('p', { class: 'reading' }, prose(c.blurb, u)),
      );
      terms.show();
      go.disabled = !ids.length;
      go.textContent = !ids.length
        ? 'Pick a hole or more'
        : mode === 'hole'
          ? `Play ${c.name}`
          : of === 'own'
            ? `Play ${count(ids.length)} ${ids.length === 1 ? 'hole' : 'holes'}, from ${c.name}`
            : `Start at ${c.name}`;
      void map.ready.then((m) => {
        m?.setCurrent(ids.length ? hole : null);
        m?.setPlayed(mode === 'hole' ? null : ids);
      });
    };
    const pick = (id: string) => {
      if (!game.cardMap.has(id)) return;
      if (of === 'own') {
        own = own.includes(id) ? own.filter((x) => x !== id) : [...own, id];
        // The first one picked is the first one played.
        hole = own.includes(hole) ? hole : (own[0] ?? id);
      } else {
        // A hole on the other side of the card: the round goes over that side, then.
        if (!played().includes(id) && mode === 'loop') stretch(of === 'out' ? 'in' : 'out');
        hole = id;
      }
      show();
    };
    const stretch = (s: Stretch) => {
      of = s;
      const ids = played();
      if (!ids.includes(hole)) hole = s === 'own' ? (own[0] ?? hole) : ids[0]!;
      const r = way?.querySelector<HTMLInputElement>(`input[value="${s}"]`);
      if (r && !r.checked) {
        r.checked = true;
        put(way!.querySelector<HTMLElement>('.choice-note')!, notes[s]);
      }
      show();
    };
    const [out, home] = [holesOf(game.cards, 'out'), holesOf(game.cards, 'in')];
    const notes: Record<Stretch, string> = {
      all: 'Start anywhere. You choose the road as you go.',
      out: `${RANGE(out)}. Start at any of them.`,
      in: long ? `${RANGE(home)}. Start at any of them.` : '',
      own: 'Tap the holes you want. You start at the first.',
    };
    const way = long
      ? choice(
          'Round',
          [
            { value: 'all' as Stretch, label: `All ${game.cards.length}`, note: notes.all },
            { value: 'out' as Stretch, label: 'Front nine', note: notes.out },
            { value: 'in' as Stretch, label: 'Back nine', note: notes.in },
            { value: 'own' as Stretch, label: 'Your own', note: notes.own },
          ],
          of,
          (v) => stretch(v),
          'choice-stretch',
        )
      : null;
    show();
    list.tell();
    const away = reachText(game);
    // Hole 1 from the red tees is what a new player finds chosen, and why.
    const text =
      mode === 'hole'
        ? forNew() && !away
          ? 'New here? Hole 1 from the red tees is a good start: there is less to carry.'
          : 'Pick a hole on the map or in the list.'
        : [
            long ? '' : `${cap(count(game.cards.length))} holes, joined by the park road. ${notes.all}`,
            forNew() ? 'New here? The red tees are a good start: there is less to carry.' : '',
          ]
            .join(' ')
            .trim();
    return {
      el: h(
        'div',
        { class: 'page setup' },
        h('div', { class: 'setup-map' }, map.el),
        h(
          'div',
          { class: 'setup-side setup-two setup-board' },
          h(
            'div',
            { class: 'setup-top' },
            putAside(game, mode, resume),
            text ? h('p', { class: 'reading' }, text) : null,
            away ? h('p', { class: 'reading' }, away) : null,
            way,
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
                  'Order',
                  [
                    { value: 1, label: 'As numbered' },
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
      const away = reachText(game);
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
              away ? h('p', { class: 'reading' }, away) : null,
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
