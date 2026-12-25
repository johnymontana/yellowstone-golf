import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';
import type { FallsDef } from '../course/types.ts';
import { seeded } from '../physics/rng.ts';
import { fallPath, footWidth, MOMENTS, STRANDS, sunlit, type FallPath } from './fall-path.ts';
import { WATER_LIGHT } from './geysers.ts';
import type { Tier } from './quality.ts';
import { COMMON_GLSL, shared } from './shared.ts';

/** Gouts of water, loose veils, and bursts at the foot. */
const PIECES: Record<Tier, [gouts: number, veils: number, bursts: number]> = {
  low: [54, 10, 12],
  medium: [110, 26, 26],
  high: [170, 44, 40],
};

const premultiplied = {
  transparent: true,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
} as const;

/**
 * White water in the shade of its own wall is lit by all the sky and by the sunlit country across the valley: grey,
 * not the blue of the zenith.
 */
const FALL_LIGHT = /* glsl */ `
vec3 fallLight(vec3 rd, float lit, float dense, float vis) {
  vec3 sky = textureLod(uSkyMap, vec2(0.5, 0.86), 6.0).rgb;
  vec3 far = vec3(0.36, 0.34, 0.31) * uSunColor * max(uSunDir.y, 0.05) * 0.318;
  vec3 all = sky + far;
  all = mix(all, dot(all, vec3(0.3, 0.5, 0.2)) * vec3(0.97, 1.0, 1.03), 0.8);
  return whitewater(rd, lit, dense, vis) - sky * (0.95 - 0.4 * dense) + all * (1.35 - 0.35 * dense) * (0.45 + 0.65 * lit);
}`;

/** The path of the water as two small textures, and what the wind does to it on the way. */
const WAY = /* glsl */ `
uniform highp sampler2D uPath;  // strand by moment: from the lip, and seconds in free air
uniform highp sampler2D uAlong; // by moment: half width, metres since it met rock, sun, steepness
uniform vec3 uLip;
uniform vec3 uWind;
uniform float uLast, uGive;     // seconds to the foot; how easily the wind moves it
vec4 way(float t, float u) {
  vec2 q = vec2(clamp(t / uLast, 0.0, 1.0) * ${MOMENTS - 1}.0, clamp(u * 0.5 + 0.5, 0.0, 1.0) * ${STRANDS - 1}.0);
  ivec2 i = ivec2(min(q, vec2(${MOMENTS - 2}.0, ${STRANDS - 2}.0)));
  vec2 f = q - vec2(i);
  return mix(mix(texelFetch(uPath, i, 0), texelFetch(uPath, i + ivec2(1, 0), 0), f.x),
             mix(texelFetch(uPath, i + ivec2(0, 1), 0), texelFetch(uPath, i + ivec2(1, 1), 0), f.x), f.y);
}
/** Across the view, on the side where the strands of that sign lie: a strip that turned over on its way would pinch shut. */
vec3 across(vec3 c) {
  vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), cameraPosition - c));
  return dot(side, way(uLast, 1.0).xyz - way(uLast, -1.0).xyz) < 0.0 ? -side : side;
}
vec4 along(float t) {
  float q = clamp(t / uLast, 0.0, 1.0) * ${MOMENTS - 1}.0;
  int i = int(min(q, ${MOMENTS - 2}.0));
  return mix(texelFetch(uAlong, ivec2(i, 0), 0), texelFetch(uAlong, ivec2(i + 1, 0), 0), q - float(i));
}
/** Every drop keeps the push of the gust it met after it left the lip, so a bend travels down with the water. */
vec3 sway(float born, float air) {
  float g = 0.75 + 0.55 * sin(born * 0.53 + 1.3) * sin(born * 0.21) + 0.3 * sin(born * 1.7 + 0.6 * sin(born * 0.9));
  vec2 idle = vec2(sin(born * 0.71) + 0.6 * sin(born * 1.93), cos(born * 0.59) + 0.6 * sin(born * 2.31 + 1.0)) * 0.55;
  vec2 w = uWind.xz * g + idle;
  return vec3(w.x, 0.0, w.y) * uGive * air * air;
}`;

