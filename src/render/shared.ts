import * as THREE from 'three';

/**
 * Uniforms shared by every material in the world, and the aerial perspective that ties them together.
 * Call `attach(material)` on anything you add to the scene: terrain, trees, props, animals.
 */
export const shared = {
  uTime: { value: 0 },
  /** Unit vector toward the sun. */
  uSunDir: { value: new THREE.Vector3(0.4, 0.5, 0.3).normalize() },
  uSunColor: { value: new THREE.Color(1, 1, 1) },
  /** Sky radiance as an equirectangular map with mips; haze takes its colour from it. */
  uSkyMap: { value: null as THREE.Texture | null },
  /** Extinction per metre at uHazeBase, per colour channel. */
  uHaze: { value: new THREE.Vector3(1.2e-5, 2.2e-5, 4.6e-5) },
  uHazeBase: { value: 2200 },
  uHazeScale: { value: 2600 },
  /** Low mist: density per metre at uHazeBase, metres over which it thins upward, 0 even to 1 in banks lit from the side. */
  uMist: { value: new THREE.Vector3(0, 40, 0) },
  /** Wind at grass height: x, z in m/s, and gust strength 0-1. */
  uWind: { value: new THREE.Vector3(1, 0, 0.3) },
  /** r = sun visibility, g = sky visibility, b = water, over the hole's square. */
  uLightMap: { value: null as THREE.Texture | null },
  uHoleSize: { value: 1024 },
  /** Centre (xz) and half width of the area the live shadow map covers. */
  uShadowArea: { value: new THREE.Vector3(0, 0, 60) },
  /** Cloud shadows: strength 0-1, cells per metre, drift (x, z) in cells. */
  uCloud: { value: new THREE.Vector4(0, 1 / 2400, 0, 0) },
  /** Shade of a geyser's column: foot (x, z), height in metres or 0, darkness 0-1; then drift per metre up (x, z), radius. */
  uSteamAt: { value: new THREE.Vector4() },
  uSteamBy: { value: new THREE.Vector3() },
};
export type SharedUniforms = typeof shared;

export const COMMON_GLSL = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform sampler2D uSkyMap;
uniform vec3 uHaze;
uniform float uHazeBase;
uniform float uHazeScale;
uniform vec3 uMist;
uniform sampler2D uLightMap;
uniform float uHoleSize;
uniform vec3 uShadowArea;
uniform vec4 uCloud;
uniform vec4 uSteamAt;
uniform vec3 uSteamBy;

