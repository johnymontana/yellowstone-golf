/**
 * Single things on the ground around the camera: sagebrush, wildflowers and bunchgrass, forest undergrowth,
 * fallen trunks, twigs and cones, stones and boulders. They are scattered chunk by chunk when the camera first comes
 * near; the seed is the chunk's own place, so everything is found again where it was.
 */
import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';
import { Surface, isThermal } from '../course/surfaces.ts';
import { TreeKind } from '../course/trees.ts';
import {
  bytes,
  cutoutTexture,
  plantDepth,
  plantGeometry,
  plantMaterial,
  rawTexture,
  STRIDE,
  Swarm,
} from './flora.ts';
import type { Ground, Growth } from './grass-ground.ts';
import { autumn } from './foliage.ts';
import { LEAF_LITTER, type Meadow, PLACE_ATLAS, PLACE_HERBS, type PlaceHerb } from './meadow.ts';
import { loadModel } from './models.ts';
import { fbm, step } from './noise.ts';
import type { Quality, Tier } from './quality.ts';
import { shared } from './shared.ts';
import type { World } from './world.ts';

/** Side of a chunk, metres. */
export const CHUNK = 16;

/** What an item is. The order is the order of the buckets in a chunk. */
export const KINDS = [
  'sage_0',
  'sage_1',
  'rock_0',
  'rock_1',
  'log_0',
  'log_1',
  'herb',
  'needles',
  'sticks',
  'cone',
  'place',
  'leaves',
] as const;
type Kind = (typeof KINDS)[number];
const FAR_KINDS = 6; // the first few are seen from afar and scattered further out

/** Pictures of the herb card: x, y, width and height in the 1024 px atlas, and height and width in metres (tools/blender/flora_ground.py). */
const HERBS = {
  lupine: [0, 384, 128, 384, 0.5, 0.168],
  paintbrush: [128, 384, 128, 384, 0.4, 0.133],
  yarrow: [256, 384, 128, 384, 0.45, 0.149],
  arnica: [384, 384, 128, 384, 0.4, 0.133],
  gentian: [512, 384, 128, 384, 0.32, 0.107],
  fireweed: [640, 384, 128, 384, 0.91, 0.305],
  timothy: [768, 384, 256, 384, 0.62, 0.413],
  berry: [0, 768, 256, 256, 0.244, 0.244],
} as const;
type Herb = keyof typeof HERBS;
const HERB_LIST = Object.keys(HERBS) as Herb[];
const PLACE_LIST = Object.keys(PLACE_HERBS) as PlaceHerb[];
/** Pictures as corner and size in texture coordinates, a little inside their borders. */
const pictures = (list: readonly (readonly number[])[], w: number, h: number) =>
  list.map(
    ([x, y, cw, ch]) => new THREE.Vector4((x! + 2) / w, 1 - (y! + ch! - 2) / h, (cw! - 4) / w, (ch! - 4) / h),
  );

interface Reach {
  /** Furthest sagebrush and boulders; most stop earlier. */
  far: number;
  herbs: number;
  litter: number;
  /** Where sagebrush and stones lose detail, and where a bush becomes a card. */
  mid: number;
  card: number;
  /** Shadows of bushes and stones into the live map. */
  shadow: number;
  atlas: number;
}
const REACH: Record<Tier, Reach> = {
  low: { far: 80, herbs: 17, litter: 11, mid: 9, card: 26, shadow: 16, atlas: 512 },
  medium: { far: 125, herbs: 30, litter: 17, mid: 16, card: 44, shadow: 32, atlas: 1024 },
  high: { far: 190, herbs: 46, litter: 24, mid: 26, card: 70, shadow: 55, atlas: 1024 },
};

/** aA: foot xyz, yaw    aB: width, height, slope x and z    aC: picture or fade, tint, reach, random */
export class Scatter {
  private readonly ground: Ground;
  private readonly hole: Hole;
  readonly r: Reach;
  private readonly g: Growth = { y: 0, length: 0, density: 0, dry: 0, rgb: [0, 0, 0], stripe: 0 };
  /** Share of the ground under aspens that is covered with their leaves. */
  readonly fall: number;
  private seed = 0;

  constructor(ground: Ground, tier: Tier) {
    this.ground = ground;
    this.hole = ground.hole;
    const { meadow } = ground;
    // On open plains there is nothing else to see at two hundred metres.
    this.r = meadow?.cured ? { ...REACH[tier], far: REACH[tier].far * 1.6 } : REACH[tier];
    const { aspen, shed } = autumn(this.hole.json.light.date);
    this.fall = this.hole.trees.kind.includes(TreeKind.aspen) ? Math.max(0.6 * aspen, shed) : 0;
  }

