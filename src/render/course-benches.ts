/** Long seats without a back, as they stand in rows round Old Faithful and opposite Riverside: two planks on steel feet. */
import { resample } from './course-walks.ts';
import type { XZ } from '../course/types.ts';
import { rand, type Builder } from './course-parts.ts';

const SEAT = 0.43;
const PLANK = 0.19;
const FEET = 1.8;

/** `floor`: height of the boards or the ground under a point. */
export function benches(b: Builder, lines: readonly XZ[][], floor: (x: number, z: number) => number): void {
  lines.forEach((line, k) => {
    const p = resample(line, 0.3, 0.6);
    const step = Math.max(1, Math.round(2.4 / 0.3));
    const at = (i: number, o: number, y: number): [number, number, number] => {
      const a = p[Math.max(i - 1, 0)]!;
      const c = p[Math.min(i + 1, p.length - 1)]!;
      const l = Math.hypot(c.x - a.x, c.z - a.z) || 1;
      const q = p[i]!;
      return [q.x - ((c.z - a.z) / l) * o, y, q.z + ((c.x - a.x) / l) * o];
    };
    for (let i = 0; i < p.length - 2; i += step) {
      const j = Math.min(i + step, p.length - 1);
      const y = [i, j].map((q) => floor(p[q]!.x, p[q]!.z) + SEAT) as [number, number];
      for (const o of [-0.5, 0.5]) {
        const w = o * (PLANK + 0.012);
        const id = k * 97 + i * 3 + o;
        b.beam(
          at(i, w, y[0]),
          at(j, w, y[1]),
          PLANK,
          0.045,
          2 + Math.floor(rand(id, 2) * 3),
          0.95 + 0.15 * rand(id, 1),
        );
      }
    }
    const n = Math.max(1, Math.round(((p.length - 1) * 0.3 - 0.5) / FEET));
    for (let i = 0; i <= n; i++) {
      const q = Math.round(1 + ((p.length - 3) * i) / n);
      const y = floor(p[q]!.x, p[q]!.z);
      b.beam(at(q, -0.15, y + SEAT - 0.045), at(q, 0.15, y + SEAT - 0.045), 0.06, 0.05, 1, 0.35);
      b.beam(at(q, -0.045, y + SEAT - 0.09), at(q, 0.045, y + SEAT - 0.09), 0.09, SEAT - 0.1, 1, 0.32);
      b.beam(at(q, -0.17, y + 0.02), at(q, 0.17, y + 0.02), 0.09, 0.02, 1, 0.3);
    }
  });
}
