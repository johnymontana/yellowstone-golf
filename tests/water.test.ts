import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { Heightfield } from '../src/course/heightfield.ts';
import { Hole } from '../src/course/hole.ts';
import type { FallsDef } from '../src/course/types.ts';
import { fallPath, footWidth, MOMENTS, STRANDS, sunlit, thin } from '../src/render/fall-path.ts';
import { flight, jet, launchSpeed, riseTime } from '../src/render/geyser-jets.ts';
import { flow, sections, waves } from '../src/render/river.ts';
import { sources } from '../src/render/steam.ts';

const file = async (p: string) => {
  const b = readFileSync(new URL(`../public/${p}`, import.meta.url));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
/** 129 m of made ground, a post a metre. */
const land = (h: (x: number, z: number) => number) => {
  const d = new Float32Array(129 * 129);
  for (let j = 0; j < 129; j++) for (let i = 0; i < 129; i++) d[j * 129 + i] = h(i - 64, j - 64);
  return new Heightfield(d, 129, 128);
};
const at = (p: ReturnType<typeof fallPath>, strand: number, m: number) =>
  p.at.subarray((strand * MOMENTS + m) * 4, (strand * MOMENTS + m) * 4 + 4);
const MID = (STRANDS - 1) / 2;

describe('thin falls', () => {
  const wall = land((_, z) => (z <= 0 ? 40 : 0));
  const free: FallsDef = { name: 'Free', top: [0, 0, 40], bottom: [0, 6, 0], width: 3 };

  test('are those under six metres, or with a style of their own', () => {
    expect(thin(free)).toBe(true);
    expect(thin({ ...free, width: 21 })).toBe(false);
    expect(thin({ ...free, width: 8, style: 'stepped' })).toBe(true);
  });

  test('leave the lip, stay clear of an upright wall and reach the pool, slowed by the air', () => {
    const p = fallPath(wall, free);
    expect(Math.abs(at(p, MID, 0)[1]!)).toBeLessThan(1);
    expect(at(p, MID, MOMENTS - 1)[1]).toBeCloseTo(-40, 0);
    // Without air it would take 2.9 s.
    expect(p.last).toBeGreaterThan(3);
    expect(p.last).toBeLessThan(4.2);
    for (let m = 1; m < MOMENTS; m++) expect(at(p, MID, m)[1]).toBeLessThanOrEqual(at(p, MID, m - 1)[1]!);
    expect(p.rock[MOMENTS - 1]).toBe(0);
  });

  test('run down a slope of rock, never far under it, and spread to the width of the foot', () => {
    // Twenty metres free, then a face of some fifty degrees.
    const g = land((_, z) => (z <= 0 ? 40 : Math.max(0, 20 - Math.max(0, z - 1) * 1.2)));
    const f: FallsDef = { name: 'Bench', top: [0, 0, 40], bottom: [0, 18, 0], width: 1.6, foot: 9 };
    const p = fallPath(g, f);
    for (let c = 0; c < STRANDS; c++)
      for (let m = 0; m < MOMENTS; m++) {
        const [x, y, z] = at(p, c, m) as unknown as [number, number, number];
        expect(40 + y - g.height(x, z)).toBeGreaterThan(-0.9);
      }
    expect(p.rock[MOMENTS - 1]).toBeGreaterThan(15);
    expect(p.half[MOMENTS - 1]! * 2).toBeCloseTo(footWidth(f), -0.5);
    // The wind has no hold on it any more once it runs on rock.
    expect(at(p, MID, MOMENTS - 1)[3]).toBe(at(p, MID, MOMENTS - 9)[3]);
  });

  test('stand in the shade of a wall between them and the sun', () => {
    expect(sunlit(wall, [0, 10, 4], [0, 0.5, -0.87])).toBe(0);
    expect(sunlit(wall, [0, 10, 4], [0, 0.5, 0.87])).toBe(1);
  });
});

describe('rivers', () => {
  test('know which way is down, where they break and where the bank is', async () => {
    const h = await Hole.load('lower-falls', file);
    const st = h.json.streams.find((s) => s.kind === 'river')!;
    const row = sections(h, st.pts, h.json.falls ?? []).filter((s) => s !== null);
    expect(row[0]!.y).toBeGreaterThan(row[row.length - 1]!.y);
    // The same river drawn from its mouth up runs the same way.
    const back = sections(h, [...st.pts].reverse(), []).filter((s) => s !== null);
    expect(back[0]!.y).toBeGreaterThan(back[back.length - 1]!.y);

    const f = flow(h);
    expect(f.speed).toBeGreaterThan(0.8);
    const cell = (x: number, z: number) =>
      f.data.subarray(
        (Math.floor(((z + 512) / 1024) * f.n) * f.n + Math.floor(((x + 512) / 1024) * f.n)) * 4,
      );
    const foot = h.json.falls![0]!.bottom;
    const pool = cell(foot[0] + 12, foot[1]);
    expect(Math.hypot(pool[0]!, pool[1]!)).toBeGreaterThan(0.6);
    expect(pool[3]).toBeGreaterThan(0);
    const tee = cell(...h.json.tees.gold!.at);
    expect(tee[0]).toBe(0);
    expect(tee[3]).toBeLessThan(-10);
  });

  test('take their speed from the design when it gives one, and lakes have none', async () => {
    const h = await Hole.load('hayden', file);
    h.json.current = { speed: 2.2 };
    expect(flow(h).speed).toBe(2.2);
    h.json.streams = [];
    expect(flow(h).speed).toBe(0);
  });

  test('are drawn with waves that join at the edge of their tile', () => {
    const n = 256;
    const w = waves(n);
    for (let c = 0; c < 4; c++) {
      let [seam, inside] = [0, 0];
      for (let j = 0; j < n; j++) {
        seam += Math.abs(w[(j * n + n - 1) * 4 + c]! - w[j * n * 4 + c]!);
        inside += Math.abs(w[(j * n + 100) * 4 + c]! - w[(j * n + 101) * 4 + c]!);
      }
      expect(seam).toBeLessThan(inside * 1.6);
    }
  });
});

describe('geysers', () => {
  test('throw to the height asked for, and drops come down again', () => {
    const v = launchSpeed(45, 0.2);
    const down = flight(v, 0.2);
    expect(down).toBeGreaterThan(2 * riseTime(v, 0.2));
    expect(down).toBeLessThan(9);
    expect(flight(v, 0.2, 5)).toBeGreaterThan(down);
  });
  test('Old Faithful surges more than Beehive', () => {
    expect(jet('old-faithful', 45, false).surge).toBeGreaterThan(jet('beehive', 50, false).surge * 3);
  });
  test('a pool can steam less than its size says', async () => {
    const h = await Hole.load('midway', file);
    const sum = (v: Float32Array) => v.reduce((a, b) => a + b, 0);
    const all = sum(sources(h).heat);
    const s = h.json.springs.find((p) => /prismatic/i.test(p.name ?? ''))!;
    h.json.pools = [{ at: s.at, radius: 60, steam: 0.2 }];
    expect(sum(sources(h).heat)).toBeLessThan(all * 0.8);
  });
});
