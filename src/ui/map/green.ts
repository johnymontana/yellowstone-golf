/** The green close up: height tint, contours every 10 cm and the way the ground falls, all from the hole's own surface. */
import type { Hole } from '../../course/hole.ts';
import type { XZ } from '../../course/types.ts';

export interface GreenSheet {
  canvas: HTMLCanvasElement;
  /** Square it covers, metres: upper left corner and side. */
  x: number;
  z: number;
  side: number;
  /** Downhill arrows: place, unit direction, slope in per cent. */
  fall: { at: XZ; dx: number; dz: number; pct: number }[];
  mid: XZ;
}

const PX = 11;
const mix = (a: number[], b: number[], t: number, i: number) => a[i]! + (b[i]! - a[i]!) * t;
const LOW = [118, 184, 150];
const HIGH = [196, 222, 148];
const step = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function greenSheet(hole: Hole, bearing: number): GreenSheet {
  const ring = hole.json.green;
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  for (const [x, z] of ring) {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    z0 = Math.min(z0, z);
    z1 = Math.max(z1, z);
  }
  const mid: XZ = [(x0 + x1) / 2, (z0 + z1) / 2];
  const side = Math.max(x1 - x0, z1 - z0) + 5;
  const x = mid[0] - side / 2;
  const z = mid[1] - side / 2;
  const n = Math.min(520, Math.ceil(side * PX));
  const k = side / n;
  const { ground } = hole;
  // Heights first: the tint needs their range.
  const h = new Float32Array(n * n);
  const gx = new Float32Array(n * n);
  const gz = new Float32Array(n * n);
  const inside = new Float32Array(n * n);
  let lo = Infinity;
  let hi = -Infinity;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const o = j * n + i;
      const px = x + (i + 0.5) * k;
      const pz = z + (j + 0.5) * k;
      const d = hole.distance('green', px, pz);
      inside[o] = d;
      if (d < -2.4) continue;
      const [y, a, b] = ground.sample(px, pz);
      h[o] = y;
      gx[o] = a;
      gz[o] = b;
      if (d > 0) {
        lo = Math.min(lo, y);
        hi = Math.max(hi, y);
      }
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = n;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(n, n);
  const az = ((315 + bearing) * Math.PI) / 180;
  const lx = Math.sin(az);
  const lz = -Math.cos(az);
  for (let o = 0; o < n * n; o++) {
    const d = inside[o]!;
    if (d < -2.3) continue;
    const y = h[o]!;
    const t = step(0, 1, (y - lo) / Math.max(hi - lo, 0.05));
    const slope = Math.max(Math.hypot(gx[o]!, gz[o]!), 1e-4);
    // Light from the upper left of the screen, exaggerated: greens are nearly flat.
    const sun = Math.max(-0.16, Math.min(0.12, -(gx[o]! * lx + gz[o]! * lz) * 2.4));
    const line = (every: number, wide: number) => {
      const f = y / every + 0.5;
      const off = (Math.abs(f - Math.floor(f) - 0.5) * every) / slope / k;
      return Math.min(1, Math.max(0, wide + 0.5 - off)) * step(2, 5, every / slope / k);
    };
    const c = d > 0 ? Math.max(line(0.1, 0.55) * 0.42, line(0.5, 0.95) * 0.75) : 0;
    const edge = Math.min(1, Math.max(0, 1.2 - Math.abs(d) / k / 1.3)) * 0.6;
    for (let i = 0; i < 3; i++) {
      let v = d > 0 ? mix(LOW, HIGH, t, i) : [172, 204, 136][i]!;
      v *= 1 + sun;
      v = mix([v, v, v], [62, 74, 40], Math.max(c, edge), i);
      img.data[o * 4 + i] = v;
    }
    // The collar runs out softly into the map.
    img.data[o * 4 + 3] = 255 * step(-2.3, -1.2, d);
  }
  ctx.putImageData(img, 0, 0);

  const fall: GreenSheet['fall'] = [];
  const gap = Math.max(4, side / 8);
  const m = Math.floor(side / gap / 2);
  for (let j = -m; j <= m; j++) {
    for (let i = -m; i <= m; i++) {
      const px = mid[0] + (i + (j & 1 ? 0.5 : 0)) * gap;
      const pz = mid[1] + j * gap;
      if (hole.distance('green', px, pz) < 1.4) continue;
      const [, a, b] = ground.sample(px, pz);
      const s = Math.hypot(a, b);
      if (s > 0.004) fall.push({ at: [px, pz], dx: -a / s, dz: -b / s, pct: s * 100 });
    }
  }
  return { canvas, x, z, side, fall, mid };
}
