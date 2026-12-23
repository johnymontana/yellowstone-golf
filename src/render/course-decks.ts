/** Timber tee decks (src/course/decks.ts holds what they are to the ball): turf in a frame of boards, on posts down to the slope. */
import * as THREE from 'three';
import { BOARDS, deckAt, onDeck, type Deck } from '../course/decks.ts';
import type { Hole } from '../course/hole.ts';
import type { GroundTextures } from './terrain.ts';
import { TURF, season } from './terrain.ts';
import { PATCH, rand, stripV, type Builder, type P3 } from './course-parts.ts';
import { attach } from './shared.ts';

/** Top of the boards against the turf, and how thick they are. */
const LIP = 0.006;
const BOARD = 0.045;
const RIM = 0.26;
const JOIST = 0.2;
/** A drop at the edge that asks for a rail, metres. */
const DROP = 0.55;
const RAIL = 0.95;
const RISE = 0.185;
const TREAD = 0.31;
const STAIR = 1.3;

const X = new THREE.Vector3();
const Y = new THREE.Vector3();
const Z = new THREE.Vector3();

/** A peeled trunk from a to b, `ra` and `rb` thick, with its end grain. Grain from the log strip of the wood sheet. */
export function log(
  b: Builder,
  from: P3,
  to: P3,
  ra: number,
  rb: number,
  seed: number,
  shade: number | readonly [number, number] = 1,
  sides = 9,
): void {
  Z.set(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  const l = Z.length();
  if (l < 1e-3) return;
  Z.divideScalar(l);
  X.set(0, 1, 0);
  if (Math.abs(Z.y) > 0.9) X.set(1, 0, 0);
  X.cross(Z).normalize();
  Y.crossVectors(Z, X);
  const [sa, sb] = typeof shade === 'number' ? [shade, shade] : shade;
  const u0 = rand(seed, 4);
  const u1 = u0 + l / 2;
  const rows: number[][] = [[], []];
  for (let i = 0; i <= sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const bump = 1 + 0.05 * Math.sin(a * 2 + seed) + 0.03 * Math.sin(a * 3 + seed * 1.7);
    const n: P3 = [
      X.x * Math.cos(a) + Y.x * Math.sin(a),
      X.y * Math.cos(a) + Y.y * Math.sin(a),
      X.z * Math.cos(a) + Y.z * Math.sin(a),
    ];
    // The underside of a lying log sees the ground, not the sky.
    const low = 1 - 0.3 * Math.max(0, -n[1]) * (1 - Math.abs(Z.y));
    // The sheet runs there and back round the trunk, so that no seam shows.
    const v = stripV(6, 1 - Math.abs((2 * i) / sides - 1));
    for (const [k, p, r, s, u] of [
      [0, from, ra, sa, u0],
      [1, to, rb, sb, u1],
    ] as const)
      rows[k]!.push(
        b.vert([p[0] + n[0] * r * bump, p[1] + n[1] * r * bump, p[2] + n[2] * r * bump], n, u, v, s * low),
      );
  }
  for (let i = 0; i < sides; i++) {
    const [p, q, r, s] = [rows[0]![i]!, rows[0]![i + 1]!, rows[1]![i + 1]!, rows[1]![i]!];
    b.idx.push(p, q, r, p, r, s);
  }
  for (const [p, r, s, e] of [
    [from, ra, sa, -1],
    [to, rb, sb, 1],
  ] as const) {
    const n: P3 = [Z.x * e, Z.y * e, Z.z * e];
    const mid = b.vert(p, n, 0.185, 0.9375, s * 0.95);
    let last = -1;
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2 * e;
      const [c, d] = [Math.cos(a) * r, Math.sin(a) * r];
      const v = b.vert(
        [p[0] + X.x * c + Y.x * d, p[1] + X.y * c + Y.y * d, p[2] + X.z * c + Y.z * d],
        n,
        0.185 + (0.05 * c) / r,
        0.9375 + (0.05 * d) / r,
        s * 0.85,
      );
      if (last >= 0) b.idx.push(mid, last, v);
      last = v;
    }
  }
}

