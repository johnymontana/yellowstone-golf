/** Local rules (docs/design.md, section 3): what a shot costs and where the next one is played from. */
import type { Hole } from '../course/hole.ts';
import { isThermal, isWater, Surface } from '../course/surfaces.ts';
import type { XZ } from '../course/types.ts';
import { RADIUS } from './flight.ts';
import { NEAR_TRUNK, stance } from './lie.ts';
import { inside, MARGIN, type Flown } from './sim.ts';
import type { Env, Obstacle, Penalty, ShotResult, V3 } from './types.ts';
import { woodsOf } from './woods.ts';

export interface Relief {
  penalty: Penalty | null;
  /** Ball centre of the next shot. */
  next: V3;
  strokes: 0 | 1;
  /** The ball was moved without a penalty. */
  free: boolean;
  /** One plain sentence for the player; empty when the ball is played as it lies. */
  text: string;
}

/** Room the rules ask for around an animal or a herd, metres. */
export const keepAway = (o: Obstacle): number => o.keep ?? (/bear|griz|wolf|wolv/i.test(o.id) ? 91 : 23);

const WALL = 1.5;
/** Farthest free drop from a boardwalk or a road, metres. */
const FAR_DROP = 140;
/** A drop to the side of where a ball went into the water, metres: two lengths of a club and a stride. */
const SIDE_DROP = 5;
/** Footing that nobody walks away from, degrees, and how far a player looks round for it before dropping, metres. */
const EVEN = 4;
const LOOK_ROUND = 5;
/** Room to swing beside an aiming post, metres. */
const POST_ROOM = 1;
/** The same beside a boulder: nobody is made to drop against one. */
const STONE_ROOM = 0.8;
const at = (hole: Hole, x: number, z: number): V3 => [x, hole.ground.height(x, z) + RADIUS, z];

/** Where the hole is: the flagstick, or the first hole position. */
export function pinOf(hole: Hole, env: Env): XZ {
  const f = env.obstacles.find((o) => o.kind === 'flagstick');
  if (f) return [f.at[0], f.at[2]];
  const p = hole.json.pins[0]!;
  return [p[0], p[1]];
}

/** `y`: height of the ball. One that lies on a tee deck, or above a low wall, has nothing beside it. */
function byWall(o: Obstacle, x: number, y: number, z: number): boolean {
  if (o.kind !== 'building') return false;
  if (Math.hypot(x - o.at[0], z - o.at[2]) > o.radius + WALL) return false;
  if (o.at[1] + o.height <= y - RADIUS + 0.03) return false;
  if (!o.poly) return true;
  if (inside(o.poly, x, z)) return true;
  return o.poly.some(([ax, az], i) => {
    const [bx, bz] = o.poly![(i + 1) % o.poly!.length]!;
    const l = (bx - ax) ** 2 + (bz - az) ** 2;
    const k = l ? Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / l)) : 0;
    return Math.hypot(x - ax - k * (bx - ax), z - az - k * (bz - az)) < WALL;
  });
}

const byPost = (o: Obstacle, x: number, z: number): boolean =>
  o.kind === 'post' && Math.hypot(x - o.at[0], z - o.at[2]) < o.radius + POST_ROOM;

const tooClose = (o: Obstacle, x: number, z: number): boolean =>
  o.kind === 'herd' && Math.hypot(x - o.at[0], z - o.at[2]) < o.radius + keepAway(o);