  private next(): number {
    this.seed = (this.seed + 0x6d2b79f5) | 0;
    let t = Math.imul(this.seed ^ (this.seed >>> 15), 1 | this.seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Metres to the nearest mown turf, sand or path edge that the masks know of; 7.9 when far. */
  private clear(x: number, z: number): number {
    const h = this.hole;
    return -Math.max(
      h.distance('fairway', x, z),
      h.distance('green', x, z),
      h.distance('tee', x, z),
      h.distance('sand', x, z),
    );
  }

  /** Green specks in the photo at the rim of a hot spring are no meadow: there is hot ground on nearly every side. */
  private baked(x: number, z: number): boolean {
    let hot = 0;
    for (const [a, b] of [
      [7, 0],
      [-7, 0],
      [0, 7],
      [0, -7],
    ] as const)
      if (isThermal(this.hole.natural(x + a, z + b))) hot++;
    return hot > 2;
  }

  private put(
    out: number[][],
    kind: Kind,
    x: number,
    z: number,
    wide: number,
    tall: number,
    pick: number,
    reach: number,
    sink = 0.02,
    yaw?: number,
  ): void {
    const h = this.hole;
    const half = h.n / 2 - 1.5;
    if (Math.abs(x) > half || Math.abs(z) > half) return;
    const [y, gx, gz] = h.ground.sample(x, z);
    const [a, b, c] = [yaw ?? this.next() * Math.PI * 2, this.next(), this.next()];
    out[KINDS.indexOf(kind)]!.push(x, y - sink, z, a, wide, tall, gx, gz, pick, b, reach, c);
  }

  /** Things of one chunk by kind. `far`: bushes and stones; otherwise flowers and litter. */
  chunk(cx: number, cz: number, far: boolean): Float32Array[] {
    const out: number[][] = KINDS.map(() => []);
    this.seed =
      Math.imul(cx * 7349 + 101, 15731) ^ Math.imul(cz * 9151 + 57, 789221) ^ (far ? 0 : 0x5bd1e995);
    const x0 = cx * CHUNK;
    const z0 = cz * CHUNK;
    if (far) {
      this.bushes(x0, z0, out);
      this.logs(x0, z0, out);
    } else this.herbs(x0, z0, out);
    return out.map((v) => new Float32Array(v));
  }

  private *grid(x0: number, z0: number, n: number): Generator<[number, number]> {
    const s = CHUNK / n;
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) yield [x0 + (i + this.next()) * s, z0 + (j + this.next()) * s];
  }

  private bushes(x0: number, z0: number, out: number[][]): void {
    const h = this.hole;
    const m = this.ground.meadow;
    const far = this.r.far;
    const plane = (k: number, x: number, z: number) => h.plane(h.cover[k]!, x, z) / 255;
    for (const [x, z] of this.grid(x0, z0, 12)) {
      const s = h.natural(x, z);
      const r = this.next();
      const thin = !!m?.thin(x, z);
      if (s !== Surface.sage && s !== Surface.meadow && !thin) continue;
      // Sagebrush grows in drifts with bare lanes between; a few bushes stray into dry meadow.
      const drift = fbm(x * 0.075 + 11, z * 0.075 + 5);
      const want =
        s === Surface.sage
          ? step(0.3, 0.62, drift) * 0.62 + 0.05
          : 0.035 * step(0.5, 0.7, drift) * (1 - plane(1, x, z)) +
            // Where the grass cures by September, the valley floor is dry enough for a bush here and there.
            (m ? 0.26 * m.cured * step(0.42, 0.68, drift) + (thin ? 0.05 : 0) : 0);
      if (r > want || this.clear(x, z) < 6.4 || plane(2, x, z) > 0.25 || this.baked(x, z)) continue;
      const size = 0.34 + 0.62 * step(0.3, 0.8, drift) * (0.55 + 0.45 * this.next()) + 0.14 * this.next();
      this.put(
        out,
        this.next() < 0.5 ? 'sage_0' : 'sage_1',
        x,
        z,
        size * (0.95 + 0.35 * this.next()),
        size,
        1,
        far * (0.38 + 0.62 * this.next() ** 1.5),
        0.05,
      );
    }
    for (const [x, z] of this.grid(x0, z0, 14)) {
      const s = h.natural(x, z);
      const r = this.next();
      const u = this.next();
      const kind = this.next() < 0.6 ? 'rock_0' : 'rock_1';
      if (s === Surface.paved || s === Surface.boardwalk || s === Surface.hotwater || s === Surface.mat)
        continue;
      const water = h.plane(h.light[2]!, x, z) / 255;
      const rocky = s === Surface.rock || s === Surface.scree ? 1 : step(0.25, 0.6, plane(3, x, z));
      const away = this.clear(x, z);
      if (away < 6.8) continue;
      const [, gx, gz] = h.ground.sample(x, z);
      const steep = Math.hypot(gx, gz);
      // On a wall steeper than loose stones can rest, they have long rolled down.
      const rests = 1 - step(0.6, 0.9, steep);
      let size = 0;
      if (rocky > 0.1 && r < 0.42 * rocky * rests)
        size = 0.1 + 0.34 * u ** 3 + (r < 0.012 * rests ? 0.5 + 0.9 * u : 0);
      else if (water > 0.15 && water < 0.8 && plane(2, x, z) < 0.2 && s !== Surface.sinter && r < 0.4)
        size = 0.1 + 0.26 * u * u;
      else if ((s === Surface.meadow || s === Surface.sage || s === Surface.forest) && r < 0.012)
        size = 0.1 + 0.22 * u * u;
      // Ice left boulders all over the northern valleys.
      if (
        !size &&
        away > 7.8 &&
        r > 0.9994 &&
        (s === Surface.meadow || s === Surface.sage || s === Surface.forest)
      )
        size = 0.7 + 0.9 * u;
      if (!size) continue;
      const tall = size * (0.8 + 0.4 * this.next());
      // Bedded into the ground, deeper on a slope, where the downhill side would hang in the air.
      this.put(
        out,
        kind,
        x,
        z,
        size,
        tall,
        1,
        Math.min(size * 150, far),
        tall * 0.1 + Math.min(steep, 1) * size * 0.22,
      );
    }
  }

  /** Trunks lie about where the forest stands thick, on ground even enough to carry them. */
  private logs(x0: number, z0: number, out: number[][]): void {
    const h = this.hole;
    for (const [x, z] of this.grid(x0, z0, 3)) {
      const p = this.next();
      const size = 0.75 + 0.5 * this.next();
      const long = this.next() < 0.45;
      if (
        h.natural(x, z) !== Surface.forest ||
        this.clear(x, z) < 7.8 ||
        p > 0.3 * (h.plane(h.cover[0]!, x, z) / 255)
      )
        continue;
      let crowd = 0;
      h.trees.near(x, z, 9, () => void crowd++);
      if (crowd < 3) continue;
      const yaw = this.next() * Math.PI * 2;
      const reach = (long ? 3.7 : 2.1) * size;
      const [ux, uz] = [Math.cos(yaw) * reach, -Math.sin(yaw) * reach];
      const [y, gx, gz] = h.ground.sample(x, z);
      const gap = (s: number) =>
        Math.abs(h.ground.height(x + ux * s, z + uz * s) - y - (ux * gx + uz * gz) * s);
      if (gap(1) < 0.12 && gap(-1) < 0.12)
        this.put(out, long ? 'log_0' : 'log_1', x, z, size, size, 1, this.r.far * 0.55, 0.03, yaw);
    }
  }

  /** Sedge, monkey flowers, wild rye and the like, each where it belongs. */
  private places(m: Meadow, x0: number, z0: number, out: number[][]): void {
    for (const [x, z] of this.grid(x0, z0, 24)) {
      const p = this.next();
      const size = 0.75 + 0.45 * this.next();
      if (this.clear(x, z) < 6.2) continue;
      const kind = m.pick(x, z, p);
      if (!kind) continue;
      const [, , , , tall, wide] = PLACE_HERBS[kind];
      const reach = this.r.herbs * (tall > 0.5 ? 1.5 : 1) * (0.5 + 0.5 * this.next());
      const w = wide * size * (0.9 + 0.3 * this.next());
      this.put(out, 'place', x, z, w, tall * size, PLACE_LIST.indexOf(kind), reach);
    }
  }

  /** Aspens drop their leaves around themselves. */
  private leaves(x0: number, z0: number, out: number[][]): void {
    const { trees } = this.hole;
    for (const [x, z] of this.grid(x0, z0, 30)) {
      const p = this.next();
      const size = 0.8 + 0.5 * this.next();
      let near = 9;
      trees.near(x, z, 5, (i) => {
        if (trees.kind[i] === TreeKind.aspen)
          near = Math.min(
            near,
            Math.hypot(trees.x[i]! - x, trees.z[i]! - z) * (trees.height[i]! < 5 ? 2 : 1),
          );
      });
      if (p > this.fall * step(5, 1.5, near) || this.clear(x, z) < 3) continue;
      this.put(out, 'leaves', x, z, size, size, 0, this.r.litter * 1.6 * (0.6 + 0.4 * this.next()), 0);
    }
  }

  private herbs(x0: number, z0: number, out: number[][]): void {
    const { hole: h, g, r } = this;
    const plane = (k: number, x: number, z: number) => h.plane(h.cover[k]!, x, z) / 255;
    const herb = (k: Herb, x: number, z: number, size: number, reach = 1) => {
      const [, , , , tall, wide] = HERBS[k];
      this.put(
        out,
        'herb',
        x,
        z,
        wide * size * (0.9 + 0.3 * this.next()),
        tall * size,
        HERB_LIST.indexOf(k),
        r.herbs * reach * (0.5 + 0.5 * this.next()),
      );
    };
    const { meadow } = this.ground;
    if (meadow) this.places(meadow, x0, z0, out);
    if (this.fall) this.leaves(x0, z0, out);
    // Where the grass has turned to straw, the flowers of July are over.
    const live = Math.max(1 - 2 * (meadow?.cured ?? 0), 0);
    for (const [x, z] of this.grid(x0, z0, 18)) {
      const s = h.natural(x, z);
      if (s !== Surface.meadow && s !== Surface.sage && s !== Surface.forest) continue;
      if (this.clear(x, z) < 6.2 || plane(2, x, z) > 0.2 || h.plane(h.light[2]!, x, z) > 40) continue;
      const p = this.next();
      const size = 0.72 + 0.5 * this.next();
      this.ground.at(x, z, g);
      if (g.density < 0.6 && this.baked(x, z)) continue;
      // Each flower keeps to its own patches.
      const at = (k: number, scale: number, from: number) =>
        step(from, from + 0.16, fbm(x * scale + k * 31.7, z * scale - k * 17.3));
      if (s === Surface.forest) {
        const sun = h.plane(h.light[0]!, x, z) / 255;
        let shelter = false;
        h.trees.near(x, z, 14, () => void (shelter = true));
        if (!shelter) continue;
        if (p > 1 - 0.1 * live * at(2, 0.07, 0.55) * sun) herb('fireweed', x, z, size * 0.85);
        else if (p > 0.86 && p < 0.86 + 0.09 * live * at(3, 0.11, 0.52)) herb('arnica', x, z, size * 0.8);
        else if (p > 0.7 && p < 0.7 + 0.12 * g.density) herb('timothy', x, z, size * 0.8);
        continue;
      }
      const lush = plane(1, x, z);
      if (p < (s === Surface.sage ? 0.16 : 0.26) * (0.1 + 0.9 * g.dry) * step(0.05, 0.4, g.density + 0.1))
        herb('timothy', x, z, size);
      else if (p > 1 - 0.3 * live * at(4, 0.09, 0.55) * (0.3 + 0.7 * lush)) herb('lupine', x, z, size);
      else if (p > 0.6 && p < 0.6 + 0.14 * live * at(5, 0.1, 0.54)) herb('yarrow', x, z, size);
      else if (p > 0.5 && p < 0.5 + 0.1 * live * at(6, 0.12, 0.57)) herb('paintbrush', x, z, size * 0.9);
      else if (p > 0.4 && p < 0.4 + 0.1 * at(7, 0.08, 0.58) * lush) herb('gentian', x, z, size);
      else if (p > 0.32 && p < 0.32 + 0.08 * live * at(8, 0.11, 0.56) * lush) herb('arnica', x, z, size);
    }
    // Grouse whortleberry grows under lodgepoles.
    for (const [x, z] of this.grid(x0, z0, 34)) {
      const p = this.next();
      if (
        h.natural(x, z) !== Surface.forest ||
        p > 0.7 * step(0.44, 0.66, fbm(x * 0.15 + 31.7, z * 0.15 - 17.3))
      )
        continue;
      if (this.clear(x, z) < 6 || plane(0, x, z) < 0.3) continue;
      let crowd = 0;
      h.trees.near(x, z, 7, () => void crowd++);
      if (crowd > 1) herb('berry', x, z, 0.5 + 0.45 * this.next(), 0.7);
    }
    for (const [x, z] of this.grid(x0, z0, 20)) {
      const p = this.next();
      const size = 0.7 + 0.6 * this.next();
      const litter = plane(0, x, z);
      if (litter < 0.35 || this.clear(x, z) < 5 || h.natural(x, z) !== Surface.forest) continue;
      const reach = r.litter * (0.6 + 0.4 * this.next());
      if (p < 0.13) this.put(out, 'needles', x, z, size, size, 1, reach, 0);
      else if (p < 0.24) this.put(out, 'sticks', x, z, size * 1.2, size, 1, reach, 0);
      else if (p < 0.5) this.put(out, 'cone', x, z, size * 1.05, size * 1.05, 1, reach * 0.6, 0.002);
    }
  }
}

const VERTEX_HEAD = /* glsl */ `
attribute vec4 aA;
attribute vec4 aB;
attribute vec4 aC;
attribute vec4 aFlora; // openness, flex, phase, wood
uniform sampler2D uLightMap;
uniform float uHoleSize;
uniform vec4 uGive; // the ball, and a place between it and the eye: x and z of both
varying vec2 vUvT;
varying float vFade;
#ifdef HERB
uniform vec4 uCell[HERB];
#endif
`;
const VERTEX = /* glsl */ `
  float cy = cos(aA.w), sy = sin(aA.w);
  mat2 yaw = mat2(cy, -sy, sy, cy);
  // Shrinks into the ground at the end of its reach.
  float far0 = distance(cameraPosition, aA.xyz);
  float grow = 1.0 - smoothstep(aC.z * 0.84, aC.z, far0);
  // Gives way to the ball, the feet beside it and the eye behind it.
  vec2 off = aA.xz - uGive.xy, run = uGive.zw - uGive.xy;
  off -= run * clamp(dot(off, run) / max(dot(run, run), 1e-4), 0.0, 1.0);
  grow *= smoothstep(0.55, 1.0, length(off) - 0.4 * aB.x);
  vec3 q = position * vec3(aB.x, aB.y, aB.x) * grow;
  q.xz = yaw * q.xz;
  float up = max(q.y, 0.0);
  q.y += dot(q.xz, aB.zw) * aB4SLOPE;
  float wind = length(uWind.xz), gust = gustAt(aA.xz + q.xz);
  vec2 wd = uWind.xz / max(wind, 0.1);
  float ph = aFlora.z * 40.0 + aC.w * 40.0;
  float bend = aFlora.y * up * (0.035 * wind * gust + 0.03 * sin(uTime * (2.6 + aC.w) + ph) * min(wind * 0.4, 1.0));
  q.xz += wd * bend + vec2(-wd.y, wd.x) * bend * 0.4 * sin(uTime * 3.3 + ph);
  plantP = aA.xyz + q;
  plantN = vec3(normal);
  plantN.xz = yaw * plantN.xz;
  plantN = normalize(plantN + vec3(-aB.z, 0.0, -aB.w) * aB4SLOPE);
#ifdef HERB
  vec4 cell = uCell[int(aC.x + 0.5)];
  // Pictures are turned over at random.
  vUvT = cell.xy + vec2(aC.w > 0.5 ? 1.0 - uv.x : uv.x, uv.y) * cell.zw;
  vFade = 1.0;
#else
  vUvT = uv;
  vFade = aC.x;
#endif
`;
const LIGHT = /* glsl */ `
  vec3 light = textureLod(uLightMap, aA.xz / uHoleSize + 0.5, 0.0).rgb;
  vPlant = vec4(aFlora.x, light.r, light.g, 0.75 * (1.0 - aFlora.w));
  float r1 = fract(aC.y * 7.13), r2 = fract(aC.y * 31.7);
  vTint = mix(vec3(0.92, 0.98, 0.98), vec3(1.10, 1.03, 0.92), r1) * (0.86 + 0.28 * r2);
#ifdef PALE
  // The picture of a whole sagebrush holds its own shade, on two flat cards: over straw it stood there as a black dome.
  // It is a round bush, lit from above like the ground, and as pale as the sprigs it takes over from.
  if (uv.x > 0.656 && uv.y < 0.376) {
    vTint *= vec3(2.0, 2.15, 2.2);
    vPlant.x = mix(1.0, 0.6, uv.y / 0.376);
    plantN = normalize(plantN * 0.4 + vec3(0.0, 1.0, 0.0));
  }
#endif
  plantSky();
`;
const slope = (k: number) => (s: string) => s.replaceAll('aB4SLOPE', k.toFixed(2));

const LEAF_HEAD = /* glsl */ `
varying vec2 vUvT;
varying float vFade;
uniform sampler2D uPlants;
uniform float uPlantSize;
uniform float uFill; // keeps thin sprigs from fading out with distance
#ifdef SEDGE
uniform float uCured;
#endif
`;
const LEAF = /* glsl */ `
  if (vFade < 1.0 && dithered(vFade)) discard;
  vec4 tx = texture2D(uPlants, vUvT);
  vec2 dx = dFdx(vUvT), dy = dFdy(vUvT);
  float lod = max(0.5 * log2(max(dot(dx, dx), dot(dy, dy)) * uPlantSize * uPlantSize), 0.0);
  diffuseColor = vec4(tx.rgb * tx.rgb * vTint, tx.a * (1.0 + uFill * lod));
#ifdef SEDGE
  // The first picture of the atlas turns with the grass around it.
  if (vUvT.x < 0.25) {
    vec3 c = diffuseColor.rgb;
    diffuseColor.rgb = mix(c * vec3(0.72, 0.84, 0.60), dot(c, vec3(0.2126, 0.7152, 0.0722)) * vec3(1.75, 1.2, 0.56), uCured);
  }
#endif
`;

const STONE_HEAD = /* glsl */ `
varying vec2 vUvT;
varying float vFade;
uniform sampler2D uStone;
#ifdef STONE_NORMALS
uniform sampler2D uStoneN;
#endif
`;
const STONE = /* glsl */ `
  if (vFade < 1.0 && dithered(vFade)) discard;
  diffuseColor = vec4(texture2D(uStone, vUvT).rgb * vTint, 1.0);
  // Dust and lichen settle on top; soil clings to the foot.
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.20, 0.185, 0.145), smoothstep(0.55, 0.95, plantNormal.y) * 0.35);
#ifdef STONE_NORMALS
  vec3 e1 = dFdx(vRay), e2 = dFdy(vRay);
  vec2 dx = dFdx(vUvT), dy = dFdy(vUvT);
  vec3 r1 = cross(e2, plantNormal), r2 = cross(plantNormal, e1);
  float det = dot(e1, r1);
  vec3 T = (dx.x * r1 + dy.x * r2) * sign(det), B = (dx.y * r1 + dy.y * r2) * sign(det);
  float k = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
  vec2 nt = texture2D(uStoneN, vUvT).xy * 2.0 - 1.0;
  plantNormal = normalize(plantNormal + (T * nt.x + B * nt.y) * k * 0.9);
#endif
`;

/** A picture that lies on the ground, four times as long as wide. */
function litterGeometry(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(2.4, 0.6).rotateX(-Math.PI / 2).translate(0, 0.012, 0);
  const n = g.getAttribute('position').count;
  const open = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) open[i * 4] = 1;
  return g.setAttribute('aFlora', new THREE.BufferAttribute(open, 4));
}

