/** What stands or lies in the way of a ball and costs nothing: aiming posts, roads and boardwalks. */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Hole } from '../src/course/hole.ts';
import { POST } from '../src/course/posts.ts';
import { Surface, type SurfaceId } from '../src/course/surfaces.ts';
import type { XZ } from '../src/course/types.ts';
import { rule } from '../src/game/rules.ts';
import { Sim } from '../src/game/sim.ts';
import { airFor, fixtures, playable, RADIUS, simulate } from '../src/physics/index.ts';
import type { Env, Launch, ShotResult, V3 } from '../src/physics/types.ts';
import { Posts } from '../src/render/posts.ts';
import { diskFetcher, holeIds } from './helpers.ts';

/** The hole with a post at each of these places. */
async function posted(id: string, posts: XZ[]): Promise<Hole> {
  const hole = await Hole.load(id, diskFetcher);
  hole.json.posts = posts;
  return hole;
}
const env = (hole: Hole): Env => ({
  air: airFor(hole.ground.height(0, 0), 15),
  wind: () => [0, 0, 0],
  obstacles: fixtures(hole, null),
  stimp: 10,
  wet: 0.3,
});
/** The game's rules, with nothing on the hole but what is built there. */
function rules(hole: Hole): Sim {
  const [x, z] = hole.json.pins[0]!;
  const sim = new Sim(hole, [x, hole.ground.height(x, z), z], 'standard');
  sim.set(
    { wind: { from: 0, speed: 0, gust: 0, seed: 1 }, tempC: 15, stimp: 10, wet: 0.3 },
    { herds: [], geysers: [], flag: true },
  );
  return sim;
}
const resting = (hole: Hole, [x, z]: XZ, surface: SurfaceId): ShotResult => {
  const end: V3 = [x, hole.ground.height(x, z) + RADIUS, z];
  return {
    track: new Float32Array([0, ...end, 1, ...end]),
    duration: 1,
    events: [],
    start: end,
    end,
    endSurface: surface,
    holed: false,
  } as unknown as ShotResult;
};
const words = (hole: Hole, r: ShotResult) =>
  rule(rules(hole).relief(r), r.end, r.endSurface, [], (x, z) => hole.surfaceAt(x, z));

