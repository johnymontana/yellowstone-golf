/** Shot type, shape and height, in one small sheet above the thumb. */
import type { Game } from '../game/game.ts';
import { SHOT_NOTE } from '../game/plan.ts';
import type { ShotPlan, ShotType } from '../physics/types.ts';
import { choice, h } from './dom.ts';
import type { Screens } from './screens.ts';

export function openShots(screens: Screens, game: Game): void {
  const p = game.planner;
  if (!p) return;
  screens.open({ title: 'Shot', side: game.hud.club.name, cls: 'sheet-slip' }, () => {
    const s = game.hud;
    // A left-hander's fade bends to the left.
    const hand = game.settings.lefty ? -1 : 1;
    let shape = p.plan.shape * hand;
    let height = p.plan.height;
    const bends = !s.putting && (s.type.id === 'full' || s.type.id === 'knockdown' || s.type.id === 'stinger');
    const set = () => game.setShape((shape * hand) as ShotPlan['shape'], height);
    return {
      el: h('div', { class: 'page shots' },
        choice('Kind of shot', s.types.map((t) => ({ value: t.id, label: t.label, note: SHOT_NOTE[t.id] })), s.type.id, (v) => game.setType(v as ShotType)),
        bends ? choice('Shape', [{ value: -2, label: 'Full draw' }, { value: -1, label: 'Draw' }, { value: 0, label: 'Straight' }, { value: 1, label: 'Fade' }, { value: 2, label: 'Full fade' }], shape, (v) => { shape = v; set(); }) : null,
        bends || s.type.id === 'pitch' ? choice('Height', [{ value: -1, label: 'Low' }, { value: 0, label: 'Normal' }, { value: 1, label: 'High' }], height, (v) => { height = v as ShotPlan['height']; set(); }) : null),
    };
  });
}
