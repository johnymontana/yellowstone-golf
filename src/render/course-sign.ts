/**
 * Lettering for the hole signs and flags. Park signs are cut with a round router bit along templates, so every
 * stroke has one width and round ends. The letters here are centre lines, drawn the same way.
 */
const G: Record<string, [w: number, d: string]> = {
  A: [8, 'M0 10L4 0L8 10M1.4 6.6H6.6'],
  B: [6.8, 'M0 0V10H4.2A2.6 2.6 0 0 0 4.2 4.8H0M4.2 4.8A2.4 2.4 0 0 0 4.2 0H0'],
  C: [8, 'M8 2.1A4.7 5 0 1 0 8 7.9'],
  D: [8, 'M0 0H3A5 5 0 0 1 3 10H0Z'],
  E: [6, 'M6 0H0V10H6M0 4.9H5'],
  F: [6, 'M6 0H0V10M0 4.9H5'],
  G: [8.4, 'M8 2.1A4.7 5 0 1 0 8.4 7.2V5.4H5.4'],
  H: [7, 'M0 0V10M7 0V10M0 4.9H7'],
  I: [0, 'M0 0V10'],
  J: [5, 'M5 0V7A2.5 3 0 0 1 0 7'],
  K: [7, 'M0 0V10M6.6 0L0 6M2.5 3.9L7 10'],
  L: [5.6, 'M0 0V10H5.6'],
  M: [9, 'M0 10V0L4.5 7L9 0V10'],
  N: [7.2, 'M0 10V0L7.2 10V0'],
  O: [9.2, 'M4.6 0A4.6 5 0 1 0 4.6 10A4.6 5 0 1 0 4.6 0Z'],
  P: [7, 'M0 10V0H4.2A2.8 2.8 0 0 1 4.2 5.6H0'],
  Q: [9.2, 'M4.6 0A4.6 5 0 1 0 4.6 10A4.6 5 0 1 0 4.6 0ZM5.8 7L9 10.6'],
  R: [7, 'M0 10V0H4.2A2.8 2.8 0 0 1 4.2 5.6H0M3.8 5.6L7 10'],
  S: [6.6, 'M6.3 1.8A3.2 2.4 0 0 0 3.3 0A3.1 2.4 0 0 0 3.3 4.8A3.3 2.6 0 0 1 3.3 10A3.4 2.6 0 0 1 0 8'],
  T: [7, 'M0 0H7M3.5 0V10'],
  U: [7, 'M0 0V6.5A3.5 3.5 0 0 0 7 6.5V0'],
  V: [8, 'M0 0L4 10L8 0'],
  W: [11, 'M0 0L2.8 10L5.5 2L8.2 10L11 0'],
  X: [7, 'M0 0L7 10M7 0L0 10'],
  Y: [7.4, 'M0 0L3.7 5L7.4 0M3.7 5V10'],
  Z: [6.6, 'M0 0H6.6L0 10H6.6'],
  0: [6.6, 'M3.3 0A3.3 5 0 1 0 3.3 10A3.3 5 0 1 0 3.3 0Z'],
  1: [5, 'M0.2 2.3L2.6 0V10M0 10H5'],
  2: [6.4, 'M0.2 2.9A3 3 0 0 1 6.1 2.9C6.1 5.4 2.6 6.6 0 10H6.4'],
  3: [6.2, 'M0.2 1.8A3 2.4 0 0 1 5.8 2.4A2.9 2.4 0 0 1 2.6 4.8A3.4 2.6 0 0 1 2.9 10A3.2 2.6 0 0 1 0 8.2'],
  4: [6.8, 'M5 10V0L0 7.1H6.8'],
  5: [6.4, 'M5.8 0H1.1L0.5 4.7A3.3 3.1 0 0 1 6.4 6.8A3.2 3.2 0 0 1 0 8.2'],
  6: [6.4, 'M5.4 0.4A6 7 0 0 0 0 6.8A3.2 3.2 0 0 0 6.4 6.8A3.2 3.2 0 0 0 0 6.8'],
  7: [6.4, 'M0 0H6.4L2.2 10'],
  8: [
    6.4,
    'M3.2 0A2.6 2.35 0 0 0 3.2 4.7A3.2 2.65 0 0 0 3.2 10A3.2 2.65 0 0 0 3.2 4.7A2.6 2.35 0 0 0 3.2 0Z',
  ],
  9: [6.4, 'M1 9.6A6 7 0 0 0 6.4 3.2A3.2 3.2 0 0 0 0 3.2A3.2 3.2 0 0 0 6.4 3.2'],
  "'": [0, 'M0 0V2.2'],
  '.': [0, 'M0 10V10.01'],
  ',': [0.8, 'M0.8 9.8L0 12'],
  '-': [3.2, 'M0 5.4H3.2'],
  '&': [7.4, 'M7.4 10L1.5 3.1A1.9 1.9 0 0 1 4.8 1.9C4.8 4.4 0 4.6 0 7.4A2.8 2.7 0 0 0 5.4 8L7 5.8'],
  '/': [4, 'M0 10L4 0'],
};
const GAP = 2.6;
const SPACE = 4.4;

type Ink = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const plainText = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u2013\u2014]/g, '-')
    .toUpperCase();

/** Width of a line in units where capitals are 10 high. */
export function lineWidth(s: string): number {
  let w = 0;
  for (const c of plainText(s)) w += (c === ' ' ? SPACE - GAP : (G[c]?.[0] ?? -GAP)) + GAP;
  return Math.max(w - GAP, 0);
}

/** Stroke a line of capitals. `x` is the left edge, or the middle when `mid`. */
export function stroke(
  g: Ink,
  s: string,
  x: number,
  y: number,
  height: number,
  width: number,
  mid = false,
): void {
  const k = height / 10;
  let u = mid ? x - (lineWidth(s) * k) / 2 : x;
  g.lineCap = g.lineJoin = 'round';
  for (const c of plainText(s)) {
    if (c === ' ') {
      u += SPACE * k;
      continue;
    }
    const q = G[c];
    if (!q) continue;
    g.save();
    g.translate(u, y);
    g.scale(k, k);
    g.lineWidth = width / k;
    g.stroke(new Path2D(q[1]));
    g.restore();
    u += (q[0] + GAP) * k;
  }
}

/** Largest letter height up to `max` at which the line fits `width`. */
export const fit = (s: string, width: number, max: number): number =>
  Math.min(max, (width * 10) / Math.max(lineWidth(s), 1));

/**
 * Where the number and the lettering of a hole sign stand, on a board 1024 wide: the middle and the height of the
 * number, and where the name begins. Two digits are cut smaller, and the name starts after them.
 */
export function signColumns(n: number): { number: number; high: number; name: number } {
  const high = n < 10 ? 190 : 152;
  const wide = (lineWidth(String(n)) * high) / 10;
  const number = Math.max(128, 74 + wide / 2);
  return { number, high, name: Math.max(262, number + wide / 2 + 66) };
}
