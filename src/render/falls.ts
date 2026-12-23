import * as THREE from 'three';
import { loadBy } from '../course/files.ts';
import type { Hole } from '../course/hole.ts';
import type { FallsDef, XZ } from '../course/types.ts';
import { WATER_LIGHT } from './geysers.ts';
import { COMMON_GLSL, shared } from './shared.ts';
import { Vapor, Volume } from './steam.ts';
import type { Actor, World } from './world.ts';

const G = 9.81;
/** Water leaves the lip at this speed, m/s, and picks up from there. */
const LIP = 2.6;
const ROWS = 72;
const COLS = 20;
/** Sheets of water one behind the other: the outer ones are thinner and more torn. */
const SHEETS = 3;

const premultiplied = {
  transparent: true,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
} as const;

const FALL_VERT = /* glsl */ `
attribute vec4 aFlow; // metres across, seconds since the lip, sheet, fraction of the way down
varying vec4 vFlow;
varying vec3 vRay;
void main() {
  vFlow = aFlow;
  vRay = position - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`;
/**
 * The pattern is indexed by the moment each drop left the lip. Water that left a second apart is metres
 * apart further down, so streaks stretch as they speed up, with nothing else to animate.
 */
const FALL_FRAG = /* glsl */ `
uniform sampler2D uFall;
uniform float uWidth, uDrop, uLast; // last: seconds to the foot
uniform float uJade;
varying vec4 vFlow;
varying vec3 vRay;
${COMMON_GLSL}
${WATER_LIGHT}
void main() {
  float t = vFlow.y, k = vFlow.w, sheet = vFlow.z;
  float born = uTime - t;
  float tear = t / uLast;
  vec2 q = vec2(vFlow.x + sheet * 5.3, born);
  // Neighbouring strands lag one another, more the longer they have been in the air.
  float lag = texture2D(uFall, vec2(q.x / 31.0, born * 0.11)).r - 0.5;
  born += lag * 0.35 * tear;
  vec3 a = texture2D(uFall, vec2(q.x / 13.0, born * 0.42 + sheet * 0.37)).rgb;
  vec3 b = texture2D(uFall, vec2(q.x / 5.1 + 0.3, born * 0.9 + sheet * 0.61)).rgb;
  float strands = a.r * 0.6 + b.r * 0.4;
  float clumps = a.g * 0.65 + b.g * 0.35;
  float body = mix(strands * 0.35 + 0.65, clumps, smoothstep(0.05, 0.6, tear));
  // Ragged sides, more so with the fall.
  float u = abs(vFlow.x) / (0.5 * uWidth);
  float rag = (clumps - 0.5) * (0.12 + 0.6 * tear) + (strands - 0.5) * 0.16;
  float side = smoothstep(1.0, 0.86 - 0.12 * tear, u + rag - 0.02);
  float cut = sheet < 0.5 ? -0.35 + 0.42 * tear : 0.26 + 0.22 * sheet;
  float alpha = side * smoothstep(cut, cut + 0.42, body);
  // The river's own surface shows through until the water has left it.
  alpha *= smoothstep(0.0, 0.45, t + (strands - 0.5) * 0.3);
  if (sheet > 0.5) alpha *= smoothstep(0.08, 0.35, tear) * 0.85;
  // Lost in its own spray near the foot.
  alpha *= 1.0 - 0.55 * smoothstep(0.75, 1.0, k);
  if (alpha < 0.01) discard;
  vec3 rd = normalize(vRay);
  vec2 l = textureLod(uLightMap, (cameraPosition + vRay).xz / uHoleSize + 0.5, 1.5).rg;
  float lit = (0.66 + 0.5 * body) * (0.8 + 0.1 * sheet);
  vec3 c = whitewater(rd, lit, 0.85 * body, l.r) * vec3(0.98, 1.0, 1.0);
  // Smooth deep water at the lip lets green light through before it breaks up.
  vec3 deep = vec3(0.16, 0.52, 0.36) * (uSunColor * l.r * 0.30 + textureLod(uSkyMap, vec2(0.5, 0.86), 6.0).rgb * 0.9);
  float streak = exp(-pow((vFlow.x / uWidth - 0.27) * 9.0, 2.0)) * (1.0 - smoothstep(0.2, 0.72, tear + (strands - 0.5) * 0.4));
  float glass = 1.0 - smoothstep(0.04, 0.5, tear + (strands - 0.5) * 0.5);
  c = mix(c, deep, clamp((streak * 0.85 + glass * 0.5) * uJade + glass * 0.25, 0.0, 0.9));
  c += rainbow(rd) * uSunColor * 0.02 * l.r * tear;
  gl_FragColor = vec4(aerial(c, vRay) * alpha, alpha);
}`;