/** The head of a bolt and its washer on an upright face with the normal n. */
function bolt(b: Builder, p: P3, n: readonly [number, number], r = 0.016): void {
  const uv: [number, number] = [PATCH.steel[0], PATCH.steel[1]];
  const s: readonly [number, number] = [-n[1], n[0]];
  for (const [w, d, k] of [
    [r * 1.9, 0.004, 0.55],
    [r, 0.016, 0.8],
  ] as const) {
    const ring: P3[] = Array.from({ length: 6 }, (_, i) => {
      const [c, q] = [Math.cos((i * Math.PI) / 3) * w, Math.sin((i * Math.PI) / 3) * w];
      return [p[0] + s[0] * c + n[0] * d, p[1] + q, p[2] + s[1] * c + n[1] * d];
    });
    for (let i = 1; i < 5; i++) b.tri(ring[0]!, ring[i + 1]!, ring[i]!, [uv, uv, uv], [k, k, k]);
    if (d > 0.01)
      ring.forEach((a, i) => {
        const c = ring[(i + 1) % 6]!;
        const back = (q: P3): P3 => [q[0] - n[0] * d, q[1], q[2] - n[1] * d];
        b.quad(a, c, back(c), back(a), [uv, uv, uv, uv], 0.45);
      });
  }
}

/** One edge of a deck: a line in deck space from a to b, its outer side pointing along `out`. */
interface Edge {
  name: 'front' | 'back' | 'left' | 'right';
  a: readonly [number, number];
  b: readonly [number, number];
  out: readonly [number, number];
  /** Metres from boards to ground a step outside, at every half metre. */
  drop: number[];
  /** Another deck lies there. */
  joined: boolean;
}

function edges(hole: Hole, d: Deck): Edge[] {
  const [l, h] = [d.long + BOARDS, d.half + BOARDS];
  const others = hole.ground.decks.filter((k) => k !== d);
  return (
    [
      ['front', [l, -h], [l, h], [1, 0]],
      ['back', [-l, h], [-l, -h], [-1, 0]],
      ['left', [-l, -h], [l, -h], [0, -1]],
      ['right', [l, h], [-l, h], [0, 1]],
    ] as const
  ).map(([name, a, b, out]) => {
    const n = Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5);
    const at = (k: number, off: number) =>
      onDeck(d, a[0] + ((b[0] - a[0]) * k) / n + out[0] * off, a[1] + ((b[1] - a[1]) * k) / n + out[1] * off);
    return {
      name,
      a,
      b,
      out,
      drop: Array.from({ length: n + 1 }, (_, k) => d.y - hole.ground.bare(...at(k, 0.35))[0]),
      joined:
        Array.from({ length: n + 1 }, (_, k) => k).filter((k) => deckAt(others, ...at(k, 0.3))).length >
        n / 2,
    };
  });
}

/** Steps go where the ground is nearest: behind the tee if it can be, or else at the rear end of a side. */
function stairs(e: Edge[]): { edge: Edge; at: number; drop: number } | null {
  let best = Infinity;
  let hit: { edge: Edge; at: number; drop: number } | null = null;
  for (const k of e) {
    if (k.name === 'front' || k.joined) continue;
    const l = Math.hypot(k.b[0] - k.a[0], k.b[1] - k.a[1]);
    // Behind the tee to the right of the ball, on the sides behind it: never in front of the camera at address.
    const at = k.name === 'back' ? l * 0.3 : k.name === 'left' ? 1.0 : l - 1.0;
    const drop = k.drop[Math.min(Math.round(at / 0.5), k.drop.length - 1)]!;
    const score = Math.abs(drop - 0.4) + (k.name === 'back' ? 0 : 0.35);
    if (score < best) {
      best = score;
      hit = { edge: k, at, drop };
    }
  }
  return hit && hit.drop > 0.12 && hit.drop < 2.6 ? hit : null;
}

/** Where a rail is needed along an edge, as stretches in metres from its start. `open`: another deck joins at that end. */
function rails(
  k: Edge,
  gap: { edge: Edge; at: number } | null,
  open: readonly [boolean, boolean],
): [number, number][] {
  const l = Math.hypot(k.b[0] - k.a[0], k.b[1] - k.a[1]);
  if (k.joined || Math.max(...k.drop) < DROP) return [];
  // In front the view and the ball go out, behind the tee the player looks in: only the corners are closed.
  if (k.name === 'front' || k.name === 'back') {
    const w = Math.min(0.95, l * 0.2);
    return (
      [
        [0.06, w],
        [l - w, l - 0.06],
      ] as [number, number][]
    ).filter(
      ([p, q], i) => !open[i] && !(gap?.edge === k && gap.at > p - STAIR / 2 && gap.at < q + STAIR / 2),
    );
  }
  if (gap?.edge !== k) return [[0.06, l - 0.06]];
  return (
    [
      [0.06, gap.at - STAIR / 2 - 0.08],
      [gap.at + STAIR / 2 + 0.08, l - 0.06],
    ] as [number, number][]
  ).filter(([p, q]) => q - p > 0.7);
}

