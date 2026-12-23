import { expect, it } from 'vitest';
import type { GeyserDef } from '../src/course/types.ts';
import { GeyserClock, habitOf, notice, splashRadius } from '../src/game/geysers.ts';

const g = (id: string, height = 40): GeyserDef => ({
  id,
  name: id.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase()),
  at: [0, 0],
  height,
});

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
  expect(notice(c, 'old-faithful', 'Old Faithful', 0, null)).toMatch(
    /^Old Faithful in about \d+ min, give or take 10 min$/,
  );
  expect(notice(c, 'old-faithful', 'Old Faithful', at + 20, null)).toBe('Old Faithful is erupting');
});

it('knows vents by id or name, and sizes the wet ground', () => {
  expect(habitOf({ id: 'x', name: 'Castle Geyser' }).every).toBe(13.5 * 3600);
  expect(habitOf({ id: 'x', name: 'Unnamed' }).window).toBeNull();
  expect(splashRadius({ height: 45 })).toBeGreaterThan(splashRadius({ height: 10 }));
});

it('keeps Steamboat as rare as it is, and never says to wait for it', () => {
  let went = 0;
  let soon = 0;
  const visits = 4000;
  for (let seed = 0; seed < visits; seed++) {
    const c = new GeyserClock([g('steamboat', 91), g('constant', 9)], seed * 7919, 0);
    const n = c.watch(0)!;
    if (c.next(0)!.id === 'steamboat' || (n.id === 'steamboat' && n.kind === 'start')) soon++;
    for (let t = 0; t <= 2700; t += 300)
      if (c.erupting(t).some((x) => x.id === 'steamboat')) {
        went++;
        break;
      }
  }
  expect(soon).toBe(0);
  // Every twenty days or so, and a visit of three quarters of an hour: one in some six hundred.
  expect(went).toBeGreaterThan(1);
  expect(went).toBeLessThan(visits / 200);
  expect(new GeyserClock([g('steamboat', 91)], 4, 0).watch(0)).toBeNull();
});

it("talks about Beehive while its Indicator runs, with the graph's sentence when there is one", () => {
  const c = new GeyserClock([g('beehive', 50), g('beehives-indicator', 3), g('anemone', 3)], 11, 0);
  let t = 0;
  while (!c.erupting(t).some((x) => x.id === 'beehives-indicator')) t += 10;
  expect(c.watch(t)).toMatchObject({ id: 'beehive', kind: 'start' });
  expect(notice(c, 'beehive', 'Beehive', t, null)).toBe(
    'Beehives indicator is running. Beehive should follow',
  );
  const text = "Beehive's Indicator is running. Beehive follows a few minutes later.";
  const f = {
    geyser: 'beehive',
    name: 'Beehive',
    hole: 'x',
    next: null,
    window: null,
    text: '',
    signs: [{ geyser: 'beehives-indicator', name: '', text }],
    ref: { label: 'Feature' as const, id: 'beehive' },
  };
  expect(notice(c, 'beehive', 'Beehive', t, f)).toBe(text);
  const { at } = c.watch(t)!;
  expect(notice(c, 'beehive', 'Beehive', at + 5, f)).toBe('Beehive is erupting');
});

it('waits for the end of what is running, not for the start of something else', () => {
  const c = new GeyserClock([g('anemone', 3), g('old-faithful', 42), g('jewel', 9)], 3, 0);
  let seen = 0;
  for (let t = 0; t < 7200; t += 7) {
    const on = c.erupting(t);
    const w = c.watch(t)!;
    if (!on.length || w.kind === 'start') continue;
    seen++;
    expect(on.map((x) => x.id)).toContain(w.id);
    expect(c.erupting(w.at + 1).map((x) => x.id)).not.toContain(w.id);
  }
  expect(seen).toBeGreaterThan(50);
});

it('keeps an eruption planned for the green until the ball is there, but not for ever', () => {
  const def: GeyserDef = { ...g('old-faithful', 45), due: 'green' };
  for (let seed = 0; seed < 30; seed++) {
    const c = new GeyserClock([def], seed, 1000);
    const first = c.next(1000)!.at;
    expect(first - 1000).toBeGreaterThanOrEqual(8 * 60);
    expect(first - 1000).toBeLessThanOrEqual(11 * 60);
    // A par player reaches this green some five minutes after the tee.
    c.arrive(1300);
    expect(c.next(1300)!.at).toBe(1310);
    expect(c.preplay('old-faithful', 1305)).toBe(true);
    // It stands while the putts are played.
    expect(c.power('old-faithful', 1370)).toBeGreaterThan(0.6);
    expect(c.next(1320)!.at - 1310).toBeGreaterThanOrEqual(240);
    const end = c.next(1320)!.at;
    c.arrive(1330);
    expect(c.next(1331)!.at).toBe(end);
  }
  const late = new GeyserClock([def], 4, 0);
  const went = late.next(0)!.at;
  expect(late.power('old-faithful', went + 30)).toBeGreaterThan(0.6);
  late.arrive(went + 40);
  expect(late.next(went + 41)!.kind).toBe('end');
});
