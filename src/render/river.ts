/**
 * What the water of a hole does, on a 2 m grid: how far along the current a point lies, how broken the water is there,
 * and how far the bank is. The terrain shader (water.ts) draws rivers, rapids and surf from it. No three.js in here.
 */
import type { Hole } from '../course/hole.ts';
import type { FallsDef, XZ } from '../course/types.ts';

/** Metres of river after which the pattern of the current repeats. Every tile along the flow divides it. */
export const LAP = 64;
/** Metres from one cross-section to the next. */
const STEP = 4;
/** Cross-sections looked at up and down the river to tell how steep it runs, and to round its corners. */
const REACH = 5;
const BEND = 7;
/** Shore distances are kept up to this many metres on either side. */
export const FAR = 40;

export interface Section {
  x: number;
  z: number;
  y: number;
  half: number;
  /** Metres along the river. */
  s: number;
  /** 0 calm to 1 white from bank to bank. */
  broken: number;
}

const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The river as a row of cross-sections, downstream. Null where the map's line meets no water. */
export function sections(hole: Hole, line: readonly XZ[], falls: readonly FallsDef[]): (Section | null)[] {
  const water = (x: number, z: number) =>
    hole.ground.contains(x, z, 2) && hole.plane(hole.light[2]!, x, z) > 128;
  const inside = line.filter(([x, z]) => hole.ground.contains(x, z, 2));
  const ends = [inside[0], inside[inside.length - 1]].map((p) => (p ? hole.ground.height(p[0], p[1]) : 0));
  const pts = ends[0]! < ends[1]! - 0.5 ? [...line].reverse() : line;
  const at: { x: number; z: number; dx: number; dz: number; s: number }[] = [];
  let s = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1]!;
    const [bx, bz] = pts[i]!;
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / STEP));
    for (let k = 0; k < n; k++) {
      const f = k / n;
      at.push({
        x: ax + (bx - ax) * f,
        z: az + (bz - az) * f,
        dx: (bx - ax) / len,
        dz: (bz - az) / len,
        s: s + len * f,
      });
    }
    s += len;
  }
  // Banks of each cross-section, probed from the line that the map gives. The line has corners; the river turns.
  const cross = at.map((p, i) => {
    let nx = 0;
    let nz = 0;
    for (let k = -BEND; k <= BEND; k++) {
      const q = at[Math.min(Math.max(i + k, 0), at.length - 1)]!;
      nx -= q.dz * (BEND + 1 - Math.abs(k));
      nz += q.dx * (BEND + 1 - Math.abs(k));
    }
    const len = Math.hypot(nx, nz) || 1;
    nx /= len;
    nz /= len;
    let c = NaN;
    for (let k = 0; k <= 14 && Number.isNaN(c); k++)
      for (const q of [k, -k]) if (Number.isNaN(c) && water(p.x + nx * q, p.z + nz * q)) c = q;
    if (Number.isNaN(c)) return null;
    let lo = c;
    let hi = c;
    while (hi < c + 34 && water(p.x + nx * (hi + 1), p.z + nz * (hi + 1))) hi++;
    while (lo > c - 34 && water(p.x + nx * (lo - 1), p.z + nz * (lo - 1))) lo--;
    const mid = (lo + hi) / 2;
    const [x, z] = [p.x + nx * mid, p.z + nz * mid];
    return { x, z, y: hole.ground.height(x, z), half: (hi - lo) / 2 + 0.5, s: p.s, broken: 0 };
  });
  cross.forEach((c, i) => {
    if (!c) return;
    const a = cross[i - REACH];
    const b = cross[i + REACH];
    // A drop steeper than this is a fall, drawn as one.
    const slope = a && b ? Math.abs(a.y - b.y) / (b.s - a.s) : 0;
    if (slope < 0.4) c.broken = smooth(0.004, 0.05, slope);
    // The pool under a fall boils whatever its slope.
    for (const f of falls) {
      const off = Math.max(0, Math.hypot(c.x - f.bottom[0], c.z - f.bottom[1]) - f.width);
      const reach = Math.min(55, (f.width * (f.top[2] - f.bottom[2])) / 8);
      if (Math.abs(c.y - f.bottom[2]) < 5) c.broken = Math.max(c.broken, Math.exp(-off / reach) * 0.95);
    }
  });
  // The banks jump about from one section to the next: take the run of them.
  return cross.map((c, i) => {
    if (!c) return null;
    const m = { ...c, x: 0, z: 0, half: 0, broken: 0 };
    let n = 0;
    for (let k = -3; k <= 3; k++) {
      const q = cross[i + k];
      if (!q || Math.abs(q.y - c.y) > 4) continue;
      m.x += q.x;
      m.z += q.z;
      m.half += q.half;
      m.broken += q.broken;
      n++;
    }
    return { ...m, x: m.x / n, z: m.z / n, half: m.half / n, broken: m.broken / n };
  });
}

