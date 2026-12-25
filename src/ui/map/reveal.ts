/**
 * Where the survey sheet has been coloured in. Each place the player has been carries a radius; together they
 * make one wash with a ragged, watercolour edge, which grows when a new place is added.
 */
import type { Pt } from './type.ts';

export interface Been {
  at: Pt;
  radius: number;
}

const W = 512;

export class Reveal {
  readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private readonly image: ImageData;
  private readonly rect: { x: number; y: number; w: number; h: number };
  private readonly h: number;
  private readonly ragged: Float32Array;
  /** Distance to the nearest place in units of its radius: < 1 is coloured. */
  private field: Float32Array;
  private fresh: Float32Array | null = null;
  private t = 1;
  /** 0-1: the whole sheet in colour, whatever has been seen. */
  all = 0;
  private drawnAll = -1;
  private keys = new Set<string>();

  constructor(rect: { x: number; y: number; w: number; h: number }) {
    this.rect = rect;
    this.h = Math.round((W * rect.h) / rect.w);
    this.canvas.width = W;
    this.canvas.height = this.h;
    this.ctx = this.canvas.getContext('2d')!;
    this.image = this.ctx.createImageData(W, this.h);
    this.field = new Float32Array(W * this.h).fill(9);
    this.ragged = rough(W, this.h);
  }

  /** The complete list of places. Ones not seen before grow in, unless this is the first list. */
  set(been: Been[], animate: boolean): void {
    const key = (b: Been) => `${b.at[0].toFixed(0)},${b.at[1].toFixed(0)},${b.radius.toFixed(0)}`;
    const now = new Set(been.map(key));
    if (now.size === this.keys.size && [...now].every((k) => this.keys.has(k))) return;
    const added = been.filter((b) => !this.keys.has(key(b)));
    const grows = animate && this.t >= 1 && [...this.keys].every((k) => now.has(k));
    this.keys = now;
    if (grows) {
      this.fresh = this.measure(added);
      this.t = 0;
    } else {
      this.field = this.measure(been);
      this.fresh = null;
      this.t = 1;
      this.drawnAll = -1;
    }
  }

  private measure(been: Been[]): Float32Array {
    const f = new Float32Array(W * this.h).fill(9);
    const s = this.rect.w / W;
    for (const { at, radius } of been) {
      const cx = (at[0] - this.rect.x) / s;
      const cy = (at[1] - this.rect.y) / s;
      const r = radius / s;
      const x0 = Math.max(0, Math.floor(cx - r * 1.5));
      const x1 = Math.min(W - 1, Math.ceil(cx + r * 1.5));
      for (
        let y = Math.max(0, Math.floor(cy - r * 1.5));
        y <= Math.min(this.h - 1, Math.ceil(cy + r * 1.5));
        y++
      ) {
        for (let x = x0; x <= x1; x++) {
          const i = y * W + x;
          const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / r + this.ragged[i]!;
          if (d < f[i]!) f[i] = d;
        }
      }
    }
    return f;
  }

  /** Advance the growth. Returns true while the wash is still spreading. */
  update(dt: number): boolean {
    if (this.fresh) {
      this.t = Math.min(1, this.t + dt / 2.2);
      this.paint();
      if (this.t >= 1) {
        for (let i = 0; i < this.field.length; i++) this.field[i] = Math.min(this.field[i]!, this.fresh[i]!);
        this.fresh = null;
      }
      return true;
    }
    if (this.drawnAll !== this.all) this.paint();
    return false;
  }

  private get grown(): number {
    return 1 - (1 - this.t) ** 3;
  }

  private paint(): void {
    this.drawnAll = this.all;
    const { data } = this.image;
    const grow = this.grown;
    for (let i = 0, j = 3; i < this.field.length; i++, j += 4) {
      let f = this.field[i]!;
      if (this.fresh) f = Math.min(f, this.fresh[i]! / Math.max(grow, 0.02));
      const a = f >= 1 ? 0 : f <= 0.8 ? 1 : (1 - f) / 0.2;
      data[j] = 255 * Math.max(a * a * (3 - 2 * a), this.all);
    }
    this.ctx.putImageData(this.image, 0, 0);
  }

  /** Is this point in colour? */
  at(x: number, y: number): boolean {
    if (this.all > 0.5) return true;
    const i = Math.floor(((x - this.rect.x) / this.rect.w) * W);
    const j = Math.floor(((y - this.rect.y) / this.rect.h) * this.h);
    if (i < 0 || j < 0 || i >= W || j >= this.h) return false;
    const f = Math.min(
      this.field[j * W + i]!,
      this.fresh ? this.fresh[j * W + i]! / Math.max(this.grown, 0.02) : 9,
    );
    return f < 0.93;
  }
}

/** Smooth noise in three sizes, about -0.2 to 0.2, always the same. */
function rough(w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  const hash = (x: number, y: number) => {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  for (const [cell, amp] of [
    [23, 0.2],
    [9, 0.12],
    [3.7, 0.08],
  ] as const) {
    for (let y = 0; y < h; y++) {
      const v = y / cell;
      const j = Math.floor(v);
      const b = (v - j) ** 2 * (3 - 2 * (v - j));
      for (let x = 0; x < w; x++) {
        const u = x / cell;
        const i = Math.floor(u);
        const a = (u - i) ** 2 * (3 - 2 * (u - i));
        const n =
          (hash(i, j) * (1 - a) + hash(i + 1, j) * a) * (1 - b) +
          (hash(i, j + 1) * (1 - a) + hash(i + 1, j + 1) * a) * b;
        out[y * w + x]! += (n - 0.5) * 2 * amp;
      }
    }
  }
  return out;
}
