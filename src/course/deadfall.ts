/** How fallen trunks come to rest: on the slope of the ground, and across each other. */
import type { Heightfield } from './heightfield.ts';
import type { Hole } from './hole.ts';
import type { FallenTree } from './trees.ts';

/** A trunk at rest: middle of its root end and of its tip, x, y, z each. */
export interface Rest {
  root: [x: number, y: number, z: number];
  tip: [x: number, y: number, z: number];
  /** Radius at the root; the tip has TAPER of it. */
  girth: number;
  drift: boolean;
}

export const TAPER = 0.4;
/** Share of the thickness that has sunk into the ground. */
const SUNK = 0.3;
/**
 * How far an end is lifted at most above where it would lie, in thicknesses of the trunk and as a share of its length.
 * They have lain there since the fires of 1988: in a heap they broke and settled, and few still point into the air.
 */
const LIFT = { girths: 2.5, slant: 0.04 };
const CELL = 24;

/** Where two trunks cross, as shares of their lengths; null when they do not. */
function crossing(a: Rest, b: Rest): [number, number] | null {
  const [ax, az, bx, bz] = [
    a.tip[0] - a.root[0],
    a.tip[2] - a.root[2],
    b.tip[0] - b.root[0],
    b.tip[2] - b.root[2],
  ];
  const d = ax * bz - az * bx;
  if (Math.abs(d) < 1e-3) return null;
  const [cx, cz] = [b.root[0] - a.root[0], b.root[2] - a.root[2]];
  const s = (cx * bz - cz * bx) / d;
  const t = (cx * az - cz * ax) / d;
  return s > 0.02 && s < 0.98 && t > 0.02 && t < 0.98 ? [s, t] : null;
}

const at = (r: Rest, s: number) => r.root[1] + (r.tip[1] - r.root[1]) * s;
const thick = (r: Rest, s: number) => r.girth * (1 + (TAPER - 1) * s);

/** Lays the trunks down one after the other; a later one leans on those it falls across. */
export function layDown(trunks: readonly FallenTree[], ground: Pick<Heightfield, 'height'>): Rest[] {
  const cells = new Map<string, Rest[]>();
  return trunks.map((f) => {
    const [dx, dz] = [(Math.cos(f.yaw) * f.length) / 2, (Math.sin(f.yaw) * f.length) / 2];
    const low = f.girth * (1 - 2 * SUNK);
    const r: Rest = {
      root: [f.x - dx, 0, f.z - dz],
      tip: [f.x + dx, 0, f.z + dz],
      girth: f.girth,
      drift: f.drift,
    };
    r.root[1] = ground.height(r.root[0], r.root[2]) + low;
    r.tip[1] = ground.height(r.tip[0], r.tip[2]) + low * TAPER;
    // A stiff trunk rests on the humps between its ends, and has sunk into them by half its thickness.
    let hump = 0;
    for (const s of [0.25, 0.5, 0.75])
      hump = Math.max(
        hump,
        ground.height(f.x + dx * (2 * s - 1), f.z + dz * (2 * s - 1)) + low * 0.6 - at(r, s) - thick(r, s),
      );
    r.root[1] += Math.min(hump, 0.5);
    r.tip[1] += Math.min(hump, 0.5);
    const lift = Math.min(LIFT.girths * f.girth, LIFT.slant * f.length);
    const most = [r.root[1] + lift, r.tip[1] + lift];
    const [i0, i1] = [f.x - Math.abs(dx), f.x + Math.abs(dx)].map((v) => Math.floor(v / CELL));
    const [j0, j1] = [f.z - Math.abs(dz), f.z + Math.abs(dz)].map((v) => Math.floor(v / CELL));
    const near = new Set<Rest>();
    for (let j = j0!; j <= j1!; j++)
      for (let i = i0!; i <= i1!; i++) {
        const k = `${i},${j}`;
        const c = cells.get(k);
        if (c) c.forEach((o) => near.add(o));
        else cells.set(k, []);
      }
    for (const o of near) {
      const c = crossing(r, o);
      if (!c) continue;
      const [s, t] = c;
      const up = at(o, t) + (thick(o, t) + thick(r, s)) * 0.92 - at(r, s);
      if (up <= 0) continue;
      // The nearer end is the one that is lifted; the other stays on the ground like the foot of a ladder.
      const [end, top] = s > 0.5 ? [r.tip, most[1]!] : [r.root, most[0]!];
      end[1] = Math.min(end[1] + up / Math.max(s, 1 - s), top);
    }
    for (let j = j0!; j <= j1!; j++) for (let i = i0!; i <= i1!; i++) cells.get(`${i},${j}`)!.push(r);
    return r;
  });
}

const known = new WeakMap<Hole, Rest[]>();

/** The trunks of a hole as they lie: one answer for the picture and for the ball. */
export function restsOf(hole: Hole): Rest[] {
  let r = known.get(hole);
  if (!r) known.set(hole, (r = layDown(hole.trees.fallen, hole.ground)));
  return r;
}
