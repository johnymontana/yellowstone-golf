/**
 * Everything that grows or lies on the ground: blades of grass around the camera, and from grass-items.ts
 * sagebrush, flowers, undergrowth, fallen twigs, cones and stones.
 *
 * Blades come in square patches of three grades. A patch is one mesh; the vertex shader reads the ground at each
 * blade's root (grass-ground.ts) and decides its height, length and colour, so a blade belongs to a place in the
 * world and stays there while the camera moves.
 */
import * as THREE from 'three';
import { plantMaterial } from './flora.ts';
import { Ground, Lay, Photo } from './grass-ground.ts';
import { Items } from './grass-items.ts';
import type { Quality, Tier } from './quality.ts';
import type { Actor, World } from './world.ts';

interface Grade {
  /** Side of a patch, metres. */
  tile: number;
  /** Blades per square metre. */
  per: number;
  /** Heights of the vertex pairs along a blade; the tip comes on top. */
  rungs: number[];
  /** Widens the blades as they get fewer. */
  wide: number;
  /** Where the grade ends, as a share of Quality.grassRadius. */
  to: number;
  /** Where it begins, if not where the grade before it ends. */
  from?: number;
  /** Blades to a tuft, and how far they stand from its middle, metres. */
  tuft?: [number, number];
  /** Heads of flowers instead of blades. */
  bloom?: boolean;
}
const GRADES: Record<Tier, Grade[]> = {
  low: [
    { tile: 2, per: 560, rungs: [0, 0.55], wide: 1.3, to: 0.32 },
    { tile: 4, per: 230, rungs: [0, 0.6], wide: 2.0, to: 0.62 },
    { tile: 4, per: 110, rungs: [0], wide: 3.4, to: 1 },
  ],
  medium: [
    { tile: 2, per: 720, rungs: [0, 0.45, 0.78], wide: 1.1, to: 0.27 },
    { tile: 4, per: 270, rungs: [0, 0.6], wide: 1.8, to: 0.58 },
    { tile: 6, per: 105, rungs: [0], wide: 3.6, to: 1 },
  ],
  high: [
    { tile: 2, per: 950, rungs: [0, 0.4, 0.75], wide: 1, to: 0.22 },
    { tile: 4, per: 330, rungs: [0, 0.6], wide: 1.6, to: 0.5 },
    { tile: 8, per: 110, rungs: [0], wide: 3.2, to: 1 },
  ],
};
/**
 * On the later holes open country does not end a few steps from the eye: tufts as wide as a hand, and where the hole says
 * what grows there (the field `plants`), what is in flower as dots, over ground that is read every second metre only.
 */
const AFAR: Record<Tier, Grade[]> = {
  low: [
    { tile: 12, per: 7.5, rungs: [0], wide: 9, to: 3.8, tuft: [6, 0.15] },
    { tile: 12, per: 2, rungs: [0.8, 0.9], wide: 5, to: 3, from: 0.9, bloom: true },
  ],
  medium: [
    { tile: 16, per: 8.5, rungs: [0], wide: 9, to: 4, tuft: [7, 0.15] },
    { tile: 16, per: 2.6, rungs: [0.8, 0.9], wide: 4.5, to: 3.2, from: 1, bloom: true },
  ],
  high: [
    { tile: 16, per: 13, rungs: [0], wide: 8, to: 3.7, tuft: [7, 0.15] },
    { tile: 16, per: 4, rungs: [0.8, 0.9], wide: 4, to: 2.6, from: 1, bloom: true },
  ],
};
/** Share of a grade's reach over which it hands over to the next. */
const BAND = 0.25;

