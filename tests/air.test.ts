import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Hole } from '../src/course/hole.ts';
import { smoothShadows, snap } from '../src/render/atmosphere.ts';
import { cloudRadius, jet, launchSpeed, riseTime, wander } from '../src/render/geyser-jets.ts';
import { breath, clear, lone, ORDER, sources } from '../src/render/steam.ts';
import { diskFetcher, holeIds } from './helpers.ts';

const CELL = 2;
/** Heat within `r` metres of a point, in square metres of steaming water. */
const around = (heat: Float32Array, x: number, z: number, r: number): number => {
  const n = Math.sqrt(heat.length);
  let sum = 0;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++)
      if (Math.hypot((i + 0.5 - n / 2) * CELL - x, (j + 0.5 - n / 2) * CELL - z) < r)
        sum += heat[j * n + i]! * CELL * CELL;
  return sum;
};

describe('steam', () => {
  it('gives every vent its own strength and height, the same each time', () => {
    const all = Array.from({ length: 400 }, (_, i) => breath([i * 7.3 - 400, (i * 37.9) % 500], 4));
    const seen = all.filter((b) => b.rate > 0);
    expect(seen.length).toBeGreaterThan(180);
    expect(seen.length).toBeLessThan(260);
    const rates = seen.map((b) => b.rate).sort((a, b) => a - b);
    expect(rates.at(-1)! / rates[0]!).toBeGreaterThan(6);
    const tall = seen.map((b) => b.tall);
    expect(Math.max(...tall) / Math.min(...tall)).toBeGreaterThan(3);
    expect(breath([12.3, -45.6], 4)).toEqual(breath([12.3, -45.6], 4));
  });

  it('does not let a vent in the lake make the lake steam', async () => {
    const hole = await Hole.load('west-thumb', diskFetcher);
    const cone = hole.json.springs.find((s) => s.name === 'Fishing Cone')!;
    const { heat } = sources(hole);
    const near = around(heat, cone.at[0], cone.at[1], 15);
    expect(near).toBeGreaterThan(0.5);
    expect(near).toBeLessThan(8);
  });

  it('leaves the mist over a wide river as thin as the hole asks for', async () => {
    const hole = await Hole.load('hayden', diskFetcher);
    const { heat } = sources(hole);
    for (const p of hole.json.steam!) {
      const most = Math.PI * p.radius ** 2 * p.rate;
      expect(around(heat, p.at[0], p.at[1], p.radius + 3)).toBeLessThan(most * 1.2);
    }
    expect(lone(1.6)).toBe(1.5);
    expect(lone(26)).toBe(1);
  });

  it('keeps the maps of heat and height sound on every hole', async () => {
    for (const id of await holeIds()) {
      const { heat, tall } = sources(await Hole.load(id, diskFetcher));
      for (let i = 0; i < heat.length; i++)
        if (!(heat[i]! >= 0 && heat[i]! < 60 && tall[i]! > 0.2 && tall[i]! < 2))
          throw new Error(`${id}: ${heat[i]} ${tall[i]}`);
    }
  });

  it('spreads the starts of its rays evenly over rows and columns, so that no stripes are left', () => {
    expect([...ORDER].sort((a, b) => a - b)).toEqual(Array.from({ length: 16 }, (_, i) => i));
    for (let k = 0; k < 4; k++) {
      for (const line of [ORDER.filter((_, i) => i % 4 === k), ORDER.slice(k * 4, k * 4 + 4)]) {
        const spread = line.reduce((s, v) => s + (v - 7.5) ** 2, 0) / 4;
        expect(spread).toBeGreaterThan(17);
        expect(spread).toBeLessThan(26);
      }
    }
  });

  it('opens the line of sight slowly and closes it again', () => {
    let k = 0;
    for (let t = 0; t < 0.5; t += 1 / 30) k = clear(k, true, 1 / 30);
    expect(k).toBeLessThan(0.5);
    for (let t = 0; t < 6; t += 1 / 30) k = clear(k, true, 1 / 30);
    expect(k).toBe(0.9);
    k = clear(k, false, 1 / 30);
    expect(k).toBeGreaterThan(0.85);
    for (let t = 0; t < 12; t += 1 / 30) k = clear(k, false, 1 / 30);
    expect(k).toBe(0);
  });
});

describe('geysers', () => {
  it('makes a nozzle of Beehive and a broad column of Old Faithful', () => {
    /** Width of the water at the top of its flight. */
    const wide = (j: ReturnType<typeof jet>, h: number) => 2 * (j.mouth + h * j.fan + j.gout * (1 + j.swell));
    const bee = jet('beehive', 50, false);
    const old = jet('old-faithful', 42, false);
    expect(wide(bee, 50)).toBeLessThan(50 / 12);
    expect(wide(old, 42)).toBeGreaterThan(wide(bee, 50) * 1.8);
    expect(jet('constant', 9, true).bursts).toBe(true);
    // The steam moves off downwind instead of wrapping the jet.
    expect(cloudRadius(0, bee, 50)).toBeLessThan(1.5);
    expect(cloudRadius(15, bee, 50)).toBeGreaterThan(8);
  });
});

describe('the column of Old Faithful', () => {
  it('comes to a point: what gets highest strays least from the axis', () => {
    const old = jet('old-faithful', 45, false);
    /** How far a gout is from the axis at its top. */
    const off = (share: number) => {
      const v = launchSpeed(45 * share, 0.12);
      return v * old.fan * wander(share) * riseTime(v, 0.12);
    };
    expect(off(1)).toBeLessThan(2);
    expect(off(0.6)).toBeGreaterThan(off(1) * 1.5);
    expect(off(0.8)).toBeGreaterThan(off(1));
  });
  it('splashes a few metres high before it goes, and steams all day', () => {
    const old = jet('old-faithful', 45, false);
    expect(old.splash).toBeGreaterThanOrEqual(10);
    expect(old.splash).toBeLessThanOrEqual(15);
    expect(old.idle).toBeGreaterThan(0);
    expect(jet('lion', 20, false).idle).toBe(0);
  });
});

describe('live shadows', () => {
  it('stand still on the ground while the area moves with the ball', () => {
    const sun = new THREE.Vector3(0.62, 0.23, -0.31).normalize();
    const eye = new THREE.Matrix4().lookAt(sun, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)).invert();
    const step = 100 / 2048;
    const post = new THREE.Vector3(12.34, 2300.5, -56.7);
    /** Where the point falls within its texel. */
    const within = (x: number, z: number): [number, number] => {
      const p = post
        .clone()
        .sub(snap(new THREE.Vector3(x, 2300, z), sun, step))
        .applyMatrix4(eye);
      return [p.x / step, p.y / step].map((v) => v - Math.floor(v + 1e-6)) as [number, number];
    };
    const [u, v] = within(0, 0);
    for (const [x, z] of [
      [0.013, 0],
      [3.77, -1.2],
      [-41.2, 87.03],
    ] as const) {
      const [a, b] = within(x, z);
      expect(a).toBeCloseTo(u, 3);
      expect(b).toBeCloseTo(v, 3);
      expect(
        snap(new THREE.Vector3(x, 2300, z), sun, step).distanceTo(new THREE.Vector3(x, 2300, z)),
      ).toBeLessThan(step);
    }
  });

  it('are blurred by a filter that is the same at every pixel', () => {
    const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
    expect(chunk).toContain('w1 / near');
    expect(chunk).not.toContain('vogelDiskSample( 0, 5');
    // Nothing left to replace: a second pass changes nothing.
    expect(smoothShadows(chunk)).toBe(chunk);
  });
});
