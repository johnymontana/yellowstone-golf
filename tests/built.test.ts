/** Timber tees, the viaduct and the walls beside a road: what a ball and a player meet. */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { onDeck } from '../src/course/decks.ts';
import { Heightfield } from '../src/course/heightfield.ts';
import { Hole } from '../src/course/hole.ts';
import { DECK_HALF, blocks, grade, stations } from '../src/course/spans.ts';
import { Surface } from '../src/course/surfaces.ts';
import { TreeSet } from '../src/course/trees.ts';
import type { HoleJson, Landmark } from '../src/course/types.ts';
import {
  RADIUS,
  TEE_DECK,
  airFor,
  fixtures,
  launchFor,
  perfect,
  relief,
  simulate,
} from '../src/physics/index.ts';
import type { Env, Lie, V3 } from '../src/physics/types.ts';
import { placeDecks } from '../src/render/course-decks.ts';
import { Builder } from '../src/render/course-parts.ts';
import { casts, viaduct } from '../src/render/course-viaduct.ts';
import type { GroundTextures } from '../src/render/terrain.ts';

/** A meadow that falls to the north, one metre in four, with a deck on it that looks down the slope. */
function slope(extra: Partial<HoleJson> = {}): Hole {
  const size = 256;
  const n = size + 1;
  const d = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) d[j * n + i] = 100 + (j - size / 2) / 4;
  const blank = new Uint8Array(size * size);
  const json = {
    id: 'site',
    number: 10,
    size,
    light: { date: '07-01' },
    pins: [[0, -100, 75]],
    path: [],
    tees: { gold: { at: [0, 0], yaw: 0, y: 100.8, deck: [6, 4.6], yards: 110 } },
    buildings: [],
    ...extra,
  } as unknown as HoleJson;
  return new Hole(
    json,
    new Heightfield(d, n, size),
    new TreeSet(new Uint8Array(0), size),
    // -8 m: far outside of everything mown.
    [blank, blank, blank, blank],
    [],
    [],
    blank,
  );
}

const env = (hole: Hole): Env => ({
  air: airFor(0, 25),
  wind: () => [0, 0, 0],
  obstacles: fixtures(hole, null),
  stimp: 10,
  wet: 0.4,
});
const LIE: Lie = {
  surface: Surface.tee,
  quality: 'clean',
  up: 0,
  side: 0,
  speed: 1,
  launch: 0,
  spin: 1,
  error: 1,
  blocked: false,
  label: '',
};
const putt = (hole: Hole, from: V3, aimDeg: number, puttRange: number) => {
  const p = { club: 'pt', type: 'putt', aimDeg, power: 1, shape: 0, height: 0, puttRange } as const;
  return simulate(hole, env(hole), from, launchFor(p, LIE, perfect(p)));
};

