/** Aspens, willows and burnt woods: what trees.bin holds beside standing trees, how trunks come to rest, and autumn. */
import { describe, expect, it } from 'vitest';
import { layDown, TAPER } from '../src/course/deadfall.ts';
import { TreeKind, TreeSet, type FallenTree } from '../src/course/trees.ts';
import { trunkRadius } from '../src/physics/woods.ts';
import { autumn, CLONES } from '../src/render/foliage.ts';
import { cloneAt, GROVES, isGrove, LEAFLESS, pickGrove } from '../src/render/groves.ts';

/** x, z in metres; then the four bytes. */
const record = ([x, z, ...b]: number[]) => {
  const v = new DataView(new ArrayBuffer(8));
  v.setInt16(0, x! * 50, true);
  v.setInt16(2, z! * 50, true);
  b.forEach((k, i) => v.setUint8(4 + i, k));
  return [...new Uint8Array(v.buffer)];
};
const log = (x: number, z: number, yaw: number, length = 12): FallenTree => ({
  x,
  z,
  yaw,
  length,
  girth: 0.2,
  drift: false,
});
const flat = { height: () => 100 };

describe('records of trees.bin', () => {
  const set = new TreeSet(
    new Uint8Array(
      [
        [10, 20, 60, 75, TreeKind.aspen, 9],
        [11, 20, 80, 60, TreeKind.burnt, 7],
        [30, -40, 75, 50, 8, 64],
        [-5, 6, 20, 40, 10, 0],
        [100, 100, 80, 70, 9 + 16 * TreeKind.aspen, 3],
      ].flatMap(record),
    ),
    1024,
  );

  it('counts and finds only what stands', () => {
    expect(set.count).toBe(2);
    const met: number[] = [];
    set.near(0, 0, 600, (i) => met.push(set.kind[i]!));
    expect(met.sort()).toEqual([TreeKind.aspen, TreeKind.burnt]);
  });

  it('reads trunks on the ground with length, thickness and direction', () => {
    expect(set.fallen).toHaveLength(2);
    expect(set.fallen[0]).toMatchObject({ x: 30, z: -40, length: 15, girth: 0.2, drift: false });
    expect(set.fallen[0]!.yaw).toBeCloseTo(Math.PI / 2);
    expect(set.fallen[1]!.drift).toBe(true);
  });

  it('reads handfuls of trees with the kind of most of them', () => {
    expect(set.clumps).toEqual([{ x: 100, z: 100, height: 16, radius: expect.closeTo(1.4), kind: 4 }]);
  });
});

describe('fallen trunks', () => {
  it('lie on the slope, a little sunk', () => {
    const hill = { height: (x: number) => 50 + 0.5 * x };
    const [r] = layDown([log(0, 0, 0)], hill);
    for (const end of [r!.root, r!.tip]) {
      const above = end[1] - hill.height(end[0]);
      expect(above).toBeGreaterThan(0);
      expect(above).toBeLessThan(r!.girth);
    }
  });

  it('rest on a hump between their ends, sunk into it by no more than half their thickness', () => {
    const hump = { height: (x: number) => (Math.abs(x) < 2 ? 0.4 : 0) };
    const [r] = layDown([log(0, 0, 0)], hump);
    const middle = (r!.root[1] + r!.tip[1]) / 2;
    expect(middle + r!.girth * (1 + TAPER) * 0.5).toBeGreaterThan(0.4); // its back shows
    expect(middle).toBeLessThan(0.4);
  });

  it('lie across each other, not through each other', () => {
    const [a, b] = layDown([log(0, 0, 0), log(1, 1, Math.PI / 2)], flat);
    const middle = (r: { root: number[]; tip: number[] }, s: number) =>
      r.root[1]! + (r.tip[1]! - r.root[1]!) * s;
    const [s, t] = [7 / 12, 5 / 12]; // where they cross
    const gap = middle(b!, t) - middle(a!, s);
    const thick = (k: number) => 0.2 * (1 + (TAPER - 1) * k);
    expect(gap).toBeGreaterThan((thick(s) + thick(t)) * 0.9);
    expect(Math.min(b!.root[1], b!.tip[1])).toBeLessThan(100.2); // one end is still on the ground
  });

  it('never float high in a heap', () => {
    const heap = Array.from({ length: 30 }, (_, i) => log((i % 5) - 2, (i % 3) - 1, i * 0.7));
    for (const r of layDown(heap, flat)) expect(Math.max(r.root[1], r.tip[1])).toBeLessThan(100.8);
  });
});

describe('groves', () => {
  it('give every kind a model of its own kind', () => {
    for (const rnd of [0, 0.3, 0.5, 0.75, 0.99])
      for (const h of [1.5, 3, 5, 8, 12, 20]) {
        const name = (kind: number) => GROVES[pickGrove(kind, h, 1, 2, rnd)]!;
        expect(name(TreeKind.aspen)).toMatch(/^aspen/);
        expect(name(TreeKind.willow)).toMatch(/^willow/);
        expect(name(TreeKind.burnt)).toMatch(/^burnt/);
      }
    expect(GROVES.findIndex((n) => n.startsWith('burnt'))).toBe(LEAFLESS);
    expect([TreeKind.lodgepole, TreeKind.spruce, TreeKind.snag, TreeKind.young].some(isGrove)).toBe(false);
  });

  it('are clones: neighbours share a number, a hillside holds several', () => {
    const clone = (x: number, z: number, own = 0.5) => Math.floor(cloneAt(x, z, own) * CLONES);
    let same = 0;
    const seen = new Set<number>();
    for (let i = 0; i < 400; i++) {
      const [x, z] = [(i * 37.7) % 500, (i * 91.3) % 500];
      seen.add(clone(x, z));
      if (clone(x, z) === clone(x + 3, z + 1, 0.99)) same++;
    }
    expect(same / 400).toBeGreaterThan(0.75);
    expect(seen.size).toBeGreaterThan(6);
  });

  it('are green in August, gold in the second half of September, and bare late in October', () => {
    expect(autumn('07-20')).toEqual({ aspen: 0, willow: 0, shed: 0 });
    expect(autumn('08-25').aspen).toBe(0);
    expect(autumn('09-10').aspen).toBeGreaterThan(0.3);
    expect(autumn('09-22')).toMatchObject({ aspen: 1, shed: 0 });
    expect(autumn('10-20').shed).toBeGreaterThan(0.7);
  });
});

it('knows how thick the trunk of every kind of tree is', () => {
  for (const kind of Object.values(TreeKind)) {
    expect(trunkRadius(kind, 12)).toBeGreaterThan(0.05);
    expect(trunkRadius(kind, 12)).toBeLessThan(0.2);
  }
});
