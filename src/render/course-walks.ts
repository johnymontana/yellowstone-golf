/**
 * Boardwalks and bridges. `layDecks` turns the mapped lines into deck profiles (no three.js, so tests and the
 * ball can use it); `Walks` draws them: single planks near the camera, one textured strip with the same
 * planks beyond that.
 */
import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';
import { Surface } from '../course/surfaces.ts';
import type { XZ } from '../course/types.ts';
import { Builder, rand, type P3 } from './course-parts.ts';
import type { Quality } from './quality.ts';
import { attach } from './shared.ts';

/** One plank and its gap, metres along the walk. */
export const PITCH = 0.148;
const HALF = 1;
const THICK = 0.045;
/** Slope above which a walk becomes a stair. */
const STAIR = 0.42;

/** A wooden deck, sampled once per plank. */
export interface Deck {
  n: number;
  x: Float32Array;
  z: Float32Array;
  /** Unit direction of travel. */
  dx: Float32Array;
  dz: Float32Array;
  /** Top of the planks. */
  y: Float32Array;
  /** Highest ground (or water) under the plank. */
  ground: Float32Array;
  /** Curvature, 1/m: planks are cut to a wedge on bends. */
  bend: Float32Array;
  rail: Uint8Array;
  /** 0 where another deck already covers this spot. */
  use: Uint8Array;
  half: number;
}

export interface RoadBridge {
  pts: { x: number; z: number; y: number; bed: number }[];
  width: number;
}

const FOOT_KINDS = new Set([
  'path',
  'footway',
  'pedestrian',
  'steps',
  'track',
  'cycleway',
  'bridleway',
  'corridor',
]);
const ROAD_WIDTH: Record<string, number> = {
  motorway: 11,
  trunk: 9.6,
  primary: 9.4,
  secondary: 9,
  tertiary: 8,
  unclassified: 6.5,
  residential: 6.5,
  service: 5.4,
};

/** Points every `step` metres along a line, corners eased. */
export function resample(line: XZ[], step: number, ease = 1.6): { x: number; z: number }[] {
  const p: XZ[] = [];
  const n = line.length;
  for (let i = 0; i < n; i++) {
    const c = line[i]!;
    if (i === 0 || i === n - 1) {
      p.push(c);
      continue;
    }
    const a = line[i - 1]!;
    const b = line[i + 1]!;
    const la = Math.hypot(a[0] - c[0], a[1] - c[1]);
    const lb = Math.hypot(b[0] - c[0], b[1] - c[1]);
    if (la < 1e-3 || lb < 1e-3) continue;
    const d = Math.min(ease, la * 0.45, lb * 0.45);
    const s: XZ = [c[0] + ((a[0] - c[0]) * d) / la, c[1] + ((a[1] - c[1]) * d) / la];
    const e: XZ = [c[0] + ((b[0] - c[0]) * d) / lb, c[1] + ((b[1] - c[1]) * d) / lb];
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      const u = 1 - t;
      p.push([
        u * u * s[0] + 2 * u * t * c[0] + t * t * e[0],
        u * u * s[1] + 2 * u * t * c[1] + t * t * e[1],
      ]);
    }
  }
  const out: { x: number; z: number }[] = [];
  let left = 0;
  for (let i = 0; i < p.length - 1; i++) {
    const [ax, az] = p[i]!;
    const [bx, bz] = p[i + 1]!;
    const l = Math.hypot(bx - ax, bz - az);
    if (l < 1e-6) continue;
    let s = left;
    for (; s <= l; s += step) out.push({ x: ax + ((bx - ax) * s) / l, z: az + ((bz - az) * s) / l });
    left = s - l;
  }
  return out;
}

/** Pieces of a line that lie inside the hole's square. */
export function clip(line: XZ[], half: number): XZ[][] {
  const out: XZ[][] = [];
  let cur: XZ[] = [];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    // The stretch of a-b, as fractions, that lies between each pair of borders.
    let t0 = 0;
    let t1 = 1;
    for (const k of [0, 1] as const) {
      const d = b[k] - a[k];
      if (Math.abs(d) < 1e-9) {
        if (Math.abs(a[k]) > half) t1 = -1;
        continue;
      }
      const p = (-half - a[k]) / d;
      const q = (half - a[k]) / d;
      t0 = Math.max(t0, Math.min(p, q));
      t1 = Math.min(t1, Math.max(p, q));
    }
    if (t1 <= t0) continue;
    if (t0 > 0 || !cur.length) cur = [[a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0]];
    if (cur.length === 1) out.push(cur);
    cur.push([a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1]);
    if (t1 < 1) cur = [];
  }
  return out;
}

