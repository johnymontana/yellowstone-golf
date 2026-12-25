import * as THREE from 'three';
import { loadBy } from '../course/files.ts';
import type { GeyserDef } from '../course/types.ts';
import type { V3 } from '../physics/types.ts';
import { cloudRadius, DRAG, flight, G, jet, launchSpeed, riseTime, type Jet, wander } from './geyser-jets.ts';
import { GeyserGround } from './geyser-ground.ts';
import type { Tier } from './quality.ts';
import { COMMON_GLSL, shared } from './shared.ts';
import { Vapor, Volume, coldness } from './steam.ts';
import type { GeyserActor, World } from './types.ts';

function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const WATER_LIGHT = /* glsl */ `
/** Light on white, broken water. \`lit\`: how much of the light from the sun's side gets through to here. */
vec3 whitewater(vec3 rd, float lit, float dense, float vis) {
  float mu = dot(rd, uSunDir);
  vec3 sun = mix(uSunColor, dot(uSunColor, vec3(0.3, 0.5, 0.2)) * vec3(0.98, 1.0, 1.05), 0.95) * vis;
  // Seen against the sun, thin edges blaze and the thick core turns grey.
  float glow = pow(max(mu, 0.0), 5.0) * (1.0 - dense) * (1.0 - dense) * 0.6;
  vec3 sky = textureLod(uSkyMap, vec2(0.5, 0.86), 6.0).rgb;
  return sun * ((mu < 0.0 ? 0.36 - 0.3 * mu : 0.36) * lit + glow) + sky * (0.95 - 0.4 * dense);
}
/** Primary rainbow: 42 degrees around the point opposite the sun, red outside. */
vec3 rainbow(vec3 rd) {
  float a = degrees(acos(clamp(dot(rd, -uSunDir), -1.0, 1.0)));
  vec3 d = (a - vec3(42.1, 41.3, 40.5)) / vec3(0.75, 0.7, 0.7);
  return exp(-d * d) + 0.12 * smoothstep(41.5, 38.0, a);
}
`;

const JET_VERT = /* glsl */ `
attribute vec4 aFrom; // start, relative to the vent; time of birth
attribute vec4 aGo;   // velocity; life
attribute vec4 aLook; // width, widening per second, tile, seed
uniform float uNow;
uniform vec3 uVent;
uniform vec3 uWind;
uniform float uSpan;  // width of the column, for its own shadow
uniform float uDrift; // how thick the drifting spray is
uniform vec2 uLean;    // metres out for each metre up
varying vec2 vUv;
varying vec3 vRay;
varying vec4 vFade;   // alpha, erosion, own shadow, sun from the right (1) or left (0)
varying vec4 vMore;   // 1 in the thick of the column as seen from here; height; tone; share of loose drops
void main() {
  float t = uNow - aFrom.w, k = t / aGo.w;
  if (t < 0.0 || k > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  bool rain = aLook.z > 7.5, spray = aLook.z > 3.5;
  float kd = rain ? ${DRAG.rain} : spray ? ${DRAG.spray} : ${DRAG.slug};
  vec3 g = vec3(0.0, -${G}, 0.0), w = vec3(uWind.x, 0.0, uWind.z) * (rain ? 0.6 : spray ? 0.9 : 0.35);
  float e = (1.0 - exp(-kd * t)) / kd;
  vec3 end = g / kd + w;
  vec3 p = aFrom.xyz + (aGo.xyz - end) * e + end * t;
  vec3 v = (aGo.xyz - end) * exp(-kd * t) + end;
  float speed = length(v);
  vec3 c = uVent + p;
  vec3 toCam = normalize(cameraPosition - c);
  // The fast drops of a gout run ahead of the slow ones: it is drawn out away from the vent, also where it stalls.
  // Loose spray turns over and trails upward as it falls.
  vec3 along = spray ? normalize(v + vec3(0.0, sign(v.y) * 0.5, 0.0))
    : normalize(1.8 * normalize(p + vec3(0.0, 0.5, 0.0)) + vec3(v.x * 0.25, max(v.y, 0.0), v.z * 0.25) / (speed + 1.0));
  vec3 right = normalize(cross(along, toCam));
  along = normalize(cross(toCam, right));
  float width = aLook.x * (1.0 + aLook.y * t);
  float len = width * (rain ? mix(1.4, 3.6, smoothstep(2.0, 14.0, speed)) : aLook.z > 5.5 ? 1.5 : spray ? mix(1.8, 3.0, smoothstep(2.0, 18.0, speed)) : mix(4.4, 8.0, smoothstep(3.0, 26.0, speed)));
  float flip = step(0.5, fract(aLook.w * 7.31)) * 2.0 - 1.0;
  vec3 at = c + right * position.x * width * 2.0 + along * position.y * len * 2.0;
  vec2 tile = vec2(mod(aLook.z, 4.0), spray ? 0.0 : 1.0);
  vUv = (tile + vec2(position.x * flip + 0.5, position.y + 0.5)) * vec2(0.25, 0.5);
  vRay = at - cameraPosition;
  float fade = spray ? smoothstep(0.0, 0.22, k) * (1.0 - smoothstep(0.45, 1.0, k)) * uDrift : smoothstep(0.0, 0.03, k) * (1.0 - smoothstep(0.62, 1.0, k));
  // Falling water is seen only once it has come loose from the column, and it reaches the ground.
  if (rain) fade = smoothstep(1.0, -5.0, v.y) * (1.0 - smoothstep(0.93, 1.0, k)) * 0.75;
  // Everything about the column is measured from its own axis.
  p.xz -= uLean * p.y;
  float side = dot(p.xz, normalize(uSunDir.xz + 1e-4)) / (uSpan * (0.35 + 0.05 * p.y / max(uSpan, 0.1)) + 0.2);
  float lat = dot(p.xz, normalize(vec2(-toCam.z, toCam.x))) / (uSpan * (0.18 + 0.2 * smoothstep(0.0, uSpan * 5.0, p.y)));
  // Darker threads of clear water run up between the white ones.
  float tone = spray ? 0.94 + 0.12 * fract(aLook.w * 13.7) : mix(1.08, 0.74, pow(fract(aLook.w * 13.7), 1.6));
  vMore = vec4(exp(-lat * lat) * (spray ? 0.75 : 1.0), at.y - uVent.y, tone, spray ? 1.0 : 0.0);
  vFade = vec4(fade, rain ? 0.18 : spray ? 0.0 : smoothstep(0.25, 1.0, k) * 0.62, 0.5 + 0.5 * clamp(side, -1.0, 1.0), 0.5 + 0.5 * flip * dot(right, uSunDir));
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
}`;

