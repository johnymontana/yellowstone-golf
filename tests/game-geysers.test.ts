import { expect, it } from 'vitest';
import type { GeyserDef } from '../src/course/types.ts';
import { GeyserClock, habitOf, notice, splashRadius } from '../src/game/geysers.ts';

const g = (id: string, height = 40): GeyserDef => ({ id, name: id.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase()), at: [0, 0], height });

it('keeps Old Faithful near its published interval and duration', () => {
  const starts: number[] = [];
  const lengths: number[] = [];
  const c = new GeyserClock([g('old-faithful')], 5, 0);
  let began = 0;
  for (let t = 0; t < 86400 * 20; t += 20) {
    for (const e of c.step(t)) {
      if (e.kind === 'began') starts.push((began = t));
      if (e.kind === 'ended') lengths.push(t - began);
    }
  }
  const gaps = starts.slice(1).map((s, i) => s - starts[i]!);
  const mean = gaps.reduce((a, b) => a + b) / gaps.length / 60;
  expect(mean).toBeGreaterThan(86);
  expect(mean).toBeLessThan(94);
  expect(Math.min(...lengths)).toBeGreaterThanOrEqual(80);
  expect(Math.max(...lengths)).toBeLessThanOrEqual(320);
});

it('repeats exactly from its seed and differs between seeds', () => {
  const run = (seed: number) => new GeyserClock([g('old-faithful'), g('castle')], seed, 0).next(0)!;
  expect(run(1)).toEqual(run(1));
  expect(run(1).at).not.toBe(run(2).at);
});

it('has something predicted within half an hour of arrival', () => {
  for (let s = 0; s < 40; s++) {
    const n = new GeyserClock([g('riverside')], s, 5000).next(5000)!;
    expect(n.kind).toBe('start');
    expect(n.at - 5000).toBeLessThanOrEqual(28 * 60);
  }
});

it('raises and lowers the column, and is quiet between eruptions', () => {
  const c = new GeyserClock([g('daisy')], 3, 0);
  const { at } = c.next(0)!;
  expect(c.power('daisy', at - 5)).toBe(0);
  expect(c.preplay('daisy', at - 60)).toBe(true);
  expect(c.power('daisy', at + 2)).toBeLessThan(0.3);
  expect(c.power('daisy', at + 40)).toBeGreaterThan(0.7);
  expect(c.erupting(at + 40)).toHaveLength(1);
  const end = c.next(at + 1)!;
  expect(end.kind).toBe('end');
  expect(c.power('daisy', end.at + 1)).toBe(0);
  expect(c.power('nothing', 0)).toBe(0);
});

it("runs Beehive's Indicator before Beehive, and predicts from it", () => {
  const c = new GeyserClock([g('beehive'), g('beehives-indicator')], 11, 0);
  let sign = 0;
  let big = 0;
  for (let t = 0; t < 86400 * 3 && !big; t += 10) {
    for (const e of c.step(t)) {
      if (e.id === 'beehives-indicator' && e.kind === 'began') sign ||= t;
      if (e.id === 'beehive' && e.kind === 'began') big ||= t;
    }
    if (sign && !big) expect(c.forecast('beehive', t)).not.toBeNull();
    else if (!sign) expect(c.forecast('beehive', t)).toBeNull();
  }
  expect(big - sign).toBeGreaterThan(12 * 60);
  expect(big - sign).toBeLessThan(16 * 60);
});

it('writes a plain notice', () => {
  const c = new GeyserClock([g('old-faithful')], 9, 0);
  const { at } = c.next(0)!;
  expect(notice(c, 'old-faithful', 'Old Faithful', 0, null)).toMatch(/^Old Faithful in about \d+ min, give or take 10 min$/);
  expect(notice(c, 'old-faithful', 'Old Faithful', at + 20, null)).toBe('Old Faithful is erupting');
});

it('knows vents by id or name, and sizes the wet ground', () => {
  expect(habitOf({ id: 'x', name: 'Castle Geyser' }).every).toBe(13.5 * 3600);
  expect(habitOf({ id: 'x', name: 'Unnamed' }).window).toBeNull();
  expect(splashRadius({ height: 45 })).toBeGreaterThan(splashRadius({ height: 10 }));
});
