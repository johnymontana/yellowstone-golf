import * as THREE from 'three';
import { loadBy } from '../course/files.ts';
import type { Hole } from '../course/hole.ts';
import type { GeyserDef } from '../course/types.ts';
import type { V3 } from '../physics/types.ts';
import type { Tier } from './quality.ts';
import { COMMON_GLSL, shared } from './shared.ts';
import { Vapor, Volume, coldness } from './steam.ts';
import type { GeyserActor, World } from './types.ts';

const G = 9.81;
/** Drag of the air on thrown water, per second: compact slugs, loose spray, and the big drops that fall back. */
const DRAG = { slug: 0.12, spray: 0.42, rain: 0.2 };

/** Launch speed that carries water to height `h` against linear drag `k`. */
export function launchSpeed(h: number, k: number): number {
  let lo = 0;
  let hi = 200;
  for (let i = 0; i < 24; i++) {
    const v = (lo + hi) / 2;
    if (v / k - (G / (k * k)) * Math.log(1 + (k * v) / G) < h) lo = v;
    else hi = v;
  }
  return hi;
}
/** Seconds to the top. */
export const riseTime = (v: number, k: number) => Math.log(1 + (k * v) / G) / k;

/** Seconds from the vent up and back down to `below` metres under it. */
export function flight(v: number, k: number, below = 0): number {
  const y = (t: number) => ((v + G / k) * (1 - Math.exp(-k * t)) - G * t) / k;
  let lo = riseTime(v, k);
  let hi = lo * 4 + 2;
  for (let i = 0; i < 24; i++) {
    const m = (lo + hi) / 2;
    if (y(m) > -below) lo = m;
    else hi = m;
  }
  return hi;
}

/** How a vent throws. Lengths in metres; they grow with the eruption's height where noted. */
export interface Jet {
  /** Bursts from a pool, or a steady column. */
  bursts: boolean;
  /** Sideways speed for each metre a second upward. */
  fan: number;
  /** Half width of the mouth. */
  mouth: number;
  /** Half width of one gout of water as it leaves. */
  gout: number;
  /** Times it has widened, over the first, by the top. */
  swell: number;
  /** By how much of the height the weakest gouts fall short: a straight jet, or a cone that comes to a point. */
  taper: number;
  /** Gouts of water, broken water, drifting spray and showers of falling drops, a second. */
  rate: readonly [number, number, number, number];
  /** How thick the drifting spray is, 0-1. */
  spray: number;
  /** How much the height wavers. */
  surge: number;
  /** Radius of the steam round the column, and how fast it spreads downwind: 1 as for any geyser of the height. */
  steam: number;
  spread: number;
}

/**
 * After the park's descriptions and photographs. Beehive: a cone little more than a metre high works as a nozzle,
 * a straight jet to 40-55 m. Old Faithful: a broader column in surges, 32-56 m, much steam. Castle: a wide spray from
 * a big cone, 23 m. Lion: a slim one, to 20 m. Grand: bursts from a pool, the tallest that are predicted, 60 m.
 * Steamboat: two mouths side by side, over 90 m.
 */
const JETS: Record<string, Partial<Jet>> = {
  beehive: {
    fan: 0.011,
    mouth: 0.16,
    gout: 0.34,
    swell: 2,
    rate: [120, 20, 26, 16],
    spray: 0.4,
    surge: 0.06,
    steam: 0.95,
    spread: 0.72,
  },
  'beehives-indicator': { fan: 0.03, mouth: 0.08, gout: 0.1, spray: 0.5, steam: 0.4, spread: 0.6 },
  'old-faithful': {
    fan: 0.042,
    mouth: 0.6,
    gout: 0.66,
    swell: 2.8,
    taper: 0.66,
    rate: [130, 46, 48, 84],
    spray: 0.62,
    surge: 0.3,
    steam: 1.7,
  },
  castle: { fan: 0.05, mouth: 0.6, gout: 0.42, swell: 2.6, rate: [80, 30, 44, 20], steam: 1.8 },
  lion: { fan: 0.02, mouth: 0.2, gout: 0.3, swell: 2, steam: 1 },
  steamboat: {
    fan: 0.036,
    mouth: 1.5,
    gout: 1.15,
    swell: 2.4,
    rate: [130, 50, 60, 34],
    spray: 0.7,
    steam: 4.4,
    spread: 1,
  },
  // It leans out over the river and its water comes down in it.
  riverside: {
    fan: 0.045,
    mouth: 0.35,
    gout: 0.36,
    swell: 2.6,
    rate: [95, 34, 44, 44],
    spray: 0.6,
    steam: 1.7,
  },
  grand: { fan: 0.055, mouth: 1.4, gout: 1, swell: 2.1, steam: 2.8 },
};

