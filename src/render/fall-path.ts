/**
 * The way the water takes in a thin fall, worked out once on the hole's own ground: thrown from the lip, slowed by the
 * air, and where rock comes out from under it, down along the rock, spreading. No three.js in here.
 */
import type { Heightfield } from '../course/heightfield.ts';
import type { FallsDef, XZ } from '../course/types.ts';

const G = 9.81;
/** Strands side by side, and moments along each. */
export const STRANDS = 9;
export const MOMENTS = 64;

export interface FallPath {
  /** Way of the flow over the ground, and the way across it. */
  dir: XZ;
  across: XZ;
  /** Seconds the middle strand needs, lip to foot. */
  last: number;
  /** STRANDS rows of MOMENTS: x, y, z from the lip, and the seconds until it met rock, or until now. */
  at: Float32Array;
  /** Half width of the water at each moment. */
  half: Float32Array;
  /** Metres the middle strand has gone since it first met rock. */
  rock: Float32Array;
  foot: [x: number, y: number, z: number];
}

/** A fall narrow enough to be made of single gouts and threads of water, not of a sheet. */
export const thin = (f: FallsDef): boolean => f.style !== undefined || f.width < 6;

/** Width at the foot. Water that runs down rock spreads into a skirt; water in the air hardly does. */
export const footWidth = (f: FallsDef): number =>
  f.foot ?? (f.style === 'stepped' ? f.width * 3 : f.width * 1.5);

export function fallPath(g: Heightfield, f: FallsDef): FallPath {
  const [tx, tz, ty] = f.top;
  const [bx, bz, by] = f.bottom;
  const run = Math.hypot(bx - tx, bz - tz) || 1;
  const dir: XZ = [(bx - tx) / run, (bz - tz) / run];
  const across: XZ = [-dir[1], dir[0]];
  const stepped = f.style === 'stepped';
  // A thin stream breaks into spray and falls no faster than its largest drops; a thick one hardly feels the air.
  const most = Math.min(30, 9 + 5 * f.width);
  // A thread of water comes apart in the air, a river stays together. Metres to each side for each metre down.
  const loose = 0.012 + 0.02 / Math.max(1, f.width);
  const ground = (s: number, u: number) =>
    g.height(tx + dir[0] * s + across[0] * u, tz + dir[1] * s + across[1] * u);

  /** One strand, `c` -1..1 across. `spread`: how much the half width grows for each metre run on rock. */
  const strand = (c: number, spread: number) => {
    const out: [s: number, y: number, u: number, air: number, half: number, rock: number][] = [];
    let half = f.width / 2;
    let s = -0.6;
    // The river's own surface, but not where the survey has the lip already gone.
    const bed = (at: number) => Math.min(ty + 0.8, Math.max(ty - 0.3, ground(at, c * half)));
    let y = bed(s);
    // A brook slides over its lip, a river is thrown clear of it.
    let vs = 0.3 + 0.45 * f.width;
    let vy = 0;
    let air = 0;
    let rock = 0;
    let met = false;
    const dt = 0.02;
    for (let t = 0; t < 30; t += dt) {
      out.push([s, y, c * half, air, half, rock]);
      if (y <= by + 0.05) break;
      if (s < 0) {
        s += vs * dt;
        air += dt;
        y = Math.min(y, bed(s));
        continue;
      }
      const v = Math.hypot(vs, vy);
      const drag = (G / (most * most)) * v;
      vy -= (G + drag * vy) * dt;
      vs -= drag * vs * dt;
      let s1 = s + vs * dt;
      let y1 = y + vy * dt;
      const h = ground(s1, c * half);
      const touch = y1 < h - 0.02;
      if (touch) {
        // On the rock: on a face the water is pushed out in front of it, on a ledge it is carried by it.
        let out = 0;
        while (out < 0.8 && ground(s1 + out, c * half) > y1) out += 0.05;
        if (out < 0.8) s1 += out;
        else y1 = Math.min(y, h);
        const [ds, dy] = [s1 - s, y1 - y];
        const way = Math.hypot(ds, dy) || 1e-3;
        // The survey smears an upright wall over two metres: what is steeper than some 65 degrees the water falls clear of.
        met ||= stepped || (ty - y > 0.15 * (ty - by) && ds > 0.5 * -dy);
        if (met) {
          // Friction holds it to a few metres a second; it leaps again wherever the rock falls away under it.
          const pace = Math.max(0.8, Math.min(v, stepped ? 5 : 8) * Math.exp(-dt * 1.4));
          vs = (ds / way) * pace;
          vy = (dy / way) * pace;
        }
      }
      const way = Math.hypot(s1 - s, y1 - y);
      if (met) rock += way;
      else air += dt;
      half += way * (met ? spread : loose);
      s = s1;
      y = Math.max(by, y1);
    }
    return out;
  };
  const bare = strand(0, 0);
  const end = bare[bare.length - 1]!;
  const first = bare.find((p) => p[5] > 0)?.[4] ?? 0;
  const spread = end[5] > 2 ? Math.max(0.012, (footWidth(f) / 2 - first) / end[5]) : 0.012;
  const middle = strand(0, spread);
  const last = (middle.length - 1) * 0.02;
  const at = new Float32Array(STRANDS * MOMENTS * 4);
  const half = new Float32Array(MOMENTS);
  const rock = new Float32Array(MOMENTS);
  for (let c = 0; c < STRANDS; c++) {
    const p = strand((c / (STRANDS - 1)) * 2 - 1, spread);
    for (let m = 0; m < MOMENTS; m++) {
      const q = p[Math.min(p.length - 1, Math.round(((m / (MOMENTS - 1)) * last) / 0.02))]!;
      const o = (c * MOMENTS + m) * 4;
      at[o] = dir[0] * q[0] + across[0] * q[2];
      at[o + 1] = q[1] - ty;
      at[o + 2] = dir[1] * q[0] + across[1] * q[2];
      at[o + 3] = q[3];
      if (c === (STRANDS - 1) / 2) {
        half[m] = q[4];
        rock[m] = q[5];
      }
    }
  }
  const o = (((STRANDS - 1) / 2) * MOMENTS + MOMENTS - 1) * 4;
  return { dir, across, last, at, half, rock, foot: [tx + at[o]!, by, tz + at[o + 2]!] };
}

/** Share of the sun that reaches a point, by the ground alone: 1 clear, 0 behind a wall. */
export function sunlit(
  g: Heightfield,
  at: readonly [number, number, number],
  sun: readonly [number, number, number],
): number {
  const [sx, sy, sz] = sun;
  if (sy <= 0) return 0;
  let clear = 1;
  for (let d = 3; d < 500; d *= 1.06) {
    const [x, y, z] = [at[0] + sx * d, at[1] + sy * d, at[2] + sz * d];
    if (y > g.max || !g.contains(x, z, 1)) break;
    clear = Math.min(clear, (y - g.height(x, z)) / (d * 0.02) + 0.5);
    if (clear <= 0) return 0;
  }
  return Math.min(1, clear);
}
