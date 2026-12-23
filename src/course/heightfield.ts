import { deckAt, type Deck } from './decks.ts';
import { height16 } from './planes.ts';
import type { GridCoding } from './types.ts';

/**
 * Elevation posts on a square centred at the origin, sampled with a Catmull-Rom patch: it passes
 * through every lidar post and has continuous slope, so putts roll on what the player sees.
 * Rendering and physics must both use this class.
 */
export class Heightfield {
  readonly n: number;
  readonly size: number;
  readonly cell: number;
  readonly min: number;
  readonly max: number;
  readonly data: Float32Array;
  /** Timber platforms over the ground: who stands or plays there stands on them. The terrain is drawn without. */
  decks: readonly Deck[] = [];

  constructor(data: Float32Array, n: number, size: number) {
    this.data = data;
    this.n = n;
    this.size = size;
    this.cell = size / (n - 1);
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of data) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    this.min = lo;
    this.max = hi;
  }

  static async decode(buf: ArrayBuffer, c: GridCoding, size: number): Promise<Heightfield> {
    const v = await height16(buf, c.n);
    const d = new Float32Array(v.length);
    for (let i = 0; i < d.length; i++) d[i] = c.base + v[i]! * c.scale;
    return new Heightfield(d, c.n, size);
  }

  /** Raw post, clamped to the edge. */
  post(ix: number, iz: number): number {
    const m = this.n - 1;
    return this.data[(iz < 0 ? 0 : iz > m ? m : iz) * this.n + (ix < 0 ? 0 : ix > m ? m : ix)]!;
  }

  contains(x: number, z: number, margin = 0): boolean {
    const h = this.size / 2 - margin;
    return x >= -h && x <= h && z >= -h && z <= h;
  }

  /** Elevation at (x, z). */
  height(x: number, z: number): number {
    return this.sample(x, z)[0];
  }

  /**
   * [elevation, dy/dx, dy/dz]. The returned tuple is reused by the next call: read it at once.
   */
  sample(x: number, z: number): readonly [number, number, number] {
    const d = this.decks.length ? deckAt(this.decks, x, z) : null;
    if (!d) return this.bare(x, z);
    OUT[0] = d.y;
    OUT[1] = OUT[2] = 0;
    return OUT;
  }

  /** The same for the ground itself, below any deck. */
  bare(x: number, z: number): readonly [number, number, number] {
    const half = this.size / 2;
    const m = this.n - 1;
    const u = Math.min(Math.max((x + half) / this.cell, 0), m - 1e-6);
    const v = Math.min(Math.max((z + half) / this.cell, 0), m - 1e-6);
    const ix = Math.floor(u);
    const iz = Math.floor(v);
    weights(u - ix, WX, DX);
    weights(v - iz, WZ, DZ);
    let y = 0;
    let gx = 0;
    let gz = 0;
    for (let j = 0; j < 4; j++) {
      let r = 0;
      let d = 0;
      for (let i = 0; i < 4; i++) {
        const h = this.post(ix + i - 1, iz + j - 1);
        r += h * WX[i]!;
        d += h * DX[i]!;
      }
      y += r * WZ[j]!;
      gx += d * WZ[j]!;
      gz += r * DZ[j]!;
    }
    OUT[0] = y;
    OUT[1] = gx / this.cell;
    OUT[2] = gz / this.cell;
    return OUT;
  }

  /** Unit normal at (x, z), written to `out`. */
  normal<T extends { x: number; y: number; z: number }>(x: number, z: number, out: T): T {
    const [, gx, gz] = this.sample(x, z);
    const k = 1 / Math.hypot(gx, 1, gz);
    out.x = -gx * k;
    out.y = k;
    out.z = -gz * k;
    return out;
  }

  /** First point where the segment a→b goes under the ground, as a fraction of its length, or -1. */
  raycast(ax: number, ay: number, az: number, bx: number, by: number, bz: number, step = 1): number {
    const len = Math.hypot(bx - ax, by - ay, bz - az);
    const n = Math.max(1, Math.ceil(len / step));
    let prev = 0;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      if (ay + (by - ay) * t < this.height(ax + (bx - ax) * t, az + (bz - az) * t)) {
        let lo = prev;
        let hi = t;
        for (let k = 0; k < 12; k++) {
          const q = (lo + hi) / 2;
          if (ay + (by - ay) * q < this.height(ax + (bx - ax) * q, az + (bz - az) * q)) hi = q;
          else lo = q;
        }
        return hi;
      }
      prev = t;
    }
    return -1;
  }
}

const WX = new Float64Array(4);
const WZ = new Float64Array(4);
const DX = new Float64Array(4);
const DZ = new Float64Array(4);
const OUT: [number, number, number] = [0, 0, 0];

function weights(t: number, w: Float64Array, d: Float64Array): void {
  const t2 = t * t;
  const t3 = t2 * t;
  w[0] = -0.5 * t3 + t2 - 0.5 * t;
  w[1] = 1.5 * t3 - 2.5 * t2 + 1;
  w[2] = -1.5 * t3 + 2 * t2 + 0.5 * t;
  w[3] = 0.5 * t3 - 0.5 * t2;
  d[0] = -1.5 * t2 + 2 * t - 0.5;
  d[1] = 4.5 * t2 - 5 * t;
  d[2] = -4.5 * t2 + 4 * t + 0.5;
  d[3] = 1.5 * t2 - t;
}