interface Cell {
  box: THREE.Box3;
  items: Float32Array[];
  used: number;
}

/** Keeps the chunks around the camera and deals their contents out to one Swarm per mesh. */
/**
 * Where bushes and flowers sink into the ground: from a ball that lies among them (x, y) to a place between it and the eye
 * (z, w), or nowhere while it flies.
 */
export function lane(
  ball: THREE.Vector3 | null,
  eye: THREE.Vector3,
  ground: Pick<Hole['ground'], 'height'>,
  out: THREE.Vector4,
): THREE.Vector4 {
  if (!ball || ball.y - ground.height(ball.x, ball.z) > 2) return out.setScalar(1e5);
  const [dx, dz] = [eye.x - ball.x, eye.z - ball.z];
  const share = Math.min(1.7 / Math.max(Math.hypot(dx, dz), 1e-3), 0.6);
  return out.set(ball.x, ball.z, ball.x + dx * share, ball.z + dz * share);
}

export class Items {
  readonly object = new THREE.Group();
  readonly textureBytes: number;
  readonly r: Reach;
  /** See `lane`. */
  private readonly give = new THREE.Vector4();
  private readonly q: Quality;
  private readonly scatter: Scatter;
  private readonly hole: Hole;
  /** Plants that show further than the usual flowers do. */
  private readonly tall: boolean;
  private readonly cells = new Map<number, Cell>();
  private readonly full: Swarm[];
  private readonly light: Swarm[];
  private readonly cast: Swarm[];
  private readonly card: Swarm;
  private readonly materials: THREE.Material[];
  private readonly owned: { dispose(): void }[];
  private readonly lit = new THREE.Vector3(NaN);
  private readonly last = new THREE.Vector3(NaN);
  private tick = 0;
  private todo = false;

