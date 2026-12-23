/**
 * The forest. Every tree the lidar found stands where it stands, as tall and as wide as it is:
 * full mesh near the camera, light mesh further out, then pictures of the full mesh (impostors) that are
 * taken at load time by this very GPU from 16 sides. Beyond the hole's square, groups of the same pictures
 * cover the hills where the aerial photo shows trees.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { httpFetcher, type Hole } from '../course/hole.ts';
import type { Heightfield } from '../course/heightfield.ts';
import { planes8 } from '../course/planes.ts';
import { TreeKind } from '../course/trees.ts';
import {
  bytes,
  Chunks,
  cutoutTexture,
  plantDepth,
  plantGeometry,
  plantMaterial,
  rawTexture,
  STRIDE,
  Swarm,
  textureTarget,
} from './flora.ts';
import { loadModel } from './models.ts';
import type { Tier } from './quality.ts';
import { ringGround } from './sector.ts';
import { shared } from './shared.ts';
import type { Actor, World } from './world.ts';

/** Order of the models; the index is what impostors and instances carry. */
const MODELS = [
  'lodgepole_0',
  'lodgepole_1',
  'lodgepole_2',
  'spruce_0',
  'spruce_1',
  'spruce_2',
  'snag_0',
  'snag_1',
  'snag_2',
  'young_0',
  'young_1',
  'young_2',
] as const;
const CHUNK = 32;
const RING_CHUNK = 256;
/** Share of a distance over which two levels of detail are mixed. */
const BAND = 0.12;

interface FarSpec {
  views: number;
  /** Camera elevations of the picture rows, degrees. */
  rows: number[];
  w: number;
  h: number;
  /** Models side by side in the atlas. */
  across: number;
  branches: number;
}
const FAR: Record<Tier, FarSpec> = {
  low: { views: 8, rows: [4, 32], w: 48, h: 192, across: 4, branches: 1024 },
  medium: { views: 12, rows: [2, 24, 52], w: 48, h: 192, across: 4, branches: 1024 },
  high: { views: 16, rows: [2, 24, 52], w: 64, h: 256, across: 4, branches: 2048 },
};

interface Model {
  name: string;
  height: number;
  radius: number;
  lods: [THREE.BufferGeometry, THREE.BufferGeometry];
}

async function loadModels(): Promise<Model[]> {
  const g = await loadModel('flora-trees');
  g.scene.updateMatrixWorld(true);
  return MODELS.map((name) => {
    const lods = [0, 1].map((l) => {
      const m = g.scene.getObjectByName(`${name}_lod${l}`) as THREE.Mesh;
      return plantGeometry(m);
    }) as Model['lods'];
    const node = g.scene.getObjectByName(`${name}_lod0`)!;
    return { name, height: node.userData.height as number, radius: node.userData.radius as number, lods };
  });
}

// aA: foot xyz, yaw    aB: height scale, crown scale, fade, random    aC: shade line, sky at the foot, height, model
const MESH_HEAD = /* glsl */ `
attribute vec4 aA;
attribute vec4 aB;
attribute vec4 aC;
attribute vec4 aFlora; // openness, flex, phase, trunk
varying vec2 vUvT;
varying float vFade;
`;
const TREE_TINT = /* glsl */ `
vec3 treeTint(float r) {
  float a = fract(r * 7.13), b = fract(r * 31.7);
  return mix(vec3(0.90, 0.97, 0.96), vec3(1.10, 1.03, 0.90), a) * (0.84 + 0.32 * b);
}
/** Bend of the whole stem, metres at height y of a tree H tall. */
vec2 sway(vec2 foot, float y, float H, float r) {
  float k = y / 20.0, g = gustAt(foot), w = length(uWind.xz);
  float f = 1.9 - 0.045 * H;
  float a = (0.10 + 0.05 * w * g) * k * k;
  vec2 d = uWind.xz / max(w, 0.1);
  return d * a * (0.6 + sin(uTime * f + r * 40.0)) + vec2(-d.y, d.x) * a * 0.5 * sin(uTime * f * 1.13 + r * 91.0);
}
`;
const MESH_VERTEX = /* glsl */ `
  float cy = cos(aA.w), sy = sin(aA.w);
  mat2 yaw = mat2(cy, -sy, sy, cy);
  vec3 q = position;
  q.xz *= mix(aB.y, aB.x, aFlora.w);
  q.y *= aB.x;
  q.xz = yaw * q.xz;
  plantN = vec3(normal); plantN.xz = yaw * plantN.xz;
  float ty = max(q.y, 0.0);
  vec2 sw = sway(aA.xz, ty, aC.z, aB.w);
  float gust = gustAt(aA.xz + q.xz);
  float flut = aFlora.y * (1.0 - aFlora.w) * (0.012 + 0.010 * length(uWind.xz) * gust);
  float ph = aFlora.z * 40.0 + aB.w * 17.0;
  q += vec3(sin(uTime * 2.3 + ph), sin(uTime * 3.1 + ph * 1.7) * 1.3, cos(uTime * 2.7 + ph)) * flut;
  q.xz += sw;
  plantP = aA.xyz + q;
  vUvT = uv;
  vFade = aB.z;
`;

const MESH_LIGHT = /* glsl */ `
  float t = ty / aC.z;
  float inside = mix(aC.y, 1.0, smoothstep(0.15, 0.9, t));
  vPlant = vec4(aFlora.x * mix(0.72, 1.0, inside), smoothstep(aC.x - 0.14, aC.x + 0.14, t), inside, 1.0 - aFlora.w);
  vTint = mix(treeTint(aB.w), vec3(0.85 + 0.3 * fract(aB.w * 13.7)), aFlora.w);
  plantSky();
`;