/** May a ball be dropped here? Dry, cool, open, near level ground a golfer can stand on. */
export function playable(hole: Hole, env: Env, x: number, z: number): boolean {
  if (!hole.ground.contains(x, z, MARGIN + 4)) return false;
  // Cheapest first: a search that starts beside a herd asks here some thousand times before it is far enough away.
  for (const o of env.obstacles) if (tooClose(o, x, z)) return false;
  const s = hole.surfaceAt(x, z);
  if (isThermal(s) || isWater(s) || s === Surface.boardwalk || s === Surface.paved || s === Surface.sand)
    return false;
  const y = hole.ground.height(x, z) + RADIUS;
  for (const o of env.obstacles) {
    if (byWall(o, x, y, z) || byPost(o, x, z)) return false;
    if (o.kind === 'boulder' && Math.hypot(x - o.at[0], z - o.at[2]) < o.radius + STONE_ROOM) return false;
    if (o.kind === 'geyser' && Math.hypot(x - o.at[0], z - o.at[2]) < o.radius + 1) return false;
  }
  // Nobody stands on thermal ground to play a shot, nor on an island in it.
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8;
    const r = i % 2 ? 3 : 1.5;
    const q = hole.surfaceAt(x + r * Math.cos(a), z + r * Math.sin(a));
    if (isThermal(q) || (isWater(q) && r < 2)) return false;
  }
  const { up, side } = stance(hole, x, z, 0);
  if (Math.hypot(up, side) > 14) return false;
  let clear = true;
  // No trunk that the next lie would call in the way, or a player pays for a drop and stands where he stood.
  hole.trees.near(x, z, 1.5, (i) => {
    const room = Math.max(woodsOf(hole).trunk[i]! + 0.9, NEAR_TRUNK + 0.05);
    if (Math.hypot(hole.trees.x[i]! - x, hole.trees.z[i]! - z) < room) clear = false;
  });
  return clear;
}

/** Nearest playable point to (x, z) that is no nearer the hole, or anywhere about. */
function nearest(
  hole: Hole,
  env: Env,
  x: number,
  z: number,
  pin: XZ,
  reach: number,
  anywhere = false,
): V3 | null {
  const least = anywhere ? 0 : Math.hypot(x - pin[0], z - pin[1]) - 1e-6;
  const back = Math.atan2(z - pin[1], x - pin[0]);
  for (let r = 0; r <= reach; r += r < 20 ? 0.5 : 1) {
    const n = Math.max(1, Math.ceil((2 * Math.PI * r) / 1.5));
    for (let i = 0; i < n; i++) {
      // Straight back first, then to either side.
      const a = back + ((i % 2 ? 1 : -1) * Math.ceil(i / 2) * 2 * Math.PI) / n;
      const px = x + r * Math.cos(a);
      const pz = z + r * Math.sin(a);
      if (Math.hypot(px - pin[0], pz - pin[1]) >= least && playable(hole, env, px, pz))
        return at(hole, px, pz);
    }
  }
  return null;
}

/**
 * The brink of a bank is the ground nearest to where a ball went into the water, and the worst to stand on. The rules
 * give a player room to choose: the evenest footing a few steps round, no nearer the hole.
 */
function even(hole: Hole, env: Env, from: V3, pin: XZ, least: number): V3 {
  const tilt = (x: number, z: number): number => {
    const { up, side } = stance(hole, x, z, 0);
    return Math.hypot(up, side);
  };
  let best = from;
  let low = tilt(from[0], from[2]);
  for (let r = 1; r <= LOOK_ROUND && low > EVEN; r++)
    for (let i = 0; i < 16; i++) {
      const x = from[0] + r * Math.cos((i * Math.PI) / 8);
      const z = from[2] + r * Math.sin((i * Math.PI) / 8);
      if (Math.hypot(x - pin[0], z - pin[1]) < least) continue;
      const t = tilt(x, z);
      // A step for less than a degree is not worth it.
      if (t < low - 1 && playable(hole, env, x, z)) [best, low] = [at(hole, x, z), t];
    }
  return best;
}

/** On the line from the hole through (x, z), as near behind it as the ground allows. */
function behind(hole: Hole, env: Env, x: number, z: number, pin: XZ, reach: number): V3 | null {
  const d = Math.hypot(x - pin[0], z - pin[1]);
  if (d < 0.5) return null;
  const ux = (x - pin[0]) / d;
  const uz = (z - pin[1]) / d;
  for (let r = 0.5; r <= reach; r += 1) {
    for (const s of [0, 1.5, -1.5, 3, -3]) {
      if (playable(hole, env, x + ux * r - uz * s, z + uz * r + ux * s))
        return at(hole, x + ux * r - uz * s, z + uz * r + ux * s);
    }
  }
  return null;
}

