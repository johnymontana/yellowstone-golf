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

const faithful: GeyserDef = { ...g('old-faithful', 45), due: 'green' };

it('plays as the player comes to the tee: Riverside for the whole hole', () => {
  for (let seed = 0; seed < 30; seed++) {
    const c = new GeyserClock([{ ...g('riverside', 23), due: 'tee' }, g('daisy', 23)], seed, 1000, true);
    for (const t of [1000, 1100, 1300]) expect(c.power('riverside', t)).toBeGreaterThan(0.7);
    // It sinks slowly toward its end.
    expect(c.power('riverside', 1900)).toBeGreaterThan(0.35);
    expect(c.watch(1000)!.id).toBe('riverside');
    // Some twenty minutes, as published.
    const end = c.watch(1001)!.at;
    expect(end).toBeGreaterThan(1000 + 15 * 60);
    expect(end).toBeLessThan(1000 + 25 * 60);
  }
});

it('shows Old Faithful from the tee, lets one interval pass, and waits for the ball at the green', () => {
  const gaps: number[] = [];
  for (let seed = 0; seed < 60; seed++) {
    const c = new GeyserClock([faithful, g('anemone', 3)], seed, 1000, true);
    expect(c.power('old-faithful', 1000)).toBeGreaterThan(0.7);
    expect(c.power('old-faithful', 1060)).toBeGreaterThan(0.7);
    // The opening view lasts some ten seconds. Then it is seven minutes to the time on the board.
    const later = c.meanwhile(1011)!;
    expect(later.name).toBe('Old faithful');
    const tee = 1011 + later.seconds;
    gaps.push((later.seconds + 7 * 60) / 60);
    expect(c.meanwhile(tee)).toBeNull();
    expect(c.power('old-faithful', tee)).toBe(0);
    expect(c.forecast('old-faithful', tee)).toMatchObject({ next: tee + 420, window: 600 });
    expect(c.watch(tee)!.id).toBe('old-faithful');
    expect(c.preplay('old-faithful', tee + 200)).toBe(true);
    // Fast or slow, the first splash of the column is seen from the green.
    const at = tee + 90 + seed * 15;
    c.arrive(at);
    expect(c.preplay('old-faithful', at + 3)).toBe(true);
    expect(c.power('old-faithful', at + 3)).toBe(0);
    expect(c.power('old-faithful', at + 60)).toBeGreaterThan(0.6);
    // It stands while the putts are played, and the next stroke does not start it again.
    const end = c.watch(at + 10)!.at;
    expect(end - at).toBeGreaterThanOrEqual(240);
    c.arrive(at + 40);
    expect(c.watch(at + 41)!.at).toBe(end);
  }
  const mean = gaps.reduce((a, b) => a + b) / gaps.length;
  expect(mean).toBeGreaterThan(80);
  expect(mean).toBeLessThan(105);
  expect(Math.min(...gaps)).toBeGreaterThan(55);
  expect(Math.max(...gaps)).toBeLessThan(125);
});

it('does not wait for ever: it goes by itself within the ten minutes that the board allows', () => {
  const c = new GeyserClock([faithful], 4, 0, true);
  const tee = 11 + c.meanwhile(11)!.seconds;
  const went = c.next(tee)!.at;
  expect(went - tee).toBe(17 * 60);
  c.arrive(went + 40);
  expect(c.next(went + 41)!.kind).toBe('end');
  // A round that is taken up again on the way to the green finds it waiting too.
  const again = new GeyserClock([faithful], 4, 5000);
  expect(again.power('old-faithful', 5000)).toBe(0);
  again.arrive(5100);
  expect(again.power('old-faithful', 5150)).toBeGreaterThan(0.5);
});

it("speaks of the hole's own geyser first, of a tall one at work while that is quiet, and says where to look", () => {
  const c = new GeyserClock(
    [faithful, g('beehive', 50), g('beehives-indicator', 3), g('anemone', 3)],
    2,
    0,
    true,
  );
  const tee = 11 + c.meanwhile(11)!.seconds;
  for (let t = tee; t < tee + 400; t += 10)
    expect(c.watch(t)!.id).toBe(c.power('beehive', t) || c.sign('beehive', t) ? 'beehive' : 'old-faithful');
  expect(notice(c, 'old-faithful', 'Old Faithful', 5, null, 'to your right')).toBe(
    'Old Faithful is erupting to your right',
  );
  expect(notice(c, 'old-faithful', 'Old Faithful', tee + 300, null, 'behind you')).toBe(
    'Old Faithful is splashing behind you, any minute now',
  );
});
