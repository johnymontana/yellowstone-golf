/**
 * The gauge beside the thumb, drawn like the scale bar of a map: black and white lengths with the
 * distance each is worth. The ring is the ball; the flick has to pass through it.
 */
import type { GaugeScale } from '../game/view.ts';
import { h, show, svg } from './dom.ts';

const W = 9;
const RING = 26;

export class SwingView {
  readonly el: HTMLElement;
  private readonly svg = svg('svg', { class: 'swing-svg', 'aria-hidden': 'true' });
  private readonly word = h('p', { class: 'swing-word', role: 'status' });
  private readonly lesson: HTMLElement;
  private level: SVGElement | null = null;
  private thumb: SVGElement | null = null;
  private fill: SVGElement | null = null;
  private tick: SVGElement | null = null;
  private L = 200;
  private ax = 0;
  private ay = 0;
  private target: number | null = null;
  private timer = 0;

  constructor() {
    this.lesson = h('div', { class: 'lesson', hidden: true, 'aria-hidden': 'true' }, h('span', { class: 'lesson-ring' }), h('span', { class: 'lesson-line' }), h('span', { class: 'lesson-dot' }));
    this.el = h('div', { class: 'swing' }, this.svg, this.lesson, this.word);
  }

  /** `side`: -1 puts the gauge left of the thumb, 1 right. */
  begin(ax: number, ay: number, L: number, scale: GaugeScale, side: -1 | 1): void {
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
    g.append(svg('rect', { x: gx - W / 2 - 1.5, y: y(0) - 1.5, width: W + 3, height: L * 1.08 + 3, class: 'g-back' }));
    for (let i = 0; i < 4; i++) g.append(svg('rect', { x: gx - W / 2, y: y(i / 4), width: W, height: L / 4, class: i % 2 ? 'g-dark' : 'g-light' }));
    g.append(svg('rect', { x: gx - W / 2, y: y(1), width: W, height: L * 0.08, class: 'g-over' }));
    this.fill = svg('rect', { x: gx - W / 2 - out * (W / 2 + 5) - 2, y: y(0), width: 4, height: 0, class: 'g-fill' });
    g.append(this.fill);
    for (const m of scale.marks) {
      if (scale.target !== null && Math.abs(m.at - scale.target) * L < 15) continue;
      g.append(svg('text', { x: gx + out * 12, y: y(m.at) + 4.5, 'text-anchor': out < 0 ? 'end' : 'start', class: 'g-label' }, m.label));
    }
    if (scale.target !== null) {
      const ty = y(scale.target);
      this.tick = svg('g', { class: 'g-target' },
        svg('path', { d: `M${gx + out * 8} ${ty}H${ax - out * 14}`, class: 'g-target-line' }),
        svg('text', { x: gx + out * 12, y: ty + 5, 'text-anchor': out < 0 ? 'end' : 'start', class: 'g-target-label' }, scale.targetLabel));
      g.append(this.tick);
    } else this.tick = null;
    this.level = svg('path', { d: '', class: 'g-level' });
    this.thumb = svg('circle', { r: 5, cx: ax, cy: ay, class: 'g-thumb' });
    s.append(g, svg('path', { d: `M${ax - 58} ${ay}H${ax - RING}M${ax + RING} ${ay}H${ax + 58}`, class: 'g-cross' }), svg('circle', { cx: ax, cy: ay, r: RING, class: 'g-ring' }), this.level, this.thumb);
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
    this.tick?.classList.toggle('is-hit', this.target !== null && Math.abs(power - this.target) < 0.03);
    this.svg.classList.toggle('is-over', power > 1.005);
  }

  /** Put the gauge away, with a word about the strike if there was one. */
  end(word: string | null): void {
    this.svg.classList.remove('is-on', 'is-over');
    if (!word) return;
    this.word.textContent = word;
    this.word.style.left = `${Math.min(Math.max(this.ax || innerWidth / 2, 110), innerWidth - 110)}px`;
    this.word.style.top = `${(this.ay || innerHeight * 0.68) - 18}px`;
    this.word.classList.remove('is-on');
    void this.word.offsetWidth;
    this.word.classList.add('is-on');
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.word.classList.remove('is-on'), 1600);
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
    const s = this.svg;
    s.setAttribute('viewBox', `0 0 ${innerWidth} ${innerHeight}`);
    s.replaceChildren();
    const g = svg('g', { class: 'gauge' });
    g.append(svg('rect', { x: X(-0.09) - 1.5, y: y - 1.5, width: len * 1.17 + 3, height: 15, class: 'g-back' }));
    g.append(svg('rect', { x: X(-0.09), y, width: len * 0.09, height: 12, class: 'g-over' }));
    for (let i = 0; i < 4; i++) g.append(svg('rect', { x: X(i / 4), y, width: len / 4, height: 12, class: i % 2 ? 'g-dark' : 'g-light' }));
    g.append(svg('rect', { x: X(1), y, width: len * 0.08, height: 12, class: 'g-over' }));
    // Brackets, not only colour, show where to strike.
    g.append(svg('path', { d: `M${X(-good)} ${y - 5}V${y - 10}H${X(good)}V${y - 5}`, class: 'g-cross' }), svg('path', { d: `M${X(-perfect)} ${y - 4}H${X(perfect)}`, class: 'g-perfect' }));
    for (const m of scale.marks) if (scale.target === null || Math.abs(m.at - scale.target) * len > 24) g.append(svg('text', { x: X(m.at), y: y + 31, 'text-anchor': 'middle', class: 'g-label' }, m.label));
    if (scale.target !== null) g.append(svg('path', { d: `M${X(scale.target)} ${y - 9}V${y + 16}`, class: 'g-target-line' }), svg('text', { x: X(scale.target), y: y - 14, 'text-anchor': 'middle', class: 'g-target-label' }, scale.targetLabel));
    this.level = svg('path', { d: '', class: 'g-needle' });
    this.level.dataset.m = `${x0} ${len} ${y}`;
    s.append(g, this.level);
    s.classList.add('is-on');
  }

  needle(p: number): void {
    const [x0, len, y] = (this.level?.dataset.m ?? '0 0 0').split(' ').map(Number) as [number, number, number];
    const x = x0 + Math.max(-0.09, p) * len;
    this.level?.setAttribute('d', `M${x} ${y - 7}V${y + 19}`);
  }

  /** Show a new player the movement. */
  teach(on: boolean): void {
    show(this.lesson, on);
  }

  /** Somebody tapped where a swing begins: show the movement once. */
  hint(): void {
    if (!this.lesson.hidden) return;
    this.lesson.hidden = false;
    setTimeout(() => (this.lesson.hidden = true), 2600);
  }
}
