/**
 * Where the timber tee decks have rails: along the sides and behind, where somebody could step off a height. Never in
 * front, and never where a post would stand before the ball, the line of play, the flag or the sight of the hole as they
 * are seen from any tee; and not toward another deck a step or two away.
 */
import { BOARDS, deckAt, onDeck, type Deck } from '../course/decks.ts';
import type { Hole } from '../course/hole.ts';
import type { XZ } from '../course/types.ts';

/** A drop at the edge that asks for a rail, metres. */
const DROP = 0.55;
/** Height of the upper bar over the boards. */
export const RAIL = 0.95;
/** Width of the steps, metres. */
export const STAIR = 1.3;
/** Metres from one place that is looked at to the next. */
const STEP = 0.25;
/** The shortest rail that somebody would build. */
const LEAST = 0.8;
/** Metres to the next deck within which there is nothing to fall into. */
const CLOSE = 3.4;
/** The lens at address: metres behind the ball and above it (`aimAddress` in src/game/camera.ts). */
const LENS = [5.2, 1.9] as const;
/** Degrees kept free on either side of what the player looks at; and on his own deck, where he stands with the ball. */
const MARGIN = 6;
const OWN = 38;
/** A sight farther from the line of play than this is not in the picture at address. */
const WIDE = 45;

/** One edge of a deck: a line in deck space from a to b, its outer side pointing along `out`. */
export interface Edge {
  name: 'front' | 'back' | 'left' | 'right';
  a: XZ;
  b: XZ;
  out: XZ;
  /** Metres from boards to ground a step outside, at every half metre. */
  drop: number[];
  /** Another deck lies there. */
  joined: boolean;
}

export interface Steps {
  edge: Edge;
  at: number;
  drop: number;
}

export function edges(hole: Hole, d: Deck): Edge[] {
  const [l, h] = [d.long + BOARDS, d.half + BOARDS];
  const others = hole.ground.decks.filter((k) => k !== d);
  const sides: [Edge['name'], XZ, XZ, XZ][] = [
    ['front', [l, -h], [l, h], [1, 0]],
    ['back', [-l, h], [-l, -h], [-1, 0]],
    ['left', [-l, -h], [l, -h], [0, -1]],
    ['right', [l, h], [-l, h], [0, 1]],
  ];
  return sides.map(([name, a, b, out]) => {
    const n = Math.round(length({ a, b }) / 0.5);
    const at = (k: number, off: number) =>
      onDeck(d, ...along({ a, b, out }, (k / n) * length({ a, b }), off));
    const all = Array.from({ length: n + 1 }, (_, k) => k);
    return {
      name,
      a,
      b,
      out,
      drop: all.map((k) => d.y - hole.ground.bare(...at(k, 0.35))[0]),
      joined: all.filter((k) => deckAt(others, ...at(k, 0.3))).length > n / 2,
    };
  });
}

export const length = (e: Pick<Edge, 'a' | 'b'>): number => Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);

/** The point `s` metres along an edge and `o` outside of it, in deck space. */
export function along(e: Pick<Edge, 'a' | 'b' | 'out'>, s: number, o: number): XZ {
  const k = s / length(e);
  return [e.a[0] + (e.b[0] - e.a[0]) * k + e.out[0] * o, e.a[1] + (e.b[1] - e.a[1]) * k + e.out[1] * o];
}

/** Steps go where the ground is nearest: behind the tee if it can be, or else at the rear end of a side. */
export function stairs(all: readonly Edge[]): Steps | null {
  let best = Infinity;
  let hit: Steps | null = null;
  for (const k of all) {
    if (k.name === 'front' || k.joined) continue;
    const l = length(k);
    // Behind the tee to the right of the ball, on the sides behind it: never in front of the camera at address.
    const at = k.name === 'back' ? l * 0.3 : k.name === 'left' ? 1.0 : l - 1.0;
    const drop = k.drop[Math.min(Math.round(at / 0.5), k.drop.length - 1)]!;
    const score = Math.abs(drop - 0.4) + (k.name === 'back' ? 0 : 0.35);
    if (score < best) {
      best = score;
      hit = { edge: k, at, drop };
    }
  }
  return hit && hit.drop > 0.12 && hit.drop < 2.6 ? hit : null;
}

