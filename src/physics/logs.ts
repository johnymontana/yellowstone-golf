/** Fallen trunks as the ball meets them: low walls that stop what rolls and let what flies pass over. */
import { restsOf, TAPER, type Rest } from '../course/deadfall.ts';
import type { Hole } from '../course/hole.ts';
import { RADIUS } from './flight.ts';

const CELL = 8;
/** A trunk is listed in every cell that comes this close to it: more than half a step of the fastest ball. */
const ROOM = 1;

export interface Contact {
  /** Share of the step before the ball touches the bark; 2 when it does not. */
  when: number;
  /** Which way the ball is thrown back, level. */
  x: number;
  z: number;
}

/** Where a step from (ax, ay, az) by (dx, dy, dz) meets a trunk. */
export function meetLog(
  r: Rest,
  ax: number,
  ay: number,
  az: number,
  dx: number,
  dy: number,
  dz: number,
  out: Contact,
): void {
  out.when = 2;
  const ux = r.tip[0] - r.root[0];
  const uz = r.tip[2] - r.root[2];
  const long = Math.sqrt(ux * ux + uz * uz) || 1;
  const ox = ax - r.root[0];
  const oz = az - r.root[2];
  // Distance from the axis, and how fast it shrinks.
  const off = (oz * ux - ox * uz) / long;
  const side = off < 0 ? -1 : 1;
  const closing = (-side * (dz * ux - dx * uz)) / long;
  if (closing <= 0) return;
  const t0 = Math.min(Math.max((ox * ux + oz * uz) / (long * long), 0), 1);
  const reach = r.girth * (1 + (TAPER - 1) * t0) + RADIUS;
  const f = Math.max((side * off - reach) / closing, 0);
  if (f > 1) return;
  const t = ((ox + dx * f) * ux + (oz + dz * f) * uz) / (long * long);
  if (t < 0 || t > 1) return;
  // Over it, or under one that lies across others.
  const up = ay + dy * f - (r.root[1] + (r.tip[1] - r.root[1]) * t);
  if (up > reach * 0.8 || up < -reach) return;
  out.when = f;
  out.x = (-uz / long) * side;
  out.z = (ux / long) * side;
}

export class Logs {
  private readonly cells = new Map<number, Rest[]>();

  constructor(rests: Rest[]) {
    for (const r of rests) {
      const [x, z] = [(r.root[0] + r.tip[0]) / 2, (r.root[2] + r.tip[2]) / 2];
      const [ux, uz] = [r.tip[0] - r.root[0], r.tip[2] - r.root[2]];
      const long = Math.hypot(ux, uz) || 1;
      const [w, h] = [Math.abs(ux) / 2 + ROOM, Math.abs(uz) / 2 + ROOM];
      for (let j = Math.floor((z - h) / CELL); j <= Math.floor((z + h) / CELL); j++)
        for (let i = Math.floor((x - w) / CELL); i <= Math.floor((x + w) / CELL); i++) {
          // Long trunks cross few of the cells of their box.
          const [cx, cz] = [(i + 0.5) * CELL - x, (j + 0.5) * CELL - z];
          if (Math.abs(cz * ux - cx * uz) / long > CELL * 0.71 + ROOM) continue;
          const k = Logs.key(i, j);
          const c = this.cells.get(k);
          if (c) c.push(r);
          else this.cells.set(k, [r]);
        }
    }
  }

  private static key(i: number, j: number): number {
    return (j + 512) * 1024 + i + 512;
  }

  /** Trunks that a short step from here can touch. */
  at(x: number, z: number): readonly Rest[] {
    return this.cells.get(Logs.key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? NONE;
  }
}
const NONE: readonly Rest[] = [];

const cache = new WeakMap<Hole, Logs>();

/** The fallen trunks of a hole; null where none lie. */
export function logsOf(hole: Hole): Logs | null {
  if (!hole.trees.fallen.length) return null;
  let l = cache.get(hole);
  if (!l) cache.set(hole, (l = new Logs(restsOf(hole))));
  return l;
}
