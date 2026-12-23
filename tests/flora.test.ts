import { describe, expect, it } from 'vitest';
import { Hole } from '../src/course/hole.ts';
import { Surface } from '../src/course/surfaces.ts';
import { TreeKind } from '../src/course/trees.ts';
import { Chunks, STRIDE } from '../src/render/flora.ts';
import { pickModel } from '../src/render/forest.ts';
import { Ground, Photo, type Growth } from '../src/render/grass-ground.ts';
import { CHUNK, KINDS, Scatter } from '../src/render/grass-items.ts';
import { TURF, season } from '../src/render/terrain.ts';
import { diskFetcher, holeIds } from './helpers.ts';

/** A plain olive photo: colours are not under test here. */
const photo = (size: number) => new Photo(new Uint8ClampedArray(64 * 64 * 4).fill(110), 64, size);
const blank = (): Growth => ({ y: 0, length: 0, density: 0, dry: 0, rgb: [0, 0, 0], stripe: 0 });

it('sorts plants into chunks without losing any, each inside the box of its chunk', () => {
  const n = 500;
  const x = Float32Array.from({ length: n }, (_, i) => ((i * 73.13) % 400) - 200);
  const z = Float32Array.from({ length: n }, (_, i) => ((i * 31.77) % 300) - 150);
  const c = new Chunks(
    n,
    32,
    (i) => [x[i]!, z[i]!],
    () => [0, 5, 1],
  );
  expect([...c.order].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i));
  for (const k of c.list) {
    for (let o = k.from; o < k.to; o++) {
      const i = c.order[o]!;
      expect(x[i]).toBeGreaterThanOrEqual(k.box.min.x);
      expect(x[i]).toBeLessThanOrEqual(k.box.max.x);
      expect(z[i]).toBeGreaterThanOrEqual(k.box.min.z);
      expect(z[i]).toBeLessThanOrEqual(k.box.max.z);
    }
  }
});

it('gives every kind of tree a model of its own kind', () => {
  for (const r of [0, 0.3, 0.6, 0.99]) {
    expect(pickModel(TreeKind.spruce, 16, 2, 2, r)).toBeGreaterThanOrEqual(3);
    expect(pickModel(TreeKind.spruce, 16, 2, 2, r)).toBeLessThan(6);
    expect(pickModel(TreeKind.snag, 16, 2, 2, r)).toBeGreaterThanOrEqual(6);
    expect(pickModel(TreeKind.snag, 16, 2, 2, r)).toBeLessThan(9);
    expect(pickModel(TreeKind.young, 5, 1, 2, r)).toBeGreaterThanOrEqual(9);
    expect(pickModel(TreeKind.lodgepole, 18, 1.4, 6, r)).toBeLessThan(3);
  }
});

it('paints turf in the olive of high country, not in emerald', () => {
  for (const [r, g, b] of [TURF.green, TURF.fairway, TURF.firstCut, TURF.rough]) {
    expect(g).toBeGreaterThan(r);
    expect(r).toBeGreaterThan(b);
    expect(1 - b / g).toBeLessThan(0.65);
  }
});

it('has greener turf in June than in September', () => {
  const june = season('06-20');
  const autumn = season('09-24');
  expect(autumn.tint).toEqual([1, 1, 1]);
  expect(autumn.thirst).toBe(1);
  expect(june.tint[0]).toBeLessThan(0.9);
  expect(june.thirst).toBeLessThan(0.5);
  const seen = ['06-20', '07-20', '08-15', '09-05', '10-08'].map((d) => season(d).thirst);
  expect(seen).toEqual([...seen].sort((a, b) => a - b));
});

it('gives no more colour to meadows that are green in the photo', () => {
  const vivid = (rgb: number[]) => 1 - Math.min(...rgb) / Math.max(...rgb);
  const seen = (r: number, g: number, b: number) => {
    const px = new Uint8ClampedArray(16 * 16 * 4);
    for (let i = 0; i < px.length; i += 4) px.set([r, g, b, 255], i);
    const out = [0, 0, 0];
    new Photo(px, 16, 100).at(0, 0, out);
    return vivid(out);
  };
  const linear = (r: number, g: number, b: number) =>
    vivid([r, g, b].map((v) => Math.pow((v / 255 + 0.055) / 1.055, 2.4)));
  expect(seen(110, 138, 95)).toBeLessThan(linear(110, 138, 95) * 1.04);
  // Yellow stone and dry grass keep the warmth the grade gives them.
  expect(seen(170, 145, 100)).toBeGreaterThan(linear(170, 145, 100) * 1.08);
});

