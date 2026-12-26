/** Shot type, shape and height, in one small sheet above the thumb. */
import type { Game } from '../game/game.ts';
import { SHOT_NOTE } from '../game/plan.ts';
import type { ShotPlan, ShotType } from '../physics/types.ts';
import { choice, h, show } from './dom.ts';
import type { Screens } from './screens.ts';

export function openShots(screens: Screens, game: Game): void {
  const p = game.planner;
  if (!p) return;
  screens.open({ title: 'Shot', side: game.hud.club.name, cls: 'sheet-slip' }, () => {
    const s = game.hud;
    let shape = p.plan.shape;
    let height = p.plan.height;
    const bends =
      !s.putting && (s.type.id === 'full' || s.type.id === 'knockdown' || s.type.id === 'stinger');
    const set = () => game.setShape(shape, height);
    // A left-hander's draw bends the other way.
    const hand = game.settings.lefty ? -1 : 1;
    const sand = choice(
      'Where the club goes in',
      [
        { value: -1, label: 'Well behind', note: 'Plenty of sand: a safe splash that runs.' },
        { value: 0, label: 'Behind', note: 'As most are played.' },
        {
          value: 1,
          label: 'Close',
          note: 'Hardly any sand: it bites. Caught thin it flies over the green.',
        },
      ],
      p.plan.sand ?? 0,
      (v) => game.setSand(v as -1 | 0 | 1),
    );
    show(sand, s.type.id === 'splash');
    return {
      el: h(
        'div',
        { class: 'page shots' },
        choice(
          'Kind of shot',
          s.types.map((t) => ({ value: t.id, label: t.label, note: SHOT_NOTE[t.id] })),
          s.type.id,
          (v) => {
            game.setType(v as ShotType);
            show(sand, v === 'splash');
          },
        ),
        sand,
        bends
          ? choice(
              'Shape',
              [
                { value: -2 * hand, label: 'Full draw' },
                { value: -hand, label: 'Draw' },
                { value: 0, label: 'Straight' },
                { value: hand, label: 'Fade' },
                { value: 2 * hand, label: 'Full fade' },
              ],
              shape,
              (v) => {
                shape = v as ShotPlan['shape'];
                set();
              },
            )
          : null,
        bends || s.type.id === 'pitch'
          ? choice(
              'Height',
              [
                { value: -1, label: 'Low' },
                { value: 0, label: 'Normal' },
                { value: 1, label: 'High' },
              ],
              height,
              (v) => {
                height = v as ShotPlan['height'];
                set();
              },
            )
          : null,
      ),
    };
  });
}