const MESH_FRAGMENT_HEAD = /* glsl */ `
varying vec2 vUvT;
varying float vFade;
uniform sampler2D uBranch;
uniform sampler2D uBranchN;
uniform float uBranchSize;
uniform vec4 uSee; // a tree hides nothing within this sphere around the camera: strength in w
`;
const MESH_FRAGMENT = /* glsl */ `
  if (vFade < 1.0 && dithered(vFade)) discard;
  // Never a needle in the lens.
  float close = length(vRay);
  if (close < 1.2 && ign(gl_FragCoord.xy + 7.0) > smoothstep(0.35, 1.2, close)) discard;
  vec4 tx = texture2D(uBranch, vUvT);
  vec2 dx = dFdx(vUvT), dy = dFdy(vUvT);
  // Averaged alpha gets thin: strengthen it with each mip so that crowns keep their mass. Close by, cut deeper,
  // so that single needles show instead of a filled outline.
  float lod = max(0.5 * log2(max(dot(dx, dx), dot(dy, dy)) * uBranchSize * uBranchSize), 0.0);
  diffuseColor = vec4(tx.rgb * tx.rgb * vTint, tx.a * (mix(0.74, 1.0, min(lod * 0.5, 1.0)) + 0.28 * max(lod - 2.0, 0.0)));
#ifdef PLANT_NORMALS
  vec3 e1 = dFdx(vRay), e2 = dFdy(vRay);
  vec3 r1 = cross(e2, plantNormal), r2 = cross(plantNormal, e1);
  float det = dot(e1, r1);
  vec3 T = (dx.x * r1 + dy.x * r2) * sign(det), B = (dx.y * r1 + dy.y * r2) * sign(det);
  float k = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
  vec2 nt = texture2D(uBranchN, vUvT).xy * 2.0 - 1.0;
  plantNormal = normalize(plantNormal + (T * nt.x + B * nt.y) * k * mix(1.1, 0.7, plantLeaf));
#endif
`;

const FAR_HEAD = /* glsl */ `
attribute vec4 aA;
attribute vec4 aB;
attribute vec4 aC;
#ifdef RING
attribute float aSlot;
#endif
uniform vec4 uModel[12]; // half width and half height of the picture, height of its centre, model height
uniform vec4 uFar;       // views, rows, models across, models down
uniform vec3 uRowAngle;  // elevations of the rows, radians
uniform vec2 uMid;       // distance where pictures take over, width of the change
varying vec4 vFar;       // uv in the two nearest views
varying vec4 vFarT;      // share of the second view, height above the foot 0-1, cos and sin of yaw
varying vec2 vShade;
varying float vFade;
`;
const FAR_VERTEX = /* glsl */ `
  vec3 foot = aA.xyz;
  float yaw = aA.w, sH = aB.x, sR = aB.y, rnd = aB.w, fade = 1.0;
#ifdef RING
  // One instance is a handful of trees on a patch of hillside.
  float rs = plantHash(aA.xz + aSlot * 7.7), rt = plantHash(aA.zx + aSlot * 3.1);
  float ra = (aSlot + rs * 0.8) * 2.39996, rr = 8.5 * sqrt((aSlot + 0.6) / 5.0);
  vec2 off = vec2(cos(ra), sin(ra)) * rr;
  foot += vec3(off.x, dot(off, aB.zw), off.y);
  float grow = 0.72 + 0.5 * rt;
  sH *= grow; sR *= grow;
  yaw = rs * 6.2831853; rnd = rt;
#endif
  vec4 M = uModel[int(aC.w + 0.5)];
  vec3 c = foot + vec3(0.0, M.z * sH, 0.0);
  vec3 toCam = cameraPosition - c;
  float dist = length(cameraPosition - aA.xyz);
  vec3 v = toCam / length(toCam);
#ifndef RING
  fade = clamp((dist - uMid.x) / uMid.y, 0.0, 1.0);
#endif
  float el = asin(clamp(v.y, -1.0, 1.0)) + (rnd - 0.5) * 0.12;
  float row = 0.0;
  if (uFar.y > 1.5 && el > 0.5 * (uRowAngle.x + uRowAngle.y)) row = 1.0;
  if (uFar.y > 2.5 && el > 0.5 * (uRowAngle.y + uRowAngle.z)) row = 2.0;
  float re = row < 0.5 ? uRowAngle.x : row < 1.5 ? uRowAngle.y : uRowAngle.z;
  vec2 hd = normalize(v.xz + vec2(1e-5, 0.0));
  float cy = cos(yaw), sy = sin(yaw);
  vec2 td = vec2(cy * hd.x - sy * hd.y, sy * hd.x + cy * hd.y); // view direction in the tree's own frame
  float az = fract(atan(td.y, td.x) / 6.2831853) * uFar.x;
  float a0 = floor(az);
  vec3 right = vec3(hd.y, 0.0, -hd.x);
  vec3 dir = vec3(hd.x * cos(re), sin(re), hd.y * cos(re));
  vec3 up = cross(dir, right);
  vec2 corner = position.xy; // -1 to 1
  float on = step(0.001, fade);
  vec3 q = right * corner.x * M.x * sR * on + up * corner.y * M.y * sH * on;
  float tall = clamp(corner.y * 0.5 + 0.5, 0.0, 1.0);
  q.xz += sway(aA.xz, tall * aC.z, aC.z, rnd);
  plantP = c + q;
  plantN = vec3(0.0, 1.0, 0.0);
  float model = floor(aC.w + 0.5);
  vec2 cell = vec2(mod(model, uFar.z), floor(model / uFar.z));
  vec2 span = 1.0 / vec2(uFar.z * uFar.x, uFar.w * uFar.y);
  vec2 inset = corner * 0.5 * 0.97 + 0.5;
  vec2 o = vec2(cell.x * uFar.x, cell.y * uFar.y + row);
  vFar = vec4((o + vec2(a0, 0.0) + inset) * span, (o + vec2(mod(a0 + 1.0, uFar.x), 0.0) + inset) * span);
  vFarT = vec4(az - a0, tall, cy, sy);
  vShade = aC.xy;
  vFade = fade;
  vPlant = vec4(1.0);
  vTint = treeTint(rnd);
  plantSky();
`;
const FAR_FRAGMENT_HEAD = /* glsl */ `
varying vec4 vFar;
varying vec4 vFarT;
varying vec2 vShade;
varying float vFade;
uniform sampler2D uFarColor;
uniform sampler2D uFarNormal;
uniform vec2 uFarSize;
`;
const FAR_FRAGMENT = /* glsl */ `
  if (vFade < 1.0 && dithered(vFade - 1.0)) discard;
  float side = smoothstep(0.2, 0.8, vFarT.x);
  vec4 tx = mix(texture2D(uFarColor, vFar.xy), texture2D(uFarColor, vFar.zw), side);
  vec2 dx = dFdx(vFar.xy) * uFarSize, dy = dFdy(vFar.xy) * uFarSize;
  float lod = max(0.5 * log2(max(dot(dx, dx), dot(dy, dy))), 0.0);
  // A bare trunk is thinner than a pixel long before its crown is. Without more weight it is cut away, and the tree hangs in the air.
  diffuseColor.a = tx.a * (1.0 + 0.08 * lod + 0.9 * max(lod - 1.0, 0.0) * (1.0 - smoothstep(0.25, 0.55, vFarT.y)));
  if (diffuseColor.a < 0.12) discard;
  vec3 col = tx.rgb / max(tx.a, 1e-3);
  col *= col;
  vec4 nx = mix(texture2D(uFarNormal, vFar.xy), texture2D(uFarNormal, vFar.zw), side) / max(tx.a, 1e-3);
  vec3 n = nx.xyz * 2.0 - 1.0;
  plantNormal = normalize(vec3(vFarT.z * n.x + vFarT.w * n.z, n.y, -vFarT.w * n.x + vFarT.z * n.z) + vec3(0.0, 1e-3, 0.0));
  plantLeaf = smoothstep(-0.02, 0.12, (col.g - col.r) / max(col.g, 1e-3));
  diffuseColor.rgb = col * mix(vec3(1.0), vTint, plantLeaf);
  float inside = mix(vShade.y, 1.0, smoothstep(0.15, 0.9, vFarT.y));
  plantOpen = min(nx.w, 1.0) * mix(0.72, 1.0, inside);
  plantSun = smoothstep(vShade.x - 0.14, vShade.x + 0.14, vFarT.y);
`;

