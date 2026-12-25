/**
 * What the field `plants` of a hole does to the ground: grass that has turned to straw, sedge in wet meadow, and single plants
 * that belong to one kind of place (flora-herbs, tools/blender/flora_herbs.py), dealt out by grass-items.ts.
 */
import type { Hole } from '../course/hole.ts';
import { Areas, type PlantsDef } from '../course/plants.ts';
import { Surface } from '../course/surfaces.ts';
import { DAMP, moisture } from './marsh.ts';
import { fbm, step } from './noise.ts';

/** Lightness goes into these tones: dry upland grass, and the sedge and willow herb of what was green in July. */
const STRAW = [1.2, 0.98, 0.62] as const;
const GOLD = [1.4, 0.96, 0.44] as const;
const v3 = (c: readonly number[]) => `vec3(${c.join(', ')})`;

/** For terrain.ts. `wild`: share of open ground that nobody waters. Forest is dark in the photo and stays as it is. */
export const CURED = /* glsl */ `
uniform float uCured;
vec3 cured(vec3 c, float wild) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float green = smoothstep(0.02, 0.24, (c.g - c.r) / max(c.g, 1e-3));
  return mix(c, l * mix(${v3(STRAW)}, ${v3(GOLD)}, green), uCured * wild * smoothstep(0.022, 0.06, l) * (0.4 + 0.55 * green));
}
`;
/** The same for the blades of grass. */
export function cure(c: number[], k: number): void {
  const l = 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  const green = step(0.02, 0.24, (c[1]! - c[0]!) / Math.max(c[1]!, 1e-3));
  const a = k * step(0.022, 0.06, l) * (0.4 + 0.55 * green);
  for (let i = 0; i < 3; i++) c[i]! += (l * (STRAW[i]! + (GOLD[i]! - STRAW[i]!) * green) - c[i]!) * a;
}

/** Pictures: x, y, width and height in the atlas of 1024 x 512 px, and height and width in metres. */
export const PLACE_HERBS = {
  sedge: [0, 0, 256, 384, 0.686, 0.457],
  elephant: [256, 0, 128, 384, 0.36, 0.12],
  rye: [384, 0, 256, 384, 1.1, 0.731],
  rabbit: [640, 0, 256, 256, 0.61, 0.61],
  aster: [896, 0, 128, 256, 0.376, 0.188],
  monkey: [640, 256, 256, 256, 0.284, 0.284],
  panic: [896, 256, 128, 128, 0.16, 0.16],
  bistort: [512, 384, 128, 128, 0.44, 0.44],
} as const;
export type PlaceHerb = keyof typeof PLACE_HERBS;
export const PLACE_ATLAS = [1024, 512] as const;
/** Fallen aspen leaves from above, four times as long as wide. */
export const LEAF_LITTER = [0, 384, 512, 128] as const;

/** Where one kind of plant keeps to patches of its own, 0-1. */
const patch = (x: number, z: number, kind: number, scale: number, from: number) =>
  step(from, from + 0.16, fbm(x * scale + kind * 31.7, z * scale - kind * 17.3));

const BARE = new Set<number>([Surface.mat, Surface.hotwater, Surface.paved, Surface.boardwalk]);

function worn(hole: Hole): Uint8Array {
  const n = hole.n;
  const out = new Uint8Array(n * n);
  const stamp = (pts: readonly (readonly number[])[], r: number) => {
    for (let k = 1; k < pts.length; k++) {
      const [ax, az] = pts[k - 1]!;
      const [bx, bz] = pts[k]!;
      const steps = Math.ceil(Math.hypot(bx! - ax!, bz! - az!) / (r * 0.7)) || 1;
      for (let t = 0; t <= steps; t++) {
        const x = ax! + ((bx! - ax!) * t) / steps + n / 2;
        const z = az! + ((bz! - az!) * t) / steps + n / 2;
        for (let j = Math.max(Math.ceil(z - r), 0); j <= Math.min(z + r, n - 1); j++)
          for (let i = Math.max(Math.ceil(x - r), 0); i <= Math.min(x + r, n - 1); i++)
            if ((i - x) ** 2 + (j - z) ** 2 < r * r) out[j * n + i] = 1;
      }
    }
  };
  for (const r of hole.json.roads)
    stamp(r.pts, r.width ? r.width / 2 + 1 : /path|track|foot/.test(r.kind) ? 2 : 5.5);
  for (const c of hole.json.streams) stamp(c.pts, c.kind === 'river' ? 26 : 14);
  return out;
}

