/**
 * What a ball or a club throws up: turf, sand, water, steam, dust, needles and bark, and the marks they leave.
 * Three pools (solid bits, soft clouds, marks) and a few water rings, each one draw call. A burst writes the birth
 * of its pieces into the pools; the vertex shader flies them from there, so a frame costs the CPU nothing.
 */
import * as THREE from 'three';
import type { World } from './world.ts';
import type { EffectsActor } from './types.ts';
import type { HoleJson } from '../course/types.ts';
import { Surface, type SurfaceId } from '../course/surfaces.ts';
import { attach, COMMON_GLSL, shared } from './shared.ts';

type Kind = Parameters<EffectsActor['burst']>[0];
type RGB = readonly [number, number, number];

const G = 9.81;
/** As the terrain draws them. */
const SAND: Record<NonNullable<HoleJson['sand']>, RGB> = {
  pale: [0.56, 0.47, 0.33],
  black: [0.104, 0.099, 0.097],
  ochre: [0.44, 0.29, 0.15],
};
const SOIL: RGB = [0.06, 0.047, 0.032];
/** In the tones of TURF in terrain.ts: brighter or greener, a divot glows. */
const GRASS: RGB = [0.082, 0.106, 0.043];
const STRAW: RGB = [0.24, 0.19, 0.075];
const BARK: RGB = [0.15, 0.095, 0.058];
const WOOD: RGB = [0.4, 0.27, 0.15];
const NEEDLE: RGB = [0.048, 0.082, 0.026];
const WATER: RGB = [0.8, 0.85, 0.87];
const WHITE: RGB = [0.86, 0.87, 0.88];
const DENT: RGB = [0.046, 0.058, 0.026];
const DRY_DUST: RGB = [0.3, 0.24, 0.17];
const BARK_DUST: RGB = [0.3, 0.24, 0.18];
const POLLEN: RGB = [0.34, 0.33, 0.17];
const DIRT: RGB = [0.33, 0.27, 0.2];

/** Dry ground: what dust and stones look like there. */
const DUST: Partial<Record<SurfaceId, RGB>> = {
  [Surface.sinter]: [0.6, 0.57, 0.52],
  [Surface.gravel]: [0.36, 0.3, 0.23],
  [Surface.paved]: [0.2, 0.195, 0.19],
  [Surface.rock]: [0.28, 0.25, 0.22],
  [Surface.scree]: [0.33, 0.27, 0.2],
  [Surface.boardwalk]: [0.3, 0.27, 0.24],
  [Surface.mat]: [0.34, 0.2, 0.08],
  [Surface.sage]: [0.3, 0.24, 0.17],
};