  private constructor(
    w: World,
    scatter: Scatter,
    tall: boolean,
    geo: Map<string, THREE.BufferGeometry>,
    atlas: THREE.WebGLRenderTarget,
    stone: THREE.Texture,
    stoneN: THREE.Texture | null,
    places: THREE.WebGLRenderTarget | null,
  ) {
    const q = (this.q = w.quality);
    this.hole = w.hole!;
    this.r = scatter.r;
    this.scatter = scatter;
    this.tall = tall;
    const pixels = (t: THREE.Texture | null) =>
      t
        ? Math.round(
            ((t.image as { width: number }).width * (t.image as { height: number }).height * 4 * 4) / 3,
          )
        : 0;
    this.textureBytes = bytes(atlas) + pixels(stone) + pixels(stoneN) + (places ? bytes(places) : 0);
    // Litter lies along the slope, bushes stand up from it, stones do a little of both.
    const flat = slope(1);
    const upright = slope(0.45);
    const uGive = { value: this.give };
    this.giveWay(null, w.camera.position);
    const leaf = {
      uGive,
      uPlants: { value: atlas.texture },
      uPlantSize: { value: atlas.width },
      uCell: {
        value: pictures(
          HERB_LIST.map((k) => HERBS[k]),
          1024,
          1024,
        ),
      },
    };
    const rock = { uGive, uStone: { value: stone }, uStoneN: { value: stoneN } };
    const msaa = q.msaa > 0;
    const plant = (
      key: string,
      define: string,
      lie: (s: string) => string,
      fill: number,
      own: Record<string, THREE.IUniform> = {},
    ) =>
      plantMaterial({
        key,
        uniforms: { ...leaf, uFill: { value: fill }, ...own },
        vertexHead: define + VERTEX_HEAD,
        vertex: lie(VERTEX) + LIGHT,
        fragmentHead: define + LEAF_HEAD,
        fragment: LEAF,
        alphaTest: 0.42,
        msaa,
        live: true,
      });
    const cured = !!w.hole!.json.plants?.cured;
    const bush = plant(cured ? 'sagebrush' : 'bush', cured ? '#define PALE\n' : '', upright, 0.12);
    const herb = plant('herb', `#define HERB ${HERB_LIST.length}\n`, upright, 0.05);
    const lying = plant('litter', '', flat, 0.15);
    const place = places
      ? plant('place', `#define SEDGE\n#define HERB ${PLACE_LIST.length}\n`, upright, 0.05, {
          uPlants: { value: places.texture },
          uPlantSize: { value: places.width },
          uCell: {
            value: pictures(
              PLACE_LIST.map((k) => PLACE_HERBS[k]),
              ...PLACE_ATLAS,
            ),
          },
          uCured: { value: w.hole!.json.plants?.cured ?? 0 },
        })
      : herb;
    const fallen = places
      ? plant('leaves', '#define HERB 1\n', flat, 0.2, {
          uPlants: { value: places.texture },
          uPlantSize: { value: places.width },
          uCell: { value: pictures([LEAF_LITTER], ...PLACE_ATLAS) },
        })
      : lying;
    geo.set('leaves_lod0', litterGeometry());
    const rocks = plantMaterial({
      key: `stone:${!!stoneN}`,
      uniforms: rock,
      vertexHead: VERTEX_HEAD,
      vertex: upright(VERTEX) + LIGHT,
      fragmentHead: (stoneN ? '#define STONE_NORMALS\n' : '') + STONE_HEAD,
      fragment: STONE,
      live: true,
      side: THREE.FrontSide,
    });
    const leafDepth = plantDepth({
      key: 'bush',
      uniforms: { ...shared, ...leaf },
      vertexHead: VERTEX_HEAD,
      vertex: upright(VERTEX),
      cutHead: 'varying vec2 vUvT; uniform sampler2D uPlants;',
      cut: 'if (texture2D(uPlants, vUvT).a < 0.35) discard;',
    });
    const solid = (key: string, lie: (s: string) => string) =>
      plantDepth({
        key,
        uniforms: { ...shared, ...rock },
        vertexHead: VERTEX_HEAD,
        vertex: lie(VERTEX),
        cutHead: '',
        cut: '',
      });
    const [rockDepth, logDepth] = [solid('stone', upright), solid('log', flat)];
    const mats: Record<Kind, THREE.Material> = {
      sage_0: bush,
      sage_1: bush,
      rock_0: rocks,
      rock_1: rocks,
      log_0: lying,
      log_1: lying,
      herb,
      needles: lying,
      sticks: lying,
      cone: lying,
      place,
      leaves: fallen,
    };
    const swarm = (name: string, m: THREE.Material, room: number) => {
      const s = new Swarm(geo.get(name)!, m, room);
      s.mesh.receiveShadow = true;
      this.object.add(s.mesh);
      return s;
    };
    this.full = KINDS.map((k) => swarm(k === 'place' ? 'herb_lod0' : `${k}_lod0`, mats[k], 128));
    this.light = KINDS.slice(0, FAR_KINDS).map((k) => swarm(`${k}_lod1`, mats[k], 128));
    this.cast = KINDS.slice(0, FAR_KINDS).map((k, i) =>
      swarm(`${k}_lod1`, mats[k], 128).shadowOnly(i < 2 ? leafDepth : i < 4 ? rockDepth : logDepth),
    );
    this.card = swarm('sage_far_lod0', bush, 512);
    this.materials = [bush, herb, place, fallen, lying, rocks, leafDepth, rockDepth, logDepth];
    this.owned = [atlas, stone, ...[stoneN, places].filter((t) => t !== null)];
  }