function smooth(a: Float32Array, sigma: number): void {
  // Three box passes come close to a Gaussian.
  const r = Math.max(1, Math.round(sigma * 0.98));
  const n = a.length;
  const b = new Float32Array(n);
  for (let k = 0; k < 3; k++) {
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += a[Math.min(Math.max(i, 0), n - 1)]!;
    for (let i = 0; i < n; i++) {
      b[i] = sum / (2 * r + 1);
      sum += a[Math.min(i + r + 1, n - 1)]! - a[Math.max(i - r, 0)]!;
    }
    a.set(b);
  }
}

function layDeck(hole: Hole, line: XZ[], half: number, railed: boolean): Deck | null {
  const p = resample(line, PITCH);
  const n = p.length;
  if (n < 6) return null;
  const f = () => new Float32Array(n);
  const d: Deck = {
    n,
    x: f(),
    z: f(),
    dx: f(),
    dz: f(),
    y: f(),
    ground: f(),
    bend: f(),
    rail: new Uint8Array(n),
    use: new Uint8Array(n).fill(1),
    half,
  };
  const wet = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const a = p[Math.max(i - 3, 0)]!;
    const b = p[Math.min(i + 3, n - 1)]!;
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    d.x[i] = p[i]!.x;
    d.z[i] = p[i]!.z;
    d.dx[i] = (b.x - a.x) / l;
    d.dz[i] = (b.z - a.z) / l;
    let g = -Infinity;
    for (const s of [-0.95, -0.5, 0, 0.5, 0.95])
      g = Math.max(g, hole.ground.height(p[i]!.x - d.dz[i]! * s * half, p[i]!.z + d.dx[i]! * s * half));
    d.ground[i] = g;
    if (hole.natural(p[i]!.x, p[i]!.z) === Surface.water) wet[i] = 1;
  }
  for (let i = 3; i < n - 3; i++)
    d.bend[i] = (d.dx[i - 3]! * d.dz[i + 3]! - d.dz[i - 3]! * d.dx[i + 3]!) / (6 * PITCH);

  // Rivers: carry the deck from bank to bank, a person's height of air or so above the water.
  const base = Float32Array.from(d.ground);
  for (let i = 0; i < n;) {
    if (!wet[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && wet[j]) j++;
    const long = (j - i) * PITCH;
    if (long > 2.5) {
      const reach = Math.round(1.5 / PITCH);
      const a = Math.max(i - reach, 0);
      const b = Math.min(j + reach, n - 1);
      const lift = Math.min(1.1, 0.35 + long * 0.05);
      for (let k = a; k <= b; k++) {
        const t = (k - a) / Math.max(b - a, 1);
        const bank = d.ground[a]! * (1 - t) + d.ground[b]! * t;
        base[k] = Math.max(
          base[k]!,
          Math.max(bank, d.ground[k]! + lift) + 0.012 * long * 4 * t * (1 - t) * 0.5,
        );
        d.rail[k] = 1;
      }
    }
    i = j;
  }
  // Rest on the high spots, then ease the profile.
  const w = Math.round(1.4 / PITCH);
  for (let i = 0; i < n; i++) {
    let m = -Infinity;
    for (let k = Math.max(i - w, 0); k <= Math.min(i + w, n - 1); k++) m = Math.max(m, base[k]!);
    d.y[i] = m + 0.2;
  }
  smooth(d.y, 1.5 / PITCH);
  for (let i = 0; i < n; i++) d.y[i] = Math.max(d.y[i]!, d.ground[i]! + 0.13);
  smooth(d.y, 0.45 / PITCH);
  for (let i = 0; i < n; i++) d.y[i] = Math.max(d.y[i]!, d.ground[i]! + 0.05);
  for (let i = 0; i < n; i++)
    if (
      railed ||
      d.y[i]! - low(hole, d, i) > 0.8 ||
      Math.abs(d.y[Math.min(i + 4, n - 1)]! - d.y[Math.max(i - 4, 0)]!) > STAIR * 8 * PITCH
    )
      d.rail[i] = 1;
  // Rails come in whole panels, not in single posts.
  const grow = Math.round(1.3 / PITCH);
  const r0 = Uint8Array.from(d.rail);
  for (let i = 0; i < n; i++)
    for (let k = Math.max(i - grow, 0); k <= Math.min(i + grow, n - 1) && !d.rail[i]; k++)
      if (r0[k]) d.rail[i] = 1;
  return d;
}

