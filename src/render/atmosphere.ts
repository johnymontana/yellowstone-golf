import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import type { Quality } from './quality.ts';
import { shared } from './shared.ts';

/** Sky moods. `cover` 0-1 is cumulus cover, `cirrus` 0-1 high streaks, `haze` scales aerosols, `mist`: see uMist. */
export interface Mood {
  cover: number;
  cirrus: number;
  haze: number;
  mist: readonly [density: number, height: number, banks: number];
  exposure: number;
}
const NONE = [0, 40, 0] as const;
export const MOODS: Record<string, Mood> = {
  clear: { cover: 0.12, cirrus: 0.25, haze: 0.8, mist: NONE, exposure: 1 },
  fair: { cover: 0.38, cirrus: 0.3, haze: 1, mist: NONE, exposure: 1 },
  /** A cold morning on a basin with houses round it: steam over the springs, the far side still sharp. */
  crisp: { cover: 0.25, cirrus: 0.45, haze: 0.7, mist: [0.00022, 22, 1], exposure: 1.05 },
  steamy: { cover: 0.25, cirrus: 0.45, haze: 0.9, mist: [0.0007, 26, 1], exposure: 1.05 },
  dramatic: { cover: 0.62, cirrus: 0.35, haze: 1.2, mist: NONE, exposure: 1.1 },
  golden: { cover: 0.32, cirrus: 0.6, haze: 1.7, mist: [0.0003, 40, 0], exposure: 1.1 },
  smoky: { cover: 0.1, cirrus: 0.2, haze: 4, mist: NONE, exposure: 1.1 },
};

/**
 * Soft shadow edges without noise: a cubic B-spline over 4 x 4 texels, in four reads that the hardware blends.
 * three.js turns its five samples by another angle at every pixel, and that shows as a crosshatch on pale ground.
 */
export function smoothShadows(chunk: string): string {
  const from = chunk.indexOf('vec2 texelSize = vec2( 1.0 ) / shadowMapSize;');
  const end = ') * 0.2;';
  const to = chunk.indexOf(end, from);
  if (from < 0 || to < 0) return chunk;
  return `${chunk.slice(0, from)}
    vec2 q = shadowCoord.xy * shadowMapSize - 0.5, f = fract(q), g = 1.0 - f, cell = q - f + 0.5;
    vec2 w1 = 2.0 / 3.0 - f * f * (1.0 - 0.5 * f), w3 = f * f * f / 6.0;
    vec2 near = g * g * g / 6.0 + w1, far = 1.0 - near;
    vec2 a = (cell - 1.0 + w1 / near) / shadowMapSize, b = (cell + 1.0 + w3 / far) / shadowMapSize;
    shadow = near.y * (near.x * texture(shadowMap, vec3(a, shadowCoord.z)) + far.x * texture(shadowMap, vec3(b.x, a.y, shadowCoord.z)))
      + far.y * (near.x * texture(shadowMap, vec3(a.x, b.y, shadowCoord.z)) + far.x * texture(shadowMap, vec3(b, shadowCoord.z)));
  ${chunk.slice(to + end.length)}`;
}
THREE.ShaderChunk.shadowmap_pars_fragment = smoothShadows(THREE.ShaderChunk.shadowmap_pars_fragment);

/** Move `at` by less than a texel, so that the grid of a shadow map cast from `sun` stands still on the ground. */
export function snap(at: THREE.Vector3, sun: THREE.Vector3, step: number): THREE.Vector3 {
  // The axes that three.js gives the light's camera.
  const x = new THREE.Vector3(0, 1, 0).cross(sun).normalize();
  const y = new THREE.Vector3().crossVectors(sun, x);
  const [u, v] = [at.dot(x), at.dot(y)];
  return at
    .addScaledVector(x, Math.round(u / step) * step - u)
    .addScaledVector(y, Math.round(v / step) * step - v);
}

/** Solar irradiance above the air, in the renderer's arbitrary units. */
const SUN = 20;
const RE = 6360e3;
const RA = 6420e3;
const BR = [5.802e-6, 13.558e-6, 33.1e-6];
const BM = 3.996e-6;
const BO = [0.65e-6, 1.881e-6, 0.085e-6];

