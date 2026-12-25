import { along, type Hole } from '../course/hole.ts';
import { TreeSet } from '../course/trees.ts';
import { gauss, seeded } from './rng.ts';
import type { V3, WindField } from './types.ts';
import { woodsOf } from './woods.ts';

export interface WindSpec {
  /** Compass direction it blows from. */
  from: number;
  /** Mean speed at 10 m above open ground, m/s: the number to show. */
  speed: number;
  /** Peak speed in gusts, m/s, as in a forecast. At or below `speed`: steady. Left out: what the speed usually brings over grass. */
  gust?: number;
  seed?: number;
}

export interface Wind extends WindField {
  /** The same wind without gusts: what a preview should use. */
  readonly steady: Wind;
  /** The same wind over a hole: weaker near the ground and behind trees. simulate() asks for it by itself. */
  over(hole: Hole): Wind;
}

/** Roughness length of open grass, metres. */
const Z0 = 0.03;
const LOG10 = Math.log((10 + Z0) / Z0);
/** Gust samples: 128 s, then the same way back, so the wind has no seam. */
const STEP = 0.125;
const COUNT = 1024;
/** How long a gust lasts, seconds. */
const MEMORY = 5;
/** A forecast gust is about this many deviations above the mean. */
const PEAK = 2.5;
/** Wind left below the treetops, and how many tree heights the shelter reaches downwind. */
const LEE = 0.35;
const FETCH = 8;

/**
 * Wind at the strike and after. The profile needs the ground, so a field asked directly (by a flag, say) gives the
 * wind at 10 m; `over(hole)` gives it at any point of the hole.
 */
export function makeWind(spec: WindSpec): Wind {
  const [fx, fz] = along(spec.from);
  const natural = spec.speed * (1 + PEAK / Math.log(10 / Z0));
  const sigma = Math.max(0, (spec.gust ?? natural) - spec.speed) / PEAK;
  return field(-fx, -fz, spec.speed, sigma > 0 ? gusts(sigma, spec.seed ?? 1) : null, null);
}

function field(dx: number, dz: number, speed: number, noise: Float32Array | null, hole: Hole | null): Wind {
  const out: V3 = [0, 0, 0];
  const lee = hole && speed > 0 ? shelter(hole, dx, dz) : null;
  let steady: Wind | null = null;
  let here: Wind | null = null;
  let where: Hole | null = hole;

  const f = ((x: number, y: number, z: number, t: number): V3 => {
    let k = 1;
    if (hole) {
      const up = Math.min(150, Math.max(0, y - hole.ground.height(x, z)));
      k = Math.log((up + Z0) / Z0) / LOG10;
      if (lee) k *= lee(x, z, up);
    }
    let a = speed;
    let c = 0;
    if (noise) {
      const u = (Math.max(0, t) / STEP) % (2 * (COUNT - 1));
      const v = u > COUNT - 1 ? 2 * (COUNT - 1) - u : u;
      const i = Math.min(COUNT - 2, Math.floor(v));
      const q = v - i;
      a += noise[2 * i]! * (1 - q) + noise[2 * i + 2]! * q;
      c = noise[2 * i + 1]! * (1 - q) + noise[2 * i + 3]! * q;
    }
    out[0] = k * (a * dx - c * dz);
    out[2] = k * (a * dz + c * dx);
    return out;
  }) as { -readonly [K in keyof Wind]: Wind[K] } & WindField;

  Object.defineProperty(f, 'steady', {
    get: () => (noise ? (steady ??= field(dx, dz, speed, null, hole)) : f),
  });
  f.over = (h) => {
    if (h === hole) return f;
    if (!here || where !== h) here = field(dx, dz, speed, noise, (where = h));
    return here;
  };
  return f;
}

/** Ornstein-Uhlenbeck noise along and across the wind, interleaved. */
function gusts(sigma: number, seed: number): Float32Array {
  const r = seeded(seed);
  const g = new Float32Array(COUNT * 2);
  const keep = Math.exp(-STEP / MEMORY);
  const kick = Math.sqrt(1 - keep * keep);
  let a = gauss(r) * sigma;
  let c = gauss(r) * sigma * 0.75;
  for (let i = 0; i < COUNT; i++) {
    g[2 * i] = a;
    g[2 * i + 1] = c;
    a = a * keep + kick * sigma * gauss(r);
    c = c * keep + kick * sigma * 0.75 * gauss(r);
  }
  return g;
}

/** Factor on the wind at (x, z), `up` metres above the ground, for wind blowing toward (dx, dz). */
function shelter(hole: Hole, dx: number, dz: number): (x: number, z: number, up: number) => number {
  const w = woodsOf(hole);
  const n = w.cells;
  const C = TreeSet.CELL;
  // Height below which each cell is sheltered: the tallest canopy upwind, sinking with distance.
  const cut = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      let best = 0;
      for (let k = 0; k <= 20; k++) {
        const a = Math.round(i - dx * k);
        const b = Math.round(j - dz * k);
        if (a < 0 || b < 0 || a >= n || b >= n) break;
        const h = w.canopy[b * n + a]!;
        if (h > 0) best = Math.max(best, h * (1 - (k * C) / (FETCH * h)));
      }
      cut[j * n + i] = best;
    }
  }
  const half = hole.n / 2;
  return (x, z, up) => {
    const u = Math.min(Math.max((x + half) / C - 0.5, 0), n - 1.001);
    const v = Math.min(Math.max((z + half) / C - 0.5, 0), n - 1.001);
    const i = Math.floor(u);
    const j = Math.floor(v);
    const a = u - i;
    const b = v - j;
    const o = j * n + i;
    const h =
      (cut[o]! * (1 - a) + cut[o + 1]! * a) * (1 - b) + (cut[o + n]! * (1 - a) + cut[o + n + 1]! * a) * b;
    if (h < 1.5 || up >= 1.5 * h) return 1;
    const lee = 1 - (1 - LEE) * Math.min(1, h / 6);
    const s = up <= h ? 0 : (up - h) / (0.5 * h);
    return lee + (1 - lee) * s * s * (3 - 2 * s);
  };
}