function frame(b: Builder, hole: Hole, d: Deck, seed: number): void {
  const [L, H] = [d.long + BOARDS, d.half + BOARDS];
  const at = (u: number, v: number, y: number): P3 => {
    const [x, z] = onDeck(d, u, v);
    return [x, d.y + y, z];
  };
  const ground = (u: number, v: number) => hole.ground.bare(...onDeck(d, u, v))[0] - d.y;
  let id = seed * 91;
  // Boards: across the line of play in front and behind, along it at the sides, in lengths a lorry can carry.
  const wide = (BOARDS + 0.03) / 3;
  const board = (p: readonly [number, number], q: readonly [number, number]) => {
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const n = Math.ceil(l / 3.7);
    const shift = n > 1 ? (rand(id, 1) - 0.5) * 1.2 : 0;
    const cut = (i: number) => (i <= 0 ? 0 : i >= n ? 1 : i / n + shift / l);
    for (let i = 0; i < n; i++) {
      id++;
      const y = LIP + (rand(id, 2) - 0.5) * 0.004;
      const e = 0.002 / l;
      const [s, t] = [cut(i) + (i ? e : 0), cut(i + 1) - (i < n - 1 ? e : 0)];
      const [u0, v0, u1, v1] = [p[0], p[1], q[0], q[1]];
      b.beam(
        at(u0 + (u1 - u0) * s, v0 + (v1 - v0) * s, y),
        at(u0 + (u1 - u0) * t, v0 + (v1 - v0) * t, y),
        wide - 0.007,
        BOARD,
        Math.floor(rand(id, 3) * 6),
        0.82 + 0.2 * rand(id, 5),
        rand(id, 6) * 0.9,
      );
    }
  };
  for (let i = 0; i < 3; i++) {
    const o = (i + 0.5) * wide;
    for (const s of [-1, 1]) {
      board([s * (d.long + o), -H - 0.03], [s * (d.long + o), H + 0.03]);
      board([-d.long, s * (d.half + o)], [d.long, s * (d.half + o)]);
    }
  }
  // The tray the turf lies in, seen from below.
  const g: [number, number][] = [
    [0, stripV(2, 0)],
    [2, stripV(2, 0)],
    [2, stripV(2, 1)],
    [0, stripV(2, 1)],
  ];
  b.quad(at(-L, -H, -BOARD), at(L, -H, -BOARD), at(L, H, -BOARD), at(-L, H, -BOARD), g, 0.3);
  // Rim, joists and the logs that carry them.
  const top = LIP - BOARD;
  for (const s of [-1, 1]) {
    b.beam(
      at(s * (L - 0.04), -H, top),
      at(s * (L - 0.04), H, top),
      0.07,
      RIM,
      1 + (seed % 4),
      0.8,
      rand(id, 7),
    );
    b.beam(
      at(-L, s * (H - 0.04), top),
      at(L, s * (H - 0.04), top),
      0.07,
      RIM,
      2 + (seed % 3),
      0.8,
      rand(id, 8),
    );
  }
  // An even number, so that none lies in the middle: the player's eye would look along its side, where a sliver of it
  // can win the depth test against the turf above.
  const n = 2 * Math.ceil(H / 0.6);
  for (let i = 0; i < n; i++) {
    const v = -H + (2 * H * (i + 0.5)) / n;
    b.beam(at(-L + 0.08, v, top), at(L - 0.08, v, top), 0.05, JOIST, 3, 0.5, rand(i, 9), false);
  }
  const rows = L > 3 ? [-L + 0.5, 0, L - 0.35] : [-L + 0.5, L - 0.35];
  const cols = H > 2.6 ? [-H + 0.4, 0, H - 0.4] : [-H + 0.35, H - 0.35];
  const under = top - JOIST - 0.11;
  // A deck that lies low rests on sleepers sunk halfway into the ground; their ends show under the rim.
  if (Math.min(...rows.flatMap((u) => cols.map((v) => ground(u, v)))) > under - 0.12) {
    const lowest = top - RIM;
    for (const u of [-L + 0.34, -L / 3, L / 3, L - 0.34]) {
      const [y, z] = [ground(u, -H), ground(u, H)];
      if (Math.min(y, z) > lowest - 0.01) continue;
      log(b, at(u, -H - 0.12, lowest - 0.11), at(u, H + 0.12, lowest - 0.11), 0.12, 0.11, id++, 0.72);
    }
    return;
  }
  for (const u of rows) {
    if (Math.min(...cols.map((v) => ground(u, v))) > under - 0.12) continue;
    log(b, at(u, -H + 0.02, under), at(u, H - 0.02, under), 0.115, 0.105, id++, 0.6);
    const feet = cols.map((v) => ground(u, v));
    cols.forEach((v, i) => {
      const y = feet[i]!;
      if (y > under - 0.1) return;
      log(b, at(u, v, y - 0.25), at(u, v, under), 0.125, 0.11, id++, [0.62, 0.74]);
      // A stub of concrete keeps the wood out of the soil.
      const c: [number, number] = [PATCH.grey[0], PATCH.grey[1]];
      const r = 0.21;
      const ring = Array.from({ length: 12 }, (_, k): [number, number] => [
        Math.cos((k * Math.PI) / 6) * r,
        -Math.sin((k * Math.PI) / 6) * r,
      ]);
      ring.forEach(([p, q], k) => {
        const [s, t] = ring[(k + 1) % 12]!;
        const h = y + 0.09;
        b.quad(
          at(u + p, v + q, y - 0.5),
          at(u + s, v + t, y - 0.5),
          at(u + s, v + t, h),
          at(u + p, v + q, h),
          [c, c, c, c],
          [0.6, 0.6, 1, 1],
        );
        b.tri(at(u, v, h), at(u + p, v + q, h), at(u + s, v + t, h), [c, c, c], [1.05, 1.05, 1.05]);
      });
      // Braces hold tall posts against the wind.
      if (i && Math.min(y, feet[i - 1]!) < -1.7) {
        const w = cols[i - 1]!;
        const low = Math.max(y, feet[i - 1]!) + 0.35;
        log(b, at(u + 0.13, w, low), at(u + 0.13, v, under - 0.1), 0.055, 0.05, id++, 0.68, 7);
        log(b, at(u - 0.13, v, low), at(u - 0.13, w, under - 0.1), 0.055, 0.05, id++, 0.68, 7);
      }
    });
  }
}