/** Transmittance of sunlight reaching `alt` metres at solar elevation asin(sy). */
export function sunTransmittance(alt: number, sy: number, haze: number): THREE.Color {
  const r = RE + alt;
  const b = r * sy;
  const len = -b + Math.sqrt(Math.max(b * b - (r * r - RA * RA), 0));
  const n = 40;
  let odR = 0;
  let odM = 0;
  let odO = 0;
  for (let i = 0; i < n; i++) {
    const t = ((i + 0.5) / n) ** 2 * len;
    const dt = ((2 * (i + 0.5)) / n / n) * len;
    const h = Math.sqrt(r * r + t * t + 2 * t * b) - RE;
    odR += Math.exp(-h / 8000) * dt;
    odM += Math.exp(-h / 1200) * dt;
    odO += Math.max(0, 1 - Math.abs(h - 25000) / 15000) * dt;
  }
  const f = (k: number) => Math.exp(-(BR[k]! * odR + BM * 1.11 * haze * odM + BO[k]! * odO));
  return new THREE.Color(f(0), f(1), f(2));
}

const SKY_FRAG = /* glsl */ `
precision highp float;
precision highp sampler3D;
in vec2 vUv;
out vec4 color;
uniform vec3 uSunDir;
uniform float uAlt, uHazeAmt, uCover, uCirrus, uSeed;
uniform float uDome; // 1: upper half only, most rows near the horizon
uniform float uShift, uShare;
uniform vec3 uGround;
uniform sampler3D uNoise;
uniform int uSteps;
const float PI = 3.14159265;
const float RE = ${RE.toExponential()}, RA = ${RA.toExponential()};
const vec3 BR = vec3(5.802e-6, 13.558e-6, 33.1e-6);
const float BM = 3.996e-6;
const vec3 BO = vec3(0.65e-6, 1.881e-6, 0.085e-6);

float toShell(vec3 o, vec3 d, float r) {
  float b = dot(o, d), c = dot(o, o) - r * r, q = b * b - c;
  return q < 0.0 ? -1.0 : -b + sqrt(q);
}
vec3 dens(float h) { return vec3(exp(-h / 8000.0), exp(-h / 1200.0), max(0.0, 1.0 - abs(h - 25000.0) / 15000.0)); }
vec3 ext(vec3 od) { return BR * od.x + BM * 1.11 * uHazeAmt * od.y + BO * od.z; }
vec3 sunT(vec3 p) {
  float l = toShell(p, uSunDir, RA);
  vec3 od = vec3(0.0);
  for (int i = 0; i < 10; i++) {
    float u = (float(i) + 0.5) / 10.0;
    od += dens(length(p + uSunDir * u * u * l) - RE) * 2.0 * u / 10.0 * l;
  }
  float b = dot(p, uSunDir);
  float graze = smoothstep(-60e3, 40e3, b + sqrt(max(dot(p, p) - RE * RE, 0.0)));
  return exp(-ext(od)) * graze;
}
float hg(float c, float g) { return (1.0 - g * g) / (4.0 * PI * pow(max(1.0 + g * g - 2.0 * g * c, 1e-4), 1.5)); }

float noise(vec3 p) { return texture(uNoise, p).r; }
float cloud(vec3 p, float h, bool fine) {
  // h: 0 at the flat base, 1 at the top
  vec3 q = p / 9000.0 + uSeed;
  float w = noise(vec3(q.xz * 0.31, 0.37)) * 0.6 + noise(vec3(q.xz * 0.9, 0.71)) * 0.4;
  float cov = smoothstep(1.0 - uCover * 1.05, 1.18 - uCover * 0.75, w);
  if (cov <= 0.0) return 0.0;
  float prof = smoothstep(0.0, 0.08, h) * smoothstep(1.0, 0.25, h / max(cov, 0.05));
  float s = noise(q * vec3(2.1, 3.0, 2.1));
  float d = clamp(cov * prof - (1.0 - s) * 0.85 * (0.4 + h), 0.0, 1.0);
  if (fine && d > 0.0) {
    // Lumps of three sizes bite into the edge; the narrow step keeps them apart, or a lone cloud is a ball of cotton wool.
    float e = noise(q * 4.1 + 0.6) * 0.35 + noise(q * 8.7) * 0.4 + noise(q * 23.3 + 0.31) * 0.25;
    d = clamp((d - (1.0 - smoothstep(0.36, 0.68, e)) * 0.45) / 0.55, 0.0, 1.0);
  }
  return d;
}

void main() {
  float phi = (vUv.x - 0.5) * 2.0 * PI, th = uDome > 0.5 ? vUv.y * vUv.y * PI * 0.5 : (vUv.y - 0.5) * PI;
  vec3 d = vec3(sin(phi) * cos(th), sin(th), -cos(phi) * cos(th));
  bool below = d.y < 0.0;
  vec3 v = d;
  if (below) v = normalize(vec3(d.x, 0.002, d.z));
  vec3 o = vec3(0.0, RE + uAlt, 0.0);
  float l = toShell(o, v, RA), mu = dot(v, uSunDir);
  float pR = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
  float pM = mix(hg(mu, 0.76), hg(mu, -0.2), 0.08);
  vec3 od = vec3(0.0), L = vec3(0.0);
  const int N = 32;
  for (int i = 0; i < N; i++) {
    float u = (float(i) + 0.5) / float(N);
    float t = u * u * l, dt = 2.0 * u / float(N) * l;
    vec3 p = o + v * t;
    vec3 k = dens(length(p) - RE) * dt;
    od += k * 0.5;
    vec3 T = exp(-ext(od)), S = sunT(p);
    od += k * 0.5;
    vec3 sR = BR * k.x, sM = vec3(BM * uHazeAmt * k.y);
    // Second and later bounces: near isotropic, brighter where the first bounce is strong.
    vec3 ms = (sR + sM) * (0.35 * S + 0.05 * vec3(0.55, 0.75, 1.0)) / (4.0 * PI) * 1.6;
    L += T * (S * (sR * pR + sM * pM) + ms);
  }
  vec3 sky = L * ${SUN.toFixed(1)};

  float trans = 1.0;
  if (!below && d.y > 0.004) {
    // High thin streaks.
    float hc = toShell(o, d, RE + 10500.0);
    vec3 pc = d * hc;
    vec2 cq = pc.xz / 60000.0 + uSeed;
    cq = mat2(0.8, 0.6, -0.6, 0.8) * cq * vec2(1.0, 3.4);
    float ci = noise(vec3(cq, 0.2)) * 0.5 + noise(vec3(cq * 2.7, 0.5)) * 0.3 + noise(vec3(cq * 7.1, 0.8)) * 0.2;
    ci = smoothstep(0.62 - 0.25 * uCirrus, 0.95, ci) * uCirrus * smoothstep(0.02, 0.2, d.y);
    vec3 sunHi = sunT(o + vec3(0.0, 9000.0, 0.0)) * ${SUN.toFixed(1)};
    float cT = exp(-ci * 1.1);
    sky = sky * cT + sunHi * (1.0 - cT) * (0.09 + 0.6 * hg(mu, 0.7));

    float t0 = toShell(o, d, RE + uAlt + 1400.0), t1 = toShell(o, d, RE + uAlt + 3600.0);
    if (t0 < 70000.0 && uCover > 0.0) {
      t1 = min(t1, t0 + 26000.0);
      float n = float(uSteps), dt = (t1 - t0) / n;
      float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uShift);
      vec3 sunC = sunT(o + vec3(0.0, 2500.0, 0.0)) * ${SUN.toFixed(1)};
      sunC = mix(sunC, vec3(dot(sunC, vec3(0.3, 0.5, 0.2))), 0.4);
      vec3 amb = vec3(0.30, 0.38, 0.52) * dot(sunC, vec3(0.33)) * 0.16 + 0.02;
      // The constant stands for light scattered many times inside the cloud, which is what makes it white.
      float phase = mix(hg(mu, 0.78), hg(mu, -0.25), 0.35) + 0.2;
      vec3 acc = vec3(0.0);
      float depth = 0.0, wsum = 0.0;
      for (int i = 0; i < uSteps; i++) {
        float t = t0 + (float(i) + j) * dt;
        vec3 p = d * t;
        float h = (length(o + p) - RE - uAlt - 1400.0) / 2200.0;
        float c = cloud(p, h, true);
        if (c <= 0.0) continue;
        float sig = c * 0.011;
        float ls = 0.0;
        for (int k = 1; k <= 5; k++) {
          float s = float(k * k) * 45.0;
          vec3 q = p + uSunDir * s;
          ls += cloud(q, h + uSunDir.y * s / 2200.0, false) * float(2 * k - 1) * 45.0 * 0.011;
        }
        float beer = exp(-ls) + 0.28 * exp(-ls * 0.24);
        float a = exp(-sig * dt);
        vec3 s = sunC * beer * phase * (1.0 - 0.55 * exp(-sig * 700.0)) + amb * (0.45 + 0.75 * h);
        acc += trans * (1.0 - a) * s;
        wsum += trans * (1.0 - a);
        depth += trans * (1.0 - a) * t;
        trans *= a;
        if (trans < 0.01) break;
      }
      if (wsum > 0.0) {
        // Distant cloud sinks into the haze.
        float fade = exp(-(depth / wsum) * 2.2e-5 * (0.6 + 0.4 * uHazeAmt));
        fade *= smoothstep(0.004, 0.05, d.y);
        sky = mix(sky, sky * trans + acc, fade);
        trans = mix(1.0, trans, fade);
      }
      trans *= cT;
    }
  }
  if (below) {
    // What the ground sends back up; hidden behind terrain, but it lights undersides.
    sky = mix(sky, uGround, smoothstep(0.0, -0.12, d.y));
    trans = 0.0;
  }
  color = vec4(min(sky, vec3(60.0)), trans) * uShare;
}`;