/** Pictures of every model from all sides, taken with the model's own textures. */
class Impostors {
  readonly color: THREE.WebGLRenderTarget;
  readonly normal: THREE.WebGLRenderTarget;
  readonly uniforms: Record<string, THREE.IUniform>;
  readonly quad = new THREE.PlaneGeometry(2, 2);

  constructor(
    r: THREE.WebGLRenderer,
    models: Model[],
    branch: THREE.Texture,
    branchN: THREE.Texture,
    f: FarSpec,
    anisotropy: number,
  ) {
    const down = Math.ceil(models.length / f.across);
    const W = f.across * f.views * f.w;
    const H = down * f.rows.length * f.h;
    this.color = textureTarget(W, H, anisotropy);
    this.normal = textureTarget(W / 2, H / 2, 1);
    const boxes = models.map((m) => {
      // Crowns reach past the nominal radius; measure.
      const p = m.lods[0].getAttribute('position');
      let reach = 0;
      let top = 0;
      for (let i = 0; i < p.count; i++) {
        reach = Math.max(reach, Math.hypot(p.getX(i), p.getZ(i)));
        top = Math.max(top, p.getY(i));
      }
      const mid = top / 2;
      let half = 0;
      for (const e of f.rows)
        half = Math.max(
          half,
          mid * Math.cos((e * Math.PI) / 180) + reach * 0.8 * Math.sin((e * Math.PI) / 180),
        );
      return new THREE.Vector4(reach * 1.03, half * 1.02, mid, m.height);
    });
    const angle = f.rows.map((e) => (e * Math.PI) / 180);
    this.uniforms = {
      uModel: { value: boxes },
      uFar: { value: new THREE.Vector4(f.views, f.rows.length, f.across, down) },
      uRowAngle: { value: new THREE.Vector3(angle[0], angle[1] ?? 9, angle[2] ?? 9) },
      uFarColor: { value: this.color.texture },
      uFarNormal: { value: this.normal.texture },
      uFarSize: { value: new THREE.Vector2(W, H) },
      uMid: { value: new THREE.Vector2() },
    };
    this.shoot(r, models, boxes, branch, branchN, f);
  }