const STRIP_VERT = /* glsl */ `
attribute vec2 aAt; // across -1..1, share of the time to the foot
varying vec4 vAt;   // metres across, seconds since the lip, metres on rock, half width
varying vec3 vMore; // sun, steepness, how far it lies on rock
varying vec3 vRay;
uniform float uTime;
${WAY}
void main() {
  float t = aAt.y * uLast;
  vec4 a = along(t);
  float touch = smoothstep(0.0, 9.0, a.y);
  vec4 mid = way(t, 0.0);
  vec3 c = uLip + mid.xyz;
  // In the air the water is round: its strip always turns its face to the eye. On rock it lies as it lies.
  vec3 side = across(c);
  vec3 out0 = normalize(vec3(way(uLast, 0.0).x, 0.0, way(uLast, 0.0).z) + 1e-4);
  vec3 lies = uLip + way(t, aAt.x).xyz + vec3(0.0, 0.12, 0.0) + out0 * 0.15;
  vec3 p = mix(c + side * aAt.x * a.x, lies, touch) + sway(uTime - t, mid.w);
  vAt = vec4(aAt.x * a.x, t, a.y, a.x);
  vMore = vec3(a.z, a.w, touch);
  vRay = p - cameraPosition;
  // Far ground is drawn coarser than the water knows it: drawn a little nearer, the water is not lost in it.
  gl_Position = projectionMatrix * viewMatrix * vec4(p - vRay * 0.011, 1.0);
}`;
const STRIP_FRAG = /* glsl */ `
uniform sampler2D uFall;
uniform float uLast, uSteps, uWide;
varying vec4 vAt;
varying vec3 vMore;
varying vec3 vRay;
${COMMON_GLSL}
${WATER_LIGHT}
${FALL_LIGHT}
void main() {
  float x = vAt.x, t = vAt.y, rock = vAt.z, u = abs(vAt.x) / vAt.w;
  float born = uTime - t, tear = t / uLast, touch = vMore.z;
  float foot = length(fwidth(vRay));
  // In the air: threads by the moment they left the lip, which stretch as they fall and tear apart.
  float lag = texture2D(uFall, vec2(x / 23.0, born * 0.11)).r - 0.5;
  float when = born + lag * 0.5 * tear;
  vec3 a = texture2D(uFall, vec2(x / 7.0, when * 0.42)).rgb;
  vec3 b = texture2D(uFall, vec2(x / 2.9 + 0.3, when * 0.85)).rgb;
  float thread = a.r * 0.5 + b.r * 0.5, clump = a.g * 0.6 + b.g * 0.4;
  float body = mix(0.42 + 0.58 * thread, clump, smoothstep(0.02, 0.5, tear));
  // Frayed from the lip on: threads stand apart at the sides, and rock shows between them.
  float side = smoothstep(1.05, 0.25, u + (clump - 0.5) * (0.35 + 0.8 * tear) + (thread - 0.5) * 0.7);
  float cut = mix(0.3, 0.46, smoothstep(0.0, 0.5, tear));
  float air = side * smoothstep(cut, cut + 0.5, body) * mix(0.9, 0.74, tear);
  // On rock: runnels keep their places, and the water pulses down through them from ledge to ledge.
  float rockA = 0.0, shine = 0.0;
  if (touch > 0.0) {
    float bend = (texture2D(uFall, vec2(x / 37.0, rock / 60.0)).g - 0.5) * 0.9;
    float run = rock - uTime * mix(3.4, 2.4, uSteps);
    float still = texture2D(uFall, vec2((x + bend) / 8.0, rock / 70.0)).r * 0.55 + texture2D(uFall, vec2((x + bend) / 3.1 + 0.4, rock / 33.0)).r * 0.45;
    float flow = texture2D(uFall, vec2((x + bend) / 5.3, -run / 21.0)).r * 0.5 + texture2D(uFall, vec2((x - bend) / 9.0 + 0.7, -run / 26.0)).g * 0.5;
    // Ledges a man high, never level across: water curls over smooth, falls white, and lands in foam.
    float ledge = rock / mix(3.4, 1.9, uSteps) + (texture2D(uFall, vec2(x / 31.0, rock / 90.0)).g - 0.5) * 3.0 + bend * 0.35;
    float k = fract(ledge), odd = fract(sin(floor(ledge) * 12.9) * 43758.5);
    float white = smoothstep(0.0, 0.2, k) * mix(1.0, 0.45, smoothstep(0.7, 1.0, k)) * mix(0.55, 1.0, odd);
    white = mix(white, 0.68, smoothstep(0.25, 1.4, foot));
    float thick = mix(1.0, 0.66, smoothstep(0.4, 1.0, vAt.w / uWide)) * (1.05 - 0.5 * u * u);
    float cover = still * 0.62 + flow * 0.5 + 0.07 * uSteps;
    float edge = mix(0.5, 0.68, 1.0 - thick);
    rockA = smoothstep(edge - 0.2, edge + 0.3, cover) * (0.4 + 0.6 * white) * smoothstep(1.0, 0.45, u + (still - 0.5) * 1.1);
    rockA = min(0.92, rockA * mix(0.75, 1.2, vMore.y));
    shine = (1.0 - white) * 0.35;
  }
  float alpha = mix(air, rockA, touch);
  // The brook's own surface shows until the water has left it; at the foot it is lost in what it throws up.
  alpha *= smoothstep(0.0, 0.5, t + (thread - 0.5) * 0.3) * (1.0 - 0.4 * smoothstep(0.93, 1.0, tear));
  // Between the threads the rock is black with water.
  float black = 0.5 * touch * smoothstep(1.02, 0.4, u + (thread - 0.5) * 0.5) * smoothstep(0.1, 0.6, t);
  if (max(alpha, black) < 0.01) discard;
  vec3 rd = normalize(vRay);
  float dense = clamp(mix(0.5 + 0.5 * body, 0.75, touch) * (1.0 - 0.5 * u), 0.0, 1.0);
  float lit = 0.62 + 0.55 * mix(body, 0.55 + rockA * 0.4, touch) - 0.18 * u;
  vec3 c = fallLight(rd, lit, dense * 0.8, vMore.x) * mix(vec3(1.0), vec3(0.78, 0.86, 0.86), shine);
  c += rainbow(rd) * uSunColor * 0.02 * vMore.x * tear;
  gl_FragColor = vec4(aerial(c, vRay) * alpha, alpha + black * (1.0 - alpha));
}`;