export class Meadow {
  readonly cured: number;
  private readonly springs: number;
  private readonly hole: Hole;
  private readonly marsh: Uint8Array | null;
  private readonly sand: Areas;
  private readonly groves: Areas;
  /** 1 on roads, trails and the bars of rivers, a byte a metre: the gravel where nothing grows. */
  private readonly worn: Uint8Array | null;
  /** Month and part of it: 7.5 is the middle of July. */
  private readonly month: number;

  constructor(hole: Hole, def: PlantsDef) {
    this.hole = hole;
    this.cured = def.cured ?? 0;
    this.springs = def.springs ?? 0;
    this.marsh = moisture(hole);
    this.sand = new Areas(
      (def.dunes ?? []).map((w) => w.poly),
      4,
    );
    this.groves = new Areas(
      (hole.json.aspens ?? []).map((a) => a.poly),
      8,
    );
    this.worn = this.cured ? worn(hole) : null;
    const { date } = hole.json.light;
    this.month = Number(date.slice(0, 2)) + Number(date.slice(3)) / 31;
  }

  static of(hole: Hole): Meadow | null {
    return hole.json.plants ? new Meadow(hole, hole.json.plants) : null;
  }

  /** Pale slopes that the survey takes for gravel are thin grassland, unless they are a trail, a river bar or the beach. */
  thin(x: number, z: number): boolean {
    const { hole: h, worn } = this;
    if (!worn || h.natural(x, z) !== Surface.gravel) return false;
    const half = h.n / 2;
    return !worn[Math.floor(z + half) * h.n + Math.floor(x + half)] && !this.sand.at(x, z, 18);
  }

  /** Light falls through aspens, so grass grows under them: 0-1. */
  grove(x: number, z: number): number {
    return this.groves.at(x, z);
  }

  /** How much of a wet meadow is in flower, for eyes too far away to see single plants: bistort above 0, monkey flower below. */
  bloom(x: number, z: number, wet: number): number {
    if (this.month < 6 || this.month > 8.3) return 0;
    const white = patch(x, z, 18, 0.05, 0.42) * step(0.95, 0.6, wet);
    const gold = patch(x, z, 19, 0.09, 0.44) * step(0.66, 0.9, wet);
    return gold > white ? -gold : white;
  }

  /** What single plant stands at a point, if any. `p`: a random number. */
  pick(x: number, z: number, p: number): PlaceHerb | null {
    const h = this.hole;
    const s = h.natural(x, z);
    if (BARE.has(s)) return null;
    const at = (kind: number, scale: number, from: number) => patch(x, z, kind, scale, from);
    const plane = (k: number) => h.plane(h.cover[k]!, x, z) / 255;
    const water = h.plane(h.light[2]!, x, z) / 255;
    const flowers = this.month < 8.9;
    const wet = this.marsh ? h.plane(this.marsh, x, z) / 255 : 0;
    if (wet > 0.2 * DAMP && water < 0.75) {
      const damp = Math.min(wet / DAMP, 1);
      if (p < 0.3 * damp * (0.12 + 0.88 * at(12, 0.16, 0.42)) * (water > 0.35 ? 0.5 : 1)) return 'sedge';
      if (water > 0.35) return null;
      if (this.month > 6 && this.month < 8.1 && p > 1 - 0.07 * damp * at(13, 0.13, 0.5)) return 'elephant';
      const bloom = this.bloom(x, z, wet) * damp;
      if (bloom > 0 && p > 0.6 && p < 0.6 + 0.22 * bloom) return 'bistort';
      if (flowers && p > 0.35 && p < 0.35 + 0.25 * Math.max(-bloom, step(0.03, 0.12, water))) return 'monkey';
      return null;
    }
    if (water > 0.35) return null;
    const heat = plane(2);
    if (this.springs && heat > 0.06) {
      // Warm ground: green all winter, bare where it gets hot.
      const rim = step(0.06, 0.16, heat) * (1 - step(0.45, 0.72, heat)) * this.springs;
      if (p < 0.55 * rim * (0.2 + 0.8 * at(14, 0.3, 0.42))) return 'panic';
      if (flowers && water > 0.04 && p > 1 - 0.4 * rim) return 'monkey';
      return null;
    }
    const dune = this.sand.at(x, z);
    if (dune > 0 && s !== Surface.water) {
      return p < 0.22 * dune * at(15, 0.14, 0.46) ? 'rye' : null;
    }
    // What is still in flower when the grass is straw.
    if (
      this.cured &&
      (s === Surface.sage || s === Surface.meadow || this.thin(x, z)) &&
      heat < 0.06 &&
      water < 0.01
    ) {
      if (p < 0.06 * this.cured * at(16, 0.05, 0.42)) return 'rabbit';
      if (this.month < 9.9 && p > 1 - 0.07 * this.cured * at(17, 0.11, 0.54)) return 'aster';
    }
    return null;
  }
}