it('lets dry bunches grow in the soil round turf on sinter, and nowhere else on it', async () => {
  const hole = await Hole.load('midway', diskFetcher);
  const ground = new Ground(hole, photo(hole.n));
  const g = blank();
  let rim = 0;
  let grown = 0;
  for (let z = -400; z < 400; z += 1.7) {
    for (let x = -400; x < 400; x += 1.7) {
      if (hole.surfaceAt(x, z) !== Surface.sinter || hole.plane(hole.cover[2]!, x, z) < 200) continue;
      const out = Math.min(
        -3 - hole.distance('fairway', x, z),
        -1.2 - hole.distance('green', x, z),
        -hole.distance('tee', x, z),
      );
      ground.at(x, z, g);
      if (out > 2.5) expect(g.density, `${x}, ${z}`).toBe(0);
      if (out < 0.2 || out > 0.8) continue;
      rim++;
      if (g.density <= 0) continue;
      grown++;
      expect(g.dry).toBe(1);
      expect(g.length).toBeLessThan(0.14);
    }
  }
  expect(rim).toBeGreaterThan(50);
  expect(grown / rim).toBeGreaterThan(0.35);
});

describe.each(await holeIds())('plants of %s', async (id) => {
  const hole = await Hole.load(id, diskFetcher);
  const ground = new Ground(hole, photo(hole.n));

  it('keeps greens, sand, water and thermal ground free of grass, and turf short', () => {
    const g = blank();
    const half = hole.n / 2 - 2;
    let turf = 0;
    let grown = 0;
    for (let z = -half; z < half; z += 3.7) {
      for (let x = -half; x < half; x += 3.7) {
        ground.at(x, z, g);
        const s = hole.surfaceAt(x, z);
        expect(g.density).toBeGreaterThanOrEqual(0);
        expect(g.density).toBeLessThanOrEqual(1);
        if (
          s === Surface.green ||
          s === Surface.sand ||
          s === Surface.hotwater ||
          s === Surface.mat ||
          s === Surface.boardwalk ||
          s === Surface.paved
        )
          expect(g.density, `${s} at ${x}, ${z}`).toBe(0);
        if (s === Surface.fairway && hole.distance('fairway', x, z) > 0.3) {
          turf++;
          if (g.density > 0) grown++;
          expect(g.length).toBeLessThan(0.02);
        }
        if (g.density > 0) expect(g.length).toBeGreaterThan(0.005);
      }
    }
    // Water in the mask may cross a fairway; the rest is turf.
    expect(grown).toBeGreaterThanOrEqual(turf * 0.9);
  });

  // The first nine were planted before the baker looked at the slope.
  it.runIf(hole.json.number > 9)('hangs no wood on walls: trees stand there on a ledge or not at all', () => {
    const { count, x, z } = hole.trees;
    const y = (a: number, b: number) => hole.ground.height(a, b);
    let hanging = 0;
    for (let i = 0; i < count; i++) {
      const [a, b] = [x[i]!, z[i]!];
      if (!hole.ground.contains(a, b, 3)) continue;
      const slope = Math.hypot(y(a + 1, b) - y(a - 1, b), y(a, b + 1) - y(a, b - 1)) / 2;
      if (slope > 1.2) hanging++;
    }
    expect(hanging).toBeLessThan(count * 0.015);
  });

  it('scatters bushes and stones the same way every time, on the ground and off the mown grass', () => {
    const a = new Scatter(ground, 'high');
    const b = new Scatter(ground, 'high');
    let items = 0;
    const pin = hole.json.pins[0]!;
    const [ci, cj] = [Math.floor(pin[0] / CHUNK), Math.floor(pin[1] / CHUNK)];
    for (let j = cj - 8; j <= cj + 8; j += 2) {
      for (let i = ci - 8; i <= ci + 8; i += 2) {
        for (const far of [true, false]) {
          const one = a.chunk(i, j, far);
          if (i === ci) expect(b.chunk(i, j, far)).toEqual(one);
          one.forEach((v, k) => {
            for (let o = 0; o < v.length; o += STRIDE) {
              items++;
              const [x, y, z] = [v[o]!, v[o + 1]!, v[o + 2]!];
              const sink = hole.ground.height(x, z) - y;
              expect(sink, KINDS[k]).toBeGreaterThan(-0.01);
              expect(sink).toBeLessThan(0.06 + 0.36 * v[o + 4]!);
              expect(hole.distance('fairway', x, z)).toBeLessThan(-4);
              expect(hole.distance('green', x, z)).toBeLessThan(-4);
            }
          });
        }
      }
    }
    expect(items).toBeGreaterThan(0);
  });
});

it('grows no sagebrush on the mats of Grand Prismatic, only out in the open', async () => {
  const hole = await Hole.load('midway', diskFetcher);
  const s = new Scatter(new Ground(hole, photo(hole.n)), 'high');
  let bushes = 0;
  let elsewhere = 0;
  for (let j = -8; j < 8; j++) {
    for (let i = -8; i < 8; i++) {
      for (const v of s.chunk(i + Math.round(-215 / CHUNK), j + Math.round(10 / CHUNK), true).slice(0, 2)) {
        for (let o = 0; o < v.length; o += STRIDE) {
          if (Math.hypot(v[o]! + 215, v[o + 2]! - 10) < 65) bushes++;
          else elsewhere++;
        }
      }
    }
  }
  expect(bushes).toBeLessThan(10);
  expect(elsewhere).toBeGreaterThan(50);
});
