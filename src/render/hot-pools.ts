import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';

/**
 * Hot pools one can walk up to, where the aerial photo is too coarse: a funnel of sinter under clear water, deep blue
 * in its throat, with the bacteria of cooler water in rings outward, green, yellow and orange. `poolBed` gives the
 * colour seen through the water, and tells the shader where the water is.
 */
export function hotPools(hole: Hole): { glsl: string; uniforms: Record<string, THREE.IUniform> } {
  const pools = hole.json.pools ?? [];
  if (!pools.length)
    return {
      glsl: 'vec3 poolBed(vec3 was, vec3 ray, float hand, inout float water) { return was; }\n',
      uniforms: {},
    };
  return {
    glsl: /* glsl */ `
uniform vec3 uPools[${pools.length}]; // middle, radius
vec3 poolBed(vec3 was, vec3 ray, float hand, inout float water) {
  for (int i = 0; i < ${pools.length}; i++) {
    vec2 p = vXZ - uPools[i].xy;
    float R = uPools[i].z, r = length(p) / R;
    if (r > 1.9) continue;
    // Scalloped like the flower it is named for, and never twice the same.
    float an = atan(p.y, p.x), petals = 0.035 * sin(an * 5.0 + 1.0) + 0.025 * sin(an * 9.0 + 2.6) + (vnoise(p * 1.7 + 4.0) - 0.5) * 0.07;
    float edge = r + petals, px = fwidth(edge);
    float in0 = smoothstep(1.0 + px, 1.0 - px, edge);
    // The eye looks into the funnel at a slant, and the water bends the ray: its floor shifts away from the rim it is seen over.
    vec3 vd = normalize(ray), bent = refract(vd, vec3(0.0, 1.0, 0.0), 0.75);
    vec2 slant = bent.xz / max(-bent.y, 0.3), q = p;
    float deep = 0.0, was0 = 0.0;
    for (int k = 0; k < 9; k++) {
      float s = clamp(length(q) / R + petals, 0.0, 1.0);
      float left = R * (0.04 + 0.10 * smoothstep(1.0, 0.72, s) + 0.72 * smoothstep(0.62, 0.05, s)) - deep;
      if (left < 0.0) {
        deep -= R * 0.1 * left / (left - was0);
        break;
      }
      was0 = left;
      deep += R * 0.1;
      q = p + slant * deep;
    }
    q = p + slant * deep;
    float s = mix(r, length(q) / R, in0) + petals;
    // Mats grow in fine rays away from the source, in shelves one below the other.
    float rays = vnoise(vec2(an * 15.0, s * 5.0)) * 0.55 + vnoise(vec2(an * 43.0, s * 13.0)) * 0.45, shelf = sin(s * 46.0 + rays * 4.0) * 0.5 + 0.5;
    float at = s + (rays - 0.5) * 0.09;
    vec3 c = mix(vec3(0.004, 0.030, 0.085), vec3(0.008, 0.115, 0.165), smoothstep(0.04, 0.24, at));
    c = mix(c, vec3(0.020, 0.200, 0.120), smoothstep(0.20, 0.42, at));
    c = mix(c, vec3(0.160, 0.290, 0.050), smoothstep(0.42, 0.62, at));
    c = mix(c, vec3(0.500, 0.390, 0.035), smoothstep(0.60, 0.78, at));
    c = mix(c, vec3(0.520, 0.215, 0.025), smoothstep(0.80, 0.94, at));
    c = mix(c, vec3(0.300, 0.105, 0.028), smoothstep(0.95, 1.10, at));
    c *= mix(0.72, 1.12, rays * 0.6 + shelf * 0.4);
    // Clear water takes the red out of whatever lies deep in it.
    c *= exp(-deep * in0 * vec3(0.42, 0.075, 0.045));
    // Past the rim the mats thin out over the sinter in tongues.
    float on = max(in0, smoothstep(1.32, 1.02, edge + (hand - 0.5) * 0.5));
    was = mix(was, c, on);
    water = max(water * smoothstep(1.0, 1.3, edge), in0);
  }
  return was;
}
`,
    uniforms: { uPools: { value: pools.map((p) => new THREE.Vector3(...p.at, p.radius)) } },
  };
}
