/** Properties that must hold for any shot on any real hole. */
import { describe, expect, it } from 'vitest';
import { Hole } from '../src/course/hole.ts';
import { isThermal, isWater, Surface, surfaceName } from '../src/course/surfaces.ts';
import {
  airFor,
  CLUBS,
  fixtures,
  launchFor,
  lieAt,
  makeWind,
  MARGIN,
  perfect,
  planTo,
  playable,
  playsLike,
  puttLine,
  RADIUS,
  seeded,
  simulate,
} from '../src/physics/index.ts';
import type { Env, Obstacle, ShotPlan, ShotResult, V3 } from '../src/physics/types.ts';
import { inside } from '../src/physics/sim.ts';
import { woodsOf } from '../src/physics/woods.ts';
import { diskFetcher, holeIds } from './helpers.ts';

const HOLES = await holeIds();
/** On each hole. All together they stay as many, however many holes there are. */
const SHOTS = Math.ceil(3600 / HOLES.length);
const ENDINGS = new Set(['rest', 'holed', 'splash', 'scald', 'out']);

function check(hole: Hole, r: ShotResult, tag: string): void {
  const t = r.track;
  const n = t.length / 4;
  const last = r.events[r.events.length - 1]!;
  expect(ENDINGS.has(last.kind), `${tag} ends with ${last.kind}`).toBe(true);
  expect(r.duration, tag).toBeLessThan(60);
  expect(r.duration, tag).toBeCloseTo((n - 1) / 120, 6);
  expect([...r.start, ...r.end, ...r.next, r.total, r.side, r.apex].every(Number.isFinite), tag).toBe(true);
  let low = 0;
  let jump = 0;
  for (let o = 0; o < t.length; o += 4) {
    low = Math.min(low, t[o + 2]! - RADIUS - hole.ground.height(t[o + 1]!, t[o + 3]!));
    if (o)
      jump = Math.max(jump, Math.hypot(t[o + 1]! - t[o - 3]!, t[o + 2]! - t[o - 2]!, t[o + 3]! - t[o - 1]!));
  }
  if (!r.holed) expect(low, `${tag} goes underground`).toBeGreaterThan(-0.02);
  expect(jump, `${tag} jumps`).toBeLessThan(0.9);
  let clock = 0;
  for (const e of r.events) {
    expect(e.t, `${tag} events out of order`).toBeGreaterThanOrEqual(clock);
    clock = e.t;
  }
  if (last.kind !== 'rest') return;

  const [x, y, z] = r.end;
  expect(y, tag).toBeCloseTo(hole.ground.height(x, z) + RADIUS, 6);
  expect(isWater(r.endSurface), tag).toBe(false);
  // Not inside a tree.
  const w = woodsOf(hole);
  hole.trees.near(x, z, 1, (i) => {
    expect(Math.hypot(hole.trees.x[i]! - x, hole.trees.z[i]! - z), `${tag} rests in a trunk`).toBeGreaterThan(
      w.trunk[i]! + RADIUS - 1e-3,
    );
  });
  // No trembling at the end: in the last second the ball turns back once or twice at most without a knock or a hop that can be heard.
  // A hop on rock or on a road is called hard, not bounce.
  let turns = -r.events.filter((e) => /trunk|bounce|hard/.test(e.kind) && e.t > r.duration - 1).length;
  for (let o = Math.max(8, t.length - 480); o < t.length; o += 4) {
    const ax = t[o - 3]! - t[o - 7]!;
    const az = t[o - 1]! - t[o - 5]!;
    if ((t[o + 1]! - t[o - 3]!) * ax + (t[o + 3]! - t[o - 1]!) * az < -1e-9) turns++;
  }
  expect(turns, `${tag} trembles`).toBeLessThan(4);
}