/** Lowest ground at the edges of the deck. */
function low(hole: Hole, d: Deck, i: number): number {
  const ox = -d.dz[i]! * d.half;
  const oz = d.dx[i]! * d.half;
  return Math.min(
    hole.ground.height(d.x[i]! + ox, d.z[i]! + oz),
    hole.ground.height(d.x[i]! - ox, d.z[i]! - oz),
  );
}

/** Where a line runs over a river: index ranges into `p`, sampled each metre. */
function wetRuns(hole: Hole, p: { x: number; z: number }[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < p.length;) {
    if (hole.natural(p[i]!.x, p[i]!.z) !== Surface.water) {
      i++;
      continue;
    }
    let j = i;
    while (j < p.length && hole.natural(p[j]!.x, p[j]!.z) === Surface.water) j++;
    if (j - i >= 3 && i > 0 && j < p.length) out.push([i, j]);
    i = j;
  }
  return out;
}

/** Decks and road bridges of a hole. */
export function layDecks(hole: Hole): {
  decks: Deck[];
  roads: RoadBridge[];
  find: (x: number, z: number) => number;
} {
  const j = hole.json;
  const half = j.size / 2 - 3;
  const decks: Deck[] = [];
  const roads: RoadBridge[] = [];
  const walks = [...(j.platforms ?? []), ...j.boardwalks.map((line) => ({ line, half: HALF, rail: false }))];
  for (const w of walks) {
    for (const l of clip(w.line, half)) {
      const d = layDeck(hole, l, w.half, !!w.rail);
      if (d) decks.push(d);
    }
  }
  for (const r of j.roads) {
    for (const l of clip(r.pts, half)) {
      const p = resample(l, 1, 4);
      if (p.length < 4) continue;
      const runs = r.bridge && p.length < 120 ? [[0, p.length - 1] as [number, number]] : wetRuns(hole, p);
      for (const [a0, b0] of runs) {
        const a = Math.max(a0 - 3, 0);
        const b = Math.min(b0 + 3, p.length - 1);
        if (FOOT_KINDS.has(r.kind) && !r.width) {
          const d = layDeck(
            hole,
            p.slice(a, b + 1).map((q): XZ => [q.x, q.z]),
            0.9,
            true,
          );
          if (d) decks.push(d);
        } else {
          const h = (q: { x: number; z: number }) => hole.ground.height(q.x, q.z);
          const ya = h(p[a]!);
          const yb = h(p[b]!);
          const pts = p.slice(a, b + 1).map((q, i) => {
            const t = i / Math.max(b - a, 1);
            const bed = h(q);
            return {
              x: q.x,
              z: q.z,
              bed,
              y: Math.max(
                ya + (yb - ya) * t + 0.06 + 0.3 * Math.min(1, (b - a) / 40) * 4 * t * (1 - t),
                i > 2 && i < b - a - 2 ? bed + 0.6 : bed + 0.05,
              ),
            };
          });
          roads.push({ pts, width: r.width ?? ROAD_WIDTH[r.kind] ?? 6 });
        }
      }
    }
  }
  const find = join(decks);
  return { decks, roads, find };
}

