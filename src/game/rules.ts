/**
 * The course's local rules in words. The simulation decides what a rule costs and where the ball is
 * dropped (src/physics/relief.ts); this says so to the player and to the scorecard.
 */
import type { SurfaceId } from '../course/surfaces.ts';
import { Surface } from '../course/surfaces.ts';
import type { HerdState } from '../graph/types.ts';
import type { Penalty, V3 } from '../physics/types.ts';

export type RulingKind = Penalty | 'room' | 'relief' | 'edge';

export interface Ruling {
  kind: RulingKind;
  strokes: 0 | 1;
  /** "Scalded" */
  title: string;
  /** The ruling and the reason, in a sentence or two. */
  text: string;
  drop: V3;
  surface: SurfaceId;
  /** Herd that caused it. */
  herd?: string;
}

/** What the simulation found. Same shape as Relief in src/physics. */
export interface Found {
  penalty: Penalty | null;
  strokes: 0 | 1;
  free: boolean;
  next: V3;
  /** The ball went over a drop that nobody climbs down. */
  edge?: boolean;
  /** Nothing playable was passed on the way: from the tee once more. */
  again?: boolean;
  /** The animals as they stood when this was decided. By the time it is told they may have walked off. */
  herds?: readonly HerdState[];
  /** What stands in the way of the swing: "a building", "Liberty Cap". */
  beside?: string;
}

const WORDS: Record<Penalty | 'edge', [title: string, text: string]> = {
  water: ['In the water', 'One penalty stroke. You drop behind the point where the ball went in.'],
  thermal: [
    'Scalded',
    'Thermal ground is out of play: the crust is thin and the water close to boiling. One penalty stroke, and a drop on safe ground. Nothing may be thrown into a hot spring in the park: it does lasting harm.',
  ],
  out: ['Out of bounds', 'One penalty stroke. Play again from the same spot.'],
  edge: [
    'Over the edge',
    'One penalty stroke. Nobody climbs down for a ball: you drop on level ground beside the way it went.',
  ],
  unplayable: ['Unplayable', 'One penalty stroke, and a drop where you can stand and swing.'],
  wildlife: [
    'Among the animals',
    'One penalty stroke. Nobody goes in after it: you drop well clear of them.',
  ],
};
const AGAIN = 'One penalty stroke. Nobody climbs down for a ball: you play again from the tee.';

/** Metres from (x, z) to the edge of the ground a herd is using; negative inside. */
export const herdGap = (h: Pick<HerdState, 'at' | 'radius'>, x: number, z: number): number =>
  Math.hypot(x - h.at[0], z - h.at[1]) - h.radius;

const nearestHerd = (herds: readonly HerdState[], p: V3): HerdState | undefined =>
  [...herds].sort((a, b) => herdGap(a, p[0], p[2]) - herdGap(b, p[0], p[2]))[0];

/** Null: play it as it lies. `end` is where the ball stopped, `surfaceAt` tells what it is dropped on. */
export function rule(
  f: Found,
  end: V3,
  endSurface: SurfaceId,
  herds: readonly HerdState[],
  surfaceAt: (x: number, z: number) => SurfaceId,
  units: 'yards' | 'metres' = 'yards',
): Ruling | null {
  const drop = { drop: f.next, surface: surfaceAt(f.next[0], f.next[2]) };
  const herd = nearestHerd(f.herds ?? herds, end);
  if (f.penalty) {
    const kind = f.edge ? 'edge' : f.penalty;
    const [title, text] = WORDS[kind];
    return {
      kind,
      strokes: f.strokes,
      title,
      text: f.again ? AGAIN : text,
      ...drop,
      ...(f.penalty === 'wildlife' && herd ? { herd: herd.id } : {}),
    };
  }
  if (!f.free) return null;
  if (herd && herdGap(herd, end[0], end[2]) < herd.keep) {
    const room = units === 'yards' ? Math.round(herd.keep / 0.9144 / 5) * 5 : Math.round(herd.keep);
    return {
      kind: 'room',
      strokes: 0,
      title: 'Give them room',
      text: `Free drop. In the park you stay ${room} ${units} from ${herd.name.replace(/^The /, 'the ')}, and here too.`,
      ...drop,
      herd: herd.id,
    };
  }
  const by =
    endSurface === Surface.paved
      ? 'by the road'
      : endSurface === Surface.boardwalk
        ? 'by the boardwalk'
        : f.beside
          ? `by ${f.beside}`
          : 'where you cannot swing';
  return {
    kind: 'relief',
    strokes: 0,
    title: 'Free relief',
    text: `The ball stopped ${by}. You drop it clear, no penalty.`,
    ...drop,
  };
}
