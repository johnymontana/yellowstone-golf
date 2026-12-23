import { describe, expect, it } from 'vitest';
import { Governor, idleFrame } from '../src/game/governor.ts';

interface Device {
  hz: number;
  /** Milliseconds one drawn frame costs at a render scale. */
  cost?: (scale: number, t: number) => number;
  /** Something holds the rate down to this many frames a second. */
  cap?: (t: number) => number | null;
  /** Milliseconds of that the page itself works. */
  work?: number;
  idle?: (t: number) => boolean;
  secs: number;
}

/** The loop of Game.start() on a screen that shows a frame only at its own beat. */
function run(d: Device) {
  const g = new Governor();
  const seen = {
    scales: [] as [number, number][],
    slow: [] as number[],
    drawn: 0,
    at: (t: number) => seen.scales.filter((s) => s[0] <= t).at(-1)?.[1] ?? 1,
  };
  let t = 0;
  g.onScale = (s) => seen.scales.push([t / 1000, s]);
  g.onSlow = () => seen.slow.push(t / 1000);
  g.reset();
  let acc = 0;
  let drew = false;
  let ms = 1000 / d.hz;
  // Real frames never come at quite the same time.
  let k = 0;
  while (t < d.secs * 1000) {
    t += ms;
    acc += ms / 1000;
    if (drew) g.frame(ms, d.work ?? 4);
    drew = !d.idle?.(t / 1000) || idleFrame(acc);
    const beat = 1000 / Math.min(d.hz, d.cap?.(t / 1000) ?? Infinity);
    const cost = drew ? (d.cost?.(g.scale, t / 1000) ?? 5) : 1;
    ms = Math.max(1, Math.ceil(cost / beat - 1e-6)) * beat + Math.sin(k++ * 1.7) * 0.3;
    if (drew) {
      seen.drawn++;
      acc = 0;
    }
  }
  return { ...seen, scale: g.scale, target: g.target, fps: seen.drawn / d.secs };
}

describe('frame rate', () => {
  it.each([48, 50, 60, 75, 90, 120, 144])('leaves a screen of %i Hz alone', (hz) => {
    const r = run({ hz, secs: 60 });
    expect(r.scales).toEqual([]);
    expect(r.slow).toEqual([]);
  });

  it.each([30, 40])('takes %i frames a second for a limit from outside, not for a slow device', (cap) => {
    const r = run({ hz: 60, cap: () => cap, secs: 120 });
    expect(r.scale).toBe(1);
    expect(r.scales.at(-1)![0]).toBeLessThan(10);
    expect(r.slow).toEqual([]);
    expect(r.target).toBeCloseTo(1000 / cap, 0);
  });

  it('gets over Low Power Mode switched on in the middle, and off again', () => {
    const r = run({ hz: 60, cap: (t) => (t > 30 && t < 60 ? 30 : null), secs: 90 });
    expect(r.at(30)).toBe(1);
    expect(r.at(40)).toBe(1);
    expect(r.scale).toBe(1);
    expect(r.slow).toEqual([]);
    expect(r.target).toBeCloseTo(1000 / 60, 3);
    expect(r.scales.length).toBeLessThanOrEqual(3);
  });

  it('does not breathe with a limit that comes and goes all the time', () => {
    const r = run({ hz: 60, cap: (t) => (t % 40 > 20 ? 30 : null), secs: 600 });
    expect(r.scale).toBe(1);
    expect(r.slow).toEqual([]);
    expect(r.scales.length).toBeLessThanOrEqual(9);
  });

  it('draws fewer pixels where that helps, and keeps it so', () => {
    const r = run({ hz: 60, cost: (s) => 4 + 19 * s * s, secs: 120 });
    expect(r.scale).toBeLessThan(0.9);
    expect(r.scale).toBeGreaterThan(0.6);
    expect(r.slow).toEqual([]);
    // Settled: no more changes in the second minute.
    expect(r.scales.filter((s) => s[0] > 60).length).toBeLessThanOrEqual(1);
  });

  it('says so when the device is too slow for this picture', () => {
    const pixels = run({ hz: 60, cost: (s) => 20 + 60 * s * s, secs: 40 });
    expect(pixels.scale).toBe(0.6);
    expect(pixels.slow.length).toBe(1);
    expect(pixels.slow[0]).toBeLessThan(25);
    // Too many triangles: a blurred picture is no faster, so it stays sharp.
    const shapes = run({ hz: 60, cost: () => 55, secs: 40 });
    expect(shapes.scale).toBe(1);
    expect(shapes.slow.length).toBe(1);
    // Thirty a second, but because the page itself needs the time.
    const script = run({ hz: 60, cost: () => 30, work: 28, secs: 40 });
    expect(script.slow.length).toBe(1);
  });

  it('notices a device that is slow while its rate is held down as well', () => {
    const r = run({ hz: 60, cap: () => 30, cost: (s) => (s > 0.9 ? 30 : 20) + 40 * s * s, secs: 60 });
    expect(r.scale).toBeLessThan(1);
  });
});

describe('standing still', () => {
  it.each([30, 48, 50, 60, 75, 90, 120, 144])('draws about thirty frames a second at %i Hz', (hz) => {
    const r = run({ hz, idle: () => true, secs: 30 });
    expect(r.fps).toBeGreaterThan(23);
    expect(r.fps).toBeLessThan(39);
    expect(r.scale).toBe(1);
    expect(r.slow).toEqual([]);
  });

  it('is not halved again when the phone saves power', () => {
    const r = run({ hz: 60, cap: () => 30, idle: () => true, secs: 60 });
    expect(r.fps).toBeGreaterThan(29);
    expect(r.scale).toBe(1);
    expect(r.slow).toEqual([]);
  });
});
