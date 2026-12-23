/**
 * The viaduct at Golden Gate as it stands since 1977 (docs/holes.md): a deck of concrete on girders in six spans, 327 feet
 * round the foot of the cliff on a grade of seven per cent, with a low steel rail on a kerb. Its outer face shows the
 * marks of the boards it was cast in. Before and after it a low wall of rubble runs along the edge of the road.
 */
import * as THREE from 'three';
import type { Heightfield } from '../course/heightfield.ts';
import { DECK_HALF, WALL_HALF, WALL_HIGH, grade, stations, wallFoot, type Station } from '../course/spans.ts';
import type { Landmark, XZ } from '../course/types.ts';
import { Builder, rand, type P3 } from './course-parts.ts';

const SPANS = 6;
const KERB = 0.62;
const KERB_HIGH = 0.32;
/** The outer face hangs this far below the road. */
const DEEP = 1.45;
const SLAB = 0.42;
const RAIL = 0.74;

const PALE: P3 = [0.4, 0.385, 0.35];
const DARK: P3 = [0.27, 0.255, 0.23];
/** Under the deck the light comes back from the sunny slope: warmer and stronger than the sky alone gives it. */
const PIER: P3 = [0.52, 0.46, 0.37];
const STEEL: P3 = [0.075, 0.062, 0.052];

type UV = [number, number];

export interface Casts {
  /** Plain concrete, concrete cast against rough boards, painted things and steel, rubble. */
  plain: Builder;
  boards: Builder;
  paint: Builder;
  rubble: Builder;
}

/** A line of points across the deck, `o` metres to the outer side of its middle and `y` above the road. */
type Across = readonly [o: number, y: number];

