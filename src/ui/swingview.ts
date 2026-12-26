/**
 * The gauge beside the thumb, drawn like the scale bar of a map: black and white lengths with the
 * distance each is worth. The ring is the ball; the flick has to pass through it.
 */
import type { GaugeScale } from '../game/view.ts';
import { announce, h, show, svg } from './dom.ts';

const W = 9;
const RING = 26;
/** From the ring of the lesson down to its words: see main.css. */
const WORDS = 166;
/** Two lines of the caddie, or of a message, over the bar with the clubs. */
const STRIP = 58;

export class SwingView {
  readonly el: HTMLElement;
  private readonly svg = svg('svg', { class: 'swing-svg', 'aria-hidden': 'true' });
  private readonly word = h('p', { class: 'swing-word', role: 'status' });
  private readonly lesson: HTMLElement;
  private readonly how: string;
  private taught = false;
  private hinting = 0;
  /** Puts the lesson where the ball stood when that was last told. */
  private place: (() => void) | null = null;
  private level: SVGElement | null = null;
  private thumb: SVGElement | null = null;
  private fill: SVGElement | null = null;
  /** What the pull is worth right now, beside the thumb. */
  private worth: SVGElement | null = null;
  private live: GaugeScale['live'] = null;
  private tick: SVGElement | null = null;
  private L = 200;
  /** Farthest the needle of the meter has been. */
  private shown = 0;
  private ax = 0;
  private ay = 0;
  private target: number | null = null;
  private timer = 0;

  constructor() {
    // Space swings too, but nobody without a keyboard needs to read about it.
    this.how = `Pull down, then flick up${matchMedia('(hover: hover) and (pointer: fine)').matches ? ', or press Space three times' : ''}`;
    const mark = (part: string) => h('span', { class: `lesson-${part}`, 'aria-hidden': 'true' });
    this.lesson = h(
      'div',
      { class: 'lesson', hidden: true },
      mark('ring'),
      mark('line'),
      mark('dot'),
      h('p', { class: 'lesson-text' }, this.how),
    );
    this.el = h('div', { class: 'swing' }, this.svg, this.lesson, this.word);
  }

  /** `side`: -1 puts the gauge left of the thumb, 1 right. */
  begin(ax: number, ay: number, L: number, scale: GaugeScale, side: -1 | 1): void {
    this.hintOver();
    clearTimeout(this.raised);
    this.L = L;
    this.ax = ax;
    this.ay = ay;
    this.target = scale.target;
    const s = this.svg;
    s.replaceChildren();
    s.setAttribute('viewBox', `0 0 ${innerWidth} ${innerHeight}`);
    let gx = ax + side * 78;
    if (gx < 64) gx = ax + 78;
    if (gx > innerWidth - 64) gx = ax - 78;
    const out = gx < ax ? -1 : 1;
    const y = (p: number) => ay + p * L;
    const g = svg('g', { class: 'gauge' });
    g.append(
      svg('rect', {
        x: gx - W / 2 - 1.5,
        y: y(0) - 1.5,
        width: W + 3,
        height: L * 1.08 + 3,
        class: 'g-back',
      }),
    );
    for (let i = 0; i < 4; i++)
      g.append(
        svg('rect', {
          x: gx - W / 2,
          y: y(i / 4),
          width: W,
          height: L / 4,
          class: i % 2 ? 'g-dark' : 'g-light',
        }),
      );
    g.append(svg('rect', { x: gx - W / 2, y: y(1), width: W, height: L * 0.08, class: 'g-over' }));
    this.fill = svg('rect', {
      x: gx - W / 2 - out * (W / 2 + 5) - 2,
      y: y(0),
      width: 4,
      height: 0,
      class: 'g-fill',
    });
    g.append(this.fill);
    for (const m of scale.marks) {
      const off = scale.target === null ? 99 : (m.at - scale.target) * L;
      if (off > -15 && off < (scale.note ? 32 : 15)) continue;
      g.append(
        svg(
          'text',
          { x: gx + out * 12, y: y(m.at) + 4.5, 'text-anchor': out < 0 ? 'end' : 'start', class: 'g-label' },
          m.label,
        ),
      );
    }
    if (scale.target !== null) {
      const ty = y(scale.target);
      this.tick = svg(
        'g',
        { class: 'g-target' },
        svg('path', { d: `M${gx + out * 8} ${ty}H${ax - out * 14}`, class: 'g-target-line' }),
        svg(
          'text',
          { x: gx + out * 12, y: ty + 5, 'text-anchor': out < 0 ? 'end' : 'start', class: 'g-target-label' },
          scale.targetLabel,
        ),
        svg(
          'text',
          { x: gx + out * 12, y: ty + 22, 'text-anchor': out < 0 ? 'end' : 'start', class: 'g-label' },
          scale.note,
        ),
      );
      g.append(this.tick);
    } else this.tick = null;
    this.live = scale.live;
    this.worth = svg('text', {
      x: ax - out * 34,
      y: ay,
      'text-anchor': out < 0 ? 'start' : 'end',
      class: 'g-worth',
    });
    this.level = svg('path', { d: '', class: 'g-level' });
    this.thumb = svg('circle', { r: 5, cx: ax, cy: ay, class: 'g-thumb' });
    s.append(
      g,
      svg('path', { d: `M${ax - 58} ${ay}H${ax - RING}M${ax + RING} ${ay}H${ax + 58}`, class: 'g-cross' }),
      svg('circle', { cx: ax, cy: ay, r: RING, class: 'g-ring' }),
      this.level,
      this.thumb,
      this.worth,
    );
    this.level.dataset.x = `${gx - W} ${gx + W}`;
    s.classList.add('is-on');
    this.word.textContent = '';
  }

