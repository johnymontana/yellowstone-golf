/** The card of the last stroke: the way of the thumb, what it made of the club, and what the ball did. */
import type { SwingCard } from '../game/card.ts';
import type { Game } from '../game/game.ts';
import { long, short, text, type Units } from '../game/units.ts';
import { h, svg } from './dom.ts';
import type { Screens } from './screens.ts';

const W = 150;
const H = 190;
/** Room over the ring for the end of the flick. */
const TOP = 34;
/** Pixels of the picture for a full pull. Sideways the way is drawn three times as wide, or nobody would see its slant. */
const LONG = 132;
const WIDE = 3 * LONG;

function picture(c: SwingCard): SVGElement {
  const x = (s: number) => W / 2 + Math.max(-0.17, Math.min(0.17, s)) * WIDE;
  const y = (s: number) => TOP + Math.max(-0.2, Math.min(1.1, s)) * LONG;
  const way = c.trace!;
  let top = 0;
  way.forEach((p, i) => (top = p[1] > way[top]![1] ? i : top));
  const line = (part: typeof way) => part.map(([a, b]) => `${x(a).toFixed(1)},${y(b).toFixed(1)}`).join(' ');
  return svg(
    'svg',
    { viewBox: `0 0 ${W} ${H}`, class: 'card-way', 'aria-hidden': 'true' },
    svg('path', { d: `M${W / 2} 6V${H - 6}`, class: 'way-line' }),
    svg('path', { d: `M14 ${TOP}H${W - 14}`, class: 'way-ball' }),
    ...(c.mark !== null ? [svg('path', { d: `M34 ${y(c.mark)}H${W - 34}`, class: 'way-mark' })] : []),
    svg('polyline', { points: line(way.slice(0, top + 1)), class: 'way-back' }),
    svg('polyline', { points: line(way.slice(top)), class: 'way-down' }),
    svg('circle', { cx: W / 2, cy: TOP, r: 11, class: 'way-ring' }),
  );
}

const side = (x: number, by = 0.05): string => (Math.abs(x) < by ? '' : x > 0 ? ' right' : ' left');
const deg = (x: number): string =>
  Math.abs(x) < 0.05 ? 'Straight' : `${Math.abs(x).toFixed(1)}\u00b0${side(x)}`;

/** What stands on the card: a name and a value in each row. */
export function rows(c: SwingCard, u: Units): [name: string, value: string][] {
  const { swing: s, launch: l, finish: f } = c;
  const far = Math.abs(f.side);
  if (c.putt)
    return [
      ['Pull', `${Math.round(s.power * 100)}%`],
      ['Start', deg(s.faceDeg)],
      ['Ball speed', speed(l.speed, u)],
      ['Rolled', text(short(c.total, u))],
    ];
  return [
    ['Path', deg(s.pathDeg)],
    ['Face', deg(s.faceDeg)],
    ['Tempo', c.tempo],
    ['Strike', c.contact],
    ['Ball speed', speed(l.speed, u)],
    ['Launch', `${l.launchDeg.toFixed(1)}\u00b0`],
    ['Spin', `${(Math.round(l.spinRpm / 50) * 50).toLocaleString('en-US')} rpm`],
    ['Carry', text(long(c.carry, u))],
    ['Total', text(long(c.total, u))],
    ['Miss', far < 0.6 ? 'None' : `${text(long(Math.max(0.92, far), u))}${side(f.side)}`],
  ];
}

const speed = (ms: number, u: Units): string =>
  u === 'yards' ? `${Math.round(ms / 0.44704)} mph` : `${ms.toFixed(ms < 10 ? 1 : 0)} m/s`;

export function openSwingCard(screens: Screens, game: Game): void {
  const c = game.card;
  if (!c) return;
  screens.open({ title: 'Your last stroke', side: c.shot, cls: 'sheet-slip sheet-card' }, () => ({
    el: h(
      'div',
      { class: 'page swing-card' },
      h('p', { class: 'card-words' }, c.words),
      h('p', { class: 'card-why' }, c.why),
      h(
        'div',
        { class: 'card-body' },
        c.trace ? (picture(c) as unknown as HTMLElement) : null,
        h(
          'dl',
          { class: 'card-rows' },
          rows(c, game.settings.units).map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))),
        ),
      ),
      c.trace
        ? h('p', { class: 'quiet' }, 'The way of your thumb. Sideways it is drawn three times as wide.')
        : null,
    ),
  }));
}