  private shoot(
    r: THREE.WebGLRenderer,
    models: Model[],
    boxes: THREE.Vector4[],
    branch: THREE.Texture,
    branchN: THREE.Texture,
    f: FarSpec,
  ): void {
    const SS = 3;
    const strip = new THREE.WebGLRenderTarget(f.views * f.w * SS, f.h * SS, {
      count: 2,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    const paint = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      side: THREE.DoubleSide,
      uniforms: { uBranch: { value: branch }, uBranchN: { value: branchN } },
      vertexShader: /* glsl */ `in vec4 aFlora; out vec2 vU; out vec3 vN; out vec3 vP; out vec4 vF;
        void main() { vU = uv; vN = normal; vP = position; vF = aFlora; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `precision highp float; in vec2 vU; in vec3 vN; in vec3 vP; in vec4 vF;
        layout(location = 0) out vec4 oC; layout(location = 1) out vec4 oN;
        uniform sampler2D uBranch, uBranchN;
        void main() {
          vec4 t = texture(uBranch, vU, -0.5);
          if (t.a < 0.42) discard;
          vec3 N = normalize(vN), e1 = dFdx(vP), e2 = dFdy(vP);
          vec2 dx = dFdx(vU), dy = dFdy(vU);
          vec3 r1 = cross(e2, N), r2 = cross(N, e1);
          float s = sign(dot(e1, r1));
          vec3 T = (dx.x * r1 + dy.x * r2) * s, B = (dx.y * r1 + dy.y * r2) * s;
          float k = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
          vec2 nt = texture(uBranchN, vU).xy * 2.0 - 1.0;
          N = normalize(N + (T * nt.x + B * nt.y) * k * mix(0.7, 1.1, vF.w));
          oC = vec4(t.rgb, 1.0);
          oN = vec4(N * 0.5 + 0.5, vF.x);
        }`,
    });
    // Box filter down to the atlas. Colour stays multiplied by coverage, so no dilation is needed.
    const shrink = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: { uMap: { value: null }, uPx: { value: new THREE.Vector2() } },
      vertexShader: 'out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uMap; uniform vec2 uPx;
        void main() { vec4 s = vec4(0.0); for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) s += texture(uMap, vUv + vec2(x, y) * uPx); o = s / 9.0; }`,
      depthTest: false,
      depthWrite: false,
    });
    const quad = new FullScreenQuad(shrink);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 200);
    const scene = new THREE.Scene();
    const mesh = new THREE.Mesh(models[0]!.lods[0], paint);
    mesh.frustumCulled = false;
    scene.add(mesh);
    const saved = {
      target: r.getRenderTarget(),
      auto: r.autoClear,
      shadows: r.shadowMap.enabled,
      color: r.getClearColor(new THREE.Color()).clone(),
      alpha: r.getClearAlpha(),
    };
    r.shadowMap.enabled = false;
    r.autoClear = false;
    r.setClearColor(0, 0);
    const atlas = [this.color, this.normal];
    for (const a of atlas) {
      a.texture.generateMipmaps = true;
      r.setRenderTarget(a);
      r.clear();
      a.texture.generateMipmaps = false;
    }
    models.forEach((m, i) => {
      mesh.geometry = m.lods[0];
      const b = boxes[i]!;
      cam.left = -b.x;
      cam.right = b.x;
      cam.top = b.y;
      cam.bottom = -b.y;
      cam.updateProjectionMatrix();
      f.rows.forEach((deg, row) => {
        const e = (deg * Math.PI) / 180;
        strip.viewport.set(0, 0, strip.width, strip.height);
        r.setRenderTarget(strip);
        r.clear();
        for (let k = 0; k < f.views; k++) {
          const a = (k / f.views) * Math.PI * 2;
          cam.position.set(
            Math.cos(a) * Math.cos(e) * 100,
            b.z + Math.sin(e) * 100,
            Math.sin(a) * Math.cos(e) * 100,
          );
          cam.lookAt(0, b.z, 0);
          cam.updateMatrixWorld();
          strip.viewport.set(k * f.w * SS, 0, f.w * SS, f.h * SS);
          r.setRenderTarget(strip);
          r.render(scene, cam);
        }
        const last = i === models.length - 1 && row === f.rows.length - 1;
        atlas.forEach((t, j) => {
          const s = j ? 2 : 1;
          shrink.uniforms.uMap!.value = strip.textures[j];
          shrink.uniforms.uPx!.value.set((s / strip.width) * 1, (s / strip.height) * 1);
          t.viewport.set(
            ((i % f.across) * f.views * f.w) / s,
            ((Math.floor(i / f.across) * f.rows.length + row) * f.h) / s,
            (f.views * f.w) / s,
            f.h / s,
          );
          t.texture.generateMipmaps = last;
          r.setRenderTarget(t);
          quad.render(r);
        });
      });
    });
    r.setRenderTarget(saved.target);
    r.autoClear = saved.auto;
    r.shadowMap.enabled = saved.shadows;
    r.setClearColor(saved.color, saved.alpha);
    strip.dispose();
    paint.dispose();
    shrink.dispose();
    quad.dispose();
    // Only their pictures were wanted: the trees that are drawn have geometries of their own.
    for (const m of models) m.lods[0].dispose();
  }

  dispose(): void {
    this.color.dispose();
    this.normal.dispose();
    this.quad.dispose();
  }
}

/** Which model stands for a tree: by kind, size, shape and how crowded it is. */
export function pickModel(kind: number, h: number, r: number, crowd: number, rnd: number): number {
  const slim = r / Math.max(h, 1);
  if (kind === TreeKind.snag) return h < 8 ? 8 : rnd < 0.42 ? 6 : rnd < 0.86 ? 7 : 8;
  if (kind === TreeKind.spruce)
    return slim < 0.11 ? 3 : slim > 0.2 ? (rnd < 0.6 ? 4 : 5) : 3 + Math.floor(rnd * 2.999);
  // Lodgepoles below about 11 m are the dense young stands that followed the fires of 1988.
  if (kind === TreeKind.young || h < 9.5 + rnd * 3)
    return h < 3.8 ? 10 : h > 7 ? (rnd < 0.7 ? 11 : 9) : rnd < 0.45 ? 9 : rnd < 0.75 ? 10 : 11;
  return crowd > 5 ? (rnd < 0.7 ? 0 : 1) : crowd > 2 ? (rnd < 0.7 ? 1 : 0) : rnd < 0.65 ? 2 : 1;
}

/** Surface height raster of ground plus crowns, to find how far up each tree is shaded by its neighbours. */
class Canopy {
  static readonly CELL = 2;
  private readonly n: number;
  private readonly half: number;
  private readonly top: Float32Array;

