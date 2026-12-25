import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';
import { heading } from '../course/hole.ts';
import type { Heightfield } from '../course/heightfield.ts';
import { interleave } from '../course/planes.ts';
import type { XZ } from '../course/types.ts';
import { sunWithBuildings } from './built-shade.ts';
import { MARSH, moisture } from './marsh.ts';
import { CURED } from './meadow.ts';
import { RIM } from './rim.ts';
import type { Quality, Tier } from './quality.ts';
import {
  RING_WOOD,
  ROCK_HEAD,
  ROCK_HOLE,
  ROCK_OVER,
  ROCK_RING,
  ROCK_TYPE,
  SNOW_RING,
  rockUniforms,
} from './rock.ts';
import type { RockSheets } from './rock-sheets.ts';
import { Talus } from './talus.ts';
import { covered, type Sector } from './sector.ts';
import { attach, shared } from './shared.ts';
import { WATER_HEAD, WATER_OUT, waterLook, type WaterLook } from './water.ts';

/** Grid with a skirt: position.xz in 0-1, position.y = 1 on the skirt's lower edge. */
function chunkGeometry(cells: number): THREE.BufferGeometry {
  const n = cells + 1;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) pos.push(i / cells, 0, j / cells);
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * n + i;
      idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  }
  const edge = (at: (k: number) => number, flip: boolean) => {
    const base = pos.length / 3;
    for (let k = 0; k < n; k++) {
      const v = at(k) * 3;
      pos.push(pos[v]!, 1, pos[v + 2]!);
    }
    for (let k = 0; k < cells; k++) {
      const [a, b, c, d] = [at(k), at(k + 1), base + k, base + k + 1];
      if (flip) idx.push(a, b, c, b, d, c);
      else idx.push(a, c, b, b, c, d);
    }
  };
  edge((k) => k, true);
  edge((k) => (n - 1) * n + k, false);
  edge((k) => k * n, false);
  edge((k) => k * n + n - 1, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

export interface LayerOptions {
  field: Heightfield;
  chunk: number;
  /** Half width of the square in the middle that a finer layer covers. */
  hole: number;
  /** Chunks something else is drawn for, by their low corner. */
  skip?: (x: number, z: number) => boolean;
  /** Middle of the field, if not that of the hole. */
  at?: XZ;
  /** Cells per chunk side for each LOD, finest first, and the distance (metres) each reaches. */
  lods: { cells: number; reach: number }[];
  skirt: number;
  material: THREE.Material;
}

/** Metres that a mesh of every `JUMP`th post may be off the ground before a chunk counts as crossed by a cliff. */
const OFF = 3;
const JUMP = 4;
/** A chunk with a cliff in it is drawn as if it were this much nearer, or the brink becomes a row of teeth. */
const CLIFF = 0.5;

/** How far a coarse mesh is off the ground at most, on the square of `c` cells from post (i0, j0). */
export function meshError(f: Pick<Heightfield, 'post'>, i0: number, j0: number, c: number): number {
  let most = 0;
  for (let j = 0; j < c; j += JUMP)
    for (let i = 0; i < c; i += JUMP) {
      const at = (u: number, v: number) => f.post(i0 + i + u, j0 + j + v);
      // The middle lies on the diagonal of the cell: see chunkGeometry.
      most = Math.max(most, Math.abs(at(JUMP / 2, JUMP / 2) - (at(JUMP, 0) + at(0, JUMP)) / 2));
    }
  return most;
}

/** A square height field drawn as instanced chunks: one draw call per level of detail. */
export class TerrainLayer {
  readonly group = new THREE.Group();
  private readonly meshes: THREE.Mesh[] = [];
  private readonly attrs: THREE.InstancedBufferAttribute[] = [];
  private readonly chunks: { x: number; z: number; box: THREE.Box3; near: number }[] = [];
  private readonly o: LayerOptions;

  constructor(o: LayerOptions) {
    this.o = o;
    const f = o.field;
    const half = f.size / 2;
    const c = Math.round(o.chunk / f.cell);
    const [cx, cz] = o.at ?? [0, 0];
    for (let z = cz - half; z < cz + half - 1; z += o.chunk) {
      for (let x = cx - half; x < cx + half - 1; x += o.chunk) {
        if (x >= -o.hole && x < o.hole && z >= -o.hole && z < o.hole) continue;
        if (o.skip?.(x, z)) continue;
        let lo = Infinity;
        let hi = -Infinity;
        const i0 = Math.round((x - cx + half) / f.cell);
        const j0 = Math.round((z - cz + half) / f.cell);
        for (let j = 0; j <= c; j += 2) {
          for (let i = 0; i <= c; i += 2) {
            const h = f.post(i0 + i, j0 + j);
            if (h < lo) lo = h;
            if (h > hi) hi = h;
          }
        }
        this.chunks.push({
          x,
          z,
          near: f.cell <= 1 && meshError(f, i0, j0, c) > OFF ? CLIFF : 1,
          box: new THREE.Box3(
            new THREE.Vector3(x, lo - 1, z),
            new THREE.Vector3(x + o.chunk, hi + 1, z + o.chunk),
          ),
        });
      }
    }
    for (const l of o.lods) {
      const g = new THREE.InstancedBufferGeometry();
      const src = chunkGeometry(l.cells);
      g.setAttribute('position', src.getAttribute('position'));
      g.setIndex(src.getIndex());
      const a = new THREE.InstancedBufferAttribute(new Float32Array(this.chunks.length * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('aChunk', a);
      const m = new THREE.Mesh(g, o.material);
      m.frustumCulled = false;
      m.receiveShadow = true;
      this.attrs.push(a);
      this.meshes.push(m);
      this.group.add(m);
    }
  }

  update(cam: THREE.Camera, frustum: THREE.Frustum, detail: number): void {
    const n = this.meshes.map(() => 0);
    const p = cam.position;
    for (const c of this.chunks) {
      if (!frustum.intersectsBox(c.box)) continue;
      const d = c.box.distanceToPoint(p) * c.near;
      let l = this.o.lods.findIndex((q) => d < q.reach * detail);
      if (l < 0) l = this.o.lods.length - 1;
      this.attrs[l]!.setXYZW(n[l]!++, c.x, c.z, this.o.chunk, this.o.chunk / this.o.lods[l]!.cells);
    }
    this.meshes.forEach((m, i) => {
      (m.geometry as THREE.InstancedBufferGeometry).instanceCount = n[i]!;
      m.visible = n[i]! > 0;
      this.attrs[i]!.needsUpdate = true;
    });
  }

  dispose(): void {
    this.meshes.forEach((m) => m.geometry.dispose());
    this.o.material.dispose();
  }
}

export function heightTexture(f: Heightfield): THREE.DataTexture {
  const t = new THREE.DataTexture(
    f.data as Float32Array<ArrayBuffer>,
    f.n,
    f.n,
    THREE.RedFormat,
    THREE.FloatType,
  );
  t.needsUpdate = true;
  return t;
}

/** Half-float normals (x, z): 8 bits would band on a putting green in low sun. */
export function normalTexture(f: Heightfield, anisotropy: number): THREE.DataTexture {
  const n = f.n;
  const out = new Uint16Array(n * n * 2);
  const toHalf = THREE.DataUtils.toHalfFloat;
  const h = f.data;
  const k = 1 / (2 * f.cell);
  for (let j = 0, i = 0; j < n; j++) {
    const up = j ? -n : 0;
    const dn = j < n - 1 ? n : 0;
    for (let c = 0; c < n; c++, i++) {
      const gx = (h[i + (c < n - 1 ? 1 : 0)]! - h[i - (c ? 1 : 0)]!) * k;
      const gz = (h[i + dn]! - h[i + up]!) * k;
      const s = 1 / Math.sqrt(1 + gx * gx + gz * gz);
      out[i * 2] = toHalf(-gx * s);
      out[i * 2 + 1] = toHalf(-gz * s);
    }
  }
  const t = new THREE.DataTexture(out, n, n, THREE.RGFormat, THREE.HalfFloatType);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

export function planesTexture(p: Uint8Array[], n: number, mips = true): THREE.DataTexture {
  const t = new THREE.DataTexture(interleave(p), n, n, THREE.RGBAFormat);
  t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = mips;
  t.needsUpdate = true;
  return t;
}

/** Order of the layers in the ground detail arrays; tools/textures/ground.py packs them this way. */
export const DETAIL = ['turf', 'grass', 'dry', 'litter', 'sinter', 'rock', 'sand', 'gravel'] as const;

export interface GroundTextures {
  /**
   * A layer for each kind, RGB: albedo divided by its mean and halved, A: height. Then again one for each, RG: normal xy,
   * B: roughness, A: occlusion. In one texture, because many phones bind no more than sixteen.
   */
  sheets: THREE.DataArrayTexture;
}

/** Linear albedo of each cut, for turf at 2,000 m in September: olive, not emerald. Grass blades take the same tones. */
export const TURF = {
  green: [0.102, 0.14, 0.056],
  fairway: [0.088, 0.12, 0.048],
  /** What fairway and tee turn to where they are thirsty. */
  fairwayDry: [0.128, 0.124, 0.067],
  firstCut: [0.072, 0.092, 0.041],
  rough: [0.068, 0.083, 0.037],
  roughDry: [0.108, 0.1, 0.054],
} as const;
/** What the day of the year ("07-20") does to the turf: in early summer it is greener and less thirsty than the tones above. */
export function season(date: string): { tint: [number, number, number]; thirst: number } {
  const s = Math.min(1, Math.max(0, (Number(date.slice(0, 2)) + Number(date.slice(3)) / 31 - 7.8) / 1.4));
  return { tint: [0.86 + 0.14 * s, 1, 0.93 + 0.07 * s], thirst: 0.35 + 0.65 * s };
}
const glsl = (c: readonly number[]) => `vec3(${c.join(', ')})`;

/** Near and far plane of the projection the distant rings use, see Eye in world.ts. */
const FAR_NEAR = 700;
const FAR_FAR = 130000;

const VERTEX_HEAD = /* glsl */ `
#include <common>
attribute vec4 aChunk;
uniform highp sampler2D uHeight;
uniform vec3 uField; // posts per side, side in metres, skirt depth
uniform vec2 uAt; // its middle
varying vec2 vXZ;
float postAt(ivec2 p) { return texelFetch(uHeight, clamp(p, ivec2(0), ivec2(int(uField.x) - 1)), 0).r; }
vec4 crw(float t) {
  float t2 = t * t, t3 = t2 * t;
  return vec4(-0.5 * t3 + t2 - 0.5 * t, 1.5 * t3 - 2.5 * t2 + 1.0, -1.5 * t3 + 2.0 * t2 + 0.5 * t, 0.5 * t3 - 0.5 * t2);
}
float groundAt(vec2 xz, float spacing) {
  vec2 u = ((xz - uAt) / uField.y + 0.5) * (uField.x - 1.0);
  ivec2 i = ivec2(floor(u + 1e-4));
  vec2 f = max(u - vec2(i), 0.0);
  if (f.x < 1e-3 && f.y < 1e-3) return postAt(i);
  // Between posts: the same Catmull-Rom patch the physics rolls on.
  vec4 a = crw(f.x), b = crw(f.y);
  float y = 0.0;
  for (int r = 0; r < 4; r++) {
    vec4 h = vec4(postAt(i + ivec2(-1, r - 1)), postAt(i + ivec2(0, r - 1)), postAt(i + ivec2(1, r - 1)), postAt(i + ivec2(2, r - 1)));
    y += dot(h, a) * b[r];
  }
  return y;
}
`;

const TAR = /* glsl */ `
#ifdef ASPHALT
float isTar(vec3 c) {
  float top = max(c.r, max(c.g, c.b)), grey = (top - min(c.r, min(c.g, c.b))) / max(top, 1e-3);
  return smoothstep(0.24, 0.12, grey) * smoothstep(0.06, 0.09, top) * smoothstep(0.32, 0.24, top);
}
#endif
`;

const FRAGMENT_HEAD = /* glsl */ `
#include <common>
precision highp sampler2DArray;
varying vec2 vXZ;
uniform sampler2D uPhoto;
uniform sampler2D uNormals;
uniform vec3 uField;
uniform vec2 uAt;
uniform vec4 uGrade; // gain, saturation, gamma, detail strength
#ifdef HOLE
uniform sampler2D uMasks;
uniform sampler2D uCover;
uniform sampler2DArray uDetail; // Colour of each kind of ground, then the surface of each.
#define SURFACES ${DETAIL.length}.0
uniform vec3 uMow; // direction of play (x, z), stripe width
uniform vec3 uTurfTone;
uniform float uThirst;
uniform vec3 uSand;
#else
uniform sampler2D uRingLight, uRingWater;
uniform vec3 uRing; // which ring this is: one of 4 km, 32 km, 131 km
#ifdef SNOW
uniform float uSnow;
#endif
#endif
uniform vec3 uWind;
float hash12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { return vnoise(p) * 0.55 + vnoise(p * 2.13 + 7.1) * 0.28 + vnoise(p * 4.7 + 3.3) * 0.17; }
${CURED}${TAR}${MARSH}${RIM}
/** The photo gains colour in the grade, but not where it is green already: meadows turn to emerald. */
float chroma(vec3 c) { return mix(uGrade.y, uGrade.y * 0.64, smoothstep(0.10, 0.36, 1.0 - max(c.r, c.b) / max(c.g, 1e-3))); }
#ifdef HOLE
/**
 * Mown turf close by: SLICES cuts through the height of the blades, met one after the other along the line of sight,
 * so that blades stand up, hide each other and show their dark feet. RGB: brightness around 1; A: how high up the eye stops.
 */
vec4 bladesAt(vec2 p, vec2 run, vec2 across, float tall, float tile) {
  vec3 c = vec3(0.0);
  float left = 1.0, stop = 0.0;
  // Each cut stands for its share of the height: smeared along the line of sight by as much, blades become strokes.
  vec2 along = run * tall * 0.75 / float(SLICES) / tile;
  for (int k = 0; k < SLICES; k++) {
    float t = 1.0 - (float(k) + 0.5) / float(SLICES), h = 0.75 * t;
    vec4 d = textureGrad(uDetail, vec3((p - run * tall * h) / tile, 0.0), across / tile, along);
    float a = k == SLICES - 1 ? 1.0 : smoothstep(h - 0.1, h + 0.1, (d.a - 0.13) * 2.0);
    c += left * a * d.rgb * (0.8 + 1.8 * t);
    stop += left * a * t;
    left *= 1.0 - a;
    if (left < 0.04) break;
  }
  return vec4(c * SLICE_GAIN, stop);
}
/** Detail seen from the side, along x and along z. Most faces look one way or the other: only the axis in use is read. */
void sideways(vec2 u, vec2 v, float tile, float layer, float kx, out vec4 c, out vec4 nx, out vec4 nz) {
  vec2 ux = dFdx(u) / tile, uy = dFdy(u) / tile, vx = dFdx(v) / tile, vy = dFdy(v) / tile;
  vec4 cx = vec4(0.5), cz = vec4(0.5);
  nx = nz = vec4(0.5, 0.5, 0.9, 1.0);
  if (kx > 0.0) { cx = textureGrad(uDetail, vec3(u / tile, layer), ux, uy); nx = textureGrad(uDetail, vec3(u / tile, layer + SURFACES), ux, uy); }
  if (kx < 1.0) { cz = textureGrad(uDetail, vec3(v / tile, layer), vx, vy); nz = textureGrad(uDetail, vec3(v / tile, layer + SURFACES), vx, vy); }
  c = mix(cz, cx, kx);
}
#endif
`;

const HOLE_COLOR = /* glsl */ `
  vec2 fuv = (vXZ - uAt) / uField.y + 0.5;
  vec3 ray0 = vRay;
  float dist = length(ray0);
  vec2 nt = texture2D(uNormals, (fuv * (uField.x - 1.0) + 0.5) / uField.x).rg;
  vec3 groundN = vec3(nt.x, sqrt(max(1.0 - dot(nt, nt), 0.0)), nt.y);
  vec3 photo = texture2D(uPhoto, vec2(fuv.x, 1.0 - fuv.y)).rgb;
  float tar = 0.0;
#ifdef ASPHALT
  // tools/geo/pave.py lays asphalt in a grey that no soil has: it keeps that grey among straw-coloured ground.
  tar = isTar(photo);
#endif
  photo = pow(photo, vec3(uGrade.z)) * uGrade.x;
  vec4 sd = (texture2D(uMasks, fuv) * 255.0 - 128.0) / 16.0;
  vec4 cov = texture2D(uCover, fuv), baked = texture2D(uLightMap, fuv);
  float hand = fbm(vXZ * 2.7);
#ifdef MARSH
  // Sedge stands on tussocks: they break up the rim of the standing water, and grass is all that grows there.
  float wet = baked.a, sodden = smoothstep(0.08, 0.35, wet);
  baked.b += (0.5 - hand) * 1.3 * sodden * baked.b * (1.0 - baked.b) * 2.0;
  cov = mix(cov, vec4(0.0, 1.0, 0.0, 0.0), sodden);
#endif
  float waterM = smoothstep(0.35, 0.65, baked.b);
  photo = max(mix(vec3(dot(photo, vec3(0.2126, 0.7152, 0.0722))), photo, mix(chroma(photo), uGrade.y, max(cov.b, waterM))), 0.0);
#ifdef ASPHALT
  photo = mix(photo, vec3(dot(photo, vec3(0.2126, 0.7152, 0.0722))), 0.85 * tar);
#endif
  photo = cured(photo, (1.0 - cov.b) * (1.0 - 0.9 * cov.r) * (1.0 - 0.6 * cov.a) * (1.0 - waterM) * (1.0 - tar));

  // Jitter mask edges by a hand's width so mown lines are crisp but not vector-perfect.
  float jit = (hand - 0.5) * 0.35;
  float wide = max(fwidth(sd.r), 0.02);
  float fair = smoothstep(-0.12 - wide, 0.12 + wide, sd.r + jit * 0.5);
  float cut1 = smoothstep(-3.1, -2.7, sd.r + jit);
#ifdef RAGGED
  cut1 = smoothstep(-3.5, -2.3, sd.r + jit + cutAt(vXZ));
#endif
  float green = smoothstep(-0.05 - wide, 0.05 + wide, sd.g);
  float fringe = smoothstep(-1.3, -1.1, sd.g + jit * 0.4);
  float sandM = smoothstep(-0.06 - wide, 0.06 + wide, sd.b + jit * 0.7) * (1.0 - green);
  float teeM = smoothstep(-0.05 - wide, 0.05 + wide, sd.a);
  float thermal = cov.b;
  float bays = 0.0;
#ifdef RAGGED
  bays = rimAt(vXZ);
#endif
  float rough = max(smoothstep(-7.6, -3.2, sd.r + jit * 3.0 + bays), smoothstep(-7.6, -2.5, sd.g + jit * 3.0 + bays));
#ifdef RAGGED
  rough *= rimEnd(max(sd.r, sd.g));
#endif
  // Tees sit in rough too, not on bare ground.
  rough = max(rough, smoothstep(-6.5, -2.5, sd.a + jit * 5.0) * 0.9);
  float crust = smoothstep(0.3, 0.6, thermal);
  rough *= 1.0 - crust;
  float mown = max(max(fair, green), max(max(teeM, fringe), cut1));

  // Turf colour: each cut has its own tone, all of them tied to the light of the photo around them.
  vec3 roughC = mix(${glsl(TURF.rough)}, ${glsl(TURF.roughDry)}, fbm(vXZ * 0.21));
  // Water from the sprinklers reaches a little past the mown edge.
  float moist = max(smoothstep(-5.5, -2.9, sd.r + jit * 3.0 + bays * 0.6), max(smoothstep(-3.6, -1.2, sd.g + jit * 3.0 + bays * 0.6), smoothstep(-2.6, -0.3, sd.a + jit * 3.0)));
  roughC = mix(roughC, ${glsl(TURF.rough)} * 0.92, moist);
  vec3 cutC = ${glsl(TURF.firstCut)};
  vec3 fairC = ${glsl(TURF.fairway)};
  vec3 greenC = ${glsl(TURF.green)};
#ifdef MARSH
  // Turf with its feet in a wet meadow is never thirsty: olive would look like mist among the sedge.
  fairC = mix(fairC, vec3(0.070, 0.118, 0.036), 0.65);
  cutC = mix(cutC, vec3(0.056, 0.090, 0.030), 0.65);
#endif
  float place = vnoise(vXZ * 0.55);
  // Mowing stripes: blades lean away from or toward the viewer.
  vec2 view2 = normalize(ray0.xz + 1e-4);
  vec2 md = uMow.xy, mx = vec2(-md.y, md.x);
  // Nobody steers a mower to the inch.
  float s1 = smoothstep(-0.12, 0.12, sin((dot(vXZ, mx) + (place - 0.5) * 0.4) * 3.14159 / uMow.z));
  float lean = dot(view2, md) * (s1 * 2.0 - 1.0);
  float flatV = smoothstep(0.9, 0.25, abs(normalize(ray0).y));
  float g1 = smoothstep(-0.2, 0.2, sin(dot(vXZ, normalize(md + mx)) * 3.14159 / 1.1));
  float gLean = dot(view2, normalize(md - mx)) * (g1 * 2.0 - 1.0);
  // Thirsty and lush places, a few metres across and frayed at the rim.
  float dry = smoothstep(0.42, 0.92, place * 0.55 + hand * 0.65);
  float patchy = fbm(vXZ * 0.09) - 0.5;
  fairC = mix(fairC, ${glsl(TURF.fairwayDry)}, (dry * 0.42 + max(patchy, 0.0) * 0.5) * uThirst) * (1.0 + 0.22 * patchy + 0.2 * (hand - 0.5) + 0.1 * (place - 0.5));
  greenC *= 1.0 + 0.10 * patchy + 0.07 * (hand - 0.5) + 0.05 * dry;
  // Seen along the blades their pale sides show, seen against them their tips and the shade between.
  fairC *= 1.0 + lean * flatV * vec3(0.18, 0.16, 0.20);
  greenC *= 1.0 + gLean * flatV * vec3(0.11, 0.10, 0.12);

  // Sinter takes no turf: round the mown shapes lie a metre or so of carried soil and dry bunches, thinning outward.
  float inside = max(sd.r + 3.0, max(sd.g + 1.2, sd.a));
  float fray = hand * 0.6 + place * 0.4 - 0.5;
  float vivid = max(photo.r, max(photo.g, photo.b)) - min(photo.r, min(photo.g, photo.b));
  float soil = crust * (1.0 - sandM) * smoothstep(-1.5, 0.0, inside + fray * 1.4) * (1.0 - smoothstep(0.2, 0.35, vivid)); // not over coloured mats
  // Two strongest natural materials, blended by height.
  float dryW = max(0.0, 1.0 - cov.r - cov.g - cov.b - cov.a);
  float w[5]; w[0] = cov.g; w[1] = dryW; w[2] = cov.r; w[3] = cov.b; w[4] = cov.a;
  int a = 0; int b = 1; float wa = -1.0; float wb = -1.0;
  for (int i = 0; i < 5; i++) {
    if (w[i] > wa) { b = a; wb = wa; a = i; wa = w[i]; }
    else if (w[i] > wb) { b = i; wb = w[i]; }
  }
  float la = float(a + 1), lb = float(b + 1);
  if (mown > 0.5) { la = 0.0; lb = 0.0; }
  else if (rough > 0.5) { la = 1.0; lb = 1.0; }
  else if (soil > 0.1) { la = 0.0; lb = 0.0; }
  if (tar > 0.5 && la > 0.5) { la = 7.0; lb = 7.0; }
  if (sandM > 0.5) { la = 6.0; lb = 6.0; }
  vec3 wp = cameraPosition + vRay, wx = dFdx(wp), wy = dFdy(wp);
${ROCK_HOLE}
  // Where a wall hides the ground, the ground is not worked out.
  float open_ = smoothstep(1.0, 0.94, stone.share);
  float near = uGrade.w * exp(-dist / 55.0) * open_;
  const float CLOSE = 0.015; // from about 230 m on, detail a hand wide is lost
  float bl = 0.0;
  vec4 da = vec4(0.5), na = vec4(0.5, 0.5, 0.9, 1.0);
  vec2 dx = dFdx(vXZ), dy = dFdy(vXZ);
  float stop = 1.0;
  if (la < 0.5) {
    float tall = mix(fair > 0.5 ? 0.018 : fringe > 0.5 || teeM > 0.5 ? 0.013 : mown > 0.5 ? 0.042 : 0.075, 0.004, green);
    float tile = mix(fair > 0.5 || fringe > 0.5 || teeM > 0.5 ? 0.5 : 0.85, 0.2, green);
    float fine = length(dx);
    float seen = uGrade.w * (1.0 - smoothstep(0.35, 1.0, fine / mix(0.017, 0.012, green)));
    if (seen > 0.0) {
      vec3 eye = normalize(ray0);
      vec2 run = eye.xz / max(-eye.y, 0.16);
      // The mower combs the blades: the eye looks into them on one stripe and over them on the next.
      run += fair > 0.5 ? md * (s1 - 0.5) : green > 0.5 ? normalize(md - mx) * (g1 - 0.5) : vec2(0.0);
      vec4 bd = bladesAt(vXZ, run, dx, tall, tile);
      da.rgb = mix(da.rgb, bd.rgb * 0.5, seen * mix(1.0, 0.75, green));
      stop = mix(1.0, bd.a, seen);
    }
    near = 1.0;
  } else if (near < CLOSE) {
    bl = smoothstep(-0.12, 0.12, (wb / max(wa + wb, 1e-3) - 0.5) * 1.4) * step(0.5, abs(la - lb));
  } else {
    float scaleA = 2.6;
    dx /= scaleA; dy /= scaleA;
    // Patches of the same sheet, each shifted by its own amount and joined where they match best: no tiles in sight.
    float patchN = place * 7.0;
    float patchI = floor(patchN), patchF = patchN - patchI;
    vec2 offA = sin(vec2(3.0, 7.0) * patchI) * 5.3, offB = sin(vec2(3.0, 7.0) * (patchI + 1.0)) * 5.3;
    vec2 tu = vXZ / scaleA + offA, tv = vXZ / scaleA + offB;
    bool two = near > 0.04 && patchF > 0.3 && patchF < 0.7;
    if (patchF >= 0.7) tu = tv;
    da = textureGrad(uDetail, vec3(tu, la), dx, dy);
    na = textureGrad(uDetail, vec3(tu, la + SURFACES), dx, dy);
    if (two) {
      vec4 d2 = textureGrad(uDetail, vec3(tv, la), dx, dy);
      float k = smoothstep(0.3, 0.7, patchF + 0.6 * (d2.a - da.a) * (0.2 - abs(patchF - 0.5)) * 5.0);
      da = mix(da, d2, k);
      na = mix(na, textureGrad(uDetail, vec3(tv, la + SURFACES), dx, dy), k);
    }
    if (la != lb) {
      vec4 db = textureGrad(uDetail, vec3(tu, lb), dx, dy);
      float k = wb / max(wa + wb, 1e-3);
      bl = smoothstep(-0.12, 0.12, (k - 0.5) * 1.4 + (db.a - da.a) * 0.5);
      da = mix(da, db, bl);
      na = mix(na, textureGrad(uDetail, vec3(tu, lb + SURFACES), dx, dy), bl);
    }
  }
  // Steep faces: the same rock seen from the side, so that it does not smear down the slope.
  vec3 cliffN = vec3(0.0);
  float cliff = smoothstep(0.26, 0.44, 1.0 - groundN.y) * (1.0 - max(max(mown, sandM), rough)) * open_;
  float kx = smoothstep(0.35, 0.65, abs(groundN.x) / (abs(groundN.x) + abs(groundN.z) + 1e-4));
  if (cliff > 0.0 && near >= CLOSE) {
    vec4 side, ox, oz;
    sideways(wp.zy, wp.xy, 3.4, a == 3 ? 4.0 : 5.0, kx, side, ox, oz);
    da = mix(da, side, cliff);
    vec4 on = mix(oz, ox, kx);
    cliffN = mix(vec3(oz.r * 2.0 - 1.0, oz.g * 2.0 - 1.0, 0.0), vec3(0.0, ox.g * 2.0 - 1.0, ox.r * 2.0 - 1.0), kx) * cliff;
    na = mix(na, vec4(0.5, 0.5, on.b, on.a), cliff);
  }
  // The bank of a raised tee or green is turf and just as steep: grass from the side, or its blades run down it in streaks.
  // So it goes on where the rough ends beside them, in what grows there.
  float beside = max(rough, smoothstep(-7.95, -7.7, max(sd.r, sd.g)));
  float bank = smoothstep(0.10, 0.24, 1.0 - groundN.y) * beside * (1.0 - max(mown, sandM)) * (1.0 - cliff) * step(0.5, la);
  if (bank > 0.0 && near >= CLOSE) {
    vec4 side, ox, oz;
    sideways(wp.zy, wp.xy, 2.6, la, kx, side, ox, oz);
    da = mix(da, side, bank);
    na = mix(na, vec4(0.5, 0.5, mix(oz.ba, ox.ba, kx)), bank);
  }
  // Ribs and ledges tens of metres high, from the side as well: a photo from above has none on a wall.
  float steep = smoothstep(0.20, 0.30, 1.0 - groundN.y) * (1.0 - max(max(mown, sandM), max(rough, smoothstep(0.2, 0.6, cov.g)))) * open_, crag = 1.0;
  if (steep > 0.0) {
    // Only on walls that are steep over tens of metres: the bank of a green or a bunker is turf, not rock.
    vec2 wide = textureLod(uNormals, fuv, 4.0).rg;
    steep *= smoothstep(0.09, 0.18, 1.0 - sqrt(max(1.0 - dot(wide, wide), 0.0)));
  }
  vec3 cragN = vec3(0.0);
  if (steep > 0.0) {
    vec4 side, ox, oz;
    sideways(wp.yz, wp.yx, 46.0, 5.0, kx, side, ox, oz);
    float gap = mix(oz.a, ox.a, kx);
    crag = (0.5 + 1.05 * side.a) * gap * gap * 1.08;
    cragN = mix(vec3(oz.g * 2.0 - 1.0, oz.r * 2.0 - 1.0, 0.0), vec3(0.0, ox.r * 2.0 - 1.0, ox.g * 2.0 - 1.0), kx) * steep * 1.5;
  }
  // Sinter is a fine pale crust; the source photo is far more broken than the real terrace.
  float soft = (a == 3 ? 1.0 - bl : 0.0) + (b == 3 && la != lb ? bl : 0.0);
  soft *= (1.0 - max(max(mown, max(rough, soil)), sandM)) * (1.0 - cliff);
  da.rgb = mix(da.rgb, vec3(0.5), soft * 0.62);
  na.rg = mix(na.rg, vec2(0.5), soft * 0.55);
  // A second, much larger sample keeps texture alive at mid distance: on mown turf, tufts a hand wide.
  float broad = la < 0.5 ? mix(3.1, 1.3, green) : 17.0;
  // On a wall it is rock, and comes from the side; seen from above it would run down in streaks.
  bool wall = steep > 0.5;
  da.rgb = mix(da.rgb, vec3(0.5), tar * 0.6);
  na.rg = mix(na.rg, vec2(0.5), tar * 0.7);
  // The meadow's own picture is flat at this size, from the air it was one smooth smear: take the dry grass's, without its colour.
  float wild = la == 1.0 && rough < 0.5 && !wall ? 1.0 : 0.0;
  vec2 bu = vXZ, bx = dFdx(vXZ), by = dFdy(vXZ);
  if (wall || bank > 0.5) { bool e = kx > 0.5; bu = e ? wp.yz : wp.yx; bx = e ? wx.yz : wx.yx; by = e ? wy.yz : wy.yx; }
  vec4 dm = textureGrad(uDetail, vec3(bu / broad, wall ? 5.0 : la + wild), bx / broad, by / broad);
  dm.rgb = mix(dm.rgb, vec3(dm.g), wild * 0.6);
  dm.rgb = mix(dm.rgb, mix(vec3(0.5), dm.rgb, mix(0.8, 0.5, green)), mown);
  // Close to the eye so large a pattern shows as blotches: there it gives way to the fine one.
  float lie = exp(-dist / 320.0) * (la == 1.0 || la == 2.0 ? mix(0.25, 0.95, smoothstep(8.0, 45.0, dist)) : 0.6);
  // It shows the stronger material only: faded out where two change places, or they meet in a straight cut.
  if (la != lb) lie *= smoothstep(0.5, 0.42, wb / max(wa + wb, 1e-3));
  float mid = uGrade.w * mix(lie, exp(-dist / 900.0) * smoothstep(-30.0, 80.0, dist) * smoothstep(0.0, 0.15, abs(kx - 0.5)), steep) * abs(steep * 2.0 - 1.0) * (1.0 - 0.8 * tar);
  vec3 det = mix(vec3(1.0), da.rgb * 2.0, near) * mix(vec3(1.0), dm.rgb * 2.0, mid);

  vec3 base = photo;
#ifdef MARSH
  base = marsh(base, wet, vXZ, hand, place, patchy, smoothstep(30.0, 140.0, dist));
  // What stands in it is dark with peat: the sky does the rest.
  photo = mix(photo, vec3(0.034, 0.036, 0.018), sodden * waterM);
#endif
#ifdef BUNCHES
  // Bunchgrass: straw-coloured tufts a stride apart, soil and old thatch between. Far off they close to a grain.
  float open = (1.0 - tar) * (1.0 - cov.b) * (1.0 - cov.r) * (1.0 - 0.8 * cov.a) * (1.0 - waterM)
#ifdef MARSH
    * (1.0 - sodden)
#endif
    * smoothstep(5.0, 24.0, dist) * uGrade.w;
  float bunchy = smoothstep(0.34, 0.72, 0.62 * vnoise(vXZ * 1.7 + 7.0) + 0.38 * hand);
  base *= mix(vec3(1.0), mix(vec3(0.70, 0.66, 0.62), vec3(1.26, 1.24, 1.14), bunchy) * mix(vec3(1.0), vec3(1.10, 1.02, 0.86), smoothstep(-0.12, 0.16, patchy)), open * mix(0.85, 0.5, smoothstep(120.0, 420.0, dist)));
#endif
  base = mix(base, roughC * uTurfTone, rough * mix(0.8 - 0.25 * uCured, 0.98, moist));
  if (crust > 0.0) {
    // Bunches stand where the slices met blades; between them the soil thins out over the crust.
    float bunch = smoothstep(0.45, 0.75, vnoise(vXZ * 7.0) * 0.6 + stop * 0.5);
    base = mix(base, mix(vec3(0.215, 0.165, 0.108), vec3(0.165, 0.142, 0.076), bunch), smoothstep(0.08, 0.45, soil - 0.3 * (1.0 - bunch)) * 0.92);
    // Near its rim turf on sinter goes thin and dry, and the soil looks through.
    cutC = mix(cutC, ${glsl(TURF.fairwayDry)} * 0.9, crust * smoothstep(1.3, 0.0, inside + fray * 1.6) * 0.75);
    cutC = mix(vec3(0.190, 0.150, 0.095), cutC, 1.0 - crust * (1.0 - bunch) * smoothstep(0.6, 0.0, inside + fray) * 0.7);
  }
  // Colour turns where the texture does, or straw-coloured turf shows as a pale line.
#ifdef RAGGED
  base = mix(base, cutC * uTurfTone, cut1);
#else
  base = mix(base, cutC * uTurfTone, smoothstep(0.22, 0.48, cut1));
#endif
  base = mix(base, fairC * uTurfTone, fair);
  base = mix(base, fairC * 1.03 * uTurfTone, smoothstep(0.22, 0.48, fringe));
  base = mix(base, fairC * 1.06 * uTurfTone, smoothstep(0.22, 0.48, teeM));
  base = mix(base, greenC * uTurfTone, green);
  // Old divots, filled with sand and seed: many on a tee, now and then one on the fairway.
  if (max(fair, teeM) > 0.5 && la < 0.5 && dist < 40.0) {
    float cell = teeM > 0.5 ? 0.7 : 1.7;
    vec2 dq = vXZ / cell, di = floor(dq);
    vec3 dh = vec3(hash12(di + 3.7), hash12(di + 41.3), hash12(di + 97.1));
    if (dh.x < 0.17) {
      vec2 e = (dq - di - 0.25 - 0.5 * dh.yz) * cell;
      vec2 ax = normalize(md + mx * (dh.y - 0.5));
      float r = length(vec2(dot(e, vec2(-ax.y, ax.x)) / 0.042, dot(e, ax) / mix(0.06, 0.12, dh.z)));
      float gone = 1.0 - smoothstep(0.55, 1.2, r + (da.g - 0.5) * 0.9 + (stop - 0.5) * 0.5);
      base = mix(base, vec3(0.150, 0.118, 0.074), gone * mix(0.35, 0.85, dh.y));
    }
  }
  base = mix(base, uSand, sandM);
  // The lip: a cut edge a hand high round the sand, which throws a shade when the sun stands behind it.
  float lip = 0.0, lipSun = 1.0;
  vec2 inward = vec2(0.0);
  float ruts = dot(vXZ, vec2(0.84, 0.54)) * 74.0 + place * 11.0 + hand * 3.0;
  float rake = sandM * smoothstep(0.03, 0.008, max(length(dFdx(vXZ)), length(dFdy(vXZ))));
  if (sandM > 0.0 && sd.b < 2.0) {
    vec2 e = vec2(1.3 / uField.y, 0.0);
    inward = normalize(vec2(
      textureLod(uMasks, fuv + e.xy, 0.0).b - textureLod(uMasks, fuv - e.xy, 0.0).b,
      textureLod(uMasks, fuv + e.yx, 0.0).b - textureLod(uMasks, fuv - e.yx, 0.0).b) + 1e-5);
    float rim = sd.b + jit * 0.3;
    lip = 1.0 - smoothstep(0.14, 0.22, rim);
    float reach = 0.17 * -dot(inward, uSunDir.xz) / max(uSunDir.y, 0.12);
    lipSun = 1.0 - (1.0 - smoothstep(reach - 0.04, reach + 0.10, rim - 0.12)) * step(0.0, reach) * (1.0 - lip);
    base = mix(base, mix(vec3(0.17, 0.132, 0.084), photo * 0.6, crust), lip * sandM);
    rake *= 1.0 - lip;
  }
  if (sandM > 0.0) {
    // Nobody rakes a river bed: far from the edge lie bars of paler sand and gravel as the last flood left them.
    float open_ = smoothstep(3.0, 6.5, sd.b);
    rake *= 1.0 - open_;
    vec2 bar = vXZ + 9.0 * vec2(vnoise(vXZ * 0.05), vnoise(vXZ.yx * 0.05 + 7.3));
    float pale = smoothstep(0.35, 0.6, vnoise(bar * 0.085) * 0.55 + vnoise(bar * 0.31) * 0.27 + hand * 0.18);
    vec3 bars = mix(vec3(2.05, 1.92, 1.68), vec3(1.08), smoothstep(0.08, 0.25, uSand.g));
    base *= mix(vec3(1.0), mix(vec3(0.84), bars, pale), open_ * sandM);
  }
  if (rake > 0.0) rake *= smoothstep(0.25, 0.6, vnoise(vXZ * 1.3) * 0.6 + hand * 0.4) * 0.8 + 0.2;
  base *= 1.0 + 0.09 * rake * sin(ruts);
  float turf = max(mown, rough * 0.7) * (1.0 - sandM);
  diffuseColor.rgb = base * mix(det, vec3(1.0), waterM);
  // Sand is darker and cooler just under the lip.
  diffuseColor.rgb *= 1.0 - 0.25 * sandM * smoothstep(0.8, 0.0, sd.b);
  if (steep > 0.0) diffuseColor.rgb *= mix(1.0, crag, steep);
  vec3 bed = poolBed(photo, vRay, hand, waterM);
  if (bed != photo) diffuseColor.rgb = photo = bed;
${ROCK_OVER}  float wetM = wetness(wp, vnoise(vec2(wp.x + wp.z, wp.y * 0.22) * 1.4) * 0.65 + hand * 0.35) * (1.0 - waterM);
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.34, 0.33, 0.32), wetM);
`;

const RING_COLOR = /* glsl */ `
  vec2 fuv = (vXZ - uAt) / uField.y + 0.5;
  vec2 nt = texture2D(uNormals, (fuv * (uField.x - 1.0) + 0.5) / uField.x).rg;
  vec3 groundN = vec3(nt.x, sqrt(max(1.0 - dot(nt, nt), 0.0)), nt.y);
  vec3 photo = texture2D(uPhoto, vec2(fuv.x, 1.0 - fuv.y)).rgb;
  // Seen from the side, the shadows of single trees on an open slope draw out to the teeth of a comb: the photo gives its colour there, no more.
  float slope = 1.0 - groundN.y;
  vec3 wash = texture2D(uPhoto, vec2(fuv.x, 1.0 - fuv.y), 3.5).rgb;
  photo = mix(photo, wash, 0.8 * smoothstep(0.08, 0.18, slope) * smoothstep(0.1, 0.22, wash.g));
  photo = pow(photo, vec3(uGrade.z)) * uGrade.x;
  photo = max(mix(vec3(dot(photo, vec3(0.2126, 0.7152, 0.0722))), photo, chroma(photo)), 0.0);
  photo = cured(photo, 1.0);
  // Walls that lay in shade when the photo was taken are grey and near black in it: lift them to rock. Forest is dark as well, but green.
  float lift = clamp(photo.g / 0.24, 0.016, 1.0);
  photo = mix(photo, vec3(0.274, 0.24, 0.182) * pow(lift, 0.35),
    smoothstep(0.62, 0.92, (photo.b + 0.006) / (photo.g + 0.006)) * (1.0 - smoothstep(0.4, 1.0, lift)) * smoothstep(0.16, 0.26, 1.0 - groundN.y));
  // A slope that faced the sun of the photo is bright in it already, and the sun of the hour comes on top.
  float bright = dot(photo, vec3(0.2126, 0.7152, 0.0722));
  photo *= mix(1.0, (0.13 + 0.4 * (bright - 0.13)) / max(bright, 0.13), smoothstep(0.13, 0.2, bright) * smoothstep(0.04, 0.16, slope));
  // On a wall the grain is read from the side and wanders down it in gullies; from above it would only smear.
  float gs = uField.y / 700.0, steep = smoothstep(0.20, 0.32, slope);
  vec2 an = abs(groundN.xz), gq = vXZ / gs;
  if (steep > 0.5) {
    float up = (cameraPosition.y + vRay.y) / gs;
    gq = vec2((an.x > an.y ? vXZ.y : vXZ.x) / gs * 1.6 + 1.5 * vnoise(vec2(up * 0.5, dot(vXZ, vec2(0.13)) / gs)), up * 0.9);
  }
  float grain = 0.5 + (fbm(gq) - 0.5) * mix(1.0, smoothstep(0.0, 0.2, abs(an.x - an.y) / (an.x + an.y + 1e-4)), steep) * abs(steep * 2.0 - 1.0);
  diffuseColor.rgb = photo * (1.0 + (grain - 0.5) * mix(0.36, 0.9, steep * exp(-length(vRay) / (gs * 250.0))));
  vec4 rl = texture2D(uRingLight, fuv), rw = texture2D(uRingWater, fuv);
  vec2 ringL = vec2(dot(vec3(rl.rb, rw.a), uRing), dot(vec3(rl.ga, 0.95), uRing));
  float waterM = smoothstep(0.35, 0.65, dot(rw.rgb, uRing)), thermalNear = 0.0;
${RING_WOOD}${ROCK_RING}${SNOW_RING}`;

/** Cuts through the blades of mown turf near the eye, and what brings their mean brightness back to one. */
const SLICES = { low: [2, 1.2], medium: [3, 1.12], high: [5, 1.02] } as const;

function patchTerrain(
  uniforms: Record<string, THREE.IUniform>,
  hole: boolean,
  distant: boolean,
  tier: Tier,
  water: WaterLook,
  look: string,
) {
  const rock = `${look}${'uRock' in uniforms ? '#define ROCK\n' : ''}${'uSnow' in uniforms ? '#define SNOW\n' : ''}${tier === 'low' ? '#define LEAN\n' : `#define RELIEF ${tier === 'high' ? 5 : 2}\n`}`;
  return (s: THREE.WebGLProgramParametersWithUniforms) => {
    Object.assign(s.uniforms, uniforms);
    const def = hole
      ? `#define HOLE\n#define SLICES ${SLICES[tier][0]}\n#define SLICE_GAIN ${SLICES[tier][1].toFixed(3)}\n`
      : '';
    s.vertexShader = s.vertexShader
      .replace('#include <common>', VERTEX_HEAD)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
      .replace(
        '#include <begin_vertex>',
        `vXZ = aChunk.xy + position.xz * aChunk.z;
         vec3 transformed = vec3(vXZ.x, groundAt(vXZ, aChunk.w) - position.y * uField.z, vXZ.y);
         ${hole ? '' : '// The Earth falls away, a little less than it should because air bends light.\n transformed.y -= dot(vXZ, vXZ) * 6.83e-8;'}`,
      );
    if (distant) {
      const [n, f] = [FAR_NEAR, FAR_FAR];
      s.vertexShader = s.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
         gl_Position.z = 0.9 * gl_Position.w + 0.1 * (${((f + n) / (f - n)).toFixed(8)} * gl_Position.w - ${((2 * f * n) / (f - n)).toFixed(4)});`,
      );
    }
    s.fragmentShader =
      rock +
      def +
      water.defines +
      s.fragmentShader
        .replace('#include <common>', FRAGMENT_HEAD)
        // After the uniforms all materials share: the rock asks for the sun.
        .replace('void main() {', `${WATER_HEAD}\n${water.head}\n${ROCK_TYPE}${ROCK_HEAD}void main() {`)
        .replace('#include <map_fragment>', hole ? HOLE_COLOR : RING_COLOR)
        .replace(
          '#include <roughnessmap_fragment>',
          hole
            ? `float roughnessFactor = mix(0.95, clamp(na.b * 1.1, 0.35, 1.0), near);
               roughnessFactor = mix(roughnessFactor, 0.9, min(turf * 1.7, 1.0));`
            : 'float roughnessFactor = 0.97;',
        )
        .replace(
          '#include <normal_fragment_maps>',
          `${
            hole
              ? `vec2 dn = (na.rg * 2.0 - 1.0) * near * mix(1.0, 0.35, max(green, teeM)) * (1.0 - waterM);
                  // Raked sand.
                  dn += rake * 0.24 * cos(ruts) * vec2(0.84, 0.54);
                  vec3 wnrm = normalize(groundN + vec3(dn.x, 0.0, dn.y) + cliffN * near * 1.2 + cragN * (1.0 - stone.share) + stone.normal);
                  wnrm = normalize(mix(wnrm, vec3(inward.x, 0.45, inward.y), lip * sandM * 0.8));
                  float thermalNear = thermal;`
              : `// The photo is sharper than the 10 m survey: read small relief from its brightness.
                  float lum = dot(photo, vec3(0.333));
                  vec2 rel = vec2(dFdx(lum), dFdy(lum));
                  vec3 wnrm = normalize(groundN + vec3(grain - 0.5, 0.0, fbm(vXZ / (uField.y / 700.0) + 9.0) - 0.5) * 0.35 * (1.0 - stone.share) + stone.normal);`
          }
           // A ledge of the sheets may look away from the eye, though it is seen: at that angle all would be glare.
           vec3 toEye = -normalize(vRay);
           wnrm = normalize(wnrm + toEye * max(0.2 - dot(wnrm, toEye), 0.0) * stone.share);
           normal = normalize((viewMatrix * vec4(wnrm, 0.0)).xyz);`,
        )
        .replace('#include <opaque_fragment>', `${WATER_OUT}\n#include <opaque_fragment>`);
    if (!hole) {
      s.fragmentShader = s.fragmentShader.replace(
        'reflectedLight.directDiffuse *= mix(bakedL.r, 1.0, liveL) * cloudL;',
        'bakedL = vec3(ringL, 0.0); liveL = 0.0; reflectedLight.directDiffuse *= bakedL.r * cloudL * stone.lit;',
      );
    }
    // Where the sky is hemmed in, the ground around sends sunlight back in its own colour: the shade of a canyon is not blue-black.
    s.fragmentShader = s.fragmentShader.replace(
      'reflectedLight.indirectDiffuse *= bakedL.g;',
      `reflectedLight.indirectDiffuse *= bakedL.g;
       reflectedLight.indirectDiffuse += diffuseColor.rgb * diffuseColor.rgb * uSunColor * max(uSunDir.y, 0.0) * 0.16 * (1.0 - bakedL.g);`,
    );
    // Rough ground hides its own grazing highlights: blades and crumbs stand in each other's way.
    s.fragmentShader = s.fragmentShader.replace(
      '#include <aomap_fragment>',
      `#include <aomap_fragment>
       float gloss = ${hole ? 'mix(0.3, 0.07, turf)' : '0.15'};
#ifdef MARSH
       // A low sun over sedge glints on the water between, not on the soil.
       gloss *= 1.0 - 0.85 * max(sodden, cov.g) * (1.0 - waterM);
#endif
       reflectedLight.directSpecular *= gloss;
       reflectedLight.indirectSpecular *= gloss;`,
    );
    if (hole) {
      // Detail occlusion, and light through grass blades seen against the sun.
      s.fragmentShader = s.fragmentShader.replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
         float back = pow(max(dot(normalize(vRay), uSunDir), 0.0), 3.0) * turf * (1.0 - waterM);
         reflectedLight.directDiffuse *= mix(vec3(1.0), vec3(1.42, 1.46, 1.1), back) * mix(1.0, lipSun, sandM);
         // What lies in the shade of the lip looks out on bright sand, and that lights it.
         reflectedLight.indirectDiffuse += diffuseColor.rgb * uSunColor * max(uSunDir.y, 0.0) * 0.1 * sandM * max(lip, 0.6 * (1.0 - lipSun)) * bakedL.r * cloudL;
         // A rib cannot catch the sun on a wall that is turned away from it.
         reflectedLight.directDiffuse *= mix(1.0, smoothstep(0.02, 0.36, dot(groundN, uSunDir)), max(steep, stone.share)) * stone.lit;
         reflectedLight.indirectDiffuse *= mix(1.0, na.a, near);`,
      );
    }
  };
}

const SAND = { pale: [0.56, 0.47, 0.33], black: [0.104, 0.099, 0.097], ochre: [0.44, 0.29, 0.15] } as const;

export interface GroundAssets {
  photo: THREE.Texture;
  ring4: { field: Heightfield; photo: THREE.Texture };
  ring32: { field: Heightfield; photo: THREE.Texture };
  ring128: { field: Heightfield; photo: THREE.Texture } | null;
  /** ring4 sun, ring4 sky, ring32 sun, ring32 sky */
  ringLight: Uint8Array[];
  /** Water in ring4, ring32 and ring128, then ring128 sun. */
  ringWater: Uint8Array[];
  detail: GroundTextures;
  /** Painted cliffs, where the hole says what its rock is. */
  rock: RockSheets | null;
  /** A mountain close by, in a finer survey. */
  sector?: Sector | null;
}

/** The hole at 1 m, then 4 km around it at 8 m, 33 km at 64 m and 131 km at 256 m: near rough to far ranges in one surface. */
export class Terrain {
  readonly group = new THREE.Group();
  private readonly layers: TerrainLayer[];
  private readonly textures: THREE.Texture[] = [];
  private readonly talus: Talus | null;
  private readonly frustum = new THREE.Frustum();
  private readonly m = new THREE.Matrix4();

  constructor(hole: Hole, a: GroundAssets, q: Quality) {
    const n = hole.n;
    const keep = <T extends THREE.Texture>(t: T) => (this.textures.push(t), t);
    if (a.rock) this.textures.push(a.rock.walls);
    const wet = moisture(hole);
    const [, sky, water] = hole.light;
    const light = keep(planesTexture([sunWithBuildings(hole), sky!, water!, ...(wet ? [wet] : [])], n));
    shared.uLightMap.value = light;
    shared.uHoleSize.value = n;
    const pins = hole.json.pins[0]!;
    const tee = Object.values(hole.json.tees)[0]!;
    const play = ((heading(tee.at, [pins[0], pins[1]]) + 0) * Math.PI) / 180;
    const make = (
      field: Heightfield,
      photo: THREE.Texture,
      skirt: number,
      extra: Record<string, THREE.IUniform>,
      kind: 'hole' | 'ring' | 'far',
    ) => {
      const water = waterLook(kind === 'hole' ? hole : null, q);
      this.textures.push(...water.textures);
      const { ragged, plants, asphalt } = hole.json;
      const look = [wet && 'MARSH', ragged && 'RAGGED', plants?.cured && 'BUNCHES', asphalt && 'ASPHALT']
        .filter((d) => d && kind === 'hole')
        .map((d) => `#define ${d}\n`)
        .join('');
      return attach(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), {
        key: `${kind}:${q.tier}:${'uRock' in extra ? 'rock' : ''}${'uSnow' in extra ? 'snow' : ''}:${look}:${water.defines}${water.head}`,
        patch: patchTerrain(
          {
            uHeight: { value: keep(heightTexture(field)) },
            uNormals: { value: keep(normalTexture(field, q.anisotropy)) },
            uField: { value: new THREE.Vector3(field.n, field.size, skirt) },
            uAt: { value: new THREE.Vector2() },
            uPhoto: { value: photo },
            uWind: shared.uWind,
            ...water.uniforms,
            uCured: { value: hole.json.plants?.cured ?? 0 },
            ...extra,
          },
          kind === 'hole',
          kind === 'far',
          q.tier,
          water,
          look,
        ),
      });
    };
    const cover = keep(planesTexture(hole.cover, n));
    const masks = keep(
      planesTexture(
        ['fairway', 'green', 'sand', 'tee'].map((k) => hole.masks[k as 'fairway']),
        n,
      ),
    );
    masks.anisotropy = q.anisotropy;
    const ringLight = keep(planesTexture(a.ringLight, Math.sqrt(a.ringLight[0]!.length)));
    const ringWater = keep(planesTexture(a.ringWater, Math.sqrt(a.ringWater[0]!.length)));
    const now = season(hole.json.light.date);
    const grade = { value: new THREE.Vector4(0.92, 1.18, 1.12, 1) };
    // Satellite pixels are darker and flatter than the aerial photo: lift them to match.
    const space = { value: new THREE.Vector4(1.0, 1.12, 1.0, 1) };
    const which = (x: number, y: number, z: number) => ({
      uRingLight: { value: ringLight },
      uRingWater: { value: ringWater },
      uRing: { value: new THREE.Vector3(x, y, z) },
    });
    const rock = (size: number, at?: XZ) =>
      a.rock && hole.json.rock ? rockUniforms(hole.json.rock, size, a.rock, this.textures, at) : {};
    const snow: Record<string, THREE.IUniform> = hole.json.snow ? { uSnow: { value: hole.json.snow } } : {};
    const near = a.sector;
    this.layers = [
      new TerrainLayer({
        field: hole.ground,
        chunk: 64,
        hole: 0,
        skirt: 6,
        lods: [
          { cells: 128, reach: 34 },
          { cells: 64, reach: 110 },
          { cells: 32, reach: 260 },
          { cells: 16, reach: 9e9 },
        ],
        material: make(
          hole.ground,
          a.photo,
          6,
          {
            uGrade: grade,
            uMasks: { value: masks },
            uCover: { value: cover },
            uDetail: { value: a.detail.sheets },
            uMow: { value: new THREE.Vector3(Math.sin(play), -Math.cos(play), 5.5) },
            uTurfTone: { value: new THREE.Vector3(...now.tint) },
            uThirst: { value: now.thirst },
            uSand: { value: new THREE.Color(...SAND[hole.json.sand ?? 'pale']) },
            ...rock(n),
          },
          'hole',
        ),
      }),
      new TerrainLayer({
        field: a.ring4.field,
        chunk: 512,
        hole: n / 2,
        skip: (x, z) => covered(near, x, z, 512),
        skirt: 40,
        lods: [
          { cells: 64, reach: 700 },
          { cells: 32, reach: 1500 },
          { cells: 16, reach: 9e9 },
        ],
        material: make(
          a.ring4.field,
          a.ring4.photo,
          40,
          { uGrade: grade, ...which(1, 0, 0), ...rock(a.ring4.field.size), ...snow },
          'ring',
        ),
      }),
      new TerrainLayer({
        field: a.ring32.field,
        // Finer pieces, of the same cells, where a sector takes some of them out.
        chunk: near ? 1024 : 2048,
        hole: a.ring4.field.size / 2,
        skip: (x, z) => covered(near, x, z, 1024),
        skirt: 200,
        lods: [
          { cells: near ? 16 : 32, reach: 9000 },
          { cells: near ? 8 : 16, reach: 9e9 },
        ],
        material: make(
          a.ring32.field,
          a.ring32.photo,
          200,
          { uGrade: space, ...which(0, 1, 0), ...snow },
          'far',
        ),
      }),
    ];
    this.textures.push(a.photo, a.ring4.photo, a.ring32.photo);
    if (near) {
      const f = near.field;
      this.textures.push(near.photo);
      this.layers.splice(
        1,
        0,
        new TerrainLayer({
          field: f,
          at: near.at,
          chunk: 512,
          hole: n / 2,
          skirt: 40,
          lods: [
            { cells: 128, reach: 700 },
            { cells: 64, reach: 2600 },
            { cells: 32, reach: 9e9 },
          ],
          material: make(
            f,
            near.photo,
            40,
            {
              uAt: { value: new THREE.Vector2(...near.at) },
              uGrade: grade,
              uRingLight: { value: keep(planesTexture(near.light.slice(0, 2), f.n - 1)) },
              uRingWater: { value: keep(planesTexture(near.light.slice(2), f.n - 1)) },
              uRing: { value: new THREE.Vector3(1, 0, 0) },
              ...rock(f.size, near.at),
              ...snow,
            },
            'ring',
          ),
        }),
      );
    }
    if (a.ring128) {
      this.textures.push(a.ring128.photo);
      this.layers.push(
        new TerrainLayer({
          field: a.ring128.field,
          chunk: 8192,
          hole: a.ring32.field.size / 2,
          skirt: 500,
          lods: [
            { cells: 32, reach: 40000 },
            { cells: 16, reach: 9e9 },
          ],
          material: make(a.ring128.field, a.ring128.photo, 500, { uGrade: space, ...which(0, 0, 1) }, 'far'),
        }),
      );
    }
    // Nearest first, so that hidden country costs nothing.
    this.layers.forEach((l, i) => {
      this.group.add(l.group);
      l.group.children.forEach((m) => (m.renderOrder = i));
    });
    this.talus = a.rock ? new Talus(hole, a.rock, q) : null;
    if (this.talus) this.group.add(this.talus.group);
  }

  update(cam: THREE.PerspectiveCamera, q: Quality): void {
    this.frustum.setFromProjectionMatrix(
      this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse),
    );
    for (const l of this.layers) l.update(cam, this.frustum, q.terrainDetail);
  }

  dispose(): void {
    this.layers.forEach((l) => l.dispose());
    this.talus?.dispose();
    this.textures.forEach((t) => t.dispose());
  }
}