export function jet(id: string, height: number, fountain: boolean): Jet {
  const tall = Math.min(1.7, 0.45 + height / 60);
  const plain: Jet = fountain
    ? {
        bursts: true,
        fan: 0.07,
        mouth: 0.4 + height * 0.022,
        gout: 0.13 + height * 0.02,
        swell: 2,
        taper: 0.42,
        rate: [78 * tall, 26 * tall, 44 * tall, 18 * tall],
        spray: 0.6,
        surge: 0.17,
        steam: 0.5 + height * 0.045,
        spread: 0.9,
      }
    : {
        bursts: false,
        fan: 0.026,
        mouth: 0.12 + height * 0.006,
        gout: 0.12 + height * 0.011,
        swell: 2.2,
        taper: 0.42,
        rate: [78 * tall, 26 * tall, 40 * tall, 16 * tall],
        spray: 0.55,
        surge: 0.17,
        steam: 0.4 + height * 0.04,
        spread: 0.9,
      };
  return { ...plain, ...JETS[id] };
}

/** Radius of the cloud `age` seconds downwind. The shader of the plume does the same. */
export const cloudRadius = (age: number, j: Pick<Jet, 'steam' | 'spread'>, height: number): number =>
  j.steam + age ** 0.9 * (0.12 + 0.032 * height) * j.spread;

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
varying float vCore;  // 1 in the thick of the column as seen from here
varying float vY;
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
  // Slugs keep pointing up when they stall; loose spray turns over and trails upward as it falls.
  vec3 along = spray ? normalize(v + vec3(0.0, sign(v.y) * 0.5, 0.0)) : normalize(vec3(v.x, max(v.y, 0.0) + 3.0, v.z));
  vec3 right = normalize(cross(along, toCam));
  along = normalize(cross(toCam, right));
  float width = aLook.x * (1.0 + aLook.y * t);
  float len = width * (spray ? mix(1.1, 1.7, smoothstep(2.0, 18.0, speed)) : mix(1.5, 3.4, smoothstep(3.0, 26.0, speed)));
  float flip = step(0.5, fract(aLook.w * 7.31)) * 2.0 - 1.0;
  vec3 at = c + right * position.x * width * 2.0 + along * position.y * len * 2.0;
  vec2 tile = vec2(mod(aLook.z, 4.0), spray ? 0.0 : 1.0);
  vUv = (tile + vec2(position.x * flip + 0.5, position.y + 0.5)) * vec2(0.25, 0.5);
  vRay = at - cameraPosition;
  vY = at.y - uVent.y;
  float fade = spray ? smoothstep(0.0, 0.22, k) * (1.0 - smoothstep(0.45, 1.0, k)) * uDrift : smoothstep(0.0, 0.03, k) * (1.0 - smoothstep(0.62, 1.0, k));
  // Falling water is seen only once it has come loose from the column, and it reaches the ground.
  if (rain) fade = smoothstep(1.0, -5.0, v.y) * (1.0 - smoothstep(0.93, 1.0, k)) * 0.75;
  // Everything about the column is measured from its own axis.
  p.xz -= uLean * p.y;
  float side = dot(p.xz, normalize(uSunDir.xz + 1e-4)) / (uSpan * (0.35 + 0.05 * p.y / max(uSpan, 0.1)) + 0.2);
  float lat = dot(p.xz, normalize(vec2(-toCam.z, toCam.x))) / (uSpan * (0.18 + 0.32 * smoothstep(0.0, uSpan * 8.0, p.y)));
  vCore = exp(-lat * lat) * (spray ? 0.75 : 1.0);
  vFade = vec4(fade, rain ? 0.18 : spray ? 0.0 : smoothstep(0.35, 1.0, k) * 0.55, 0.5 + 0.5 * clamp(side, -1.0, 1.0), 0.5 + 0.5 * flip * dot(right, uSunDir));
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
}`;

const JET_FRAG = /* glsl */ `
uniform sampler2D uSpray;
uniform vec3 uVent;
uniform float uVeil; // less than 1 when its own steam stands in front
varying vec2 vUv;
varying vec3 vRay;
varying vec4 vFade;
varying float vCore;
varying float vY;
${COMMON_GLSL}
${WATER_LIGHT}
void main() {
  vec3 t = texture2D(uSpray, vUv).rgb;
  float a = clamp((t.r - vFade.y) / (1.0 - vFade.y * 0.6), 0.0, 1.0) * vFade.x * uVeil * smoothstep(0.0, 0.35, vY + 0.1);
  if (a < 0.004) discard;
  vec3 rd = normalize(vRay);
  float mu = dot(rd, uSunDir);
  float side = mix(t.g, t.b, vFade.w);
  // Sun from behind the camera lights all of it, from the side half, from beyond only what is thin.
  float dense = clamp(vCore * 0.75 + t.r * 0.45, 0.0, 1.0);
  float lit = mix(side, mu < 0.0 ? 1.0 : 1.0 - 0.72 * dense, mu * mu) * mix(0.35, 1.0, vFade.z);
  // Grain of the water itself, or a thick column reads as paint.
  lit *= 0.7 + 0.4 * smoothstep(0.15, 0.95, t.r);
  float vis = mix(bakedLight(uVent.xz).r, 1.0, smoothstep(2.0, 20.0, vY));
  vec3 c = whitewater(rd, lit, dense, vis) + rainbow(rd) * uSunColor * 0.035 * vis * (1.0 - t.r);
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
float vapor(vec3 p, float lod, bool fine, out float h) {
  vec3 q = toFrame(p - vec3(uFrame.x, 0.0, uFrame.y));
  float y = p.y - uJet.x;
  h = y;
  float H = uJet.y;
  // The steam leaves the jet where the jet is.
  q.xz -= uPlume.zw * clamp(y, 0.0, H) * (1.0 - 0.3 * clamp(y / H, 0.0, 1.0));
  float W = uJet.z * (0.6 + 0.4 * smoothstep(0.0, H * 0.5, y));
  float age = max(q.x, 0.0) / W;
  // Air mixes as it travels: the first and the last steam of an eruption end in a ragged slope, not in a wall.
  float stir = age * (1.0 + 0.10 * sin(y * 0.23 + q.z * 0.31) + 0.08 * sin(q.z * 0.17 - y * 0.41 + 2.0));
  float past = textureLod(uPast, vec2((uHead - stir / SLOT) / 64.0, 0.5), clamp(log2(0.8 + age * 0.35), 0.0, 3.0)).r * smoothstep(47.0, 34.0, age);
  if (past < 0.01) return 0.0;
  float r0 = uPlume.x;
  float R = r0 + pow(age, 0.9) * (0.12 + 0.032 * H) * uPlume.y;
  float lift = (0.8 + 0.1 * H) * (1.0 - exp(-age / 4.0)) + (0.45 + 0.018 * H) * age;
  float top = past * H * mix(0.6, 1.0, smoothstep(0.0, 3.5, age)) + lift + R * 0.4, low = lift * 0.75 * smoothstep(1.0, 12.0, age);
  float g = exp(-(q.z * q.z) / (R * R)) * (q.x < 0.0 ? exp(-(q.x * q.x) / (r0 * r0)) : 1.0);
  g *= smoothstep(low - R * 0.6, low + R * 0.5, y) * smoothstep(top, top - max(past * H * 0.5, R), y);
  // Hot water gives off its steam as it breaks up: the jet stands clear of its own cloud.
  g *= 0.08 + 0.92 * smoothstep(-r0 * 0.2, r0 * 3.6, q.x);
  g *= smoothstep(0.0, 0.3, past) * 1.7 * exp(-age / (min(4.0 + 0.3 * H, 13.0) + min(H * 0.35, 11.0) * uJet.w));
  if (g < 0.015) return 0.0;
  // The pattern rides with the air it was born in.
  vec3 m = vec3(q.x - uJet.z * 0.9 * uClock, y - lift * 0.8 - 2.6 * uClock, q.z);
  float size = 3.0 + H * 0.36;
  float n = puff(m / size, max(lod + log2(64.0 / size), 0.0)).r;
  float d = clamp((n - 1.0 + g * 1.5) / 0.6, 0.0, 1.0);
  if (fine && d > 0.0) {
    float s2 = size * 0.36;
    vec2 f = puff((m + vec3(0.0, -1.2 * uClock, 0.7 * uClock)) / s2 + n * 0.2, max(lod + log2(64.0 / s2), 0.0));
    d = clamp(d - (1.0 - mix(f.g, f.r, 0.35)) * 0.85 * (1.0 - d * 0.6), 0.0, 1.0);
  }
  return d * d * (3.2 / (r0 + 1.5)) * min(1.0, 0.15 + H * 0.034) * pow(r0 / R, 0.7) * (0.3 + 0.7 * smoothstep(0.1 * H, 0.55 * H, y + age * 2.0)) * smoothstep(-0.2, 1.0, y);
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
  vec3 q = toFrame(p - vec3(uFrame.x, 0.0, uFrame.y)), s = toFrame(uSunDir);
  q.xz -= uPlume.zw * clamp(h, 0.0, uJet.y);
  float flat2 = max(length(s.xz), 0.05), to = -dot(q.xz, s.xz) / flat2, up = (h + to * s.y / flat2) / uJet.y;
  float off = abs(q.x * s.z - q.z * s.x) / flat2 / (0.5 + 0.13 * uJet.y * max(1.05 - up, 0.1));
  sun *= 1.0 - 0.62 * smoothstep(1.5, 0.4, off) * smoothstep(-0.5, 1.5, to) * smoothstep(1.05, 0.8, up) * smoothstep(0.1, 0.5, uJetNow);
  bounce = vec3(0.5, 0.47, 0.42) * (uSunColor * max(uSunDir.y, 0.0) * 0.318 * l.r) * exp(-max(h, 0.0) / 14.0);
}`;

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
uniform float uSoak, uWet, uNow;
uniform vec3 uVent;
varying vec2 vUv;
varying vec3 vRay;
varying vec3 vAt;
${COMMON_GLSL}
float hash12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y); }
void main() {
  vec3 m = texture2D(uRuns, vUv).rgb;
  float edge = vnoise(vAt.xz * 1.7) * 0.5 + vnoise(vAt.xz * 5.3) * 0.25;
  float run = smoothstep(0.28, 0.95, m.r + (edge - 0.37) * 0.35) * smoothstep(m.g, m.g + 0.06, uSoak * 1.06);
  float damp = smoothstep(0.08, 0.6, m.b + (edge - 0.37) * 0.9) * min(uSoak * 6.0, 1.0);
  float wet = max(run, damp) * uWet;
  if (wet < 0.01) discard;
  vec3 rd = normalize(vRay);
  float foot = length(fwidth(vAt.xz));
  // Thin sheets of water racing outward in long ripples.
  vec2 o = vAt.xz - uVent.xz;
  float r0 = length(o), th = atan(o.y, o.x) * 9.0;
  float e = 0.06 + foot;
  #define RIP(d, a) (vnoise(vec2((r0 + (d)) * 1.6 - uNow * 3.0, th + (a))) + 0.5 * vnoise(vec2((r0 + (d)) * 4.1 - uNow * 5.0, (th + (a)) * 2.3)))
  float n0 = RIP(0.0, 0.0), nr = RIP(e, 0.0), na = RIP(0.0, e * 9.0 / max(r0, 1.0));
  float amp = 0.11 * uWet * (0.25 + run) / (1.0 + foot * 10.0);
  vec2 ur = o / max(r0, 0.1);
  vec2 slope = ur * (nr - n0) / e + vec2(-ur.y, ur.x) * (na - n0) / e;
  vec3 n = normalize(vec3(-slope.x * amp, 1.0, -slope.y * amp));
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(-rd, n), 0.03), 5.0);
  vec3 r = reflect(rd, n); r.y = abs(r.y) + 0.02;
  vec2 l = bakedLight(vAt.xz).rg;
  vec3 sky = textureLod(uSkyMap, skyUv(normalize(r)), 2.0).rgb * l.g;
  float nh = max(dot(n, normalize(uSunDir - rd)), 0.0);
  // A film over rough sinter: little of the sky survives in it except where water really runs.
  vec3 spec = sky * fres * mix(0.05, 0.3, run) + uSunColor * pow(nh, 420.0) * 14.0 * fres * l.r;
  // Broken water is white where it is newest.
  float foam = run * uWet * smoothstep(0.5, 0.1, m.g) * smoothstep(0.75, 1.2, n0) * 0.3;
  spec += foam * (uSunColor * max(uSunDir.y, 0.0) * l.r * 0.3 + sky);
  gl_FragColor = vec4(aerial(spec, vRay) * wet, min(wet * (0.5 + foam), 0.9));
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
  private readonly ground: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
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
  private readonly wetU: { uSoak: { value: number }; uWet: { value: number }; uNow: { value: number } };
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
  private slot = -1;

  constructor(w: World, v: Vapor, d: GeyserDef, spray: THREE.Texture) {
    const hole = w.hole!;
    this.def = d;
    this.vapor = v;
    this.vent = [d.at[0], hole.ground.height(d.at[0], d.at[1]), d.at[1]];
    this.look = jet(d.id, d.height, d.style === 'fountain');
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

    const size = THREE.MathUtils.clamp(d.height * 1.3, 7, 64);
    const cells = 40;
    const patch = new THREE.PlaneGeometry(size, size, cells, cells).rotateX(-Math.PI / 2);
    const pos = patch.getAttribute('position') as THREE.BufferAttribute;
    const uv = patch.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      uv.setXY(i, x / size + 0.5, z / size + 0.5);
      pos.setXYZ(
        i,
        this.vent[0] + x,
        hole.ground.height(this.vent[0] + x, this.vent[2] + z) + 0.015,
        this.vent[2] + z,
      );
    }
    const wetU = {
      uSoak: { value: 0 },
      uWet: { value: 0 },
      uNow: { value: 0 },
      uVent: vent,
      uRuns: { value: runoff(hole, this.vent, size, this.rnd) },
    };
    this.wetU = wetU;
    this.ground = new THREE.Mesh(
      patch,
      new THREE.ShaderMaterial({
        vertexShader: WET_VERT,
        fragmentShader: WET_FRAG,
        uniforms: { ...shared, ...wetU },
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      }),
    );
    this.ground.frustumCulled = false;
    this.ground.renderOrder = 20;
    this.ground.visible = false;

    this.past = new THREE.DataTexture(new Uint16Array(64), 64, 1, THREE.RedFormat, THREE.HalfFloatType);
    this.past.wrapS = THREE.RepeatWrapping;
    this.past.minFilter = THREE.LinearMipmapLinearFilter;
    this.past.magFilter = THREE.LinearFilter;
    this.past.generateMipmaps = true;
    this.past.needsUpdate = true;
    this.plume = new Volume(v, PLUME, { ...this.plumeU, uPast: { value: this.past } }, 1);
    this.plume.mesh.visible = false;
    v.add(this.plume);
    this.group.add(this.ground, this.jet);
  }

  /** How high the vent throws at this moment, as a share of the full height: surges, or separate bursts. */
  private throwing(): number {
    const t = this.now;
    if (this.level < 0.02) {
      if (!this.preplay) return 0;
      // Splashes that come and go while the plumbing fills.
      this.pulse(1.4, 5, Math.min(0.5, Math.max(1.4, this.def.height * 0.15) / this.def.height), 0.7);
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
    const wide = look.fan * (slug ? 1 : kind === 'burst' ? 1.3 : rain ? 1.8 : 1.6);
    // Most of the water goes nearly all the way; the rest falls back early and thickens the foot.
    const share = slug ? 1 - look.taper * rnd() ** (0.92 / look.taper) : 0.5 + 0.5 * rnd() ** 0.7;
    const v0 = launchSpeed(h * share, k);
    const gauss = () => (rnd() + rnd() + rnd() - 1.5) * 1.15;
    const pool = look.mouth * (slug ? 1 : 1.3);
    const lean = look.bursts ? 1 : 0;
    const vx = v0 * (gauss() * wide + this.burst.x * lean + this.lean[0]);
    const vz = v0 * (gauss() * wide + this.burst.z * lean + this.lean[1]);
    const up = riseTime(v0, k);
    const life = rain ? flight(v0, k, 1) : up * (slug ? 1.35 : kind === 'burst' ? 1.6 : 2.1);
    const width =
      look.gout *
      (0.45 + 0.55 * Math.min(1, reach)) *
      (slug ? 0.8 + rnd() * 0.6 : rain ? 1.1 + 1.3 * rnd() : 1 + rnd());
    const grow = (look.swell * (slug ? 1 : 1.25)) / Math.max(0.6, up);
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

  update(dt: number, w: World): void {
    this.now += dt;
    const want = this.power;
    this.level += (want - this.level) * (1 - Math.exp(-dt / (want > this.level ? 0.5 : 0.9)));
    if (want === 0 && this.level < 0.004) this.level = 0;
    const reach = this.throwing();

    const from = this.next;
    let made = 0;
    if (reach > 0.005) {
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
    if (made) {
      for (const a of this.attrs) {
        // Ranges add up until the next draw, which clears them: several steps may pass between two draws.
        const all = from + made > this.cap || a.updateRanges.length > 60;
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
    const height = THREE.DataUtils.toHalfFloat(Math.max(reach, this.level * 0.85));
    if (slot !== this.slot) px[(slot + 2) % 64] = 0;
    this.slot = slot;
    px[slot] = height;
    px[(slot + 1) % 64] = height;
    this.past.needsUpdate = true;
    this.cloud(w, head);

    const u = this.wetU;
    const pouring = Math.min(1, reach * 3);
    u.uSoak.value =
      pouring > 0.05
        ? Math.min(1, u.uSoak.value + dt * 0.045 * (0.4 + pouring))
        : u.uSoak.value * Math.exp(-dt / 600);
    u.uWet.value +=
      (pouring > 0.05 ? 1 - u.uWet.value : -u.uWet.value) * (1 - Math.exp(-dt / (pouring > 0.05 ? 1.5 : 90)));
    u.uNow.value = this.now;
    this.ground.visible = u.uWet.value > 0.02;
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
      this.min.set(young < 2 ? -r0 * 2.2 : start, y - 1, -R * 1.9);
      this.max.set(speed * age, y + tall * H + 0.8 + 0.1 * H + (0.45 + 0.018 * H) * age + R * 0.4, R * 1.9);
      const [wx, wz] = [wind.x / Math.hypot(wind.x, wind.z) || 1, wind.z / Math.hypot(wind.x, wind.z) || 0];
      v.frame.value.set(x, z, wx, wz);
      const [along, over] = [this.lean[0] * wx + this.lean[1] * wz, this.lean[1] * wx - this.lean[0] * wz];
      const plume = this.plumeU.uPlume.value;
      plume.z = along;
      plume.w = over;
      this.min.x += Math.min(0, along * H * 0.75);
      this.max.x += Math.max(0, along * H * 0.75);
      this.min.z += Math.min(0, over * H * 0.75);
      this.max.z += Math.max(0, over * H * 0.75);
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
    this.ground.geometry.dispose();
    (this.ground.material.uniforms.uRuns!.value as THREE.Texture).dispose();
    this.ground.material.dispose();
  }
}

/** Every geyser of the hole. They stay quiet until the game's clock gives them power. */
export async function create(w: World): Promise<GeyserActor> {
  const defs = w.hole!.json.geysers ?? [];
  const [vapor, spray] = await Promise.all([Vapor.for(w), sprayTexture(w.quality.anisotropy)]);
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

export async function sprayTexture(anisotropy: number): Promise<THREE.Texture> {
  const t = await loadBy('textures/fx-spray.webp', (url) => new THREE.TextureLoader().loadAsync(url));
  t.anisotropy = Math.min(4, anisotropy);
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