/** Cut decks where they run over an earlier one, and meet it at its height. Returns the deck height finder. */
function join(decks: Deck[]): (x: number, z: number) => number {
  const cells = new Map<number, number[]>();
  const key = (x: number, z: number) => Math.floor(x / 2) * 8192 + Math.floor(z / 2);
  const find = (x: number, z: number, ends = false): number => {
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        for (const c of cells.get(key(x + a * 2, z + b * 2)) ?? []) {
          const d = decks[c >> 16]!;
          const i = c & 0xffff;
          const ux = x - d.x[i]!;
          const uz = z - d.z[i]!;
          const s = ux * d.dx[i]! + uz * d.dz[i]!;
          if (Math.abs(s) > PITCH * 2.2 || Math.abs(-ux * d.dz[i]! + uz * d.dx[i]!) > d.half) continue;
          const y = d.y[i]! + (s / PITCH) * ((d.y[Math.min(i + 1, d.n - 1)]! - d.y[Math.max(i - 1, 0)]!) / 2);
          if (!ends || (i > 3 && i < d.n - 4)) return y;
        }
      }
    }
    return NaN;
  };
  decks.forEach((d, k) => {
    if (k) {
      const ramp = Math.round(4 / PITCH);
      for (const [end, dir] of [
        [0, 1],
        [d.n - 1, -1],
      ] as const) {
        // How far in from this end the other deck reaches.
        let m = 0;
        let last = NaN;
        while (m < 30 && m < d.n) {
          const y = find(d.x[end + dir * m]!, d.z[end + dir * m]!);
          if (Number.isNaN(y)) break;
          d.use[end + dir * m] = 0;
          last = y;
          m++;
        }
        if (!m) continue;
        const gap = last - 0.004 - d.y[end + dir * (m - 1)]!;
        for (let i = 0; i < m + ramp && i < d.n; i++) {
          const q = end + dir * i;
          d.y[q] = Math.max(
            d.y[q]! + gap * (i < m ? 1 : 0.5 + 0.5 * Math.cos((Math.PI * (i - m)) / ramp)),
            d.ground[q]! + 0.04,
          );
        }
      }
      for (let i = 0; i < d.n; i++) if (d.use[i] && !Number.isNaN(find(d.x[i]!, d.z[i]!))) d.use[i] = 0;
    }
    for (let i = 0; i < d.n; i += 3) {
      const c = key(d.x[i]!, d.z[i]!);
      const l = cells.get(c);
      if (l) l.push((k << 16) | i);
      else cells.set(c, [(k << 16) | i]);
    }
  });
  return find;
}

/** The same plank draws in both levels of detail, so they pick strip, tone and end from the same numbers. */
const PLANK = /* glsl */ `
vec4 plank(float i) { // strip, flip, tone, spare
  return vec4(floor(fract(i * 0.61803399) * 6.0), step(0.5, fract(i * 0.75487766)), 0.80 + 0.40 * fract(i * 0.56984029), fract(i * 0.43015971));
}`;

const NEAR = { low: 16, medium: 30, high: 46 } as const;

export class Walks {
  readonly group = new THREE.Group();
  readonly find: (x: number, z: number) => number;
  readonly decks: Deck[];
  readonly roads: RoadBridge[];
  private planks: THREE.InstancedMesh | null = null;
  private all = new Float32Array(0);
  private ids = new Float32Array(0);
  private readonly near = { value: new THREE.Vector3(1e6, 1e6, 0) };
  private readonly radius: number;
  private count = 0;
  private readonly owned: { dispose(): void }[] = [];

  constructor(
    hole: Hole,
    l: ReturnType<typeof layDecks>,
    wood: THREE.MeshStandardMaterial,
    stone: THREE.MeshStandardMaterial | null,
    plankGeo: THREE.BufferGeometry,
    q: Quality,
  ) {
    this.decks = l.decks;
    this.roads = l.roads;
    this.find = l.find;
    this.radius = NEAR[q.tier];
    if (l.decks.length) {
      this.frames(hole, wood);
      this.tops(wood);
      this.instances(wood, plankGeo);
    }
    if (stone) for (const r of l.roads) this.bridge(r, wood, stone.clone());
  }