/** Clouds in four tiles: soft puff, flung grains, flung drops, torn steam. */
function cloudSheet(size: number): THREE.DataTexture {
  const n = size;
  const d = new Uint8Array(n * n * 4);
  let s = 77;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const P = 32;
  const grid = Float32Array.from({ length: P * P }, rnd);
  const val = (x: number, y: number): number => {
    const i = Math.floor(x);
    const j = Math.floor(y);
    let u = x - i;
    let v = y - j;
    u = u * u * (3 - 2 * u);
    v = v * v * (3 - 2 * v);
    const at = (a: number, b: number) => grid[(((b % P) + P) % P) * P + (((a % P) + P) % P)]!;
    return (
      (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v
    );
  };
  const fbm = (x: number, y: number) =>
    val(x, y) * 0.5 +
    val(x * 2.03 + 7, y * 2.03) * 0.26 +
    val(x * 4.1, y * 4.1 + 3) * 0.15 +
    val(x * 8.3 + 1, y * 8.3) * 0.09;
  const h = n / 2;
  const put = (tx: number, ty: number, x: number, y: number, a: number, l: number) => {
    if (x < 0 || y < 0 || x >= h || y >= h) return;
    const o = ((ty * h + y) * n + tx * h + x) * 4;
    const b = Math.min(Math.max(a, 0), 1);
    if (b * 255 <= d[o + 3]!) return;
    d[o] = d[o + 1] = d[o + 2] = l * 255;
    d[o + 3] = b * 255;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < h; x++) {
      const u = ((x + 0.5) / h) * 2 - 1;
      const v = ((y + 0.5) / h) * 2 - 1;
      const r = Math.hypot(u, v);
      const f = fbm(u * 2.2 + 5, v * 2.2 + 5);
      const edge = Math.max(1 - r, 0);
      put(
        0,
        0,
        x,
        y,
        Math.min(edge * 1.5, 1) * Math.min(Math.max((f + edge * 0.55 - 0.52) * 2.2, 0), 1),
        0.72 + 0.4 * (f - 0.5) + 0.12 * -v,
      );
      const w = fbm(u * 2.6 + f * 1.6 + 11, v * 1.7 + f * 2.2);
      put(
        1,
        1,
        x,
        y,
        Math.min(edge * 1.7, 1) * Math.min(Math.max((w + edge * 0.42 - 0.5) * 2.6, 0), 1),
        0.9 + 0.2 * (w - 0.5),
      );
      // A hint of finer spray behind the separate drops and grains.
      const m = Math.min(edge * 1.2, 1) * Math.max(f + edge * 0.5 - 0.62, 0);
      put(1, 0, x, y, m * 1.1, 0.8);
      put(0, 1, x, y, m * 0.8, 0.95);
    }
  }
  const dots = (tx: number, ty: number, count: number, r0: number, r1: number, tall: number) => {
    for (let k = 0; k < count; k++) {
      const q = Math.sqrt(-Math.log(1 - rnd() * 0.985)) * 0.4;
      const a = rnd() * Math.PI * 2;
      const cx = h / 2 + Math.cos(a) * q * h * 0.46;
      const cy = h / 2 + Math.sin(a) * q * h * 0.46;
      const r = (r0 + (r1 - r0) * rnd() ** 3) * (h / 128);
      const l = 0.62 + 0.38 * rnd();
      const R = Math.ceil(r * tall + 1);
      for (let y = -R; y <= R; y++)
        for (let x = -R; x <= R; x++)
          put(tx, ty, Math.round(cx) + x, Math.round(cy) + y, 1.15 - Math.hypot(x, y / tall) / r, l);
    }
  };
  dots(1, 0, 760, 0.45, 1.5, 1);
  dots(0, 1, 230, 0.7, 2.8, 1.7);
  const t = new THREE.DataTexture(d, n, n);
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
const TILE = { puff: 0, grain: 1, drop: 2, steam: 3 } as const;

/** Rows of an instanced pool, written round and round. */
class Pool {
  readonly n: number;
  readonly rows: THREE.InstancedBufferAttribute[];
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.Material>;
  private at = 0;
  private until = 0;

  constructor(n: number, base: THREE.BufferGeometry, names: string[], m: THREE.Material, order: number) {
    this.n = n;
    const g = new THREE.InstancedBufferGeometry();
    g.setIndex(base.getIndex());
    for (const k of ['position', 'normal', 'uv'])
      if (base.getAttribute(k)) g.setAttribute(k, base.getAttribute(k));
    this.rows = names.map((k) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(
        THREE.DynamicDrawUsage,
      );
      g.setAttribute(k, a);
      return a;
    });
    g.instanceCount = n;
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = order;
  }

  /** Index of the next piece, which lives until `end`. */
  next(end: number): number {
    const i = this.at;
    this.at = (i + 1) % this.n;
    this.until = Math.max(this.until, end);
    return i;
  }

  set(row: number, i: number, a: number, b: number, c: number, d: number): void {
    const v = this.rows[row]!.array as Float32Array;
    v[i * 4] = a;
    v[i * 4 + 1] = b;
    v[i * 4 + 2] = c;
    v[i * 4 + 3] = d;
  }

  send(): void {
    for (const r of this.rows) r.needsUpdate = true;
  }

  tick(now: number): void {
    this.mesh.visible = now < this.until;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** How far something thrown at `v` m/s has gone after `t` seconds, with drag `k` (1/s). */
export const travel = (v: number, k: number, t: number): number => (v * (1 - Math.exp(-k * t))) / k;

/** Height of a piece thrown up at `v` m/s from `y`; it settles to a fall of g/k. */
export const flight = (y: number, v: number, k: number, t: number): number =>
  y + travel(v + G / k, k, t) - (G / k) * t;

/** The same path in the shader. `vt` is the speed a piece settles to. */
const FLY = /* glsl */ `
vec3 fly(vec3 p, vec3 v, float k, vec3 vt, float t) {
  return p + (v - vt) * (1.0 - exp(-k * t)) / k + vt * t;
}`;

/** A small knobbly lump; scaled flat it is a chip, scaled long a needle. */
function lump(detail: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const k =
      1 +
      0.28 * Math.sin(x * 3.1 + y * 2.3 + 1) * Math.sin(y * 3.7 - z * 2.9) +
      0.12 * Math.sin(z * 7 + x * 5);
    p.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  g.deleteAttribute('uv');
  return g;
}

function bitMaterial(): THREE.MeshStandardMaterial {
  return attach(new THREE.MeshStandardMaterial({ roughness: 0.95 }), {
    key: 'bits',
    patch: (s) => {
      s.vertexShader = s.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          attribute vec4 iFrom, iVel, iSize, iTint, iSpin;
          varying vec4 vTint;
          ${FLY}
          vec3 turn(vec3 v, vec3 a, float w) { float c = cos(w), s = sin(w); return v * c + cross(a, v) * s + a * dot(a, v) * (1.0 - c); }`,
        )
        .replace(
          '#include <beginnormal_vertex>',
          `float bT = uTime - iFrom.w;
          float bLife = abs(iTint.w);
          float bFly = clamp(bT, 0.0, iSize.w);
          float bTurn = iSpin.w * bFly + iFrom.w * 7.0;
          float bAlive = step(0.0, bT) * smoothstep(bLife, bLife - 0.5, bT);
          vec3 objectNormal = turn(normalize(normal / max(iSize.xyz / max(iSize.x, 1e-5), 0.02)), iSpin.xyz, bTurn);
          vTint = vec4(iTint.rgb, step(iTint.w, 0.0));`,
        )
        .replace(
          '#include <begin_vertex>',
          `vec3 transformed = fly(iFrom.xyz, iVel.xyz, iVel.w, vec3(0.0, -${G} / iVel.w, 0.0), bFly) + turn(position * iSize.xyz, iSpin.xyz, bTurn) * bAlive;`,
        );
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec4 vTint;')
        .replace('#include <map_fragment>', 'diffuseColor.rgb = vTint.rgb;')
        // Drops and thin blades pass light on: they have no dark side.
        .replace(
          '#include <aomap_fragment>',
          '#include <aomap_fragment>\nreflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, diffuseColor.rgb * 0.24 * uSunColor * mix(bakedL.r, 1.0, liveL), vTint.a);',
        )
        .replace(
          '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.08, vTint.a);',
        );
    },
  });
}

function cloudMaterial(map: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uMap: { value: map } },
    vertexShader: /* glsl */ `
      uniform float uTime; uniform vec3 uWind;
      attribute vec4 cFrom, cVel, cLook, cTint, cMore;
      varying vec2 vUv; varying vec4 vTint; varying vec3 vRay; varying vec2 vDisc; varying float vSteam;
      ${FLY}
      void main() {
        float t = uTime - cFrom.w, life = cMore.z;
        float a = t / life;
        if (t < 0.0 || a >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        vec3 vt = vec3(uWind.x, 0.0, uWind.z) * cMore.y + vec3(0.0, -cMore.x / cVel.w, 0.0);
        vec3 p = fly(cFrom.xyz, cVel.xyz, cVel.w, vt, t);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float size = mix(cLook.x, cLook.y, 1.0 - pow(1.0 - a, 2.2));
        // Flung sheets stretch along their flight.
        vec3 now = (cVel.xyz - vt) * exp(-cVel.w * t) + vt;
        vec2 sv = (viewMatrix * vec4(now, 0.0)).xy;
        float sp = length(sv);
        float long_ = 1.0 + cMore.w * min(sp * 0.22, 1.6);
        vec2 ax = sp > 0.05 && cMore.w > 0.0 ? sv / sp : vec2(cos(cLook.w * 6.28 + a * (cLook.w - 0.5) * 1.6), sin(cLook.w * 6.28 + a * (cLook.w - 0.5) * 1.6));
        vec2 q = position.xy;
        mv.xy += (ax * q.y * long_ + vec2(-ax.y, ax.x) * q.x) * size;
        vRay = mv.xyz * mat3(viewMatrix);
        vDisc = q * 2.0;
        float tile = floor(cLook.z + 0.5);
        vSteam = step(1.5, tile);
        vUv = (vec2(mod(tile, 2.0), floor(tile * 0.5)) + clamp(q + 0.5, 0.01, 0.99)) * 0.5;
        vTint = vec4(cTint.rgb, cTint.a * smoothstep(0.0, 0.06, a) * pow(1.0 - a, 1.3));
        gl_Position = projectionMatrix * mv;
        // Billboards cut into the ground: let their lower halves come a little forward.
        vec4 n = projectionMatrix * vec4(mv.xyz * (1.0 - min(size * 0.5 / max(length(mv.xyz), 0.1), 0.5)), 1.0);
        gl_Position.z = n.z / n.w * gl_Position.w;
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      uniform sampler2D uMap;
      varying vec2 vUv; varying vec4 vTint; varying vec3 vRay; varying vec2 vDisc; varying float vSteam;
      void main() {
        vec4 m = texture2D(uMap, vUv);
        float a = m.a * vTint.a;
        if (a < 0.004) discard;
        vec2 xz = (cameraPosition + vRay).xz;
        vec3 base = bakedLight(xz);
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 dir = normalize(vRay);
        vec3 n = normalize(right * vDisc.x + up * vDisc.y - dir * 0.8);
        float wrap = 0.5 + 0.5 * dot(n, uSunDir);
        // Fine water and dust glow when the sun stands behind them.
        float glow = pow(max(dot(dir, uSunDir), 0.0), 6.0) * (0.5 + 1.5 * vSteam);
        vec3 sky = textureLod(uSkyMap, vec2(0.5, 0.85), 6.0).rgb;
        vec3 c = vTint.rgb * m.r * (0.318 * uSunColor * (mix(0.32 + 0.9 * wrap * wrap, 1.5 * wrap, vSteam) + glow) * base.r * cloudShade(xz) + sky * base.g * (0.75 + 0.25 * n.y));
        gl_FragColor = vec4(aerial(c, vRay), a);
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/** Marks on the ground. Kinds: 0 divot, 1 pitch mark, 2 crater in sand, 3 scuff on hard ground. */
function markMaterial(): THREE.MeshStandardMaterial {
  return attach(new THREE.MeshStandardMaterial({ roughness: 1, transparent: true, depthWrite: false }), {
    key: 'marks',
    patch: (s) => {
      s.vertexShader = s.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform float uTime;\nattribute vec4 kAt, kAxis, kUp, kTint;\nvarying vec2 vK; varying vec4 vKind; varying vec3 vKX, vKY, vKUp;',
        )
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = kUp.xyz;')
        .replace(
          '#include <begin_vertex>',
          `vec3 kx = normalize(vec3(kAxis.x, -(kUp.x * kAxis.x + kUp.z * kAxis.y) / kUp.y, kAxis.y));
           vec3 kz = cross(kx, kUp.xyz);
           vec3 transformed = kAt.xyz + (kx * position.x * kAxis.z + kz * position.z * kAxis.w) * step(0.5, kAt.w);
           vK = position.xz; vKind = vec4(kUp.w, kAt.w, kAxis.w / max(kAxis.z, 1e-4), 0.0); vKX = kx; vKY = kz; vKUp = kUp.xyz;
           vec3 kTintV = kTint.rgb; vKTint = kTint;`,
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
           { float far = length(mvPosition.xyz);
             vec4 n = projectionMatrix * vec4(mvPosition.xyz * (1.0 - min((0.02 + 0.004 * far) / far, 0.3)), 1.0);
             gl_Position.z = n.z / n.w * gl_Position.w; }`,
        )
        // Look the shadow up a hand above the ground, whose mesh would otherwise shade its own marks.
        .replace(
          '#include <worldpos_vertex>',
          '#include <worldpos_vertex>\nworldPosition.xyz += kUp.xyz * 0.09;',
        )
        .replace('varying vec3 vKX', 'varying vec4 vKTint;\nvarying vec3 vKX');
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
          varying vec2 vK; varying vec4 vKind; varying vec4 vKTint; varying vec3 vKX, vKY, vKUp;
          float kh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float kn(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f);
            return mix(mix(kh(i), kh(i + vec2(1, 0)), f.x), mix(kh(i + vec2(0, 1)), kh(i + vec2(1, 1)), f.x), f.y); }
          float kf(vec2 p) { return kn(p) * 0.6 + kn(p * 2.3 + 9.0) * 0.28 + kn(p * 5.1) * 0.12; }
          // x = height, y = how much of the mark covers the ground.
          vec2 kShape(vec2 p) {
            vec2 q = p * vec2(1.0, vKind.z);
            float seed = vKind.y * 3.7;
            if (vKind.x < 0.5) {
              // A long shallow slice: steep where the club went in, ragged where the turf tore away.
              float n = kf(q * 7.0 + seed) - 0.5;
              float w = 0.60 - 0.22 * p.x * p.x - 0.10 * p.x;
              float d = max(abs(p.x + 0.04) - 0.78, abs(p.y) - w) + n * 0.34;
              float m = 1.0 - smoothstep(-0.06, 0.05, d);
              return vec2(-m * (0.8 + 0.25 * kf(q * 11.0 + seed)), m);
            }
            float r = length(q) * (1.0 + 0.30 * (kf(p / max(length(p), 1e-3) * 2.0 + seed) - 0.5));
            if (vKind.x < 1.5) {
              float m = 1.0 - smoothstep(0.42, 0.62, r);
              float lip = exp(-pow((r - 0.60) * 7.0, 2.0)) * (0.6 + 0.5 * p.x);
              return vec2(-m + lip * 0.8, clamp(m * 0.85 + lip * 0.6, 0.0, 1.0));
            }
            if (vKind.x < 2.5) {
              vec2 way = p / max(length(p), 1e-3);
              float rays = kf(way * 6.0 + seed + r * 1.5);
              float bowl = 1.0 - smoothstep(0.0, 0.52, r);
              float rim = exp(-pow((r - 0.52) * 6.5, 2.0)) * (0.7 + 0.6 * rays);
              float lumps = (kf(q * 9.0 + seed) - 0.5) * 0.22 * smoothstep(1.0, 0.4, r);
              return vec2(-bowl * 1.2 + rim * 0.7 + lumps, smoothstep(0.92, 0.55, r + (rays - 0.5) * 0.35));
            }
            float m = smoothstep(0.95, 0.2, r + (kf(q * 9.0 + seed) - 0.5) * 0.9);
            return vec2(-m * 0.25, m * 0.5);
          }`,
        )
        .replace(
          '#include <map_fragment>',
          `vec2 kS = kShape(vK);
           float kg = kf(vK * vec2(1.0, vKind.z) * 21.0);
           vec3 kC = vKTint.rgb * (0.7 + 0.6 * kg);
           if (vKind.x < 0.5) {
             // Pale torn stems at the rim, roots and soil inside.
             float rim = smoothstep(0.05, 0.4, kS.y) * (1.0 - smoothstep(0.55, 0.98, kS.y));
             kC = mix(kC, vec3(0.17, 0.17, 0.055), rim * 0.8);
             kC *= mix(1.0, 0.62, kS.y * step(0.0, -vK.x - 0.4));
           }
           diffuseColor.rgb = kC;
           diffuseColor.a = kS.y * vKTint.a;
           if (diffuseColor.a < 0.01) discard;`,
        )
        .replace(
          '#include <normal_fragment_begin>',
          `float ke = 0.03;
           vec2 kd = vec2(kShape(vK + vec2(ke, 0.0)).x - kS.x, kShape(vK + vec2(0.0, ke)).x - kS.x) / ke;
           float deep = vKind.x < 0.5 ? 0.12 : vKind.x < 1.5 ? 0.22 : vKind.x < 2.5 ? 0.095 : 0.10;
           vec3 kN = normalize(vKUp - vKX * kd.x * deep - vKY * kd.y * deep / max(vKind.z, 0.2));
           vec3 normal = normalize((viewMatrix * vec4(kN, 0.0)).xyz); vec3 nonPerturbedNormal = normal;`,
        )
        .replace(
          '#include <aomap_fragment>',
          '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= mix(1.0, 0.6, clamp(-kS.x, 0.0, 1.0));',
        );
    },
  });
}

function ringMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: /* glsl */ `
      uniform float uTime;
      attribute vec4 rAt, rLook;
      varying vec2 vP; varying vec3 vRay; varying float vT; varying float vPow;
      void main() {
        vT = uTime - rAt.w; vPow = rLook.y;
        if (vT < 0.0 || vT > rLook.x) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        float size = 0.25 + 0.62 * vT;
        vP = position.xz * size;
        vec4 mv = modelViewMatrix * vec4(rAt.xyz + vec3(vP.x, 0.0, vP.y), 1.0);
        vRay = mv.xyz * mat3(viewMatrix);
        gl_Position = projectionMatrix * mv;
        // In front of the water by a step in metres, or rings far away would lie over whoever stands before them.
        float far = length(mv.xyz);
        vec4 n = projectionMatrix * vec4(mv.xyz * (1.0 - min((0.02 + 0.004 * far) / far, 0.3)), 1.0);
        gl_Position.z = n.z / n.w * gl_Position.w;
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      varying vec2 vP; varying vec3 vRay; varying float vT; varying float vPow;
      void main() {
        float r = length(vP);
        // Waves leave the middle one after another; the pack spreads and dies.
        float head = 0.10 + 0.52 * vT;
        float s = head - r;
        float pack = smoothstep(0.0, 0.06, s) * exp(-s * (3.2 - 1.2 * min(vT, 1.5)));
        float amp = vPow * pack * exp(-vT * 0.85) / (0.5 + r * 1.4);
        float k = 46.0 / (1.0 + vT * 0.5);
        float slope = cos(s * k) * amp;
        vec3 dir = normalize(vRay);
        vec2 out_ = r > 1e-4 ? vP / r : vec2(0.0);
        vec3 n = normalize(vec3(-out_.x * slope, 1.0, -out_.y * slope));
        float f = 0.02 + 0.98 * pow(1.0 - max(dot(-dir, n), 0.0), 5.0);
        float f0 = 0.02 + 0.98 * pow(1.0 - max(-dir.y, 0.0), 5.0);
        vec3 d = reflect(dir, n);
        d.y = abs(d.y);
        vec3 sky = textureLod(uSkyMap, skyUv(d), 2.0).rgb;
        float sun = pow(max(dot(d, uSunDir), 0.0), 900.0);
        vec3 c = sky * max(f, f0) * (f > f0 ? 1.5 : 0.7) + uSunColor * sun * 6.0 * bakedLight((cameraPosition + vRay).xz).r;
        // Faces turned to the eye show the darker water below instead of sky.
        float a = clamp(abs(slope) * 2.2, 0.0, 0.7) * (f > f0 ? 1.0 : 0.55) * smoothstep(0.0, 0.05, s) * smoothstep(0.0, 0.12, vT);
        if (a < 0.01) discard;
        gl_FragColor = vec4(aerial(c + vec3(0.02, 0.032, 0.034), vRay), a);
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

const SIZES = {
  low: { bits: 220, clouds: 90, sheet: 256 },
  medium: { bits: 420, clouds: 150, sheet: 256 },
  high: { bits: 700, clouds: 240, sheet: 256 },
} as const;

export async function create(w: World): Promise<EffectsActor> {
  const hole = w.hole!;
  const ground = hole.ground;
  const q = SIZES[w.quality.tier];
  const sheet = cloudSheet(q.sheet);
  const base = lump(w.quality.tier === 'low' ? 0 : 1);
  const bits = new Pool(q.bits, base, ['iFrom', 'iVel', 'iSize', 'iTint', 'iSpin'], bitMaterial(), 0);
  bits.mesh.receiveShadow = true;
  const card = new THREE.PlaneGeometry(1, 1);
  const clouds = new Pool(
    q.clouds,
    card,
    ['cFrom', 'cVel', 'cLook', 'cTint', 'cMore'],
    cloudMaterial(sheet),
    8,
  );
  const flat = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const marks = new Pool(24, flat, ['kAt', 'kAxis', 'kUp', 'kTint'], markMaterial(), 2);
  marks.mesh.receiveShadow = true;
  const rings = new Pool(8, flat, ['rAt', 'rLook'], ringMaterial(), 5);
  const group = new THREE.Group();
  // Pieces are stored relative to the middle of the hole, to keep millimetres at 2,200 m.
  const y0 = ground.height(0, 0);
  group.position.y = y0;
  group.add(marks.mesh, rings.mesh, bits.mesh, clouds.mesh);

  let seed = 20011;
  const rnd = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const mid = (a: number, b: number): number => a + (b - a) * rnd();
  const n3 = new THREE.Vector3();
  let now = 0;
  // The spot, heading and tone of the burst being written.
  let x = 0;
  let y = 0;
  let z = 0;
  let fx = 0;
  let fz = 0;

  /**
   * One solid piece, thrown `ahead` m/s along the shot, `side` across and `up`. It flies until it meets the ground.
   * `wet` pieces shine.
   */
  const bit = (
    ahead: number,
    side: number,
    up: number,
    drag: number,
    sx: number,
    sy: number,
    sz: number,
    c: RGB,
    tone: number,
    life: number,
    wet = false,
    floor = NaN,
  ): void => {
    const vx = fx * ahead - fz * side;
    const vz = fz * ahead + fx * side;
    const px = x + mid(-0.03, 0.03);
    const pz = z + mid(-0.03, 0.03);
    // March to the ground, then halve the last step.
    let t = 0;
    let dt = 0.06;
    for (let i = 0; i < 60; i++) {
      const u = t + dt;
      const h = Number.isNaN(floor)
        ? ground.height(px + travel(vx, drag, u), pz + travel(vz, drag, u))
        : floor;
      if (flight(y, up, drag, u) < h + sy * 0.5) {
        dt /= 2;
        if (dt < 0.004) break;
      } else t = u;
    }
    const i = bits.next(now + life);
    bits.set(0, i, px, y - y0, pz, now);
    bits.set(1, i, vx, up, vz, drag);
    bits.set(2, i, sx, sy, sz, Math.max(t, 0.02));
    // What falls in water is gone; the rest lies where it fell for a while.
    const lasts = Number.isNaN(floor) ? life : Math.min(life, t + 0.5);
    bits.set(3, i, c[0] * tone, c[1] * tone, c[2] * tone, wet ? -lasts : lasts);
    const a = mid(0, Math.PI * 2);
    const b = mid(-1, 1);
    const s = Math.sqrt(1 - b * b);
    bits.set(4, i, Math.cos(a) * s, b, Math.sin(a) * s, mid(4, 26));
  };

  /** One soft card. `fall` is its weight in m/s², negative for steam; `drift` its share of the wind; `stretch` smears it along its flight. */
  const cloud = (
    tile: number,
    ahead: number,
    side: number,
    up: number,
    drag: number,
    s0: number,
    s1: number,
    c: RGB,
    alpha: number,
    life: number,
    fall: number,
    drift: number,
    stretch = 0,
    late = 0,
  ): void => {
    const i = clouds.next(now + life + late);
    clouds.set(0, i, x + mid(-0.04, 0.04), y - y0 + s0 * 0.3, z + mid(-0.04, 0.04), now + late);
    clouds.set(1, i, fx * ahead - fz * side, up, fz * ahead + fx * side, drag);
    clouds.set(2, i, s0, s1, tile, rnd());
    clouds.set(3, i, c[0], c[1], c[2], alpha);
    clouds.set(4, i, fall, drift, life, stretch);
  };

  const mark = (kind: number, long: number, wide: number, c: RGB, alpha: number, ahead: number): void => {
    const mx = x + fx * ahead;
    const mz = z + fz * ahead;
    ground.normal(mx, mz, n3);
    const i = marks.next(Infinity);
    marks.set(0, i, mx, ground.height(mx, mz) - y0, mz, 1 + rnd() * 40);
    marks.set(1, i, fx, fz, long, wide);
    marks.set(2, i, n3.x, n3.y, n3.z, kind);
    marks.set(3, i, c[0], c[1], c[2], alpha);
    marks.send();
  };

  const ring = (life: number, power: number, late: number): void => {
    const i = rings.next(now + life + late);
    rings.set(0, i, x, y - y0 + 0.006, z, now + late);
    rings.set(1, i, life, power, 0, 0);
  };

  const cast: Record<Kind, (p: number, s: SurfaceId) => void> = {
    turf(p, s) {
      if (s === Surface.green || s === Surface.fringe) {
        // A ball coming down on a green dents it and throws up a few clippings.
        mark(1, 0.022 + 0.022 * p, 0.022 + 0.02 * p, DENT, 0.75, 0);
        for (let i = 0; i < 4 + 8 * p; i++)
          bit(
            mid(-0.4, 1.6) * p,
            mid(-0.7, 0.7) * p,
            mid(0.8, 2.6) * p,
            3,
            mid(0.003, 0.007),
            0.0007,
            0.0009,
            GRASS,
            mid(0.8, 1.5),
            mid(3, 6),
          );
        return;
      }
      const dry = s === Surface.meadow || s === Surface.sage || s === Surface.forest;
      const green = dry ? STRAW : GRASS;
      mark(0, 0.045 + 0.055 * p, 0.022 + 0.018 * p, SOIL, 0.96, 0.05 + 0.04 * p);
      // The pelt of turf itself, then clods, crumbs and cut blades.
      for (let i = 0; i < 3 + 3 * p; i++)
        bit(
          mid(2.5, 7.5) * p,
          mid(-0.7, 0.7),
          mid(2.2, 4) * p,
          0.5,
          mid(0.018, 0.044),
          mid(0.007, 0.013),
          mid(0.014, 0.028),
          i % 2 ? SOIL : green,
          mid(0.8, 1.2),
          mid(14, 22),
        );
      for (let i = 0; i < 14 + 24 * p; i++)
        bit(
          mid(0.8, 6.5) * p,
          mid(-1.2, 1.2),
          mid(1, 4.4) * p,
          0.8,
          mid(0.003, 0.014),
          mid(0.003, 0.01),
          mid(0.003, 0.012),
          SOIL,
          mid(0.8, 1.9),
          mid(8, 15),
        );
      for (let i = 0; i < 26 + 40 * p; i++)
        bit(
          mid(0.6, 7) * p,
          mid(-1.4, 1.4),
          mid(1, 5) * p,
          2.8,
          mid(0.008, 0.024),
          0.0009,
          mid(0.0011, 0.002),
          green,
          mid(0.8, 1.7),
          mid(6, 12),
        );
      for (let i = 0; i < 7; i++)
        cloud(
          TILE.grain,
          mid(1.5, 5.5) * p,
          mid(-0.5, 0.5),
          mid(1, 3.4) * p,
          2,
          0.08,
          mid(0.28, 0.55),
          i % 2 ? SOIL : green,
          0.5 * p,
          mid(0.35, 0.65),
          6,
          0,
          0.7,
        );
      if (dry)
        for (let i = 0; i < 4; i++)
          cloud(
            TILE.puff,
            mid(0.5, 2) * p,
            mid(-0.4, 0.4),
            mid(0.3, 0.9),
            3,
            0.08,
            mid(0.4, 0.7),
            DRY_DUST,
            0.26 * p,
            mid(0.9, 1.6),
            0.4,
            0.5,
          );
    },
    sand(p) {
      const c = SAND[hole.json.sand ?? 'pale'];
      mark(2, 0.1 + 0.16 * p, 0.09 + 0.11 * p, c, 0.92, 0.04);
      // A sheet of grains fans out ahead, the heavy part low, fine sand hanging behind it.
      for (let i = 0; i < 16 + 14 * p; i++)
        cloud(
          TILE.grain,
          mid(0.6, 6.5) * p,
          mid(-1.5, 1.5) * p,
          mid(1.6, 6) * p,
          1.5,
          mid(0.1, 0.2),
          mid(0.55, 1.4),
          c,
          mid(0.55, 0.9),
          mid(0.5, 1),
          8.5,
          0.05,
          0.9,
        );
      for (let i = 0; i < 9; i++)
        cloud(
          TILE.puff,
          mid(0.5, 4.2) * p,
          mid(-0.8, 0.8),
          mid(0.8, 3.6) * p,
          2.2,
          0.16,
          mid(0.7, 1.3),
          c,
          0.55,
          mid(0.6, 1.3),
          3,
          0.5,
        );
      for (let i = 0; i < 40 + 50 * p; i++)
        bit(
          mid(-0.5, 5) * p,
          mid(-1.6, 1.6) * p,
          mid(1.2, 5) * p,
          0.9,
          mid(0.0016, 0.005),
          mid(0.0014, 0.004),
          mid(0.0016, 0.005),
          c,
          mid(0.75, 1.25),
          mid(1.6, 3),
        );
    },
    splash(p) {
      ring(4.2, 0.45 + 0.35 * p, 0.03);
      ring(3.6, 0.35 + 0.3 * p, 0.42);
      // A crown at once, then the jet that rebounds from the hollow.
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2 + rnd() * 0.4;
        cloud(
          TILE.drop,
          Math.cos(a) * mid(0.8, 1.7) * (0.6 + p) + 0.5 * p,
          Math.sin(a) * mid(0.8, 1.7) * (0.6 + p),
          mid(2, 3.8) * (0.45 + p * 0.75),
          1.1,
          0.16,
          mid(0.45, 0.8),
          WHITE,
          mid(0.8, 1),
          mid(0.6, 1),
          9.2,
          0,
          0.8,
        );
      }
      for (let i = 0; i < 10; i++)
        cloud(
          TILE.drop,
          mid(-0.2, 0.8),
          mid(-0.3, 0.3),
          mid(2.4, 6) * (0.45 + p * 0.75),
          0.9,
          0.14,
          mid(0.32, 0.62),
          WHITE,
          mid(0.8, 1),
          mid(0.7, 1.2),
          9.2,
          0,
          1,
          0.08,
        );
      for (let i = 0; i < 3; i++)
        cloud(
          TILE.puff,
          mid(-0.4, 0.6),
          mid(-0.4, 0.4),
          mid(0.6, 1.6),
          2.4,
          0.2,
          mid(0.7, 1.2),
          WHITE,
          0.3,
          mid(0.8, 1.4),
          0.8,
          0.5,
        );
      for (let i = 0; i < 44 + 40 * p; i++) {
        const a = rnd() * Math.PI * 2;
        const v = mid(0.4, 2) * (0.5 + p);
        const s = mid(0.0025, 0.0075);
        bit(
          Math.cos(a) * v + 0.6 * p,
          Math.sin(a) * v,
          mid(1.4, 5.2) * (0.45 + p * 0.75),
          0.35,
          s,
          s,
          s,
          WATER,
          mid(0.8, 1.2),
          3,
          true,
          y,
        );
      }
    },
    scald(p) {
      ring(3.4, 0.35 + 0.2 * p, 0.03);
      for (let i = 0; i < 8; i++) {
        const a = rnd() * Math.PI * 2;
        cloud(
          TILE.drop,
          Math.cos(a) * mid(0.5, 1.2),
          Math.sin(a) * mid(0.5, 1.2),
          mid(1.4, 3) * (0.5 + p * 0.6),
          1.2,
          0.08,
          mid(0.3, 0.5),
          WHITE,
          0.7,
          mid(0.5, 0.85),
          9,
          0,
          0.8,
        );
      }
      for (let i = 0; i < 16; i++)
        cloud(
          TILE.steam,
          mid(-0.5, 0.5),
          mid(-0.5, 0.5),
          mid(0.5, 2.2),
          1.5,
          mid(0.2, 0.35),
          mid(1.1, 2.3),
          WHITE,
          mid(0.35, 0.55),
          mid(1.8, 3.8),
          -0.9,
          0.8,
          0,
          i * 0.045,
        );
      for (let i = 0; i < 18; i++) {
        const a = rnd() * Math.PI * 2;
        const s = mid(0.002, 0.006);
        bit(
          Math.cos(a) * mid(0.3, 1.4),
          Math.sin(a) * mid(0.3, 1.4),
          mid(1.2, 3.4),
          0.4,
          s,
          s,
          s,
          WATER,
          1,
          3,
          true,
          y,
        );
      }
    },
    dust(p, s) {
      const c = DUST[s] ?? DIRT;
      mark(3, 0.07 + 0.09 * p, 0.05 + 0.05 * p, c, 0.5, 0.03);
      const loose = s === Surface.paved || s === Surface.boardwalk || s === Surface.rock ? 0.4 : 1;
      for (let i = 0; i < 14; i++)
        cloud(
          TILE.puff,
          mid(-0.2, 3.2) * p,
          mid(-0.8, 0.8),
          mid(0.3, 1.5) * (0.4 + p),
          2.8,
          mid(0.06, 0.12),
          mid(0.45, 1.1),
          c,
          mid(0.5, 0.8) * loose,
          mid(0.9, 2.1),
          0.35,
          0.55,
        );
      for (let i = 0; i < 4; i++)
        cloud(
          TILE.grain,
          mid(0.3, 3) * p,
          mid(-0.8, 0.8),
          mid(0.8, 2.4) * p,
          2,
          0.05,
          mid(0.2, 0.45),
          c,
          0.7 * loose,
          mid(0.35, 0.65),
          8,
          0,
          0.7,
        );
      for (let i = 0; i < (8 + 14 * p) * loose; i++)
        bit(
          mid(0, 4) * p,
          mid(-1.4, 1.4) * p,
          mid(0.8, 3.4) * p,
          0.5,
          mid(0.002, 0.007),
          mid(0.0015, 0.005),
          mid(0.002, 0.006),
          c,
          mid(0.6, 1.2),
          mid(5, 10),
        );
    },
    needles(p) {
      for (let i = 0; i < 60 + 60 * p; i++)
        bit(
          mid(-1.2, 4.5),
          mid(-2.4, 2.4),
          mid(-1, 3),
          mid(4.5, 7),
          mid(0.014, 0.027),
          0.0011,
          0.0011,
          i % 4 ? NEEDLE : STRAW,
          mid(0.9, 2.2),
          mid(9, 15),
        );
      for (let i = 0; i < 3 + 3 * p; i++)
        bit(
          mid(-0.4, 1.8),
          mid(-0.7, 0.7),
          mid(-0.2, 1.2),
          2.2,
          mid(0.02, 0.06),
          0.0022,
          0.0026,
          BARK,
          mid(0.8, 1.2),
          mid(12, 18),
        );
      for (let i = 0; i < 4; i++)
        cloud(
          TILE.puff,
          mid(-0.3, 1),
          mid(-0.5, 0.5),
          mid(-0.2, 0.4),
          3,
          0.15,
          mid(0.5, 0.9),
          POLLEN,
          0.3,
          mid(1, 1.8),
          0.3,
          0.7,
        );
    },
    wood(p) {
      // The ball comes back off the trunk, so the bark flies toward the player too.
      for (let i = 0; i < 12 + 16 * p; i++)
        bit(
          mid(-3.2, 1) * p,
          mid(-1.8, 1.8) * p,
          mid(-0.2, 2.6),
          0.9,
          mid(0.006, 0.022),
          mid(0.0015, 0.004),
          mid(0.005, 0.013),
          i % 4 ? BARK : WOOD,
          mid(0.8, 1.35),
          mid(9, 15),
        );
      for (let i = 0; i < 4; i++)
        cloud(
          TILE.puff,
          mid(-1.2, 0.2),
          mid(-0.6, 0.6),
          mid(-0.1, 0.6),
          3.2,
          0.08,
          mid(0.3, 0.55),
          BARK_DUST,
          0.3,
          mid(0.7, 1.2),
          0.5,
          0.6,
        );
    },
  };

  return {
    object: group,
    burst(kind, at, speed, dirDeg) {
      now = shared.uTime.value;
      [x, y, z] = at;
      const a = (dirDeg * Math.PI) / 180;
      fx = Math.sin(a);
      fz = -Math.cos(a);
      // Events give the ball's centre: things start at the ground under it, except up in a tree.
      const g = ground.contains(x, z) ? ground.height(x, z) : y;
      if (y < g + 0.12 && kind !== 'splash' && kind !== 'scald') y = g + 0.004;
      cast[kind](Math.min(Math.max(speed / 26, 0.22), 1.25), hole.surfaceAt(x, z));
      bits.send();
      clouds.send();
      rings.send();
    },
    update() {
      const t = shared.uTime.value;
      for (const p of [bits, clouds, marks, rings]) p.tick(t);
    },
    dispose() {
      for (const p of [bits, clouds, marks, rings]) p.dispose();
      for (const g of [base, card, flat]) g.dispose();
      sheet.dispose();
    },
  };
}