describe.each(HOLES)('hole %s', async (id) => {
  const hole = await Hole.load(id, diskFetcher);
  const p = hole.json.pins[0]!;
  const pin: V3 = [p[0], p[2], p[1]];
  const herd: Obstacle = {
    id: 'bison',
    kind: 'herd',
    at: [60, hole.ground.height(60, 60), 60],
    radius: 18,
    height: 1.8,
  };
  const plume: Obstacle = {
    id: 'plume',
    kind: 'geyser',
    at: [-60, hole.ground.height(-60, 40), 40],
    radius: 2,
    height: 30,
  };
  const env: Env = {
    air: airFor(p[2], 16),
    wind: makeWind({ from: 230, speed: 6, seed: 5 }),
    obstacles: [...fixtures(hole, pin), herd, plume],
    stimp: 10.5,
    wet: 0.3,
  };
  const half = hole.json.size / 2 - MARGIN - 4;

  it('random shots from random places come to a proper end', () => {
    const r = seeded(id.length * 7919);
    for (let i = 0; i < SHOTS; i++) {
      // Half of them around the tees and the line of play, half anywhere.
      const spots = [
        ...Object.values(hole.json.tees).map((t) => t.at),
        ...hole.json.path,
        [p[0], p[1]] as [number, number],
      ];
      const s = spots[Math.floor(r() * spots.length)]!;
      const x = i % 2 ? (r() * 2 - 1) * half : Math.max(-half, Math.min(half, s[0] + (r() - 0.5) * 60));
      const z = i % 2 ? (r() * 2 - 1) * half : Math.max(-half, Math.min(half, s[1] + (r() - 0.5) * 60));
      const aimDeg = r() * 360;
      const c = CLUBS[Math.floor(r() * CLUBS.length)]!;
      const plan: ShotPlan = {
        club: c.id,
        type: c.types[Math.floor(r() * c.types.length)]!,
        aimDeg,
        power: 0.05 + 1.03 * r(),
        shape: (Math.floor(r() * 5) - 2) as ShotPlan['shape'],
        height: (Math.floor(r() * 3) - 1) as ShotPlan['height'],
        puttRange: 15,
      };
      const lie = lieAt(hole, x, z, aimDeg, r);
      if (env.obstacles.some((o) => o.poly && inside(o.poly, x, z))) continue;
      const launch = launchFor(plan, lie, {
        power: plan.power,
        pathDeg: 8 * (r() - 0.5),
        faceDeg: 12 * (r() - 0.5),
        strikeQ: 0.7 + 0.3 * r(),
        tempo: 0,
      });
      const from: V3 = [x, 0, z];
      const opts = { pin, seed: i, putt: plan.type === 'putt' };
      const tag = `shot ${i}, ${c.id} ${plan.type} from ${surfaceName(lie.surface)}`;
      const shot = simulate(hole, env, from, launch, opts);
      check(hole, shot, tag);

      // Same inputs, same shot, bit for bit.
      if (i % 8 === 0) {
        const again = simulate(hole, env, from, launch, opts);
        expect(
          Buffer.compare(Buffer.from(again.track.buffer), Buffer.from(shot.track.buffer)),
          `${tag} is repeatable`,
        ).toBe(0);
        expect(again).toEqual(shot);
      }

      // The rules leave the ball where it lies, send it back, or drop it somewhere a golfer can stand.
      const [nx, ny, nz] = shot.next;
      const same = (q: V3): boolean => q.every((v, k) => v === shot.next[k]);
      if (isWater(shot.endSurface) || isThermal(shot.endSurface)) expect(shot.penalty, tag).not.toBeNull();
      if (!same(shot.end) && !same(shot.start)) {
        expect(playable(hole, env, nx, nz), `${tag} drop`).toBe(true);
        expect(ny, tag).toBeCloseTo(hole.ground.height(nx, nz) + RADIUS, 6);
        if (shot.penalty === 'thermal' || shot.penalty === null) {
          expect(Math.hypot(nx - p[0], nz - p[1]), `${tag} drop is nearer the hole`).toBeGreaterThanOrEqual(
            Math.hypot(shot.end[0] - p[0], shot.end[2] - p[1]) - 0.01,
          );
        }
      }
    }
  });

  it('a tee shot is quick to work out, and a different seed gives a different bounce', () => {
    const tee = Object.values(hole.json.tees)[0]!;
    const lie = lieAt(hole, tee.at[0], tee.at[1], tee.yaw, () => 0.5);
    const from: V3 = [tee.at[0], tee.y + RADIUS, tee.at[1]];
    const plan = planTo(hole, env, from, hole.json.path[0]!, lie);
    const l = launchFor(plan, lie, perfect(plan));
    const ends = new Set(
      Array.from({ length: 6 }, (_, seed) => simulate(hole, env, from, l, { pin, seed }).end.join()),
    );
    expect(ends.size).toBeGreaterThan(1);
    // The best of many: the machine that runs the tests may be busy with other things.
    // Without the herd of these tests: where it stands on the landing, most of the time goes into the search for a drop.
    const free = { ...env, obstacles: fixtures(hole, pin) };
    let best = Infinity;
    for (let i = 0; i < 60; i++) {
      const t0 = performance.now();
      simulate(hole, free, from, l, { pin, seed: i });
      best = Math.min(best, performance.now() - t0);
    }
    // 1.0 to 2.5 on the machine this was written on, up to 5.2 on a slow one of GitHub's. The limit is for a search gone wrong.
    expect(best, 'milliseconds a shot').toBeLessThan(15);
    const calm = playsLike(hole, env, from, pin);
    expect(calm).toBeGreaterThan(0);
    expect(calm).toBeLessThan(2000);
  });

  it('putts to every hole position can be read, and the read drops', () => {
    const calm: Env = { ...env, obstacles: [] };
    let asked = 0;
    let holed = 0;
    for (const [x, z, y] of hole.json.pins) {
      for (let k = 0; k < 8; k++) {
        const d = 1.5 + k;
        const a = (k * 2 * Math.PI) / 5;
        const at: V3 = [x + d * Math.sin(a), 0, z + d * Math.cos(a)];
        if (hole.surfaceAt(at[0], at[2]) !== Surface.green) continue;
        asked++;
        const read = puttLine(hole, calm, at, [x, y, z]);
        if (!read) continue;
        const plan: ShotPlan = {
          club: 'pt',
          type: 'putt',
          aimDeg: read.aimDeg,
          power: read.power,
          puttRange: read.puttRange,
          shape: 0,
          height: 0,
        };
        const shot = simulate(
          hole,
          calm,
          at,
          launchFor(
            plan,
            lieAt(hole, at[0], at[2], read.aimDeg, () => 0.5),
            perfect(plan),
          ),
          { pin: [x, y, z], seed: k, putt: true },
        );
        check(hole, shot, `putt ${k}`);
        if (shot.holed) holed++;
      }
    }
    expect(asked).toBeGreaterThan(0);
    expect(holed / asked).toBeGreaterThan(0.9);
  });
});