const PIECE_VERT = /* glsl */ `
attribute vec4 aSeed; // phase, across -1..1, kind (0 gout, 1 veil, 2 burst at the foot), chance
varying vec2 vUv;
varying vec3 vRay;
varying vec4 vLook;   // alpha, erosion, sun, sun from the right (1) or left (0)
uniform float uWidth, uPower;
uniform vec3 uFoot;
uniform vec3 uSunDir;
uniform float uTime;
${WAY}
float hash(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
void main() {
  float kind = aSeed.z;
  float turn = kind > 1.5 ? 1.6 + aSeed.w : uLast * (kind > 0.5 ? 1.25 : 1.0);
  float n = uTime / turn + aSeed.x, t = fract(n) * turn, k = t / turn;
  float born = uTime - t, r = hash(floor(n) * 7.0 + aSeed.w * 311.0), r2 = hash(floor(n) * 13.0 + aSeed.w * 97.0);
  // The brook never runs evenly: water comes over the lip in surges a second or so apart.
  float surge = 0.5 + 0.5 * sin(born * 4.1 + 2.0 * sin(born * 1.3)) * sin(born * 1.9 + 0.7);
  vec3 c, axis;
  float wide, tall, alpha, erode, tile;
  vec4 a = along(t);
  float touch = smoothstep(0.0, 3.0, a.y);
  if (kind < 1.5) {
    float u = aSeed.y * (0.35 + 0.4 * r);
    vec4 q = mix(way(t, 0.0), way(t, u), touch), ahead = mix(way(t + 0.12, 0.0), way(t + 0.12, u), touch);
    c = uLip + q.xyz;
    vec3 side = across(c);
    float light = kind > 0.5 ? 2.2 + r2 : 0.8 + 0.5 * r2;
    c += side * u * a.x * (1.0 - touch) + sway(born, q.w) * light;
    axis = ahead.xyz - q.xyz + vec3(0.0, -0.05, 0.0);
    float tear = smoothstep(0.0, 0.7, k);
    if (kind < 0.5) {
      wide = uWidth * mix(0.55, 1.15, tear) * (0.7 + 0.6 * r) * mix(1.0, 0.8, touch);
      tall = wide * mix(1.6, 2.7, tear) * mix(1.0, 0.75, touch);
      alpha = smoothstep(0.04, 0.45, k) * mix(0.35, 0.9, surge) * mix(0.8, 0.3, touch);
      erode = mix(0.05, 0.3, tear) + 0.2 * (1.0 - surge);
      tile = floor(r2 * 4.0);
    } else {
      // Loose spray falls behind the water it was torn from, and thins away.
      c.y += t * t * 0.55 * (1.0 - touch);
      wide = uWidth * mix(0.9, 2.6, k) * (0.8 + 0.5 * r) + 0.5;
      tall = wide * 1.9;
      alpha = smoothstep(0.1, 0.4, k) * smoothstep(1.0, 0.6, k) * 0.34 * mix(1.0, 0.3, touch);
      erode = 0.12 + 0.3 * k;
      tile = 4.0 + floor(r2 * 4.0);
    }
    if (dot(axis, axis) < 1e-6) axis = vec3(0.0, -1.0, 0.0);
  } else {
    // At the foot water leaps up and outward, and its mist goes with the wind.
    float an = r * 6.2832, up = (1.2 + 2.6 * r2) * uPower;
    vec3 out0 = vec3(sin(an), 0.0, cos(an)) * (0.6 + 1.3 * aSeed.w) * uPower;
    c = uFoot + vec3(aSeed.y, 0.0, 0.0) * uWidth * 0.4 + out0 * t + vec3(uWind.x, 0.0, uWind.z) * t * t * 0.12;
    c.y += max(up * t - 1.6 * t * t, -0.2) + 0.3;
    wide = (0.7 + 1.5 * uPower * k) * (0.7 + 0.6 * r2) + uWidth * 0.25;
    tall = wide * 0.62;
    alpha = smoothstep(0.0, 0.12, k) * smoothstep(1.0, 0.25, k) * 0.5;
    erode = 0.05 + 0.4 * k;
    tile = 4.0 + floor(r * 2.0);
    axis = vec3(0.0, -1.0, 0.0);
    a.z = along(uLast).z;
  }
  vec3 toCam = normalize(cameraPosition - c);
  axis = normalize(axis);
  vec3 right = cross(axis, toCam);
  float flat0 = length(right);
  right = flat0 > 0.05 ? right / flat0 : normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
  // Pieces stay two pixels wide however far away, or a distant thread of water flickers.
  float px = 0.0016 * distance(cameraPosition, c);
  alpha *= min(1.0, wide / px * 0.5);
  wide = max(wide, px * 2.0);
  vec2 q = position.xy;
  vec3 p = c + right * q.x * wide + axis * -q.y * tall;
  // The heads of the gouts in the picture point up; here they fall.
  vec2 uv = vec2(r > 0.5 ? q.x + 0.5 : 0.5 - q.x, 0.5 - q.y);
  if (kind > 1.5) uv.y = 1.0 - uv.y;
  vUv = (uv * 0.98 + 0.01 + vec2(mod(tile, 4.0), tile < 3.5 ? 1.0 : 0.0)) / vec2(4.0, 2.0);
  float east = dot(uSunDir, right) * (r > 0.5 ? 1.0 : -1.0);
  vLook = vec4(alpha, erode, a.z, east * 0.5 + 0.5);
  vRay = p - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * vec4(p - vRay * 0.0125, 1.0);
}`;
const PIECE_FRAG = /* glsl */ `
uniform sampler2D uSpray;
varying vec2 vUv;
varying vec3 vRay;
varying vec4 vLook;
${COMMON_GLSL}
${WATER_LIGHT}
${FALL_LIGHT}
void main() {
  vec3 t = texture2D(uSpray, vUv).rgb;
  float a = clamp((t.r - vLook.y) / (1.0 - vLook.y * 0.6), 0.0, 1.0) * vLook.x;
  if (a < 0.004) discard;
  vec3 rd = normalize(vRay);
  float mu = dot(rd, uSunDir);
  float lit = mix(mix(t.g, t.b, vLook.w), mu < 0.0 ? 1.0 : 1.0 - 0.6 * t.r, mu * mu) * (0.78 + 0.35 * t.r);
  vec3 c = fallLight(rd, lit, t.r * 0.8, vLook.z) + rainbow(rd) * uSunColor * 0.03 * vLook.z * (1.0 - t.r);
  gl_FragColor = vec4(aerial(c, vRay) * a, a);
}`;

