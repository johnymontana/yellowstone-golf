/** After the last hole: the card, three lines about what happened, and the way back. */
import type { Recap, Ref } from '../graph/types.ts';
import type { Game } from '../game/game.ts';
import { conditionOf, scoreName, toParWords, totals, type Round } from '../game/state.ts';
import { button, h } from './dom.ts';
import { cardTable, statLine } from './scorecard.ts';
import type { Screens } from './screens.ts';

/** The round in plain words when the graph has nothing to add. */
function plain(round: Round, game: Game): string[] {
  const done = round.scores.filter((s) => s.done);
  const best = [...done].sort((a, b) => a.strokes - a.par - (b.strokes - b.par))[0];
  const worst = [...done].sort((a, b) => b.strokes - b.par - (a.strokes - a.par))[0];
  const name = (id: string) => game.cardMap.get(id)?.name ?? id;
  const lines: string[] = [];
  if (best) lines.push(`${scoreName(best)} at ${name(best.hole)} was the best of it.`);
  if (worst && worst !== best && worst.strokes > worst.par) lines.push(`${name(worst.hole)} took the most: ${worst.pickedUp ? 'you picked up' : scoreName(worst).toLowerCase()}.`);
  const putts = done.reduce((n, s) => n + s.putts, 0);
  if (done.length > 1) lines.push(`${putts} putts in ${done.length} holes.`);
  return lines;
}

export function openRecap(screens: Screens, game: Game, round: Round, recap: Recap | null, quest: string | null, act: { why: (r: Ref, title: string) => void; home: () => void; again: () => void }): void {
  const t = totals(round.scores);
  const c = conditionOf(round.condition);
  const mode = round.setup.mode === 'loop' ? 'The Grand Loop' : round.setup.mode === 'expedition' ? 'Expedition' : (game.cardMap.get(round.setup.holes[0]!)?.name ?? 'One hole');
  screens.open({ title: 'The round', side: c ? `${mode}, ${c.name.toLowerCase()}` : mode, fixed: true, full: true, cls: 'sheet-recap' }, () => {
    // A shot that cost nothing did not turn the round.
    const told = recap?.lines.filter((l) => !/\b0\.0 of a stroke/.test(l.text));
    const lines = told?.length ? told : plain(round, game).map((text) => ({ text, ref: null }));
    const names = (ids: string[]) => ids.join(', ');
    return {
      el: h('div', { class: 'page recap' },
        h('div', { class: 'recap-main' },
          h('p', { class: 'recap-score' }, String(t.strokes), h('span', null, toParWords(t.toPar))),
          recap?.title ? h('h3', null, recap.title) : null,
          h('div', { class: 'reading' }, lines.map((l) => h('p', null, l.text, l.ref ? [' ', button('Why?', () => act.why(l.ref!, 'Why'), 'text-button')] : null))),
          quest ? h('p', { class: 'reading' }, quest) : null,
          recap?.firsts.length ? h('p', null, h('strong', null, 'First time: '), names(recap.firsts)) : null,
          recap?.found.length ? h('p', null, h('strong', null, 'Found: '), names(recap.found)) : null),
        h('div', { class: 'recap-card' }, cardTable(round, game.cardMap), statLine(round)),
        h('div', { class: 'actions' }, button('Back to the start', act.home, 'button', { autofocus: true }), round.setup.mode === 'expedition' ? null : button('Play it again', act.again, 'button button-plain'))),
    };
  });
}