export function viaduct(k: Landmark, ground: Heightfield, to: Casts): void {
  const p = stations(k.line!, 1.5);
  const long = p.at(-1)!.s;
  const road = grade(k.line!, ground);
  // The outer side is the one where the slope falls away.
  const m = p[p.length >> 1]!;
  const side =
    ground.bare(m.x - m.dz * 7, m.z + m.dx * 7)[0] < ground.bare(m.x + m.dz * 7, m.z - m.dx * 7)[0] ? 1 : -1;
  const at = (a: Station, o: number, y: number): P3 => [
    a.x - a.dz * o * side,
    road(a.s / long) + y,
    a.z + a.dx * o * side,
  ];
  const earth = (a: Station, o: number) =>
    ground.bare(...([a.x - a.dz * o * side, a.z + a.dx * o * side] as XZ))[0] - road(a.s / long);
  /** A band of the deck between two lines, its face turned to the left of the way from q to r, seen along the road. */
  const band = (
    b: Builder,
    q: Across,
    r: Across,
    tint: P3,
    shade: readonly [number, number],
    from = 0,
    till = long,
  ) => {
    const w = Math.hypot(r[0] - q[0], r[1] - q[1]);
    for (let i = 1; i < p.length; i++) {
      const [a, c] = [p[i - 1]!, p[i]!];
      if (a.s < from - 0.01 || c.s > till + 0.01) continue;
      const uv: UV[] = [
        [a.s, 0],
        [c.s, 0],
        [c.s, w],
        [a.s, w],
      ];
      const f: [P3, P3, P3, P3] = [at(a, ...q), at(c, ...q), at(c, ...r), at(a, ...r)];
      const s: [number, number, number, number] = [shade[0], shade[0], shade[1], shade[1]];
      if (side > 0) b.quad(f[0], f[1], f[2], f[3], uv, s, tint);
      else b.quad(f[1], f[0], f[3], f[2], [uv[1]!, uv[0]!, uv[3]!, uv[2]!], [s[1], s[0], s[3], s[2]], tint);
    }
  };
  const H = DECK_HALF;
  const E = H - KERB;
  // Road, kerbs, faces. Lines run so that every band looks outward.
  const lanes = [-E, -3.1, -2.2, -1.1, -0.2, 0.7, 1.7, 2.6, 3.4, E];
  // Wheels have worn each lane darker in two tracks.
  const worn = [0.9, 0.98, 0.8, 0.96, 0.98, 0.8, 0.97, 0.8, 0.97, 0.88];
  for (let i = 1; i < lanes.length; i++)
    band(to.plain, [lanes[i]!, 0], [lanes[i - 1]!, 0], PALE, [worn[i]!, worn[i - 1]!]);
  for (const s of [1, -1] as const) {
    const line = (q: Across, r: Across, b: Builder, tint: P3, shade: readonly [number, number]) =>
      s > 0 ? band(b, q, r, tint, shade) : band(b, [-r[0], r[1]], [-q[0], q[1]], tint, [shade[1], shade[0]]);
    line([E, KERB_HIGH], [E, 0], to.plain, PALE, [0.95, 0.62]);
    line([H, KERB_HIGH], [E, KERB_HIGH], to.plain, PALE, [1, 1]);
    line([H, -DEEP], [H, KERB_HIGH], to.boards, PALE, [0.86, 1]);
    line([H - 0.7, -DEEP], [H, -DEEP], to.plain, DARK, [0.4, 0.55]);
    line([H - 0.7, -SLAB], [H - 0.7, -DEEP], to.plain, DARK, [0.16, 0.36]);
  }
  band(to.plain, [-H + 0.7, -SLAB], [H - 0.7, -SLAB], DARK, [0.14, 0.14]);
  band(to.paint, [E - 0.32, 0.012], [E - 0.44, 0.012], [0.62, 0.61, 0.57], [1, 1]);
  band(to.paint, [-E + 0.44, 0.012], [-E + 0.32, 0.012], [0.62, 0.61, 0.57], [1, 1]);
  for (const o of [0.12, -0.12])
    band(to.paint, [o + 0.05, 0.012], [o - 0.05, 0.012], [0.58, 0.36, 0.05], [1, 1]);

  // The ends of the deck, where it lies on the shelf of the slope.
  for (const [a, turn] of [
    [p[0]!, 1],
    [p.at(-1)!, -1],
  ] as const) {
    const f: [P3, P3, P3, P3] = [at(a, -H, -DEEP), at(a, H, -DEEP), at(a, H, 0), at(a, -H, 0)];
    const uv: UV[] = [
      [0, 0],
      [2 * H, 0],
      [2 * H, DEEP],
      [0, DEEP],
    ];
    if (turn * side > 0) to.plain.quad(f[0], f[1], f[2], f[3], uv, 0.8, PALE);
    else to.plain.quad(f[1], f[0], f[3], f[2], uv, 0.8, PALE);
  }

  // Abutments: walls set back under the outer face, longer at the upper end, where the first span is closed.
  const wall = (from: number, till: number) => {
    const q = p.filter((a) => a.s >= from - 0.01 && a.s <= till + 0.01);
    for (let i = 1; i < q.length; i++) {
      const [a, c] = [q[i - 1]!, q[i]!];
      const foot = (b: Station) => Math.min(earth(b, H - 0.4), -DEEP) - 0.7;
      const f: [P3, P3, P3, P3] = [
        at(a, H - 0.4, foot(a)),
        at(c, H - 0.4, foot(c)),
        at(c, H - 0.4, -DEEP),
        at(a, H - 0.4, -DEEP),
      ];
      const uv: UV[] = [
        [a.s, foot(a)],
        [c.s, foot(c)],
        [c.s, 0],
        [a.s, 0],
      ];
      const s = [0.75, 0.75, 0.62, 0.62] as const;
      if (side > 0) to.plain.quad(f[0], f[1], f[2], f[3], uv, s, PALE);
      else to.plain.quad(f[1], f[0], f[3], f[2], [uv[1]!, uv[0]!, uv[3]!, uv[2]!], s, PALE);
    }
    // The open end of the wall, looking along the road.
    for (const [a, turn] of [
      [q.at(-1)!, 1],
      [q[0]!, -1],
    ] as const) {
      const low = Math.min(earth(a, H - 0.4), -DEEP) - 0.7;
      const f: [P3, P3, P3, P3] = [
        at(a, -3, low),
        at(a, H - 0.4, low),
        at(a, H - 0.4, -DEEP),
        at(a, -3, -DEEP),
      ];
      const uv: UV[] = [
        [0, low],
        [H + 2.6, low],
        [H + 2.6, 0],
        [0, 0],
      ];
      if (turn * side < 0) to.plain.quad(f[0], f[1], f[2], f[3], uv, [0.3, 0.7, 0.55, 0.2], PIER);
      else to.plain.quad(f[1], f[0], f[3], f[2], uv, [0.7, 0.3, 0.2, 0.55], PIER);
    }
  };
  const span = long / SPANS;
  wall(0, span);
  wall(long - 3, long);

  // Piers: walls across the road with a round nose on the outer side.
  for (let i = 2; i < SPANS; i++) {
    for (const [mid, thick, reach] of [
      [i * span - span * 0.5, 0.62, H - 0.85],
      [i * span, 0.75, H - 0.7],
    ] as const) {
      const a = p[Math.min(Math.round((mid / long) * (p.length - 1)), p.length - 1)]!;
      const ring: [number, number][] = [[-H + 1, -thick]];
      for (let j = 0; j <= 8; j++) {
        const w = -Math.PI / 2 + (j * Math.PI) / 8;
        ring.push([reach - thick + Math.cos(w) * thick, Math.sin(w) * thick]);
      }
      ring.push([-H + 1, thick]);
      let u = 0;
      for (let j = 1; j < ring.length; j++) {
        const [q, r] = [ring[j - 1]!, ring[j]!];
        const spot = (c: readonly [number, number], y: number): P3 => {
          const b = at(a, c[0], y);
          return [b[0] + a.dx * c[1], b[1], b[2] + a.dz * c[1]];
        };
        const low = Math.min(earth(a, q[0]), earth(a, r[0])) - 0.8;
        const w = Math.hypot(r[0] - q[0], r[1] - q[1]);
        const lit = (c: readonly [number, number]) => 0.35 + 0.5 * Math.max(0, (c[0] + H) / (2 * H)) ** 1.5;
        const f: [P3, P3, P3, P3] = [spot(q, low), spot(r, low), spot(r, -DEEP + 0.1), spot(q, -DEEP + 0.1)];
        const uv: UV[] = [
          [u, low],
          [u + w, low],
          [u + w, 0],
          [u, 0],
        ];
        const s: [number, number, number, number] = [lit(q), lit(r), lit(r) * 0.6, lit(q) * 0.6];
        if (side > 0) to.plain.quad(f[0], f[1], f[2], f[3], uv, s, PIER);
        else
          to.plain.quad(
            f[1],
            f[0],
            f[3],
            f[2],
            [uv[1]!, uv[0]!, uv[3]!, uv[2]!],
            [s[1], s[0], s[3], s[2]],
            PIER,
          );
        u += w;
      }
    }
  }

  // The rail: a flat steel box on short blocks.
  for (const s of [1, -1] as const) {
    const o = s * (H - KERB / 2);
    const steel: UV[] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    const box = (a: Station, c: Station, w: number, y0: number, y1: number, tint: P3) => {
      const e = (b: Station, i: number, y: number) => at(b, o + (i * w) / 2, y);
      const flat = (q: P3, r: P3, t: P3, v: P3, shade: number) =>
        side > 0
          ? to.paint.quad(q, r, t, v, steel, shade, tint)
          : to.paint.quad(r, q, v, t, steel, shade, tint);
      flat(e(a, 1, y0), e(c, 1, y0), e(c, 1, y1), e(a, 1, y1), 0.9);
      flat(e(c, -1, y0), e(a, -1, y0), e(a, -1, y1), e(c, -1, y1), 0.9);
      flat(e(a, 1, y1), e(c, 1, y1), e(c, -1, y1), e(a, -1, y1), 1.25);
      flat(e(c, 1, y0), e(a, 1, y0), e(a, -1, y0), e(c, -1, y0), 0.4);
      flat(e(a, -1, y0), e(a, 1, y0), e(a, 1, y1), e(a, -1, y1), 0.8);
      flat(e(c, 1, y0), e(c, -1, y0), e(c, -1, y1), e(c, 1, y1), 0.8);
    };
    for (let i = 2; i < p.length; i += 2)
      box(p[i - 2]!, p[Math.min(i, p.length - 1)]!, 0.2, RAIL - 0.17, RAIL, STEEL);
    const posts = stations(k.line!, 1.9);
    for (const a of posts.slice(1, -1)) {
      const c = { ...a, x: a.x + a.dx * 0.2, z: a.z + a.dz * 0.2 };
      box(a, c, 0.26, KERB_HIGH - 0.02, RAIL - 0.17, STEEL);
    }
  }
}