describe('a timber tee', () => {
  const hole = slope();
  const deck = hole.ground.decks[0]!;

  it('is level ground to everyone who stands on it, and leaves the slope below as it is', () => {
    for (const [u, v] of [
      [0, 0],
      [2.7, 3.4],
      [-2.7, -3.4],
    ] as const) {
      const [x, z] = onDeck(deck, u, v);
      expect([...hole.ground.sample(x, z)]).toEqual([100.8, 0, 0]);
      expect(hole.ground.bare(x, z)[0]).toBeCloseTo(100 + z / 4, 3);
    }
    expect(hole.ground.height(...onDeck(deck, 3, 0))).toBeCloseTo(99.25, 2);
  });

  it('has turf inside a frame of boards', () => {
    expect(hole.surfaceAt(...onDeck(deck, 2.2, 2.9))).toBe(Surface.tee);
    expect(hole.surfaceAt(...onDeck(deck, 2.6, 0))).toBe(Surface.boardwalk);
    expect(hole.surfaceAt(...onDeck(deck, 3, 0))).not.toBe(Surface.boardwalk);
  });

  it('lets a ball roll off the front and down the slope', () => {
    const r = putt(hole, [0, 100.8, 0], 0, 12);
    expect(r.end[2]).toBeLessThan(-3);
    expect(r.end[1]).toBeLessThan(hole.ground.bare(r.end[0], r.end[2])[0] + 0.1);
  });

  it('stops a ball that rolls against its posts from below', () => {
    const r = putt(hole, [0, hole.ground.height(0, -5), -5], 180, 9);
    expect(r.end[2]).toBeLessThan(-2.7);
    expect(r.end[1]).toBeLessThan(100);
    expect(fixtures(hole, null).map((o) => o.id)).toContain(TEE_DECK);
  });

  it('is no building beside a ball that lies on it', () => {
    // Topped, it stays on the turf, and is played from there.
    const topped = { speed: 2, launchDeg: 0, azDeg: 0, spinRpm: 0, axisDeg: 0 };
    for (const u of [-1.5, 0, 1]) {
      const [x, z] = onDeck(deck, u, 0);
      const r = simulate(hole, env(hole), [x, 100.8 + RADIUS, z], topped);
      expect(hole.surfaceAt(r.end[0], r.end[2])).toBe(Surface.tee);
      expect(relief(hole, env(hole), r)).toMatchObject({ penalty: null, free: false, next: r.end });
    }
    // From below it is.
    const under = simulate(hole, env(hole), [0, hole.ground.height(0, -3.6), -3.6], {
      ...topped,
      speed: 0.1,
    });
    expect(under.end[1]).toBeLessThan(100);
    expect(relief(hole, env(hole), under).free).toBe(true);
  });

  it('keeps rails out of the way of the ball and of the flag', () => {
    const high = slope({
      tees: { gold: { at: [0, 0], yaw: 0, y: 101.6, deck: [6, 4.6], yards: 110 } } as HoleJson['tees'],
    });
    const wood = new Builder(new THREE.Vector3());
    const strip = () => {};
    placeDecks(high, wood, { strip }, { color: null, normal: null } as unknown as GroundTextures);
    expect(wood.empty).toBe(false);
    let rail = 0;
    for (let i = 0; i < wood.pos.length; i += 3) {
      const [y, z] = [wood.pos[i + 1]!, wood.pos[i + 2]!];
      if (y > 102.4) rail++;
      // From level with the ball all the way forward there is nothing but a log at the edge.
      if (z < 0) expect(y - 101.6).toBeLessThan(0.16);
    }
    expect(rail).toBeGreaterThan(50);
  });
});

describe('a pillar of rock on a slope', () => {
  // So wide that its lower edge stands four metres below its middle.
  const rock: Landmark = { model: 'spire_a', name: 'a spire', at: [0, -40], radius: 16, height: 30 };
  const hole = slope({ tees: {}, landmarks: [rock] });
  const fly = (z: number, azDeg: number) => {
    const shot = { speed: 30, launchDeg: azDeg ? 12 : -12, azDeg, spinRpm: 0, axisDeg: 0 };
    const { track } = simulate(hole, env(hole), [0, hole.ground.height(0, z) + 0.3, z], shot);
    return track.filter((_, i) => i % 4 === 3);
  };

  it('keeps a ball out from below as well as from above', () => {
    expect(Math.max(...fly(-62, 180))).toBeLessThan(-55);
    expect(Math.min(...fly(-16, 0))).toBeGreaterThan(-25);
  });
});

describe('a boulder', () => {
  const hole = slope({
    tees: {},
    boulders: [
      [0, -20, 2],
      [30, -20, 0.3],
    ],
  });
  const roll = (x: number) =>
    simulate(hole, env(hole), [x, hole.ground.height(x, -16), -16], {
      speed: 12,
      launchDeg: 0,
      azDeg: 0,
      spinRpm: 0,
      axisDeg: 0,
    });

  it('on dry land turns a ball away, and a small one does not', () => {
    const hit = roll(0);
    expect(hit.events.some((e) => e.ref === 'boulder-0')).toBe(true);
    // The rock is a ball about a point a little above the ground, 0.92 m thick each way.
    const y = hole.ground.height(0, -20) + 0.1;
    for (let i = 0; i < hit.track.length; i += 4)
      expect(Math.hypot(hit.track[i + 1]!, hit.track[i + 2]! - y, hit.track[i + 3]! + 20)).toBeGreaterThan(
        0.92,
      );
    expect(roll(30).events.some((e) => e.ref)).toBe(false);
    expect(roll(30).end[2]).toBeLessThan(hit.end[2] - 3);
  });
});

