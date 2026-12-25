/** Which lines of play belong side by side on the map, and what each of them is called. */
import { Surface, type SurfaceId } from '../course/surfaces.ts';
import type { XZ } from '../course/types.ts';
import type { PlayLine } from '../graph/types.ts';
import { APART, WEDGE } from './plan.ts';
import { club } from './sim.ts';

/** What the lines are judged by. */
export interface Around {
  ball: XZ;
  pin: XZ;
  surfaceAt: (at: XZ) => SurfaceId;
  /** Where the caddie sends the ball. Null: it has no such idea here. */
  idea: XZ | null;
  /** On the tee of a hole that nobody reaches with one stroke. */
  start: boolean;
}

/** Strokes a line may cost more than the best one, if it loses no fewer balls. */
const DEARER = 0.4;
/** High grass, brush and trees are worth playing to only if they save this many strokes. */
const WILD = 0.5;
/** A line on which more balls than this are lost is not a safe one. */
const SAFE = 0.05;

const MOWN: ReadonlySet<SurfaceId> = new Set([
  Surface.fairway,
  Surface.firstCut,
  Surface.fringe,
  Surface.green,
  Surface.tee,
]);
const flat = (a: XZ, b: XZ): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * With the longer club two lines can turn out to be one; the open one is the one to talk about. Two of one name that end
 * well apart say how far they go.
 */
export function tellApart(lines: PlayLine[], far: (l: PlayLine) => string): PlayLine[] {
  const spot = (l: PlayLine): XZ => l.points[1] ?? l.points[0]!;
  const real = lines.filter(
    (l, i) =>
      !lines.some(
        (x, k) =>
          x.name === l.name &&
          flat(spot(x), spot(l)) < APART &&
          (k < i ? x.open || !l.open : x.open && !l.open),
      ),
  );
  return real.map((l) =>
    real.some((x) => x !== l && x.name === l.name) ? { ...l, name: `${l.name}, ${far(l)}` } : l,
  );
}

/**
 * A line stays if somebody could want it: it costs little more than the best that is open, or it loses fewer balls; it ends
 * on mown ground, or saves half a stroke where it does not. What the caddie says is always one of them. The one that he
 * says is the sensible one, and safe is what is shorter and holds.
 */
export function sensible(lines: PlayLine[], w: Around): PlayLine[] {
  const spot = (l: PlayLine): XZ => l.points[1] ?? w.pin;
  const lost = (l: PlayLine): number => l.lost ?? 0;
  const open = lines.filter((l) => l.open);
  const { idea } = w;
  const far = (l: PlayLine): number => (idea ? flat(spot(l), idea) : Infinity);
  const own = open.reduce<PlayLine | null>((n, l) => (far(l) < (n ? far(n) : APART + 1e-6) ? l : n), null);
  const best = open.reduce<PlayLine | null>((b, l) => (b && b.expected <= l.expected ? b : l), null);
  const wild = (l: PlayLine): boolean => !MOWN.has(w.surfaceAt(spot(l)));
  const stays = (l: PlayLine): boolean => {
    if (l === own || !best) return true;
    const others = open.filter((o) => o !== l);
    const alike = lines.filter((o) => o !== l && o.open === l.open && o.clubs[0] === l.clubs[0]);
    if (l.expected > best.expected + DEARER && !(l.open && lost(l) < lost(best) - 0.04)) return false;
    if (wild(l) && others.some((o) => !wild(o) && o.expected < l.expected + WILD)) return false;
    if (w.start && others.length && club(l.clubs[0]!).loft >= WEDGE) return false;
    // At the flag and beside it is a choice.
    if (flat(spot(l), w.pin) < 6) return true;
    // The same stroke twice: the spot of one of them was moved to where the club gets to.
    return !alike.some(
      (o) =>
        flat(spot(o), spot(l)) < APART / 2 &&
        (o === own || o.expected < l.expected || (o.expected === l.expected && o.id < l.id)),
    );
  };
  const order: PlayLine['kind'][] = ['safe', 'smart', 'bold', 'untried'];
  const kindOf = (l: PlayLine): PlayLine['kind'] => {
    if (!l.open || l.kind === 'untried') return l.kind;
    if (l === own) return 'smart';
    const shorter = !own || flat(w.ball, spot(l)) < flat(w.ball, spot(own));
    if (own && l.kind === 'smart') return shorter && lost(l) <= SAFE ? 'safe' : 'bold';
    return l.kind === 'safe' && (lost(l) > SAFE || (!shorter && lost(l) >= lost(own!))) ? 'bold' : l.kind;
  };
  return lines
    .filter(stays)
    .map((l) => ({ ...l, kind: kindOf(l) }))
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || Number(b.open) - Number(a.open));
}
