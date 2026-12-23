/** Where a hole makes its noises: rivers, lake shore, springs, vents, falls and trees, as lists of points. */
import type { Hole } from '../course/hole.ts';
import { Surface } from '../course/surfaces.ts';
import type { V3 } from '../physics/types.ts';

/** x, y, z and strength of each point, one after the other. */
export type Spots = Float32Array;
export const PLACES = ['river', 'stream', 'lake', 'falls', 'spring', 'vent', 'pines'] as const;
export type Place = (typeof PLACES)[number];

/** Nearer than this a source is all around you, metres. */
const SIZE: Record<Place, number> = {
  river: 8,
  stream: 3,
  lake: 10,
  falls: 25,
  spring: 4,
  vent: 5,
  pines: 15,
};

export function places(hole: Hole): Record<Place, Spots> {
  const { json, ground } = hole;
  const out = Object.fromEntries(PLACES.map((p) => [p, [] as number[]])) as Record<Place, number[]>;
  const put = (p: Place, x: number, z: number, w: number, y = ground.height(x, z)) => out[p].push(x, y, z, w);
  const half = json.size / 2;
  const inside = (x: number, z: number) => Math.abs(x) < half - 2 && Math.abs(z) < half - 2;
  const lines: number[] = [];

  for (const s of json.streams) {
    const river = s.kind === 'river';
    const step = river ? 12 : 8;
    let last: V3 | null = null;
    for (let i = 1; i < s.pts.length; i++) {
      const [ax, az] = s.pts[i - 1]!;
      const [bx, bz] = s.pts[i]!;
      const len = Math.hypot(bx - ax, bz - az);
      for (let d = 0; d < len; d += step) {
        const x = ax + ((bx - ax) * d) / len;
        const z = az + ((bz - az) * d) / len;
        if (!inside(x, z)) {
          last = null;
          continue;
        }
        const y = ground.height(x, z);
        lines.push(x, z);
        if (last) {
          const run = Math.hypot(x - last[0], z - last[2]);
          const slope = Math.min(0.12, Math.abs(y - last[1]) / Math.max(run, 1));
          // Flat water is nearly silent; what is heard is the drop.
          put(river ? 'river' : 'stream', x, z, run * (river ? 0.25 + 30 * slope : 0.03 + 1.6 * slope), y);
        }
        last = [x, y, z];
      }
    }
  }

  for (const f of json.falls ?? []) {
    const drop = f.top[2] - f.bottom[2];
    const [x, z, y] = [f.bottom[0], f.bottom[1], f.bottom[2] + 0.2 * drop];
    // As loud as there is water and as far as it falls. Water that runs down rock hisses more than it roars.
    const power = drop * f.width * 0.5;
    if (!f.style) put('falls', x, z, power, y);
    else {
      put('falls', x, z, power * 0.25, y);
      put('stream', x, z, power * 0.5, y);
    }
  }

  // Open water away from any stream, where it meets land, is a lake shore.
  const L = 16;
  const shore: [number, number][] = [];
  let open = 0;
  for (let z = -half + L; z < half - L; z += L) {
    for (let x = -half + L; x < half - L; x += L) {
      if (hole.natural(x, z) !== Surface.water) continue;
      let near = false;
      for (let i = 0; i < lines.length && !near; i += 2)
        near = Math.hypot(lines[i]! - x, lines[i + 1]! - z) < 70;
      if (near) continue;
      open++;
      if (
        [
          [L, 0],
          [-L, 0],
          [0, L],
          [0, -L],
        ].some(([dx, dz]) => hole.natural(x + dx!, z + dz!) !== Surface.water)
      )
        shore.push([x, z]);
    }
  }
  if (open > 120) for (const [x, z] of shore) put('lake', x, z, 5);

  const H = 8;
  for (let z = -half + H / 2; z < half; z += H)
    for (let x = -half + H / 2; x < half; x += H)
      if (hole.natural(x, z) === Surface.hotwater) put('spring', x, z, 0.5);
  for (const s of json.springs) {
    if (!inside(...s.at)) continue;
    if (/fumarole|vent\b|growler|roaring|steam/i.test(s.name ?? '')) put('vent', s.at[0], s.at[1], 4, s.y);
    else put('spring', s.at[0], s.at[1], 1.2, s.y);
  }
  for (const g of json.geysers ?? [])
    if (inside(...g.at)) put('vent', g.at[0], g.at[1], 0.4 + g.height * 0.02);
  // Steam at the foot of a fall is spray: the fall already speaks for it.
  for (const s of json.steam ?? [])
    if (!(json.falls ?? []).some((f) => Math.hypot(f.bottom[0] - s.at[0], f.bottom[1] - s.at[1]) < 80))
      put('vent', s.at[0], s.at[1], Math.min(6, s.rate * s.radius * 0.15));

  const T = 32;
  const n = Math.ceil(json.size / T);
  const wood = new Float32Array(n * n);
  const t = hole.trees;
  for (let i = 0; i < t.count; i++) {
    const c = Math.floor((t.x[i]! + half) / T);
    const r = Math.floor((t.z[i]! + half) / T);
    if (c >= 0 && r >= 0 && c < n && r < n) wood[r * n + c]! += t.height[i]! / 18;
  }
  for (let i = 0; i < n * n; i++)
    if (wood[i]! > 0.5)
      put('pines', ((i % n) + 0.5) * T - half, (Math.floor(i / n) + 0.5) * T - half, wood[i]!);
  return Object.fromEntries(PLACES.map((p) => [p, new Float32Array(out[p])])) as Record<Place, Spots>;
}

export interface Heard {
  /** 0 = silence, about 1 = standing in it. */
  level: number;
  /** -1 left .. 1 right; near 0 when it comes from all sides. */
  pan: number;
  /** Mean distance, metres. */
  far: number;
  /** 1 = all in front, -1 = all behind. */
  front: number;
}

/** All the points of one place together, as they sound from `at` facing `deg`. */
export function hear(place: Place, spots: Spots, at: V3, deg: number, out: Heard): Heard {
  const a = (deg * Math.PI) / 180;
  const [fx, fz] = [Math.sin(a), -Math.cos(a)];
  const r0 = SIZE[place] ** 2;
  let power = 0;
  let side = 0;
  let ahead = 0;
  let far = 0;
  for (let i = 0; i < spots.length; i += 4) {
    const x = spots[i]! - at[0];
    const y = spots[i + 1]! - at[1];
    const z = spots[i + 2]! - at[2];
    const d2 = x * x + y * y + z * z;
    const e = spots[i + 3]! / (d2 + r0);
    const d = Math.sqrt(d2) + 0.1;
    power += e;
    side += (e * (z * fx - x * fz)) / d;
    ahead += (e * (x * fx + z * fz)) / d;
    far += e * d;
  }
  out.level = Math.sqrt(power);
  out.pan = power ? side / power : 0;
  out.front = power ? ahead / power : 0;
  out.far = power ? far / power : 1e4;
  return out;
}
