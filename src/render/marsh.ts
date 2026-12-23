/**
 * Wet meadow: where the ground is wet, and what colour grows there. It is for wet ground what `cured` of meadow.ts is for
 * dry. One plane says how wet every metre is. The ground shader reads it as the fourth channel of the light map; blades and
 * plants (grass-ground.ts, meadow.ts) read it in memory, so that all of them turn with the same hollow.
 */
import type { Hole } from '../course/hole.ts';
import { Areas } from '../course/plants.ts';
import { step, vnoise } from './noise.ts';

/** Share of the plane that only says "inside a wet meadow"; the rest is depth, from hummock to hollow. */
export const DAMP = 0.35;
const known = new WeakMap<Hole, Uint8Array | null>();

/** 0 dry ground, up to DAMP the frayed border, 1 the bottom of a hollow; null where a hole names no wet meadow. */
export function moisture(hole: Hole): Uint8Array | null {
  let p = known.get(hole);
  if (p === undefined) known.set(hole, (p = survey(hole)));
  return p;
}

function survey(hole: Hole): Uint8Array | null {
  const wet = hole.json.plants?.wet;
  if (!wet?.length) return null;
  const n = hole.n;
  const out = new Uint8Array(n * n);
  const areas = new Areas(
    wet.map((w) => w.poly),
    7,
  );
  const half = n / 2;
  const pools = hole.light[2]!;
  const g = hole.ground;
  for (const { box } of areas.list) {
    const i0 = Math.max(Math.floor(box[0] + half), 8);
    const i1 = Math.min(Math.ceil(box[2] + half), n - 9);
    const j0 = Math.max(Math.floor(box[1] + half), 8);
    const j1 = Math.min(Math.ceil(box[3] + half), n - 9);
    for (let j = j0; j < j1; j++) {
      for (let i = i0; i < i1; i++) {
        const o = j * n + i;
        if (out[o]) continue;
        const x = i + 0.5 - half;
        const z = j + 0.5 - half;
        // A border of 7 m that runs in and out by as much: nobody can say where a marsh begins.
        const here = areas.at(
          x,
          z,
          (vnoise(x * 0.09, z * 0.09) - 0.5) * 22 + (vnoise(x * 0.3, z * 0.3) - 0.5) * 7,
        );
        if (here <= 0) continue;
        // Below the mean of its surroundings the ground stays wet; a hand's breadth decides.
        const y = g.post(i, j);
        let round = 0;
        for (const [a, b] of ROUND) round += g.post(i + a, j + b);
        const low = round / ROUND.length - y;
        const near =
          Math.max(pools[o]!, pools[o - 2]!, pools[o + 2]!, pools[o - 2 * n]!, pools[o + 2 * n]!) / 255;
        const deep = step(-0.1, 0.22, low + (vnoise(x * 0.21 + 50, z * 0.21) - 0.5) * 0.22);
        out[o] = 255 * here * (DAMP + (1 - DAMP) * Math.max(deep, 0.85 * near));
      }
    }
  }
  return out;
}
/** Two rings of eight points, 3.5 and 7 m out. */
const ROUND = Array.from({ length: 16 }, (_, k) => {
  const a = (k * Math.PI) / 4 + (k > 7 ? Math.PI / 8 : 0);
  const r = k > 7 ? 7 : 3.5;
  return [Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r)] as const;
});

/** Linear tones of July: tall sedge, the blue-green stands of beaked sedge, young growth and moss, and the black of a wet hollow. */
const SEDGE = [0.084, 0.122, 0.028] as const;
const BLUE = [0.055, 0.092, 0.036] as const;
const FRESH = [0.142, 0.158, 0.034] as const;
const MOSS = [0.031, 0.043, 0.013] as const;
/** What the same stands turn to by the end of September. */
const RUST = [0.215, 0.132, 0.046] as const;
const FADED = [0.255, 0.198, 0.09] as const;

const v3 = (c: readonly number[]) => `vec3(${c.join(', ')})`;
/** For terrain.ts, after the noises of HOLE_COLOR. `far`: 0 close by, 1 where a tuft is smaller than a pixel. */
export const MARSH = /* glsl */ `
#ifdef MARSH
vec3 marsh(vec3 c, float wet, vec2 p, float hand, float place, float patchy, float far) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722)), deep = clamp((wet - ${DAMP}) / ${(1 - DAMP).toFixed(2)}, 0.0, 1.0);
  float tuft = mix(hand, 0.5, far), stand = smoothstep(-0.10, 0.10, patchy + 0.22 * (place - 0.5));
  vec3 t = mix(mix(${v3(SEDGE)}, ${v3(BLUE)}, stand), ${v3(FRESH)}, smoothstep(0.5, 0.86, place) * 0.7);
  t = mix(t, mix(${v3(FADED)}, ${v3(RUST)}, stand), uCured);
  t *= 0.62 + 0.76 * tuft;
  t *= mix(1.0, clamp(l / 0.115, 0.5, 1.45), 0.55);
  t = mix(t, ${v3(MOSS)} * (0.6 + 0.8 * tuft), smoothstep(0.55, 0.92, deep + 0.4 * (tuft - 0.5)) * 0.82);
  return mix(c, t, smoothstep(0.04, 0.3, wet) * 0.92);
}
#endif
`;

/** The same for blades and plants. `wet` 0-1 as moisture() has it. */
export function soak(
  c: number[],
  wet: number,
  cured: number,
  hand: number,
  place: number,
  patchy: number,
): void {
  const l = 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  const deep = Math.min(Math.max((wet - DAMP) / (1 - DAMP), 0), 1);
  const stand = step(-0.1, 0.1, patchy + 0.22 * (place - 0.5));
  const fresh = step(0.5, 0.86, place) * 0.7;
  const bright = 1 + (Math.min(Math.max(l / 0.115, 0.5), 1.45) - 1) * 0.55;
  const dark = step(0.55, 0.92, deep + 0.4 * (hand - 0.5)) * 0.82;
  const all = step(0.04, 0.3, wet) * 0.92;
  for (let k = 0; k < 3; k++) {
    let t = SEDGE[k]! + (BLUE[k]! - SEDGE[k]!) * stand;
    t += (FRESH[k]! - t) * fresh;
    t += (FADED[k]! + (RUST[k]! - FADED[k]!) * stand - t) * cured;
    t *= (0.62 + 0.76 * hand) * bright;
    t += (MOSS[k]! * (0.6 + 0.8 * hand) - t) * dark;
    c[k]! += (t - c[k]!) * all;
  }
}
