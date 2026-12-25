/** The card, set as a table: circles for under par, squares for over, as on paper. */
import type { Game } from '../game/game.ts';
import {
  scoreName,
  teeFor,
  toParText,
  totals,
  type HoleCard,
  type HoleScore,
  type Round,
} from '../game/state.ts';
import { SIDE, roundName, sides } from '../game/stretch.ts';
import { button, h } from './dom.ts';
import type { Screens } from './screens.ts';

const mark = (s: HoleScore): HTMLElement => {
  const d = s.strokes - s.par;
  const cls = !s.done
    ? ''
    : d <= -2
      ? 'mark-eagle'
      : d === -1
        ? 'mark-birdie'
        : d === 1
          ? 'mark-bogey'
          : d >= 2
            ? 'mark-double'
            : '';
  return h('span', { class: `mark ${cls}` }, s.done || s.strokes ? String(s.strokes) : '\u00a0');
};

const cell = (cls: string, text: string | HTMLElement) => h('td', { class: cls }, text);

/** One side of the card, or the `whole` of a round too short to have two. */
function side(
  name: string,
  rows: { s: HoleScore; now: boolean }[],
  cards: Map<string, HoleCard>,
  sum: string,
  whole = false,
): HTMLElement {
  const t = totals(rows.map((r) => r.s));
  const row = ({ s, now }: { s: HoleScore; now: boolean }, i: number) => {
    const c = cards.get(s.hole);
    return h(
      'tr',
      { class: now ? 'is-now' : '' },
      h(
        'th',
        { scope: 'row' },
        h('span', { class: 'num' }, String(c?.number ?? i + 1)),
        h('span', { class: 'card-name' }, c?.name ?? s.hole),
      ),
      h('td', null, String(s.par)),
      h(
        'td',
        {
          class: 'card-score',
          'aria-label': s.done
            ? `${s.strokes}, ${scoreName(s)}`
            : now && s.strokes
              ? `${s.strokes} so far`
              : 'Not played',
        },
        mark(s),
      ),
      cell('wide', s.done ? String(s.putts) : ''),
      cell('wide', s.penalties ? String(s.penalties) : ''),
    );
  };
  return h(
    'table',
    { class: 'card' },
    h('caption', { class: 'hidden-text' }, name),
    h(
      'thead',
      null,
      h(
        'tr',
        null,
        h('th', { scope: 'col' }, 'Hole'),
        h('th', { scope: 'col' }, 'Par'),
        h('th', { scope: 'col' }, 'Score'),
        h('th', { scope: 'col', class: 'wide' }, 'Putts'),
        h('th', { scope: 'col', class: 'wide' }, 'Penalties'),
      ),
    ),
    h('tbody', null, rows.map(row)),
    h(
      'tfoot',
      null,
      h(
        'tr',
        null,
        h('th', { scope: 'row' }, sum),
        // The par of the holes behind the player, so that it can be held against the strokes.
        h('td', null, t.holes ? String(t.par) : ''),
        h(
          'td',
          { class: 'card-score' },
          t.holes ? `${t.strokes}${whole ? ` (${toParText(t.toPar)})` : ''}` : '',
        ),
        cell('wide', t.holes ? String(t.putts) : ''),
        cell('wide', t.penalties ? String(t.penalties) : ''),
      ),
    ),
  );
}

/**
 * The card. More than nine holes are set as on paper, Out beside In and in order of number, whatever hole the round began
 * at. A shorter round is one table in the order it is played.
 */
export function cardTable(round: Round, cards: Map<string, HoleCard>): HTMLElement {
  const t = totals(round.scores);
  const rows = round.scores.map((s, i) => ({ s, now: i === round.index && !s.done }));
  const sum = t.holes === round.scores.length ? 'Total' : `After ${t.holes}`;
  const numbered = rows.map((r, i) => ({ ...r, number: cards.get(r.s.hole)?.number ?? i + 1 }));
  const both = rows.length > SIDE ? sides(numbered) : [];
  if (both.length < 2) return h('div', { class: 'cards' }, side('Scorecard', rows, cards, sum, true));
  return h(
    'div',
    { class: 'cards is-two' },
    both.map((b) => side(`Scorecard, ${b.out ? 'out' : 'in'}`, b.holes, cards, b.out ? 'Out' : 'In')),
    h(
      'dl',
      { class: 'card-total' },
      h('dt', null, sum),
      h('dd', { class: 'quiet' }, t.holes ? `Par ${t.par}` : ''),
      h('dd', null, t.holes ? `${t.strokes} (${toParText(t.toPar)})` : ''),
    ),
  );
}

