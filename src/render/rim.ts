/**
 * The outer edge of the rough on holes with `ragged` (tools/geo/bake.py). Sprinklers reach further in one place than in the
 * next, so the green round a fairway is two metres wide here and eight there: a band of one width looks like a drawn island
 * from a high tee. Only the picture knows of it; the lie of a ball follows the masks.
 */
import { step, vnoise } from './noise.ts';

/** For terrain.ts, after its `vnoise`. */
export const RIM = /* glsl */ `
// Metres by which the rough runs on (above 0) or falls short (below 0) at a place.
float rimAt(vec2 p) {
  return max((vnoise(p * 0.065) - 0.5) * 7.5 + (vnoise(p * 0.17) - 0.5) * 3.0 + (vnoise(p * 0.55) - 0.5) * 1.8 - 0.8, -3.9);
}
// The same for the first cut, whose lie ends 3 m out: a hand or two, as a mower leaves it.
float cutAt(vec2 p) { return (vnoise(p * 0.31) - 0.5) * 1.2; }
// The masks know no more than 8 m: what they call that far is outside, however far the rough runs.
float rimEnd(float inside) { return smoothstep(-7.95, -6.4, inside); }
`;
/** The same for blades and plants. */
export const rimAt = (x: number, z: number) =>
  Math.max(
    (vnoise(x * 0.065, z * 0.065) - 0.5) * 7.5 +
      (vnoise(x * 0.17, z * 0.17) - 0.5) * 3 +
      (vnoise(x * 0.55, z * 0.55) - 0.5) * 1.8 -
      0.8,
    -3.9,
  );
export const cutAt = (x: number, z: number) => (vnoise(x * 0.31, z * 0.31) - 0.5) * 1.2;
export const rimEnd = (inside: number) => step(-7.95, -6.4, inside);
