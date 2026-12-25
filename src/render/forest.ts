/**
 * The forest. Every tree the lidar found stands where it stands, as tall and as wide as it is; this file gives each a
 * model, a size, a turn and its light. stand.ts draws them: meshes near the camera, then pictures of the meshes
 * (impostors.ts). Beyond the hole's square, groups of the same pictures cover the hills where the aerial photo shows trees.
 * Aspens, willows and what a fire left (groves.ts, deadfall.ts) have models and textures of their own, loaded where they grow.
 */
import * as THREE from 'three';
import { httpFetcher, type Hole } from '../course/hole.ts';
import type { Heightfield } from '../course/heightfield.ts';
import { planes8 } from '../course/planes.ts';
import { TreeKind } from '../course/trees.ts';
import { Deadfall } from './deadfall.ts';
import { Chunks, STRIDE } from './flora.ts';
import { leafUniforms } from './foliage.ts';
import { cloneAt, GROVE_LOGS, GROVES, isGrove, LEAFLESS, pickGrove } from './groves.ts';
import type { Model } from './impostors.ts';
import { ringGround } from './sector.ts';
import { shared } from './shared.ts';
import { loadModels, loadStock, Stand, type Planted, type Stock } from './stand.ts';
import type { Actor, World } from './world.ts';

/** Order of the models; the index is what impostors and instances carry. */
const MODELS = [
  'lodgepole_0',
  'lodgepole_1',
  'lodgepole_2',
  'spruce_0',
  'spruce_1',
  'spruce_2',
  'snag_0',
  'snag_1',
  'snag_2',
  'young_0',
  'young_1',
  'young_2',
] as const;
const CHUNK = 32;
const RING_CHUNK = 256;
/** Radius of the patch that one group of five trees covers: on the hills around, and where it stands for real trees. */
const PATCH = 8.5;
const HAND = 5.2;

/** Which model stands for a tree: by kind, size, shape and how crowded it is. */
export function pickModel(kind: number, h: number, r: number, crowd: number, rnd: number): number {
  const slim = r / Math.max(h, 1);
  if (kind === TreeKind.snag) return h < 8 ? 8 : rnd < 0.42 ? 6 : rnd < 0.86 ? 7 : 8;
  if (kind === TreeKind.spruce)
    return slim < 0.11 ? 3 : slim > 0.2 ? (rnd < 0.6 ? 4 : 5) : 3 + Math.floor(rnd * 2.999);
  // Lodgepoles below about 11 m are the dense young stands that followed the fires of 1988.
  if (kind === TreeKind.young || h < 9.5 + rnd * 3)
    return h < 3.8 ? 10 : h > 7 ? (rnd < 0.7 ? 11 : 9) : rnd < 0.45 ? 9 : rnd < 0.75 ? 10 : 11;
  return crowd > 5 ? (rnd < 0.7 ? 0 : 1) : crowd > 2 ? (rnd < 0.7 ? 1 : 0) : rnd < 0.65 ? 2 : 1;
}

/** Surface height raster of ground plus crowns, to find how far up each tree is shaded by its neighbours. */
class Canopy {
  static readonly CELL = 2;
  private readonly n: number;
  private readonly half: number;
  private readonly top: Float32Array;

