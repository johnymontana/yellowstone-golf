/** The two maps on sheets of their own. The drawing is src/ui/map; a list stands in if it cannot load. */
import type { JournalEntry, PlayLine } from '../graph/types.ts';
import type { Game } from '../game/game.ts';
import { mapModule, report } from '../game/modules.ts';
import { club } from '../game/sim.ts';
import { readJson } from '../game/store.ts';
import { length } from '../game/units.ts';
import { button, h, put } from './dom.ts';
import { openJournal } from './journal.ts';
import { openLens } from './lens.ts';
import type { ParkMap } from './map/index.ts';
import type { Screens } from './screens.ts';

type Maps = typeof import('./map/index.ts');

/** Build a map in `el` once the module is in. Null when it is not to be had. */
async function make<T>(el: HTMLElement, f: (m: Maps) => T): Promise<T | null> {
  const m = await mapModule<Maps>();
  if (!m || !el.isConnected) return null;
  try {
    await Promise.race([m.loadMapFonts(), new Promise((r) => setTimeout(r, 2500))]);
    return el.isConnected ? f(m) : null;
  } catch (e) {
    report('the map', e);
    return null;
  }
}

export interface ParkView {
  el: HTMLElement;
  ready: Promise<ParkMap | null>;
  destroy(): void;
}

/** The park map as a part of a page. What has been found on it opens in the journal. */
export function parkView(
  screens: Screens,
  game: Game,
  onPick: (hole: string) => void,
  onEntry: (id: string) => void = (id) => openJournal(screens, game, (r) => openLens(screens, game, r), id),
): ParkView {
  const el = h('div', { class: 'map-box' });
  let map: ParkMap | null = null;
  const watch = new ResizeObserver(() => map?.resize());
  const ready = new Promise<void>((r) => requestAnimationFrame(() => r()))
    .then(() =>
      make(el, (m) =>
        m.createParkMap(el, {
          holes: game.cards.map((c) => ({
            id: c.id,
            number: c.number,
            name: c.name,
            place: c.place,
            par: c.par,
            lon: c.lonlat[0],
            lat: c.lonlat[1],
          })),
          onPick,
          onEntry,
          units: game.settings.units,
        }),
      ),
    )
    .then(async (m) => {
      map = m;
      if (!m) {
        el.classList.add('map-missing');
        return null;
      }
      watch.observe(el);
      const seen = readJson<string[]>('explored', []);
      m.setExplored(seen);
      m.setCurrent(game.round ? game.round.setup.holes[game.round.index]! : null);
      let entries: JournalEntry[] = [];
      try {
        entries = await game.graph.journal();
      } catch (e) {
        report('the journal', e);
      }
      if (map) {
        map.setExplored([...seen, ...entries.filter((e) => e.state === 'found').map((e) => e.id)]);
        map.setJournal(entries);
      }
      return m;
    });
  return {
    el,
    ready,
    destroy: () => {
      watch.disconnect();
      map?.destroy();
      map = null;
    },
  };
}

export function openParkMap(
  screens: Screens,
  game: Game,
  pick: (hole: string) => void,
  entry: (id: string) => void,
): void {
  screens.open({ title: 'Park map', side: 'Yellowstone', full: true, cls: 'sheet-map' }, () => {
    const v = parkView(screens, game, pick, entry);
    return { el: h('div', { class: 'map-page' }, v.el), close: v.destroy };
  });
}

const KIND: Record<PlayLine['kind'], string> = {
  safe: 'Safe',
  smart: 'Sensible',
  bold: 'Bold',
  untried: 'Never tried',
};

