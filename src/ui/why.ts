/** "Why?": the chain of causes behind something, walked back to where it began. */
import type { CausalStep, Ref } from '../graph/types.ts';
import type { Game } from '../game/game.ts';
import { button, h } from './dom.ts';
import type { Screens } from './screens.ts';

const REL: Record<string, string> = { because: 'because', after: 'after' };

export function chain(steps: CausalStep[]): HTMLElement {
  return h('ol', { class: 'chain' }, steps.map((s, i) => h('li', null, h('p', null, s.text), i < steps.length - 1 && h('span', { class: 'chain-rel' }, REL[s.rel ?? ''] ?? s.rel ?? 'because'))));
}

export function openWhy(screens: Screens, game: Game, ref: Ref, title: string, lens: (ref: Ref) => void): void {
  screens.open({ title, cls: 'sheet-slip' }, () => {
    const body = h('div', { class: 'page' }, h('p', { class: 'quiet' }, 'Looking back'));
    void game.graph.why(ref).then((found) => {
      // The strip has said it in today's numbers; the sheet says the same.
      const said = game.hud.advice;
      const steps = found.map((s, i) => (i === 0 && said?.ref?.id === ref.id ? { ...s, text: said.line.replace(/\.$/, '') } : s));
      body.replaceChildren(
        steps.length ? chain(steps) : h('p', null, 'Nothing is recorded about this yet. It will be, once you have played a little.'),
        game.graph.ready ? button('Look underneath', () => lens(ref), 'text-button') : '',
      );
    });
    return { el: body };
  });
}