const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Blades scattered evenly, tuft by tuft. */
function patch(g: Grade, seed: number): THREE.InstancedBufferGeometry {
  const r = rng(seed);
  const blades = Math.round(g.tile * g.tile * g.per);
  const [crowd, spread] = g.tuft ?? [3.5, 0.028];
  const tufts = Math.ceil(blades / crowd);
  const side = Math.ceil(Math.sqrt(tufts));
  const verts = g.rungs.length * 2 + 1;
  const root = new Uint16Array(blades * verts * 2);
  const shape = new Uint8Array(blades * verts * 4);
  const own = new Uint8Array(blades * verts * 4);
  const index: number[] = [];
  for (let b = 0, v = 0; b < blades; b++) {
    const t = Math.floor(b / crowd);
    // Tufts take the cells of a square grid in a scattered order, so that the few cells left over are spread out.
    const cell = (t * 7919) % (side * side);
    const a = r() * 6.2832;
    const d = (Math.sqrt(r()) * spread) / g.tile;
    const x = ((cell % side) + 0.1 + 0.8 * hash(t, 1)) / side + Math.cos(a) * d;
    const z = (Math.floor(cell / side) + 0.1 + 0.8 * hash(t, 2)) / side + Math.sin(a) * d;
    const self = [r() * 255, r() * 255, r() * 255, r() * 255];
    const base = v;
    const put = (h: number, s: number) => {
      root.set([THREE.MathUtils.clamp(x, 0, 1) * 65535, THREE.MathUtils.clamp(z, 0, 1) * 65535], v * 2);
      shape.set([h * 255, s * 127.5 + 127.5, r() * 255, 0], v * 4);
      own.set(self, v * 4);
      v++;
    };
    for (const h of g.rungs) {
      put(h, -1);
      put(h, 1);
    }
    put(1, 0);
    for (let k = 0; k < g.rungs.length - 1; k++)
      index.push(
        base + k * 2,
        base + k * 2 + 1,
        base + k * 2 + 3,
        base + k * 2,
        base + k * 2 + 3,
        base + k * 2 + 2,
      );
    index.push(v - 3, v - 2, v - 1);
  }
  const o = new THREE.InstancedBufferGeometry();
  o.setAttribute('position', new THREE.BufferAttribute(root, 2, true));
  o.setAttribute('aShape', new THREE.BufferAttribute(shape, 4, true));
  o.setAttribute('aOwn', new THREE.BufferAttribute(own, 4, true));
  o.setIndex(index);
  o.boundingSphere = new THREE.Sphere(); // never used for culling; three.js would fail to work it out from two numbers a vertex
  return o;
}
const hash = (a: number, b: number) => {
  const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

const VERTEX_HEAD = /* glsl */ `
attribute vec4 aShape; // height along the blade, side
attribute vec4 aOwn;   // heading, length, lean, rank
attribute vec4 aTile;  // corner x and z, side, quarter turns
uniform highp sampler2D uLay;
uniform sampler2D uTone;
uniform sampler2D uLightMap;
uniform float uHoleSize;
uniform vec2 uLaySize; // texels, metres per texel
uniform vec4 uReach;   // fades in over x-y and out over z-w
uniform vec3 uGrade;   // widening, share of blades left at the far end, size of a pixel at one metre
uniform vec4 uClear;   // blades lie low around this point: x, z, radius, strength
uniform vec2 uLane;    // and from there on along this way, toward the eye
uniform vec2 uMow;
uniform float uFar;    // where all grass ends
uniform float uGold;   // share of the grass that has cured: straw shines, last year's thatch does not
uniform vec3 uSunDir;
varying float vLit;    // sun on the slope below, against level ground
`;
const VERTEX = /* glsl */ `
  vec2 cell = position.xy;
  if (aTile.w > 2.5) cell = vec2(cell.y, 1.0 - cell.x);
  else if (aTile.w > 1.5) cell = 1.0 - cell;
  else if (aTile.w > 0.5) cell = vec2(1.0 - cell.y, cell.x);
  vec2 xz = aTile.xy + cell * aTile.z;
  vec2 q = xz / uLaySize.y;
  vec2 qi = floor(q), qf = q - qi;
  float N = uLaySize.x;
  ivec2 i0 = ivec2(mod(qi, N)), i1 = ivec2(mod(qi + 1.0, N));
  vec4 l00 = texelFetch(uLay, i0, 0), l10 = texelFetch(uLay, ivec2(i1.x, i0.y), 0);
  vec4 l01 = texelFetch(uLay, ivec2(i0.x, i1.y), 0), l11 = texelFetch(uLay, i1, 0);
  vec4 lay = mix(mix(l00, l10, qf.x), mix(l01, l11, qf.x), qf.y);
  vec2 slope = vec2(mix(l10.x - l00.x, l11.x - l01.x, qf.y), mix(l01.x - l00.x, l11.x - l10.x, qf.x)) / uLaySize.y;
  vec3 up = normalize(vec3(-slope.x, 1.0, -slope.y));
  // The live shadow map knows nothing of ground that turns away from the sun: straw would glow there.
  vLit = smoothstep(-0.05, 0.6, dot(up, uSunDir) / max(uSunDir.y, 0.1));
  vec4 tone = textureLod(uTone, (q + 0.5) / N, 0.0);
  vec3 base = tone.rgb * tone.rgb;

  vec3 root = vec3(xz.x, lay.x, xz.y);
  vec3 eye = cameraPosition - root;
  float dist = length(eye);
  float turf = 1.0 - smoothstep(0.045, 0.10, lay.y);
  // Fewer blades with distance, each of them wider; the last to go shrink into the ground.
  float share = mix(1.0, uGrade.y, smoothstep(uReach.y, uReach.w, dist));
#ifdef BLOOM
  float bloom = tone.a * 2.0 - 1.0;
  lay.z = abs(bloom) * (1.0 - turf) * 0.8;
#endif
  float live = lay.z * share;
  float grow = smoothstep(0.0, 0.10 * share, live - aOwn.w) * smoothstep(uReach.x, uReach.y, dist + 0.001) * (1.0 - smoothstep(uReach.z, uReach.w, dist));
  // Beyond a few steps a mown blade is smaller than a pixel.
  grow *= 1.0 - smoothstep(280.0, 430.0, dist / max(lay.y, 0.001));
  float len = lay.y * (0.62 + 0.62 * aOwn.y) * grow;
  // Some stems stand above the rest and carry seed.
  float seed = step(fract(aOwn.x * 97.3), 0.085) * (1.0 - turf) * step(0.3, lay.w);
#ifdef BLOOM
  seed = 0.0;
  len *= 1.15;
#endif
  len *= 1.0 + 0.75 * seed;
  vec2 off = xz - uClear.xy;
  off -= uLane * clamp(dot(off, uLane) / max(dot(uLane, uLane), 1e-4), 0.0, 1.0);
  float clear = uClear.w * (1.0 - smoothstep(uClear.z * 0.35, uClear.z, length(off)));
  len *= 1.0 - 0.8 * clear;

  float t = aShape.x, side = aShape.y * 2.0 - 1.0;
  float a = aOwn.x * 6.2831853;
  vec2 lean = vec2(cos(a), sin(a)) * (0.18 + 0.62 * aOwn.z * mix(1.0, 0.75, turf)) * mix(1.0, 0.45, seed);
  float wind = length(uWind.xz), g = gustAt(xz);
  vec2 wd = uWind.xz / max(wind, 0.1);
  float soft = smoothstep(0.03, 0.22, lay.y);
  lean += wd * soft * (0.05 * wind * g + 0.05 * sin(uTime * (3.4 + aOwn.y * 2.0) + a + dot(xz, wd) * 1.7) * min(wind * 0.4, 1.0));
  float l2 = min(length(lean), 0.94);
  lean *= l2 / max(length(lean), 1e-3);
  // The blade starts upright and curls over; its length stays the same.
  vec2 arc = lean * t * t * len;
  float rise = t * len * sqrt(1.0 - 0.72 * l2 * l2 * t);
  vec3 tangent = normalize(vec3(lean.x * 2.0 * t, 1.0 - 0.5 * l2 * t, lean.y * 2.0 * t));
  // Blades turn partly toward the eye: edge-on they would vanish.
  vec2 across = vec2(-sin(a), cos(a)), facing = normalize(vec2(eye.z, -eye.x) + 1e-4);
  across = normalize(mix(across, facing * (dot(across, facing) < 0.0 ? -1.0 : 1.0), 0.55));
  float w = mix(0.0024, 0.0050, smoothstep(0.02, 0.22, lay.y)) * uGrade.x * inversesqrt(share) * (0.75 + 0.5 * aOwn.z);
  float form = mix(1.0 - 0.75 * t * t, t > 0.5 ? 1.15 : 0.32, seed);
#ifdef BLOOM
  form = t < 0.85 ? 0.4 : 1.0;
#endif
  w = max(w * form, dist * uGrade.z * 0.55) * step(1e-4, grow) * min(grow * 4.0, 1.0);
  vec3 s3 = vec3(across.x, 0.0, across.y);
  plantP = root + up * rise + vec3(arc.x, dot(arc, slope), arc.y) + s3 * side * w * 0.5 - up * (0.004 + 0.003 * max(uGrade.x - 6.0, 0.0));
  vec3 face = cross(s3, tangent);
  face *= dot(face, eye) < 0.0 ? -1.0 : 1.0;
  plantN = normalize(up * mix(0.85, 1.7, turf) + face * 0.65 + s3 * side * 0.30);

  // Toward the edge of the grass, colour and light run into those of the bare ground beyond.
  // The wide tufts far off (AFAR) are little more than ground standing up: brighter they would be white ticks on it.
  float tuft = step(6.0, uGrade.x);
  float edge = max(smoothstep(0.15, 0.72, dist / uFar), 0.8 * tuft) * (1.0 - turf);
  plantN = normalize(mix(plantN, up, 0.95 * edge));
  float v = 0.80 + 0.40 * fract(aOwn.y * 7.31 + aOwn.w * 3.7);
  // Fresh growth below, straw toward the tip; how much depends on the place and on the blade.
  float straw = clamp(lay.w * 1.25 + (fract(aOwn.z * 17.9) - 0.5) * 0.7, 0.0, 1.0) * (1.0 - turf);
  vec3 wild = mix(base * vec3(0.97, 1.05, 0.88), base * 0.5 + vec3(0.118, 0.092, 0.048) * (0.85 + 0.95 * uGold), straw * (0.45 + 0.55 * t));
  wild = mix(wild, base * 0.4 + vec3(0.150, 0.118, 0.066), seed * smoothstep(0.45, 0.8, t));
  wild = mix(wild, base * (1.0 - 0.2 * tuft), 0.9 * edge);
#ifdef BLOOM
  wild = bloom > 0.0 ? vec3(0.60, 0.58, 0.50) : vec3(0.60, 0.42, 0.02);
#endif
  vec3 mowed = base * mix(vec3(1.0), vec3(1.16, 1.08, 0.9), fract(aOwn.z * 23.1) * 0.7) * 1.06;
  // Mowing stripes: blades lean away from the eye or toward it (terrain.ts draws the same on the ground).
  vec2 look = normalize(-eye.xz + 1e-4);
  mowed *= 1.0 + 0.17 * dot(look, uMow) * (tone.a * 2.0 - 1.0) * step(0.01, abs(tone.a - 0.5)) * smoothstep(0.9, 0.25, abs(eye.y) / max(dist, 0.01));
  vTint = mix(wild, mowed, turf) * v * mix(mix(mix(0.42, 0.74, turf), 1.0, edge), 1.08, t);
  vec2 luv = xz / uHoleSize + 0.5;
  vec3 light = textureLod(uLightMap, luv, 0.0).rgb;
  vPlant = vec4(mix(mix(mix(0.50, 0.80, turf), 1.0, edge), 1.0, t), light.r, light.g, 1.0 - 0.85 * edge);
  plantSky();
`;

export interface GrassActor extends Actor {
  /** Grass lies low around this point, so that a ball in the rough can be seen; null switches it off. */
  keepClear: THREE.Vector3 | null;
  /** Bytes of GPU memory held by the textures of this module. */
  readonly textureBytes: number;
}

class Patches {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.Material>;
  private readonly tiles: Float32Array<ArrayBuffer>;
  private readonly attr: THREE.InstancedBufferAttribute;
  private readonly grade: Grade;
  private readonly lay: Lay;
  private readonly from: number;
  private readonly to: number;
  readonly uniforms: Record<string, THREE.IUniform>;
  private readonly box = new THREE.Box3();
  private readonly span = { lo: 0, hi: 0, length: 0 };

  constructor(q: Quality, all: Grade[], index: number, lay: Lay, common: Record<string, THREE.IUniform>) {
    this.lay = lay;
    const g = (this.grade = all[index]!);
    this.to = g.to * q.grassRadius;
    const next = g.bloom || all[index + 1]?.bloom ? undefined : all[index + 1];
    this.from = (g.from ?? (index ? all[index - 1]!.to : 0)) * q.grassRadius;
    this.uniforms = {
      ...common,
      uLay: { value: lay.texture },
      uTone: { value: lay.toneTexture },
      uLaySize: { value: new THREE.Vector2(lay.n, lay.cell) },
      uReach: {
        value: new THREE.Vector4(
          index ? this.from * (1 - BAND) : -1,
          index ? this.from : 0,
          this.to * (next ? 1 - BAND : 0.45),
          this.to,
        ),
      },
      uGrade: { value: new THREE.Vector3(g.wide, next ? Math.min((next.per / g.per) * 1.35, 1) : 0.45, 0) },
    };
    const geo = patch(g, 11 + index);
    const across = Math.ceil((this.to * 2) / g.tile) + 2;
    this.tiles = new Float32Array(across * across * 4);
    this.attr = new THREE.InstancedBufferAttribute(this.tiles, 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aTile', this.attr);
    this.mesh = new THREE.Mesh(
      geo,
      plantMaterial({
        key: g.bloom ? 'bloom' : 'blades',
        uniforms: this.uniforms,
        vertexHead: (g.bloom ? '#define BLOOM\n' : '') + VERTEX_HEAD,
        vertex: VERTEX,
        fragmentHead: 'varying float vLit;',
        fragment: 'diffuseColor = vec4(vTint, 1.0); plantLit = vLit;',
        live: true,
        sheen: true,
      }),
    );
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
  }

  /** Pick the patches in view. Turf shorter than `least` is left to the ground shader. */
  cull(p: THREE.Vector3, f: THREE.Frustum, half: number): void {
    const { tile } = this.grade;
    const { box, span, tiles } = this;
    const least = this.from ? 0.02 : 0;
    let n = 0;
    const i0 = Math.floor((p.x - this.to) / tile);
    const i1 = Math.floor((p.x + this.to) / tile);
    const j0 = Math.floor((p.z - this.to) / tile);
    const j1 = Math.floor((p.z + this.to) / tile);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = i * tile;
        const z = j * tile;
        const dx = Math.max(x - p.x, p.x - x - tile, 0);
        const dz = Math.max(z - p.z, p.z - z - tile, 0);
        if (dx * dx + dz * dz > this.to * this.to) continue;
        const fx = Math.max(p.x - x, x + tile - p.x);
        const fz = Math.max(p.z - z, z + tile - p.z);
        if (Math.abs(x + tile / 2) > half || Math.abs(z + tile / 2) > half) continue;
        this.lay.span(x, z, tile, span);
        if (span.length <= least) continue;
        const up = Math.max(p.y - span.hi, span.lo - p.y, 0);
        if (dx * dx + dz * dz + up * up > this.to * this.to) continue;
        const deep = Math.max(p.y - span.lo, span.hi - p.y);
        if (fx * fx + fz * fz + deep * deep < (this.from * (1 - BAND)) ** 2) continue;
        box.min.set(x - 0.3, span.lo - 0.1, z - 0.3);
        box.max.set(x + tile + 0.3, span.hi + 0.8, z + tile + 0.3);
        if (!f.intersectsBox(box)) continue;
        tiles.set([x, z, tile, (Math.abs(i * 73 + j * 151) >> 1) & 3], n * 4);
        n++;
      }
    }
    this.mesh.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
    this.attr.clearUpdateRanges();
    this.attr.addUpdateRange(0, n * 4);
    this.attr.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

class Grass implements GrassActor {
  readonly object = new THREE.Group();
  keepClear: THREE.Vector3 | null = null;
  readonly textureBytes: number;
  private readonly lays: Lay[];
  private readonly patches: Patches[];
  private readonly items: Items;
  private readonly frustum = new THREE.Frustum();
  private readonly m = new THREE.Matrix4();
  private readonly seen = new THREE.Matrix4();
  private readonly clear = new THREE.Vector4(0, 0, 0.45, 0);
  private readonly lane = new THREE.Vector2();
  private readonly half: number;

  constructor(w: World, ground: Ground, items: Items) {
    const q = w.quality;
    this.half = w.hole!.n / 2 - 1;
    const near = GRADES[q.tier];
    const open = !!ground.meadow || !!w.hole!.json.ragged;
    const afar = open ? AFAR[q.tier].filter((g) => !g.bloom || ground.meadow) : [];
    const all = [...near, ...afar];
    const reach = q.grassRadius * all[open ? near.length : near.length - 1]!.to;
    this.lays = [new Lay(ground, q.grassRadius), ...(open ? [new Lay(ground, reach, 2)] : [])];
    const common = {
      uClear: { value: this.clear },
      uLane: { value: this.lane },
      uGold: { value: ground.meadow?.cured ?? 0 },
      uMow: { value: new THREE.Vector2(...ground.mow) },
      uFar: { value: reach },
    };
    this.patches = all.map((_, i) => new Patches(q, all, i, this.lays[i < near.length ? 0 : 1]!, common));
    this.items = items;
    this.object.add(...this.patches.map((p) => p.mesh), items.object);
    this.textureBytes = this.lays.reduce((n, l) => n + l.bytes, items.textureBytes);
  }

  update(_dt: number, w: World): void {
    const cam = w.camera;
    const at = this.keepClear;
    const { x, y, z, w: far } = this.items.giveWay(at, cam.position);
    // Sedge stands knee-high: the feet beside the ball and the ground before it stay in sight too.
    const deep = !!w.hole!.json.ragged && x < 1e4;
    if (at) this.clear.set(at.x, at.z, deep ? 0.85 : 0.45, 1);
    else this.clear.w = 0;
    this.lane.set(deep ? z - x : 0, deep ? far - y : 0);
    const px = (2 * Math.tan((cam.fov * Math.PI) / 360)) / w.post.target.height;
    for (const p of this.patches) (p.uniforms.uGrade!.value as THREE.Vector3).z = px;
    let moved = false;
    for (const l of this.lays) moved = l.centre(cam.position.x, cam.position.z) || moved;
    this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const turned = moved || !this.m.equals(this.seen);
    if (turned) {
      this.seen.copy(this.m);
      this.frustum.setFromProjectionMatrix(this.m);
      for (const p of this.patches) p.cull(cam.position, this.frustum, this.half);
    }
    this.items.update(cam.position, this.frustum, w.focus, turned);
  }

  dispose(): void {
    this.patches.forEach((p) => p.dispose());
    this.items.dispose();
    this.lays.forEach((l) => l.dispose());
  }
}

export async function create(w: World): Promise<GrassActor> {
  const hole = w.hole!;
  const { data, width } = w.land!.small;
  const photo = new Photo(data, width, hole.n);
  const ground = new Ground(hole, photo);
  return new Grass(w, ground, await Items.load(w, ground));
}
