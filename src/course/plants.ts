/**
 * Plants of particular places, from the field `plants` of a hole: wet meadow with sedge, the rims of hot springs, dunes,
 * and how far the grass has turned to straw. A hole without the field has none of it.
 */
import type { XZ } from './types.ts';

export interface PlantsDef {
  /** Share of the wild grass that has turned to straw and gold, 0-1: about 0.5 early in September, 0.8 at its end. */
  cured?: number;
  /** Wet meadow. `pools`: share of it under standing water; tools/geo/woods.py lays the pools. */
  wet?: { poly: XZ[]; pools?: number }[];
  /** How much grows where warm ground begins, 0-1. */
  springs?: number;
  /** Sand above the waterline that carries grass. */
  dunes?: { poly: XZ[] }[];
}

/** Metres from the border of a polygon, positive inside. */
export function inside(poly: XZ[], x: number, z: number): number {
  let odd = false;
  let near = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[i]!;
    const [bx, bz] = poly[j]!;
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) odd = !odd;
    const [ux, uz] = [bx - ax, bz - az];
    const t = Math.min(Math.max(((x - ax) * ux + (z - az) * uz) / (ux * ux + uz * uz || 1), 0), 1);
    near = Math.min(near, Math.hypot(ax + ux * t - x, az + uz * t - z));
  }
  return odd ? near : -near;
}

/** Areas with a soft border `edge` metres wide: 1 inside, 0 outside. `wander` moves the border in and out. */
export class Areas {
  /** With the square each of them can reach. */
  readonly list: { poly: XZ[]; box: [number, number, number, number] }[];
  private readonly edge: number;

  constructor(polys: XZ[][], edge: number) {
    this.edge = edge;
    this.list = polys.map((poly) => {
      const xs = poly.map((p) => p[0]);
      const zs = poly.map((p) => p[1]);
      return {
        poly,
        box: [
          Math.min(...xs) - edge * 2,
          Math.min(...zs) - edge * 2,
          Math.max(...xs) + edge * 2,
          Math.max(...zs) + edge * 2,
        ],
      };
    });
  }

  at(x: number, z: number, wander = 0): number {
    let most = 0;
    for (const { poly, box } of this.list) {
      if (x < box[0] || z < box[1] || x > box[2] || z > box[3]) continue;
      most = Math.max(most, Math.min((inside(poly, x, z) + wander) / this.edge + 0.5, 1));
    }
    return most;
  }
}
