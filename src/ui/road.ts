/** Between holes: the camera draws back to the park map and the road is inked in. */
import type { Game } from '../game/game.ts';
import { isStill } from '../game/settings.ts';
import { forks } from '../game/state.ts';
import { byRoad, onFoot, prose, wayWords } from '../game/units.ts';
import { button, h } from './dom.ts';
import { parkView } from './maps.ts';
import { reach } from './offline.ts';
import type { Screens } from './screens.ts';

export function openRoad(screens: Screens, game: Game, go: (hole: string) => void): void {
  const r = game.round!;
  const from = r.setup.holes[r.index]!;
  screens.open(
    {
      title: 'On the road',
      side: `${r.setup.holes.length - r.index - 1} to play`,
      full: true,
      fixed: true,
      cls: 'sheet-setup',
    },
    () => {
      let chosen = r.setup.holes[r.index + 1]!;
      let raf = 0;
      const map = parkView(screens, game, (id) => pick(id));
      const list = h('div', { class: 'ways' }, h('p', { class: 'quiet' }, 'Unfolding the map'));
      const blurb = h('div', { class: 'setup-blurb' });
      const next = button(`Drive to ${game.cardMap.get(chosen)!.name}`, () => go(chosen));
      let ids: string[] = [];
      const walks = new Set<string>();
      const ink = () => {
        cancelAnimationFrame(raf);
        void map.ready.then((m) => {
          if (!m) return;
          if (isStill(game.settings)) {
            m.setRoute(from, chosen, 1);
            return;
          }
          const t0 = performance.now();
          const step = (t: number) => {
            const k = Math.min(1, (t - t0) / 1800);
            m.setRoute(from, chosen, k * k * (3 - 2 * k));
            if (k < 1) raf = requestAnimationFrame(step);
          };
          raf = requestAnimationFrame(step);
        });
      };
      const pick = (id: string) => {
        if (!ids.includes(id)) return;
        chosen = id;
        for (const b of list.querySelectorAll('button'))
          b.setAttribute('aria-pressed', String(b.dataset.id === id));
        const c = game.cardMap.get(id)!;
        next.textContent = `${walks.has(id) ? 'Walk' : 'Drive'} to ${c.name}`;
        blurb.replaceChildren(
          h('h3', null, h('span', { class: 'num' }, String(c.number)), ' ', c.name),
          h('p', { class: 'reading' }, prose(c.blurb, game.settings.units)),
        );
        ink();
      };
      void game.ways().then((ways) => {
        const near = ways.map((w) => w.hole);
        ids = r.setup.mode === 'loop' ? forks(r.setup.holes.slice(r.index + 1), near) : near.slice(0, 1);
        const some = ids.map((id) => ways.find((w) => w.hole === id)!);
        for (const w of some) if (onFoot(w.feet)) walks.add(w.hole);
        list.replaceChildren(
          h(
            'ol',
            { class: 'hole-index' },
            some.map((w) => {
              const c = game.cardMap.get(w.hole)!;
              return h(
                'li',
                null,
                h(
                  'button',
                  { type: 'button', 'data-id': w.hole, onclick: () => pick(w.hole) },
                  h('span', { class: 'num' }, String(c.number)),
                  h(
                    'span',
                    { class: 'hole-text' },
                    h('strong', null, c.name),
                    h('span', null, wayWords(w.via, w.feet) || c.place),
                  ),
                  h(
                    'span',
                    { class: 'hole-par' },
                    `Par ${c.par}`,
                    h(
                      'span',
                      { class: 'hole-len' },
                      reach(w.hole) || (w.miles !== null ? byRoad(w.miles, game.settings.units) : ''),
                    ),
                  ),
                ),
              );
            }),
          ),
        );
        pick(ids.find((id) => !reach(id)) ?? ids[0]!);
      });
      return {
        el: h(
          'div',
          { class: 'page setup' },
          h('div', { class: 'setup-map' }, map.el),
          h('div', { class: 'setup-side' }, list, blurb, h('div', { class: 'actions actions-stick' }, next)),
        ),
        close: () => {
          cancelAnimationFrame(raf);
          map.destroy();
        },
      };
    },
  );
}
