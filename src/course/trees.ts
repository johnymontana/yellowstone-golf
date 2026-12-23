import { gunzip } from './planes.ts';

export const TreeKind = { lodgepole: 0, spruce: 1, snag: 2, young: 3 } as const;

/** Every tree the lidar found, at its real position, height and crown size. */
export class TreeSet {
  readonly count: number;
  readonly x: Float32Array;
  readonly z: Float32Array;
  readonly height: Float32Array;
  /** Crown radius, metres. */
  readonly radius: Float32Array;
  readonly kind: Uint8Array;
  /** Per-tree random byte: hue, rotation, model variant. */
  readonly tint: Uint8Array;
  private readonly start: Uint32Array;
  private readonly items: Uint32Array;
  private readonly cells: number;
  private readonly half: number;
  static readonly CELL = 16;

  constructor(raw: Uint8Array<ArrayBuffer>, size: number) {
    const n = (this.count = raw.length / 8);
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
