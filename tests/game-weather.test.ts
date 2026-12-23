import { expect, it } from 'vitest';
import { CONDITIONS } from '../src/game/state.ts';
import { windAt } from '../src/game/weather.ts';

const usual = { from: 250, min: 2, max: 7 };
const turned = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

it('is the same wind for everyone with the same seed and clock', () => {
  expect(windAt(7, 'hayden', usual, null, 1234)).toEqual(windAt(7, 'hayden', usual, null, 1234));
  expect(windAt(7, 'hayden', usual, null, 0)).not.toEqual(windAt(8, 'hayden', usual, null, 0));
  expect(windAt(7, 'lamar', usual, null, 0)).not.toEqual(windAt(7, 'hayden', usual, null, 0));
});

it('drifts while somebody waits, and never leaves for another wind', () => {
  let moved = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const at = (t: number) => windAt(seed, 'hayden', usual, null, t);
    let [low, high] = [Infinity, 0];
    for (let t = 0; t < 4 * 3600; t += 300) {
      const [a, b] = [at(t), at(t + 300)];
      // Five minutes: a fifth more or less at most, and a few degrees.
      expect(Math.abs(b.speed / a.speed - 1)).toBeLessThan(0.2);
      expect(turned(a.from, b.from)).toBeLessThan(8);
      moved += Math.abs(b.speed - a.speed);
      [low, high] = [Math.min(low, a.speed), Math.max(high, a.speed)];
      expect(a.gust).toBeGreaterThan(a.speed);
    }
    expect(high / low).toBeLessThan(1.5);
  }
  expect(moved).toBeGreaterThan(10);
});

it('follows the condition of the day', () => {
  const still = CONDITIONS.find((c) => c.id === 'still')!;
  const front = CONDITIONS.find((c) => c.id === 'cold-front')!;
  for (let seed = 1; seed < 20; seed++) {
    expect(windAt(seed, 'hayden', usual, still, 900).speed).toBeLessThan(1.4);
    expect(turned(windAt(seed, 'hayden', usual, front, 900).from, 315)).toBeLessThan(37);
  }
});
