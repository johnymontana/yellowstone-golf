/**
 * Marks whose places lie closer together than the marks are wide. As on a printed map, each keeps a point at its true
 * place and stands a little way off, joined to it by a thin line. A mark with room stands on its place.
 */
import type { Pt } from './type.ts';

/** How far off a mark may stand, in radii of a mark, and in how many directions. */
const RINGS = [1.7, 2.1, 2.6, 3.2, 3.9, 4.7];
const TURNS = 16;

const WAYS: readonly Pt[] = [
  [0, 0],
  ...RINGS.flatMap((r) =>
    Array.from({ length: TURNS }, (_, i): Pt => {
      const a = (i / TURNS) * 2 * Math.PI;
      return [Math.cos(a) * r, Math.sin(a) * r];
    }),
  ),
];

/** Distance from p to the piece of line a-b. */
function toLine(p: Pt, a: Pt, b: Pt): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const l = dx * dx + dy * dy;
  const t = l ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
}
const turn = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
export const cross = (a: Pt, b: Pt, c: Pt, d: Pt): boolean =>
  turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;

/**
 * Where the marks stand, as offsets from their places `at`. `r` is the radius of a mark, `gap` the least distance
 * between the middles of two. The same places always give the same answer.
 */
export function leads(at: readonly Pt[], r: number, gap: number): Pt[] {
  const reach = 2 * RINGS[RINGS.length - 1]! * r + gap;
  const near = at.map((a, i) =>
    at.flatMap((b, j) => (i !== j && Math.hypot(a[0] - b[0], a[1] - b[1]) < reach ? [j] : [])),
  );
  // Away from the middle of the neighbours is where the room is.
  const out = at.map((a, i): Pt => {
    const n = near[i]!.filter((j) => Math.hypot(at[j]![0] - a[0], at[j]![1] - a[1]) < gap * 2);
    const x = n.reduce((s, j) => s + a[0] - at[j]![0], 0);
    const y = n.reduce((s, j) => s + a[1] - at[j]![1], 0);
    const l = Math.hypot(x, y);
    return l ? [x / l, y / l] : [0, 0];
  });
  const stand = (i: number, o: Pt): Pt => [at[i]![0] + o[0], at[i]![1] + o[1]];
  /** `most`: a sum above it is no use to anybody, so the rest is not added up. */
  const cost = (i: number, o: Pt, now: readonly Pt[], most = Infinity): number => {
    const p = stand(i, o);
    const far = Math.hypot(o[0], o[1]);
    let sum = far - (far ? ((o[0] * out[i]![0] + o[1] * out[i]![1]) / far) * r * 0.5 : 0);
    for (const j of near[i]!) {
      if (sum > most) return sum;
      const q = stand(j, now[j]!);
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (d < gap) sum += 40 * r + (gap - d) * 60;
      // On the place of another, or its own place under another.
      const over = r + 3;
      if (Math.hypot(p[0] - at[j]![0], p[1] - at[j]![1]) < over) sum += 6 * r;
      if (Math.hypot(q[0] - at[i]![0], q[1] - at[i]![1]) < over) sum += 6 * r;
      if (far && toLine(q, at[i]!, p) < over) sum += 9 * r;
      if (now[j]![0] || now[j]![1]) {
        if (toLine(p, at[j]!, q) < over) sum += 9 * r;
        if (far && cross(at[i]!, p, at[j]!, q)) sum += 14 * r;
      }
    }
    return sum;
  };
  const settle = (start: Pt[]): { sum: number; now: Pt[] } => {
    const now = start;
    for (let n = 0; n < 10; n++) {
      let moved = false;
      for (let i = 0; i < at.length; i++) {
        if (!near[i]!.length) continue;
        let best = cost(i, now[i]!, now);
        for (const w of WAYS) {
          const o: Pt = [w[0] * r, w[1] * r];
          const c = cost(i, o, now, best);
          if (c < best - 0.01) {
            best = c;
            now[i] = o;
            moved = true;
          }
        }
      }
      if (!moved) break;
    }
    return { sum: now.reduce((s, o, i) => s + cost(i, o, now), 0), now };
  };
  // From their places, and from a fan: whichever ends better.
  const tries = [
    settle(at.map((): Pt => [0, 0])),
    settle(at.map((_, i): Pt => (near[i]!.length ? [out[i]![0] * r * 2.6, out[i]![1] * r * 2.6] : [0, 0]))),
  ];
  return tries.sort((a, b) => a.sum - b.sum)[0]!.now;
}

/** Where the marks stand on the sheet at the scale `k`. */
export function stands(at: readonly Pt[], k: number, r: number, gap: number): Pt[] {
  const o = leads(
    at.map(([x, y]): Pt => [x * k, y * k]),
    r,
    gap,
  );
  return at.map(([x, y], i): Pt => [x + o[i]![0] / k, y + o[i]![1] / k]);
}

/** How wide each mark may be to the touch without taking what belongs to its neighbour. */
export const reaches = (at: readonly Pt[], most: number): number[] =>
  at.map((a, i) =>
    Math.min(most, ...at.map((b, j) => (i === j ? most : Math.hypot(a[0] - b[0], a[1] - b[1])))),
  );

/** Beside mark `i`, `far` from its middle: the side with the most room among the marks `p`, off its own line to `at`. The lower right where all are alike. */
export function beside(i: number, p: readonly Pt[], at: readonly Pt[], far: number): Pt {
  const [x, y] = p[i]!;
  let best: Pt = [0, 0];
  let most = -Infinity;
  for (let n = 0; n < 8; n++) {
    const a = Math.PI / 4 + (n * Math.PI) / 4;
    const q: Pt = [x + Math.cos(a) * far, y + Math.sin(a) * far];
    let room = far * 1.6;
    for (let j = 0; j < p.length; j++) {
      if (j !== i) room = Math.min(room, Math.hypot(q[0] - p[j]![0], q[1] - p[j]![1]));
      room = Math.min(room, toLine(q, at[j]!, p[j]!) + (j === i ? 0 : far * 0.5));
    }
    if (room > most + 1) {
      most = room;
      best = [q[0] - x, q[1] - y];
    }
  }
  return best;
}