  constructor(hole: Hole) {
    const c = Canopy.CELL;
    const n = (this.n = Math.ceil(hole.n / c));
    this.half = hole.n / 2;
    this.top = new Float32Array(n * n);
    const g = hole.ground;
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) this.top[j * n + i] = g.post(i * c + 1, j * c + 1);
    const t = hole.trees;
    for (let k = 0; k < t.count; k++) {
      if (t.kind[k] === TreeKind.burnt) continue; // a bare trunk shades nobody
      const x = t.x[k]!;
      const z = t.z[k]!;
      const y = g.height(x, z) + t.height[k]! * 0.86;
      const r = Math.min(t.radius[k]!, 2.4);
      const i0 = Math.max(Math.floor((x - r + this.half) / c), 0);
      const i1 = Math.min(Math.floor((x + r + this.half) / c), n - 1);
      const j0 = Math.max(Math.floor((z - r + this.half) / c), 0);
      const j1 = Math.min(Math.floor((z + r + this.half) / c), n - 1);
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) if (this.top[j * n + i]! < y) this.top[j * n + i] = y;
    }
    // A handful of trees roofs about ten metres.
    for (const h of t.clumps) {
      const y = g.height(h.x, h.z) + h.height * 0.8;
      for (let k = -2; k <= 2; k++)
        for (let l = -2; l <= 2; l++) {
          const i = Math.floor((h.x + this.half) / c) + l;
          const j = Math.floor((h.z + this.half) / c) + k;
          if (i >= 0 && j >= 0 && i < n && j < n && this.top[j * n + i]! < y) this.top[j * n + i] = y;
        }
    }
  }

  /** Height above which the sun gets past everything within 170 m of (x, z). */
  shade(x: number, z: number, from: number, dx: number, dz: number, tan: number): number {
    let s = -Infinity;
    for (let d = from; d < 170; d += d < 40 ? 2 : 4) {
      const i = Math.floor((x + dx * d + this.half) / Canopy.CELL);
      const j = Math.floor((z + dz * d + this.half) / Canopy.CELL);
      if (i < 0 || j < 0 || i >= this.n || j >= this.n) break;
      s = Math.max(s, this.top[j * this.n + i]! - d * tan);
    }
    return s;
  }
}

/** Same for the hills around: height above which the sun clears the skyline of the 8 m ring. */
function hillShade(f: Heightfield, x: number, z: number, dx: number, dz: number, tan: number): number {
  let s = -Infinity;
  const h = f.size / 2;
  for (let d = 60; d < 3000; d += 8 + d * 0.02) {
    const px = x + dx * d;
    const pz = z + dz * d;
    if (Math.abs(px) > h || Math.abs(pz) > h) break;
    s = Math.max(s, f.post(Math.round((px + h) / f.cell), Math.round((pz + h) / f.cell)) - d * tan);
  }
  return s;
}

export interface ForestActor extends Actor {
  /** Trees between the camera and this point turn see-through, so the player is never hidden; null switches it off. */
  keepClear: THREE.Vector3 | null;
  /** Bytes of GPU memory held by the forest's own textures. */
  readonly textureBytes: number;
}