export interface Flow {
  n: number;
  /**
   * n by n of four: cosine and sine of the way along the river (LAP metres to a turn), as long as 0.3 for calm water
   * and 1 for white, 0 where nothing flows; metres across from mid-stream; metres to the bank, negative on land.
   */
  data: Float32Array;
  /** Speed of the current in m/s, 0 where no river runs. */
  speed: number;
}

export function flow(hole: Hole, n = 512): Flow {
  const { falls = [], streams, current } = hole.json;
  const cell = hole.json.size / n;
  const data = new Float32Array(n * n * 4);
  const best = new Float32Array(n * n).fill(Infinity);
  const half = hole.json.size / 2;
  let sum = 0;
  let wet = 0;
  for (const st of streams) {
    if (st.kind !== 'river' && st.kind !== 'stream') continue;
    const row = sections(hole, st.pts, falls);
    for (let i = 1; i < row.length; i++) {
      const [a, b] = [row[i - 1], row[i]];
      if (!a || !b) continue;
      const [ex, ez] = [b.x - a.x, b.z - a.z];
      const len = Math.hypot(ex, ez);
      if (len < 0.2) continue;
      sum += Math.sqrt(Math.min(Math.abs(b.y - a.y) / len, 0.1));
      wet++;
      const R = Math.max(a.half, b.half) + 8;
      const [i0, i1, j0, j1] = [
        Math.min(a.x, b.x) - R,
        Math.max(a.x, b.x) + R,
        Math.min(a.z, b.z) - R,
        Math.max(a.z, b.z) + R,
      ].map((v) => Math.min(n - 1, Math.max(0, Math.round((v + half) / cell - 0.5)))) as [
        number,
        number,
        number,
        number,
      ];
      for (let j = j0; j <= j1; j++)
        for (let k = i0; k <= i1; k++) {
          const px = (k + 0.5) * cell - half - a.x;
          const pz = (j + 0.5) * cell - half - a.z;
          const f = Math.min(1, Math.max(0, (px * ex + pz * ez) / (len * len)));
          const d = Math.sqrt((px - ex * f) ** 2 + (pz - ez * f) ** 2);
          const o = j * n + k;
          if (d > R || d >= best[o]!) continue;
          best[o] = d;
          const turn = ((a.s + (b.s - a.s) * f) / LAP) * Math.PI * 2;
          const m = 0.3 + 0.7 * (a.broken + (b.broken - a.broken) * f) * (current?.white ?? 1);
          data[o * 4] = Math.cos(turn) * m;
          data[o * 4 + 1] = Math.sin(turn) * m;
          data[o * 4 + 2] = Math.sign(px * -ez + pz * ex) * d;
        }
    }
  }
  shore(hole, n, cell).forEach((d, o) => (data[o * 4 + 3] = d));
  const own = wet ? Math.min(3.5, Math.max(0.8, 14 * (sum / wet))) : 0;
  return { n, data, speed: wet ? (current?.speed ?? own) : 0 };
}

/** Metres to the water's edge, positive on water: seeded where the baked mask crosses its half, then swept twice. */
function shore(hole: Hole, n: number, cell: number): Float32Array {
  const d = new Float32Array(n * n);
  const wet = new Uint8Array(n * n);
  const half = hole.json.size / 2;
  const mask = hole.light[2]!;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const v = hole.plane(mask, (i + 0.5) * cell - half, (j + 0.5) * cell - half) / 255 - 0.5;
      wet[j * n + i] = v > 0 ? 1 : 0;
      d[j * n + i] = Math.abs(v) < 0.45 ? Math.abs(v) * cell : FAR;
    }
  // A hard edge between two cells lies half way.
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const o = j * n + i;
      if ((i && wet[o] !== wet[o - 1]) || (i < n - 1 && wet[o] !== wet[o + 1]))
        d[o] = Math.min(d[o]!, cell / 2);
      if ((j && wet[o] !== wet[o - n]) || (j < n - 1 && wet[o] !== wet[o + n]))
        d[o] = Math.min(d[o]!, cell / 2);
    }
  // The square ends there, not the lake.
  for (let k = 0; k < n; k++)
    for (let r = 0; r < 3; r++)
      for (const o of [r * n + k, (n - 1 - r) * n + k, k * n + r, k * n + n - 1 - r]) d[o] = FAR;
  const slant = cell * Math.SQRT2;
  const pass = (o: number, i: number, j: number, k: 1 | -1) => {
    const up = k > 0 ? j > 0 : j < n - 1;
    const [before, after] = k > 0 ? [i > 0, i < n - 1] : [i < n - 1, i > 0];
    let v = d[o]!;
    if (before) v = Math.min(v, d[o - k]! + cell);
    if (up) {
      v = Math.min(v, d[o - n * k]! + cell);
      if (before) v = Math.min(v, d[o - (n + 1) * k]! + slant);
      if (after) v = Math.min(v, d[o - (n - 1) * k]! + slant);
    }
    d[o] = v;
  };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) pass(j * n + i, i, j, 1);
  for (let j = n - 1; j >= 0; j--) for (let i = n - 1; i >= 0; i--) pass(j * n + i, i, j, -1);
  for (let o = 0; o < n * n; o++) d[o] = Math.min(FAR, d[o]!) * (wet[o] ? 1 : -1);
  return d;
}