  static async load(w: World, ground: Ground): Promise<Items> {
    const q = w.quality;
    const { atlas: size } = REACH[q.tier];
    const cutout = (name: string, high = size) =>
      cutoutTexture(
        w.renderer,
        `${name}-color`,
        `${name}-alpha`,
        size,
        Math.min(q.anisotropy, 4),
        THREE.ClampToEdgeWrapping,
        high,
      );
    const scatter = new Scatter(ground, q.tier);
    const [g, atlas, stone, stoneN, places] = await Promise.all([
      loadModel('flora-ground'),
      cutout('flora-ground'),
      rawTexture('flora-rock-color', true),
      q.tier === 'low' ? null : rawTexture('flora-rock-normal', false),
      ground.meadow || scatter.fall ? cutout('flora-herbs', size / 2) : null,
    ]);
    const geo = new Map<string, THREE.BufferGeometry>();
    g.scene.traverse(
      (o) =>
        void (
          /_lod\d$/.test(o.name) &&
          (o as THREE.Mesh).isMesh &&
          geo.set(o.name, plantGeometry(o as THREE.Mesh))
        ),
    );
    return new Items(w, scatter, !!ground.meadow, geo, atlas, stone, stoneN, places);
  }

  /** The chunk at (cx, cz), scattered now if there is time for it. */
  private cell(cx: number, cz: number, far: boolean, end: number): Cell | null {
    const key = ((cz + 512) * 1024 + cx + 512) * 2 + (far ? 1 : 0);
    let c = this.cells.get(key);
    if (!c) {
      if (performance.now() > end) {
        this.todo = true;
        return null;
      }
      const items = this.scatter.chunk(cx, cz, far);
      const box = new THREE.Box3();
      for (const v of items) {
        for (let o = 0; o < v.length; o += STRIDE) {
          const r = v[o + 4]! * 0.8;
          box.expandByPoint(P.set(v[o]! - r, v[o + 1]! - 0.2, v[o + 2]! - r));
          box.expandByPoint(P.set(v[o]! + r, v[o + 1]! + v[o + 5]! * 1.3, v[o + 2]! + r));
        }
      }
      this.cells.set(key, (c = { box, items, used: 0 }));
    }
    c.used = this.tick;
    return c;
  }