/** Spray at the foot: it bursts up and outward, then rolls downstream. */
const SPRAY = /* glsl */ `
#define BOW
uniform vec4 uFoot; // elevation of the pool, height of the fall, width, seconds
vec3 bow(vec3 rd) {
  float a = degrees(acos(clamp(dot(rd, -uSunDir), -1.0, 1.0)));
  vec3 d = (a - vec3(42.1, 41.3, 40.5)) / vec3(0.8, 0.75, 0.75);
  return exp(-d * d) + 0.10 * smoothstep(41.5, 38.0, a);
}
float vapor(vec3 p, float lod, bool fine, out float h) {
  vec3 q = toFrame(p - vec3(uFrame.x, 0.0, uFrame.y));
  float y = p.y - uFoot.x, H = uFoot.y, w = uFoot.z;
  h = y;
  float x = q.x, out0 = max(x, 0.0);
  // Highest against the falling water, trailing off along the river.
  float top = H * (0.50 * exp(-out0 / (0.42 * H)) + 0.10 * exp(-out0 / (2.2 * H))) * smoothstep(-0.16 * H, 0.0, x) + 1.0;
  float half_ = w * 0.95 + out0 * 0.42;
  float g = smoothstep(half_ * 1.35, half_ * 0.35, abs(q.z)) * smoothstep(top * 1.25, top * 0.2, y) * exp(-out0 / (1.1 * H));
  if (g < 0.01) return 0.0;
  float t = uFoot.w;
  vec3 m = vec3(x - 5.5 * t, y - 3.2 * t, q.z);
  float n = puff(m / 26.0, max(lod + 1.3, 0.0)).r;
  float d = clamp((n - 1.0 + g * 1.75) / 0.85, 0.0, 1.0);
  if (fine && d > 0.0) {
    vec2 f = puff((m - vec3(2.0 * t, 1.5 * t, 0.0)) / 9.0 + n * 0.2, max(lod + 2.8, 0.0));
    d = clamp(d - (1.0 - mix(f.g, f.r, 0.45)) * 0.55 * (1.0 - d * 0.75), 0.0, 1.0);
  }
  return d * d * mix(0.04, 0.30, exp(-out0 / (0.24 * H))) * min(1.0, 45.0 / H + 0.3);
}
void shade(vec3 p, float h, out float sun, out vec3 bounce) {
  vec2 l = textureLod(uLightMap, p.xz / uHoleSize + 0.5, 2.0).rg;
  sun = mix(l.r, 1.0, 0.25 * smoothstep(0.0, uFoot.y, h));
  bounce = vec3(0.30, 0.36, 0.34) * uSunColor * max(uSunDir.y, 0.0) * 0.318 * l.r;
}`;

