/** The field journal: what you have found, and what each find points at next. */
import type { Game } from '../game/game.ts';
import type { FeatureKind, JournalEntry, Ref } from '../graph/types.ts';
import { FULL } from '../graph/words.ts';
import { button, h } from './dom.ts';
import type { Screens } from './screens.ts';

const KIND: Record<FeatureKind, string> = {
  geyser: 'Geysers',
  spring: 'Hot springs',
  mudpot: 'Mudpots',
  terrace: 'Terraces',
  fumarole: 'Steam vents',
  waterfall: 'Waterfalls',
  river: 'Rivers',
  lake: 'Lakes',
  canyon: 'Canyons',
  mountain: 'Mountains',
  rock: 'Rock',
  animal: 'Animals',
  bird: 'Birds',
  fish: 'Fish',
  plant: 'Plants',
  microbe: 'Life in hot water',
  building: 'Buildings',
  road: 'Roads',
  person: 'People',
  event: 'Events',
};
const HOT = new Set<FeatureKind>(['geyser', 'spring', 'mudpot', 'terrace', 'fumarole', 'microbe']);
const MADE = new Set<FeatureKind>(['building', 'road', 'person', 'event']);

/** People and buildings upright, nature in italics, thermal features in the accent: the map's own rule. */
const nameClass = (k: FeatureKind) => `entry-name ${HOT.has(k) ? 'is-hot' : MADE.has(k) ? '' : 'is-wild'}`;

function page(
  e: JournalEntry,
  all: Map<string, JournalEntry>,
  game: Game,
  go: (id: string) => void,
  lens: (r: Ref) => void,
): HTMLElement {
  const links = e.links.filter((l) => all.has(l.to));
  const place = e.hole && game.cardMap.get(e.hole);
  return h(
    'article',
    { class: 'entry' },
    h('p', { class: 'entry-kind' }, KIND[e.kind]),
    h('h3', { class: nameClass(e.kind), tabindex: '-1' }, e.state === 'found' ? e.name : 'Not found yet'),
    e.state === 'clue'
      ? h('p', { class: 'reading' }, e.clue ?? 'Something here is still to be found.')
      : h('p', { class: 'reading' }, e.text ?? ''),
    place ? h('p', { class: 'quiet' }, `Near hole ${place.number}, ${place.name}`) : null,
    links.length
      ? h(
          'div',
          { class: 'entry-links' },
          h('h4', null, 'It leads to'),
          h(
            'ul',
            null,
            links.map((l) => {
              const o = all.get(l.to)!;
              return h(
                'li',
                null,
                h(
                  'button',
                  { type: 'button', class: 'link-row', onclick: () => go(l.to) },
                  h(
                    'span',
                    { class: o.state === 'found' ? nameClass(o.kind) : 'entry-name' },
                    o.state === 'found' ? o.name : 'Something not found yet',
                  ),
                  h('span', { class: 'quiet' }, l.text, l.kind === 'game' ? ' (true in the game only)' : ''),
                ),
              );
            }),
          ),
        )
      : null,
    e.source
      ? h(
          'p',
          { class: 'source' },
          'Source: ',
          h('a', { href: e.source.url, target: '_blank', rel: 'noopener noreferrer' }, e.source.title),
        )
      : null,
    e.state === 'found' && game.graph.ready
      ? button('Look underneath', () => lens({ label: 'Feature', id: e.id }), 'text-button')
      : null,
  );
}

export type JournalState = 'loading' | 'failed' | 'elsewhere' | 'unread' | 'full' | 'empty';

/** Why there is nothing to show. `failed`: the question itself went wrong. */
export function journalState(
  game: Pick<Game, 'graphState'> & { graph: Pick<Game['graph'], 'ready' | 'tab' | 'full'> },
  failed: boolean,
): JournalState {
  const g = game.graph;
  if (g.tab && g.tab !== 'mine') return 'elsewhere';
  if (!g.ready) return game.graphState === 'failed' ? 'failed' : 'loading';
  return failed ? 'unread' : g.full ? 'full' : 'empty';
}
export const NOTHING: Record<JournalState, string> = {
  loading:
    'The journal is still being fetched. You can play meanwhile: what you pass near is written down once it is here.',
  failed: 'The journal could not be fetched. You can go on playing without it, or try again.',
  elsewhere: 'The journal is open in another tab. Strokes in this one are not written down.',
  unread: 'The journal could not be read just now. What you have found is not lost.',
  full: `Nothing yet. ${FULL}`,
  empty: 'Nothing yet. Play a hole, and what you pass near will be written down here.',
};