describe('an aiming post', () => {
  const spot: XZ = [-40, 40];

  it('stops a ball that meets it, and only that one', async () => {
    const hole = await posted('lamar', [spot]);
    const past = (off: number) => {
      const from: V3 = [spot[0] - 15, hole.ground.height(spot[0] - 15, spot[1]) + 1, spot[1] + off];
      const low: Launch = { speed: 30, launchDeg: 4, azDeg: 90, spinRpm: 1000, axisDeg: 0 };
      const r = simulate(hole, env(hole), from, low, {});
      return r.events.some((e) => e.kind === 'hard');
    };
    expect(fixtures(hole, null).filter((o) => o.kind === 'post')).toEqual([
      { id: 'post-0', kind: 'post', at: [spot[0], hole.ground.height(...spot), spot[1]], ...POST },
    ]);
    expect(past(0)).toBe(true);
    expect(past(POST.radius + 0.1)).toBe(false);
    expect(past(-POST.radius - 0.1)).toBe(false);
  });

  it('gives a free drop to a ball that lies against it', async () => {
    const hole = await posted('lamar', [spot]);
    const near = resting(hole, [spot[0] + 0.4, spot[1]], hole.surfaceAt(...spot));
    const told = words(hole, near)!;
    expect(told).toMatchObject({ kind: 'relief', strokes: 0 });
    expect(told.text).toContain('by the aiming post');
    expect(Math.hypot(told.drop[0] - spot[0], told.drop[2] - spot[1])).toBeGreaterThan(1);
    expect(words(hole, resting(hole, [spot[0] + 3, spot[1]], hole.surfaceAt(...spot)))).toBeNull();
  });

  it('is drawn where it stands, as tall as it is, with a ball on top that is found from the tee', async () => {
    const hole = await posted('lamar', [spot]);
    const posts = new Posts(hole);
    const [pole, ball] = posts.group.children[0]!.children as [THREE.Object3D, THREE.Object3D];
    const box = (o: THREE.Object3D) => {
      posts.group.updateMatrixWorld();
      return new THREE.Box3().setFromObject(o);
    };
    const wide = (o: THREE.Object3D) => box(o).max.x - box(o).min.x;
    // Metres to a pixel one metre away, for a phone 844 pixels tall.
    const view = (2 * Math.tan((28 * Math.PI) / 180)) / 844;
    const foot = new THREE.Vector3(spot[0], hole.ground.height(...spot), spot[1]);
    posts.update(foot.clone().add(new THREE.Vector3(3, 1, 0)), view);
    expect(box(pole).max.y - foot.y).toBeCloseTo(POST.height, 1);
    expect(wide(pole)).toBeCloseTo(POST.radius * 2, 2);
    expect(wide(ball)).toBeCloseTo(0.6, 1);
    posts.update(foot.clone().add(new THREE.Vector3(250, 5, 0)), view);
    expect(wide(pole) / (250 * view)).toBeGreaterThan(1.9);
    // The dashes of the caddie's line are four pixels wide and lie over it.
    expect(wide(ball) / (250 * view)).toBeGreaterThan(8);
    expect(box(ball).min.y).toBeLessThan(box(pole).max.y);
    posts.dispose();
  });

  it('makes way for the second shot from beside it, and stands again from the tee', async () => {
    const hole = await posted('lamar', [spot]);
    const posts = new Posts(hole);
    const post = posts.group.children[0]!;
    const from = (d: number) => {
      posts.update(post.position.clone().add(new THREE.Vector3(d, 2, 0)), 0.001);
      return post.visible ? ((post.children[0] as THREE.Mesh).material as THREE.Material).opacity : 0;
    };
    expect(from(4)).toBe(0);
    expect(from(12)).toBe(0);
    expect(from(18)).toBeGreaterThan(0.2);
    expect(from(18)).toBeLessThan(0.8);
    expect(from(30)).toBe(1);
    expect(from(250)).toBe(1);
    posts.dispose();
  });
});

describe.each(await holeIds())('roads and boardwalks of %s', (id) => {
  it('give a free drop and say why', async () => {
    const hole = await Hole.load(id, diskFetcher);
    const half = hole.json.size / 2 - 12;
    // At the bottom of a canyon the ball is lost, on a road like anywhere else.
    const low = hole.json.canyon?.below ?? -Infinity;
    const here = (p: XZ) => Math.max(Math.abs(p[0]), Math.abs(p[1])) < half && hole.ground.height(...p) > low;
    // A few places on each: the middle of every piece that lies on the square.
    const middles = (lines: readonly XZ[][]): XZ[] =>
      lines.flatMap((l) => l.slice(1).map((b, i): XZ => [(l[i]![0] + b[0]) / 2, (l[i]![1] + b[1]) / 2]));
    const sim = rules(hole);
    for (const [lines, surface, by] of [
      [hole.json.roads.map((r) => r.pts), Surface.paved, 'by the road'],
      [hole.json.boardwalks, Surface.boardwalk, 'by the boardwalk'],
    ] as const) {
      const spots = middles(lines as XZ[][]).filter((p) => here(p) && hole.natural(...p) === surface);
      for (const p of spots.filter((_, i) => i % Math.ceil(spots.length / 12) === 0)) {
        // Mown grass never hides it from the rules.
        expect(hole.surfaceAt(...p), `${p}`).toBe(surface);
        const r = rule(sim.relief(resting(hole, p, surface)), [p[0], 0, p[1]], surface, [], (x, z) =>
          hole.surfaceAt(x, z),
        );
        expect(r, `${p}`).toMatchObject({ kind: 'relief', strokes: 0 });
        expect(r!.text).toContain(by);
        expect(playable(hole, env(hole), r!.drop[0], r!.drop[2]), `${p}`).toBe(true);
      }
    }
  });
});
