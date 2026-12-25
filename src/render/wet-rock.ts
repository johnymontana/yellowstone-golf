import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';
import { fallPath, MOMENTS, STRANDS, thin } from './fall-path.ts';

/** Points of the water's path that the ground is told of, for one fall. */
const POINTS = 6;

/**
 * Rock beside a narrow fall is dark with spray, and shines. `wetness` is 0 on dry ground, 1 where water runs; the terrain
 * shader darkens the ground by it and lays a sheen over it.
 */
export function wetRock(hole: Hole): { glsl: string; uniforms: Record<string, THREE.IUniform> } {
  const falls = (hole.json.falls ?? []).filter(thin);
  if (!falls.length) return { glsl: 'float wetness(vec3 p, float rough) { return 0.0; }\n', uniforms: {} };
  const pts: THREE.Vector4[] = [];
  const all: THREE.Vector4[] = [];
  for (const f of falls) {
    const path = fallPath(hole.ground, f);
    const drop = f.top[2] - f.bottom[2];
    for (let k = 0; k < POINTS; k++) {
      const m = Math.round((k / (POINTS - 1)) ** 0.7 * (MOMENTS - 1));
      const o = (((STRANDS - 1) / 2) * MOMENTS + m) * 4;
      // Spray reaches further the further the water has fallen.
      const reach = path.half[m]! + 1.8 + 0.09 * -path.at[o + 1]!;
      pts.push(
        new THREE.Vector4(
          f.top[0] + path.at[o]!,
          f.top[2] + path.at[o + 1]!,
          f.top[1] + path.at[o + 2]!,
          reach,
        ),
      );
    }
    all.push(new THREE.Vector4(f.top[0], f.top[2] - drop / 2, f.top[1], drop * 0.75 + 14));
  }
  return {
    glsl: /* glsl */ `
#define WET
uniform vec4 uWetAt[${pts.length}];   // points down each fall, and how far the rock is wet round them
uniform vec4 uWetAll[${falls.length}];
float wetness(vec3 p, float rough) {
  float w = 0.0;
  for (int f = 0; f < ${falls.length}; f++) {
    if (distance(p, uWetAll[f].xyz) > uWetAll[f].w) continue;
    for (int k = 0; k < ${POINTS - 1}; k++) {
      vec4 a = uWetAt[f * ${POINTS} + k], b = uWetAt[f * ${POINTS} + k + 1];
      vec3 ab = b.xyz - a.xyz;
      float t = clamp(dot(p - a.xyz, ab) / dot(ab, ab), 0.0, 1.0);
      // Fingers of damp run down the wall, so its edge frays sideways more than up and down.
      float d = distance(p, a.xyz + ab * t) / mix(a.w, b.w, t);
      w = max(w, 1.0 - smoothstep(0.55, 1.5, d + (rough - 0.5) * 0.9));
    }
  }
  return w;
}
`,
    uniforms: { uWetAt: { value: pts }, uWetAll: { value: all } },
  };
}