export function statLine(round: Round): HTMLElement | null {
  const t = totals(round.scores);
  if (!t.holes) return null;
  const items: [string, string][] = [];
  if (t.fairways[1]) items.push(['Fairways', `${t.fairways[0]} of ${t.fairways[1]}`]);
  items.push(['Greens', `${t.greens} of ${t.holes}`], ['Putts a hole', (t.putts / t.holes).toFixed(1)]);
  return h(
    'dl',
    { class: 'facts' },
    items.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))),
  );
}

export function openCard(screens: Screens, game: Game): void {
  const r = game.round;
  if (!r) return;
  screens.open(
    {
      title: 'Scorecard',
      side: r.setup.mode === 'hole' ? 'One hole' : roundName(r.setup, game.cards),
    },
    () => ({ el: h('div', { class: 'page' }, cardTable(r, game.cardMap), statLine(r)) }),
  );
}

/** On a phone held upright the card covers the picture behind the last putt: there it is one line until it is asked for. */
function folded(r: Round, cards: Map<string, HoleCard>): HTMLElement {
  const t = totals(r.scores);
  const more = button(
    'Show the card',
    () => {
      const open = box.classList.toggle('is-open');
      more.textContent = open ? 'Hide the card' : 'Show the card';
      more.setAttribute('aria-expanded', String(open));
    },
    'text-button',
    { 'aria-expanded': 'false' },
  );
  const sum = h(
    'p',
    { class: 'fold-line' },
    h('strong', null, `${t.strokes} (${toParText(t.toPar)})`),
    ` after ${t.holes} ${t.holes === 1 ? 'hole' : 'holes'}`,
    more,
  );
  const box = h('div', { class: 'fold' }, sum, cardTable(r, cards));
  return box;
}

/** After the last putt of a hole. `best` is from before this score. */
export function openHoled(
  screens: Screens,
  game: Game,
  score: HoleScore,
  card: HoleCard,
  last: boolean,
  best: number | null,
  act: { next: () => void; again: () => void; leave: () => void },
): void {
  const r = game.round!;
  const from = `from the ${teeFor(card, r.setup.tee)} tees`;
  screens.open(
    { title: `${card.name}`, side: `Hole ${card.number}`, fixed: true, cls: 'sheet-holed' },
    () => {
      const facts: string[] = [];
      if (!score.pickedUp)
        facts.push(
          `${score.strokes} ${score.strokes === 1 ? 'stroke' : 'strokes'}, ${score.putts} ${score.putts === 1 ? 'putt' : 'putts'}`,
        );
      else facts.push(`Five over is as far as a hole goes, so ${score.strokes} on the card`);
      if (score.penalties)
        facts.push(`${score.penalties} penalty ${score.penalties === 1 ? 'stroke' : 'strokes'}`);
      if (best !== null && !score.pickedUp)
        facts.push(
          score.strokes < best
            ? `Your best ${from} was ${best}`
            : score.strokes === best
              ? `Level with your best ${from}`
              : `Your best ${from} is ${best}`,
        );
      return {
        el: h(
          'div',
          { class: 'page' },
          h('p', { class: 'holed-name' }, scoreName(score)),
          h('p', { class: 'lead' }, facts.join('. '), '.'),
          r.scores.length > 1 ? folded(r, game.cardMap) : null,
          h(
            'div',
            { class: 'actions' },
            button(last ? 'Finish the round' : 'On to the next hole', act.next, 'button', {
              autofocus: true,
            }),
            r.setup.mode === 'hole'
              ? button('Play it again', act.again, 'button button-plain')
              : last
                ? null
                : button('Leave the round', act.leave, 'button button-plain'),
          ),
        ),
      };
    },
  );
}