const JET_FRAG = /* glsl */ `
uniform sampler2D uSpray;
uniform vec3 uVent;
uniform float uDrop; // metres from the vent down to where the drops land
uniform float uVeil; // less than 1 when its own steam stands in front
varying vec2 vUv;
varying vec3 vRay;
varying vec4 vFade;
varying vec4 vMore;
${COMMON_GLSL}
${WATER_LIGHT}
void main() {
  vec3 t = texture2D(uSpray, vUv).rgb;
  // Toward the top a gout comes apart into drops, or its worn core would stand there like a splinter of glass.
  float loose = smoothstep(0.05, 0.55, vFade.y) * (1.0 - vMore.w);
  if (loose > 0.0) {
    vec2 g = vUv * vec2(9.0, 5.0) + vMore.z * 17.0, d = vec2(0.6, 0.12) + 0.26 * abs(fract(g) * 2.0 - 1.0) * vec2(0.55, 1.0);
    vec2 px = dFdx(vUv) * vec2(1.3, 2.6), py = dFdy(vUv) * vec2(1.3, 2.6);
    t.r *= mix(1.0, 0.25 + 1.5 * textureGrad(uSpray, d, px, py).r, loose);
  }
  float a = clamp((t.r - vFade.y) / (1.0 - vFade.y * 0.6), 0.0, 1.0) * vFade.x * uVeil * smoothstep(0.0, 0.35, vMore.y + 0.1 + uDrop * vMore.w);
  if (a < 0.004) discard;
  vec3 rd = normalize(vRay);
  float mu = dot(rd, uSunDir);
  float side = mix(t.g, t.b, vFade.w);
  // Sun from behind the camera lights all of it, from the side half, from beyond only what is thin.
  float dense = clamp(vMore.x * 0.75 + t.r * 0.45, 0.0, 1.0);
  float lit = mix(side, mu < 0.0 ? 1.0 : 1.0 - 0.72 * dense, mu * mu) * mix(0.42, 1.0, vFade.z) * vMore.z;
  // Grain of the water itself, or a thick column reads as paint.
  lit *= 0.7 + 0.4 * smoothstep(0.15, 0.95, t.r);
  float vis = mix(bakedLight(uVent.xz).r, 1.0, smoothstep(2.0, 20.0, vMore.y));
  // Only drops make a bow, and it shows best where they hang loose.
  vec3 c = whitewater(rd, lit, dense, vis) * 1.12 + rainbow(rd) * uSunColor * mix(0.03, 0.2, vMore.w) * vis * (1.0 - 0.6 * t.r);
  gl_FragColor = vec4(aerial(c, vRay) * a, a);
}`;