  pull(power: number, dx: number): void {
    const y = this.ay + power * this.L;
    const [a, b] = (this.level?.dataset.x ?? '0 0').split(' ');
    this.level?.setAttribute('d', `M${a} ${y}H${b}`);
    this.fill?.setAttribute('height', String(Math.max(0, power * this.L)));
    this.thumb?.setAttribute('cx', String(this.ax + dx));
    this.thumb?.setAttribute('cy', String(y));
    if (this.worth) {
      // Clear of the thumb, which hides what is under it.
      this.worth.setAttribute('y', String(y - 30));
      this.worth.textContent = this.live && power > 0.04 ? this.live(power) : '';
    }
    this.tick?.classList.toggle('is-hit', this.target !== null && Math.abs(power - this.target) < 0.03);
    this.svg.classList.toggle('is-over', power > 1.005);
  }

  /** The thumb landed so low that a full pull has no room: show the ring where it has, and say so. */
  higher(x: number, y: number, words: string): void {
    this.hintOver();
    this.ax = Math.min(innerWidth - 70, Math.max(70, x));
    this.ay = y;
    const s = this.svg;
    s.setAttribute('viewBox', `0 0 ${innerWidth} ${innerHeight}`);
    s.replaceChildren(
      svg('path', {
        d: `M${this.ax - 58} ${y}H${this.ax - RING}M${this.ax + RING} ${y}H${this.ax + 58}`,
        class: 'g-cross',
      }),
      svg('circle', { cx: this.ax, cy: y, r: RING, class: 'g-ring' }),
      svg('path', {
        d: `M${this.ax} ${y + 78}V${y + 42}M${this.ax - 11} ${y + 54}L${this.ax} ${y + 42}L${this.ax + 11} ${y + 54}`,
        class: 'g-cross',
      }),
    );
    this.level = this.thumb = this.fill = this.tick = this.worth = null;
    s.classList.add('is-on');
    clearTimeout(this.raised);
    this.raised = window.setTimeout(() => s.classList.remove('is-on'), 1700);
    this.tell(words);
  }
  private raised = 0;

  /** Put the gauge away, with a word about the strike if there was one. */
  end(word: string | null): void {
    this.svg.classList.remove('is-on', 'is-over');
    if (word) this.tell(word);
  }