const POOL_VERT = /* glsl */ `
attribute vec2 aFrom; // metres from the foot
varying vec2 vFrom;
varying vec3 vRay;
void main() {
  vFrom = aFrom;
  vRay = position - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * vec4(position - vRay * 0.004, 1.0);
}`;
/** The pool the water drops into: white where it strikes, then rings of foam that open and dissolve. */
const POOL_FRAG = /* glsl */ `
uniform sampler2D uFall;
uniform float uReach, uSun;
varying vec2 vFrom;
varying vec3 vRay;
${COMMON_GLSL}
${WATER_LIGHT}
${FALL_LIGHT}
void main() {
  float r = length(vFrom), k = r / uReach, an = atan(vFrom.y, vFrom.x) / 6.2832;
  float water = smoothstep(0.35, 0.7, textureLod(uLightMap, (cameraPosition + vRay).xz / uHoleSize + 0.5, 0.0).b);
  water = max(water, smoothstep(0.45, 0.2, k));
  float run = r - uTime * 0.9;
  float lace = texture2D(uFall, vFrom / 5.0 - vec2(0.0, uTime * 0.05)).b * 0.5 + texture2D(uFall, vec2(an * 5.0, run / 6.0)).b * 0.5;
  float boil = texture2D(uFall, vFrom / 7.0 + vec2(sin(uTime * 1.1), cos(uTime * 0.9)) * 0.06).g;
  float foam = smoothstep(0.2, 0.75, (1.0 - k) * 1.25 + (lace - 0.5) * 0.9 + (boil - 0.5) * 0.5 - 0.05);
  foam *= smoothstep(1.0, 0.7, k) * water;
  if (foam < 0.01) discard;
  float ring = 0.5 + 0.5 * sin(run * 5.0 + boil * 4.0);
  vec3 c = fallLight(vec3(0.0, -1.0, 0.0), 0.55 + 0.3 * lace + 0.12 * ring, 0.6, uSun * min(1.0, uSunDir.y * 1.6));
  c *= mix(vec3(0.52, 0.70, 0.68), vec3(1.0), smoothstep(0.15, 0.7, foam));
  gl_FragColor = vec4(aerial(c, vRay) * foam, foam);
}`;