/** The cloud a geyser makes: released along the whole jet, carried off by the wind, rising and thinning. */
const PLUME = /* glsl */ `
uniform vec4 uJet;          // vent elevation, full height, wind speed, coldness
uniform vec4 uPlume;       // radius at the vent, how fast it spreads; lean of the jet along and across the wind
uniform highp sampler2D uPast; // how high the water stood, by time
uniform float uHead;        // seconds since the start, in texels of uPast
uniform float uClock;
uniform float uJetNow;      // how high it throws now, of its full height
const float SLOT = 0.75;
#define BILLOW clamp(uJet.y * 0.055, 0.8, 3.0)
// So deep a cloud is lit through and through.
#define THROUGH vec3(0.7, 0.16, 0.12)
// The lens follows a ball right through it: what is near is a veil, and the ground and the ball stay in sight.
#define LENS(t) smoothstep(5.0, 42.0, t)
#define VEIL(t) mix(0.5, 1.0, smoothstep(22.0, 75.0, t))
/** A jet that leans is an arch: \`p\` from halfway between its rising and its falling side at height \`h\`, which stand \`open\` metres off. */
vec3 fromJet(vec3 p, float h, out vec2 open) {
  vec3 q = toFrame(p - vec3(uFrame.x, 0.0, uFrame.y));
  float apart = sqrt(1.0 - clamp(h / uJet.y, 0.0, 1.0));
  open = abs(uPlume.zw) * uJet.y * 0.6 * apart;
  q.xz -= uPlume.zw * uJet.y * (1.0 - 0.35 * apart);
  return q;
}
float vapor(vec3 p, float lod, bool fine, out float h) {
  float y = p.y - uJet.x;
  h = y;
  float H = uJet.y;
  vec2 open;
  vec3 q = fromJet(p, y, open);
  float W = uJet.z * (0.6 + 0.4 * smoothstep(0.0, H * 0.5, y));
  float age = max(q.x, 0.0) / W;
  // Air mixes as it travels: the first and the last steam of an eruption end in a ragged slope, not in a wall.
  float stir = age * (1.0 + 0.10 * sin(y * 0.23 + q.z * 0.31) + 0.08 * sin(q.z * 0.17 - y * 0.41 + 2.0));
  float past = textureLod(uPast, vec2((uHead - stir / SLOT) / 64.0, 0.5), clamp(log2(0.8 + age * 0.35), 0.0, 3.0)).r * smoothstep(47.0, 34.0, age);
  if (past < 0.01) return 0.0;
  float r0 = uPlume.x;
  float R = r0 + pow(age, 0.9) * (0.12 + 0.032 * H) * uPlume.y;
  float lift = (0.8 + 0.1 * H) * (1.0 - exp(-age / 4.0)) + (0.45 + 0.018 * H) * age;
  float top = past * H * mix(0.85, 1.05, smoothstep(0.0, 3.5, age)) + lift + R * 0.4, low = lift * 0.6 * smoothstep(2.0, 16.0, age);
  // It swells as it climbs, or it would stand there like a tower.
  float wide = R * (0.7 + 0.45 * clamp(y / (past * H + 1.0), 0.0, 1.3)) + open.y, back = r0 + open.x;
  float g = exp(-(q.z * q.z) / (wide * wide)) * (q.x < 0.0 ? exp(-(q.x * q.x) / (back * back)) : 1.0);
  g *= smoothstep(low - R * 0.6, low + R * 0.5, y) * smoothstep(top, top - max(past * H * 0.5, R), y);
  // Hot water gives off its steam as it breaks up: the windward edge of the jet stands clear of its own cloud.
  g *= 0.08 + 0.92 * smoothstep(-r0 * 0.4 - open.x, r0 * 1.5, q.x);
  g *= smoothstep(0.0, 0.3, past) * mix(1.0, 1.5, smoothstep(0.0, 5.0, age)) * exp(-age / (min(4.0 + 0.3 * H, 13.0) + min(H * 0.35, 11.0) * uJet.w));
  // Some of it falls with the water and lies round the foot.
  float foot = length(q.xz - vec2(0.05 * H, 0.0)) / (0.05 * H + r0 * 2.0);
  g = max(g, 0.62 * past * exp(-foot * foot - pow(y / (0.05 * H + 1.0), 2.0)));
  if (g < 0.015) return 0.0;
  // The pattern rides with the air it was born in.
  vec3 m = vec3(q.x - uJet.z * 0.9 * uClock, y - lift * 0.8 - 2.6 * uClock, q.z);
  // Askew to the wind, or the same billow would come by again and again.
  m = mat3(0.78, -0.3, -0.55, 0.37, 0.93, 0.0, 0.5, 0.2, 0.81) * m;
  float size = 3.5 + H * 0.42;
  float n = puff(m / size, max(lod + log2(64.0 / size), 0.0)).r;
  float d = clamp((n * 1.1 - 1.02 + g * 1.35) / 0.5, 0.0, 1.0);
  if (fine && d > 0.0) {
    float s2 = size * 0.36;
    vec2 f = puff((m + vec3(0.0, -1.2 * uClock, 0.7 * uClock)) / s2 + n * 0.2, max(lod + log2(64.0 / s2), 0.0));
    d = clamp(d - (1.0 - mix(f.g, f.r, 0.5)) * 0.8 * (1.0 - d * 0.75), 0.0, 1.0);
  }
  // In warm air it is gone sooner, and trees show through.
  return d * d * (0.45 + 0.5 * uJet.w) * (3.2 / (r0 + 1.5)) * min(1.0, 0.15 + H * 0.034) * pow(r0 / R, 0.7) * (0.22 + 0.78 * smoothstep(0.1 * H, 0.6 * H, y + age * 2.0)) * smoothstep(-0.2, 1.0, y);
}
void shade(vec3 p, float h, out float sun, out vec3 bounce) {
  vec2 l = bakedLight(p.xz).rg;
  // With the sun behind the viewer a deep cloud throws back nearly all it gets.
  float back = smoothstep(0.3, -0.6, dot(normalize(p - cameraPosition), uSunDir));
  sun = mix(l.r, 1.0, smoothstep(2.0, 20.0, h)) * mix(1.3, 1.6, back);
#if SUN_TAPS > 1
  // So large a cloud shades itself: one side blazes, folds and the far side go blue.
  float hh;
  sun *= exp(-vapor(p + uSunDir * (5.0 + uJet.y * 0.3), 3.0, false, hh) * (4.0 + uJet.y * 0.22));
#endif
  // The water itself stands between the sun and the steam behind it, which goes grey: against it the jet shines.
  vec2 open;
  vec3 q = fromJet(p, h, open), s = toFrame(uSunDir);
  float flat2 = max(length(s.xz), 0.05), to = -dot(q.xz, s.xz) / flat2, up = (h + to * s.y / flat2) / uJet.y;
  float off = abs(q.x * s.z - q.z * s.x) / flat2 / (0.5 + 0.13 * uJet.y * max(1.05 - up, 0.1));
  sun *= 1.0 - 0.4 * smoothstep(1.5, 0.4, off) * smoothstep(-0.5, 1.5, to) * smoothstep(1.05, 0.8, up) * smoothstep(0.1, 0.5, uJetNow);
  bounce = vec3(0.5, 0.47, 0.42) * (uSunColor * max(uSunDir.y, 0.0) * 0.318 * l.r) * exp(-max(h, 0.0) / 14.0);
}`;

