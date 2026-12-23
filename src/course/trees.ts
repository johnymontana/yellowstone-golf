import { gunzip } from './planes.ts';

/** Keep in step with KIND in tools/geo/woods.py. `burnt` is a trunk that a forest fire left standing. */
export const TreeKind = {
  lodgepole: 0,
  spruce: 1,
  snag: 2,
  young: 3,
  aspen: 4,
  willow: 5,
  burnt: 6,
} as const;
/** Records that are no single standing tree: a trunk on the ground, a handful of trees, a trunk washed ashore. */
const FALLEN = 8;
const CLUMP = 9;
const DRIFT = 10;

/** A dead trunk on the ground. */
export interface FallenTree {
  /** Middle of the trunk. */
  x: number;
  z: number;
  /** Direction from the root to the tip, radians from east toward south. */
  yaw: number;
  length: number;
  /** Radius at the thick end, metres. */
  girth: number;
  /** Bleached and rounded by a lake. */
  drift: boolean;
}

/** Up to seven trees too far from play to be kept one by one; the wood has to look closed there all the same. */
export interface Clump {
  x: number;
  z: number;
  height: number;
  radius: number;
  kind: number;
}

/** Every tree the lidar found, at its real position, height and crown size. */
export class TreeSet {
  /** Standing trees. */
  readonly count: number;
  readonly x: Float32Array;
  readonly z: Float32Array;
  readonly height: Float32Array;
  /** Crown radius, metres. */
  readonly radius: Float32Array;
  readonly kind: Uint8Array;
  /** Per-tree random byte: hue, rotation, model variant. */
  readonly tint: Uint8Array;
  readonly fallen: FallenTree[] = [];
  readonly clumps: Clump[] = [];
  private readonly start: Uint32Array;
  private readonly items: Uint32Array;
  private readonly cells: number;
  private readonly half: number;
  static readonly CELL = 16;

  constructor(raw: Uint8Array<ArrayBuffer>, size: number) {
    let n = 0;
    while (n < raw.length / 8 && raw[n * 8 + 6]! < FALLEN) n++;
    this.count = n;
    const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    this.x = new Float32Array(n);
    this.z = new Float32Array(n);
    this.height = new Float32Array(n);
    this.radius = new Float32Array(n);
    this.kind = new Uint8Array(n);
    this.tint = new Uint8Array(n);
    for (let i = 0, o = 0; i < n; i++, o += 8) {
      this.x[i] = v.getInt16(o, true) / 50;
      this.z[i] = v.getInt16(o + 2, true) / 50;
      this.height[i] = raw[o + 4]! / 5;
      this.radius[i] = raw[o + 5]! / 50;
      this.kind[i] = raw[o + 6]!;
      this.tint[i] = raw[o + 7]!;
    }
    for (let o = n * 8; o < raw.length; o += 8) {
      const [x, z] = [v.getInt16(o, true) / 50, v.getInt16(o + 2, true) / 50];
      const [size5, wide, k, t] = [raw[o + 4]! / 5, raw[o + 5]!, raw[o + 6]!, raw[o + 7]!];
      if ((k & 15) === CLUMP) this.clumps.push({ x, z, height: size5, radius: wide / 50, kind: k >> 4 });
      else
        this.fallen.push({
          x,
          z,
          yaw: (t / 128) * Math.PI,
          length: size5,
          girth: wide / 250,
          drift: k === DRIFT,
        });
    }
    // Counting-sort the trees into a uniform grid for queries.
    this.half = size / 2;
    const c = (this.cells = Math.ceil(size / TreeSet.CELL));
    this.start = new Uint32Array(c * c + 1);
    this.items = new Uint32Array(n);
    const cell = new Uint32Array(n);
    for (let i = 0; i < n; i++) this.start[(cell[i] = this.cellOf(this.x[i]!, this.z[i]!)) + 1]!++;
    for (let i = 0; i < c * c; i++) this.start[i + 1]! += this.start[i]!;
    const at = this.start.slice();
    for (let i = 0; i < n; i++) this.items[at[cell[i]!]!++] = i;
  }

  static async decode(buf: ArrayBuffer, size: number): Promise<TreeSet> {
    return new TreeSet(await gunzip(buf), size);
  }

  private clampCell(v: number): number {
    return Math.min(Math.max(Math.floor((v + this.half) / TreeSet.CELL), 0), this.cells - 1);
  }

  private cellOf(x: number, z: number): number {
    return this.clampCell(z) * this.cells + this.clampCell(x);
  }

  /** Call `f` with the index of every tree whose trunk is within `r` metres of (x, z). */
  near(x: number, z: number, r: number, f: (i: number) => void): void {
    const x0 = this.clampCell(x - r);
    const x1 = this.clampCell(x + r);
    const z0 = this.clampCell(z - r);
    const z1 = this.clampCell(z + r);
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        const c = cz * this.cells + cx;
        for (let k = this.start[c]!; k < this.start[c + 1]!; k++) {
          const i = this.items[k]!;
          const dx = this.x[i]! - x;
          const dz = this.z[i]! - z;
          if (dx * dx + dz * dz <= r * r) f(i);
        }
      }
    }
  }
}
