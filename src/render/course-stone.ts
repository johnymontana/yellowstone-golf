/** Rock and concrete that people shaped or that stands alone: pinnacles, the pillar at Golden Gate, its viaduct and guard walls. */
import * as THREE from 'three';
import { DETAIL, type GroundTextures } from './terrain.ts';
import type { RockSheets } from './rock-sheets.ts';
import { attach } from './shared.ts';

/** Normal and place in the world, from what a built-in material knows in view space. */
const PLACE = /* glsl */ `
  vec3 wn = normalize((vec4(normalize(vNormal), 0.0) * viewMatrix).xyz);
  vec3 wp = cameraPosition + vRay;
  float far = length(vRay);`;

/**
 * The rock of the cliffs around (terrain.ts, `sideways`): the same two sheets, near and far, read from the side.
 * The colour of a vertex holds tone and hollows.
 */
export function rock(d: GroundTextures, tone: readonly [number, number, number]): THREE.MeshStandardMaterial {
  const m = attach(new THREE.MeshStandardMaterial({ roughness: 0.95, vertexColors: true }), {
    key: 'rock',
    patch: (s) => {
      s.uniforms.uDetail = { value: d.sheets };
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nprecision highp sampler2DArray;\nuniform sampler2DArray uDetail;',
        )
        .replace(
          '#include <map_fragment>',
          /* glsl */ `${PLACE}
          float kx = smoothstep(0.35, 0.65, abs(wn.x) / (abs(wn.x) + abs(wn.z) + 1e-4));
          vec2 su = wp.zy, sv = wp.xy;
          vec4 fine = mix(texture(uDetail, vec3(sv / 3.4, 5.0)), texture(uDetail, vec3(su / 3.4, 5.0)), kx);
          vec4 wide = mix(texture(uDetail, vec3(sv.yx / 19.0, 5.0)), texture(uDetail, vec3(su.yx / 19.0, 5.0)), kx);
          vec4 fineN = mix(texture(uDetail, vec3(sv / 3.4, 5.0 + ${DETAIL.length}.0)), texture(uDetail, vec3(su / 3.4, 5.0 + ${DETAIL.length}.0)), kx);
          vec4 wideN = mix(texture(uDetail, vec3(sv.yx / 19.0, 5.0 + ${DETAIL.length}.0)), texture(uDetail, vec3(su.yx / 19.0, 5.0 + ${DETAIL.length}.0)), kx);
          // A flat top seen from the side would show streaks.
          float ky = smoothstep(0.6, 0.85, abs(wn.y));
          fine = mix(fine, texture(uDetail, vec3(wp.xz / 3.4, 5.0)), ky);
          fineN = mix(fineN, texture(uDetail, vec3(wp.xz / 3.4, 5.0 + ${DETAIL.length}.0)), ky);
          wide = mix(wide, vec4(0.5), ky);
          wideN = mix(wideN, vec4(0.5, 0.5, 1.0, 1.0), ky);
          float near = exp(-far / 70.0);
          diffuseColor.rgb *= mix(vec3(1.0), fine.rgb * 2.0, near) * mix(1.0, 0.5 + 1.05 * wide.a, 0.8);`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `
          vec2 f2 = (fineN.rg * 2.0 - 1.0) * near * 1.1, w2 = (wideN.gr * 2.0 - 1.0) * 0.9;
          vec2 b2 = f2 + w2;
          vec3 bumpy = mix(mix(vec3(b2.x, b2.y, 0.0), vec3(0.0, b2.y, b2.x), kx), vec3(b2.x, 0.0, b2.y), ky);
          normal = normalize((viewMatrix * vec4(normalize(wn + bumpy), 0.0)).xyz);`,
        )
        .replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
           reflectedLight.indirectDiffuse *= mix(1.0, fineN.a, near) * mix(1.0, wideN.a, 0.7);
           reflectedLight.directSpecular *= 0.2;
           reflectedLight.indirectSpecular *= 0.2;`,
        );
    },
  });
  m.color.setRGB(...tone);
  return m;
}

/** Metres that a sheet of cliff covers on a pinnacle: half of what it does on a wall, as its blocks are smaller. */
const PINNACLE = 15;

/**
 * Rock that stands free before a cliff, out of the very sheets the cliff is painted with (rock.ts), so that the two are one
 * stone. `layer`: which of them. The colour of a vertex holds tone and hollows.
 */
export function pinnacle(
  { walls }: RockSheets,
  layer: number,
  tone: readonly [number, number, number],
): THREE.MeshStandardMaterial {
  const m = attach(new THREE.MeshStandardMaterial({ roughness: 0.95, vertexColors: true }), {
    key: 'pinnacle',
    patch: (s) => {
      s.uniforms.uWall = { value: walls };
      s.uniforms.uSheet = { value: new THREE.Vector2(layer, layer + walls.image.depth / 2) };
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           precision highp sampler2DArray;
           uniform sampler2DArray uWall;
           uniform vec2 uSheet;
           // Seen from the south and from the east, one going over into the other.
           vec4 fromSides(float layer, vec2 south, vec2 east, float k) {
             return mix(texture(uWall, vec3(south, layer)), texture(uWall, vec3(east, layer)), k);
           }`,
        )
        .replace(
          '#include <map_fragment>',
          /* glsl */ `${PLACE}
          float kx = smoothstep(0.35, 0.65, abs(wn.x) / (abs(wn.x) + abs(wn.z) + 1e-4));
          vec2 south = wp.xy * vec2(1.0, -1.0) / ${PINNACLE.toFixed(1)}, east = wp.zy * vec2(1.0, -1.0) / ${PINNACLE.toFixed(1)};
          vec4 wide = fromSides(uSheet.x, south, east, kx), wideN = fromSides(uSheet.y, south, east, kx);
          vec4 fine = fromSides(uSheet.x, south * 3.7, east * 3.7, kx), fineN = fromSides(uSheet.y, south * 3.7, east * 3.7, kx);
          float near = exp(-far / 90.0);
          diffuseColor.rgb *= wide.rgb * 2.0 * mix(vec3(1.0), fine.rgb * 2.0, 0.6 * near) * (0.55 + 0.75 * wide.a);`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `
          vec2 bump = (wideN.rg * 2.0 - 1.0) * 1.1 + (fineN.rg * 2.0 - 1.0) * near * 0.7;
          normal = normalize((viewMatrix * vec4(normalize(wn + mix(vec3(bump.x, bump.y, 0.0), vec3(0.0, bump.y, bump.x), kx)), 0.0)).xyz);`,
        )
        .replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
           reflectedLight.directSpecular *= 0.2;
           reflectedLight.indirectSpecular *= 0.2;`,
        );
    },
  });
  m.color.setRGB(...tone);
  return m;
}

/**
 * Concrete cast in place, uv in metres. `ribs`: the marks of rough upright boards, as on the outer face of the
 * viaduct; streaks of water and rust run down from the kerb.
 */
export function concrete(ribs: boolean): THREE.MeshStandardMaterial {
  return attach(new THREE.MeshStandardMaterial({ roughness: 0.93, vertexColors: true }), {
    key: `concrete:${ribs}`,
    patch: (s) => {
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vCast;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCast = uv;');
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
          varying vec2 vCast;
          float cHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
          float cNoise(vec2 p) {
            vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(cHash(i), cHash(i + vec2(1, 0)), f.x), mix(cHash(i + vec2(0, 1)), cHash(i + vec2(1, 1)), f.x), f.y);
          }`,
        )
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
          float px = fwidth(vCast.x) + fwidth(vCast.y);
          float grit = (cNoise(vCast * 38.0) - 0.5) * (1.0 - smoothstep(0.01, 0.04, px));
          float blot = cNoise(vCast * 0.9) * 0.6 + cNoise(vCast * 3.7) * 0.4 - 0.5;
          float run = cNoise(vec2(vCast.x * 5.0, vCast.y * 0.35)) * 0.6 + cNoise(vec2(vCast.x * 17.0, vCast.y * 0.6)) * 0.4;
          float stain = smoothstep(0.5, 0.85, run);
          float groove = 0.0;
          ${
            ribs
              ? `float bu = vCast.x / 0.115, bi = floor(bu), bf = bu - bi;
          float seen = 1.0 - smoothstep(0.03, 0.12, px);
          groove = (1.0 - smoothstep(0.04, 0.2, min(bf, 1.0 - bf))) * seen;
          float board = (cHash(vec2(bi, 3.0)) - 0.5) * (1.0 - smoothstep(0.1, 0.5, px)) + (cNoise(vec2(vCast.x * 2.1, 1.0)) - 0.5) * 0.6;
          diffuseColor.rgb *= 1.0 + 0.26 * board;`
              : ''
          }
          diffuseColor.rgb *= (1.0 + 0.16 * blot + 0.2 * grit) * (1.0 - 0.42 * groove);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.52, 0.48, 0.43), stain * ${ribs ? '0.75' : '0.4'});`,
        )
        .replace(
          '#include <aomap_fragment>',
          '#include <aomap_fragment>\nreflectedLight.indirectSpecular *= 0.35;',
        );
    },
  });
}
