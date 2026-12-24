/** The value noise of the ground shader (terrain.ts), in memory: blades, plants and ground share their patches. */
const fract = (v: number) => v - Math.floor(v);
export function hash12(x: number, y: number): number {
  let a = fract(x * 0.1031);
  let b = fract(y * 0.1031);
  let c = a;
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += d;
  b += d;
  c += d;
  return fract((a + b) * c);
}
export function vnoise(x: number, y: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  let f = x - i;
  let g = y - j;
  f = f * f * (3 - 2 * f);
  g = g * g * (3 - 2 * g);
  return (
    (hash12(i, j) * (1 - f) + hash12(i + 1, j) * f) * (1 - g) +
    (hash12(i, j + 1) * (1 - f) + hash12(i + 1, j + 1) * f) * g
  );
}
export const fbm = (x: number, y: number) =>
  vnoise(x, y) * 0.55 +
  vnoise(x * 2.13 + 7.1, y * 2.13 + 7.1) * 0.28 +
  vnoise(x * 4.7 + 3.3, y * 4.7 + 3.3) * 0.17;
export const step = (a: number, b: number, v: number) => {
  const t = Math.min(Math.max((v - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