/** Where the ball last crossed from land over the water it ended in. */
function entry(hole: Hole, r: Flown): XZ {
  const t = r.track;
  for (let o = t.length - 4; o >= 0; o -= 4) {
    if (!isWater(hole.surfaceAt(t[o + 1]!, t[o + 3]!))) return [t[o + 1]!, t[o + 3]!];
  }
  return [r.start[0], r.start[2]];
}

/** Apply the rules to a finished shot. simulate() has done this already; ask again if herds or geysers changed since. */
export function relief(hole: Hole, env: Env, r: Flown | ShotResult): Relief {
  const pin = pinOf(hole, env);
  const [x, y, z] = r.end;
  const has = (k: string): boolean => r.events.some((e) => e.kind === k);
  const give = (penalty: Penalty | null, next: V3 | null, text: string): Relief => ({
    penalty,
    next: next ?? r.start,
    strokes: penalty ? 1 : 0,
    free: !penalty && !!text,
    text: next || !text ? text : `${text.split(':')[0]}: played again from the same spot.`,
  });
  if (r.holed) return give(null, r.end, '');
  if (has('out')) return give('out', null, 'Out of bounds: ');
  if (isThermal(r.endSurface)) {
    return give(
      'thermal',
      nearest(hole, env, x, z, pin, 120),
      'Scalded: one stroke, dropped at the nearest safe ground.',
    );
  }
  if (r.endSurface === Surface.water) {
    const [ex, ez] = entry(hole, r);
    // Beside a creek the line from the hole leads over to the far bank: first a drop on this one, no nearer the hole.
    const drop =
      nearest(hole, env, ex, ez, pin, SIDE_DROP) ??
      behind(hole, env, ex, ez, pin, 60) ??
      nearest(hole, env, ex, ez, pin, 60);
    const footing = drop && even(hole, env, drop, pin, Math.hypot(ex - pin[0], ez - pin[1]));
    return give('water', footing, 'In the water: one stroke, dropped behind where it went in.');
  }
  const crowd = env.obstacles.find((o) => tooClose(o, x, z));
  if (has('herd')) {
    const next = crowd ? nearest(hole, env, x, z, pin, 160) : r.end;
    return give('wildlife', next, 'Among the animals: one stroke, and give them room.');
  }
  if (crowd)
    return give(
      null,
      nearest(hole, env, x, z, pin, 160),
      'Too close to the animals: free drop at a safe distance.',
    );
  const post = env.obstacles.some((o) => byPost(o, x, z));
  if (
    r.endSurface === Surface.boardwalk ||
    r.endSurface === Surface.paved ||
    post ||
    env.obstacles.some((o) => byWall(o, x, y, z))
  ) {
    const what =
      r.endSurface === Surface.boardwalk
        ? 'On the boardwalk'
        : r.endSurface === Surface.paved
          ? 'On the road'
          : post
            ? 'Beside an aiming post'
            : 'Beside a building';
    // From the middle of a geyser basin it can be far to safe ground, and the only one may lie toward the hole.
    const next = nearest(hole, env, x, z, pin, FAR_DROP) ?? nearest(hole, env, x, z, pin, FAR_DROP, true);
    return next ? give(null, next, `${what}: free drop.`) : give(null, r.end, '');
  }
  return give(null, r.end, '');
}

/** The player gives up on a lie: one stroke, a drop beside the ball, else behind it, else from where the last shot was played. */
export function unplayable(hole: Hole, env: Env, ball: V3, lastFrom: V3): Relief {
  const pin = pinOf(hole, env);
  const next =
    nearest(hole, env, ball[0], ball[2], pin, 2.5) ??
    behind(hole, env, ball[0], ball[2], pin, 40) ??
    nearest(hole, env, ball[0], ball[2], pin, 40);
  return {
    penalty: 'unplayable',
    next: next ?? lastFrom,
    strokes: 1,
    free: false,
    text: next
      ? 'Unplayable: one stroke and a drop.'
      : 'Unplayable: one stroke, played again from the same spot.',
  };
}