  /** Stringers, posts and rails. */
  private frames(hole: Hole, wood: THREE.MeshStandardMaterial): void {
    const parts = new Map<number, Builder>();
    const at = (x: number, z: number, y: number) => {
      const k = Math.floor(x / 160) * 1000 + Math.floor(z / 160);
      let b = parts.get(k);
      if (!b)
        parts.set(
          k,
          (b = new Builder(
            new THREE.Vector3(Math.floor(x / 160) * 160 + 80, y, Math.floor(z / 160) * 160 + 80),
          )),
        );
      return b;
    };
    this.decks.forEach((d, di) => {
      const step = 8;
      const off = (i: number, s: number, y: number): P3 => [
        d.x[i]! - d.dz[i]! * s,
        d.y[i]! + y,
        d.z[i]! + d.dx[i]! * s,
      ];
      for (let i = 0; i < d.n - 1; i += step) {
        const j = Math.min(i + step, d.n - 1);
        if (!d.use[i] || !d.use[j]) continue;
        const b = at(d.x[i]!, d.z[i]!, d.y[i]!);
        const strip = Math.floor(rand(Math.floor(i / 40), di) * 6);
        const u = (i * PITCH) / 2;
        const tone = 0.62 + 0.2 * rand(Math.floor(i / 40), di + 9);
        for (const s of [-1, 1])
          b.beam(
            off(i, s * (d.half - 0.05), -THICK),
            off(j, s * (d.half - 0.05), -THICK),
            0.05,
            0.17,
            strip,
            tone,
            u,
            i === 0 || j === d.n - 1,
          );
      }
      const bay = Math.round(2.4 / PITCH);
      for (let i = Math.min(4, d.n - 1); i < d.n; i += bay) {
        if (!d.use[i]) continue;
        const b = at(d.x[i]!, d.z[i]!, d.y[i]!);
        const ax: [number, number] = [d.dx[i]!, d.dz[i]!];
        for (const s of [-1, 1]) {
          const p = off(i, s * (d.half - 0.14), -THICK - 0.02);
          const h = p[1] - hole.ground.height(p[0], p[2]) + 0.25;
          if (h > 0.3) b.post(p, ax, 0.11, h, 1 + (i % 3), 0.55);
        }
        const e = off(i, d.half - 0.1, -THICK - 0.17);
        const f = off(i, -(d.half - 0.1), -THICK - 0.17);
        b.beam(e, f, 0.07, 0.12, 2, 0.4);
        const k = Math.min(i + bay, d.n - 1);
        for (const s of [-1, 1]) {
          if (!d.rail[i]) continue;
          const strip = (i + (s > 0 ? 2 : 0)) % 6;
          b.post(off(i, s * (d.half - 0.02), 1.0), ax, 0.09, 1.2, strip, 0.92);
          if (!d.rail[k] || !d.use[k] || k === i) continue;
          b.beam(
            off(i, s * (d.half - 0.02), 1.045),
            off(k, s * (d.half - 0.02), 1.045),
            0.15,
            0.04,
            (strip + 1) % 6,
            1,
            rand(i, di),
          );
          for (const y of [0.86, 0.5])
            b.beam(
              off(i, s * (d.half - 0.085), y),
              off(k, s * (d.half - 0.085), y),
              0.04,
              0.14,
              (strip + 3) % 6,
              0.95,
              rand(i, di + y),
            );
        }
      }
    });
    const m = attach(wood.clone(), { key: 'wood' });
    m.vertexColors = true;
    this.owned.push(m);
    for (const b of parts.values()) if (!b.empty) this.group.add(b.mesh(m));
  }