  constructor(hole: Hole) {
    const c = Canopy.CELL;
    const n = (this.n = Math.ceil(hole.n / c));
    this.half = hole.n / 2;
    this.top = new Float32Array(n * n);
    const g = hole.ground;
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) this.top[j * n + i] = g.post(i * c + 1, j * c + 1);
    const t = hole.trees;
    for (let k = 0; k < t.count; k++) {
      const x = t.x[k]!;
      const z = t.z[k]!;
      const y = g.height(x, z) + t.height[k]! * 0.86;
      const r = Math.min(t.radius[k]!, 2.4);
      const i0 = Math.max(Math.floor((x - r + this.half) / c), 0);
      const i1 = Math.min(Math.floor((x + r + this.half) / c), n - 1);
      const j0 = Math.max(Math.floor((z - r + this.half) / c), 0);
      const j1 = Math.min(Math.floor((z + r + this.half) / c), n - 1);
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) if (this.top[j * n + i]! < y) this.top[j * n + i] = y;
    }
  }

  /** Height above which the sun gets past everything within 170 m of (x, z). */
  shade(x: number, z: number, from: number, dx: number, dz: number, tan: number): number {
    let s = -Infinity;
    for (let d = from; d < 170; d += d < 40 ? 2 : 4) {
      const i = Math.floor((x + dx * d + this.half) / Canopy.CELL);
      const j = Math.floor((z + dz * d + this.half) / Canopy.CELL);
      if (i < 0 || j < 0 || i >= this.n || j >= this.n) break;
      s = Math.max(s, this.top[j * this.n + i]! - d * tan);
    }
    return s;
  }
}

/** Same for the hills around: height above which the sun clears the skyline of the 8 m ring. */
function hillShade(f: Heightfield, x: number, z: number, dx: number, dz: number, tan: number): number {
  let s = -Infinity;
  const h = f.size / 2;
  for (let d = 60; d < 3000; d += 8 + d * 0.02) {
    const px = x + dx * d;
    const pz = z + dz * d;
    if (Math.abs(px) > h || Math.abs(pz) > h) break;
    s = Math.max(s, f.post(Math.round((px + h) / f.cell), Math.round((pz + h) / f.cell)) - d * tan);
  }
  return s;
}

export interface ForestActor extends Actor {
  /** Trees between the camera and this point turn see-through, so the player is never hidden; null switches it off. */
  keepClear: THREE.Vector3 | null;
  /** Bytes of GPU memory held by the forest's own textures. */
  readonly textureBytes: number;
}