const VERT = /* glsl */ `out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** Physically based sky with volumetric clouds, baked once per hole, plus the light it casts. */
export class Atmosphere {
  readonly sunLight = new THREE.DirectionalLight(0xffffff, 1);
  readonly dome: THREE.Mesh;
  /** Whole sphere, small: reflections, haze colour, environment light. */
  private readonly target: THREE.WebGLRenderTarget;
  /** Upper half, large: what is seen directly. */
  private readonly high: THREE.WebGLRenderTarget;
  private readonly bake: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;
  private env: THREE.WebGLRenderTarget | null = null;
  /** Passes over the clouds. */
  private readonly passes: number;
  exposure = 1;

  constructor(noise: Uint8Array<ArrayBuffer>, q: Quality) {
    this.passes = q.cloudPasses;
    const n = new THREE.Data3DTexture(noise, 64, 64, 64);
    n.format = THREE.RedFormat;
    n.minFilter = n.magFilter = THREE.LinearFilter;
    n.wrapS = n.wrapT = n.wrapR = THREE.RepeatWrapping;
    n.unpackAlignment = 1;
    n.needsUpdate = true;
    this.high = new THREE.WebGLRenderTarget(q.skySize, q.skySize / 4, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      wrapS: THREE.RepeatWrapping,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.target = new THREE.WebGLRenderTarget(1024, 512, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
    });
    this.target.texture.mapping = THREE.EquirectangularReflectionMapping;
    this.bake = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERT,
      fragmentShader: SKY_FRAG,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      uniforms: {
        uSunDir: shared.uSunDir,
        uAlt: { value: 2200 },
        uHazeAmt: { value: 1 },
        uCover: { value: 0.4 },
        uCirrus: { value: 0.3 },
        uSeed: { value: 0 },
        uGround: { value: new THREE.Color() },
        uNoise: { value: n },
        uSteps: { value: q.cloudSteps },
        uDome: { value: 0 },
        uShift: { value: 0 },
        uShare: { value: 1 },
      },
    });
    this.quad = new FullScreenQuad(this.bake);
    this.dome = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        depthWrite: false,
        uniforms: {
          uMap: { value: this.target.texture },
          uHigh: { value: this.high.texture },
          uSunDir: shared.uSunDir,
          uSunColor: shared.uSunColor,
        },
        vertexShader: /* glsl */ `varying vec3 vDir; void main() {
          vec4 v = inverse(projectionMatrix) * vec4(position.xy, -1.0, 1.0);
          vDir = (v.xyz / v.w) * mat3(viewMatrix); gl_Position = vec4(position.xy, 1.0, 1.0); }`,
        fragmentShader: /* glsl */ `varying vec3 vDir; uniform sampler2D uMap, uHigh; uniform vec3 uSunDir, uSunColor;
          // Four taps: the grain of the cloud marcher repeats every few texels and averages out.
          vec4 high(vec2 p) {
            vec2 o = 0.8 / vec2(textureSize(uHigh, 0));
            return 0.25 * (textureLod(uHigh, p + o, 0.0) + textureLod(uHigh, p - o, 0.0) + textureLod(uHigh, p + vec2(o.x, -o.y), 0.0) + textureLod(uHigh, p + vec2(-o.x, o.y), 0.0));
          }
          void main() {
            vec3 d = normalize(vDir);
            float el = asin(clamp(d.y, -1.0, 1.0)), u = atan(d.x, -d.z) * 0.15915494 + 0.5;
            vec4 s = el > 0.0 ? high(vec2(u, sqrt(el * 0.63661977))) : textureLod(uMap, vec2(u, el * 0.31830989 + 0.5), 0.0);
            float c = dot(d, uSunDir);
            // Larger than life and soft at the rim, in the glow that air lays round it: a hard white disc reads as a button.
            float off = sqrt(max(2.0 - 2.0 * c, 0.0)) * 57.3;
            float disc = exp(-off * off / 0.05);
            vec3 gold = uSunColor * uSunColor / max(max(uSunColor.r, uSunColor.g), 1e-3);
            vec3 glow = gold * (0.55 * exp(-off / 0.6) + 0.05 * exp(-off / 3.0)) * (0.35 + 0.65 * s.a);
            gl_FragColor = vec4(s.rgb + glow + uSunColor * disc * 45.0 * s.a * s.a, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.dome.frustumCulled = false;
    this.dome.renderOrder = 10; // after opaque ground: only uncovered pixels are shaded
    const s = this.sunLight.shadow;
    s.mapSize.set(q.shadowMap, q.shadowMap);
    s.bias = -0.00012;
    s.normalBias = 0.04;
    this.sunLight.castShadow = true;
  }

  /** Bake the sky for a sun position and mood, light the scene with it. */
  apply(
    r: THREE.WebGLRenderer,
    scene: THREE.Scene,
    sun: { azimuth: number; altitude: number },
    elevation: number,
    mood: Mood,
    seed: number,
  ): void {
    const az = THREE.MathUtils.degToRad(sun.azimuth);
    const al = THREE.MathUtils.degToRad(sun.altitude);
    shared.uSunDir.value.set(Math.sin(az) * Math.cos(al), Math.sin(al), -Math.cos(az) * Math.cos(al));
    const T = sunTransmittance(elevation, Math.sin(al), mood.haze);
    shared.uSunColor.value.copy(T).multiplyScalar(SUN);
    this.sunLight.color.copy(T);
    this.sunLight.intensity = SUN;
    shared.uHaze.value.set(
      0.9e-5 + 0.5e-5 * mood.haze,
      1.6e-5 + 0.55e-5 * mood.haze,
      3.4e-5 + 0.65e-5 * mood.haze,
    );
    shared.uHazeBase.value = elevation;
    shared.uMist.value.set(...mood.mist);
    this.exposure = mood.exposure;
    const u = this.bake.uniforms;
    u.uAlt!.value = elevation;
    u.uHazeAmt!.value = mood.haze;
    u.uCover!.value = mood.cover;
    u.uCirrus!.value = mood.cirrus;
    u.uSeed!.value = (seed * 0.137) % 1;
    (u.uGround!.value as THREE.Color)
      .copy(T)
      .multiplyScalar((SUN * Math.sin(al) * 0.17) / Math.PI)
      .addScalar(0.05);
    const prev = r.getRenderTarget();
    const tone = r.toneMapping;
    r.toneMapping = THREE.NoToneMapping;
    const auto = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(this.target);
    u.uDome!.value = 0;
    this.quad.render(r);
    // In strips: phones abort a draw that keeps the GPU busy for too long.
    u.uDome!.value = 1;
    u.uShare!.value = 1 / this.passes;
    const w = this.high.width / 16;
    this.high.scissorTest = true;
    for (let k = 0; k < this.passes; k++) {
      // Each pass samples the clouds between the steps of the others; the passes add up.
      u.uShift!.value = k / this.passes;
      this.bake.blending = k ? THREE.CustomBlending : THREE.NoBlending;
      for (let i = 0; i < 16; i++) {
        this.high.scissor.set(i * w, 0, w, this.high.height);
        r.setRenderTarget(this.high);
        this.quad.render(r);
      }
    }
    this.bake.blending = THREE.NoBlending;
    u.uShift!.value = 0;
    u.uShare!.value = 1;
    r.autoClear = auto;
    r.setRenderTarget(prev);
    shared.uSkyMap.value = this.target.texture;
    const pm = new THREE.PMREMGenerator(r);
    this.env?.dispose();
    this.env = pm.fromEquirectangular(this.target.texture);
    pm.dispose();
    r.toneMapping = tone;
    scene.environment = this.env.texture;
  }

  /** Aim the live shadow map at (x, y, z), a whole number of texels from where it was, so edges do not crawl. */
  follow(x: number, y: number, z: number, radius: number): void {
    const l = this.sunLight;
    const c = l.shadow.camera;
    if (c.right !== radius) {
      c.left = c.bottom = -radius;
      c.right = c.top = radius;
      c.near = 1;
      c.far = 700;
      c.updateProjectionMatrix();
    }
    const d = shared.uSunDir.value;
    snap(l.target.position.set(x, y, z), d, (2 * radius) / l.shadow.mapSize.x);
    l.position.copy(l.target.position).addScaledVector(d, 350);
    l.target.updateMatrixWorld();
    l.updateMatrixWorld();
    // On low sun the square seen on the ground is longer than wide; the baked map covers the rest.
    shared.uShadowArea.value.set(l.target.position.x, l.target.position.z, radius * 0.92);
  }
}