/** Share of the full count of water sprites. */
const WATER: Record<Tier, number> = { low: 0.4, medium: 0.7, high: 1 };
const SLOT = 0.75;

const KINDS = ['slug', 'burst', 'veil', 'rain'] as const;

class Geyser {
  readonly group = new THREE.Group();
  power = 0;
  preplay = false;
  private readonly def: GeyserDef;
  private readonly vent: V3;
  private readonly look: Jet;
  private readonly rnd: () => number;
  private readonly density: number;
  private readonly cap: number;
  private readonly attrs: THREE.InstancedBufferAttribute[];
  private readonly jet: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly ground: GeyserGround;
  /** Metres its water falls below the vent. */
  private readonly drop: number;
  private readonly plume: Volume;
  private readonly vapor: Vapor;
  private readonly past: THREE.DataTexture;
  private readonly jetU: { uNow: { value: number }; uVeil: { value: number } };
  private readonly plumeU = {
    uJet: { value: new THREE.Vector4() },
    uPlume: { value: new THREE.Vector4() },
    uHead: { value: 0 },
    uClock: { value: 0 },
    uJetNow: { value: 0 },
  };
  private readonly min = new THREE.Vector3();
  private readonly max = new THREE.Vector3();
  private readonly cold: number;
  /** Metres out for each metre up, along x and z. */
  private readonly lean: readonly [number, number];
  private now = 0;
  private level = 0;
  /** Sprites owed by each emitter, fractions carried over. */
  private due = [0, 0, 0, 0];
  private next = 0;
  private last = -1e9;
  private burst = { start: -10, span: 1, power: 0, x: 0, z: 0 };
  /** Water leaves in shots: for a moment much of it takes the same way and gets equally far. */
  private readonly shots = [0, 1, 2].map(() => ({ until: -1e9, x: 0, z: 0, share: 1 }));
  private slot = -1;