function trim(b: Builder, hole: Hole, d: Deck, seed: number): void {
  const sides = edges(hole, d);
  const way = stairs(sides);
  let id = seed * 57 + 11;
  for (const k of sides) {
    const l = Math.hypot(k.b[0] - k.a[0], k.b[1] - k.a[1]);
    const dir: [number, number] = [(k.b[0] - k.a[0]) / l, (k.b[1] - k.a[1]) / l];
    /** s metres along the edge, o outside of it, y above the boards. */
    const at = (s: number, o: number, y: number): P3 => {
      const [x, z] = onDeck(d, k.a[0] + dir[0] * s + k.out[0] * o, k.a[1] + dir[1] * s + k.out[1] * o);
      return [x, d.y + y, z];
    };
    const n: readonly [number, number] = [
      d.fore[0] * k.out[0] + d.right[0] * k.out[1],
      d.fore[1] * k.out[0] + d.right[1] * k.out[1],
    ];
    for (let s = 0.35; s < l; s += (l - 0.7) / Math.max(1, Math.round((l - 0.7) / 0.9)) - 1e-6)
      for (const y of [-0.1, -0.22]) bolt(b, at(s, -0.004, y), n);
    // No post stands where one deck goes on into the next.
    const next = (q: readonly [number, number]) =>
      sides.some(
        (e) => e !== k && e.joined && [e.a, e.b].some((c) => Math.hypot(c[0] - q[0], c[1] - q[1]) < 0.01),
      );
    for (const [p, q] of rails(k, way, [next(k.a), next(k.b)])) {
      const m = Math.max(1, Math.round((q - p) / 1.75));
      for (let i = 0; i <= m; i++) {
        const s = p + ((q - p) * i) / m;
        const o = 0.055;
        log(b, at(s, o, -RIM - 0.06), at(s, o, RAIL - 0.05), 0.062, 0.056, id++, [0.7, 0.95]);
        for (const y of [-0.12, -0.2]) bolt(b, at(s, o + 0.058, y), n, 0.013);
      }
      const rail = (y: number, r: number) =>
        log(b, at(p - 0.11, 0.055, y + 0.01 * (rand(id, 1) - 0.5)), at(q + 0.11, 0.055, y), r, r * 0.9, id++);
      rail(RAIL, 0.06);
      rail(RAIL * 0.52, 0.045);
    }
    // In front a log at the edge of the boards, too low to stand in the way of a shot or of the view.
    if (k.name === 'front' && Math.max(...k.drop) >= DROP && !k.joined) {
      const r = 0.05;
      const w = Math.min(0.95, l * 0.2);
      for (const s of [w + 0.5, l / 2, l - w - 0.5])
        b.beam(at(s - 0.09, -0.14, LIP + 0.03), at(s + 0.09, -0.14, LIP + 0.03), 0.1, 0.03, 2, 0.75);
      log(b, at(w + 0.12, -0.14, LIP + 0.03 + r), at(l - w - 0.12, -0.14, LIP + 0.03 + r), r, r * 0.92, id++);
    }
  }
  if (!way) return;
  // Steps: open treads of two planks on a pair of strings.
  const k = way.edge;
  const l = Math.hypot(k.b[0] - k.a[0], k.b[1] - k.a[1]);
  const dir: [number, number] = [(k.b[0] - k.a[0]) / l, (k.b[1] - k.a[1]) / l];
  const at = (s: number, o: number, y: number): P3 => {
    const [x, z] = onDeck(d, k.a[0] + dir[0] * s + k.out[0] * o, k.a[1] + dir[1] * s + k.out[1] * o);
    return [x, d.y + y, z];
  };
  const depth = (o: number) => {
    const [x, , z] = at(way.at, o, 0);
    return d.y - hole.ground.bare(x, z)[0];
  };
  let steps = 0;
  while (steps < 12 && (steps + 1) * RISE < depth(0.1 + steps * TREAD) - 0.05) steps++;
  steps = Math.max(steps, 1);
  for (let i = 0; i < steps; i++) {
    const y = -(i + 1) * RISE;
    for (const o of [0.085, 0.235])
      b.beam(
        at(way.at - STAIR / 2, i * TREAD + o, y),
        at(way.at + STAIR / 2, i * TREAD + o, y),
        0.142,
        BOARD,
        Math.floor(rand(id, 3) * 6),
        0.8 + 0.2 * rand(id++, 5),
        rand(id, 6),
      );
  }
  const run = steps * TREAD;
  for (const s of [-1, 1]) {
    const v = way.at + s * (STAIR / 2 - 0.09);
    b.beam(at(v, 0, -RISE - BOARD), at(v, run + 0.05, -(steps + 1) * RISE - BOARD), 0.055, 0.22, 4, 0.7);
  }
}