  update(p: THREE.Vector3, f: THREE.Frustum, focus: THREE.Vector3, turned: boolean): void {
    const dx = focus.x - this.lit.x;
    const dz = focus.z - this.lit.z;
    if (!(dx * dx + dz * dz < 4)) {
      this.lit.copy(focus);
      this.shadows(focus);
    }
    if (!turned && !this.todo) return;
    this.todo = false;
    // The first look fills everything, a cut to another place most of it; else only what fits beside a frame.
    const cut = this.last.distanceTo(p) > CHUNK;
    const end = this.tick++ ? performance.now() + (cut ? 40 : 3) : Infinity;
    this.last.copy(p);
    const all = [...this.full, ...this.light, this.card];
    for (const s of all) s.begin();
    this.deal(p, f, true, this.r.far, end);
    this.deal(p, f, false, this.r.herbs * (this.tall ? 1.5 : 1), end);
    for (const s of all) s.end();
    if (this.cells.size > 1600)
      for (const [k, c] of this.cells) if (c.used < this.tick - 600) this.cells.delete(k);
  }

  giveWay(ball: THREE.Vector3 | null, eye: THREE.Vector3): THREE.Vector4 {
    return lane(ball, eye, this.hole.ground, this.give);
  }

  private deal(p: THREE.Vector3, f: THREE.Frustum, far: boolean, reach: number, end: number): void {
    const n = Math.ceil(reach / CHUNK);
    const [ci, cj] = [Math.floor(p.x / CHUNK), Math.floor(p.z / CHUNK)];
    const half = this.hole.n / 2;
    // Ring by ring outward, so that what is near is scattered first and drawn first.
    for (let r = 0; r <= n; r++) {
      for (let j = -r; j <= r; j++) {
        for (let i = -r; i <= r; i += Math.abs(j) === r || r === 0 ? 1 : 2 * r) {
          const x = (ci + i) * CHUNK;
          const z = (cj + j) * CHUNK;
          if (x + CHUNK < -half || z + CHUNK < -half || x > half || z > half) continue;
          const ox = Math.max(x - p.x, p.x - x - CHUNK, 0);
          const oz = Math.max(z - p.z, p.z - z - CHUNK, 0);
          if (ox * ox + oz * oz > reach * reach) continue;
          // A cheap test first: most chunks are behind the camera.
          BOX.min.set(x - 1, this.hole.ground.min - 1, z - 1);
          BOX.max.set(x + CHUNK + 1, this.hole.ground.max + 3, z + CHUNK + 1);
          if (!f.intersectsBox(BOX)) continue;
          const c = this.cell(ci + i, cj + j, far, end);
          if (!c || c.box.isEmpty() || !f.intersectsBox(c.box)) continue;
          this.share(c, p);
        }
      }
    }
  }

