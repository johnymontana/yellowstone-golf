/** The coat: hair drawn strand by strand into two small tiles at load time, short hair and wool. Nothing to download. */
import * as THREE from 'three';
import { random } from './wildlife-herd.ts';

/** Metres one repeat covers. */
export const TILE = { short: 0.42, wool: 0.78 };

/** Lay one hair: `h` keeps the highest, so strands overlap like shingles. u runs with the hair. */
function strand(
  h: Float32Array,
  n: number,
  u: number,
  v: number,
  len: number,
  turn: number,
  bend: number,
  base: number,
  wide: number,
): void {
  const steps = Math.ceil(len);
  let a = turn;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    a += bend / steps;
    u += Math.cos(a);
    v += Math.sin(a);
    // Roots hide under the hair before them; tips stand up and catch the light.
    const y = base + 0.55 * t - 0.5 * t * t * t;
    const w = wide * (1 - 0.7 * t);
    for (let k = -Math.ceil(w); k <= Math.ceil(w); k++) {
      const x = ((Math.round(u) % n) + n) % n;
      const z = ((Math.round(v + k) % n) + n) % n;
      const q = y - ((k * k) / (w * w + 0.3)) * 0.28;
      if (q > h[z * n + x]!) h[z * n + x] = q;
    }
  }
}

function pack(h: Float32Array, n: number, relief: number, out: Uint8Array, o: number): void {
  // Even out, centre on one half.
  let m = 0;
  for (const v of h) m += v;
  m /= h.length;
  let s = 0;
  for (const v of h) s += (v - m) ** 2;
  s = Math.sqrt(s / h.length) + 1e-6;
  const at = (x: number, y: number) => h[((y + n) % n) * n + ((x + n) % n)]!;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4 + o;
      const nx = ((at(x - 1, y) - at(x + 1, y)) / s) * relief;
      const ny = ((at(x, y - 1) - at(x, y + 1)) / s) * relief;
      const k = 1 / Math.hypot(nx, ny, 1);
      out[i] = 127.5 + Math.max(-1, Math.min(1, (at(x, y) - m) / s / 3)) * 127.5;
      out[i + 1] = 127.5 + nx * k * 127.5;
      out[i + 2] = 127.5 + ny * k * 127.5;
      out[i + 3] = 255;
    }
  }
}

export function coatTexture(n: number, anisotropy: number): THREE.DataArrayTexture {
  const out = new Uint8Array(n * n * 8);
  const r = random('coat');
  const g = () => r() + r() + r() - 1.5;
  let h = new Float32Array(n * n);
  const px = n / TILE.short;
  for (let i = 0, c = Math.round(n * n * 0.045); i < c; i++) {
    const u = r() * n;
    const v = r() * n;
    // Neighbouring hairs lie together.
    const lay =
      Math.sin((u / n) * 6.2832 * 2 + Math.sin((v / n) * 6.2832) * 2) * 0.12 +
      Math.sin((v / n) * 6.2832 * 3) * 0.1;
    strand(
      h,
      n,
      u,
      v,
      px * (0.02 + 0.022 * r()),
      lay + g() * 0.22,
      g() * 0.3,
      r() * 0.5,
      Math.max(0.6, px * 0.0009),
    );
  }
  pack(h, n, 0.42, out, 0);
  h = new Float32Array(n * n);
  const pw = n / TILE.wool;
  for (let i = 0; i < 1500; i++) {
    const u = r() * n;
    const v = r() * n;
    const turn = g() * 0.75;
    const bend = g() * 2.6;
    const base = r() * 0.7;
    const len = pw * (0.045 + 0.06 * r());
    const wide = pw * (0.008 + 0.007 * r());
    const side = Math.PI / 2 + turn;
    for (let k = 0; k < 6; k++) {
      const q = (k / 5 - 0.5) * 2;
      strand(
        h,
        n,
        u + Math.cos(side) * q * wide,
        v + Math.sin(side) * q * wide,
        len * (1 - 0.3 * Math.abs(q) + g() * 0.1),
        turn - q * 0.12,
        bend + g() * 0.3,
        base + 0.35 * (1 - q * q),
        Math.max(0.7, wide * 0.3),
      );
    }
  }
  pack(h, n, 0.55, out, n * n * 4);
  const t = new THREE.DataArrayTexture(out, n, n, 2);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}
