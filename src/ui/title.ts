/** The front of the brochure: one black band, the living picture, and what there is to do. */
import type { Game } from '../game/game.ts';
import { current, dayOf, expedition, toParWords, totals } from '../game/state.ts';
import { SIDE, roundName } from '../game/stretch.ts';
import { clockTime, dayText } from '../game/units.ts';
import { cap, count } from '../graph/words.ts';
import { button, h, put, show } from './dom.ts';
import { NOTICE } from './credits.ts';

export interface TitleActions {
  resume(): void;
  loop(): void;
  hole(): void;
  expedition(): void;
  map(): void;
  journal(): void;
  settings(): void;
  credits(): void;
}

export class Title {
  readonly el: HTMLElement;
  private readonly caption = h('p', { class: 'title-caption' });
  private readonly menu = h('nav', { class: 'title-menu', 'aria-label': 'Play' });
  private readonly note = h('p', { class: 'title-load', role: 'status' });
  private readonly holes = h('span', null, 'Eighteen holes on');
  private readonly view: HTMLElement;
  private readonly game: Game;
  private readonly act: TitleActions;

  constructor(game: Game, act: TitleActions) {
    this.game = game;
    this.act = act;
    this.view = h('div', { class: 'title-view' }, this.note, this.caption);
    this.el = h(
      'div',
      { class: 'title', hidden: true },
      h(
        'header',
        { class: 'band band-title' },
        h('h1', { class: 'wordmark' }, 'Grand Loop'),
        h('p', { class: 'band-side' }, this.holes, h('br'), 'the park road'),
      ),
      this.view,
      h(
        'div',
        { class: 'title-paper' },
        this.menu,
        h(
          'nav',
          { class: 'title-links', 'aria-label': 'More' },
          button('Park map', act.map, 'text-button'),
          button('Field journal', act.journal, 'text-button'),
          button('Settings', act.settings, 'text-button'),
          button('Credits', act.credits, 'text-button'),
        ),
        h('p', { class: 'title-notice' }, NOTICE),
      ),
    );
  }

  private row(name: string, text: string, go: () => void, cls = ''): HTMLElement {
    return h(
      'button',
      { type: 'button', class: `title-row ${cls}`, onclick: go },
      h('strong', null, name),
      h('span', null, text),
    );
  }

  render(): void {
    const g = this.game;
    const n = g.cards.length;
    put(this.holes, `${cap(count(n))} ${n === 1 ? 'hole' : 'holes'} on`);
    const saved = g.saved();
    const e = expedition(dayOf(new Date()), g.cards);
    const names = e.holes.map((id) => g.cardMap.get(id)!.name);
    const rows: HTMLElement[] = [];
    if (saved) {
      const c = g.cardMap.get(current(saved).hole)!;
      const t = totals(saved.scores);
      const { mode, day } = saved.setup;
      const what =
        mode === 'hole'
          ? 'One hole'
          : day && day !== dayOf(new Date())
            ? `Expedition of ${dayText(day.slice(5))}`
            : roundName(saved.setup, g.cards);
      const where = saved.phase === 'holed' ? `${c.name} is played` : `hole ${c.number}, ${c.name}`;
      rows.push(
        this.row(
          'Carry on',
          `${what}: ${where}${t.holes ? `. ${toParWords(t.toPar).replace('level', 'Level')} after ${t.holes}` : ''}`,
          this.act.resume,
          'is-first',
        ),
      );
    }
    rows.push(
      this.row(
        'Grand Loop',
        `All ${count(n)} holes${n > SIDE ? ', or nine of them, by road' : ', round the park by road'}`,
        this.act.loop,
      ),
      this.row('One hole', 'Any hole, from any tee. Three to five minutes', this.act.hole),
      this.row(
        'Expedition',
        `Today: ${e.condition.name.toLowerCase()}, ${names.length > 1 ? `${names[0]} to ${names[names.length - 1]}` : names[0]}`,
        this.act.expedition,
      ),
    );
    this.menu.replaceChildren(...rows);
    this.menu.classList.toggle('has-four', rows.length === 4);
    const j = g.hole?.json;
    if (j)
      put(
        this.caption,
        [j.place || j.name, `${dayText(j.light.date)}, ${clockTime(j.light.time, 0)}`]
          .filter(Boolean)
          .join('. '),
      );
  }

  /** Middle of the open picture, as a share of the screen's height. */
  get middle(): number {
    const r = this.view.getBoundingClientRect();
    return r.height ? (r.top + r.height / 2) / innerHeight : 0.5;
  }

  /** And from left to right, on a phone held sideways. */
  get across(): number {
    const r = this.el.querySelector('.title-view')!.getBoundingClientRect();
    return r.width ? (r.left + r.width / 2) / innerWidth : 0.5;
  }

  loading(note: string | null, fraction = 0): void {
    show(this.note, note !== null);
    if (note !== null) {
      put(this.note, note);
      this.note.style.setProperty('--done', String(fraction));
    }
  }
}
