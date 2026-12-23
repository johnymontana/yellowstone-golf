import type { Game } from '../game/game.ts';
import { h } from './dom.ts';
import { hasKeys, openKeys } from './keys.ts';
import type { Screens } from './screens.ts';

export interface MenuActions {
  card(): void;
  map(): void;
  journal(): void;
  settings(): void;
  credits(): void;
  leave(): void;
}

export function openMenu(screens: Screens, game: Game, act: MenuActions): void {
  const aim = game.stage === 'aim';
  screens.open({ title: 'Menu', cls: 'sheet-slip sheet-menu' }, (sheet) => {
    const row = (name: string, text: string, run: () => void, off = false) =>
      h(
        'li',
        null,
        h(
          'button',
          { type: 'button', disabled: off, onclick: run },
          h('strong', null, name),
          text ? h('span', null, text) : null,
        ),
      );
    const leaveTo = (f: () => void) => () => {
      sheet.back();
      f();
    };
    return {
      el: h(
        'div',
        { class: 'page' },
        h(
          'ul',
          { class: 'menu-list' },
          row('Scorecard', '', act.card),
          row('Park map', '', act.map),
          row('Field journal', '', act.journal),
          row(
            'Look round',
            'Free camera',
            leaveTo(() => game.freeLook(true)),
            !aim,
          ),
          row(
            'See the last shot again',
            '',
            leaveTo(() => game.replay()),
            !aim || !game.hud.canReplay,
          ),
          row(
            'Wait five minutes',
            'Costs no strokes',
            leaveTo(() => void game.wait('five')),
            !aim,
          ),
          row(
            'Take a drop',
            'One penalty stroke',
            leaveTo(() => game.drop()),
            !aim || game.hud.stroke === 1,
          ),
          row(
            'Pick up',
            'Five over on the card',
            leaveTo(() => game.pickUp()),
            !aim,
          ),
          row('Settings', '', act.settings),
          hasKeys() ? row('Keys', '', () => openKeys(screens, game.settings)) : null,
          row('Credits', '', act.credits),
          row('Leave the round', 'It is saved', leaveTo(act.leave)),
        ),
      ),
    };
  });
}