export function openJournal(screens: Screens, game: Game, lens: (r: Ref) => void, start?: string): void {
  screens.open({ title: 'Field journal', full: true, cls: 'sheet-journal' }, () => {
    const list = h(
      'nav',
      { class: 'entry-list', 'aria-label': 'Entries' },
      h('p', { class: 'quiet' }, 'Opening the journal'),
    );
    const pane = h('div', { class: 'entry-pane' });
    const root = h('div', { class: 'page journal' }, list, pane);
    let turn = 0;
    const fill = async () => {
      const mine = ++turn;
      let failed = false;
      const entries = await game.graph.journal().catch(() => {
        failed = true;
        return [] as JournalEntry[];
      });
      // Two questions may be on their way at once: the later one is right.
      if (mine !== turn) return;
      const all = new Map(entries.map((e) => [e.id, e]));
      const found = entries.filter((e) => e.state === 'found');
      const clues = entries.filter((e) => e.state === 'clue');
      const state = journalState(game, failed);
      // Another tab has the journal: what this one holds is not the player's.
      if (!entries.length || state === 'elsewhere') {
        const act =
          state === 'failed'
            ? button('Try again', () => game.retryGraph(), 'button')
            : state === 'unread'
              ? button('Try again', () => void fill(), 'button')
              : state === 'elsewhere'
                ? button('Play here', () => void game.bringHere(), 'button')
                : null;
        list.replaceChildren(
          h('p', { class: 'reading', role: 'status' }, NOTHING[state]),
          act ? h('div', { class: 'actions' }, act) : '',
        );
        root.classList.add('is-empty');
        root.classList.remove('is-reading');
        pane.replaceChildren();
        return;
      }
      root.classList.remove('is-empty');
      const go = (id: string) => {
        const e = all.get(id);
        if (!e) return;
        root.classList.add('is-reading');
        pane.replaceChildren(
          button('All entries', () => root.classList.remove('is-reading'), 'text-button entry-back'),
          page(e, all, game, go, lens),
        );
        pane.scrollTop = 0;
        for (const b of list.querySelectorAll('button'))
          b.setAttribute('aria-current', String(b.dataset.id === id));
        if (root.classList.contains('is-reading') && innerWidth < 760)
          pane.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true });
      };
      const group = (
        title: string,
        items: JournalEntry[],
        label: (e: JournalEntry) => string,
        cls: (e: JournalEntry) => string,
      ) =>
        items.length
          ? h(
              'section',
              null,
              h('h3', null, title),
              h(
                'ul',
                null,
                items.map((e) =>
                  h(
                    'li',
                    null,
                    h(
                      'button',
                      { type: 'button', 'data-id': e.id, onclick: () => go(e.id) },
                      h('span', { class: cls(e) }, label(e)),
                    ),
                  ),
                ),
              ),
            )
          : null;
      // Two things can share a clue; it is said once.
      const once = clues.filter((e, i) => e.clue && clues.findIndex((o) => o.clue === e.clue) === i);
      const kinds = [...new Set(found.map((e) => e.kind))];
      list.replaceChildren(
        h(
          'p',
          { class: 'lead' },
          found.length
            ? `${found.length} found. ${clues.length} more on the trail.`
            : `Nothing found yet. ${clues.length} on the trail.`,
        ),
        game.graph.full ? h('p', { class: 'quiet' }, FULL) : '',
        ...[
          ...kinds.map((k) =>
            group(
              KIND[k],
              found.filter((e) => e.kind === k),
              (e) => e.name,
              (e) => nameClass(e.kind),
            ),
          ),
          group(
            'On the trail',
            once.slice(0, 14),
            (e) => e.clue!,
            () => 'clue',
          ),
        ].filter((x) => x !== null),
      );
      const first = start ?? (innerWidth >= 760 ? (found[found.length - 1] ?? clues[0])?.id : undefined);
      if (first) go(first);
    };
    void fill();
    const off = game.listen((e) => {
      if (e.type === 'graph') void fill();
    });
    return { el: root, close: off };
  });
}
