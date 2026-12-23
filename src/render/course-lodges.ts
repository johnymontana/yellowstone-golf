/**
 * Buildings from their mapped footprints: a footprint is split into rectangular blocks, each block gets log or
 * stone walls, a shingle gable roof, windows and chimneys in the manner of the park's lodges. The Old Faithful
 * Inn is a model of its own (tools/blender/course_inn.py), placed on the same footprint.
 */
import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';
import type { HoleJson, XZ } from '../course/types.ts';
import { Builder, rand, stripV, type P3 } from './course-parts.ts';
import { HOUSES, type Roof } from './course-roofs.ts';

/** Rectangle in the footprint's own axes: u along `angle`, v to its right. */
export interface Block {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

export interface Plan {
  /** Direction of the u axis in world x, z. */
  ax: XZ;
  blocks: Block[];
  area: number;
}

function insidePoly(p: XZ[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i]!;
    const [xj, yj] = p[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

export function polyArea(p: XZ[]): number {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j]![0] * p[i]![1] - p[i]![0] * p[j]![1];
  return Math.abs(a) / 2;
}

/** Split a footprint into the fewest large rectangles that cover it, biggest first. */
export function plan(poly: XZ[]): Plan {
  // Main direction: edge headings folded to a quarter turn, weighted by length.
  let sx = 0;
  let sy = 0;
  for (let i = 1; i < poly.length; i++) {
    const dx = poly[i]![0] - poly[i - 1]![0];
    const dz = poly[i]![1] - poly[i - 1]![1];
    const l = Math.hypot(dx, dz);
    const a = Math.atan2(dz, dx) * 4;
    sx += Math.cos(a) * l;
    sy += Math.sin(a) * l;
  }
  const t = Math.atan2(sy, sx) / 4;
  const ax: XZ = [Math.cos(t), Math.sin(t)];
  const q = poly.map(([x, z]): XZ => [x * ax[0] + z * ax[1], -x * ax[1] + z * ax[0]]);
  const area = polyArea(q);
  const lines = (k: 0 | 1): number[] => {
    const v = q.map((p) => p[k]).sort((a, b) => a - b);
    const out: number[] = [];
    let run: number[] = [];
    for (const x of v) {
      if (run.length && x - run[0]! > 0.8) {
        out.push(run.reduce((a, b) => a + b) / run.length);
        run = [];
      }
      run.push(x);
    }
    out.push(run.reduce((a, b) => a + b, 0) / Math.max(run.length, 1));
    return out;
  };
  const us = lines(0);
  const vs = lines(1);
  const nu = us.length - 1;
  const nv = vs.length - 1;
  const free = new Uint8Array(Math.max(nu * nv, 0));
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++)
      free[j * nu + i] = insidePoly(q, (us[i]! + us[i + 1]!) / 2, (vs[j]! + vs[j + 1]!) / 2) ? 1 : 0;
  const solid = Uint8Array.from(free);
  const blocks: Block[] = [];
  let left = area;
  while (blocks.length < 14 && left > area * 0.04) {
    let best = 0;
    let hit: [number, number, number, number] | null = null;
    // Rectangles may overlap ground already covered, but only new ground counts.
    for (let j0 = 0; j0 < nv; j0++) {
      const ok = new Uint8Array(nu).fill(1);
      for (let j1 = j0; j1 < nv; j1++) {
        for (let i = 0; i < nu; i++) if (!solid[j1 * nu + i]) ok[i] = 0;
        for (let i0 = 0; i0 < nu; i0++) {
          if (!ok[i0]) continue;
          let gain = 0;
          for (let i1 = i0; i1 < nu && ok[i1]; i1++) {
            for (let j = j0; j <= j1; j++)
              if (free[j * nu + i1]) gain += (us[i1 + 1]! - us[i1]!) * (vs[j + 1]! - vs[j]!);
            const w = Math.min(us[i1 + 1]! - us[i0]!, vs[j1 + 1]! - vs[j0]!);
            if (gain > best + 0.01 && w > 1.2) {
              best = gain;
              hit = [i0, i1, j0, j1];
            }
          }
        }
      }
    }
    if (!hit || best < Math.max(3, area * 0.015)) break;
    const [i0, i1, j0, j1] = hit;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) free[j * nu + i] = 0;
    blocks.push({ u0: us[i0]!, u1: us[i1 + 1]!, v0: vs[j0]!, v1: vs[j1 + 1]! });
    left -= best;
  }
  if (!blocks.length && area > 1) {
    const u = q.map((p) => p[0]);
    const v = q.map((p) => p[1]);
    blocks.push({ u0: Math.min(...u), u1: Math.max(...u), v0: Math.min(...v), v1: Math.max(...v) });
  }
  return { ax, blocks, area };
}