  private share(c: Cell, p: THREE.Vector3): void {
    const { mid, card } = this.r;
    const near = c.box.distanceToPoint(p);
    c.items.forEach((v, k) => {
      if (k < 2 && near > card) {
        this.card.append(v, 0, v.length / STRIDE);
        return;
      }
      for (let i = 0, o = 0; o < v.length; i++, o += STRIDE) {
        const d = Math.hypot(v[o]! - p.x, v[o + 1]! - p.y, v[o + 2]! - p.z);
        if (d > v[o + 10]!) continue;
        if (k >= FAR_KINDS) {
          this.full[k]!.push(v, i);
          continue;
        }
        // Two levels share the pixels of an item while one takes over from the other.
        const m0 = mid * (k < 2 ? 1 : 0.6 + v[o + 4]! * 1.5);
        const a = THREE.MathUtils.clamp((d - m0 * 0.86) / (m0 * 0.14), 0, 1);
        const b = k < 2 ? THREE.MathUtils.clamp((d - card * 0.86) / (card * 0.14), 0, 1) : 0;
        if (a < 1) this.fade(this.full[k]!, v, i, 1 - a);
        if (a > 0 && b < 1) this.fade(this.light[k]!, v, i, a < 1 ? Math.min(a - 1, -1e-3) : 1 - b);
        if (b > 0) this.fade(this.card, v, i, b < 1 ? Math.min(b - 1, -1e-3) : 1);
      }
    });
  }