  private tell(word: string): void {
    this.word.textContent = word;
    // The style sheet keeps this half width clear of both edges.
    this.word.style.setProperty('--half', `${this.word.offsetWidth / 2}px`);
    this.word.style.setProperty('--x', `${this.ax || innerWidth / 2}px`);
    // Above the lesson, not across it. On a phone held sideways the strip of the geysers is there: in place of its sentence.
    const box = this.lesson.hidden ? null : this.lesson.getBoundingClientRect();
    const instead = box !== null && box.top < innerHeight * 0.45 && innerWidth > innerHeight;
    this.lesson.classList.toggle('is-told', instead);
    this.word.style.top = `${instead ? this.lesson.lastElementChild!.getBoundingClientRect().bottom : Math.min((this.ay || innerHeight * 0.68) - 18, box ? box.top - 56 : Infinity)}px`;
    this.word.classList.remove('is-on');
    void this.word.offsetWidth;
    this.word.classList.add('is-on');
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.word.classList.remove('is-on');
      this.lesson.classList.remove('is-told');
    }, 1600);
  }

  /** Lay the three-tap meter across the lower part of the screen. */
  meter(scale: GaugeScale, perfect: number, good: number): void {
    const w = Math.min(340, innerWidth - 72);
    const x0 = (innerWidth - w) / 2 + 26;
    const len = w - 34;
    const y = innerHeight - 150;
    this.ax = innerWidth / 2;
    this.ay = y - 24;
    const X = (p: number) => x0 + p * len;
    clearTimeout(this.raised);
    this.live = scale.live;
    const s = this.svg;
    s.setAttribute('viewBox', `0 0 ${innerWidth} ${innerHeight}`);
    s.replaceChildren();
    const g = svg('g', { class: 'gauge' });
    g.append(
      svg('rect', { x: X(-0.09) - 1.5, y: y - 1.5, width: len * 1.17 + 3, height: 15, class: 'g-back' }),
    );
    g.append(svg('rect', { x: X(-0.09), y, width: len * 0.09, height: 12, class: 'g-over' }));
    for (let i = 0; i < 4; i++)
      g.append(
        svg('rect', { x: X(i / 4), y, width: len / 4, height: 12, class: i % 2 ? 'g-dark' : 'g-light' }),
      );
    g.append(svg('rect', { x: X(1), y, width: len * 0.08, height: 12, class: 'g-over' }));
    // Brackets, not only colour, show where to strike.
    g.append(
      svg('path', { d: `M${X(-good)} ${y - 5}V${y - 10}H${X(good)}V${y - 5}`, class: 'g-cross' }),
      svg('path', { d: `M${X(-perfect)} ${y - 4}H${X(perfect)}`, class: 'g-perfect' }),
    );
    for (const m of scale.marks)
      if (scale.target === null || Math.abs(m.at - scale.target) * len > 24)
        g.append(svg('text', { x: X(m.at), y: y + 31, 'text-anchor': 'middle', class: 'g-label' }, m.label));
    if (scale.target !== null)
      g.append(
        svg('path', { d: `M${X(scale.target)} ${y - 9}V${y + 16}`, class: 'g-target-line' }),
        svg(
          'text',
          { x: X(scale.target), y: y - 14, 'text-anchor': 'middle', class: 'g-target-label' },
          scale.note ? `${scale.targetLabel}, ${scale.note.toLowerCase()}` : scale.targetLabel,
        ),
      );
    this.level = svg('path', { d: '', class: 'g-needle' });
    this.level.dataset.m = `${x0} ${len} ${y}`;
    this.worth = svg('text', { x: X(1.08), y: y - 14, 'text-anchor': 'end', class: 'g-worth' });
    s.append(g, this.level, this.worth);
    s.classList.add('is-on');
  }

  needle(p: number): void {
    const [x0, len, y] = (this.level?.dataset.m ?? '0 0 0').split(' ').map(Number) as [
      number,
      number,
      number,
    ];
    const x = x0 + Math.max(-0.09, p) * len;
    this.level?.setAttribute('d', `M${x} ${y - 7}V${y + 19}`);
    // It runs up with the needle; on the way down it is the strike that counts.
    if (this.worth && this.live && p > this.shown) this.worth.textContent = this.live(p);
    this.shown = p < 0.02 ? 0 : Math.max(this.shown, p);
  }

  /**
   * Show a new player the movement, on the ball and not on the golfer: `ball` is where it stands in the picture, 0 to 1. The
   * words stand under the ball, or beside it where `bar`, the one with the clubs, leaves no room there.
   */
  teach(on: boolean, ball: readonly [number, number], bar: Element): void {
    if (on && !this.taught) announce(this.how);
    this.taught = on;
    show(this.lesson, on || this.hinting > 0);
    this.place = () => this.put(ball, bar);
    if (!this.lesson.hidden) this.place();
  }

  private put([across, down]: readonly [number, number], bar: Element): void {
    const { style } = this.lesson;
    const words = this.lesson.lastElementChild as HTMLElement;
    const x = Math.min(0.7, Math.max(0.3, across)) * innerWidth;
    const ball = down * innerHeight;
    const foot = bar.getBoundingClientRect();
    const last = (foot.left < x && foot.right > x ? foot.top - STRIP : innerHeight) - 10;
    const room = (document.documentElement.classList.contains('lefty') ? x : innerWidth - x) - 12;
    /** Place the words, `side` from the line of the ball and away from the golfer, no wider than the picture allows. */
    const at = (side: number, top: () => number) => {
      style.setProperty('--side', `${side}px`);
      style.setProperty('--room', `${Math.round(room - side)}px`);
      style.setProperty('--down', `${Math.round(top() - WORDS)}px`);
    };
    style.setProperty('--at', `${Math.round(x)}px`);
    at(-40, () => ball + 24);
    if (ball + 24 + words.offsetHeight > last) at(24, () => Math.min(ball - 10, last - words.offsetHeight));
  }

  private hintOver(): void {
    clearTimeout(this.hinting);
    this.hinting = 0;
    show(this.lesson, this.taught);
  }

  /** Somebody tapped where a swing begins: show the movement once. */
  hint(): void {
    if (!this.lesson.hidden) return;
    this.lesson.hidden = false;
    this.place?.();
    announce(this.how);
    this.hinting = window.setTimeout(() => this.hintOver(), 3200);
  }
}