vec2 skyUv(vec3 d) {
  return vec2(atan(d.x, -d.z) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
}
float hazeDepth(float h0, float dy, float dist, float scale) {
  float k = dy / scale;
  float i = abs(k * dist) < 1e-4 ? dist : (1.0 - exp(-k * dist)) / k;
  return exp(-max(h0, -scale) / scale) * i;
}
float cloudCell(vec2 p) {
  vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f);
  vec4 h = fract(sin(vec4(dot(i, vec2(127.1, 311.7)), dot(i + vec2(1, 0), vec2(127.1, 311.7)), dot(i + vec2(0, 1), vec2(127.1, 311.7)), dot(i + vec2(1, 1), vec2(127.1, 311.7)))) * 4375.85);
  return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y);
}
/** Colour seen from \`ray\` metres away: attenuated, plus the light scattered into the view. */
vec3 aerial(vec3 c, vec3 ray) {
  float d = length(ray);
  vec3 dir = ray / max(d, 1e-3);
  float h0 = cameraPosition.y - uHazeBase;
  vec3 t = exp(-uHaze * hazeDepth(h0, dir.y, d, uHazeScale));
  vec3 low = normalize(vec3(dir.x, max(dir.y, 0.0) * 0.6 + 0.035, dir.z));
  vec3 air = textureLod(uSkyMap, skyUv(low), 3.0).rgb;
  c = c * t + air * (1.0 - t);
  if (uMist.x > 0.0) {
    float deep = uMist.x * hazeDepth(h0, dir.y, d, uMist.y);
    vec3 veil = textureLod(uSkyMap, skyUv(vec3(dir.x, 0.3, dir.z)), 5.0).rgb * 1.15;
    if (uMist.z > 0.0) {
      // The steam of a basin on a cold morning lies here and not there, and the low sun makes it white, not blue.
      vec2 at = cameraPosition.xz + ray.xz;
      deep *= mix(1.0, 1.9 * smoothstep(0.35, 0.8, cloudCell(at / 190.0 + 3.0) * 0.65 + cloudCell(at / 67.0) * 0.35), uMist.z);
      vec3 white = vec3(dot(veil, vec3(0.3, 0.5, 0.2))) * 0.8 + uSunColor * (0.03 + 0.1 * pow(max(dot(dir, uSunDir), 0.0), 3.0));
      veil = mix(veil, white, uMist.z * 0.75);
    }
    float m = exp(-deep);
    c = c * m + veil * (1.0 - m);
  }
  return c;
}
/** Baked light over the hole: sun, sky, water. Outside the square: fully lit. */
vec3 bakedLight(vec2 xz) {
  vec2 uv = xz / uHoleSize + 0.5;
  vec2 e = step(vec2(0.0), uv) * step(uv, vec2(1.0));
  return mix(vec3(1.0, 1.0, 0.0), texture2D(uLightMap, uv).rgb, e.x * e.y);
}
/** Sunlight left behind the steam of a geyser: how near the ray toward the sun passes to its leaning column. */
float steamShade(vec2 xz) {
  if (uSteamAt.z <= 0.0) return 1.0;
  vec2 to = xz - uSteamAt.xy, by = uSunDir.xz / max(uSunDir.y, 0.05) - uSteamBy.xy;
  float h = clamp(-dot(to, by) / max(dot(by, by), 1e-3), 0.0, uSteamAt.z);
  float d = length(to + by * h) / (uSteamBy.z + 0.13 * h);
  return 1.0 - uSteamAt.w * exp(-d * d) * smoothstep(uSteamAt.z, uSteamAt.z * 0.6, h) * smoothstep(0.0, 4.0, h);
}
/** Sunlight left after the clouds. Shade is lighter over the hole itself, so play stays readable. */
float cloudShade(vec2 xz) {
  if (uCloud.x <= 0.0) return steamShade(xz);
  vec2 p = xz * uCloud.y + uCloud.zw;
  float n = cloudCell(p) * 0.62 + cloudCell(p * 2.7 + 5.3) * 0.26 + cloudCell(p * 6.1 + 1.7) * 0.12;
  float a = uCloud.x * mix(0.35, 1.0, smoothstep(500.0, 1500.0, length(xz)));
  return (1.0 - a * smoothstep(0.52, 0.66, n)) * steamShade(xz);
}
/** 1 where the live shadow map is trustworthy, 0 where the baked map takes over. */
float liveShadow(vec2 xz) {
  vec2 q = abs(xz - uShadowArea.xy) / uShadowArea.z;
  return 1.0 - smoothstep(0.8, 0.97, max(q.x, q.y));
}
`;

export interface AttachOptions {
  /** Also take sun and sky visibility from the baked map at this height above ground (props and animals: true). */
  baked?: boolean;
  /** Further patching, run after the shared one. */
  patch?: (s: THREE.WebGLProgramParametersWithUniforms) => void;
  /** Distinguishes programs whose `patch` differs. */
  key?: string;
}

/** Add haze, and optionally baked light, to any built-in three.js material. */
export function attach<T extends THREE.Material>(m: T, o: AttachOptions = {}): T {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vRay;`)
      // View space back to world axes: multiply by the transpose of the rotation.
      .replace('#include <fog_vertex>', `vRay = mvPosition.xyz * mat3(viewMatrix);`);
    if (!s.vertexShader.includes('vRay = ')) {
      s.vertexShader = s.vertexShader.replace(/}\s*$/, 'vRay = mvPosition.xyz * mat3(viewMatrix);\n}');
    }
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vRay;\n${COMMON_GLSL}`)
      .replace('#include <fog_fragment>', '')
      // Before tone mapping, in linear light.
      .replace(
        '#include <tonemapping_fragment>',
        `gl_FragColor.rgb = aerial(gl_FragColor.rgb, vRay);\n#include <tonemapping_fragment>`,
      );
    if (o.baked !== false) {
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <lights_fragment_begin>',
          `vec3 bakedL = bakedLight((cameraPosition + vRay).xz);
           float liveL = liveShadow((cameraPosition + vRay).xz);
           #include <lights_fragment_begin>
           float cloudL = cloudShade((cameraPosition + vRay).xz);
           reflectedLight.directDiffuse *= mix(bakedL.r, 1.0, liveL) * cloudL;
           reflectedLight.directSpecular *= mix(bakedL.r, 1.0, liveL) * cloudL;`,
        )
        .replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
           reflectedLight.indirectDiffuse *= bakedL.g;
           reflectedLight.indirectSpecular *= bakedL.g;`,
        );
    }
    o.patch?.(s);
  };
  m.customProgramCacheKey = () => `gl:${o.baked !== false}:${o.key ?? ''}`;
  return m;
}