/** The surface the water follows: thrown clear of the lip, pushed out where the rock behind it comes forward. */
function sheets(
  hole: Hole,
  f: FallsDef,
): { geometry: THREE.BufferGeometry; last: number; foot: THREE.Vector3; dir: XZ } {
  const [tx, tz, ty] = f.top;
  const [bx, bz, by] = f.bottom;
  const run = Math.hypot(bx - tx, bz - tz) || 1;
  const dir: XZ = [(bx - tx) / run, (bz - tz) / run];
  const drop = ty - by;
  const last = Math.sqrt((2 * drop) / G);
  const g = hole.ground;
  // Metres along the flow, measured from the given top, where the bed is still higher than `y`.
  const bed = (u: number): Float32Array => {
    const reach = new Float32Array(ROWS + 1).fill(-60);
    for (let s = -45; s <= run + 6; s += 0.5) {
      const h = g.height(tx + dir[0] * s - dir[1] * u, tz + dir[1] * s + dir[0] * u);
      for (let r = 0; r <= ROWS; r++) if (h >= ty - drop * (r / ROWS) ** 2 - 0.4) reach[r] = s;
    }
    return reach;
  };
  const mid = bed(0);
  // How far the canyon leaves room on either side at a point of the fall: the water spreads into it.
  const room = (s: number, y: number, side: number): number => {
    let u = 0;
    while (
      u < f.width * 1.1 &&
      g.height(tx + dir[0] * s - dir[1] * u * side, tz + dir[1] * s + dir[0] * u * side) < y - 0.3
    )
      u += 0.5;
    return u;
  };
  // The lip is where the bed first drops away.
  const lip = Math.max(-44, mid[Math.ceil(ROWS * 0.16)]!);
  const pos: number[] = [];
  const flow: number[] = [];
  const idx: number[] = [];
  const foot = new THREE.Vector3();
  const half = [-1, 1].map((side) => {
    const wide = new Float32Array(ROWS + 1);
    for (let r = 0; r <= ROWS; r++) {
      const k = (r / ROWS) ** 2;
      const s = Math.max(lip + (LIP * last * r) / ROWS, mid[r]! + 0.8) + 1.5;
      const open = f.width * 0.5 * (1 + 0.95 * k ** 0.8);
      const want = THREE.MathUtils.clamp(room(s, ty - drop * k, side) + 0.5, f.width * 0.42, open);
      // It leaves the lip as wide as the river and never jumps sideways.
      wide[r] = r ? THREE.MathUtils.clamp(want, wide[r - 1]! - 0.25, wide[r - 1]! + 0.35) : f.width * 0.5;
    }
    return wide;
  });
  for (let layer = 0; layer < SHEETS; layer++) {
    const base = pos.length / 3;
    for (let c = 0; c <= COLS; c++) {
      const u = c / COLS - 0.5;
      const rock = bed(u * f.width);
      let s = lip - 0.6;
      for (let r = 0; r <= ROWS; r++) {
        // Rows are even in time, so they are dense at the lip where the curve is.
        const k = (r / ROWS) ** 2;
        const t = last * (r / ROWS);
        const rockAt = Math.min(rock[r]!, mid[r]! + 4);
        s = Math.max(s, lip + LIP * t, rockAt + 0.8);
        const out = s + layer * (0.25 + 0.9 * (r / ROWS));
        const wide = 2 * u * half[u < 0 ? 0 : 1]![r]! * (1 + layer * 0.03);
        const x = tx + dir[0] * out - dir[1] * wide;
        const z = tz + dir[1] * out + dir[0] * wide;
        const y = ty - drop * k;
        pos.push(x, y, z);
        flow.push(u * f.width, t, layer, k);
        if (!layer && c === COLS / 2 && r === ROWS) foot.set(x, by, z);
      }
    }
    for (let c = 0; c < COLS; c++) {
      for (let r = 0; r < ROWS; r++) {
        const a = base + c * (ROWS + 1) + r;
        const b = a + ROWS + 1;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('aFlow', new THREE.Float32BufferAttribute(flow, 4));
  geometry.setIndex(idx);
  geometry.computeBoundingSphere();
  return { geometry, last, foot, dir };
}

const RAPID_VERT = /* glsl */ `
attribute vec4 aFoam; // metres along, -1..1 across, how broken the water is, half width
varying vec4 vFoam;
varying vec3 vRay;
void main() {
  vFoam = aFoam;
  vRay = position - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * vec4(position - vRay * 0.003, 1.0);
}`;
const RAPID_FRAG = /* glsl */ `
uniform sampler2D uFall;
uniform float uSpeed;
varying vec4 vFoam;
varying vec3 vRay;
${COMMON_GLSL}
void main() {
  float s = vFoam.x, x = vFoam.y * vFoam.w;
  float foot = length(fwidth(vec2(s, x))), blur = log2(max(foot, 1.0));
  // Standing waves stay behind their stones while foam streams through them. Only their broad shape decides where
  // the water turns white; the fine threads just break it up, or every fleck would end in a hard edge.
  float still = textureLod(uFall, vec2(x / 37.0, s / 61.0), 4.0 + blur).g * 0.55 + textureLod(uFall, vec2(x / 17.0 + 0.4, s / 23.0), 5.0 + blur).g * 0.45;
  float run = s - uTime * uSpeed;
  vec2 a = texture2D(uFall, vec2(x / 9.0, -run / 17.0)).rb;
  float b = texture2D(uFall, vec2(x / 4.1 + 0.6, -(run - uTime * uSpeed * 0.25) / 7.0)).b;
  float lace = (a.y + b) * 0.5;
  float broken = vFoam.z * smoothstep(1.0, 0.7, abs(vFoam.y));
  float crest = broken * smoothstep(0.2, 0.85, still + broken * 0.12);
  float foam = crest * smoothstep(0.0, 0.95, crest * 0.62 + lace * 0.38 + a.x * 0.36) + broken * 0.08;
  vec2 l = bakedLight((cameraPosition + vRay).xz).rg;
  // Far off, the pattern settles to its mean.
  foam = mix(foam, broken * 0.4, smoothstep(12.0, 50.0, foot));
  // Only on water: the banks are finer than the cross-sections.
  foam *= smoothstep(0.45, 0.8, textureLod(uLightMap, (cameraPosition + vRay).xz / uHoleSize + 0.5, 0.0).b);
  if (foam < 0.01) discard;
  vec3 c = uSunColor * max(uSunDir.y, 0.05) * 0.3 * l.r * (0.75 + 0.35 * lace) + textureLod(uSkyMap, vec2(0.5, 0.86), 6.0).rgb * 0.85 * l.g;
  // Water full of air is milky green before it is white.
  c *= mix(vec3(0.56, 0.74, 0.72), vec3(1.0), smoothstep(0.1, 0.65, crest));
  foam *= 0.92;
  gl_FragColor = vec4(aerial(c, vRay) * foam, foam);
}`;

/** White water along the river, as strong as its bed is steep. Null where the river is calm. */
export function rapids(
  hole: Hole,
  pts: XZ[],
  falls: FallsDef[],
): { geometry: THREE.BufferGeometry; speed: number } | null {
  const water = (x: number, z: number) =>
    hole.ground.contains(x, z, 2) && hole.plane(hole.light[2]!, x, z) > 128;
  const STEP = 4;
  const at: { x: number; z: number; dx: number; dz: number; s: number }[] = [];
  let s = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1]!;
    const [bx, bz] = pts[i]!;
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / STEP));
    for (let k = 0; k < n; k++) {
      const f = k / n;
      at.push({
        x: ax + (bx - ax) * f,
        z: az + (bz - az) * f,
        dx: (bx - ax) / len,
        dz: (bz - az) / len,
        s: s + len * f,
      });
    }
    s += len;
  }
  // Banks of each cross-section, probed from the line that the map gives. The line has corners; the river turns.
  const BEND = 7;
  const cross = at.map((p, i) => {
    let nx = 0;
    let nz = 0;
    for (let k = -BEND; k <= BEND; k++) {
      const q = at[Math.min(Math.max(i + k, 0), at.length - 1)]!;
      nx -= q.dz * (BEND + 1 - Math.abs(k));
      nz += q.dx * (BEND + 1 - Math.abs(k));
    }
    const len = Math.hypot(nx, nz) || 1;
    nx /= len;
    nz /= len;
    let c = NaN;
    for (let k = 0; k <= 14 && Number.isNaN(c); k++)
      for (const q of [k, -k]) if (Number.isNaN(c) && water(p.x + nx * q, p.z + nz * q)) c = q;
    if (Number.isNaN(c)) return null;
    let lo = c;
    let hi = c;
    while (hi < c + 34 && water(p.x + nx * (hi + 1), p.z + nz * (hi + 1))) hi++;
    while (lo > c - 34 && water(p.x + nx * (lo - 1), p.z + nz * (lo - 1))) lo--;
    const mid = (lo + hi) / 2;
    return {
      x: p.x + nx * mid,
      z: p.z + nz * mid,
      nx,
      nz,
      half: (hi - lo) / 2 + 0.5,
      s: p.s,
      y: hole.ground.height(p.x + nx * mid, p.z + nz * mid),
      foam: 0,
    };
  });
  const REACH = 4;
  let strongest = 0;
  let speed = 0;
  let wet = 0;
  cross.forEach((c, i) => {
    if (!c) return;
    const a = cross[i - REACH];
    const b = cross[i + REACH];
    // A drop steeper than this is a fall, drawn as one.
    const slope = a && b ? Math.abs(a.y - b.y) / (b.s - a.s) : 0;
    if (slope < 0.4) c.foam = THREE.MathUtils.smoothstep(slope, 0.002, 0.024);
    // The pool under a fall boils whatever its slope.
    for (const f of falls)
      if (Math.abs(c.y - f.bottom[2]) < 5)
        c.foam = Math.max(
          c.foam,
          Math.exp(-Math.max(0, Math.hypot(c.x - f.bottom[0], c.z - f.bottom[1]) - f.width) / 55) * 0.95,
        );
    strongest = Math.max(strongest, c.foam);
    speed += Math.sqrt(Math.min(slope, 0.1));
    wet++;
  });
  if (strongest < 0.08) return null;
  // The banks jump about from one section to the next: take the run of them.
  const even = cross.map((c, i) => {
    if (!c) return null;
    const m = { ...c, x: 0, z: 0, half: 0 };
    let n = 0;
    for (let k = -3; k <= 3; k++) {
      const q = cross[i + k];
      if (!q || Math.abs(q.y - c.y) > 4) continue;
      m.x += q.x;
      m.z += q.z;
      m.half += q.half;
      n++;
    }
    return { ...m, x: m.x / n, z: m.z / n, half: m.half / n };
  });
  const N = 6;
  const pos: number[] = [];
  const foam: number[] = [];
  const idx: number[] = [];
  let before: (typeof even)[number] = null;
  for (const c of even) {
    if (!c || c.half < 1) {
      before = null;
      continue;
    }
    // On a tight bend the inner ends would cross: hold them where they are.
    if (
      before &&
      [-1, 1].some(
        (v) =>
          (c.x + c.nx * v * c.half - before!.x - before!.nx * v * before!.half) * c.nz -
            (c.z + c.nz * v * c.half - before!.z - before!.nz * v * before!.half) * c.nx <
          0.2,
      )
    )
      continue;
    const base = pos.length / 3;
    for (let k = 0; k <= N; k++) {
      const v = (k / N) * 2 - 1;
      const x = c.x + c.nx * v * c.half;
      const z = c.z + c.nz * v * c.half;
      pos.push(x, hole.ground.height(x, z) + 0.05, z);
      foam.push(c.s, v, c.foam, c.half);
    }
    if (before)
      for (let k = 0; k < N; k++)
        idx.push(base - N - 1 + k, base - N + k, base + k, base + k, base - N + k, base + k + 1);
    before = c;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('aFoam', new THREE.Float32BufferAttribute(foam, 4));
  geometry.setIndex(idx);
  geometry.computeBoundingSphere();
  return { geometry, speed: THREE.MathUtils.clamp(14 * (speed / Math.max(wet, 1)), 0.8, 3.5) };
}