/** Height of a course of the masonry under a guard wall. */
const COURSE = 0.42;

/**
 * A low wall of rubble laid in two courses, with a higher stone every few steps, as the road crews of the thirties built
 * them. It stands level with the road; where the slope falls away under it, masonry goes down to the ground.
 */
export function guardWall(k: Landmark, ground: Heightfield, to: Builder, seed: number): void {
  const p = stations(k.line!, 0.62);
  let id = seed * 131;
  const uv: UV[] = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];
  for (let i = 1; i < p.length; i++) {
    const [a, b] = [p[i - 1]!, p[i]!];
    const foot = (o: number) =>
      Math.min(...[a, b].map((q) => ground.bare(q.x - q.dz * o, q.z + q.dx * o)[0])) - 0.3;
    const base = (wallFoot(a, ground) + wallFoot(b, ground)) / 2;
    /** A point of the stone: `k` along it, `o` across, in metres. */
    const e = (k: number, o: number, y: number): P3 => {
      const j = 0.02 * (rand(id, k * 7 + o * 3 + y) - 0.5);
      return [a.x + (b.x - a.x) * k - a.dz * o + j, y, a.z + (b.z - a.z) * k + a.dx * o + j];
    };
    const tone = (): P3 => {
      const g = 0.72 + 0.4 * rand(id, 4);
      return [0.98 * g, (0.93 + 0.06 * rand(id, 5)) * g, (0.84 + 0.1 * rand(id, 6)) * g];
    };
    for (const c of [0, 1]) {
      id++;
      const tall = i % 5 < 2 ? 0.14 : 0;
      const y0 = c ? base + 0.27 + 0.05 * rand(id, 1) : base - 0.1;
      const y1 = c ? base + WALL_HIGH + tall + 0.05 * (rand(id, 2) - 0.5) : base + 0.33;
      const w = WALL_HALF * (0.92 + 0.16 * rand(id, 3));
      // Every second course starts half a stone along, so that joints do not stand above each other.
      const [s, t] = c ? [0.02, 0.97] : [0.48, 1.46];
      const tint = tone();
      const n = w * 0.95;
      const up: [number, number, number, number] = [0.55, 0.55, 1, 1];
      to.quad(e(s, w, y0), e(t, w, y0), e(t, n, y1), e(s, n, y1), uv, up, tint);
      to.quad(e(t, -w, y0), e(s, -w, y0), e(s, -n, y1), e(t, -n, y1), uv, up, tint);
      to.quad(e(s, n, y1), e(t, n, y1), e(t, -n, y1), e(s, -n, y1), uv, 1.05, tint);
      to.quad(e(t, w, y0), e(t, -w, y0), e(t, -n, y1), e(t, n, y1), uv, up, tint);
      to.quad(e(s, -w, y0), e(s, w, y0), e(s, n, y1), e(s, -n, y1), uv, up, tint);
    }
    for (const side of [1, -1]) {
      const low = foot(side * (WALL_HALF + 0.05));
      // Mortar behind the joints.
      const core = side * WALL_HALF * 0.86;
      const [g, h] = side > 0 ? [0, 1] : [1, 0];
      to.quad(
        e(g, core, low),
        e(h, core, low),
        e(h, core, base + WALL_HIGH - 0.06),
        e(g, core, base + WALL_HIGH - 0.06),
        uv,
        0.62,
        [0.95, 0.9, 0.82],
      );
      for (let c = 0; base - 0.1 - c * COURSE > low; c++) {
        id++;
        const y1 = base - 0.1 - c * COURSE + 0.03 * rand(id, 1);
        const y0 = Math.max(y1 - COURSE - 0.02, low);
        const [s, t] = c % 2 ? [0.49, 1.47] : [0.01, 0.98];
        // The face leans into the slope a little, and no stone lies flush with the next.
        const o = side * (WALL_HALF + 0.03 + 0.05 * c * COURSE + 0.05 * rand(id, 3));
        const d = side * 0.03;
        const up: [number, number, number, number] = [0.6, 0.6, 0.95, 0.95];
        if (side > 0) to.quad(e(s, o + d, y0), e(t, o + d, y0), e(t, o, y1), e(s, o, y1), uv, up, tone());
        else to.quad(e(t, o + d, y0), e(s, o + d, y0), e(s, o, y1), e(t, o, y1), uv, up, tone());
      }
    }
  }
}

export const casts = (o: THREE.Vector3): Casts => ({
  plain: new Builder(o),
  boards: new Builder(o),
  paint: new Builder(o),
  rubble: new Builder(o),
});
