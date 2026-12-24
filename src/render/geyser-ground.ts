import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';
import type { GeyserDef } from '../course/types.ts';
import type { V3 } from '../physics/types.ts';
import { DRAG, flight, launchSpeed, type Cone } from './geyser-jets.ts';
import { attach, COMMON_GLSL, shared } from './shared.ts';

/**
 * The ground a geyser has built: the rim of its vent, terraces of sinter round it with channels that the bacteria of
 * warm water dye, and the water that runs there after an eruption. Laid over the terrain, which has no room for it.
 */
const NOISE = /* glsl */ `
float hash12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y); }
`;

const WET_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vRay;
varying vec3 vAt;
void main() {
  vUv = uv;
  vAt = position;
  vRay = position - cameraPosition;
  // Toward the lens along the line of sight: always just above the terrain, whatever its level of detail.
  gl_Position = projectionMatrix * viewMatrix * vec4(position - vRay * 0.004, 1.0);
}`;
const WET_FRAG = /* glsl */ `
uniform sampler2D uRuns; // r where water runs or lands, g how far it has come, b splash zone
uniform float uSoak, uWet, uNow, uPour;
uniform vec4 uLand;      // where a leaning jet comes down (x, z), and one over the length and width of that place
uniform vec3 uVent;
varying vec2 vUv;
varying vec3 vRay;
varying vec3 vAt;
${COMMON_GLSL}
${NOISE}
void main() {
  vec3 m = texture2D(uRuns, vUv).rgb;
  float edge = vnoise(vAt.xz * 1.7) * 0.5 + vnoise(vAt.xz * 5.3) * 0.25;
  float run = smoothstep(0.28, 0.95, m.r + (edge - 0.37) * 0.35) * smoothstep(m.g, m.g + 0.06, uSoak * 1.06);
  float damp = smoothstep(0.08, 0.6, m.b + (edge - 0.37) * 0.9) * min(uSoak * 6.0, 1.0);
  vec3 l = bakedLight(vAt.xz);
  float wet = max(run, damp) * uWet * (1.0 - l.b);
  // Drops that come down on a river beat it white.
  vec2 fall = vAt.xz - uLand.xy, way = normalize(uLand.xy - uVent.xz + 1e-3);
  float beat = uPour * step(1e-4, uLand.z) * exp(-pow(dot(fall, way) * uLand.z, 2.0) - pow((fall.x * way.y - fall.y * way.x) * uLand.w, 2.0));
  beat *= smoothstep(0.15, 0.75, beat * 0.55 + 0.45 * vnoise(vAt.xz * 2.3 + vec2(0.0, uNow * 3.1)) * vnoise(vAt.xz * 5.9 - vec2(uNow * 4.7, 0.0)) * 2.0);
  if (max(wet, beat) < 0.01) discard;
  vec3 rd = normalize(vRay);
  float foot = length(fwidth(vAt.xz));
  // Thin sheets of water racing outward in long ripples.
  vec2 o = vAt.xz - uVent.xz;
  float r0 = length(o), th = atan(o.y, o.x) * 9.0;
  float e = 0.06 + foot;
  #define RIP(d, a) (vnoise(vec2((r0 + (d)) * 1.6 - uNow * 3.0, th + (a))) + 0.5 * vnoise(vec2((r0 + (d)) * 4.1 - uNow * 5.0, (th + (a)) * 2.3)))
  float n0 = RIP(0.0, 0.0), nr = RIP(e, 0.0), na = RIP(0.0, e * 9.0 / max(r0, 1.0));
  float steep = smoothstep(0.01, 0.1, 1.0 - abs(normalize(cross(dFdy(vAt), dFdx(vAt))).y));
  float amp = 0.11 * uWet * (0.25 + run) / (1.0 + foot * 10.0) * (1.0 - 0.7 * steep);
  vec2 ur = o / max(r0, 0.1);
  vec2 slope = ur * (nr - n0) / e + vec2(-ur.y, ur.x) * (na - n0) / e;
  vec3 n = normalize(vec3(-slope.x * amp, 1.0, -slope.y * amp));
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(-rd, n), 0.03), 5.0);
  vec3 r = reflect(rd, n); r.y = abs(r.y) + 0.02;
  vec3 sky = textureLod(uSkyMap, skyUv(normalize(r)), 2.0).rgb * l.g;
  float nh = max(dot(n, normalize(uSunDir - rd)), 0.0);
  // A film over rough sinter: little of the sky survives in it except where water really runs, and least on a steep bank.
  vec3 spec = sky * fres * mix(0.05, 0.3, run) * (1.0 - 0.75 * steep) + uSunColor * pow(nh, 420.0) * 14.0 * fres * l.r;
  // Broken water is white where it is newest.
  float foam = run * uWet * smoothstep(0.5, 0.1, m.g) * smoothstep(0.75, 1.2, n0) * 0.3;
  spec += foam * (uSunColor * max(uSunDir.y, 0.0) * l.r * 0.3 + sky);
  vec3 white = (uSunColor * max(uSunDir.y, 0.1) * l.r * 0.3 + sky * 0.7) * beat;
  float a = min(wet * (0.5 + foam), 0.9);
  gl_FragColor = vec4(aerial(spec * wet * (1.0 - beat) + white, vRay), a + beat * 0.85 * (1.0 - a));
}`;

/** The sinter itself, as a tint of the ground under it: twice the colour given here, so that a half changes nothing. */
const SINTER_FRAG = /* glsl */ `
uniform sampler2D uRuns;
uniform vec3 uVent;
varying vec2 vUv;
varying vec3 vRay;
varying vec3 vAt;
${COMMON_GLSL}
${NOISE}
void main() {
  vec3 m = texture2D(uRuns, vUv).rgb;
  vec2 o = (vUv - 0.5) * 2.0;
  float wob = vnoise(vAt.xz * 0.45) * 1.1 + vnoise(vAt.xz * 1.5) * 0.5;
  float on = smoothstep(0.98, 0.45, length(o) + (wob - 0.8) * 0.35) * (1.0 - bakedLight(vAt.xz).b);
  if (on < 0.01) discard;
  // Water leaves its silica at the edge of each small pool: scalloped steps a hand or two high, all along the slope.
  float s = (vAt.y - uVent.y) / 0.34 + wob * 1.5, f = fract(s), px = fwidth(s);
  float seen = 1.0 - smoothstep(0.25, 0.9, px);
  float relief = (smoothstep(0.55, 0.9, f) - 1.5 * smoothstep(0.92, 1.0, f) - 0.5 * smoothstep(0.18, 0.0, f)) * seen;
  float crack = smoothstep(0.07, 0.0, abs(vnoise(vAt.xz * 1.9 + 7.0) - 0.5)) * (1.0 - smoothstep(0.1, 0.4, length(fwidth(vAt.xz))));
  vec3 tint = vec3(1.13, 1.18, 1.29) * (1.0 + 0.24 * relief - 0.2 * crack + 0.3 * (vnoise(vAt.xz * 0.17 + 3.0) - 0.5));
  // White where the water is still too hot to live in, then straw, orange and rust as it cools on its way down.
  float run = smoothstep(0.22, 0.8, m.r + (wob - 0.8) * 0.3);
  vec3 dye = mix(vec3(1.12, 1.08, 0.98), vec3(1.14, 0.93, 0.62), smoothstep(0.08, 0.26, m.g));
  dye = mix(dye, vec3(1.0, 0.62, 0.34), smoothstep(0.24, 0.5, m.g));
  dye = mix(dye, vec3(0.62, 0.46, 0.30), smoothstep(0.5, 0.9, m.g));
  tint = mix(tint, dye * (0.86 + 0.28 * vnoise(vAt.xz * 3.1)), run);
  gl_FragColor = vec4(mix(vec3(0.5), tint * 0.5, on * exp(-length(vRay) / 900.0)), 1.0);
}`;

/** Where the water runs: drops let go around the vent and followed downhill. */
function runoff(hole: Hole, at: V3, size: number, rnd: () => number): THREE.DataTexture {
  const n = 128;
  const run = new Float32Array(n * n);
  const far = new Float32Array(n * n).fill(1);
  const cell = size / n;
  const g = hole.ground;
  for (let k = 0; k < 420; k++) {
    const a = rnd() * 6.283;
    const r = Math.sqrt(rnd()) * size * 0.07;
    let x = Math.cos(a) * r;
    let z = Math.sin(a) * r;
    let vx = Math.cos(a) * 0.4;
    let vz = Math.sin(a) * 0.4;
    for (let s = 0; s < size * 1.4; s += cell * 0.7) {
      const [, gx, gz] = g.sample(at[0] + x, at[2] + z);
      const wander = 0.012;
      vx = vx * 0.86 - gx * 0.9 + (rnd() - 0.5) * wander;
      vz = vz * 0.86 - gz * 0.9 + (rnd() - 0.5) * wander;
      const v = Math.hypot(vx, vz) || 1;
      x += (vx / v) * cell * 0.7;
      z += (vz / v) * cell * 0.7;
      const i = Math.floor(x / cell + n / 2);
      const j = Math.floor(z / cell + n / 2);
      if (i < 2 || j < 2 || i > n - 3 || j > n - 3) break;
      const o = j * n + i;
      run[o]! += 1;
      far[o] = Math.min(far[o]!, s / size);
    }
  }
  const out = new Uint8Array(n * n * 4);
  for (let j = 1; j < n - 1; j++) {
    for (let i = 1; i < n - 1; i++) {
      let s = 0;
      let f = 1;
      for (let b = -1; b <= 1; b++) {
        for (let a = -1; a <= 1; a++) {
          s += run[(j + b) * n + i + a]! * (a || b ? (a && b ? 0.5 : 0.75) : 1);
          f = Math.min(f, far[(j + b) * n + i + a]!);
        }
      }
      const r = Math.hypot(i + 0.5 - n / 2, j + 0.5 - n / 2) / (n / 2);
      const o = (j * n + i) * 4;
      const rim = Math.min(1, (1 - Math.max(Math.abs(i / n - 0.5), Math.abs(j / n - 0.5)) * 2) * 6);
      out[o] = 255 * Math.min(1, s / 14) * rim;
      out[o + 1] = 255 * f;
      out[o + 2] = 255 * Math.max(0, 1 - r / 0.62) * rim;
      out[o + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(out, n, n);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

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

/** The knobbed rim that old eruptions have left round the vent. */
function rim(vent: V3, [radius, height, warm]: Cone, rnd: () => number): THREE.BufferGeometry {
  const n = 44;
  const waves = Array.from({ length: 7 }, (_, i) => [i + 2, rnd() * 6.283, rnd() / (i + 2) ** 0.6] as const);
  const lump = (a: number, u: number) =>
    waves.reduce((s, [k, p, w]) => s + Math.sin(a * k + p + u * 2.1) * w, 0) / 2.2;
  const pos: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  RIM.forEach(([r, h], i) => {
    for (let k = 0; k <= n; k++) {
      const a = ((k % n) / n) * Math.PI * 2;
      const v = lump(a, i * 0.7);
      const out = radius * r * (1 + 0.16 * v);
      pos.push(
        vent[0] + Math.cos(a) * out,
        vent[1] + height * h * (1 + 0.26 * lump(a, i * 0.7 + 9)),
        vent[2] + Math.sin(a) * out,
      );
      // Grey-white on top, warmer where water keeps running down, dark in the throat.
      const stain = warm * Math.max(0, 0.75 - h * 0.6 + 0.5 * v);
      const deep = i > 5 ? 0.35 : i > 4 ? 0.7 : 1;
      const grain = 0.94 + 0.12 * rnd();
      color.push(
        ...[0.6 - 0.02 * stain, 0.56 - 0.19 * stain, 0.52 - 0.32 * stain].map((c) => c * deep * grain),
      );
      if (i && k < n) {
        const o = i * (n + 1) + k;
        index.push(o, o - n - 1, o + 1, o + 1, o - n - 1, o - n);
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

export class GeyserGround {
  readonly group = new THREE.Group();
  /** Metres from the vent down to where its water lands. */
  readonly drop: number;
  private readonly film: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly runs: THREE.DataTexture;
  private readonly u = {
    uSoak: { value: 0 },
    uWet: { value: 0 },
    uNow: { value: 0 },
    uPour: { value: 0 },
    uLand: { value: new THREE.Vector4() },
  };
  private readonly owned: { dispose(): void }[] = [];

  /** `foot`: the vent at the height of the ground. `lean`: metres out for each metre up. */
  constructor(
    hole: Hole,
    d: GeyserDef,
    foot: V3,
    cone: Cone | undefined,
    lean: readonly [number, number],
    rnd: () => number,
  ) {
    const g = hole.ground;
    const slant = Math.hypot(...lean);
    // The middle of the water comes down here.
    const v = launchSpeed(d.height * 0.7, DRAG.rain);
    const far = ((slant / 2) * v * (1 - Math.exp(-DRAG.rain * flight(v, DRAG.rain, 2)))) / DRAG.rain;
    const land: [number, number] = slant
      ? [foot[0] + (lean[0] / slant) * far, foot[2] + (lean[1] / slant) * far]
      : [foot[0], foot[2]];
    this.drop = Math.max(0, foot[1] - g.height(...land));
    if (slant) this.u.uLand.value.set(...land, 1 / (0.34 * d.height), 1 / (0.2 * d.height));

    const size = Math.max(THREE.MathUtils.clamp(d.height * 1.3, 7, 64), slant && 2 * (far + d.height * 0.5));
    const cells = 40;
    const patch = new THREE.PlaneGeometry(size, size, cells, cells).rotateX(-Math.PI / 2);
    const pos = patch.getAttribute('position') as THREE.BufferAttribute;
    const uv = patch.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      uv.setXY(i, x / size + 0.5, z / size + 0.5);
      pos.setXYZ(i, foot[0] + x, g.height(foot[0] + x, foot[2] + z) + 0.015, foot[2] + z);
    }
    this.runs = runoff(hole, foot, size, rnd);
    const shape = {
      uVent: { value: new THREE.Vector3(...foot) },
      uRuns: { value: this.runs },
    };
    const lay = (
      fragmentShader: string,
      u: Record<string, THREE.IUniform>,
      src: THREE.BlendingSrcFactor,
      dst: THREE.BlendingDstFactor,
      order: number,
    ) => {
      const m = new THREE.ShaderMaterial({
        vertexShader: WET_VERT,
        fragmentShader,
        uniforms: { ...shared, ...shape, ...u },
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: src,
        blendDst: dst,
      });
      const mesh = new THREE.Mesh(patch, m);
      mesh.renderOrder = order;
      this.owned.push(m);
      this.group.add(mesh);
      return mesh;
    };
    patch.computeBoundingSphere();
    this.owned.push(patch, this.runs);
    if (cone) {
      lay(SINTER_FRAG, {}, THREE.DstColorFactor, THREE.SrcColorFactor, 19);
      const m = attach(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96 }));
      const mesh = new THREE.Mesh(rim(foot, cone, rnd), m);
      mesh.castShadow = mesh.receiveShadow = true;
      this.owned.push(m, mesh.geometry);
      this.group.add(mesh);
    }
    this.film = lay(WET_FRAG, this.u, THREE.OneFactor, THREE.OneMinusSrcAlphaFactor, 20);
    this.film.visible = false;
  }

  /** As wet as after a long eruption, `far` 0-1 down its channels. */
  soak(far: number): void {
    this.u.uSoak.value = far;
    this.u.uWet.value = 1;
  }

  update(pouring: number, dt: number): void {
    const { uSoak, uWet, uNow, uPour } = this.u;
    const on = pouring > 0.05;
    uSoak.value = on
      ? Math.min(1, uSoak.value + dt * 0.045 * (0.4 + pouring))
      : uSoak.value * Math.exp(-dt / 600);
    uWet.value += ((on ? 1 : 0) - uWet.value) * (1 - Math.exp(-dt / (on ? 1.5 : 90)));
    // The last drops are in the air for some seconds.
    uPour.value += (pouring - uPour.value) * (1 - Math.exp(-dt / 2));
    uNow.value += dt;
    this.film.visible = uWet.value > 0.02;
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
  }
}