  /** One strip over all decks. Under the single planks it sinks and turns into the dark below them. */
  private tops(wood: THREE.MeshStandardMaterial): void {
    const o = new THREE.Vector3(this.decks[0]!.x[0], this.decks[0]!.y[0], this.decks[0]!.z[0]);
    const b = new Builder(o);
    let id = 0;
    for (const d of this.decks) {
      let prev = -1;
      for (let i = 0; i < d.n; i++) {
        const stop = i === d.n - 1 || !d.use[i + 1];
        if (!d.use[i]) {
          prev = -1;
          continue;
        }
        if (prev >= 0 && i % 4 && !stop) continue;
        const t = i === 0 ? 0 : i === d.n - 1 ? 1 : 0.5;
        const k: number[] = [];
        for (const s of [-1, 1]) {
          const w = s * d.half;
          const e = (t - 0.5) * PITCH;
          k.push(
            b.vert(
              [d.x[i]! - d.dz[i]! * w + d.dx[i]! * e, d.y[i]! - 0.003, d.z[i]! + d.dx[i]! * w + d.dz[i]! * e],
              [0, 1, 0],
              (s + 1) / 2,
              id + i + t,
              1,
            ),
          );
        }
        if (prev >= 0) b.idx.push(prev, prev + 1, k[1]!, prev, k[1]!, k[0]!);
        prev = k[0]!;
      }
      id += d.n + 1;
    }
    // Triangles are wound for a deck running east with z to the right; flip where that is wrong.
    const m = wood.clone();
    m.normalMap = null;
    m.side = THREE.DoubleSide;
    attach(m, {
      key: 'decktop',
      patch: (s) => {
        s.uniforms.uNear = this.near;
        s.vertexShader = s.vertexShader
          .replace('#include <common>', '#include <common>\nuniform vec3 uNear; varying float vNear;')
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            vNear = 1.0 - smoothstep(uNear.z - 1.6, uNear.z - 0.6, distance((modelMatrix * vec4(transformed, 1.0)).xz, uNear.xy));
            transformed.y -= vNear * 0.05;`,
          );
        s.fragmentShader = s.fragmentShader
          .replace('#include <common>', `#include <common>\nvarying float vNear;\n${PLANK}`)
          .replace(
            '#include <map_fragment>',
            `
            float pi = floor(vMapUv.y), pf = vMapUv.y - pi;
            vec4 pk = plank(pi);
            vec2 wuv = vec2(mix(vMapUv.x, 1.0 - vMapUv.x, pk.y), (pk.x + 0.04 + 0.92 * pf) * 0.125);
            vec2 wx = dFdx(vMapUv) * vec2(1.0, 0.115), wy = dFdy(vMapUv) * vec2(1.0, 0.115);
            float fw = fwidth(vMapUv.y);
            float gap = smoothstep(0.462 - fw, 0.468 + fw, abs(pf - 0.5)) * (1.0 - smoothstep(0.35, 1.2, fw)) + 0.065 * smoothstep(0.35, 1.2, fw);
            diffuseColor.rgb *= textureGrad(map, wuv, wx, wy).rgb * pk.z * (1.0 - 0.9 * gap);
            diffuseColor.rgb *= mix(1.0, 0.05, vNear);`,
          );
      },
    });
    m.shadowSide = THREE.DoubleSide;
    this.owned.push(m);
    const mesh = b.mesh(m);
    this.group.add(mesh);
  }