const hash = (x: number, z: number) => {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

class Forest implements ForestActor {
  readonly object = new THREE.Group();
  keepClear: THREE.Vector3 | null = null;
  private readonly cleared = new THREE.Vector3(NaN, NaN, NaN);
  readonly textureBytes: number;
  private readonly models: Model[];
  private readonly near: Swarm[][];
  private readonly casters: Swarm[];
  private readonly far: Swarm;
  private readonly ring: Swarm;
  private readonly far4: Impostors;
  private readonly chunks: Chunks;
  private readonly ringChunks: Chunks;
  /** All trees in chunk order, STRIDE floats each. */
  private readonly trees: Float32Array;
  private readonly clumps: Float32Array;
  private readonly materials: THREE.Material[] = [];
  private readonly targets: THREE.WebGLRenderTarget[];
  private readonly frustum = new THREE.Frustum();
  private readonly m = new THREE.Matrix4();
  private readonly seen = new THREE.Matrix4();
  private readonly lit = new THREE.Vector3(NaN);
  private readonly dNear: number;
  private readonly dMid: number;
  private readonly dFar: number;

  constructor(
    w: World,
    models: Model[],
    targets: THREE.WebGLRenderTarget[],
    ring: Heightfield,
    canopy: Uint8Array,
    light: Uint8Array,
  ) {
    const q = w.quality;
    const hole = w.hole!;
    this.models = models;
    this.targets = targets;
    this.dNear = q.treeNear;
    this.dMid = q.treeMid;
    this.dFar = q.treeFar;
    const spec = FAR[q.tier];
    const [branch, branchN] = targets as [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
    this.far4 = new Impostors(
      w.renderer,
      models,
      branch.texture,
      branchN.texture,
      spec,
      Math.min(q.anisotropy, 4),
    );
    this.far4.uniforms.uMid!.value.set(this.dMid * (1 - BAND), this.dMid * BAND);
    this.textureBytes = bytes(branch) + bytes(branchN) + bytes(this.far4.color) + bytes(this.far4.normal);

    const uniforms = {
      uBranch: { value: branch.texture },
      uBranchN: { value: branchN.texture },
      uBranchSize: { value: branch.width },
    };
    const msaa = q.msaa > 0;
    const keep = <T extends THREE.Material>(m: T) => (this.materials.push(m), m);
    const mesh = (lod: number) =>
      keep(
        plantMaterial({
          key: `tree${lod}`,
          uniforms,
          vertexHead: MESH_HEAD + TREE_TINT,
          vertex: MESH_VERTEX + MESH_LIGHT,
          fragmentHead:
            (q.tier !== 'low' && lod === 0 ? '#define PLANT_NORMALS\n' : '') +
            MESH_FRAGMENT_HEAD.replace(/uniform vec4 uSee.*\n/, ''),
          fragment: MESH_FRAGMENT,
          alphaTest: 0.42,
          msaa,
          live: true,
        }),
      );
    const depth = keep(
      plantDepth({
        key: 'tree',
        uniforms: { ...shared, ...uniforms },
        vertexHead: MESH_HEAD + TREE_TINT,
        vertex: MESH_VERTEX,
        cutHead: 'varying vec2 vUvT; uniform sampler2D uBranch;',
        cut: 'if (texture2D(uBranch, vUvT).a < 0.36) discard;',
      }),
    );
    const cap = q.tier === 'high' ? 256 : 96;
    const mats = [mesh(0), mesh(1)];
    this.near = mats.map((mat, l) =>
      models.map((m) => this.add(new Swarm(m.lods[l]!, mat, l ? cap * 3 : cap), true)),
    );
    this.casters = models.map((m) => this.add(new Swarm(m.lods[1], mats[1]!, cap), false).shadowOnly(depth));

    const farMat = (isRing: boolean) =>
      keep(
        plantMaterial({
          key: isRing ? 'ring' : 'far',
          uniforms: this.far4.uniforms,
          vertexHead: (isRing ? '#define RING\n' : '') + FAR_HEAD + TREE_TINT,
          vertex: FAR_VERTEX,
          fragmentHead: FAR_FRAGMENT_HEAD,
          fragment: FAR_FRAGMENT,
          alphaTest: 0.4,
          msaa,
        }),
      );
    const planted = this.plant(hole, ring);
    this.chunks = planted.chunks;
    this.trees = planted.data;
    const covered = this.surround(hole, ring, canopy, light, q.ringTrees);
    this.ringChunks = covered.chunks;
    this.clumps = covered.data;
    this.far = this.add(
      new Swarm(this.far4.quad, farMat(false), Math.max(this.trees.length / STRIDE, 1)),
      false,
    );
    this.ring = this.add(
      new Swarm(clumpGeometry(5), farMat(true), Math.max(this.clumps.length / STRIDE, 1)),
      false,
    );
  }

  private add(s: Swarm, receive: boolean): Swarm {
    s.mesh.receiveShadow = receive;
    this.object.add(s.mesh);
    return s;
  }

  /** Give every lidar tree a model, a size, a turn, and its light. */
  private plant(hole: Hole, ring: Heightfield): { chunks: Chunks; data: Float32Array } {
    const t = hole.trees;
    const g = hole.ground;
    const y = new Float32Array(t.count);
    for (let i = 0; i < t.count; i++) {
      const [h, gx, gz] = g.sample(t.x[i]!, t.z[i]!);
      // On a slope the downhill side of the foot must still reach the ground.
      y[i] = h - Math.hypot(gx, gz) * 0.12;
    }
    const chunks = new Chunks(
      t.count,
      CHUNK,
      (i) => [t.x[i]!, t.z[i]!],
      (i) => [y[i]! - 1, y[i]! + t.height[i]! + 1, 2.5],
    );
    const data = new Float32Array(t.count * STRIDE);
    const canopy = new Canopy(hole);
    const s = shared.uSunDir.value;
    const flat = Math.hypot(s.x, s.z) || 1;
    const [dx, dz, tan] = [s.x / flat, s.z / flat, s.y / flat];
    let hill = 0;
    let c = 0;
    chunks.order.forEach((i, k) => {
      if (k === chunks.list[c]?.from) {
        const b = chunks.list[c++]!.box;
        hill = hillShade(ring, (b.min.x + b.max.x) / 2, (b.min.z + b.max.z) / 2, dx, dz, tan);
      }
      const x = t.x[i]!;
      const z = t.z[i]!;
      const h = t.height[i]!;
      const rnd = t.tint[i]! / 255;
      const turn = hash(x, z);
      let crowd = -1;
      t.near(x, z, 6, () => void crowd++);
      const model = pickModel(t.kind[i]!, h, t.radius[i]!, crowd, turn);
      const m = this.models[model]!;
      const sH = h / m.height;
      // Touching crowns come out of the lidar as one wide one: keep the model's figure within reason.
      const sR = THREE.MathUtils.clamp(t.radius[i]! / m.radius, sH * 0.8, sH * (model >= 9 ? 1.7 : 1.45));
      const line = Math.max(canopy.shade(x, z, 2.5 + t.radius[i]!, dx, dz, tan), hill);
      const o = k * STRIDE;
      data[o] = x;
      data[o + 1] = y[i]!;
      data[o + 2] = z;
      data[o + 3] = turn * Math.PI * 2;
      data[o + 4] = sH;
      data[o + 5] = sR;
      data[o + 6] = 1;
      data[o + 7] = rnd;
      data[o + 8] = THREE.MathUtils.clamp((line - y[i]!) / h, -0.3, 1.3);
      data[o + 9] = hole.plane(hole.light[1]!, x, z) / 255;
      data[o + 10] = h;
      data[o + 11] = model;
    });
    return { chunks, data };
  }

  /** Spread groups of trees over the wooded parts of the ring, and over corners the tree list left out. */
  private surround(
    hole: Hole,
    ring: Heightfield,
    canopy: Uint8Array,
    light: Uint8Array,
    budget: number,
  ): { chunks: Chunks; data: Float32Array } {
    const n = 512;
    const cell = ring.size / n;
    const half = ring.size / 2;
    const inner = hole.n / 2;
    const want = new Float32Array(n * n);
    const t = hole.trees;
    let sum = 0;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const c = canopy[j * n + i]! / 255;
        if (c < 0.12) continue;
        const x = (i + 0.5) * cell - half;
        const z = (j + 0.5) * cell - half;
        const out = Math.max(Math.abs(x), Math.abs(z));
        if (out < inner) {
          if (
            out < inner * 0.55 ||
            c < 0.4 ||
            hole.distance('fairway', x, z) > -7.5 ||
            hole.plane(hole.cover[0]!, x, z) < 110 ||
            hole.plane(hole.light[2]!, x, z) > 20
          )
            continue;
          let any = false;
          t.near(x, z, 13, () => void (any = true));
          if (any) continue;
        }
        // Dense where single trees can be told apart, thinner where ridges stack up behind each other.
        const d = Math.max(out - inner, 0);
        want[j * n + i] = c * (1 / (1 + (d / 520) ** 1.6) + 0.1);
        sum += want[j * n + i]!;
      }
    }
    const k = budget / Math.max(sum, 1);
    // 5 trees over 64 square metres are a closed stand; more would only cost.
    const most = 0.95;
    const at: number[] = [];
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const e = Math.min(want[j * n + i]! * k, most);
        if (e > 0 && hash(i + 0.5, j + 0.25) < e) at.push(j * n + i);
      }
    }
    const x = new Float32Array(at.length);
    const z = new Float32Array(at.length);
    at.forEach((c, i) => {
      x[i] = ((c % n) + 0.2 + 0.6 * hash(c, 1.5)) * cell - half;
      z[i] = (Math.floor(c / n) + 0.2 + 0.6 * hash(c, 2.5)) * cell - half;
    });
    const ground = (i: number) =>
      (Math.max(Math.abs(x[i]!), Math.abs(z[i]!)) < inner - 1 ? hole.ground : ring).sample(x[i]!, z[i]!);
    const y = Float32Array.from(x, (_, i) => ground(i)[0]);
    const chunks = new Chunks(
      at.length,
      RING_CHUNK,
      (i) => [x[i]!, z[i]!],
      (i) => [y[i]! - 6, y[i]! + 30, 10],
    );
    const data = new Float32Array(at.length * STRIDE);
    chunks.order.forEach((i, o) => {
      const c = at[i]!;
      const [h0, gx, gz] = ground(i);
      // Stand age changes from slope to slope; sizes and kinds come from the trees that were measured.
      const patch =
        Math.floor(x[i]! / 190 + 3 * hash(Math.floor(z[i]! / 230), 7)) * 57 + Math.floor(z[i]! / 210);
      let pick = -1;
      let h = 11;
      let kind: number = TreeKind.lodgepole;
      if (t.count) {
        for (let k = 0; k < 4; k++) {
          const p = Math.floor(hash(patch + k * 0.37, i * 0.713 + k) * t.count);
          // Lean toward one age within a patch.
          if (
            pick < 0 ||
            Math.abs(t.height[p]! - (6 + 14 * hash(patch, 3))) <
              Math.abs(t.height[pick]! - (6 + 14 * hash(patch, 3)))
          )
            pick = p;
        }
        h = Math.max(t.height[pick]!, 5);
        kind = t.kind[pick]!;
        if (kind === TreeKind.snag && hash(i, 4) < 0.6) kind = TreeKind.lodgepole;
      }
      const model = pickModel(kind, h, h * 0.13, 3, hash(i, 9));
      const m = this.models[model]!;
      const sH = h / m.height;
      const f = o * STRIDE;
      const sun = light[c]! / 255;
      data[f] = x[i]!;
      data[f + 1] = h0 - 0.5;
      data[f + 2] = z[i]!;
      data[f + 3] = 0;
      data[f + 4] = sH;
      data[f + 5] = sH * (1.15 + 0.35 * hash(i, 5));
      data[f + 6] = gx;
      data[f + 7] = gz;
      // In a closed stand the lower crown sits in shade; where hills block the sun, all of it does.
      data[f + 8] = THREE.MathUtils.lerp(
        1.3,
        0.1 + 0.42 * (canopy[c]! / 255),
        THREE.MathUtils.smoothstep(sun, 0.05, 0.6),
      );
      data[f + 9] = 0.45;
      data[f + 10] = h;
      data[f + 11] = model;
    });
    return { chunks, data };
  }

  update(_dt: number, w: World): void {
    const cam = w.camera;
    this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    // The player can move or be switched while the camera stands still.
    const k = this.keepClear;
    const c = this.cleared;
    const moved = k ? !(k.distanceToSquared(c) < 0.01) : !Number.isNaN(c.x);
    if (moved || !this.m.equals(this.seen)) {
      if (k) c.copy(k);
      else c.setScalar(NaN);
      this.seen.copy(this.m);
      this.frustum.setFromProjectionMatrix(this.m);
      this.cull(cam.position);
    }
    const dx = w.focus.x - this.lit.x;
    const dz = w.focus.z - this.lit.z;
    if (!(dx * dx + dz * dz < 4)) {
      this.lit.copy(w.focus);
      this.cast(w.focus, w.quality.shadowRadius);
    }
  }

  private cull(p: THREE.Vector3): void {
    const { near, far, trees } = this;
    const n1 = this.dNear * (1 - BAND);
    const m1 = this.dMid * (1 - BAND);
    const clear = this.keepClear;
    for (const l of near) for (const s of l) s.begin();
    far.begin();
    const seen: typeof this.chunks.list = [];
    for (const c of this.chunks.list) {
      c.near = c.box.distanceToPoint(p);
      if (this.frustum.intersectsBox(c.box)) seen.push(c);
    }
    // Nearest first, so that depth testing hides what stands behind.
    seen.sort((a, b) => a.near - b.near);
    for (const c of seen) {
      if (c.near < this.dMid) {
        for (let i = c.from; i < c.to; i++) {
          const o = i * STRIDE;
          const d = Math.hypot(trees[o]! - p.x, trees[o + 1]! - p.y, trees[o + 2]! - p.z);
          if (d >= this.dMid) continue;
          const model = trees[o + 11]!;
          const see = clear ? this.hides(trees, o, p, clear) : 1;
          if (d < this.dNear) {
            const s = near[0]![model]!;
            const f = d > n1 ? (this.dNear - d) / (this.dNear * BAND) : 1;
            s.data[s.push(trees, i) + 6] = see < 1 ? see : f;
          }
          // A tree in the player's way is thinned already; there the far mesh only takes over at the end of the band.
          if (d > n1 && (see === 1 || d >= this.dNear)) {
            const s = near[1]![model]!;
            // Negative: exactly the pixels that the near mesh leaves out.
            const f =
              d < this.dNear
                ? Math.min((d - this.dNear) / (this.dNear * BAND), -1e-3)
                : d > m1
                  ? 1 - (d - m1) / (this.dMid * BAND)
                  : 1;
            s.data[s.push(trees, i) + 6] = Math.min(f, see);
          }
        }
      }
      const reach = c.box.max.distanceTo(c.box.min) + c.near;
      if (reach > m1) {
        // Trees in a chunk are in random order, so its first half is a fair sample.
        const thin = c.near > this.dFar ? Math.ceil((c.to - c.from) * 0.55) : c.to - c.from;
        far.append(trees, c.from, c.from + thin);
      }
    }
    for (const l of near) for (const s of l) s.end();
    far.end();

    const ring = this.ring;
    ring.begin();
    const hills: typeof seen = [];
    for (const c of this.ringChunks.list) {
      c.near = c.box.distanceToPoint(p);
      if (this.frustum.intersectsBox(c.box)) hills.push(c);
    }
    hills.sort((a, b) => a.near - b.near);
    for (const c of hills) ring.append(this.clumps, c.from, c.to);
    ring.end();
  }

  /** How much of a tree to keep that stands on the line from the camera to the player. */
  private hides(t: Float32Array, o: number, p: THREE.Vector3, to: THREE.Vector3): number {
    const ax = to.x - p.x;
    const az = to.z - p.z;
    const l2 = ax * ax + az * az;
    const u = ((t[o]! - p.x) * ax + (t[o + 2]! - p.z) * az) / Math.max(l2, 1e-3);
    if (u < 0 || u > 0.97 || l2 > 900) return 1;
    const d = Math.hypot(t[o]! - p.x - ax * u, t[o + 2]! - p.z - az * u);
    const r = 0.5 + 0.9 * this.models[t[o + 11]!]!.radius * t[o + 5]!;
    return THREE.MathUtils.lerp(0.22, 1, THREE.MathUtils.smoothstep(d, r * 0.7, r * 1.2));
  }

  /** Trees whose shadow can fall on the area of the live shadow map. */
  private cast(at: THREE.Vector3, radius: number): void {
    const s = shared.uSunDir.value;
    const flat = Math.hypot(s.x, s.z) || 1;
    const dx = s.x / flat;
    const dz = s.z / flat;
    const run = flat / Math.max(s.y, 0.05);
    for (const c of this.casters) c.begin();
    for (const c of this.chunks.list) {
      const b = c.box;
      const cx = (b.min.x + b.max.x) / 2 - at.x;
      const cz = (b.min.z + b.max.z) / 2 - at.z;
      const far = radius + 26 + Math.min((b.max.y - b.min.y) * run, 160);
      if (cx * cx + cz * cz > far * far) continue;
      for (let i = c.from; i < c.to; i++) {
        const o = i * STRIDE;
        const x = this.trees[o]! - at.x;
        const z = this.trees[o + 2]! - at.z;
        const a = x * dx + z * dz;
        const p = Math.abs(x * dz - z * dx);
        if (p > radius + 3 || a < -radius - 3 || a > radius + Math.min(this.trees[o + 10]! * run, 150))
          continue;
        this.casters[this.trees[o + 11]!]!.push(this.trees, i);
      }
    }
    for (const c of this.casters) c.end();
  }

  dispose(): void {
    for (const s of [...this.near.flat(), ...this.casters, this.far, this.ring]) s.dispose();
    this.materials.forEach((m) => m.dispose());
    this.targets.forEach((t) => t.dispose());
    this.far4.dispose();
  }
}