/** The ground shader's tee, without its map: the same sheet of turf, cut at a few heights so that blades stand up. */
function turf(d: GroundTextures, date: string): THREE.MeshStandardMaterial {
  const now = season(date);
  const rgb = (c: readonly number[]) => `vec3(${c.map((v, i) => (v * now.tint[i]!).toFixed(4)).join(', ')})`;
  return attach(new THREE.MeshStandardMaterial({ roughness: 0.92 }), {
    key: `deck:${date}`,
    patch: (s) => {
      s.uniforms.uDetail = { value: d.color };
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vAt;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvAt = (modelMatrix * vec4(position, 1.0)).xz;',
        );
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
          precision highp sampler2DArray;
          uniform sampler2DArray uDetail;
          varying vec2 vAt;
          float dHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
          float dNoise(vec2 p) {
            vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(dHash(i), dHash(i + vec2(1, 0)), f.x), mix(dHash(i + vec2(0, 1)), dHash(i + vec2(1, 1)), f.x), f.y);
          }`,
        )
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
          vec3 look = normalize(vRay);
          vec2 run = look.xz / max(-look.y, 0.16);
          vec2 ddx = dFdx(vAt), ddy = dFdy(vAt);
          float fine = 1.0 - smoothstep(0.35, 1.0, length(ddx) / 0.017);
          vec3 cut = vec3(0.0);
          float left = 1.0;
          for (int k = 0; k < 3; k++) {
            float t = 1.0 - (float(k) + 0.5) / 3.0;
            vec4 b = textureGrad(uDetail, vec3((vAt - run * 0.013 * 0.75 * t) / 0.5, 0.0), ddx / 0.5, ddy / 0.5);
            float a = k == 2 ? 1.0 : smoothstep(0.75 * t - 0.1, 0.75 * t + 0.1, (b.a - 0.13) * 2.0);
            cut += left * a * b.rgb * (0.8 + 1.8 * t);
            left *= 1.0 - a;
          }
          float hand = dNoise(vAt * 2.7) * 0.6 + dNoise(vAt * 7.1) * 0.4, place = dNoise(vAt * 0.55);
          float dry = smoothstep(0.42, 0.92, place * 0.55 + hand * 0.65) * 0.42 * ${now.thirst.toFixed(3)};
          vec3 tone = mix(${rgb(TURF.fairway)}, ${rgb(TURF.fairwayDry)}, dry) * 1.06;
          tone *= 1.0 + 0.2 * (hand - 0.5) + 0.1 * (place - 0.5);
          // Old divots, filled with sand and seed, as on every tee.
          vec2 dq = vAt / 0.7, di = floor(dq);
          vec3 dh = vec3(dHash(di + 3.7), dHash(di + 41.3), dHash(di + 97.1));
          vec2 e = (dq - di - 0.25 - 0.5 * dh.yz) * 0.7;
          float gone = step(dh.x, 0.17) * (1.0 - smoothstep(0.55, 1.2, length(e / vec2(0.05, 0.08))));
          tone = mix(tone, vec3(0.150, 0.118, 0.074), gone * mix(0.35, 0.8, dh.y));
          vec3 broad = texture(uDetail, vec3(vAt / 3.1, 0.0)).rgb * 2.0;
          diffuseColor.rgb = tone * mix(vec3(1.0), cut * 1.12, fine) * mix(vec3(1.0), broad, 0.45);`,
        )
        .replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
           reflectedLight.directSpecular *= 0.07;
           reflectedLight.indirectSpecular *= 0.07;`,
        );
    },
  });
}

/** What darkens the ground under a deck; `strip` as in course.ts. */
interface Shade {
  strip(p: P3[], q: P3[], a: [number, number], b: [number, number]): void;
}

function gloom(s: Shade, hole: Hole, d: Deck): void {
  const [L, H] = [d.long + BOARDS, d.half + BOARDS];
  const ring = (k: number, more: number): P3[] => {
    const [l, h] = [L * k + more, H * k + more];
    const corners = [
      [l, -h],
      [l, h],
      [-l, h],
      [-l, -h],
      [l, -h],
    ] as const;
    const out: P3[] = [];
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 8; j++) {
        const [a, b] = [corners[i]!, corners[i + 1]!];
        const [x, z] = onDeck(d, a[0] + ((b[0] - a[0]) * j) / 8, a[1] + ((b[1] - a[1]) * j) / 8);
        out.push([x, hole.ground.bare(x, z)[0] + 0.02, z]);
      }
    out.push(out[0]!);
    return out;
  };
  const steps: [P3[], number][] = [
    [ring(0, 0), 0.8],
    [ring(0.4, 0), 0.8],
    [ring(0.75, 0), 0.74],
    [ring(1, 0), 0.55],
    [ring(1, 0.6), 0],
  ];
  for (let i = 1; i < steps.length; i++) {
    const [[p, a], [q, b]] = [steps[i - 1]!, steps[i]!];
    s.strip(p, q, [a, a], [b, b]);
  }
}

/** All decks of a hole: timber goes into `wood`, shade on the ground into `shade`; the turf is a mesh of its own. */
export function placeDecks(
  hole: Hole,
  wood: Builder,
  shade: Shade,
  detail: GroundTextures,
): { mesh: THREE.Mesh; dispose(): void } | null {
  const { decks } = hole.ground;
  if (!decks.length) return null;
  const pos: number[] = [];
  const idx: number[] = [];
  const o = wood.origin;
  decks.forEach((d, i) => {
    frame(wood, hole, d, i + hole.json.number * 5);
    trim(wood, hole, d, i + hole.json.number * 5);
    gloom(shade, hole, d);
    const n = pos.length / 3;
    for (const [u, v] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      const [x, z] = onDeck(d, u * d.long, v * d.half);
      pos.push(x - o.x, d.y - o.y, z - o.z);
    }
    idx.push(n, n + 2, n + 1, n, n + 3, n + 2);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute(
    'normal',
    new THREE.Float32BufferAttribute(
      pos.map((_, i) => (i % 3 === 1 ? 1 : 0)),
      3,
    ),
  );
  g.setIndex(idx);
  const m = turf(detail, hole.json.light.date);
  m.polygonOffset = true;
  m.polygonOffsetFactor = m.polygonOffsetUnits = -1;
  const mesh = new THREE.Mesh(g, m);
  mesh.position.copy(o);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  return { mesh, dispose: () => (g.dispose(), m.dispose()) };
}