/** Waterfalls of hole.json, the spray under them, and white water where the river runs steep. */
export async function create(w: World): Promise<Actor> {
  const hole = w.hole!;
  const defs = hole.json.falls ?? [];
  const object = new THREE.Group();
  const tex = await loadBy('textures/fx-fall.webp', (url) => new THREE.TextureLoader().loadAsync(url));
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = w.quality.anisotropy;
  const uFall = { value: tex };

  for (const st of hole.json.streams) {
    if (st.kind !== 'river' && st.kind !== 'stream') continue;
    const r = rapids(hole, st.pts, defs);
    if (!r) continue;
    const m = new THREE.Mesh(
      r.geometry,
      new THREE.ShaderMaterial({
        ...premultiplied,
        vertexShader: RAPID_VERT,
        fragmentShader: RAPID_FRAG,
        uniforms: { ...shared, uFall, uSpeed: { value: r.speed } },
        side: THREE.DoubleSide,
      }),
    );
    m.renderOrder = 21;
    object.add(m);
  }

  const vapor = defs.length ? await Vapor.for(w) : null;
  const sprays: { v: Volume; foot: THREE.Vector4; at: THREE.Vector3 }[] = [];
  for (const f of defs) {
    const s = sheets(hole, f);
    const drop = f.top[2] - f.bottom[2];
    const m = new THREE.Mesh(
      s.geometry,
      new THREE.ShaderMaterial({
        ...premultiplied,
        vertexShader: FALL_VERT,
        fragmentShader: FALL_FRAG,
        side: THREE.DoubleSide,
        uniforms: {
          ...shared,
          uFall,
          uWidth: { value: f.width },
          uDrop: { value: drop },
          uLast: { value: s.last },
          uJade: { value: f.width > 12 && drop > 50 ? 1 : 0.35 },
        },
      }),
    );
    m.renderOrder = 30;
    object.add(m);
    const foot = { value: new THREE.Vector4(f.bottom[2], drop, f.width, 0) };
    const v = new Volume(vapor!, SPRAY, { uFoot: foot }, 2);
    v.frame.value.set(s.foot.x, s.foot.z, s.dir[0], s.dir[1]);
    vapor!.add(v);
    sprays.push({ v, foot: foot.value, at: s.foot });
  }
  const min = new THREE.Vector3();
  const max = new THREE.Vector3();
  return {
    object,
    update(dt, world) {
      for (const s of sprays) {
        const [y, H, wide] = [s.foot.x, s.foot.y, s.foot.z];
        s.foot.w += dt;
        const far = world.camera.position.distanceTo(s.at);
        const steps = Math.round(vapor!.march.near * (far < 300 ? 1.5 : 1));
        s.v.begin();
        // Two boxes: the tall cloud at the foot, and the low drift along the river.
        const split = 0.55 * H;
        const near = (x0: number, x1: number, top: number) => {
          const half = wide * 1.3 + x1 * 0.57;
          min.set(x0, y - 0.5, -half);
          max.set(x1, y + top, half);
          s.v.push(min, max, steps);
        };
        const beyond =
          (world.camera.position.x - s.at.x) * s.v.frame.value.z +
            (world.camera.position.z - s.at.z) * s.v.frame.value.w >
          split;
        const boxes = [() => near(-0.16 * H, split, H * 0.72), () => near(split, 2.2 * H, H * 0.3)];
        for (const b of beyond ? boxes : boxes.reverse()) b();
        s.v.end(far);
      }
    },
    dispose() {
      for (const s of sprays) vapor!.remove(s.v);
      tex.dispose();
      for (const c of object.children as THREE.Mesh[]) {
        c.geometry.dispose();
        (c.material as THREE.Material).dispose();
      }
    },
  };
}