function clumpGeometry(n: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const slot: number[] = [];
  const idx: number[] = [];
  for (let k = 0; k < n; k++) {
    for (const [x, y] of [
      [-1, 1],
      [1, 1],
      [-1, -1],
      [1, -1],
    ] as const) {
      pos.push(x, y, 0);
      slot.push(k);
    }
    idx.push(k * 4, k * 4 + 2, k * 4 + 1, k * 4 + 2, k * 4 + 3, k * 4 + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aSlot', new THREE.Float32BufferAttribute(slot, 1));
  g.setIndex(idx);
  return g;
}

export async function create(w: World): Promise<ForestActor> {
  const hole = w.hole!;
  const q = w.quality;
  const size = FAR[q.tier].branches;
  const at = `holes/${hole.json.id}/`;
  const { ring4, ringLight, sector } = w.land!;
  const [models, branch, normals, canopy] = await Promise.all([
    loadModels(),
    cutoutTexture(
      w.renderer,
      'flora-branches-color',
      'flora-branches-alpha',
      size,
      q.anisotropy,
      THREE.RepeatWrapping,
    ),
    rawTexture('flora-branches-normal', false),
    httpFetcher(`${at}canopy4.bin`).then((b) => planes8(b, 512, 1)),
  ]);
  const small = textureTarget(size / 2, size / 2, 1);
  small.texture.wrapT = THREE.RepeatWrapping;
  copy(w.renderer, normals, small);
  normals.dispose();
  return new Forest(w, models, [branch, small], ringGround(ring4.field, sector), canopy[0]!, ringLight[0]!);
}

function copy(r: THREE.WebGLRenderer, from: THREE.Texture, to: THREE.WebGLRenderTarget): void {
  const q = new FullScreenQuad(
    new THREE.ShaderMaterial({
      uniforms: { uMap: { value: from } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader:
        'varying vec2 vUv; uniform sampler2D uMap; void main() { gl_FragColor = texture2D(uMap, vUv); }',
      depthTest: false,
      depthWrite: false,
    }),
  );
  const prev = r.getRenderTarget();
  r.setRenderTarget(to);
  q.render(r);
  r.setRenderTarget(prev);
  q.material.dispose();
  q.dispose();
}