function texture(data: Float32Array, w: number, h: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

/** Ground round the foot, a little above the water. */
function poolGeometry(hole: Hole, path: FallPath, reach: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const from: number[] = [];
  const idx: number[] = [];
  const [RINGS, SPOKES] = [9, 28];
  for (let r = 0; r <= RINGS; r++)
    for (let s = 0; s <= SPOKES; s++) {
      const d = reach * (r / RINGS);
      const [x, z] = [Math.cos((s / SPOKES) * Math.PI * 2) * d, Math.sin((s / SPOKES) * Math.PI * 2) * d];
      const y = hole.ground.height(path.foot[0] + x, path.foot[2] + z);
      // Never up the wall behind.
      pos.push(path.foot[0] + x, Math.min(y, path.foot[1] + 0.6) + 0.06, path.foot[2] + z);
      from.push(x, z);
      if (r < RINGS && s < SPOKES) {
        const a = r * (SPOKES + 1) + s;
        idx.push(a, a + 1, a + SPOKES + 1, a + 1, a + SPOKES + 2, a + SPOKES + 1);
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aFrom', new THREE.Float32BufferAttribute(from, 2));
  g.setIndex(idx);
  return g;
}

export interface ThinFall {
  meshes: THREE.Mesh[];
  path: FallPath;
  /** It drops free into its pool, and so throws up a cloud. */
  free: boolean;
  /** The meshes are the caller's. */
  dispose(): void;
}

/** One narrow fall. The wind, the surges and the pieces are all worked out on the graphics chip. */
export function thinFall(
  hole: Hole,
  f: FallsDef,
  tier: Tier,
  uFall: { value: THREE.Texture },
  uSpray: { value: THREE.Texture },
): ThinFall {
  const path = fallPath(hole.ground, f);
  const [tx, tz, ty] = f.top;
  const drop = ty - f.bottom[2];
  const free = path.rock[MOMENTS - 1]! < drop * 0.25;
  const { azimuth, altitude } = hole.json.sun;
  const [az, alt] = [(azimuth * Math.PI) / 180, (altitude * Math.PI) / 180];
  const sun = [Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt)] as const;
  const mid = ((STRANDS - 1) / 2) * MOMENTS;
  // A metre in front of the water, where the coarse wall of the survey is not in the way.
  const lit = Array.from({ length: MOMENTS }, (_, m) =>
    sunlit(
      hole.ground,
      [
        tx + path.at[(mid + m) * 4]! + path.dir[0] * 1.5,
        ty + path.at[(mid + m) * 4 + 1]! + 1,
        tz + path.at[(mid + m) * 4 + 2]! + path.dir[1] * 1.5,
      ],
      sun,
    ),
  );
  const along = new Float32Array(MOMENTS * 4);
  for (let m = 0; m < MOMENTS; m++) {
    let [vis, n] = [0, 0];
    for (let k = Math.max(0, m - 4); k <= Math.min(MOMENTS - 1, m + 4); k++, n++) vis += lit[k]!;
    const [a, b] = [Math.max(0, m - 1), Math.min(MOMENTS - 1, m + 1)].map((q) => (mid + q) * 4) as [
      number,
      number,
    ];
    const level = Math.hypot(path.at[b]! - path.at[a]!, path.at[b + 2]! - path.at[a + 2]!);
    const steep = Math.atan2(path.at[a + 1]! - path.at[b + 1]!, level) / (Math.PI / 2);
    along.set([path.half[m]!, path.rock[m]!, vis / n, Math.max(0, steep)], m * 4);
  }
  const uPath = { value: texture(path.at, MOMENTS, STRANDS) };
  const uAlong = { value: texture(along, MOMENTS, 1) };
  const uniforms = {
    ...shared,
    uFall,
    uSpray,
    uPath,
    uAlong,
    uLip: { value: new THREE.Vector3(tx, ty, tz) },
    uFoot: { value: new THREE.Vector3(...path.foot) },
    uLast: { value: path.last },
    uWidth: { value: f.width },
    uWide: { value: footWidth(f) / 2 },
    uSteps: { value: f.style === 'stepped' ? 1 : 0 },
    // A thread of water is blown about, a river is not.
    uGive: { value: 0.09 / Math.max(1, f.width) },
    uPower: { value: free ? Math.min(2.4, Math.sqrt((drop * f.width) / 30)) : 0.7 },
  };
  const ball = new THREE.Sphere(new THREE.Vector3(tx, ty - drop / 2, tz), drop * 0.7 + footWidth(f) + 8);
  const material = (vertexShader: string, fragmentShader: string, more = {}) =>
    new THREE.ShaderMaterial({
      ...premultiplied,
      vertexShader,
      fragmentShader,
      side: THREE.DoubleSide,
      uniforms: { ...uniforms, ...more },
    });

  const strip = new THREE.BufferGeometry();
  const at: number[] = [];
  const idx: number[] = [];
  const [ACROSS, DOWN] = [STRANDS - 1, MOMENTS - 1];
  for (let m = 0; m <= DOWN; m++)
    for (let c = 0; c <= ACROSS; c++) {
      at.push((c / ACROSS) * 2 - 1, m / DOWN);
      const a = m * (ACROSS + 1) + c;
      if (m < DOWN && c < ACROSS) idx.push(a, a + ACROSS + 1, a + 1, a + 1, a + ACROSS + 1, a + ACROSS + 2);
    }
  strip.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((at.length / 2) * 3), 3));
  strip.setAttribute('aAt', new THREE.Float32BufferAttribute(at, 2));
  strip.setIndex(idx);
  strip.boundingSphere = ball;

  const [gouts, veils, bursts] = PIECES[tier];
  const count = [gouts, Math.round(veils * (f.style === 'stepped' ? 0.3 : 1)), bursts];
  const pieces = new THREE.InstancedBufferGeometry();
  pieces.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3),
  );
  pieces.setIndex([0, 1, 2, 0, 2, 3]);
  const r = seeded(Math.round(tx * 31 + tz * 17) >>> 0);
  const seed: number[] = [];
  count.forEach((n, kind) => {
    for (let i = 0; i < n; i++) seed.push((i + r() * 0.8) / n, r() * 2 - 1, kind, r());
  });
  pieces.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(seed), 4));
  pieces.instanceCount = seed.length / 4;
  pieces.boundingSphere = ball;

  const reach = free ? 3 + f.width * 1.6 : 1.5 + footWidth(f) * 0.42;
  const pool = poolGeometry(hole, path, reach);
  const meshes = [
    new THREE.Mesh(
      pool,
      material(POOL_VERT, POOL_FRAG, { uReach: { value: reach }, uSun: { value: along[MOMENTS * 4 - 2]! } }),
    ),
    new THREE.Mesh(strip, material(STRIP_VERT, STRIP_FRAG)),
    new THREE.Mesh(pieces, material(PIECE_VERT, PIECE_FRAG)),
  ];
  meshes.forEach((m, i) => (m.renderOrder = 22 + i * 4));
  return {
    meshes,
    path,
    free,
    dispose() {
      uPath.value.dispose();
      uAlong.value.dispose();
    },
  };
}