export interface LodgeKit {
  logs: Builder;
  shingle: Builder;
  stone: Builder;
  window: Builder;
  wood: Builder;
  /** Unit log standing on the origin. */
  log: THREE.BufferGeometry;
}

/** The unit log for houses that nobody comes near: five sides and no end grain. A village has a thousand of them. */
export function plainLog(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.95, 1, 1, 5, 1, true).translate(0, 0.5, 0);
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), stripV(6, uv.getX(i)));
  return g;
}

type Style = 'log' | 'stone';
const STONE = /albright|executive|chapel|headquarters|museum|heritage|fort/i;

const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
const V = new THREE.Vector3();
const S = new THREE.Vector3();
const O = new THREE.Vector3();

/** A round log between two points. */
export function logBetween(b: Builder, g: THREE.BufferGeometry, a: P3, c: P3, r: number, tint: P3): void {
  V.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
  const l = V.length();
  Q.setFromUnitVectors(UP, V.multiplyScalar(1 / l));
  b.add(g, M.compose(O.set(...a), Q, S.set(r, l, r)), tint);
}

const LOG_TINT: P3 = [0.5, 0.42, 0.36];
/** Metres one tile of each sheet covers. */
const TILE = { logs: [4.4, 2.2], shingle: [2.24, 2.24], stone: [1.9, 1.9] } as const;

/** A measured roof in the axes of `plan`. */
function fit(r: Roof, ax: XZ, poly: XZ[]): Roof {
  const u = Math.min(...poly.map(([x, z]) => x * ax[0] + z * ax[1]));
  const v = Math.min(...poly.map(([x, z]) => -x * ax[1] + z * ax[0]));
  return { ...r, u0: r.u0 + u, u1: r.u1 + u, v0: r.v0 + v, v1: r.v1 + v };
}