  private instances(wood: THREE.MeshStandardMaterial, geo: THREE.BufferGeometry): void {
    const mats: number[] = [];
    const ids: number[] = [];
    const m = new THREE.Matrix4();
    const x = new THREE.Vector3();
    const y = new THREE.Vector3();
    const z = new THREE.Vector3();
    let id = 0;
    for (const d of this.decks) {
      for (let i = 0; i < d.n; i++) {
        if (!d.use[i]) continue;
        const e = i * 1.0 + id;
        const slope = (d.y[Math.min(i + 2, d.n - 1)]! - d.y[Math.max(i - 2, 0)]!) / (4 * PITCH);
        // Across the walk, a little skewed: no two planks lie quite the same.
        const a = (rand(e, 1) - 0.5) * 0.008;
        x.set(-d.dz[i]! + d.dx[i]! * a, (rand(e, 2) - 0.5) * 0.004, d.dx[i]! + d.dz[i]! * a).normalize();
        // Too steep to walk as a ramp: level treads make it a stair.
        z.set(-d.dx[i]!, Math.abs(slope) > STAIR ? 0 : -slope, -d.dz[i]!).normalize();
        y.crossVectors(z, x).normalize();
        z.crossVectors(x, y);
        x.multiplyScalar(d.half + (rand(e, 3) - 0.35) * 0.02);
        const sh = (rand(e, 4) - 0.5) * 0.025;
        m.makeBasis(x, y, z).setPosition(
          d.x[i]! - d.dz[i]! * sh,
          d.y[i]! + (rand(e, 5) - 0.6) * 0.004,
          d.z[i]! + d.dx[i]! * sh,
        );
        mats.push(...m.elements);
        // Wedge on bends: width at one end over width at the other. z runs against the direction of travel.
        ids.push(id + i, Math.min(Math.max(d.bend[i]! * d.half, -0.7), 0.7));
      }
      id += d.n + 1;
    }
    this.all = new Float32Array(mats);
    this.ids = new Float32Array(ids);
    const cap = Math.min(ids.length / 2, 4200);
    const g = geo.clone();
    g.setAttribute(
      'aPlank',
      new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2).setUsage(THREE.DynamicDrawUsage),
    );
    const mat = attach(wood.clone(), {
      key: 'plank',
      patch: (s) => {
        s.vertexShader = s.vertexShader
          .replace(
            '#include <common>',
            `#include <common>\nattribute vec2 aPlank; varying float vTone;\n${PLANK}`,
          )
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            transformed.z *= 1.0 - aPlank.y * position.x;`,
          )
          .replace(
            '#include <uv_vertex>',
            `#include <uv_vertex>
            vec4 pk = plank(aPlank.x);
            vMapUv = vec2(mix(uv.x, 1.0 - uv.x, pk.y), uv.y + pk.x * 0.125);
            #ifdef USE_NORMALMAP
              vNormalMapUv = vMapUv;
            #endif
            // The gaps are dark: no light map is fine enough to shade them.
            vTone = pk.z * mix(0.12, 1.0, max(smoothstep(-0.016, -0.004, position.y), step(0.985, abs(position.x)) * 0.8));`,
          );
        s.fragmentShader = s.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying float vTone;')
          .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= vTone;');
      },
    });
    mat.vertexColors = false;
    const mesh = new THREE.InstancedMesh(g, mat, cap);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.count = 0;
    this.planks = mesh;
    this.owned.push(mat, g, mesh);
    this.group.add(mesh);
  }

  /** Lay single planks around the camera. */
  update(cam: THREE.Camera): void {
    const mesh = this.planks;
    if (!mesh) return;
    const cx = cam.position.x;
    const cz = cam.position.z;
    const n = this.near.value;
    if (Math.hypot(cx - n.x, cz - n.y) < 1.5) return;
    const cap = mesh.instanceMatrix.count;
    const out = mesh.instanceMatrix.array;
    const ids = mesh.geometry.getAttribute('aPlank').array as Float32Array;
    let r = this.radius;
    do {
      this.count = 0;
      const r2 = r * r;
      for (let i = 0; i < this.all.length; i += 16) {
        const dx = this.all[i + 12]! - cx;
        const dz = this.all[i + 14]! - cz;
        if (dx * dx + dz * dz > r2) continue;
        if (this.count === cap) {
          this.count++;
          break;
        }
        const o = this.count++ * 16;
        for (let k = 0; k < 16; k++) out[o + k] = this.all[i + k]!;
        ids[o / 8] = this.ids[i / 8]!;
        ids[o / 8 + 1] = this.ids[i / 8 + 1]!;
      }
      if (this.count <= cap) break;
      r *= 0.8;
    } while (r > 4);
    n.set(cx, cz, r);
    mesh.count = Math.min(this.count, cap);
    mesh.instanceMatrix.clearUpdateRanges();
    mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16);
    mesh.instanceMatrix.needsUpdate = true;
    const a = mesh.geometry.getAttribute('aPlank') as THREE.InstancedBufferAttribute;
    a.clearUpdateRanges();
    a.addUpdateRange(0, mesh.count * 2);
    a.needsUpdate = true;
  }

  /** Concrete deck on masonry, timber guard rails: the park's usual road bridge. */
  private bridge(r: RoadBridge, wood: THREE.MeshStandardMaterial, stone: THREE.MeshStandardMaterial): void {
    const p = r.pts;
    const o = new THREE.Vector3(p[0]!.x, p[0]!.y, p[0]!.z);
    const s = new Builder(o);
    const w = new Builder(o);
    const road = new Builder(o);
    const h = r.width / 2;
    const n = p.length;
    const dir = (i: number): [number, number] => {
      const a = p[Math.max(i - 1, 0)]!;
      const b = p[Math.min(i + 1, n - 1)]!;
      const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      return [(b.x - a.x) / l, (b.z - a.z) / l];
    };
    const at = (i: number, k: number, y: number): P3 => {
      const d = dir(i);
      return [p[i]!.x - d[1] * k, y, p[i]!.z + d[0] * k];
    };
    for (let i = 0; i < n - 1; i++) {
      const a = p[i]!.y;
      const b = p[i + 1]!.y;
      const u0 = i / 1.9;
      const u1 = (i + 1) / 1.9;
      road.quad(
        at(i, h, a),
        at(i + 1, h, b),
        at(i + 1, -h, b),
        at(i, -h, a),
        [
          [0.8, 0.9],
          [0.98, 0.9],
          [0.98, 0.98],
          [0.8, 0.98],
        ],
        1,
        [0.24, 0.24, 0.25],
      );
      for (const k of [-1, 1]) {
        const e = k * (h + 0.35);
        // Kerb: cap, inner face, outer face down past the slab.
        const cap = [
          at(i, k * h, a + 0.28),
          at(i + 1, k * h, b + 0.28),
          at(i, e, a + 0.28),
          at(i + 1, e, b + 0.28),
        ] as const;
        const uv: [number, number][] = [
          [u0, 0],
          [u1, 0],
          [u1, 0.18],
          [u0, 0.18],
        ];
        if (k > 0) s.quad(cap[2], cap[3], cap[1], cap[0], uv);
        else s.quad(cap[0], cap[1], cap[3], cap[2], uv);
        const inn: [P3, P3, P3, P3] = [
          at(i, k * h, a),
          at(i + 1, k * h, b),
          at(i + 1, k * h, b + 0.28),
          at(i, k * h, a + 0.28),
        ];
        const out: [P3, P3, P3, P3] = [
          at(i, e, a - 0.75),
          at(i + 1, e, b - 0.75),
          at(i + 1, e, b + 0.28),
          at(i, e, a + 0.28),
        ];
        const v: [number, number][] = [
          [u0, 0.54],
          [u1, 0.54],
          [u1, 0],
          [u0, 0],
        ];
        if (k > 0) {
          s.quad(...out, v, [0.75, 0.75, 1, 1]);
          s.quad(inn[1], inn[0], inn[3], inn[2], v);
        } else {
          s.quad(out[1], out[0], out[3], out[2], v, [0.75, 0.75, 1, 1]);
          s.quad(...inn, v);
        }
      }
      s.quad(
        at(i + 1, h + 0.35, b - 0.75),
        at(i, h + 0.35, a - 0.75),
        at(i, -h - 0.35, a - 0.75),
        at(i + 1, -h - 0.35, b - 0.75),
        [
          [u1, 0],
          [u0, 0],
          [u0, 3],
          [u1, 3],
        ],
        0.35,
      );
    }
    // Abutments at the banks, piers in between.
    const piers = [2, n - 3];
    const m = Math.floor((n - 8) / 13);
    for (let k = 1; k <= m; k++) piers.push(Math.round(2 + ((n - 5) * k) / (m + 1)));
    for (const i of piers) {
      if (i < 0 || i >= n) continue;
      const d = dir(i);
      const y1 = p[i]!.y - 0.7;
      const y0 = Math.min(p[i]!.bed, p[Math.min(i + 2, n - 1)]!.bed, p[Math.max(i - 2, 0)]!.bed) - 0.8;
      const t = 0.55;
      const e = h + 0.3;
      const c = (f: number, g: number, y: number): P3 => [
        p[i]!.x + d[0] * f - d[1] * g,
        y,
        p[i]!.z + d[1] * f + d[0] * g,
      ];
      const H = (y1 - y0) / 1.9;
      for (const [f0, g0, f1, g1] of [
        [-t, e, t, e],
        [t, e, t, -e],
        [t, -e, -t, -e],
        [-t, -e, -t, e],
      ] as const) {
        const L = Math.hypot(f1 - f0, g1 - g0) / 1.9;
        s.quad(
          c(f0, g0, y0),
          c(f1, g1, y0),
          c(f1, g1, y1),
          c(f0, g0, y1),
          [
            [0, H],
            [L, H],
            [L, 0],
            [0, 0],
          ],
          [0.7, 0.7, 0.8, 0.8],
        );
      }
    }
    for (const k of [-1, 1]) {
      for (let i = 0; i < n; i += 3) {
        const d = dir(i);
        const q = at(i, k * (h + 0.18), p[i]!.y + 0.98);
        w.post(q, d, 0.2, 0.75, 6, 0.7);
        const j = Math.min(i + 3, n - 1);
        if (j > i)
          w.beam(
            at(i, k * (h + 0.02), p[i]!.y + 0.86),
            at(j, k * (h + 0.02), p[j]!.y + 0.86),
            0.15,
            0.26,
            6,
            0.72,
            rand(i, k),
          );
      }
    }
    const wm = attach(wood.clone(), { key: 'wood' });
    wm.vertexColors = true;
    const sm = attach(stone, { key: 'stone' });
    sm.vertexColors = true;
    this.owned.push(wm, sm);
    this.group.add(s.mesh(sm), w.mesh(wm), road.mesh(wm));
  }

  dispose(): void {
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.owned.forEach((o) => o.dispose());
  }
}