  constructor(w: World, v: Vapor, d: GeyserDef, spray: THREE.Texture) {
    const hole = w.hole!;
    this.def = d;
    this.vapor = v;
    this.look = jet(d.id, d.height, d.style === 'fountain');
    const foot: V3 = [d.at[0], hole.ground.height(d.at[0], d.at[1]), d.at[1]];
    // Out of the throat of its cone, if it has one.
    this.vent = [foot[0], foot[1] + (this.look.cone?.[1] ?? 0) * 0.6, foot[2]];
    const { mouth, gout, swell, spray: thick, steam, spread } = this.look;
    this.plumeU.uPlume.value.set(steam, spread, 0, 0);
    const [az, out] = d.lean ? [d.lean.az, d.lean.deg].map((q) => (q * Math.PI) / 180) : [0, 0];
    this.lean = [Math.sin(az!) * Math.tan(out!), -Math.cos(az!) * Math.tan(out!)];
    this.cold = coldness(hole);
    this.density = WATER[w.quality.tier];
    // Room for all that is in the air at once.
    const air = this.look.rate.reduce((a, r, i) => a + r * (3 + i), 0);
    this.cap = Math.round(
      Math.max(1150, air * 1.1) * this.density * THREE.MathUtils.clamp(d.height / 50, 1, 1.8),
    );
    let seed = 7;
    for (const c of d.id) seed = (seed * 31 + c.charCodeAt(0)) | 0;
    this.rnd = random(seed);
    this.ground = new GeyserGround(hole, d, foot, this.look.cone, this.lean, this.rnd);
    this.drop = this.vent[1] - foot[1] + this.ground.drop;

    const g = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(1, 1);
    g.setAttribute('position', quad.getAttribute('position'));
    g.setIndex(quad.getIndex());
    this.attrs = ['aFrom', 'aGo', 'aLook'].map((name) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    });
    for (let i = 0; i < this.cap; i++) this.attrs[0]!.setW(i, -1e6);
    g.instanceCount = this.cap;
    const vent = { value: new THREE.Vector3(...this.vent) };
    const jetU = {
      uNow: { value: 0 },
      uVent: vent,
      uDrop: { value: this.drop },
      uSpan: { value: 2 * (mouth + gout * (1 + swell)) },
      uDrift: { value: thick },
      uLean: { value: new THREE.Vector2(...this.lean) },
      uSpray: { value: spray },
      uVeil: { value: 1 },
    };
    this.jetU = jetU;
    this.jet = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        vertexShader: JET_VERT.replace('varying vec2 vUv;', 'uniform vec3 uSunDir;\nvarying vec2 vUv;'),
        fragmentShader: JET_FRAG,
        uniforms: { ...shared, ...jetU },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      }),
    );
    this.jet.frustumCulled = false;
    this.jet.renderOrder = 41;
    this.jet.visible = false;

    const still = new Uint16Array(64).fill(THREE.DataUtils.toHalfFloat(this.look.idle));
    this.past = new THREE.DataTexture(still, 64, 1, THREE.RedFormat, THREE.HalfFloatType);
    this.past.wrapS = THREE.RepeatWrapping;
    this.past.minFilter = THREE.LinearMipmapLinearFilter;
    this.past.magFilter = THREE.LinearFilter;
    this.past.generateMipmaps = true;
    this.past.needsUpdate = true;
    this.plume = new Volume(v, PLUME, { ...this.plumeU, uPast: { value: this.past } }, 1);
    this.plume.mesh.visible = false;
    v.add(this.plume);
    this.group.add(this.ground.group, this.jet);
  }

  /** How high the vent throws at this moment, as a share of the full height: surges, or separate bursts. */
  private throwing(): number {
    const t = this.now;
    if (this.level < 0.02) {
      if (!this.preplay) return 0;
      // Splashes that come and go while the plumbing fills.
      this.pulse(1.4, 5, Math.min(0.5, this.look.splash / this.def.height), 0.45);
      const b = this.burst;
      const k = (t - b.start) / b.span;
      return k > 0 && k < 1 ? b.power * (1 - k) : 0;
    }
    if (this.look.bursts) {
      this.pulse(0.7, 2.1, 1, 0.55);
      const b = this.burst;
      const k = (t - b.start) / b.span;
      return this.level * (0.26 + 0.74 * b.power * (k > 0 && k < 1 ? 1 - k * k : 0));
    }
    const s =
      Math.sin(t * 2.3) * 0.4 +
      Math.sin(t * 6.1 + 1.7) * 0.45 +
      Math.sin(t * 13.7) * 0.25 +
      Math.sin(t * 0.63 + 0.4) * 0.3;
    return this.level * (1 + this.look.surge * (s - 0.25));
  }

  private pulse(gapMin: number, gapMax: number, power: number, low: number): void {
    const b = this.burst;
    if (this.now < b.start + b.span) return;
    b.span = 0.35 + this.rnd() * 0.5;
    b.start = this.now + (b.power ? gapMin + this.rnd() * (gapMax - gapMin) : 0) - b.span * 0.5;
    b.power = power * (low + (1 - low) * this.rnd());
    const a = this.rnd() * 6.283;
    const lean = this.rnd() * 0.09;
    b.x = Math.cos(a) * lean;
    b.z = Math.sin(a) * lean;
  }

  private emit(kind: (typeof KINDS)[number], reach: number, t: number): void {
    const { rnd, look } = this;
    const h = Math.max(0.5, reach * this.def.height);
    const slug = kind === 'slug';
    const rain = kind === 'rain';
    const k = slug ? DRAG.slug : rain ? DRAG.rain : DRAG.spray;
    const gauss = () => (rnd() + rnd() + rnd() - 1.5) * 1.15;
    const shot = slug && rnd() < 0.75 ? this.shots[Math.floor(rnd() * 3)]! : null;
    // How high this one gets, of the height the vent throws to now.
    const share = shot
      ? shot.share * (1 - 0.1 * rnd())
      : slug
        ? 1 - look.taper * rnd() ** 1.2
        : (rain ? 0.4 : 0.35) + 0.5 * rnd();
    const stray = look.fan * wander(share) * (slug ? 1 : rain ? 1.05 : 1.25);
    const v0 = launchSpeed(h * share, k);
    const pool = look.mouth * (slug ? 1 : 1.3);
    const burst = look.bursts ? 1 : 0;
    const [ax, az] = shot ? [shot.x + gauss() * 0.3, shot.z + gauss() * 0.3] : [gauss(), gauss()];
    // Water that is to be `lean` out at the top of its flight leaves at half that slant.
    const vx = v0 * (ax * stray + this.burst.x * burst + this.lean[0] / 2);
    const vz = v0 * (az * stray + this.burst.z * burst + this.lean[1] / 2);
    const up = riseTime(v0, k);
    const life = rain ? flight(v0, k, 1 + this.drop) : up * (slug ? 1.35 : kind === 'burst' ? 1.5 : 1.8);
    const width =
      look.gout *
      (0.45 + 0.55 * Math.min(1, reach)) *
      (slug ? (1 - 0.55 * share) * (0.8 + 0.6 * rnd()) : rain ? 0.8 + 0.8 * rnd() : 0.6 + 0.7 * rnd());
    const grow = (look.swell * (slug ? 1 : rain ? 0.7 : 1.2)) / Math.max(0.6, up);
    const i = this.next;
    this.next = (this.next + 1) % this.cap;
    this.attrs[0]!.setXYZW(i, gauss() * pool, 0, gauss() * pool, t);
    this.attrs[1]!.setXYZW(i, vx, v0, vz, life);
    this.attrs[2]!.setXYZW(
      i,
      width,
      grow,
      slug
        ? Math.floor(rnd() * 4)
        : kind === 'burst'
          ? 4 + Math.floor(rnd() * 2)
          : 6 + Math.floor(rnd() * 2) + (rain ? 4 : 0),
      rnd(),
    );
    this.last = Math.max(this.last, t + life);
  }

  /** Let go what the vent throws in `dt` seconds. How high it throws, and how many sprites that made. */
  private pour(dt: number): [reach: number, made: number] {
    const reach = this.throwing();
    let made = 0;
    if (reach > 0.005) {
      for (const s of this.shots) {
        if (this.now < s.until) continue;
        const r = () => (this.rnd() + this.rnd() + this.rnd() - 1.5) * 1.15;
        s.until = this.now + 0.15 + 0.5 * this.rnd();
        s.x = r();
        s.z = r();
        s.share = 1 - this.look.taper * this.rnd() ** 1.2;
      }
      const rate = this.look.rate.map(
        (r) => r * this.density * (this.look.bursts ? 0.5 + reach / Math.max(this.level, 0.2) : 1),
      );
      KINDS.forEach((kind, k) => {
        this.due[k]! += rate[k]! * dt;
        while (this.due[k]! >= 1) {
          this.due[k]!--;
          this.emit(kind, reach, this.now - this.rnd() * dt);
          made++;
        }
      });
    }
    return [reach, made];
  }

  /** The clock has jumped: an eruption is found as if it had been watched all along, or gone without a trace. */
  private catchUp(): void {
    if (Math.abs(this.power - this.level) < 0.5 || (this.power > 0 && this.power < this.level)) return;
    const now = this.now;
    this.level = this.power;
    this.burst.start = -1e9;
    for (const s of this.shots) s.until = -1e9;
    this.last = -1e9;
    if (this.power) {
      // Longer than any drop is in the air.
      for (this.now = now - 9; this.now < now; this.now += 0.1) this.pour(0.1);
      this.now = now;
      this.ground.soak(0.8);
    }
    (this.past.image.data as Uint16Array).fill(
      THREE.DataUtils.toHalfFloat(Math.max(this.level * 0.9, this.look.idle)),
    );
  }

  update(dt: number, w: World): void {
    this.now += dt;
    const from = this.next;
    this.catchUp();
    const jumped = from !== this.next;
    const want = this.power;
    this.level += (want - this.level) * (1 - Math.exp(-dt / (want > this.level ? 0.5 : 0.9)));
    if (want === 0 && this.level < 0.004) this.level = 0;
    const [reach, made] = this.pour(dt);
    if (made) {
      for (const a of this.attrs) {
        // Ranges add up until the next draw, which clears them: several steps may pass between two draws.
        const all = jumped || from + made > this.cap || a.updateRanges.length > 60;
        if (all) a.clearUpdateRanges();
        a.addUpdateRange(all ? 0 : from * 4, all ? this.cap * 4 : made * 4);
        a.needsUpdate = true;
      }
    }
    this.jetU.uNow.value = this.now;
    this.plumeU.uJetNow.value = reach;
    this.jet.visible = this.now < this.last;

    // Memory of the last 48 seconds: the cloud downwind is the eruption as it was.
    const head = this.now / SLOT;
    const slot = Math.floor(head) % 64;
    const px = this.past.image.data as Uint16Array;
    const height = THREE.DataUtils.toHalfFloat(Math.max(reach, this.level * 0.85, this.look.idle));
    if (slot !== this.slot) px[(slot + 2) % 64] = 0;
    this.slot = slot;
    px[slot] = height;
    px[(slot + 1) % 64] = height;
    this.past.needsUpdate = true;
    this.cloud(w, head);

    this.ground.update(Math.min(1, reach * 3), dt);
  }

  /** Height of the standing column now, for the shade it throws. */
  get stands(): number {
    return this.level * this.def.height;
  }

  /** Tell the ground, the trees and all else of this column's shade. */
  shade(): void {
    const wind = shared.uWind.value;
    shared.uSteamAt.value.set(
      this.vent[0],
      this.vent[2],
      this.stands * 1.25,
      Math.min(0.72, this.level * 1.2),
    );
    shared.uSteamBy.value.set(this.lean[0] + wind.x * 0.2, this.lean[1] + wind.z * 0.2, this.look.steam + 1);
  }

  private cloud(w: World, head: number): void {
    const wind = shared.uWind.value;
    const speed = Math.max(0.9, Math.hypot(wind.x, wind.z));
    const px = this.past.image.data as Uint16Array;
    // Oldest and newest steam still in the air bound the box.
    let old = -1;
    let young = 64;
    let tall = 0;
    for (let a = 0; a < 62; a++) {
      const p = THREE.DataUtils.fromHalfFloat(px[(((Math.floor(head) - a) % 64) + 64) % 64]!);
      if (p < 0.01) continue;
      old = Math.max(old, a);
      young = Math.min(young, a);
      tall = Math.max(tall, p);
    }
    const v = this.plume;
    v.begin();
    const H = this.def.height;
    const [x, y, z] = this.vent;
    const far = Math.hypot(w.camera.position.x - x, w.camera.position.z - z);
    if (old >= 0) {
      const age = Math.min(47, (old + 1.5) * SLOT);
      const r0 = this.look.steam;
      const R = cloudRadius(age, this.look, H);
      const start = Math.max(0, young - 1.5) * SLOT * speed * 0.6;
      const base = H * 0.1 + r0 * 3;
      this.min.set(young < 2 ? -base : start, y - 1, -Math.max(R * 1.9, base));
      this.max.set(
        speed * age,
        y + tall * H + 0.8 + 0.1 * H + (0.45 + 0.018 * H) * age + R * 0.4,
        Math.max(R * 1.9, base),
      );
      const [wx, wz] = [wind.x / Math.hypot(wind.x, wind.z) || 1, wind.z / Math.hypot(wind.x, wind.z) || 0];
      v.frame.value.set(x, z, wx, wz);
      const [along, over] = [this.lean[0] * wx + this.lean[1] * wz, this.lean[1] * wx - this.lean[0] * wz];
      const plume = this.plumeU.uPlume.value;
      plume.z = along;
      plume.w = over;
      this.min.x += Math.min(0, along * H) - Math.abs(along) * H * 0.6;
      this.max.x += Math.max(0, along * H) + Math.abs(along) * H * 0.6;
      this.min.z += Math.min(0, over * H) - Math.abs(over) * H * 0.6;
      this.max.z += Math.max(0, over * H) + Math.abs(over) * H * 0.6;
      const m = this.vapor.march;
      v.push(
        this.min,
        this.max,
        Math.round(THREE.MathUtils.lerp(m.near * 2.4, m.near * 1.4, Math.min(1, far / 500))),
      );
      this.plumeU.uJet.value.set(y, H, speed, this.cold);
      this.plumeU.uHead.value = head;
      this.plumeU.uClock.value = this.now;
      // Water stands at the upwind edge of its own cloud: only from downwind is it seen through steam.
      const c = w.camera.position;
      const down = ((c.x - x) * wind.x + (c.z - z) * wind.z) / (far * Math.hypot(wind.x, wind.z) + 1e-3);
      this.jetU.uVeil.value =
        1 - (0.5 + 0.3 * THREE.MathUtils.smoothstep(H, 30, 80)) * THREE.MathUtils.smoothstep(down, 0.2, 0.95);
    }
    v.end(far);
  }

  dispose(): void {
    this.vapor.remove(this.plume);
    this.past.dispose();
    this.jet.geometry.dispose();
    this.jet.material.dispose();
    this.ground.dispose();
  }
}