/** What is seen from a tee: the lens, the bearing it looks along, and how far to each side and how low the picture has to stay free. */
interface View {
  tee: string;
  eye: readonly [number, number, number];
  yaw: number;
  from: number;
  to: number;
  low: number;
}

const DEG = Math.PI / 180;
const bearing = (x: number, z: number, yaw: number): number =>
  ((Math.atan2(x, -z) / DEG - yaw + 900) % 360) - 180;

function views(hole: Hole): View[] {
  const { tees, path, pins, sight } = hole.json;
  const y = (p: XZ) => hole.ground.height(...p);
  return Object.entries(tees).map(([tee, t]) => {
    const spots = [...path.slice(0, 1), ...pins].map((p): XZ => [p[0], p[1]]);
    const first = spots[0]!;
    const aim = Math.atan2(first[0] - t.at[0], -(first[1] - t.at[1])) / DEG;
    const [dx, dz] = [Math.sin(aim * DEG), -Math.cos(aim * DEG)];
    const eye = [t.at[0] - dx * LENS[0], y(t.at) + LENS[1], t.at[1] - dz * LENS[0]] as const;
    const seen = spots.map((p) => [p[0], y(p), p[1]] as const);
    if (sight) seen.push([sight.at[0], sight.at[2], sight.at[1]]);
    const v: View = { tee, eye, yaw: aim, from: 0, to: 0, low: 0 };
    for (const p of seen) {
      const off = bearing(p[0] - eye[0], p[2] - eye[2], aim);
      if (Math.abs(off) > WIDE) continue;
      v.from = Math.min(v.from, off);
      v.to = Math.max(v.to, off);
      v.low = Math.min(v.low, Math.atan2(p[1] - eye[1], Math.hypot(p[0] - eye[0], p[2] - eye[2])) / DEG);
    }
    return v;
  });
}

/** Whether the top of a rail of deck `d` at (x, z) stands before what is seen from a tee. */
function before(v: View, d: Deck, x: number, z: number): boolean {
  const [dx, dz] = [x - v.eye[0], z - v.eye[2]];
  const off = bearing(dx, dz, v.yaw);
  if (v.tee === d.id) return Math.abs(off) < OWN;
  const top = Math.atan2(d.y + RAIL - v.eye[1], Math.hypot(dx, dz)) / DEG;
  return off > v.from - MARGIN && off < v.to + MARGIN && top > v.low - MARGIN / 2;
}

/** The stretches of an edge with a rail, in metres from its start. */
export function rails(hole: Hole, d: Deck, k: Edge, steps: Steps | null): [number, number][] {
  if (k.name === 'front' || k.joined) return [];
  const l = length(k);
  const others = hole.ground.decks.filter((o) => o !== d);
  const all = views(hole);
  const needed = (s: number): boolean => {
    if (steps?.edge === k && Math.abs(s - steps.at) < STAIR / 2 + 0.08) return false;
    const [x, z] = onDeck(d, ...along(k, s, 0));
    if (d.y - hole.ground.bare(...onDeck(d, ...along(k, s, 0.35)))[0] < DROP) return false;
    if ([0.6, CLOSE / 2, CLOSE].some((o) => deckAt(others, ...onDeck(d, ...along(k, s, o))))) return false;
    return !all.some((v) => before(v, d, x, z));
  };
  const out: [number, number][] = [];
  let from: number | null = null;
  const n = Math.round((l - 0.12) / STEP);
  const at = (i: number) => 0.06 + ((l - 0.12) * i) / n;
  for (let i = 0; i <= n + 1; i++) {
    const on = i <= n && needed(at(i));
    if (on) from ??= at(i);
    else if (from !== null) {
      if (at(i - 1) - from >= LEAST) out.push([from, at(i - 1)]);
      from = null;
    }
  }
  return out;
}

/** The rest of an edge over a drop, where a log at the foot has to do: too low for a post before a shot or the view. */
export function kerbs(k: Edge, high: readonly [number, number][], steps: Steps | null): [number, number][] {
  if (k.name === 'back' || k.joined || Math.max(...k.drop) < DROP) return [];
  const taken = [...high];
  if (steps?.edge === k) taken.push([steps.at - STAIR / 2, steps.at + STAIR / 2]);
  taken.sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  let from = 0;
  for (const [a, b] of [...taken, [length(k), 0]] as const) {
    if (a - from > 1.2) out.push([from + 0.12, a - 0.12]);
    from = b;
  }
  return out;
}
