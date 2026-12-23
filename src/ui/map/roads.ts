/** The drawn roads as a network, to find the way from hole to hole. */
import type { Pt } from './type.ts';

/** Ends of roads this close (sheet pixels, about 30 m each) to another road meet it. */
const MEET = 9;

export class RoadNet {
  readonly pts: Pt[] = [];
  private readonly next: [number, number][][] = [];

  constructor(lines: readonly (readonly Pt[])[], weights: readonly number[] = []) {
    const spans: [number, number, number][] = [];
    const ends: [number, number][] = [];
    /** How far along its line each point is. */
    const far: number[] = [];
    lines.forEach((l, i) => {
      const first = this.pts.length;
      l.forEach((p, j) => {
        this.pts.push(p);
        this.next.push([]);
        const q = l[j - 1] ?? p;
        far.push((j ? far.at(-1)! : 0) + Math.hypot(p[0] - q[0], p[1] - q[1]));
        if (j) {
          this.join(first + j - 1, first + j, weights[i] ?? 1);
          spans.push([first + j - 1, first + j, i]);
        }
      });
      ends.push([first, i], [this.pts.length - 1, i]);
    });
    for (const [e, line] of ends) {
      const p = this.pts[e]!;
      let best = MEET;
      let to: [number, number] | null = null;
      for (const [a, b, l] of spans) {
        // A loop closes on itself: only the stretch next to the end does not count as another road.
        if (l === line && Math.abs(far[e]! - far[e <= a ? a : b]!) < MEET * 6) continue;
        const d = segment(p, this.pts[a]!, this.pts[b]!);
        if (d < best) {
          best = d;
          to = [a, b];
        }
      }
      if (to) for (const t of to) this.join(e, t, 1);
    }
  }

  private join(a: number, b: number, weight: number): void {
    const d = Math.hypot(this.pts[a]![0] - this.pts[b]![0], this.pts[a]![1] - this.pts[b]![1]) * weight;
    this.next[a]!.push([b, d]);
    this.next[b]!.push([a, d]);
  }

  nearest(x: number, y: number): number {
    let best = Infinity;
    let at = -1;
    this.pts.forEach((p, i) => {
      const d = (p[0] - x) ** 2 + (p[1] - y) ** 2;
      if (d < best) [best, at] = [d, i];
    });
    return at;
  }

  /** Shortest way by road, both given points included at its ends. Empty when there is none. */
  route(from: Pt, to: Pt): Pt[] {
    const a = this.nearest(...from);
    const b = this.nearest(...to);
    const dist = new Float64Array(this.pts.length).fill(Infinity);
    const back = new Int32Array(this.pts.length).fill(-1);
    // Binary heap of [distance, node]; stale entries are skipped when they surface.
    const heap: [number, number][] = [[(dist[a] = 0), a]];
    while (heap.length) {
      const [d, i] = pop(heap);
      if (i === b) break;
      if (d > dist[i]!) continue;
      for (const [j, w] of this.next[i]!) {
        if (d + w < dist[j]!) {
          back[j] = i;
          push(heap, [(dist[j] = d + w), j]);
        }
      }
    }
    if (dist[b] === Infinity) return [];
    const out: Pt[] = [to];
    for (let i = b; i >= 0; i = back[i]!) out.push(this.pts[i]!);
    out.push(from);
    return out.reverse();
  }
}

function segment(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

function push(h: [number, number][], v: [number, number]): void {
  let i = h.push(v) - 1;
  while (i) {
    const p = (i - 1) >> 1;
    if (h[p]![0] <= v[0]) break;
    h[i] = h[p]!;
    i = p;
  }
  h[i] = v;
}

function pop(h: [number, number][]): [number, number] {
  const top = h[0]!;
  const v = h.pop()!;
  const n = h.length;
  if (n) {
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= n) break;
      if (c + 1 < n && h[c + 1]![0] < h[c]![0]) c++;
      if (h[c]![0] >= v[0]) break;
      h[i] = h[c]!;
      i = c;
    }
    h[i] = v;
  }
  return top;
}

/** Length along a line, and the part of it up to a fraction. */
export function lengthOf(p: readonly Pt[]): number {
  let d = 0;
  for (let i = 1; i < p.length; i++) d += Math.hypot(p[i]![0] - p[i - 1]![0], p[i]![1] - p[i - 1]![1]);
  return d;
}

export function upTo(p: readonly Pt[], fraction: number): Pt[] {
  let left = lengthOf(p) * fraction;
  const out: Pt[] = p.length ? [p[0]!] : [];
  for (let i = 1; i < p.length && left > 0; i++) {
    const a = p[i - 1]!;
    const b = p[i]!;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const t = d > left ? left / d : 1;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    left -= d;
  }
  return out;
}