describe('things along a line', () => {
  const line: Landmark['line'] = [
    [-40, -30],
    [-14, -52],
    [20, -53],
    [50, -30],
  ];
  const hole = slope({
    tees: {},
    landmarks: [{ model: 'viaduct', name: 'the viaduct', at: [5, -50], radius: 50, height: 3, line }],
  });

  it('steps evenly along the curve and passes through its points', () => {
    const p = stations(line, 3);
    const gaps = p.slice(1).map((b, i) => Math.hypot(b.x - p[i]!.x, b.z - p[i]!.z));
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.05);
    for (const [x, z] of line)
      expect(Math.min(...p.map((q) => Math.hypot(q.x - x, q.z - z)))).toBeLessThan(1.6);
    for (const q of p) expect(Math.hypot(q.dx, q.dz)).toBeCloseTo(1, 6);
  });

  it('carries the road of a viaduct on an even grade, solid from the ground up', () => {
    const y = grade(line, hole.ground);
    expect(y(0)).toBeCloseTo(hole.ground.height(-40, -30), 3);
    expect(y(1)).toBeCloseTo(hole.ground.height(50, -30), 3);
    const b = blocks(hole.json.landmarks![0]!, hole.ground);
    for (const k of b) expect(k.low).toBeLessThan(k.high);
    // A ball that flies at its face drops there; one from above would land on the road.
    const p = { club: '7i', type: 'full', aimDeg: 180, power: 1, shape: 0, height: 0 } as const;
    const low = { ...launchFor(p, LIE, perfect(p)), launchDeg: 20, spinRpm: 0, speed: 30 };
    const z = -53 - DECK_HALF - 14;
    const r = simulate(hole, env(hole), [5, hole.ground.height(5, z), z], low);
    expect(r.end[2]).toBeLessThan(-53 - DECK_HALF + 1);
  });

  it('lets a ball that comes down on its road bounce, roll and stay there', () => {
    const y = grade(line, hole.ground)(0.5);
    const shot = { speed: 5, launchDeg: -75, azDeg: 90, spinRpm: 0, axisDeg: 0 };
    const r = simulate(hole, env(hole), [-8, y + 2, -54], shot);
    expect(r.events[0]).toMatchObject({ kind: 'hard', surface: Surface.paved });
    expect(r.end[1]).toBeCloseTo(y + RADIUS, 1);
    expect(r.total).toBeGreaterThan(2);
    expect(r.endSurface).toBe(Surface.paved);
    // Across the road it goes over the side.
    const over = simulate(hole, env(hole), [5, y + 5, -53], { ...shot, azDeg: 0, launchDeg: -40, speed: 14 });
    expect(over.end[2]).toBeLessThan(-53 - DECK_HALF);
    expect(over.end[1]).toBeCloseTo(hole.ground.height(over.end[0], over.end[2]) + RADIUS, 3);
  });

  it('turns the outside of every wall and pier to whoever looks at the viaduct', () => {
    const b = casts(new THREE.Vector3());
    viaduct(hole.json.landmarks![0]!, hole.ground, b);
    const both = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    const all = [b.plain, b.boards, b.paint].map((k) => k.mesh(both));
    const y = grade(line, hole.ground);
    const p = stations(line, 1.5);
    const long = p.at(-1)!.s;
    let hits = 0;
    for (const [i, q] of p.entries())
      // From both ways along the road, from below, level with it and above.
      for (const [along, high, aim] of [
        [-14, -5, -4],
        [14, -5, -4],
        [-9, 0, -0.5],
        [9, 6, 0],
      ] as const) {
        const eye = new THREE.Vector3(
          q.x + q.dz * 16 + q.dx * along,
          y(q.s / long) + high,
          q.z - q.dx * 16 + q.dz * along,
        );
        const to = new THREE.Vector3(q.x, y(q.s / long) + aim, q.z).sub(eye).normalize();
        const hit = new THREE.Raycaster(eye, to).intersectObjects(all)[0];
        // What lies in the ground nobody sees.
        if (!hit || hit.point.y < hole.ground.bare(hit.point.x, hit.point.z)[0]) continue;
        hits++;
        expect(hit.face!.normal.dot(to), `station ${i}, ${along} m along`).toBeLessThan(0);
      }
    expect(hits).toBeGreaterThan(100);
  });
});
