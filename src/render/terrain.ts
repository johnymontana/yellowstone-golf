import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';
import { heading } from '../course/hole.ts';
import type { Heightfield } from '../course/heightfield.ts';
import { interleave } from '../course/planes.ts';
import type { Quality } from './quality.ts';
import { attach, shared } from './shared.ts';

/** Grid with a skirt: position.xz in 0-1, position.y = 1 on the skirt's lower edge. */
function chunkGeometry(cells: number): THREE.BufferGeometry {
  const n = cells + 1;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) pos.push(i / cells, 0, j / cells);
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * n + i;
      idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  }
  const edge = (at: (k: number) => number, flip: boolean) => {
    const base = pos.length / 3;
    for (let k = 0; k < n; k++) {
      const v = at(k) * 3;
      pos.push(pos[v]!, 1, pos[v + 2]!);
    }
    for (let k = 0; k < cells; k++) {
      const [a, b, c, d] = [at(k), at(k + 1), base + k, base + k + 1];
      if (flip) idx.push(a, b, c, b, d, c);
      else idx.push(a, c, b, b, c, d);
    }
  };
  edge((k) => k, true);
  edge((k) => (n - 1) * n + k, false);
  edge((k) => k * n, false);
  edge((k) => k * n + n - 1, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

export interface LayerOptions {
  field: Heightfield;
  chunk: number;
  /** Half width of the square in the middle that a finer layer covers. */
  hole: number;
  /** Cells per chunk side for each LOD, finest first, and the distance (metres) each reaches. */
  lods: { cells: number; reach: number }[];
  skirt: number;
  material: THREE.Material;
}

/** A square height field drawn as instanced chunks: one draw call per level of detail. */
export class TerrainLayer {
  readonly group = new THREE.Group();
  private readonly meshes: THREE.Mesh[] = [];
  private readonly attrs: THREE.InstancedBufferAttribute[] = [];
  private readonly chunks: { x: number; z: number; box: THREE.Box3 }[] = [];
  private readonly o: LayerOptions;

  constructor(o: LayerOptions) {
    this.o = o;
    const f = o.field;
    const half = f.size / 2;
    const c = Math.round(o.chunk / f.cell);
    for (let z = -half; z < half - 1; z += o.chunk) {
      for (let x = -half; x < half - 1; x += o.chunk) {
        if (x >= -o.hole && x < o.hole && z >= -o.hole && z < o.hole) continue;
        let lo = Infinity;
        let hi = -Infinity;
        const i0 = Math.round((x + half) / f.cell);
        const j0 = Math.round((z + half) / f.cell);
        for (let j = 0; j <= c; j += 2) {
          for (let i = 0; i <= c; i += 2) {
            const h = f.post(i0 + i, j0 + j);
            if (h < lo) lo = h;
            if (h > hi) hi = h;
          }
        }
        this.chunks.push({ x, z, box: new THREE.Box3(new THREE.Vector3(x, lo - 1, z), new THREE.Vector3(x + o.chunk, hi + 1, z + o.chunk)) });
      }
    }
    for (const l of o.lods) {
      const g = new THREE.InstancedBufferGeometry();
      const src = chunkGeometry(l.cells);
      g.setAttribute('position', src.getAttribute('position'));
      g.setIndex(src.getIndex());
      const a = new THREE.InstancedBufferAttribute(new Float32Array(this.chunks.length * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('aChunk', a);
      const m = new THREE.Mesh(g, o.material);
      m.frustumCulled = false;
      m.receiveShadow = true;
      this.attrs.push(a);
      this.meshes.push(m);
      this.group.add(m);
    }
  }

  update(cam: THREE.Camera, frustum: THREE.Frustum, detail: number): void {
    const n = this.meshes.map(() => 0);
    const p = cam.position;
    for (const c of this.chunks) {
      if (!frustum.intersectsBox(c.box)) continue;
      const d = c.box.distanceToPoint(p);
      let l = this.o.lods.findIndex((q) => d < q.reach * detail);
      if (l < 0) l = this.o.lods.length - 1;
      this.attrs[l]!.setXYZW(n[l]!++, c.x, c.z, this.o.chunk, this.o.chunk / this.o.lods[l]!.cells);
    }
    this.meshes.forEach((m, i) => {
      (m.geometry as THREE.InstancedBufferGeometry).instanceCount = n[i]!;
      m.visible = n[i]! > 0;
      this.attrs[i]!.needsUpdate = true;
    });
  }

  dispose(): void {
    this.meshes.forEach((m) => m.geometry.dispose());
    this.o.material.dispose();
  }
}

export function heightTexture(f: Heightfield): THREE.DataTexture {
  const t = new THREE.DataTexture(f.data as Float32Array<ArrayBuffer>, f.n, f.n, THREE.RedFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

/** Half-float normals (x, z): 8 bits would band on a putting green in low sun. */
export function normalTexture(f: Heightfield, anisotropy: number): THREE.DataTexture {
  const n = f.n;
  const out = new Uint16Array(n * n * 2);
  const toHalf = THREE.DataUtils.toHalfFloat;
  const h = f.data;
  const k = 1 / (2 * f.cell);
  for (let j = 0, i = 0; j < n; j++) {
    const up = j ? -n : 0;
    const dn = j < n - 1 ? n : 0;
    for (let c = 0; c < n; c++, i++) {
      const gx = (h[i + (c < n - 1 ? 1 : 0)]! - h[i - (c ? 1 : 0)]!) * k;
      const gz = (h[i + dn]! - h[i + up]!) * k;
      const s = 1 / Math.sqrt(1 + gx * gx + gz * gz);
      out[i * 2] = toHalf(-gx * s);
      out[i * 2 + 1] = toHalf(-gz * s);
    }
  }
  const t = new THREE.DataTexture(out, n, n, THREE.RGFormat, THREE.HalfFloatType);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

export function planesTexture(p: Uint8Array[], n: number, mips = true): THREE.DataTexture {
  const t = new THREE.DataTexture(interleave(p), n, n, THREE.RGBAFormat);
  t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = mips;
  t.needsUpdate = true;
  return t;
}

/** Order of the layers in the ground detail arrays; tools/textures/ground.py packs them this way. */
export const DETAIL = ['turf', 'grass', 'dry', 'litter', 'sinter', 'rock', 'sand', 'gravel'] as const;

export interface GroundTextures {
  /** RGB: albedo divided by its mean and halved; A: height. */
  color: THREE.DataArrayTexture;
  /** RG: normal xy, B: roughness, A: occlusion. */
  normal: THREE.DataArrayTexture;
}

/** Linear albedo of each cut. Grass blades take the same tones. */
export const TURF = {
  green: [0.082, 0.142, 0.036],
  fairway: [0.066, 0.115, 0.027],
  firstCut: [0.052, 0.088, 0.022],
  rough: [0.052, 0.079, 0.021],
  roughDry: [0.098, 0.092, 0.038],
} as const;
const glsl = (c: readonly number[]) => `vec3(${c.join(', ')})`;

/** Near and far plane of the projection the distant rings use, see Eye in world.ts. */
const FAR_NEAR = 700;
const FAR_FAR = 130000;

const VERTEX_HEAD = /* glsl */ `
#include <common>
attribute vec4 aChunk;
uniform highp sampler2D uHeight;
uniform vec3 uField; // posts per side, side in metres, skirt depth
varying vec2 vXZ;
float postAt(ivec2 p) { return texelFetch(uHeight, clamp(p, ivec2(0), ivec2(int(uField.x) - 1)), 0).r; }
vec4 crw(float t) {
  float t2 = t * t, t3 = t2 * t;
  return vec4(-0.5 * t3 + t2 - 0.5 * t, 1.5 * t3 - 2.5 * t2 + 1.0, -1.5 * t3 + 2.0 * t2 + 0.5 * t, 0.5 * t3 - 0.5 * t2);
}
float groundAt(vec2 xz, float spacing) {
  vec2 u = (xz / uField.y + 0.5) * (uField.x - 1.0);
  ivec2 i = ivec2(floor(u + 1e-4));
  vec2 f = max(u - vec2(i), 0.0);
  if (f.x < 1e-3 && f.y < 1e-3) return postAt(i);
  // Between posts: the same Catmull-Rom patch the physics rolls on.
  vec4 a = crw(f.x), b = crw(f.y);
  float y = 0.0;
  for (int r = 0; r < 4; r++) {
    vec4 h = vec4(postAt(i + ivec2(-1, r - 1)), postAt(i + ivec2(0, r - 1)), postAt(i + ivec2(1, r - 1)), postAt(i + ivec2(2, r - 1)));
    y += dot(h, a) * b[r];
  }
  return y;
}
`;

const FRAGMENT_HEAD = /* glsl */ `
#include <common>
precision highp sampler2DArray;
varying vec2 vXZ;
uniform sampler2D uPhoto;
uniform sampler2D uNormals;
uniform vec3 uField;
uniform vec4 uGrade; // gain, saturation, gamma, detail strength
#ifdef HOLE
uniform sampler2D uMasks;
uniform sampler2D uCover;
uniform sampler2DArray uDetail;
uniform sampler2DArray uDetailN;
uniform vec3 uMow; // direction of play (x, z), stripe width
uniform float uTurfTone;
uniform vec3 uSand;
#else
uniform sampler2D uRingLight, uRingWater;
uniform vec3 uRing; // which ring this is: one of 4 km, 32 km, 131 km
#endif
uniform vec3 uWind;
float hash12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { return vnoise(p) * 0.55 + vnoise(p * 2.13 + 7.1) * 0.28 + vnoise(p * 4.7 + 3.3) * 0.17; }
`;

const HOLE_COLOR = /* glsl */ `
  vec2 fuv = vXZ / uField.y + 0.5;
  vec3 ray0 = vRay;
  float dist = length(ray0);
  vec2 nt = texture2D(uNormals, (fuv * (uField.x - 1.0) + 0.5) / uField.x).rg;
  vec3 groundN = vec3(nt.x, sqrt(max(1.0 - dot(nt, nt), 0.0)), nt.y);
  vec3 photo = texture2D(uPhoto, vec2(fuv.x, 1.0 - fuv.y)).rgb;
  photo = pow(photo, vec3(uGrade.z)) * uGrade.x;
  photo = max(mix(vec3(dot(photo, vec3(0.2126, 0.7152, 0.0722))), photo, uGrade.y), 0.0);
  vec4 sd = (texture2D(uMasks, fuv) * 255.0 - 128.0) / 16.0;
  vec4 cov = texture2D(uCover, fuv);
  float waterM = smoothstep(0.35, 0.65, texture2D(uLightMap, fuv).b);

  // Jitter mask edges by a hand's width so mown lines are crisp but not vector-perfect.
  float jit = (fbm(vXZ * 2.7) - 0.5) * 0.35;
  float wide = max(fwidth(sd.r), 0.02);
  float fair = smoothstep(-0.12 - wide, 0.12 + wide, sd.r + jit * 0.5);
  float cut1 = smoothstep(-3.1, -2.7, sd.r + jit) ;
  float green = smoothstep(-0.05 - wide, 0.05 + wide, sd.g);
  float fringe = smoothstep(-1.3, -1.1, sd.g + jit * 0.4);
  float sandM = smoothstep(-0.06 - wide, 0.06 + wide, sd.b + jit * 0.7) * (1.0 - green);
  float teeM = smoothstep(-0.05 - wide, 0.05 + wide, sd.a);
  float thermal = cov.b;
  float rough = max(smoothstep(-7.6, -3.2, sd.r + jit * 3.0), smoothstep(-7.6, -2.5, sd.g + jit * 3.0));
  // Tees sit in rough too, not on bare ground.
  rough = max(rough, smoothstep(-6.5, -2.5, sd.a + jit * 5.0) * 0.9);
  rough *= 1.0 - smoothstep(0.3, 0.6, thermal);
  float mown = max(max(fair, green), max(max(teeM, fringe), cut1));

  // Turf colour: each cut has its own tone, all of them tied to the light of the photo around them.
  vec3 roughC = mix(${glsl(TURF.rough)}, ${glsl(TURF.roughDry)}, fbm(vXZ * 0.21));
  // Water from the sprinklers reaches a little past the mown edge.
  float moist = max(smoothstep(-5.5, -2.9, sd.r + jit * 3.0), max(smoothstep(-3.6, -1.2, sd.g + jit * 3.0), smoothstep(-2.6, -0.3, sd.a + jit * 3.0)));
  roughC = mix(roughC, ${glsl(TURF.rough)} * 0.92, moist);
  vec3 cutC = ${glsl(TURF.firstCut)};
  vec3 fairC = ${glsl(TURF.fairway)};
  vec3 greenC = ${glsl(TURF.green)};
  // Mowing stripes: blades lean away from or toward the viewer.
  vec2 view2 = normalize(ray0.xz + 1e-4);
  vec2 md = uMow.xy, mx = vec2(-md.y, md.x);
  float s1 = smoothstep(-0.12, 0.12, sin(dot(vXZ, mx) * 3.14159 / uMow.z));
  float lean = dot(view2, md) * (s1 * 2.0 - 1.0);
  float flatV = smoothstep(0.9, 0.25, abs(normalize(ray0).y));
  float g1 = smoothstep(-0.2, 0.2, sin(dot(vXZ, normalize(md + mx)) * 3.14159 / 1.1));
  float gLean = dot(view2, normalize(md - mx)) * (g1 * 2.0 - 1.0);
  fairC *= 1.0 + 0.17 * lean * flatV;
  greenC *= 1.0 + 0.10 * gLean * flatV;
  float patchy = fbm(vXZ * 0.09) - 0.5;
  fairC *= 1.0 + 0.22 * patchy; greenC *= 1.0 + 0.07 * patchy;

  // Two strongest natural materials, blended by height.
  float dryW = max(0.0, 1.0 - cov.r - cov.g - cov.b - cov.a);
  float w[5]; w[0] = cov.g; w[1] = dryW; w[2] = cov.r; w[3] = cov.b; w[4] = cov.a;
  int a = 0; int b = 1; float wa = -1.0; float wb = -1.0;
  for (int i = 0; i < 5; i++) {
    if (w[i] > wa) { b = a; wb = wa; a = i; wa = w[i]; }
    else if (w[i] > wb) { b = i; wb = w[i]; }
  }
  float la = float(a + 1), lb = float(b + 1);
  if (mown > 0.5) { la = 0.0; lb = 0.0; }
  else if (rough > 0.5) { la = 1.0; lb = 1.0; }
  if (sandM > 0.5) { la = 6.0; lb = 6.0; }
  float near = uGrade.w * exp(-dist / 55.0);
  float scaleA = la < 0.5 ? mix(0.42, 0.2, green) : 2.6;
  // Patches of the same sheet, each shifted by its own amount and joined where they match best: no tiles in sight.
  float patchN = vnoise(vXZ * 0.55) * 7.0;
  float patchI = floor(patchN), patchF = patchN - patchI;
  vec2 offA = sin(vec2(3.0, 7.0) * patchI) * 5.3, offB = sin(vec2(3.0, 7.0) * (patchI + 1.0)) * 5.3;
  vec2 tu = vXZ / scaleA + offA, tv = vXZ / scaleA + offB;
  vec2 dx = dFdx(vXZ) / scaleA, dy = dFdy(vXZ) / scaleA;
  bool two = near > 0.04 && patchF > 0.3 && patchF < 0.7;
  if (patchF >= 0.7) tu = tv;
  vec4 da = textureGrad(uDetail, vec3(tu, la), dx, dy);
  vec4 na = textureGrad(uDetailN, vec3(tu, la), dx, dy);
  if (two) {
    vec4 d2 = textureGrad(uDetail, vec3(tv, la), dx, dy);
    float k = smoothstep(0.3, 0.7, patchF + 0.6 * (d2.a - da.a) * (0.2 - abs(patchF - 0.5)) * 5.0);
    da = mix(da, d2, k);
    na = mix(na, textureGrad(uDetailN, vec3(tv, la), dx, dy), k);
  }
  float bl = 0.0;
  if (la != lb) {
    vec4 db = textureGrad(uDetail, vec3(tu, lb), dx, dy);
    float k = wb / max(wa + wb, 1e-3);
    bl = smoothstep(-0.12, 0.12, (k - 0.5) * 1.4 + (db.a - da.a) * 0.5);
    da = mix(da, db, bl);
    na = mix(na, textureGrad(uDetailN, vec3(tu, lb), dx, dy), bl);
  }
  // Steep faces: the same rock seen from the side, so that it does not smear down the slope.
  vec3 cliffN = vec3(0.0);
  float cliff = smoothstep(0.26, 0.44, 1.0 - groundN.y) * (1.0 - max(mown, sandM));
  if (cliff > 0.0) {
    vec3 wp = cameraPosition + vRay;
    float rockL = a == 3 ? 4.0 : 5.0;
    float kx = smoothstep(0.35, 0.65, abs(groundN.x) / (abs(groundN.x) + abs(groundN.z) + 1e-4));
    vec4 cx = textureGrad(uDetail, vec3(wp.zy / 3.4, rockL), dFdx(wp.zy) / 3.4, dFdy(wp.zy) / 3.4);
    vec4 cz = textureGrad(uDetail, vec3(wp.xy / 3.4, rockL), dFdx(wp.xy) / 3.4, dFdy(wp.xy) / 3.4);
    vec4 ox = textureGrad(uDetailN, vec3(wp.zy / 3.4, rockL), dFdx(wp.zy) / 3.4, dFdy(wp.zy) / 3.4);
    vec4 oz = textureGrad(uDetailN, vec3(wp.xy / 3.4, rockL), dFdx(wp.xy) / 3.4, dFdy(wp.xy) / 3.4);
    da = mix(da, mix(cz, cx, kx), cliff);
    vec4 on = mix(oz, ox, kx);
    cliffN = mix(vec3(oz.r * 2.0 - 1.0, oz.g * 2.0 - 1.0, 0.0), vec3(0.0, ox.g * 2.0 - 1.0, ox.r * 2.0 - 1.0), kx) * cliff;
    na = mix(na, vec4(0.5, 0.5, on.b, on.a), cliff);
  }
  // Sinter is a fine pale crust; the source photo is far more broken than the real terrace.
  float soft = (a == 3 ? 1.0 - bl : 0.0) + (b == 3 && la != lb ? bl : 0.0);
  soft *= (1.0 - max(max(mown, rough), sandM)) * (1.0 - cliff);
  da.rgb = mix(da.rgb, vec3(0.5), soft * 0.62);
  na.rg = mix(na.rg, vec2(0.5), soft * 0.55);
  // A second, much larger sample keeps texture alive at mid distance.
  vec4 dm = textureGrad(uDetail, vec3(vXZ / 17.0, la), dFdx(vXZ) / 17.0, dFdy(vXZ) / 17.0);
  // Mown turf seen from further off is a soft, uneven nap, without the shape of a blade.
  dm.rgb = mix(dm.rgb, vec3(0.5) + (fbm(vXZ * vec2(2.6, 2.1)) - 0.5) * 0.34 + (fbm(vXZ * vec2(11.0, 9.0)) - 0.5) * mix(0.55, 0.3, green) * exp(-dist / 24.0), mown);
  float mid = uGrade.w * exp(-dist / 260.0) * 0.6;
  vec3 det = mix(vec3(1.0), da.rgb * 2.0, near) * mix(vec3(1.0), dm.rgb * 2.0, mid);

  vec3 base = photo;
  base = mix(base, roughC * uTurfTone, rough * mix(0.8, 0.98, moist));
  // Colour turns where the texture does, or straw-coloured turf shows as a pale line.
  base = mix(base, cutC * uTurfTone, smoothstep(0.22, 0.48, cut1));
  base = mix(base, fairC * uTurfTone, fair);
  base = mix(base, fairC * 1.03 * uTurfTone, smoothstep(0.22, 0.48, fringe));
  base = mix(base, fairC * 1.06 * uTurfTone, smoothstep(0.22, 0.48, teeM));
  base = mix(base, greenC * uTurfTone, green);
  base = mix(base, uSand, sandM);
  float turf = max(mown, rough * 0.7) * (1.0 - sandM);
  det = mix(det, mix(vec3(1.0), det, 0.62), max(fair, cut1));
  det = mix(det, mix(vec3(1.0), det, 0.55), max(green, teeM));
  diffuseColor.rgb = base * mix(det, vec3(1.0), waterM);
  // Sand is darker and cooler just under the lip.
  diffuseColor.rgb *= 1.0 - 0.25 * sandM * smoothstep(0.8, 0.0, sd.b);
`;

const RING_COLOR = /* glsl */ `
  vec2 fuv = vXZ / uField.y + 0.5;
  vec2 nt = texture2D(uNormals, (fuv * (uField.x - 1.0) + 0.5) / uField.x).rg;
  vec3 groundN = vec3(nt.x, sqrt(max(1.0 - dot(nt, nt), 0.0)), nt.y);
  vec3 photo = texture2D(uPhoto, vec2(fuv.x, 1.0 - fuv.y)).rgb;
  photo = pow(photo, vec3(uGrade.z)) * uGrade.x;
  photo = max(mix(vec3(dot(photo, vec3(0.2126, 0.7152, 0.0722))), photo, uGrade.y), 0.0);
  float grain = fbm(vXZ / (uField.y / 700.0));
  diffuseColor.rgb = photo * (0.82 + 0.36 * grain);
  vec4 rl = texture2D(uRingLight, fuv), rw = texture2D(uRingWater, fuv);
  vec2 ringL = vec2(dot(vec3(rl.rb, rw.a), uRing), dot(vec3(rl.ga, 0.95), uRing));
  float waterM = smoothstep(0.35, 0.65, dot(rw.rgb, uRing)), thermalNear = 0.0;
`;

const WATER_OUT = /* glsl */ `
  if (waterM > 0.01) {
    float hot = smoothstep(0.35, 0.75, thermalNear);
    vec2 wv = vXZ;
    // Waves smaller than a pixel turn into roughness instead of sparkle.
    float foot = max(length(dFdx(vXZ)), length(dFdy(vXZ)));
    float wA = 1.0 - smoothstep(0.25, 1.6, foot), wB = 1.0 - smoothstep(0.06, 0.4, foot);
    float amp = mix(0.10, 0.014, hot);
    float rough2 = amp * (1.0 - 0.5 * wA - 0.5 * wB);
    vec2 e = vec2(max(0.12, foot), 0.0);
    vec2 f1 = uWind.xz * 0.12 * uTime, f2 = vec2(-uWind.z, uWind.x) * 0.07 * uTime;
    #define WAVE(q) (fbm((q) * 0.55 - f1) * 0.7 * wA + fbm((q) * 1.9 + f2) * 0.3 * wB)
    float h0 = WAVE(wv);
    vec2 g = vec2(WAVE(wv + e.xy) - h0, WAVE(wv + e.yx) - h0) / e.x;
    vec3 wn = normalize(vec3(-g.x * amp, 1.0, -g.y * amp) + vec3(groundN.x, 0.0, groundN.z));
    vec3 vd = normalize(vRay);
    // Rough water never reaches full grazing reflection: wave faces tilt toward the viewer.
    float fres = 0.02 + 0.98 * pow(1.0 - max(dot(-vd, wn), rough2 * 1.6), 5.0);
    vec3 rd = reflect(vd, wn); rd.y = abs(rd.y) + rough2 * 0.8;
    vec3 sky = textureLod(uSkyMap, skyUv(normalize(rd)), 1.0 + rough2 * 28.0).rgb;
    // The far bank: where the sky is hemmed in, low reflections see trees and slope instead.
    float bank = smoothstep(0.09, -0.05, rd.y - (1.0 - bakedL.g) * 0.9 - 0.04);
    sky = mix(sky, vec3(0.030, 0.042, 0.022) * uSunColor * 0.16, bank * 0.85);
    vec3 hv = normalize(uSunDir - vd);
    float nh = max(dot(wn, hv), 0.0);
    float gp = mix(900.0, 2400.0, hot) / (1.0 + rough2 * 160.0);
    float glint = pow(nh, gp) * gp * 0.042 * mix(bakedL.r, 1.0, liveL) * cloudL * step(0.0, uSunDir.y);
    vec3 body = photo * mix(vec3(0.62, 0.78, 0.80), vec3(1.0, 1.06, 1.08), hot);
    vec3 lit = body * (uSunColor * max(uSunDir.y, 0.0) * bakedL.r * cloudL + 3.14159 * textureLod(uSkyMap, vec2(0.5, 0.9), 6.0).rgb * bakedL.g) * 0.318;
    vec3 wc = mix(lit, sky, fres) + uSunColor * glint * fres;
    outgoingLight = mix(outgoingLight, wc, waterM);
  }
`;

function patchTerrain(uniforms: Record<string, THREE.IUniform>, hole: boolean, distant: boolean) {
  return (s: THREE.WebGLProgramParametersWithUniforms) => {
    Object.assign(s.uniforms, uniforms);
    const def = hole ? '#define HOLE\n' : '';
    s.vertexShader = s.vertexShader
      .replace('#include <common>', VERTEX_HEAD)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
      .replace(
        '#include <begin_vertex>',
        `vXZ = aChunk.xy + position.xz * aChunk.z;
         vec3 transformed = vec3(vXZ.x, groundAt(vXZ, aChunk.w) - position.y * uField.z, vXZ.y);
         ${hole ? '' : '// The Earth falls away, a little less than it should because air bends light.\n transformed.y -= dot(vXZ, vXZ) * 6.83e-8;'}`,
      );
    if (distant) {
      const [n, f] = [FAR_NEAR, FAR_FAR];
      s.vertexShader = s.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
         gl_Position.z = 0.9 * gl_Position.w + 0.1 * (${((f + n) / (f - n)).toFixed(8)} * gl_Position.w - ${((2 * f * n) / (f - n)).toFixed(4)});`,
      );
    }
    s.fragmentShader =
      def +
      s.fragmentShader
        .replace('#include <common>', FRAGMENT_HEAD)
        .replace('#include <map_fragment>', hole ? HOLE_COLOR : RING_COLOR)
        .replace(
          '#include <roughnessmap_fragment>',
          hole
            ? `float roughnessFactor = mix(0.95, clamp(na.b * 1.1, 0.35, 1.0), near);
               roughnessFactor = mix(roughnessFactor, 0.9, min(turf * 1.7, 1.0));`
            : 'float roughnessFactor = 0.97;',
        )
        .replace(
          '#include <normal_fragment_maps>',
          `${
             hole
               ? `vec2 dn = (na.rg * 2.0 - 1.0) * near * mix(1.0, 0.35, max(green, teeM)) * (1.0 - waterM);
                  // Raked sand.
                  dn += sandM * smoothstep(0.03, 0.008, max(length(dFdx(vXZ)), length(dFdy(vXZ)))) * 0.3 * vec2(cos(length(vXZ - floor(vXZ / 40.0) * 40.0) * 42.0), 0.0);
                  vec3 wnrm = normalize(groundN + vec3(dn.x, 0.0, dn.y) + cliffN * near * 1.2);
                  float thermalNear = max(thermal, texture2D(uCover, fuv, 4.0).b);`
               : `// The photo is sharper than the 10 m survey: read small relief from its brightness.
                  float lum = dot(photo, vec3(0.333));
                  vec2 rel = vec2(dFdx(lum), dFdy(lum));
                  vec3 wnrm = normalize(groundN + vec3(grain - 0.5, 0.0, fbm(vXZ / (uField.y / 700.0) + 9.0) - 0.5) * 0.35);`
           }
           normal = normalize((viewMatrix * vec4(wnrm, 0.0)).xyz);`,
        )
        .replace('#include <opaque_fragment>', `${WATER_OUT}\n#include <opaque_fragment>`);
    if (!hole) {
      s.fragmentShader = s.fragmentShader.replace(
        'reflectedLight.directDiffuse *= mix(bakedL.r, 1.0, liveL) * cloudL;',
        'bakedL = vec3(ringL, 0.0); liveL = 0.0; reflectedLight.directDiffuse *= bakedL.r * cloudL;',
      );
    }
    // Rough ground hides its own grazing highlights: blades and crumbs stand in each other's way.
    s.fragmentShader = s.fragmentShader.replace(
      '#include <aomap_fragment>',
      `#include <aomap_fragment>
       float gloss = ${hole ? 'mix(0.3, 0.07, turf)' : '0.15'};
       reflectedLight.directSpecular *= gloss;
       reflectedLight.indirectSpecular *= gloss;`,
    );
    if (hole) {
      // Detail occlusion, and light through grass blades seen against the sun.
      s.fragmentShader = s.fragmentShader.replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
         float back = pow(max(dot(normalize(vRay), uSunDir), 0.0), 3.0) * turf * (1.0 - waterM);
         reflectedLight.directDiffuse *= mix(vec3(1.0), vec3(1.42, 1.46, 1.1), back);
         reflectedLight.indirectDiffuse *= mix(1.0, na.a, near);`,
      );
    }
  };
}

const SAND = { pale: [0.56, 0.47, 0.33], black: [0.052, 0.05, 0.052], ochre: [0.44, 0.29, 0.15] } as const;

export interface GroundAssets {
  photo: THREE.Texture;
  ring4: { field: Heightfield; photo: THREE.Texture };
  ring32: { field: Heightfield; photo: THREE.Texture };
  ring128: { field: Heightfield; photo: THREE.Texture } | null;
  /** ring4 sun, ring4 sky, ring32 sun, ring32 sky */
  ringLight: Uint8Array[];
  /** Water in ring4, ring32 and ring128, then ring128 sun. */
  ringWater: Uint8Array[];
  detail: GroundTextures;
}

/** The hole at 1 m, then 4 km around it at 8 m, 33 km at 64 m and 131 km at 256 m: near rough to far ranges in one surface. */
export class Terrain {
  readonly group = new THREE.Group();
  private readonly layers: TerrainLayer[];
  private readonly textures: THREE.Texture[] = [];
  private readonly frustum = new THREE.Frustum();
  private readonly m = new THREE.Matrix4();

  constructor(hole: Hole, a: GroundAssets, q: Quality) {
    const n = hole.n;
    const keep = <T extends THREE.Texture>(t: T) => (this.textures.push(t), t);
    const light = keep(planesTexture(hole.light, n));
    shared.uLightMap.value = light;
    shared.uHoleSize.value = n;
    const pins = hole.json.pins[0]!;
    const tee = Object.values(hole.json.tees)[0]!;
    const play = ((heading(tee.at, [pins[0], pins[1]]) + 0) * Math.PI) / 180;
    const make = (field: Heightfield, photo: THREE.Texture, skirt: number, extra: Record<string, THREE.IUniform>, kind: 'hole' | 'ring' | 'far') =>
      attach(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), {
        key: kind,
        patch: patchTerrain(
          {
            uHeight: { value: keep(heightTexture(field)) },
            uNormals: { value: keep(normalTexture(field, q.anisotropy)) },
            uField: { value: new THREE.Vector3(field.n, field.size, skirt) },
            uPhoto: { value: photo },
            uWind: shared.uWind,
            ...extra,
          },
          kind === 'hole',
          kind === 'far',
        ),
      });
    const cover = keep(planesTexture(hole.cover, n));
    const masks = keep(planesTexture(['fairway', 'green', 'sand', 'tee'].map((k) => hole.masks[k as 'fairway']), n));
    masks.anisotropy = q.anisotropy;
    const ringLight = keep(planesTexture(a.ringLight, Math.sqrt(a.ringLight[0]!.length)));
    const ringWater = keep(planesTexture(a.ringWater, Math.sqrt(a.ringWater[0]!.length)));
    const grade = { value: new THREE.Vector4(0.92, 1.18, 1.12, 1) };
    // Satellite pixels are darker and flatter than the aerial photo: lift them to match.
    const space = { value: new THREE.Vector4(1.0, 1.12, 1.0, 1) };
    const which = (x: number, y: number, z: number) => ({ uRingLight: { value: ringLight }, uRingWater: { value: ringWater }, uRing: { value: new THREE.Vector3(x, y, z) } });
    this.layers = [
      new TerrainLayer({
        field: hole.ground,
        chunk: 64,
        hole: 0,
        skirt: 6,
        lods: [
          { cells: 128, reach: 34 },
          { cells: 64, reach: 110 },
          { cells: 32, reach: 260 },
          { cells: 16, reach: 9e9 },
        ],
        material: make(hole.ground, a.photo, 6, {
          uGrade: grade,
          uMasks: { value: masks },
          uCover: { value: cover },
          uDetail: { value: a.detail.color },
          uDetailN: { value: a.detail.normal },
          uMow: { value: new THREE.Vector3(Math.sin(play), -Math.cos(play), 5.5) },
          uTurfTone: { value: 1 },
          uSand: { value: new THREE.Color(...SAND[hole.json.sand ?? 'pale']) },
        }, 'hole'),
      }),
      new TerrainLayer({
        field: a.ring4.field,
        chunk: 512,
        hole: n / 2,
        skirt: 40,
        lods: [
          { cells: 64, reach: 700 },
          { cells: 32, reach: 1500 },
          { cells: 16, reach: 9e9 },
        ],
        material: make(a.ring4.field, a.ring4.photo, 40, { uGrade: grade, ...which(1, 0, 0) }, 'ring'),
      }),
      new TerrainLayer({
        field: a.ring32.field,
        chunk: 2048,
        hole: a.ring4.field.size / 2,
        skirt: 200,
        lods: [
          { cells: 32, reach: 9000 },
          { cells: 16, reach: 9e9 },
        ],
        material: make(a.ring32.field, a.ring32.photo, 200, { uGrade: space, ...which(0, 1, 0) }, 'far'),
      }),
    ];
    this.textures.push(a.photo, a.ring4.photo, a.ring32.photo);
    if (a.ring128) {
      this.textures.push(a.ring128.photo);
      this.layers.push(
        new TerrainLayer({
          field: a.ring128.field,
          chunk: 8192,
          hole: a.ring32.field.size / 2,
          skirt: 500,
          lods: [
            { cells: 32, reach: 40000 },
            { cells: 16, reach: 9e9 },
          ],
          material: make(a.ring128.field, a.ring128.photo, 500, { uGrade: space, ...which(0, 0, 1) }, 'far'),
        }),
      );
    }
    // Nearest first, so that hidden country costs nothing.
    this.layers.forEach((l, i) => {
      this.group.add(l.group);
      l.group.children.forEach((m) => (m.renderOrder = i));
    });
  }

  update(cam: THREE.PerspectiveCamera, q: Quality): void {
    this.frustum.setFromProjectionMatrix(this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    for (const l of this.layers) l.update(cam, this.frustum, q.terrainDetail);
  }

  dispose(): void {
    this.layers.forEach((l) => l.dispose());
    this.textures.forEach((t) => t.dispose());
  }
}