/**
 * Tileable water, n by n (a power of two) of four bytes: slope x and z (128 level, 40 to one root mean square), height, and the lace of
 * foam. A sum of waves with whole numbers of crests to a tile, so nothing shows where tiles meet.
 */
export function waves(n = 256): Uint8Array {
  const table = Float32Array.from({ length: n }, (_, i) => Math.sin((i / n) * Math.PI * 2));
  const [sx, sz, h] = [new Float32Array(n * n), new Float32Array(n * n), new Float32Array(n * n)];
  let seed = 7;
  const chance = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let w = 0; w < 54; w++) {
    const k = 3 + 25 * chance() ** 1.5;
    // Most of them run along x, within some fifty degrees.
    const a = Math.asin(chance() * 1.7 - 0.85) + (w % 6 ? 0 : Math.PI / 2);
    const [kx, kz] = [Math.round(Math.cos(a) * k), Math.round(Math.sin(a) * k)];
    const len = Math.hypot(kx, kz);
    if (len < 1) continue;
    // Slope stays about even over all lengths of wave: that is what makes water look like water at every distance.
    const slope = 1 / Math.sqrt(1 + len * 0.05);
    const from = Math.floor(chance() * n);
    for (let j = 0; j < n; j++)
      for (let i = 0, q = (kz * j + from + n * 64) & (n - 1), o = j * n; i < n; i++, o++) {
        const c = table[(q + n / 4) & (n - 1)]! * slope;
        sx[o] = sx[o]! + (c * kx) / len;
        sz[o] = sz[o]! + (c * kz) / len;
        h[o] = h[o]! + (table[q]! * slope) / len;
        q = (q + kx + n) & (n - 1);
      }
  }
  // Foam gathers in the seams between upwellings: the borders of cells round scattered points.
  const lace = new Float32Array(n * n).fill(1);
  for (const [cells, share] of [
    [7, 0.6],
    [17, 0.4],
  ] as const) {
    const pts = Float32Array.from({ length: cells * cells * 2 }, chance);
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const x = (i / n) * cells;
        const y = (j / n) * cells;
        let d1 = 9;
        let d2 = 9;
        for (let b = -1; b <= 1; b++)
          for (let a = -1; a <= 1; a++) {
            const cx = Math.floor(x) + a;
            const cy = Math.floor(y) + b;
            const o = (((cy + cells) % cells) * cells + ((cx + cells) % cells)) * 2;
            const ex = cx + pts[o]! - x;
            const ey = cy + pts[o + 1]! - y;
            const d = ex * ex + ey * ey;
            if (d < d1) {
              d2 = d1;
              d1 = d;
            } else if (d < d2) d2 = d;
          }
        lace[j * n + i] = lace[j * n + i]! - share * Math.min(1, (Math.sqrt(d2) - Math.sqrt(d1)) * 2.1);
      }
  }
  const rms = (v: Float32Array) => Math.sqrt(v.reduce((a, b) => a + b * b, 0) / v.length);
  const [rs, rh] = [Math.sqrt((rms(sx) ** 2 + rms(sz) ** 2) / 2), rms(h)];
  const out = new Uint8Array(n * n * 4);
  const byte = (v: number) => Math.min(255, Math.max(0, Math.round(v)));
  for (let o = 0; o < n * n; o++) {
    out[o * 4] = byte(128 + (sx[o]! / rs) * 40);
    out[o * 4 + 1] = byte(128 + (sz[o]! / rs) * 40);
    out[o * 4 + 2] = byte(128 + (h[o]! / rh) * 44);
    out[o * 4 + 3] = byte(lace[o]! * 255);
  }
  return out;
}