  private fade(s: Swarm, v: Float32Array, i: number, f: number): void {
    s.data[s.push(v, i) + 8] = f;
  }

  /** Bushes and stones near the player throw shadows. */
  private shadows(at: THREE.Vector3): void {
    for (const s of this.cast) s.begin();
    const reach = Math.min(this.r.shadow, this.q.shadowRadius);
    const n = Math.ceil(reach / CHUNK);
    const [ci, cj] = [Math.floor(at.x / CHUNK), Math.floor(at.z / CHUNK)];
    for (let j = -n; j <= n; j++) {
      for (let i = -n; i <= n; i++) {
        const c = this.cell(ci + i, cj + j, true, Infinity);
        for (let k = 0; k < FAR_KINDS; k++) {
          const v = c!.items[k]!;
          for (let a = 0, o = 0; o < v.length; a++, o += STRIDE)
            if (Math.hypot(v[o]! - at.x, v[o + 2]! - at.z) < reach) this.cast[k]!.push(v, a);
        }
      }
    }
    for (const s of this.cast) s.end();
  }

  dispose(): void {
    for (const s of [...this.full, ...this.light, ...this.cast, this.card]) s.dispose();
    this.materials.forEach((m) => m.dispose());
    this.owned.forEach((t) => t.dispose());
    this.cells.clear();
  }
}
const P = new THREE.Vector3();
const BOX = new THREE.Box3();
