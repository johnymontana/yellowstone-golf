/**
 * Pictures of trees (impostors), taken at load time by this very GPU from up to 16 sides, and the shader that shows them:
 * one tree to a picture, or five on a patch of hillside.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { plantMaterial, textureTarget } from './flora.ts';
import { LEAVES, LEAVES_FRAGMENT, TREE_TINT } from './foliage.ts';
import type { Tier } from './quality.ts';

export interface FarSpec {
  views: number;
  /** Camera elevations of the picture rows, degrees. */
  rows: number[];
  w: number;
  h: number;
  /** Models side by side in the atlas. */
  across: number;
  branches: number;
}
export const FAR: Record<Tier, FarSpec> = {
  low: { views: 8, rows: [4, 32], w: 48, h: 192, across: 4, branches: 1024 },
  medium: { views: 12, rows: [2, 24, 52], w: 48, h: 192, across: 4, branches: 1024 },
  high: { views: 16, rows: [2, 24, 52], w: 64, h: 256, across: 4, branches: 2048 },
};

export interface Model {
  name: string;
  height: number;
  radius: number;
  lods: [THREE.BufferGeometry, THREE.BufferGeometry];
}

const FAR_HEAD = /* glsl */ `
attribute vec4 aA;
attribute vec4 aB;
attribute vec4 aC;
#ifdef RING
attribute float aSlot;
#endif
uniform vec4 uModel[MODELS]; // half width and half height of the picture, height of its centre, model height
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
  float ra = (aSlot + rs * 0.8) * 2.39996, rr = aA.w * sqrt((aSlot + 0.6) / 5.0);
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
#ifdef LEAVES
  vBare = step(BARE, aC.w);
  if (vBare > 0.5) fade = step(0.5, fade); // see Stand.cull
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
#ifdef LEAVES
  vTint = leafColour(rnd, aC.w);
#else
  vTint = treeTint(rnd);
#endif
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
  float bole = 1.0 - smoothstep(0.25, 0.55, vFarT.y);
#ifdef LEAVES
  bole = max(bole, vBare);
#endif
  diffuseColor.a = tx.a * (1.0 + 0.08 * lod + 0.9 * max(lod - 1.0, 0.0) * bole);
  if (diffuseColor.a < 0.12) discard;
  vec3 col = tx.rgb / max(tx.a, 1e-3);
  col *= col;
  vec4 nx = mix(texture2D(uFarNormal, vFar.xy), texture2D(uFarNormal, vFar.zw), side) / max(tx.a, 1e-3);
  vec3 n = nx.xyz * 2.0 - 1.0;
  plantNormal = normalize(vec3(vFarT.z * n.x + vFarT.w * n.z, n.y, -vFarT.w * n.x + vFarT.z * n.z) + vec3(0.0, 1e-3, 0.0));
#ifdef LEAVES
  plantLeaf = smoothstep(0.08, 0.22, (col.g - col.r) / max(col.g, 1e-3));
  diffuseColor.rgb = mix(col, leafy(col) * vTint * glitter(vFar.xy * uFarSize * 0.5), plantLeaf);
#else
  plantLeaf = smoothstep(-0.02, 0.12, (col.g - col.r) / max(col.g, 1e-3));
  diffuseColor.rgb = col * mix(vec3(1.0), vTint, plantLeaf);
#endif
  float inside = mix(vShade.y, 1.0, smoothstep(0.15, 0.9, vFarT.y));
  plantOpen = min(nx.w, 1.0) * mix(0.72, 1.0, inside);
  plantSun = smoothstep(vShade.x - 0.14, vShade.x + 0.14, vFarT.y);
`;

/** Pictures of every model from all sides, taken with the model's own textures. */
export class Impostors {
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
    /** Share of the leaves that have fallen. */
    shed = 0,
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
    this.shoot(r, models, boxes, branch, branchN, f, shed);
  }

  private shoot(
    r: THREE.WebGLRenderer,
    models: Model[],
    boxes: THREE.Vector4[],
    branch: THREE.Texture,
    branchN: THREE.Texture,
    f: FarSpec,
    shed: number,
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
      uniforms: { uBranch: { value: branch }, uBranchN: { value: branchN }, uShed: { value: shed } },
      vertexShader: /* glsl */ `in vec4 aFlora; out vec2 vU; out vec3 vN; out vec3 vP; out vec4 vF;
        void main() { vU = uv; vN = normal; vP = position; vF = aFlora; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `precision highp float; in vec2 vU; in vec3 vN; in vec3 vP; in vec4 vF;
        layout(location = 0) out vec4 oC; layout(location = 1) out vec4 oN;
        uniform sampler2D uBranch, uBranchN;
        uniform float uShed;
        void main() {
          vec4 t = texture(uBranch, vU, -0.5);
          if (t.a < 0.42 || (uShed > 0.0 && t.g > t.r * 1.05 && texture(uBranchN, vU).b < uShed)) discard;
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

export function clumpGeometry(n: number): THREE.BufferGeometry {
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

/** Material of the pictures. `leaves`: broad leaves in the colour of the season, and bare trunks from the model `bare` on. */
export function farMaterial(o: {
  impostors: Impostors;
  models: number;
  ring: boolean;
  leaves: { bare: number; uniforms: Record<string, THREE.IUniform> } | null;
  msaa: boolean;
}): THREE.Material {
  const { ring, leaves } = o;
  const head =
    `#define MODELS ${o.models}\n` +
    (ring ? '#define RING\n' : '') +
    (leaves
      ? `#define LEAVES\n#define BARE ${(leaves.bare - 0.5).toFixed(1)}\nvarying float vBare;\n${LEAVES}`
      : '');
  return plantMaterial({
    key: `${ring ? 'ring' : 'far'}${leaves ? ':leaves' : ''}`,
    uniforms: { ...o.impostors.uniforms, ...leaves?.uniforms },
    vertexHead: head + FAR_HEAD + TREE_TINT,
    vertex: FAR_VERTEX,
    fragmentHead:
      (leaves ? `#define LEAVES\nvarying float vBare;\n${LEAVES_FRAGMENT}` : '') + FAR_FRAGMENT_HEAD,
    fragment: FAR_FRAGMENT,
    alphaTest: 0.4,
    msaa: o.msaa,
    thin: !!leaves,
  });
}
