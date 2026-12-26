/**
 * Ball simulation. A shot is worked out in full when it is struck and then played back:
 *
 *   const env = { air: airFor(hole.ground.height(x, z), 16), wind: makeWind({ from, speed, seed }), obstacles: [...], stimp: 10, wet: 0.4 };
 *   const lie = lieAt(hole, x, z, aim, rnd);
 *   const plan = planTo(hole, env, ball, target, lie);
 *   const preview = simulate(hole, steady(env), ball, launchFor(plan, lie, perfect(plan)), { pin });
 *   const result = simulate(hole, env, ball, launchFor(plan, lie, swing), { pin, seed, putt: plan.type === 'putt' });
 */
import { BOARDS, onDeck } from '../course/decks.ts';
import type { Hole } from '../course/hole.ts';
import { POST } from '../course/posts.ts';
import { blocks } from '../course/spans.ts';
import { isWater } from '../course/surfaces.ts';
import type { XZ } from '../course/types.ts';
import { relief } from './relief.ts';
import { play, type SimOptions } from './sim.ts';
import type { Env, Launch, Obstacle, ShotResult, V3 } from './types.ts';
import type { Wind } from './wind.ts';

export type * from './types.ts';
export type { Relief } from './relief.ts';
export type { SwingWindow } from './swing.ts';
export type { SimOptions } from './sim.ts';
export type { Wind, WindSpec } from './wind.ts';
export type { Rnd } from './rng.ts';
export { CLUBS, club } from './clubs.ts';
export { airFor, RADIUS } from './flight.ts';
export { bladed, flat, launchFor, perfect } from './launch.ts';
export { drawLie, JUMP, lieAt } from './lie.ts';
export { keepAway, pinOf, playable, relief, unplayable } from './relief.ts';
export { gauss, seeded } from './rng.ts';
export { HOLE_R, MARGIN, RATE } from './sim.ts';
export {
  carryOf,
  finish,
  LEVEL,
  planning,
  SPARE,
  planTo,
  playsLike,
  puttLine,
  puttPace,
  PUTT_RANGES,
  puttRangeFor,
  spread,
  usable,
  type Scatter,
} from './solve.ts';
export { expectedStrokes } from './strokes.ts';
export { LOOSE, OVER, quality, strain, strikeOf, THUMB, WINDOWS, type Hands } from './swing.ts';
export { makeWind } from './wind.ts';
export { trunkRadius } from './woods.ts';

/** Play a shot and apply the local rules to it. `from` is the ball's centre; it is lifted onto the ground if below it. */
export function simulate(hole: Hole, env: Env, from: V3, launch: Launch, opts: SimOptions = {}): ShotResult {
  const r = play(hole, hole, env, from, launch, opts);
  const { penalty, next } = relief(hole, env, r);
  return { ...r, penalty, next };
}

/** The same conditions without gusts, for previews. */
export const steady = (env: Env): Env => ({ ...env, wind: (env.wind as Partial<Wind>).steady ?? env.wind });

/** Name of a timber tee as an obstacle. */
export const TEE_DECK = 'a tee deck';

/** A loose rock smaller than this, metres across, gives way to a ball or lets it over. */
const BOULDER = 0.4;

/** Flagstick, buildings, landmarks, tee decks, boulders and aiming posts of a hole; add herds and erupting geysers as they come. */
export function fixtures(hole: Hole, pin: V3 | null): Obstacle[] {
  const list: Obstacle[] = hole.json.buildings.map((b, i) => {
    const xs = b.poly.map((p) => p[0]);
    const zs = b.poly.map((p) => p[1]);
    const x = (Math.min(...xs) + Math.max(...xs)) / 2;
    const z = (Math.min(...zs) + Math.max(...zs)) / 2;
    const y = Math.min(...b.poly.map((p) => hole.ground.height(p[0], p[1])));
    const radius = Math.max(...b.poly.map((p) => Math.hypot(p[0] - x, p[1] - z)));
    return {
      id: b.name ?? `building-${i}`,
      kind: 'building',
      at: [x, y, z],
      radius,
      height: b.height ?? 5,
      poly: b.poly,
    };
  });
  const block = (id: string, poly: XZ[], low: number, high: number, flat?: XZ): void => {
    const x = poly.reduce((a, p) => a + p[0], 0) / poly.length;
    const z = poly.reduce((a, p) => a + p[1], 0) / poly.length;
    const radius = Math.max(...poly.map((p) => Math.hypot(p[0] - x, p[1] - z)));
    list.push({ id, kind: 'building', at: [x, low, z], radius, height: high - low, poly, flat });
  };
  for (const k of hole.json.landmarks ?? []) {
    if (k.line) {
      for (const b of blocks(k, hole.ground)) block(k.name, b.poly, b.low, b.high, b.rise);
      continue;
    }
    const foot = hole.ground.height(...k.at);
    const poly = Array.from({ length: 10 }, (_, i): XZ => [
      k.at[0] + k.radius * Math.cos(i * 0.6283),
      k.at[1] + k.radius * Math.sin(i * 0.6283),
    ]);
    // On a slope its lower side reaches further down than its middle.
    const low = Math.min(foot, ...poly.map((p) => hole.ground.height(...p) - 0.3));
    block(k.name, poly, low, foot + k.height);
  }
  // A ball that rolls against a tee deck from below stays there; one that lies on it is above its walls.
  for (const d of hole.ground.decks) {
    const [l, h] = [d.long + BOARDS, d.half + BOARDS];
    const poly = [onDeck(d, l, -h), onDeck(d, l, h), onDeck(d, -l, h), onDeck(d, -l, -h)];
    block(TEE_DECK, poly, Math.min(...poly.map((p) => hole.ground.bare(...p)[0])) - 0.3, d.y - 0.02);
  }
  // The rest lie in the water, where a shot is over.
  (hole.json.boulders ?? []).forEach(([x, z, size], i) => {
    if (size < BOULDER || isWater(hole.surfaceAt(x, z))) return;
    list.push({
      id: `boulder-${i}`,
      kind: 'boulder',
      at: [x, hole.ground.height(x, z) + 0.05 * size, z],
      radius: 0.46 * size,
      height: 0.46 * size,
    });
  });
  (hole.json.posts ?? []).forEach(([x, z], i) =>
    list.push({ id: `post-${i}`, kind: 'post', at: [x, hole.ground.height(x, z), z], ...POST }),
  );
  if (pin)
    list.push({
      id: 'flagstick',
      kind: 'flagstick',
      at: [pin[0], hole.ground.height(pin[0], pin[2]), pin[2]],
      radius: 0.0095,
      height: 2.13,
    });
  return list;
}
