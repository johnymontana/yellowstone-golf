/** The rim that old eruptions have left round a vent, and the grey layered stone it is made of. */
import * as THREE from 'three';
import type { V3 } from '../physics/types.ts';
import type { Cone } from './geyser-jets.ts';
import { attach } from './shared.ts';

export const NOISE = /* glsl */ `
float hash12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y); }
`;

/** Outline of a rim from its foot to its throat, as shares of radius and height. */
const RIM = [
  [1.12, -0.5],
  [0.98, 0.06],
  [0.8, 0.42],
  [0.62, 0.8],
  [0.47, 1],
  [0.34, 0.86],
  [0.22, 0.35],
] as const;
/** One that has broken: walls and ledges in blocks. The third number says which blocks a line belongs to. */
const BROKEN = [
  [1.34, -1.2, 0],
  [1.24, -0.4, 0],
  [1.16, -0.3, 0],
  [1.12, -0.26, 1],
  [1.08, 0.16, 1],
  [0.96, 0.26, 1],
  [0.9, 0.3, 2],
  [0.84, 0.66, 2],
  [0.74, 0.74, 2],
  [0.68, 0.78, 3],
  [0.62, 1.0, 3],
  [0.42, 1.04, 3],
  [0.3, 0.7, 3],
  [0.24, 0.1, 3],
] as const;

/** Distance from the middle to the edge of an uneven block with some seven faces, for each angle. */
function block(rnd: () => number): (a: number) => number {
  const n = 6 + Math.floor(rnd() * 3);
  const faces = Array.from({ length: n }, (_, i) => [
    ((i + 0.7 * (rnd() - 0.5)) / n) * Math.PI * 2,
    0.8 + 0.3 * rnd(),
  ]);
  return (a) => Math.min(1.3, ...faces.map(([at, d]) => d! / Math.max(0.2, Math.cos(a - at!))));
}

/** `back`: where a broken rim stands highest, as an angle from x toward z. */
export function rim(
  vent: V3,
  [radius, height, warm, broken]: Cone,
  back: number,
  rnd: () => number,
): THREE.BufferGeometry {
  const n = broken ? 72 : 44;
  const waves = Array.from({ length: 7 }, (_, i) => [i + 2, rnd() * 6.283, rnd() / (i + 2) ** 0.6] as const);
  const lump = (a: number, u: number) =>
    waves.reduce((s, [k, p, w]) => s + Math.sin(a * k + p + u * 2.1) * w, 0) / 2.2;
  const blocks = [0, 1, 2, 3].map(() => block(rnd));
  const lines: readonly (readonly [number, number, number?])[] = broken ? BROKEN : RIM;
  const last = lines.length - 1;
  const pos: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  lines.forEach(([r, h, tier], i) => {
    for (let k = 0; k <= n; k++) {
      const a = ((k % n) / n) * Math.PI * 2;
      const v = lump(a, i * 0.7);
      let out = radius * r * (1 + 0.16 * v);
      let up = height * h * (1 + 0.26 * lump(a, i * 0.7 + 9));
      if (broken) {
        // Like a chair whose seat looks at the river: the far side stands, the near one has fallen.
        const stands = THREE.MathUtils.smoothstep(Math.cos(a - back), -0.35, 0.55);
        const step = Math.round(lump(a, tier! * 3) * 3) / 3;
        out = radius * r * (i > last - 3 ? 1 : blocks[tier!]!(a));
        up = height * (h > 0.3 ? 0.3 + (h - 0.3) * (0.2 + 0.8 * stands + 0.18 * step) : h + 0.05 * step);
      }
      pos.push(vent[0] + Math.cos(a) * out, vent[1] + up, vent[2] + Math.sin(a) * out);
      // Grey-white on top, warmer where water keeps running down, dark in the throat.
      const stain = warm * Math.max(0, 0.75 - h * 0.6 + 0.5 * v);
      const deep = i > last - 1 ? 0.35 : i > last - 2 ? 0.7 : 1;
      const grain = 0.94 + 0.12 * rnd();
      const stone = broken ? [0.44, 0.43, 0.41] : [0.6, 0.56, 0.52];
      color.push(...stone.map((c, q) => (c - [0.02, 0.19, 0.32][q]! * stain) * deep * grain));
      if (i && k < n) {
        const o = i * (n + 1) + k;
        index.push(o, o + 1, o - n - 1, o + 1, o - n, o - n - 1);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** Stone that hot water has laid down film by film: thin uneven beds, knobs as of coral, dark where it stays wet. */
export function sinter(broken: boolean): THREE.MeshStandardMaterial {
  return attach(
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, flatShading: broken }),
    {
      key: 'sinter',
      patch: (s) => {
        s.fragmentShader = s.fragmentShader
          .replace(
            'void main() {',
            `${NOISE}
/** x: how far the stone stands out, in metres; y: how light it is. */
vec2 bed(vec3 p, float px) {
  vec2 across = vec2(p.x + p.z * 0.6, p.z - p.x * 0.6);
  float warp = vnoise(across * 0.9 + p.y * 0.4) * 1.3 + vnoise(across * 2.9 + p.y * 1.7) * 0.4;
  float lie = p.y / 0.34 + warp, f = fract(lie), odd = hash12(vec2(floor(lie), 3.0));
  // Beds stand out unevenly, and nowhere jump: what jumps would show as a black line.
  float fine = 1.0 - smoothstep(0.03, 0.14, px), edge = 0.5 - 0.5 * cos(6.2832 * pow(f, 0.6 + 0.8 * odd));
  float knob = vnoise(vec2(across.x * 7.0, p.y * 9.0)) * vnoise(vec2(across.y * 6.0 + 4.0, p.y * 7.0)) * 2.0;
  float pit = smoothstep(0.62, 0.9, vnoise(across * 4.3 + vec2(p.y * 5.0, 9.0)));
  float broad = vnoise(across * 0.7 + p.y * 1.1 + 6.0);
  return vec2((0.035 * edge + 0.03 * knob - 0.03 * pit) * fine,
    0.5 + 0.22 * edge * fine + 0.24 * knob - 0.25 * pit * fine + 0.5 * broad);
}
void main() {`,
          )
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
  vec3 stoneAt = cameraPosition + vRay;
  vec2 stone = bed(stoneAt, length(fwidth(stoneAt)));
  diffuseColor.rgb *= stone.y;`,
          )
          .replace(
            '#include <normal_fragment_maps>',
            `#include <normal_fragment_maps>
  vec3 px = mat3(viewMatrix) * dFdx(vRay), py = mat3(viewMatrix) * dFdy(vRay);
  vec3 rx = cross(py, normal), ry = cross(normal, px);
  float area = dot(px, rx);
  normal = normalize(abs(area) * normal - sign(area) * (dFdx(stone.x) * rx + dFdy(stone.x) * ry));`,
          );
      },
    },
  );
}