/** Every geyser of the hole. They stay quiet until the game's clock gives them power. */
export async function create(w: World): Promise<GeyserActor> {
  const defs = w.hole!.json.geysers ?? [];
  const [vapor, spray] = await Promise.all([Vapor.for(w), sprayTexture('jet', w.quality.anisotropy)]);
  const all = new Map(defs.map((d) => [d.id, new Geyser(w, vapor, d, spray)]));
  const object = new THREE.Group();
  for (const g of all.values()) object.add(g.group);
  return {
    object,
    setPower(id, power) {
      const g = all.get(id);
      if (g) g.power = THREE.MathUtils.clamp(power, 0, 1);
    },
    setPreplay(id, on) {
      const g = all.get(id);
      if (g) g.preplay = on;
    },
    update(dt, world) {
      let tall: Geyser | null = null;
      for (const g of all.values()) {
        g.update(dt, world);
        if (g.stands > (tall?.stands ?? 4)) tall = g;
      }
      shared.uSteamAt.value.setZ(0);
      tall?.shade();
    },
    dispose() {
      shared.uSteamAt.value.setZ(0);
      for (const g of all.values()) g.dispose();
      spray.dispose();
    },
  };
}

/** Thrown water: `jet` for geysers, in needles; `spray` for falls, in lobes. */
export async function sprayTexture(kind: 'jet' | 'spray', anisotropy: number): Promise<THREE.Texture> {
  const t = await loadBy(`textures/fx-${kind}.webp`, (url) => new THREE.TextureLoader().loadAsync(url));
  t.anisotropy = Math.min(4, anisotropy);
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