const hash = (x: number, z: number) => {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

class Forest implements ForestActor {
  readonly object = new THREE.Group();
  keepClear: THREE.Vector3 | null = null;
  readonly textureBytes: number;
  private readonly stands: Stand[] = [];
  private readonly deadfall: Deadfall | null = null;
  private readonly cleared = new THREE.Vector3(NaN, NaN, NaN);
  private readonly frustum = new THREE.Frustum();
  private readonly m = new THREE.Matrix4();
  private readonly seen = new THREE.Matrix4();
  private readonly lit = new THREE.Vector3(NaN);
  private readonly screen = new THREE.Vector2();
  private readonly hole: Hole;
  private readonly ring: Heightfield;
  private readonly canopy: Canopy;
  /** Way to the sun over the ground, and the tangent of its height. */
  private readonly sun: [dx: number, dz: number, tan: number];

  constructor(w: World, pines: Stock, groves: { stock: Stock; logs: Model[] } | null, wooded: Uint8Array) {
    const q = w.quality;
    const hole = (this.hole = w.hole!);
    const { ring4, ringLight, sector } = w.land!;
    this.ring = ringGround(ring4.field, sector);
    this.canopy = new Canopy(hole);
    const s = shared.uSunDir.value;
    const flat = Math.hypot(s.x, s.z) || 1;
    this.sun = [s.x / flat, s.z / flat, s.y / flat];

    const own = (grove: boolean) =>
      Array.from(hole.trees.kind.keys()).filter((i) => isGrove(hole.trees.kind[i]!) === grove);
    const { models } = pines;
    const around = this.surround(wooded, ringLight[0]!, q.ringTrees, models);
    const hands = this.hands((k) => !isGrove(k), models, pickModel);
    this.stands.push(
      new Stand(w.renderer, q, pines, this.plant(own(false), models, pickModel), join(around, hands)),
    );
    if (groves) {
      const { stock, logs } = groves;
      const trees = this.plant(own(true), stock.models, pickGrove);
      this.stands.push(new Stand(w.renderer, q, stock, trees, this.hands(isGrove, stock.models, pickGrove)));
      this.deadfall = new Deadfall(hole, q, logs, stock);
      this.object.add(this.deadfall.object);
    }
    this.object.add(...this.stands.map((k) => k.object));
    this.textureBytes = this.stands.reduce((n, k) => n + k.textureBytes, 0);
  }

  private hill(x: number, z: number): number {
    return hillShade(this.ring, x, z, ...this.sun);
  }

  /** Give every lidar tree a model, a size, a turn, and its light. */
  private plant(own: readonly number[], models: Model[], pick: Pick): Planted {
    const { hole, sun } = this;
    const t = hole.trees;
    const g = hole.ground;
    const y = new Float32Array(t.count);
    for (const i of own) {
      const [h, gx, gz] = g.sample(t.x[i]!, t.z[i]!);
      // On a slope the downhill side of the foot must still reach the ground: the thicker the trunk, the deeper.
      y[i] = h - Math.min(Math.hypot(gx, gz), 1.6) * THREE.MathUtils.clamp(t.height[i]! * 0.02, 0.12, 0.42);
    }
    const chunks = new Chunks(
      own.length,
      CHUNK,
      (k) => [t.x[own[k]!]!, t.z[own[k]!]!],
      (k) => [y[own[k]!]! - 1, y[own[k]!]! + t.height[own[k]!]! + 1, 2.5],
    );
    const data = new Float32Array(own.length * STRIDE);
    let hill = 0;
    let c = 0;
    chunks.order.forEach((n, k) => {
      const i = own[n]!;
      if (k === chunks.list[c]?.from) {
        const b = chunks.list[c++]!.box;
        hill = this.hill((b.min.x + b.max.x) / 2, (b.min.z + b.max.z) / 2);
      }
      const x = t.x[i]!;
      const z = t.z[i]!;
      const h = t.height[i]!;
      const byte = t.tint[i]! / 255;
      const rnd = t.kind[i] === TreeKind.aspen ? cloneAt(x, z, byte) : byte;
      const turn = hash(x, z);
      let crowd = -1;
      t.near(x, z, 6, () => void crowd++);
      const model = pick(t.kind[i]!, h, t.radius[i]!, crowd, turn);
      const m = models[model]!;
      const sH = h / m.height;
      // Touching crowns come out of the lidar as one wide one: keep the model's figure within reason.
      const sR = THREE.MathUtils.clamp(t.radius[i]! / m.radius, sH * 0.8, sH * (model >= 9 ? 1.7 : 1.45));
      const line = Math.max(this.canopy.shade(x, z, 2.5 + t.radius[i]!, ...sun), hill);
      const o = k * STRIDE;
      data[o] = x;
      data[o + 1] = y[i]!;
      data[o + 2] = z;
      data[o + 3] = turn * Math.PI * 2;
      data[o + 4] = sH;
      data[o + 5] = sR;
      data[o + 6] = 1;
      data[o + 7] = rnd;
      data[o + 8] = THREE.MathUtils.clamp((line - y[i]!) / h, -0.3, 1.3);
      data[o + 9] = hole.plane(hole.light[1]!, x, z) / 255;
      data[o + 10] = h;
      data[o + 11] = model;
    });
    return { chunks, data };
  }

  /** Handfuls of trees too far from play to stand singly; the kinds that `mine` picks. */
  private hands(mine: (kind: number) => boolean, models: Model[], pick: Pick): Planted {
    const { hole } = this;
    const c = hole.trees.clumps.filter((k) => mine(k.kind));
    // The slope across the whole handful: at the edge of a cliff that of a single point would throw trees into the air.
    const g = hole.ground;
    const lean = (a: number, b: number) => THREE.MathUtils.clamp((b - a) / (HAND * 2), -1.2, 1.2);
    const foot = c.map(({ x, z }) => {
      const [w, e] = [g.height(x - HAND, z), g.height(x + HAND, z)];
      const [n, s] = [g.height(x, z - HAND), g.height(x, z + HAND)];
      return [Math.min(g.height(x, z), (w + e + n + s) / 4), lean(w, e), lean(n, s)] as const;
    });
    const chunks = new Chunks(
      c.length,
      CHUNK * 2,
      (i) => [c[i]!.x, c[i]!.z],
      (i) => [foot[i]![0] - 5, foot[i]![0] + 28, 8],
    );
    const data = new Float32Array(c.length * STRIDE);
    chunks.order.forEach((i, k) => {
      const { x, z, height, radius, kind } = c[i]!;
      const [y, gx, gz] = foot[i]!;
      const rnd = hash(x, z);
      const model = pick(kind, height, radius, 4, rnd);
      const m = models[model]!;
      const sH = height / m.height;
      const line = Math.max(this.canopy.shade(x, z, 7, ...this.sun), this.hill(x, z));
      const sR = THREE.MathUtils.clamp(radius / m.radius, sH * 0.9, sH * 1.7);
      const shade = THREE.MathUtils.clamp((line - y) / height, 0.1, 1.3);
      const sky = hole.plane(hole.light[1]!, x, z) / 255;
      data.set([x, y - 0.4, z, HAND, sH, sR, gx, gz, shade, sky, height, model], k * STRIDE);
    });
    return { chunks, data };
  }

  /** Spread groups of trees over the wooded parts of the ring, and over corners the tree list left out. */
  private surround(canopy: Uint8Array, light: Uint8Array, budget: number, models: Model[]): Planted {
    const { hole, ring } = this;
    const n = 512;
    const cell = ring.size / n;
    const half = ring.size / 2;
    const inner = hole.n / 2;
    const want = new Float32Array(n * n);
    const t = hole.trees;
    let sum = 0;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const c = canopy[j * n + i]! / 255;
        if (c < 0.12) continue;
        const x = (i + 0.5) * cell - half;
        const z = (j + 0.5) * cell - half;
        const out = Math.max(Math.abs(x), Math.abs(z));
        if (out < inner) {
          if (
            hole.trees.clumps.length ||
            out < inner * 0.55 ||
            c < 0.4 ||
            hole.distance('fairway', x, z) > -7.5 ||
            hole.plane(hole.cover[0]!, x, z) < 110 ||
            hole.plane(hole.light[2]!, x, z) > 20
          )
            continue;
          let any = false;
          t.near(x, z, 13, () => void (any = true));
          if (any) continue;
        }
        // Dense where single trees can be told apart, thinner where ridges stack up behind each other.
        const d = Math.max(out - inner, 0);
        want[j * n + i] = c * (1 / (1 + (d / 520) ** 1.6) + 0.1);
        sum += want[j * n + i]!;
      }
    }
    const k = budget / Math.max(sum, 1);
    // 5 trees over 64 square metres are a closed stand; more would only cost.
    const most = 0.95;
    const at: number[] = [];
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const e = Math.min(want[j * n + i]! * k, most);
        if (e > 0 && hash(i + 0.5, j + 0.25) < e) at.push(j * n + i);
      }
    }
    const x = new Float32Array(at.length);
    const z = new Float32Array(at.length);
    at.forEach((c, i) => {
      x[i] = ((c % n) + 0.2 + 0.6 * hash(c, 1.5)) * cell - half;
      z[i] = (Math.floor(c / n) + 0.2 + 0.6 * hash(c, 2.5)) * cell - half;
    });
    const ground = (i: number) =>
      (Math.max(Math.abs(x[i]!), Math.abs(z[i]!)) < inner - 1 ? hole.ground : ring).sample(x[i]!, z[i]!);
    const y = Float32Array.from(x, (_, i) => ground(i)[0]);
    const chunks = new Chunks(
      at.length,
      RING_CHUNK,
      (i) => [x[i]!, z[i]!],
      (i) => [y[i]! - 6, y[i]! + 30, 10],
    );
    const data = new Float32Array(at.length * STRIDE);
    chunks.order.forEach((i, o) => {
      const c = at[i]!;
      const [h0, gx, gz] = ground(i);
      // Stand age changes from slope to slope; sizes and kinds come from the trees that were measured.
      const patch =
        Math.floor(x[i]! / 190 + 3 * hash(Math.floor(z[i]! / 230), 7)) * 57 + Math.floor(z[i]! / 210);
      let pick = -1;
      let h = 11;
      let kind: number = TreeKind.lodgepole;
      if (t.count) {
        for (let k = 0; k < 4; k++) {
          const p = Math.floor(hash(patch + k * 0.37, i * 0.713 + k) * t.count);
          // Lean toward one age within a patch.
          if (
            pick < 0 ||
            Math.abs(t.height[p]! - (6 + 14 * hash(patch, 3))) <
              Math.abs(t.height[pick]! - (6 + 14 * hash(patch, 3)))
          )
            pick = p;
        }
        h = Math.max(t.height[pick]!, 5);
        kind = t.kind[pick]!;
        if ((kind === TreeKind.snag && hash(i, 4) < 0.6) || isGrove(kind)) kind = TreeKind.lodgepole;
      }
      const model = pickModel(kind, h, h * 0.13, 3, hash(i, 9));
      const m = models[model]!;
      const sH = h / m.height;
      const f = o * STRIDE;
      const sun = light[c]! / 255;
      data[f] = x[i]!;
      data[f + 1] = h0 - 0.5;
      data[f + 2] = z[i]!;
      data[f + 3] = PATCH;
      data[f + 4] = sH;
      data[f + 5] = sH * (1.15 + 0.35 * hash(i, 5));
      data[f + 6] = gx;
      data[f + 7] = gz;
      // In a closed stand the lower crown sits in shade; where hills block the sun, all of it does.
      data[f + 8] = THREE.MathUtils.lerp(
        1.3,
        0.1 + 0.42 * (canopy[c]! / 255),
        THREE.MathUtils.smoothstep(sun, 0.05, 0.6),
      );
      data[f + 9] = 0.45;
      data[f + 10] = h;
      data[f + 11] = model;
    });
    return { chunks, data };
  }

  update(_dt: number, w: World): void {
    const cam = w.camera;
    this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    // The player can move or be switched while the camera stands still.
    const k = this.keepClear;
    const c = this.cleared;
    const moved = k ? !(k.distanceToSquared(c) < 0.01) : !Number.isNaN(c.x);
    if (moved || !this.m.equals(this.seen)) {
      if (k) c.copy(k);
      else c.setScalar(NaN);
      this.seen.copy(this.m);
      this.frustum.setFromProjectionMatrix(this.m);
      for (const s of this.stands) s.cull(cam.position, this.frustum, k);
      const high = w.renderer.getDrawingBufferSize(this.screen).y;
      this.deadfall?.cull(cam.position, this.frustum, 2 / (cam.projectionMatrix.elements[5]! * high));
    }
    const dx = w.focus.x - this.lit.x;
    const dz = w.focus.z - this.lit.z;
    if (!(dx * dx + dz * dz < 4)) {
      this.lit.copy(w.focus);
      for (const s of [...this.stands, ...(this.deadfall ? [this.deadfall] : [])])
        s.cast(w.focus, w.quality.shadowRadius);
    }
  }

  dispose(): void {
    for (const s of this.stands) s.dispose();
    this.deadfall?.dispose();
  }
}