/** The yardage plate: drag the aim point, see the lines of play and what is closed. */
export function openHoleMap(
  screens: Screens,
  game: Game,
  why: (ref: import('../graph/types.ts').Ref, title: string) => void,
): void {
  const hole = game.hole;
  const p = game.planner;
  if (!hole) return;
  const card = game.cardMap.get(hole.json.id)!;
  screens.open(
    { title: card.name, side: `Hole ${card.number}, par ${card.par}`, full: true, cls: 'sheet-map' },
    (sheet) => {
      const u = game.settings.units;
      const box = h('div', { class: 'map-box' });
      const aim = h('p', { class: 'plate-aim', role: 'status' });
      const tell = (start = '') => {
        const q = game.planner;
        if (!q) return;
        const far = Math.hypot(q.target[0] - q.ball[0], q.target[1] - q.ball[2]);
        const d = length(far, u);
        const left = Math.hypot(q.target[0] - q.pin[0], q.target[1] - q.pin[2]);
        const c = club(q.plan.club).name;
        // A number and its unit stay on one line.
        const say = (t: string) => put(aim, `${t}${start && `.${start}`}`.replace(/(\d) /g, '$1\u00a0'));
        if (q.reach >= far * 0.98)
          return say(`${c}, ${left > 3 ? `${d}. That leaves ${length(left, u)}` : `${d} to the flag`}`);
        // The mark lies farther off than this club goes.
        const at = (i: 0 | 1) => q.ball[i * 2]! + ((q.target[i] - q.ball[i * 2]!) * q.reach) / far;
        say(
          `${c}, ${length(q.reach, u)} at most. That leaves ${length(Math.hypot(at(0) - q.pin[0], at(1) - q.pin[2]), u)}`,
        );
      };
      const landing = (l: PlayLine) => l.points[Math.min(1, l.points.length - 1)]!;
      const rows = new Map<PlayLine, HTMLButtonElement>();
      const mark = (taken: PlayLine | null) =>
        rows.forEach((b, l) => b.setAttribute('aria-pressed', String(l === taken)));
      const take = (l: PlayLine) => {
        const start = game.takeLine(l);
        map?.setAim(game.planner?.target ?? null);
        mark(l);
        tell(start);
      };
      const line = (l: PlayLine) => {
        const far =
          p && l.points.length
            ? `, ${length(Math.hypot(landing(l)[0] - p.ball[0], landing(l)[1] - p.ball[2]), u)}`
            : '';
        const b = h(
          'button',
          {
            type: 'button',
            disabled: !l.open || !l.points.length,
            'aria-pressed': 'false',
            onclick: () => take(l),
          },
          h('span', { class: `line-key is-${l.kind}`, 'aria-hidden': 'true' }),
          h('strong', null, l.name),
          h(
            'span',
            null,
            l.open
              ? `${KIND[l.kind]}${far}. About ${l.expected.toFixed(1)} strokes from here`
              : `${KIND[l.kind]}. Closed`,
          ),
        );
        rows.set(l, b);
        return h(
          'li',
          { class: l.open ? '' : 'is-closed' },
          b,
          !l.open && l.closedBy
            ? h(
                'p',
                null,
                l.closedBy.text,
                ' ',
                button('Why?', () => why(l.closedBy!.ref, l.name), 'text-button'),
              )
            : null,
        );
      };
      const lines = h('ul', { class: 'line-list' });
      let map: ReturnType<Maps['createHoleMap']> | null = null;
      const list = () => {
        rows.clear();
        lines.replaceChildren(...game.lines.map(line));
        lines.hidden = !rows.size || game.hud.putting;
        map?.setLines(game.lines);
      };
      list();
      // Opened at once, the map is there before the lines are worked out.
      const off = game.listen((e) => {
        if (e.type === 'lines') list();
      });
      const watch = new ResizeObserver(() => map?.resize());
      requestAnimationFrame(() => {
        void make(box, (m) => m.createHoleMap(box, { hole, units: u })).then((m) => {
          map = m;
          if (!m) {
            box.classList.add('map-missing');
            return;
          }
          watch.observe(box);
          m.setPin([game.debug.pin[0], game.debug.pin[2]]);
          if (p) {
            m.setBall([p.ball[0], p.ball[2]]);
            m.setAim(p.target);
          }
          m.setLines(game.lines);
          m.setHerds(game.herds);
          m.setTraces(game.traces);
          m.setClosed(game.closures());
          m.onTarget =
            game.stage === 'aim' && !game.hud.putting
              ? (at) => {
                  game.aimAt(at);
                  mark(null);
                  tell();
                }
              : null;
        });
      });
      tell();
      return {
        el: h(
          'div',
          { class: 'map-page plate' },
          box,
          h('div', { class: 'plate-foot' }, aim, lines, button('Back to the ball', sheet.back)),
        ),
        close: () => {
          off();
          watch.disconnect();
          map?.destroy();
          map = null;
        },
      };
    },
  );
}
