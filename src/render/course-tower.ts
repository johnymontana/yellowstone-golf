/**
 * A fire lookout on a summit: a masonry visitor room, a square shaft on one end of it, and a glazed cab with a
 * catwalk on top, after the 1939 tower on Mount Washburn.
 */
import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';
import type { HoleJson } from '../course/types.ts';
import { plan, type LodgeKit } from './course-lodges.ts';
import { PATCH, type Builder, type P3 } from './course-parts.ts';

type Rect = readonly [u0: number, u1: number, v0: number, v1: number];

const UP = new THREE.Vector3(0, 1, 0);
const V = new THREE.Vector3();
const S = new THREE.Vector3();
const O = new THREE.Vector3();
const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();

/** Round steel, six-sided. */
const pipe = (() => {
  const g = new THREE.CylinderGeometry(1, 1, 1, 6, 1).translate(0, 0.5, 0);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, PATCH.steel[0], PATCH.steel[1]);
  return g;
})();

export function tower(k: LodgeKit, hole: Hole, b: HoleJson['buildings'][number]): void {
  const p = plan(b.poly);
  const r = p.blocks[0];
  if (!r) return;
  // Let u be the long axis.
  const turn = r.v1 - r.v0 > r.u1 - r.u0;
  const ax = turn ? ([-p.ax[1], p.ax[0]] as const) : p.ax;
  const base: Rect = turn ? [r.v0, r.v1, -r.u1, -r.u0] : [r.u0, r.u1, r.v0, r.v1];
  const at = (u: number, v: number, y: number): P3 => [u * ax[0] - v * ax[1], y, u * ax[1] + v * ax[0]];
  let lo = Infinity;
  let hi = -Infinity;
  for (const [x, z] of b.poly) {
    const h = hole.ground.height(x, z);
    lo = Math.min(lo, h);
    hi = Math.max(hi, h);
  }
  const floor = Math.max(hi - 0.5, lo + 0.3);
  const top = Math.max(lo + (b.height ?? 0), floor + 10.6);
  const cab = top - 3;
  const deck = floor + 3.5;
  const deep = base[3] - base[2];
  const side = Math.min(deep - 0.7, 7);
  const vm = (base[2] + base[3]) / 2;
  // The shaft stands over whichever end is on higher ground.
  const end = hole.ground.height(...xz(at(base[0], vm, 0))) > hole.ground.height(...xz(at(base[1], vm, 0)));
  const um = end ? base[0] + side / 2 + 0.35 : base[1] - side / 2 - 0.35;
  const grow = (d: number): Rect => [
    um - side / 2 - d,
    um + side / 2 + d,
    vm - side / 2 - d,
    vm + side / 2 + d,
  ];

  const stone: P3 = [1.12, 1.08, 1.02];
  const cap: P3 = [0.62, 0.6, 0.57];
  const patch = (c: readonly number[]): [number, number][] => [
    [c[0]!, c[1]!],
    [c[0]!, c[1]!],
    [c[0]!, c[1]!],
    [c[0]!, c[1]!],
  ];

  /** The four corners in turn, so that each edge has the outside on its right. */
  const ring = (q: Rect): (readonly [number, number])[] => [
    [q[1], q[2]],
    [q[0], q[2]],
    [q[0], q[3]],
    [q[1], q[3]],
  ];
  const sides = (
    q: Rect,
    y0: number,
    y1: number,
    m: Builder,
    tint: P3,
    shade: [number, number] = [1, 1],
    tile = 1.9,
  ): void => {
    const c = ring(q);
    c.forEach(([ua, va], i) => {
      const [ub, vb] = c[(i + 1) % 4]!;
      const l = Math.hypot(ub - ua, vb - va) / tile;
      const h = (y1 - y0) / tile;
      const uv: [number, number][] =
        m === k.stone
          ? [
              [l, 0],
              [0, 0],
              [0, -h],
              [l, -h],
            ]
          : patch(PATCH.white);
      m.quad(
        at(ub, vb, y0),
        at(ua, va, y0),
        at(ua, va, y1),
        at(ub, vb, y1),
        uv,
        [shade[0], shade[0], shade[1], shade[1]],
        tint,
      );
    });
  };
  const flat = (q: Rect, y: number, m: Builder, tint: P3, up = true): void => {
    const c = ring(q).map(([u, v]) => at(u, v, y)) as [P3, P3, P3, P3];
    const w = (q[1] - q[0]) / 1.9;
    const d = (q[3] - q[2]) / 1.9;
    const uv: [number, number][] =
      m === k.stone
        ? [
            [w, 0],
            [0, 0],
            [0, d],
            [w, d],
          ]
        : patch(PATCH.grey);
    if (up) m.quad(c[2], c[3], c[0], c[1], [uv[2]!, uv[3]!, uv[0]!, uv[1]!], 1, tint);
    else m.quad(c[1], c[0], c[3], c[2], [uv[1]!, uv[0]!, uv[3]!, uv[2]!], 0.4, tint);
  };
  /** A slab with an edge you can see. */
  const slab = (q: Rect, y: number, thick: number, tint: P3): void => {
    sides(q, y - thick, y, k.wood, tint);
    flat(q, y, k.wood, tint);
    flat(q, y - thick, k.wood, tint, false);
  };
  /** Evenly spaced openings on every side; `fill` leaves only a post between them. */
  const windows = (
    q: Rect,
    y0: number,
    h: number,
    pitch: number,
    width: number,
    cell: readonly [number, number],
  ): void => {
    const c = ring(q);
    c.forEach(([ua, va], i) => {
      const [ub, vb] = c[(i + 1) % 4]!;
      const l = Math.hypot(ub - ua, vb - va);
      const du = (ub - ua) / l;
      const dv = (vb - va) / l;
      const n = Math.max(1, Math.floor((l - 0.3) / pitch));
      const on = (d: number, y: number, out: number): P3 =>
        at(ua + du * d - dv * out, va + dv * d + du * out, y);
      for (let j = 0; j < n; j++) {
        const m = l / 2 + (j - (n - 1) / 2) * pitch;
        const uv = (x: number, y: number): [number, number] => [
          cell[0] + 0.004 + x * 0.492,
          cell[1] + 0.004 + y * 0.492,
        ];
        k.window.quad(
          on(m + width / 2, y0, 0.04),
          on(m - width / 2, y0, 0.04),
          on(m - width / 2, y0 + h, 0.04),
          on(m + width / 2, y0 + h, 0.04),
          [uv(1, 1), uv(0, 1), uv(0, 0), uv(1, 0)],
          [1, 1, 0.75, 0.75],
        );
        k.wood.beam(
          on(m - width / 2 - 0.1, y0, 0.04),
          on(m + width / 2 + 0.1, y0, 0.04),
          0.2,
          0.09,
          6,
          0.55,
          j * 0.3,
        );
      }
    });
  };
  const rod = (a: P3, c: P3, w: number): void => {
    V.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    const l = V.length();
    Q.setFromUnitVectors(UP, V.multiplyScalar(1 / l));
    k.wood.add(pipe, M.compose(O.set(...a), Q, S.set(w, l, w)), [0.8, 0.8, 0.8]);
  };
  const railing = (q: Rect, y: number): void => {
    const c = ring(q);
    c.forEach(([ua, va], i) => {
      const [ub, vb] = c[(i + 1) % 4]!;
      for (const h of [1.05, 0.7, 0.35]) rod(at(ua, va, y + h), at(ub, vb, y + h), h > 1 ? 0.028 : 0.016);
      const n = Math.max(2, Math.round(Math.hypot(ub - ua, vb - va) / 1.6));
      for (let j = 0; j < n; j++)
        rod(
          at(ua + ((ub - ua) * j) / n, va + ((vb - va) * j) / n, y - 0.05),
          at(ua + ((ub - ua) * j) / n, va + ((vb - va) * j) / n, y + 1.05),
          0.024,
        );
    });
  };

  // Visitor room: battered foot, broad view windows, a deck on the roof.
  const inset = (q: Rect, d: number): Rect => [q[0] + d, q[1] - d, q[2] + d, q[3] - d];
  sides(inset(base, -0.18), lo - 0.6, floor, k.stone, [0.95, 0.92, 0.88], [0.7, 0.95]);
  flat(inset(base, -0.18), floor, k.stone, stone);
  sides(base, floor, deck, k.stone, stone, [0.85, 1]);
  windows(base, floor + 0.95, 1.55, 1.75, 1.5, [0.5, 0]);
  slab(inset(base, -0.28), deck + 0.16, 0.26, cap);
  railing(inset(base, -0.14), deck + 0.16);

  // Shaft.
  sides(grow(0), deck + 0.16, cab - 0.24, k.stone, stone, [0.8, 1]);
  windows(grow(0), deck + 1.15, 1.2, 2.6, 0.95, [0.5, 0]);

  // Cab: glass all round under a deep flat roof.
  slab(grow(0.85), cab, 0.24, cap);
  railing(grow(0.78), cab);
  const g = grow(-0.25);
  sides(g, cab, cab + 0.8, k.wood, [0.72, 0.71, 0.67], [0.7, 1]);
  sides(g, cab + 0.8, top - 0.3, k.wood, [0.5, 0.5, 0.48]);
  const wide = (g[1] - g[0]) / 5;
  windows(g, cab + 0.82, top - 0.36 - cab - 0.82, wide - 0.02, wide - 0.12, [0.5, 0]);
  slab(grow(0.55), top, 0.3, [0.42, 0.41, 0.4]);
  slab(grow(-1.4), top + 0.22, 0.22, [0.36, 0.35, 0.34]);

  // Radio gear on the roof.
  const mast = (u: number, v: number, h: number, w: number): void => {
    rod(at(um + u, vm + v, top), at(um + u, vm + v, top + h), w);
  };
  mast(1.9, 1.7, 5.2, 0.035);
  mast(1.9, 1.7, 7.4, 0.014);
  mast(-1.8, 1.4, 3.6, 0.02);
  mast(-1.2, -2, 2.6, 0.016);
  for (let i = 0; i < 4; i++)
    rod(
      at(um + 1.9 - 0.5, vm + 1.7, top + 3 + i * 0.55),
      at(um + 1.9 + 0.5, vm + 1.7, top + 3 + i * 0.55),
      0.011,
    );
}

const xz = (p: P3): [number, number] => [p[0], p[2]];
