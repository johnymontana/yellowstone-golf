import { describe, expect, it } from 'vitest';
import { step } from '../src/render/noise.ts';
import { rimAt, rimEnd } from '../src/render/rim.ts';

/** Metres from the mown edge to where the rough is half gone, walking straight out from a place on that edge. */
function width(x: number): number {
  for (let d = 0; d < 9; d += 0.05) if (step(-7.6, -3.2, -d + rimAt(x, 0)) * rimEnd(-d) < 0.5) return d;
  return 9;
}

describe('the rim of the rough', () => {
  const widths = Array.from({ length: 4000 }, (_, i) => width(i * 0.5)).sort((a, b) => a - b);

  it('is narrow here and wide there', () => {
    const at = (share: number) => widths[Math.floor(share * (widths.length - 1))]!;
    expect(at(0.05)).toBeLessThan(3.4);
    expect(at(0.95)).toBeGreaterThan(5.8);
    expect(at(0)).toBeGreaterThan(0.5);
  });

  it('ends where the masks end, however far it runs', () => {
    expect(widths[widths.length - 1]!).toBeLessThan(7.6);
    expect(rimEnd(-8)).toBe(0);
  });
});