/** Build one house into the kit's meshes. `near`: a player can come close enough to see how its timber ends. */
export function lodge(
  k: LodgeKit,
  hole: Hole,
  b: HoleJson['buildings'][number],
  seed: number,
  near: boolean,
): void {
  const p = plan(b.poly);
  if (!p.blocks.length || p.area < 4) return;
  const known = HOUSES.find((h) => h.name.test(b.name ?? ''));
  if (known) p.blocks = known.roofs.map((r) => fit(r, p.ax, b.poly));
  const g = hole.ground;
  let lo = Infinity;
  let hi = -Infinity;
  for (const [x, z] of b.poly) {
    const h = g.height(x, z);
    lo = Math.min(lo, h);
    hi = Math.max(hi, h);
  }
  const level = (lo + hi) / 2;
  const style: Style = STONE.test(b.name ?? '') ? 'stone' : 'log';
  const floor = Math.min(hi, lo + 1.6) + 0.25;
  const guess = p.area < 30 ? 3.4 : p.area < 150 ? 5.2 : p.area < 500 ? 7.5 : 10;
  const total = b.height ?? guess;
  const at = (u: number, v: number, y: number): P3 => [
    u * p.ax[0] - v * p.ax[1],
    y,
    u * p.ax[1] + v * p.ax[0],
  ];
  const hue = 0.86 + 0.28 * rand(seed, 1);
  const shingles: P3 = known
    ? [0.98, 0.97, 0.95]
    : style === 'stone'
      ? [0.57, 0.23, 0.14]
      : [0.48 * hue, 0.34 * hue, 0.24 * hue];
  const main = p.blocks[0]!;
  const span = (r: Block) => Math.min(r.u1 - r.u0, r.v1 - r.v0);

  p.blocks.forEach((r0: Block & Partial<Roof>, bi) => {
    const r = { ...r0 };
    // A wing runs on under the roof it joins, so the roofs meet in a valley.
    if (bi && !known) {
      for (const m of p.blocks.slice(0, bi)) {
        const into = span(m) / 2;
        const overU = Math.min(r0.u1, m.u1) - Math.max(r0.u0, m.u0);
        const overV = Math.min(r0.v1, m.v1) - Math.max(r0.v0, m.v0);
        if (overV > 1 && Math.abs(r0.u0 - m.u1) < 0.9) r.u0 -= into;
        if (overV > 1 && Math.abs(r0.u1 - m.u0) < 0.9) r.u1 += into;
        if (overU > 1 && Math.abs(r0.v0 - m.v1) < 0.9) r.v0 -= into;
        if (overU > 1 && Math.abs(r0.v1 - m.v0) < 0.9) r.v1 += into;
      }
    }
    const w = span(r0);
    const share = Math.min(1, 0.55 + 0.45 * (w / span(main)));
    const pitch = w > 16 ? 0.3 : w > 10 ? 0.36 : 0.42;
    const guessed = Math.min(w * pitch, total * 0.62);
    const eave = r0.eave === undefined ? floor + Math.max(2.35, total * share - guessed) : level + r0.eave;
    const rise = r0.ridge === undefined ? guessed : level + r0.ridge - eave;
    const roofTint: P3 = r0.flat ? [0.6, 0.78, 1.0] : shingles;
    const long = r0.along ? r0.along === 'u' : r0.u1 - r0.u0 >= r0.v1 - r0.v0;
    // Local axes: s along the ridge, t across it.
    const [s0, s1, t0, t1] = long ? [r.u0, r.u1, r.v0, r.v1] : [r.v0, r.v1, r.u0, r.u1];
    const pt = (s: number, t: number, y: number): P3 => (long ? at(s, t, y) : at(t, s, y));
    // `at` keeps the winding when s runs along u; swapping the axes mirrors it.
    const quad = (
      m: Builder,
      a: P3,
      c: P3,
      d: P3,
      e: P3,
      uv: [number, number][],
      sh: number | [number, number, number, number],
      tint?: P3,
    ) => {
      if (long) m.quad(a, c, d, e, uv, sh, tint);
      else if (typeof sh === 'number') m.quad(c, a, e, d, [uv[1]!, uv[0]!, uv[3]!, uv[2]!], sh, tint);
      else m.quad(c, a, e, d, [uv[1]!, uv[0]!, uv[3]!, uv[2]!], [sh[1], sh[0], sh[3], sh[2]], tint);
    };
    const tm = (t0 + t1) / 2;
    const hw = (t1 - t0) / 2;
    const ridge = eave + rise;
    const skin = style === 'log' ? k.logs : k.stone;
    const [tu, tv] = style === 'log' ? TILE.logs : TILE.stone;
    const wallTint: P3 = style === 'log' ? [hue, hue * 0.97, hue * 0.94] : [1.1, 1.06, 1];
    const base = lo - 0.4;

    // One wall face: outside to the right of a->b seen from above (s, t plane, t to the right of s).
    const wall = (sa: number, ta: number, sb: number, tb: number, y1: number) => {
      const L = Math.hypot(sb - sa, tb - ta);
      const u = (sa + ta) / 1;
      const rows: [number, number, Builder, number, number, P3][] = [];
      rows.push([base, floor, k.stone, 0.62, 0.85, [1, 0.98, 0.95]]);
      rows.push([floor, floor + 0.7, skin, 0.78, 1, wallTint]);
      rows.push([floor + 0.7, y1 - 0.9, skin, 1, 1, wallTint]);
      rows.push([y1 - 0.9, y1, skin, 1, 0.42, wallTint]);
      for (const [ya, yb, m, sa0, sb0, tint] of rows) {
        const [a1, a2] = m === k.stone ? TILE.stone : [tu, tv];
        quad(
          m,
          pt(sb, tb, ya),
          pt(sa, ta, ya),
          pt(sa, ta, yb),
          pt(sb, tb, yb),
          [
            [(u + L) / a1, -(ya - floor) / a2],
            [u / a1, -(ya - floor) / a2],
            [u / a1, -(yb - floor) / a2],
            [(u + L) / a1, -(yb - floor) / a2],
          ],
          [sa0, sa0, sb0, sb0],
          tint,
        );
      }
      // Openings, a storey at a time.
      const storeys = Math.max(1, Math.floor((y1 - floor + 0.4) / 2.9));
      const nw = Math.floor((L - 1.2) / 2.7);
      const nx = (ta - tb) / L;
      const ns = (sb - sa) / L;
      const diamond = style === 'log' && storeys > 1;
      for (let f = 0; f < storeys; f++) {
        for (let i = 0; i < nw; i++) {
          const c = L / 2 + (i - (nw - 1) / 2) * 2.7;
          const door =
            f === 0 &&
            bi === 0 &&
            i === Math.floor(nw / 2) &&
            L > 6 &&
            Math.abs(L - Math.max(s1 - s0, 0)) < 0.1;
          const ww = door ? 0.62 : 0.58;
          const y0 = floor + f * 2.9 + (door ? 0.02 : 0.95);
          // Under a low eave the windows are shorter, down to a slot.
          const h = Math.min(door ? 2.15 : 1.3, y1 - 0.2 - y0);
          if (h < 0.7) continue;
          // Blocks may overlap: the earlier one owns the wall there, and its windows.
          const [cs, ct] = [sa + ((sb - sa) * c) / L, ta + ((tb - ta) * c) / L];
          const [cu, cv] = long ? [cs, ct] : [ct, cs];
          if (
            p.blocks.some(
              (m, mi) => mi < bi && cu > m.u0 - 0.7 && cu < m.u1 + 0.7 && cv > m.v0 - 0.7 && cv < m.v1 + 0.7,
            )
          )
            continue;
          const o = 0.05;
          const q = (d: number, y: number, out = o): P3 =>
            pt(sa + ((sb - sa) * d) / L + nx * out, ta + ((tb - ta) * d) / L + ns * out, y);
          const cell: [number, number] = door ? [0, 0.5] : diamond && f > 0 ? [0, 0] : [0.5, 0];
          const uv = (x: number, y: number): [number, number] => [
            cell[0] + 0.004 + x * 0.492,
            cell[1] + 0.004 + y * 0.492,
          ];
          quad(
            k.window,
            q(c + ww, y0),
            q(c - ww, y0),
            q(c - ww, y0 + h),
            q(c + ww, y0 + h),
            [uv(1, 1), uv(0, 1), uv(0, 0), uv(1, 0)],
            [1, 1, 0.8, 0.8],
          );
          // Head and sill stand proud of the wall.
          for (const [y, hh] of [
            [y0 + h, 0.14],
            [y0 - 0.1, 0.1],
          ] as const) {
            if (door && y < y0) continue;
            if (near) {
              const a = q(c - ww - 0.12, y + hh, 0.02);
              const e = q(c + ww + 0.12, y + hh, 0.02);
              k.wood.beam(a, e, 0.17, hh, 6, 0.5, rand(i, f + seed));
            } else {
              // From far away only its face counts.
              const [l, r, v0, v1] = [c - ww - 0.12, c + ww + 0.12, stripV(6, 1), stripV(6, 0)];
              const grain: [number, number][] = [
                [0.7, v0],
                [0, v0],
                [0, v1],
                [0.7, v1],
              ];
              quad(k.wood, q(r, y, 0.1), q(l, y, 0.1), q(l, y + hh, 0.1), q(r, y + hh, 0.1), grain, 0.4);
            }
          }
        }
      }
    };
    wall(s1, t0, s0, t0, eave);
    wall(s0, t1, s1, t1, eave);
    wall(s0, t0, s0, t1, eave);
    wall(s1, t1, s1, t0, eave);

    // Gables: shingled above the plate.
    for (const [s, dir] of [
      [s0, -1],
      [s1, 1],
    ] as const) {
      const a = pt(s, t0, eave);
      const c = pt(s, t1, eave);
      const d = pt(s, tm, ridge);
      const uv: [number, number][] = [
        [t0 / 2.24, 0],
        [t1 / 2.24, 0],
        [tm / 2.24, -rise / 2.24],
      ];
      const tint: P3 = [0.38 * hue, 0.25 * hue, 0.16 * hue];
      if (dir > 0 === long) k.shingle.tri(c, a, d, [uv[1]!, uv[0]!, uv[2]!], tint);
      else k.shingle.tri(a, c, d, uv, tint);
      if (r0.glass === (dir < 0 ? 'low' : 'high')) {
        // A wall of tall panes that follows the roof.
        const wide = 1.9;
        for (let i = -2; i <= 2; i++) {
          const top = eave + rise * (1 - (Math.abs(i) * wide + wide / 2) / hw) - 0.5;
          const rows = Math.max(1, Math.round((top - floor - 0.7) / 2.6));
          for (let f = 0; f < rows; f++) {
            const [ya, yb] = [f, f + 0.94].map((q) => floor + 0.7 + ((top - floor - 0.7) * q) / rows) as [
              number,
              number,
            ];
            const o = s + dir * 0.07;
            const [ta, tb] = [tm + (i - 0.46) * wide, tm + (i + 0.46) * wide];
            const uvw: [number, number][] = [
              [0.504, 0.496],
              [0.996, 0.496],
              [0.996, 0.004],
              [0.504, 0.004],
            ];
            if (dir > 0 === long)
              k.window.quad(pt(o, tb, ya), pt(o, ta, ya), pt(o, ta, yb), pt(o, tb, yb), uvw);
            else k.window.quad(pt(o, ta, ya), pt(o, tb, ya), pt(o, tb, yb), pt(o, ta, yb), uvw);
          }
        }
      } else if (rise > 2.2) {
        const y = eave + rise * 0.22;
        const o = s + dir * 0.05;
        const ww = 0.55;
        const uvw: [number, number][] = [
          [0.496, 0.496],
          [0.004, 0.496],
          [0.004, 0.004],
          [0.496, 0.004],
        ];
        const l = pt(o, tm - ww, y);
        const m = pt(o, tm + ww, y);
        const n = pt(o, tm + ww, y + 1.25);
        const z = pt(o, tm - ww, y + 1.25);
        if (dir > 0 === long) k.window.quad(m, l, z, n, uvw);
        else k.window.quad(l, m, n, z, uvw);
      }
    }
    // Roof: two slopes with real thickness, over deep eaves.
    const over = Math.min(0.75, hw * 0.3);
    const drop = (rise / hw) * over;
    const sl = Math.hypot(hw + over, rise + drop);
    const e0 = s0 - 0.6;
    const e1 = s1 + 0.6;
    const th = 0.16;
    for (const sg of [-1, 1]) {
      const te = tm + sg * (hw + over);
      const ye = eave - drop + th;
      const yr = ridge + th;
      const U0 = e0 / 2.24;
      const U1 = e1 / 2.24;
      const V1 = sl / 2.24;
      const a = pt(e0, te, ye);
      const c = pt(e1, te, ye);
      const d = pt(e1, tm, yr);
      const e = pt(e0, tm, yr);
      const lowr = (q: P3): P3 => [q[0], q[1] - th - 0.02, q[2]];
      if (sg > 0) {
        quad(
          k.shingle,
          a,
          c,
          d,
          e,
          [
            [U0, V1],
            [U1, V1],
            [U1, 0],
            [U0, 0],
          ],
          [0.92, 0.92, 1.05, 1.05],
          roofTint,
        );
        quad(
          k.wood,
          lowr(c),
          lowr(a),
          lowr(e),
          lowr(d),
          [
            [U1, 0.79],
            [U0, 0.79],
            [U0, 0.86],
            [U1, 0.86],
          ],
          0.22,
        );
        quad(
          k.wood,
          lowr(a),
          lowr(c),
          c,
          a,
          [
            [0, 0.86],
            [4, 0.86],
            [4, 0.8],
            [0, 0.8],
          ],
          0.5,
        );
      } else {
        quad(
          k.shingle,
          c,
          a,
          e,
          d,
          [
            [U1, V1],
            [U0, V1],
            [U0, 0],
            [U1, 0],
          ],
          [0.92, 0.92, 1.05, 1.05],
          roofTint,
        );
        quad(
          k.wood,
          lowr(a),
          lowr(c),
          lowr(d),
          lowr(e),
          [
            [U0, 0.79],
            [U1, 0.79],
            [U1, 0.86],
            [U0, 0.86],
          ],
          0.22,
        );
        quad(
          k.wood,
          lowr(c),
          lowr(a),
          a,
          c,
          [
            [0, 0.86],
            [4, 0.86],
            [4, 0.8],
            [0, 0.8],
          ],
          0.5,
        );
      }
      // Barge boards on the gable ends.
      for (const [s, dir] of [
        [e0, -1],
        [e1, 1],
      ] as const) {
        const x = pt(s, te, ye);
        const y = pt(s, tm, yr);
        const f = (q: P3): P3 => [q[0], q[1] - 0.3, q[2]];
        const uv: [number, number][] = [
          [0, 0.86],
          [sl / 2, 0.86],
          [sl / 2, 0.8],
          [0, 0.8],
        ];
        if (dir * sg > 0) quad(k.wood, f(y), f(x), x, y, uv, 0.55);
        else quad(k.wood, f(x), f(y), y, x, uv, 0.55);
      }
    }
    // Purlin ends carry the overhang.
    for (const [s, dir] of [
      [s0, -1],
      [s1, 1],
    ] as const) {
      for (const f of r0.flat ? [] : [-0.92, -0.46, 0, 0.46, 0.92]) {
        const y = eave + rise * (1 - Math.abs(f)) - 0.14;
        logBetween(
          k.wood,
          k.log,
          pt(s - dir * 0.3, tm + f * hw, y),
          pt(s + dir * 0.72, tm + f * hw, y),
          0.13,
          LOG_TINT,
        );
      }
    }
    // Corner logs hide the joint of the wall sheets.
    if (style === 'log')
      for (const s of [s0, s1])
        for (const t of [t0, t1])
          logBetween(k.wood, k.log, pt(s, t, floor - 0.1), pt(s, t, eave), 0.2, LOG_TINT);

    // Chimney on the ridge.
    const fires =
      bi === 0 && p.area > 45 && known?.chimneys !== false ? Math.min(3, 1 + Math.floor((s1 - s0) / 28)) : 0;
    for (let i = 0; i < fires; i++) {
      const s = s0 + ((s1 - s0) * (i + 0.5 + 0.22 * (rand(seed, i) - 0.5))) / fires;
      const t = tm + hw * 0.24;
      const cw = Math.min(0.95, 0.45 + w * 0.045);
      const y1 = ridge + 1.1;
      const y0 = eave;
      const c = (a: number, d: number, y: number, gg = 1) => pt(s + a * cw * gg, t + d * cw * 0.7 * gg, y);
      const faces: [number, number, number, number][] = [
        [1, -1, -1, -1],
        [-1, 1, 1, 1],
        [-1, -1, -1, 1],
        [1, 1, 1, -1],
      ];
      for (const [a, d, e, f] of faces) {
        const L = Math.hypot(a - e, d - f) * cw * 0.5;
        quad(
          k.stone,
          c(e, f, y0),
          c(a, d, y0),
          c(a, d, y1),
          c(e, f, y1),
          [
            [L, (y1 - y0) / 1.9],
            [0, (y1 - y0) / 1.9],
            [0, 0],
            [L, 0],
          ],
          [0.8, 0.8, 1, 1],
        );
        quad(
          k.stone,
          c(e, f, y1 - 0.2, 1.14),
          c(a, d, y1 - 0.2, 1.14),
          c(a, d, y1, 1.14),
          c(e, f, y1, 1.14),
          [
            [L, 0.1],
            [0, 0.1],
            [0, 0],
            [L, 0],
          ],
          1.1,
        );
      }
      quad(
        k.stone,
        c(-1, 1, y1, 1.14),
        c(1, 1, y1, 1.14),
        c(1, -1, y1, 1.14),
        c(-1, -1, y1, 1.14),
        [
          [0, 1],
          [1, 1],
          [1, 0],
          [0, 0],
        ],
        0.9,
      );
      quad(
        k.stone,
        c(-1, 1, y1 + 0.01, 0.55),
        c(1, 1, y1 + 0.01, 0.55),
        c(1, -1, y1 + 0.01, 0.55),
        c(-1, -1, y1 + 0.01, 0.55),
        [
          [0, 1],
          [1, 1],
          [1, 0],
          [0, 0],
        ],
        0.04,
      );
    }
  });
}
