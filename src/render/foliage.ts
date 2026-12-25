/**
 * Colour and movement of crowns: how trees sway, what the time of year does to aspens and willows,
 * and how their leaves tremble and glow. Leaves are painted green; the shader swaps the green for the colour of the day.
 */
import * as THREE from 'three';

export const TREE_TINT = /* glsl */ `
vec3 treeTint(float r) {
  float a = fract(r * 7.13), b = fract(r * 31.7);
  return mix(vec3(0.90, 0.97, 0.96), vec3(1.10, 1.03, 0.90), a) * (0.84 + 0.32 * b);
}
/** Bend of the whole stem, metres at height y of a tree H tall. */
vec2 sway(vec2 foot, float y, float H, float r) {
  float k = y / 20.0, g = gustAt(foot), w = length(uWind.xz);
  float f = 1.9 - 0.045 * H;
  float a = (0.10 + 0.05 * w * g) * k * k;
  vec2 d = uWind.xz / max(w, 0.1);
  return d * a * (0.6 + sin(uTime * f + r * 40.0)) + vec2(-d.y, d.x) * a * 0.5 * sin(uTime * f * 1.13 + r * 91.0);
}
`;

/** Clones of one hole: an aspen grove is one root, so all its stems turn on the same days and to the same colour. */
export const CLONES = 12;

/** Vertex side: the colour of a crown. The first models of groves.ts are aspens, the next willows. */
export const LEAVES = /* glsl */ `
uniform vec3 uLeaf[6]; // aspen: before, after, the colour of some clones; willow: the same
uniform vec4 uTurn;    // how far aspens have turned and how much clones differ; the same for willows
varying float vQuake;
vec3 leafColour(float r, float model) {
  float clone = floor(r * ${CLONES}.0 - 1e-3), own = fract(r * ${CLONES}.0 - 1e-3);
  bool aspen = model < 3.5;
  float seed = fract(sin(clone * 12.9898 + 4.1) * 43758.5453), other = fract(sin(clone * 78.233 + 1.7) * 24634.6345);
  vec2 turn = aspen ? uTurn.xy : uTurn.zw;
  float t = smoothstep(0.0, 1.0, turn.x + (seed - 0.5) * turn.y + (own - 0.5) * 0.25);
  vec3 a = aspen ? uLeaf[0] : uLeaf[3], b = aspen ? uLeaf[1] : uLeaf[4], c = aspen ? uLeaf[2] : uLeaf[5];
  vec3 late = mix(b, c, smoothstep(0.74, 0.86, aspen ? other : own) * 0.75);
  // The flat stalk of an aspen leaf lets it turn in air that moves nothing else.
  vQuake = aspen ? 0.45 + 0.55 * min(length(uWind.xz) * 0.22, 1.0) : 0.12 + 0.3 * min(length(uWind.xz) * 0.12, 1.0);
  return mix(a, late, t) * (0.86 + 0.28 * fract(own * 5.7));
}
`;
export const LEAVES_FRAGMENT = /* glsl */ `
uniform vec3 uWind;
uniform float uShed;
varying float vQuake;
/** How light a painted leaf is beside the average one. */
float leafy(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)) / 0.105; }
/** From afar the trembling is a glitter that runs through the crown. */
float glitter(vec2 at) {
  vec2 p = floor(at);
  return 1.0 + 0.30 * vQuake * sin(uTime * (4.0 + 3.0 * ign(p.yx + 9.0)) + ign(p) * 40.0);
}
`;

/** For stems that are close enough to be models. `vFoot`: height above the foot of an aspen, metres. */
export const OLD_BARK = /* glsl */ `
varying float vFoot;
float patches(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f *= f * (3.0 - 2.0 * f);
  return mix(mix(ign(i), ign(i + vec2(1, 0)), f.x), mix(ign(i + vec2(0, 1)), ign(i + vec2(1, 1)), f.x), f.y);
}
/** Near the ground old aspen bark is grey and furrowed, in tongues that run up into the white. at: place in the picture. */
vec3 oldBark(vec3 c, vec2 at) {
  float top = 0.1 + 1.5 * patches(at * vec2(34, 6)) * patches(at * vec2(90, 14) + 40.0);
  float furrow = patches(at * vec2(190, 34) + 7.0);
  float k = smoothstep(top + 0.12, top - 0.28, vFoot + 0.25 * (furrow - 0.5));
  return c * mix(vec3(1.0), vec3(0.30, 0.275, 0.235) * (0.45 + 1.1 * furrow), 0.9 * k);
}
`;

const smooth = THREE.MathUtils.smoothstep;
/** Reflectance of the leaves, linear. */
const COLOURS = {
  aspen: { green: [0.075, 0.138, 0.032], gold: [0.5, 0.315, 0.022], orange: [0.5, 0.185, 0.018] },
  willow: { green: [0.112, 0.142, 0.07], yellow: [0.33, 0.222, 0.046], rust: [0.27, 0.112, 0.032] },
} as const;

/** How far aspens and willows have turned on a day of the year ("09-22"), 0 to 1, and which share of the leaves has fallen. */
export function autumn(date: string): { aspen: number; willow: number; shed: number } {
  const day = Number(date.slice(0, 2)) * 30.4 + Number(date.slice(3));
  const on = (from: string, to: string) => {
    const d = (s: string) => Number(s.slice(0, 2)) * 30.4 + Number(s.slice(3));
    return smooth(day, d(from), d(to));
  };
  return {
    aspen: on('08-30', '09-22'),
    willow: on('08-24', '09-20'),
    shed: 0.85 * on('09-28', '10-22'),
  };
}

export function leafUniforms(date: string): Record<string, THREE.IUniform> {
  const { aspen, willow, shed } = autumn(date);
  const c = (v: readonly [number, number, number]) => new THREE.Vector3(...v);
  const { aspen: a, willow: w } = COLOURS;
  return {
    uLeaf: { value: [c(a.green), c(a.gold), c(a.orange), c(w.green), c(w.yellow), c(w.rust)] },
    // Clones differ most in the middle of the change: in September a green grove stands beside a golden one.
    uTurn: { value: new THREE.Vector4(aspen, 1.5 * aspen * (1 - aspen) * 4 * 0.4, willow, 0.4) },
    uShed: { value: shed },
  };
}
