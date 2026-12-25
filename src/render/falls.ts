import * as THREE from 'three';
import { loadBy } from '../course/files.ts';
import type { Hole } from '../course/hole.ts';
import type { FallsDef, XZ } from '../course/types.ts';
import { thin } from './fall-path.ts';
import { sprayTexture, WATER_LIGHT } from './geysers.ts';
import { COMMON_GLSL, shared } from './shared.ts';
import { Vapor, Volume } from './steam.ts';
import { thinFall, type ThinFall } from './thin-falls.ts';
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
  // Far ground is drawn coarser than the water knows it, and would come through: the sheet is drawn a little nearer.
  gl_Position = projectionMatrix * viewMatrix * vec4(position - vRay * 0.011, 1.0);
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
  vec2 l = textureLod(uLightMap, (cameraPosition + vRay).xz / uHoleSize + 0.5, 3.5).rg;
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
  /**
   * The way out from the wall for each row of a column. Where rock comes forward the water has been thrown clear of it
   * from the lip on: the least path that nowhere turns outward again, so that no ledge shows as a fold in the sheet.
   */
  const thrown = (rock: Float32Array): Float32Array => {
    const need = Float32Array.from(rock, (at, r) =>
      Math.max(lip + (LIP * last * r) / ROWS, Math.min(at, mid[r]! + 4) + 0.8),
    );
    need[0] = lip - 0.6;
    const out = new Float32Array(ROWS + 1);
    for (let r = 0; r < ROWS;) {
      let to = r + 1;
      for (let k = r + 2; k <= ROWS; k++)
        if ((need[k]! - need[r]!) * (to - r) >= (need[to]! - need[r]!) * (k - r)) to = k;
      for (let k = r; k <= to; k++) out[k] = need[r]! + ((need[to]! - need[r]!) * (k - r)) / (to - r);
      r = to;
    }
    return out;
  };
  const main = thrown(mid);
  const half = [-1, 1].map((side) => {
    const wide = new Float32Array(ROWS + 1);
    for (let r = 0; r <= ROWS; r++) {
      const k = (r / ROWS) ** 2;
      const s = main[r]! + 1.5;
      const open = f.width * 0.5 * (1 + 0.95 * k ** 0.8);
      const want = THREE.MathUtils.clamp(room(s, ty - drop * k, side) + 0.5, f.width * 0.42, open);
      // It leaves the lip as wide as the river and never jumps sideways.
      wide[r] = r ? THREE.MathUtils.clamp(want, wide[r - 1]! - 0.25, wide[r - 1]! + 0.35) : f.width * 0.5;
    }
    // The rock beside it is rough, the edge of falling water is not.
    for (let pass = 0; pass < 12; pass++)
      for (let r = 1; r < ROWS; r++) wide[r] = (wide[r - 1]! + 2 * wide[r]! + wide[r + 1]!) / 4;
    return wide;
  });
  // Neighbouring strands hold together: what pushes one out takes the next ones along.
  const way = Array.from({ length: COLS + 1 }, (_, c) => thrown(bed((c / COLS - 0.5) * f.width)));
  for (let pass = 0; pass < 6; pass++)
    for (let c = 0; c <= COLS; c++)
      for (let r = 0; r <= ROWS; r++)
        way[c]![r] = (way[Math.max(0, c - 1)]![r]! + 2 * way[c]![r]! + way[Math.min(COLS, c + 1)]![r]!) / 4;
  for (let layer = 0; layer < SHEETS; layer++) {
    const base = pos.length / 3;
    for (let c = 0; c <= COLS; c++) {
      const u = c / COLS - 0.5;
      for (let r = 0; r <= ROWS; r++) {
        // Rows are even in time, so they are dense at the lip where the curve is.
        const k = (r / ROWS) ** 2;
        const t = last * (r / ROWS);
        const out = way[c]![r]! + layer * (0.25 + 0.9 * (r / ROWS));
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

/** Waterfalls of hole.json and the spray under them. */
export async function create(w: World): Promise<Actor> {
  const hole = w.hole!;
  const defs = hole.json.falls ?? [];
  const object = new THREE.Group();
  const tex = await loadBy('textures/fx-fall.webp', (url) => new THREE.TextureLoader().loadAsync(url));
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = w.quality.anisotropy;
  const uFall = { value: tex };

  const vapor = defs.length ? await Vapor.for(w) : null;
  const sprays: { v: Volume; foot: THREE.Vector4; at: THREE.Vector3 }[] = [];
  /** `H`: the height of fall that the cloud at the foot is made for. */
  const spray = (at: THREE.Vector3, dir: XZ, H: number, width: number) => {
    const foot = { value: new THREE.Vector4(at.y, H, width, 0) };
    const v = new Volume(vapor!, SPRAY, { uFoot: foot }, 2);
    v.frame.value.set(at.x, at.z, dir[0], dir[1]);
    vapor!.add(v);
    sprays.push({ v, foot: foot.value, at });
  };
  const narrow: ThinFall[] = [];
  const drops = defs.some(thin) ? await sprayTexture('spray', w.quality.anisotropy) : null;
  for (const f of defs) {
    const drop = f.top[2] - f.bottom[2];
    if (thin(f)) {
      const t = thinFall(hole, f, w.quality.tier, uFall, { value: drops! });
      narrow.push(t);
      object.add(...t.meshes);
      // A slim stream strikes with less: its cloud is that of a lower fall.
      if (t.free) spray(new THREE.Vector3(...t.path.foot), t.path.dir, drop * 0.42, f.width);
      continue;
    }
    const s = sheets(hole, f);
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
    spray(s.foot, s.dir, drop, f.width);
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
      drops?.dispose();
      for (const n of narrow) n.dispose();
      for (const c of object.children as THREE.Mesh[]) {
        c.geometry.dispose();
        (c.material as THREE.Material).dispose();
      }
    },
  };
}