type Pick = (kind: number, h: number, r: number, crowd: number, rnd: number) => number;

function join(a: Planted, b: Planted): Planted {
  const n = a.data.length / STRIDE;
  const data = new Float32Array(a.data.length + b.data.length);
  data.set(a.data);
  data.set(b.data, a.data.length);
  const more = b.chunks.list.map((c) => ({ ...c, from: c.from + n, to: c.to + n }));
  return { chunks: { list: [...a.chunks.list, ...more] }, data };
}

export async function create(w: World): Promise<ForestActor> {
  const hole = w.hole!;
  const q = w.quality;
  const { kind, fallen } = hole.trees;
  const [pines, groves, canopy] = await Promise.all([
    loadStock(w.renderer, q, MODELS, 'flora-trees', 'flora-branches'),
    kind.some(isGrove) || fallen.length
      ? Promise.all([
          loadStock(w.renderer, q, GROVES, 'flora-groves', 'flora-groves', {
            bare: LEAFLESS,
            uniforms: leafUniforms(hole.json.light.date),
          }),
          loadModels('flora-groves', GROVE_LOGS),
        ]).then(([stock, logs]) => ({ stock, logs }))
      : null,
    httpFetcher(`holes/${hole.json.id}/canopy4.bin`).then((b) => planes8(b, 512, 1)),
  ]);
  return new Forest(w, pines, groves, canopy[0]!);
}
