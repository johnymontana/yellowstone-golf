/** After the last hole: the card, three lines about what happened, and the way back. */
import type { Recap, Ref } from '../graph/types.ts';
import type { Game } from '../game/game.ts';
import {
  conditionOf,
  dayOf,
  expedition,
  scoreName,
  toParWords,
  totals,
  type HoleCard,
  type HoleScore,
  type Round,
} from '../game/state.ts';
import { roundName } from '../game/stretch.ts';
import { button, h } from './dom.ts';
import { cardTable, statLine } from './scorecard.ts';
import type { Screens } from './screens.ts';

/** The round in plain words when the graph has nothing to add. */
export function plain(scores: HoleScore[], name: (hole: string) => string): string[] {
  const over = (a: HoleScore, b: HoleScore) => a.strokes - a.par - (b.strokes - b.par);
  const done = scores.filter((s) => s.done).sort(over);
  if (!done.length) return [];
  const best = done.find((s) => !s.pickedUp);
  if (!best)
    return [done.length > 1 ? 'You picked up on every hole.' : `You picked up at ${name(done[0]!.hole)}.`];
  if (done.length === 1) return [`${scoreName(best)} at ${name(best.hole)}.`];
  const lines = [`${scoreName(best)} at ${name(best.hole)} was the best of it.`];
  const worst = done[done.length - 1]!;
  if (worst !== best && worst.strokes > worst.par)
    lines.push(
      `${name(worst.hole)} took the most: ${worst.pickedUp ? 'you picked up' : scoreName(worst).toLowerCase()}.`,
    );
  lines.push(`${done.reduce((n, s) => n + s.putts, 0)} putts in ${done.length} holes.`);
  return lines;
}

/** Up to four finds by name. Of more, how many there are and the first three: a Grand Loop can end with forty. */
export function finds(names: string[]): string {
  if (names.length <= 4) return `${names.join(', ')}.`;
  return `${names.length} entries, among them ${names.slice(0, 2).join(', ')} and ${names[2]}.`;
}

/** What waits after an Expedition: tomorrow's, or today's when this one was from an earlier day. */
export function comingUp(day: string | undefined, cards: HoleCard[], now = new Date()): string {
  const late = day !== undefined && day !== dayOf(now);
  const e = expedition(
    late ? dayOf(now) : dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)),
    cards,
  );
  return `${late ? "Today's Expedition" : 'Tomorrow'}: ${e.condition.name.toLowerCase()}, starting at ${cards.find((c) => c.id === e.holes[0])!.name}.`;
}

export function openRecap(
  screens: Screens,
  game: Game,
  round: Round,
  recap: Recap | null,
  notes: { quest: string | null; next: string | null },
  act: {
    why: (r: Ref, title: string) => void;
    journal: () => void;
    home: () => void;
    again: () => void;
  },
): void {
  const t = totals(round.scores);
  const c = conditionOf(round.condition);
  const mode = roundName(round.setup, game.cards);
  screens.open(
    {
      title: 'The round',
      side: c ? `${mode}, ${c.name.toLowerCase()}` : mode,
      fixed: true,
      full: true,
      cls: 'sheet-recap',
    },
    () => {
      // A shot that cost nothing did not turn the round.
      const told = recap?.lines.filter((l) => !/\b0\.0 of a stroke/.test(l.text));
      const lines = told?.length
        ? told
        : plain(round.scores, (id) => game.cardMap.get(id)?.name ?? id).map((text) => ({ text, ref: null }));
      return {
        el: h(
          'div',
          { class: 'page recap' },
          h(
            'div',
            { class: 'recap-main' },
            h('p', { class: 'recap-score' }, String(t.strokes), h('span', null, toParWords(t.toPar))),
            h(
              'div',
              { class: 'reading' },
              lines.map((l) =>
                h(
                  'p',
                  null,
                  l.text,
                  l.ref && l.ref.label !== 'Shot'
                    ? [' ', button('Why?', () => act.why(l.ref!, 'Why'), 'text-button')]
                    : null,
                ),
              ),
            ),
            notes.quest ? h('p', null, h('strong', null, 'One thing to find: '), notes.quest) : null,
            recap?.firsts.length
              ? h('p', null, h('strong', null, 'New: '), recap.firsts.map((t) => `${t}.`).join(' '))
              : null,
            recap?.found.length
              ? h(
                  'p',
                  null,
                  h('strong', null, 'Found: '),
                  finds(recap.found),
                  ' ',
                  button('In the journal', act.journal, 'text-button'),
                )
              : null,
            notes.next ? h('p', { class: 'quiet' }, notes.next) : null,
          ),
          h('div', { class: 'recap-card' }, cardTable(round, game.cardMap), statLine(round)),
          h(
            'div',
            { class: 'actions' },
            button('Back to the start', act.home, 'button', { autofocus: true }),
            round.setup.mode === 'expedition'
              ? null
              : button('Play it again', act.again, 'button button-plain'),
          ),
        ),
      };
    },
  );
}
