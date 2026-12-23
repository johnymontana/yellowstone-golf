import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import type { Hole } from '../course/hole.ts';
import { Surface } from '../course/surfaces.ts';
import type { XZ } from '../course/types.ts';
import type { Tier } from './quality.ts';
import { COMMON_GLSL, shared } from './shared.ts';
import type { Actor, World } from './world.ts';

/**
 * Vapour is ray marched at reduced resolution and laid over the frame as one quad. That gives soft contact
 * with the ground, no sprites to sort or pop, and a cost that depends on the pixels it covers, not on how
 * much steam there is. Steam of the hole's springs, geyser clouds and the spray of falls are all volumes here.
 */
interface March {
  /** Height in pixels the vapour is marched at. */
  rows: number;
  /** Steps through one box, near and far. */
  near: number;
  far: number;
  /** Samples toward the sun. */
  sun: number;
}
const MARCH: Record<Tier, March> = {
  low: { rows: 300, near: 9, far: 4, sun: 1 },
  medium: { rows: 420, near: 13, far: 5, sun: 2 },
  high: { rows: 540, near: 18, far: 7, sun: 2 },
};

export async function pixels(path: string): Promise<ImageData> {
  const r = await fetch(new URL(path, document.baseURI));
  const b = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const g = new OffscreenCanvas(b.width, b.height).getContext('2d', { willReadFrequently: true })!;
  g.drawImage(b, 0, 0);
  const d = g.getImageData(0, 0, b.width, b.height);
  b.close();
  return d;
}

/** r = billows, g = wisps; tools/textures/fx.py stirs both with turbulence so they fold like real vapour. */
async function puffTexture(): Promise<THREE.Data3DTexture> {
  const n = 64;
  const { data, width } = await pixels('textures/fx-steam.webp');
  const out = new Uint8Array(n * n * n * 2);
  for (let z = 0, o = 0; z < n; z++) {
    const at = ((z >> 3) * n * width + (z & 7) * n) * 4;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++, o += 2) {
        const i = at + (y * width + x) * 4;
        out[o] = data[i]!;
        out[o + 1] = data[i + 8 * n * width * 4]!;
      }
    }
  }
  const t = new THREE.Data3DTexture(out, n, n, n);
  t.format = THREE.RGFormat;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

const BOX_VERT = /* glsl */ `
attribute vec3 iMin;
attribute vec3 iMax;
attribute float iSteps;
flat out vec3 vMin;
flat out vec3 vMax;
flat out float vSteps;
out vec3 vWorld;
uniform vec4 uFrame;
void main() {
  vMin = iMin; vMax = iMax; vSteps = iSteps;
  vec3 l = mix(iMin, iMax, position + 0.5);
  vWorld = vec3(uFrame.x + l.x * uFrame.z - l.z * uFrame.w, l.y, uFrame.y + l.x * uFrame.w + l.z * uFrame.z);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

/** Distance from the lens to the ground, so that vapour behind a rise stays behind it. */
const REACH = /* glsl */ `
precision highp float;
layout(location = 0) out vec4 oReach;
in vec2 vUv;
uniform highp sampler2D uGround;
uniform float uBase, uHoleSize, uTop;
uniform mat4 uUnproject;
uniform vec3 cameraAt;
float over(vec3 p, float lod) { return p.y - uBase - textureLod(uGround, p.xz / uHoleSize + 0.5, lod).r; }
void main() {
  // On the near plane, seen from the lens: the far plane of this camera lies beyond infinity.
  vec4 q = uUnproject * vec4(vUv * 2.0 - 1.0, -1.0, 1.0);
  vec3 rd = normalize(q.xyz / q.w);
  float a = 0.5, hit = 1e4;
  for (int i = 0; i < 44; i++) {
    float b = a * 1.19;
    vec3 p = cameraAt + rd * b;
    if (rd.y > 0.0 && p.y > uTop) break;
    if (max(abs(p.x), abs(p.z)) > uHoleSize * 0.5) break;
    float lod = log2(max(1.0, b * 0.02));
    if (over(p, lod) < 0.0) {
      for (int k = 0; k < 5; k++) {
        float m = 0.5 * (a + b);
        if (over(cameraAt + rd * m, lod) < 0.0) b = m; else a = m;
      }
      hit = b;
      break;
    }
    a = b;
  }
  oReach = vec4(hit, 0.0, 0.0, 1.0);
}`;

/**
 * `body` defines: float vapor(vec3 p, float lod, bool fine, out float h) → extinction per metre and height above
 * ground; and void shade(vec3 p, float h, out float sun, out vec3 bounce) → sun visibility and light from below.
 * With BOW defined, also vec3 bow(vec3 rd) → the rainbow of drops large enough to make one.
 */
const march = (body: string) => /* glsl */ `
precision highp float;
precision highp sampler3D;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oDepth;
flat in vec3 vMin;
flat in vec3 vMax;
flat in float vSteps;
in vec3 vWorld;
uniform vec3 uWind;
uniform sampler3D uPuff;
uniform vec3 uForward;
uniform sampler2D uReach;
uniform highp sampler2D uGround;
uniform float uBase;
uniform vec4 uFrame; // origin (x, z) and heading of the boxes' own x axis
${COMMON_GLSL}
float hg(float c, float g) { return (1.0 - g * g) / (12.566 * pow(max(1.0 + g * g - 2.0 * g * c, 1e-4), 1.5)); }
vec3 toFrame(vec3 v) { return vec3(dot(v.xz, uFrame.zw), v.y, dot(v.xz, vec2(-uFrame.w, uFrame.z))); }
vec2 puff(vec3 q, float lod) { return textureLod(uPuff, q, lod).rg; }
${body}
void main() {
  vec3 ray = vWorld - cameraPosition;
  vec3 rd = normalize(ray);
  vec3 eye = toFrame(cameraPosition - vec3(uFrame.x, 0.0, uFrame.y));
  vec3 inv = 1.0 / toFrame(rd);
  vec3 a = (vMin - eye) * inv, b = (vMax - eye) * inv;
  vec3 lo = min(a, b), hi = max(a, b);
  float t0 = max(max(lo.x, lo.y), max(lo.z, 0.5)), t1 = min(min(hi.x, hi.y), hi.z);
  t1 = min(t1, texelFetch(uReach, ivec2(gl_FragCoord.xy), 0).r);
  if (t1 <= t0) discard;
  // A 4 x 4 pattern of offsets; SMOOTH averages exactly one such block.
  ivec2 c = ivec2(gl_FragCoord.xy) & 3;
  int e = (c.x ^ c.y), k = ((e & 1) << 3) | ((c.y & 1) << 2) | (e & 2) | ((c.y & 2) >> 1);
  float jit = (float(k) + 0.5) / 16.0;
  // Steps grow with distance past the first 15 m.
  float r = log((t1 + 15.0) / (t0 + 15.0)) / vSteps;
  float mu = dot(rd, uSunDir);
  // Droplets throw light forward; many bounces inside the cloud even it out.
  float phase = 0.55 * hg(mu, 0.72) + 0.25 * hg(mu, 0.3) + 0.2 * hg(mu, -0.25);
  vec3 sky = textureLod(uSkyMap, vec2(0.5, 0.86), 6.0).rgb;
  // Light that has bounced many times between droplets has lost most of its colour.
#ifdef BOW
  const float WHITE = 0.85, SOFT = 0.13;
#else
  const float WHITE = 0.5, SOFT = 0.075;
#endif
  vec3 sunlight = mix(uSunColor, vec3(dot(uSunColor, vec3(0.3, 0.5, 0.2))), WHITE);
  vec3 sum = vec3(0.0);
  float trans = 1.0, depth = 0.0, first = -1.0;
  for (float i = 0.0; i < vSteps; i++) {
    float t = (t0 + 15.0) * exp(r * (i + jit)) - 15.0;
    float dt = (t + 15.0) * r;
    vec3 p = cameraPosition + rd * t;
    float h;
    float s = vapor(p, log2(max(dt * 0.07, t * 0.0025)), true, h);
    // Never blind the player: vapour right at the lens thins out.
    s *= smoothstep(1.0, 16.0, t) * 0.85 + 0.15 * smoothstep(0.5, 3.0, t);
    if (s <= 0.0) continue;
    float od = 0.0, hh;
#if SUN_TAPS > 1
    // The nearer sample keeps the fine shape: it is what models one billow against the next.
    od += vapor(p + uSunDir * 1.4, 0.3, true, hh) * 3.0;
    od += vapor(p + uSunDir * 6.0, 2.0, false, hh) * 7.0;
#else
    od += vapor(p + uSunDir * 3.0, 1.5, false, hh) * 6.0;
#endif
    float vis; vec3 bounce;
    shade(p, h, vis, bounce);
    vec3 light = sunlight * vis * (phase * exp(-od) + SOFT * exp(-od * 0.2)) + sky * 0.85 + bounce * 0.4;
#ifdef BOW
    light += bow(rd) * uSunColor * vis * exp(-od) * 0.05;
#endif
    float f = 1.0 - exp(-s * dt);
    sum += trans * f * light;
    if (first < 0.0) first = t;
    depth += trans * f * t;
    trans *= 1.0 - f;
    if (trans < 0.02) break;
  }
  float alpha = 1.0 - trans;
  if (alpha < 0.002) discard;
  float mean = depth / alpha;
  vec3 col = aerial(sum / alpha, rd * mean) * alpha;
  oColor = vec4(col, alpha);
  // Things standing in the vapour are cut by one depth per pixel: take it well toward the front.
  oDepth = vec4(mix(first, mean, 0.3) * dot(rd, uForward) * alpha, 0.0, 0.0, alpha);
}`;

const LAY_VERT = /* glsl */ `out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
/** Average of texels -2..+1 on both axes. The half texel it shifts the picture by is taken back in LAY. */
const SMOOTH = /* glsl */ `
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oDepth;
in vec2 vUv;
uniform sampler2D uColor, uDepth;
uniform vec2 uPx;
#define BOX(t) 0.25 * (texture(t, a) + texture(t, b) + texture(t, vec2(a.x, b.y)) + texture(t, vec2(b.x, a.y)))
void main() {
  vec2 a = vUv - 1.5 * uPx, b = vUv + 0.5 * uPx;
  oColor = BOX(uColor);
  oDepth = BOX(uDepth);
}`;
const LAY = /* glsl */ `
precision highp float;
out vec4 oColor;
in vec2 vUv;
uniform sampler2D uColor, uDepth;
uniform vec2 uPx;
uniform mat4 uProject;
void main() {
  vec2 uv = vUv + 0.5 * uPx;
  oColor = texture(uColor, uv);
  if (oColor.a < 0.003) discard;
  vec4 z = texture(uDepth, uv);
  vec4 q = uProject * vec4(0.0, 0.0, -z.r / max(z.a, 1e-4), 1.0);
  gl_FragDepth = clamp(q.z / q.w * 0.5 + 0.5, 0.0, 1.0);
}`;

/** One kind of vapour: boxes drawn far to near with one density function. */
export class Volume {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly lo: THREE.InstancedBufferAttribute;
  private readonly hi: THREE.InstancedBufferAttribute;
  private readonly steps: THREE.InstancedBufferAttribute;
  readonly frame = { value: new THREE.Vector4(0, 0, 1, 0) };
  count = 0;

  constructor(v: Vapor, body: string, uniforms: Record<string, THREE.IUniform>, max: number) {
    const g = new THREE.InstancedBufferGeometry();
    const box = new THREE.BoxGeometry(1, 1, 1);
    g.setAttribute('position', box.getAttribute('position'));
    g.setIndex(box.getIndex());
    const attr = (name: string, n: number) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(max * n), n).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
      g.setAttribute(name, a);
      return a;
    };
    this.lo = attr('iMin', 3);
    this.hi = attr('iMax', 3);
    this.steps = attr('iSteps', 1);
    const m = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: BOX_VERT,
      fragmentShader: march(body),
      defines: { SUN_TAPS: v.march.sun },
      uniforms: { ...shared, uPuff: { value: v.puff }, uForward: v.forward, uReach: { value: v.reach.texture }, uGround: { value: v.ground }, uBase: { value: v.base }, uFrame: this.frame, ...uniforms },
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
  }

  begin(): void {
    this.count = 0;
  }

  push(min: THREE.Vector3, max: THREE.Vector3, steps: number): void {
    const i = this.count++;
    this.lo.setXYZ(i, min.x, min.y, min.z);
    this.hi.setXYZ(i, max.x, max.y, max.z);
    this.steps.setX(i, steps);
  }

  /** `far` orders this volume against the others: metres from the lens. */
  end(far = 0): void {
    this.mesh.renderOrder = -far;
    this.mesh.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    this.lo.needsUpdate = this.hi.needsUpdate = this.steps.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

const live = new WeakMap<World, Promise<Vapor>>();

/** The shared low-resolution pass. One per hole; made by whichever of steam, geysers and falls comes first. */
export class Vapor implements Actor {
  readonly object: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  readonly march: March;
  readonly puff: THREE.Data3DTexture;
  /** Ground height above `base` on a 2 m grid. */
  readonly ground: THREE.DataTexture;
  readonly base: number;
  readonly reach = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, format: THREE.RedFormat, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  readonly forward = { value: new THREE.Vector3() };
  private readonly targets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private readonly smooth: FullScreenQuad;
  private readonly horizon: FullScreenQuad;
  private readonly unproject = new THREE.Matrix4();
  private readonly eye = new THREE.Vector3();
  private readonly px = { value: new THREE.Vector2() };
  private readonly scene = new THREE.Scene();
  private readonly size = new THREE.Vector2();
  private readonly clear = new THREE.Color();

  static for(w: World): Promise<Vapor> {
    let p = live.get(w);
    if (!p) {
      p = puffTexture().then((t) => {
        const v = new Vapor(w, t);
        w.add(v);
        return v;
      });
      live.set(w, p);
    }
    return p;
  }

  private readonly world: World;

  private constructor(w: World, puff: THREE.Data3DTexture) {
    this.world = w;
    this.puff = puff;
    this.march = MARCH[w.quality.tier];
    const hole = w.hole!;
    this.base = hole.json.height.base;
    this.ground = halfMap(hole.n / CELL, (i, j) => hole.ground.post(i * CELL + 1, j * CELL + 1) - this.base);
    this.horizon = new FullScreenQuad(
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: LAY_VERT,
        fragmentShader: REACH,
        uniforms: { uGround: { value: this.ground }, uBase: { value: this.base }, uHoleSize: shared.uHoleSize, uTop: { value: hole.ground.max }, uUnproject: { value: this.unproject }, cameraAt: { value: this.eye } },
        depthTest: false,
        depthWrite: false,
      }),
    );
    const target = () => new THREE.WebGLRenderTarget(4, 4, { count: 2, type: THREE.HalfFloatType, depthBuffer: false });
    this.targets = [target(), target()];
    const read = (t: THREE.WebGLRenderTarget) => ({ uColor: { value: t.textures[0] }, uDepth: { value: t.textures[1] }, uPx: this.px });
    this.smooth = new FullScreenQuad(new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: LAY_VERT, fragmentShader: SMOOTH, uniforms: read(this.targets[0]), depthTest: false, depthWrite: false }));
    const m = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: LAY_VERT,
      fragmentShader: LAY,
      uniforms: { ...read(this.targets[1]), uProject: { value: w.camera.projectionMatrix } },
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.object = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m);
    this.object.frustumCulled = false;
    this.object.renderOrder = 40;
    this.object.visible = false;
    // The pass runs once per drawn frame, just before the frame's own first draw call.
    const first = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(9), 3)), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    first.frustumCulled = false;
    first.renderOrder = -1000;
    first.onBeforeRender = (r, _s, cam) => this.draw(r, cam as THREE.PerspectiveCamera);
    this.object.add(first);
  }

  add(v: Volume): void {
    this.scene.add(v.mesh);
  }

  remove(v: Volume): void {
    this.scene.remove(v.mesh);
    v.dispose();
  }

  update(): void {
    this.object.visible = this.scene.children.some((c) => c.visible);
  }

  private draw(r: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera): void {
    const main = r.getRenderTarget();
    r.getDrawingBufferSize(this.size);
    const k = Math.max(2, this.size.y / this.march.rows);
    const w = Math.ceil(this.size.x / k);
    const h = Math.ceil(this.size.y / k);
    const [raw, soft] = this.targets;
    if (raw.width !== w || raw.height !== h) {
      raw.setSize(w, h);
      soft.setSize(w, h);
      this.reach.setSize(w, h);
      this.px.value.set(1 / w, 1 / h);
    }
    cam.getWorldDirection(this.forward.value);
    r.getClearColor(this.clear);
    const alpha = r.getClearAlpha();
    const auto = r.autoClear;
    const shadows = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    r.autoClear = false;
    this.unproject.extractRotation(cam.matrixWorld).multiply(cam.projectionMatrixInverse);
    this.eye.setFromMatrixPosition(cam.matrixWorld);
    r.setRenderTarget(this.reach);
    this.horizon.render(r);
    r.setRenderTarget(raw);
    r.setClearColor(0, 0);
    r.clear(true, false, false);
    r.render(this.scene, cam);
    r.setRenderTarget(soft);
    this.smooth.render(r);
    r.setClearColor(this.clear, alpha);
    r.autoClear = auto;
    r.shadowMap.autoUpdate = shadows;
    r.setRenderTarget(main);
  }

  dispose(): void {
    live.delete(this.world);
    this.targets.forEach((t) => t.dispose());
    this.smooth.material.dispose();
    this.smooth.dispose();
    this.reach.dispose();
    this.ground.dispose();
    this.horizon.material.dispose();
    this.horizon.dispose();
    this.puff.dispose();
    this.object.geometry.dispose();
    this.object.material.dispose();
    const first = this.object.children[0] as THREE.Mesh;
    first.geometry.dispose();
    (first.material as THREE.Material).dispose();
  }
}

/** Side of a cell of the source map and of a box of steam, metres. */
const CELL = 2;
const TILE = 64;

const STEAM_BODY = /* glsl */ `
uniform highp sampler2D uHeat; // how hard the ground steams; a coarser level is the plume further up
uniform sampler2D uTint;
uniform float uCold;
uniform vec2 uDrift; // metres the air has moved downwind and the vapour has risen
float vapor(vec3 p, float lod, bool fine, out float h) {
  vec2 uv = p.xz / uHoleSize + 0.5;
  h = p.y - uBase - textureLod(uGround, uv, 0.0).r;
  float a = max(h, 0.0);
  // Trace the parcel back to the water it left: slow air near the ground, then the full wind.
  vec2 lean = uWind.xz * a * a / (a + 3.0) * 0.85;
  float s = textureLod(uHeat, uv - lean / uHoleSize, min(log2(1.0 + a * 0.5), 5.5)).r * exp(-a / (6.0 + 5.0 * uCold));
  // What stays low slides downwind over the ground before it lifts.
  float wide = smoothstep(0.03, 0.4, textureLod(uHeat, uv - lean / uHoleSize, 5.0).r);
  // A lone vent is hotter than its area says: its plume holds together while it spreads.
  float pool = smoothstep(0.03, 0.55, textureLod(uHeat, uv - lean / uHoleSize, 3.0).r);
  s *= mix(min(1.0 + a * 0.8, 7.0), 1.0 + min(a, 14.0) * 0.05, pool);
  s = max(s, wide * 0.55 * textureLod(uHeat, uv - uWind.xz * 4.0 / uHoleSize, 3.0).r * exp(-a * 0.55));
  s *= uCold;
  if (s < 0.01) return 0.0;
  // Noise in the frame of the wind, drawn out along it.
  vec2 dir = normalize(uWind.xz + 1e-3);
  vec2 m = p.xz - lean * 0.7;
  vec3 q = vec3(dot(m, dir) * 0.55, a * 0.8, dot(m, vec2(-dir.y, dir.x)));
  float run = uDrift.x;
  // Billows as large as the pool allows: a small vent sends up small ones.
  float n = 0.0;
  if (wide > 0.0) n += wide * puff((q - vec3(run * 0.25, uDrift.y, 0.0)) / 30.0, max(lod + 1.1, 0.0)).r;
  if (wide < 1.0) n += (1.0 - wide) * puff((q - vec3(run * 0.1, uDrift.y * 1.6, 0.0)) / 8.0, max(lod + 3.0, 0.0)).r;
  // Gusts open gaps and close them again.
  s *= mix(0.8, 0.3, wide) + mix(0.5, 1.25, wide) * puff(vec3(q.x - run * 0.35, 3.0 + uDrift.y * 0.3, q.z) / 150.0, 1.0).r;
  float cover = min(s, 1.0);
  float d = clamp((n - 1.0 + cover * 1.12) / 0.85, 0.0, 1.0);
  if (fine && d > 0.0) {
    vec2 f = puff((q - vec3(run * 0.42, uDrift.y * 1.5, 0.0)) / mix(4.0, 11.0, step(0.5, wide)) + n * 0.22, max(lod + mix(4.0, 2.5, step(0.5, wide)), 0.0));
    d = clamp(d - (1.0 - mix(f.g, f.r, 0.3)) * 0.62 * (1.0 - d * 0.7), 0.0, 1.0);
  }
  // Small vents make dense jets, a wide pool a thin veil.
  return d * d * mix(1.1, 0.24, pool) * (0.4 + 0.6 * exp(-a / 12.0)) * smoothstep(0.0, 0.7, h);
}
void shade(vec3 p, float h, out float sun, out vec3 bounce) {
  vec2 uv = p.xz / uHoleSize + 0.5;
  vec2 l = texture2D(uLightMap, uv).rg;
  sun = mix(l.r, 1.0, smoothstep(1.0, 16.0, h));
  vec3 tint = textureLod(uTint, vec2(uv.x, 1.0 - uv.y), 1.0).rgb;
  bounce = tint * (uSunColor * max(uSunDir.y, 0.0) * 0.318 * l.r + textureLod(uSkyMap, vec2(0.5, 0.86), 6.0).rgb) * exp(-max(h, 0.0) / 9.0) * 2.0;
}`;

function inside(poly: XZ[], x: number, z: number): boolean {
  let hit = false;
  for (let i = 0, k = poly.length - 1; i < poly.length; k = i++) {
    const [ax, az] = poly[i]!;
    const [bx, bz] = poly[k]!;
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) hit = !hit;
  }
  return hit;
}

/** Visit the water cells connected to `at`, no further than `reach` metres from it. */
function flood(hole: Hole, at: XZ, reach: number, visit: (i: number, j: number) => void): void {
  const n = hole.n;
  const seen = new Set<number>();
  const i0 = Math.floor(at[0] + n / 2);
  const j0 = Math.floor(at[1] + n / 2);
  const queue = [j0 * n + i0];
  while (queue.length) {
    const o = queue.pop()!;
    const i = o % n;
    const j = (o - i) / n;
    if (seen.has(o) || hole.surface[o] !== Surface.water || Math.hypot(i - i0, j - j0) > reach) continue;
    seen.add(o);
    visit(i, j);
    if (i > 0) queue.push(o - 1);
    if (i < n - 1) queue.push(o + 1);
    if (j > 0) queue.push(o - n);
    if (j < n - 1) queue.push(o + n);
  }
}

/** A square half-float map with mipmaps. */
function halfMap(n: number, at: (i: number, j: number) => number): THREE.DataTexture {
  const d = new Uint16Array(n * n);
  for (let j = 0, o = 0; j < n; j++) for (let i = 0; i < n; i++) d[o++] = THREE.DataUtils.toHalfFloat(at(i, j));
  const t = new THREE.DataTexture(d, n, n, THREE.RedFormat, THREE.HalfFloatType);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** How hard each 2 m cell steams, from the map of hot water, the springs and the vents. */
function sources(hole: Hole): Float32Array {
  const n = hole.n / CELL;
  const heat = new Float32Array(n * n);
  const s = hole.surface;
  for (let j = 0; j < hole.n; j++) {
    for (let i = 0; i < hole.n; i++) if (s[j * hole.n + i] === Surface.hotwater) heat[(j >> 1) * n + (i >> 1)]! += 1 / (CELL * CELL);
  }
  const add = (x: number, z: number, r: number, v: number) => {
    const u = x / CELL + n / 2 - 0.5;
    const w = z / CELL + n / 2 - 0.5;
    const k = Math.ceil(r / CELL) + 1;
    const total = Math.PI * r * r;
    let sum = 0;
    const cells: [number, number][] = [];
    for (let j = Math.floor(w) - k; j <= w + k; j++) {
      for (let i = Math.floor(u) - k; i <= u + k; i++) {
        if (i < 0 || j < 0 || i >= n || j >= n) continue;
        const f = Math.max(0, 1 - (Math.hypot(i - u, j - w) * CELL) / (r + CELL));
        cells.push([j * n + i, f]);
        sum += f;
      }
    }
    for (const [o, f] of cells) heat[o] = Math.max(heat[o]!, (f * total * v) / (sum * CELL * CELL));
  };
  const hot = (x: number, z: number) => heat[Math.floor(z / CELL + n / 2) * n + Math.floor(x / CELL + n / 2)] ?? 0;
  for (const p of hole.json.springs) {
    if (p.poly && /features|basin|group/i.test(p.name ?? '')) {
      // The outline of a whole basin: most of it is dry ground.
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (heat[j * n + i]! && inside(p.poly, (i + 0.5 - n / 2) * CELL, (j + 0.5 - n / 2) * CELL)) heat[j * n + i]! *= 0.12;
    }
  }
  for (const p of hole.json.springs) {
    if (hot(p.at[0], p.at[1]) > 0.1) continue;
    if (hole.natural(p.at[0], p.at[1]) === Surface.water) {
      flood(hole, p.at, 90, (i, j) => (heat[(j >> 1) * n + (i >> 1)]! += 1 / (CELL * CELL)));
      continue;
    }
    if (p.poly) {
      const a = Math.abs(p.poly.reduce((q, [x, z], i) => q + x * p.poly![(i + 1) % p.poly!.length]![1] - p.poly![(i + 1) % p.poly!.length]![0] * z, 0)) / 2;
      // Large outlines without water in them are whole basins, not pools.
      if (a < 2500) add(p.at[0], p.at[1], Math.max(1.2, Math.sqrt(a / Math.PI)), a < 60 ? 2 : 1);
    } else add(p.at[0], p.at[1], 1.6, 2);
  }
  // Near a waterfall it is spray, which falls.ts draws.
  const spray = (at: XZ) => hole.json.falls?.some((f) => Math.hypot(f.bottom[0] - at[0], f.bottom[1] - at[1]) < 80);
  for (const p of hole.json.steam ?? []) if (!spray(p.at)) add(p.at[0], p.at[1], p.radius, p.rate);
  for (const p of hole.json.geysers ?? []) add(p.at[0], p.at[1], 1.2 + p.height * 0.02, 2);
  return heat;
}

/** Cold air shows more steam: early hours, low sun, late and early in the year. */
export function coldness(hole: Hole): number {
  const [m = 7] = hole.json.light.date.split('-').map(Number);
  const [hour = 12] = hole.json.light.time.split(':').map(Number);
  const season = (Math.cos(((m - 1) / 6) * Math.PI) + 1) / 2;
  const early = Math.max(0, 1 - Math.abs(hour - 6) / 6);
  const mood = hole.json.light.mood === 'steamy' ? 0.3 : 0;
  return Math.min(1.5, 0.62 + 0.42 * early + 0.3 * season + mood);
}

class Steam implements Actor {
  readonly object = new THREE.Group();
  private readonly tiles: { box: THREE.Box3; near: number }[] = [];
  private readonly heat: Float32Array;
  private readonly map: THREE.DataTexture;
  private readonly volume: Volume;
  private readonly vapor: Vapor;
  private readonly hole: Hole;
  private readonly tint: THREE.Texture;
  private readonly drift = new THREE.Vector2();
  private readonly wind = new THREE.Vector3(NaN);
  private readonly frustum = new THREE.Frustum();
  private readonly m = new THREE.Matrix4();
  private readonly cold: number;

  constructor(w: World, v: Vapor, tint: THREE.Texture) {
    const hole = w.hole!;
    this.hole = hole;
    this.vapor = v;
    this.tint = tint;
    this.cold = coldness(hole);
    const n = hole.n / CELL;
    this.heat = sources(hole);
    this.map = halfMap(n, (i, j) => this.heat[j * n + i]!);
    this.volume = new Volume(v, STEAM_BODY, {
      uHeat: { value: this.map },
      uTint: { value: tint },
      uCold: { value: this.cold },
      uDrift: { value: this.drift },
    }, (hole.n / TILE) ** 2);
    v.add(this.volume);
  }

  /** Boxes that steam can reach with this wind. */
  private place(): void {
    const { heat } = this;
    const n = this.hole.n / CELL;
    const t = hole2tiles(this.hole.n);
    const reach = new Float32Array(t * t);
    const k = TILE / CELL;
    const w = this.wind;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const q = heat[j * n + i]!;
        if (q < 0.02) continue;
        // Mark the tiles under the plume, from the water to where it has thinned out.
        for (let s = 0; s <= 1; s += 0.25) {
          const a = 26 * s;
          const lean = (a * a) / (a + 3) * 0.85 + 4 * (1 - s);
          const o = 5 + a * 0.4;
          for (const [ex, ez] of [[-o, -o], [o, -o], [-o, o], [o, o]] as const) {
            const x = Math.floor((i + 0.5 + (w.x * lean + ex) / CELL) / k);
            const z = Math.floor((j + 0.5 + (w.z * lean + ez) / CELL) / k);
            if (x >= 0 && z >= 0 && x < t && z < t) reach[z * t + x]! += q;
          }
        }
      }
    }
    this.tiles.length = 0;
    const g = this.hole.ground;
    for (let j = 0; j < t; j++) {
      for (let i = 0; i < t; i++) {
        const q = reach[j * t + i]!;
        if (!q) continue;
        const x = i * TILE - this.hole.n / 2;
        const z = j * TILE - this.hole.n / 2;
        let lo = Infinity;
        let hi = -Infinity;
        for (let b = 0; b <= TILE; b += 4) {
          for (let a = 0; a <= TILE; a += 4) {
            const h = g.post(x + a + this.hole.n / 2, z + b + this.hole.n / 2);
            lo = Math.min(lo, h);
            hi = Math.max(hi, h);
          }
        }
        // A few small vents fill only the lowest metres.
        const top = (q > 400 ? 40 : 9 + 1.5 * Math.sqrt(q)) * Math.min(1.2, this.cold);
        this.tiles.push({ box: new THREE.Box3(new THREE.Vector3(x, lo - 0.5, z), new THREE.Vector3(x + TILE, hi + top, z + TILE)), near: 0 });
      }
    }
  }

  update(dt: number, w: World): void {
    const wind = shared.uWind.value;
    if (Math.abs(wind.x - this.wind.x) + Math.abs(wind.z - this.wind.z) < 0.2 === false) {
      this.wind.copy(wind);
      this.place();
    }
    this.drift.x += Math.hypot(wind.x, wind.z) * dt;
    this.drift.y += 0.9 * dt;
    const cam = w.camera;
    this.frustum.setFromProjectionMatrix(this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const p = cam.position;
    const v = this.volume;
    v.begin();
    // Grid order from the camera's own cell outward is a correct depth order for boxes on a grid.
    const cx = Math.floor(p.x / TILE);
    const cz = Math.floor(p.z / TILE);
    for (const t of this.tiles) t.near = Math.abs(Math.floor(t.box.min.x / TILE + 0.5) - cx) + Math.abs(Math.floor(t.box.min.z / TILE + 0.5) - cz);
    this.tiles.sort((a, b) => b.near - a.near);
    const m = this.vapor.march;
    for (const t of this.tiles) {
      if (!this.frustum.intersectsBox(t.box)) continue;
      v.push(t.box.min, t.box.max, Math.round(THREE.MathUtils.lerp(m.near, m.far, Math.min(1, t.box.distanceToPoint(p) / 420))));
    }
    v.end();
  }

  dispose(): void {
    this.vapor.remove(this.volume);
    this.map.dispose();
    this.tint.dispose();
  }
}
const hole2tiles = (size: number) => Math.ceil(size / TILE);

/** The aerial photograph, small and blurred: the colour a pool lends to the steam above it. */
async function tintTexture(id: string): Promise<THREE.Texture> {
  const r = await fetch(new URL(`holes/${id}/albedo.webp`, document.baseURI));
  const b = await createImageBitmap(await r.blob(), { resizeWidth: 256, resizeHeight: 256, resizeQuality: 'medium' });
  const g = new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true })!;
  g.drawImage(b, 0, 0);
  b.close();
  const t = new THREE.DataTexture(new Uint8Array(g.getImageData(0, 0, 256, 256).data.buffer), 256, 256);
  t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Steam over every hot spring and vent of the hole. */
export async function create(w: World): Promise<Actor> {
  const [v, tint] = await Promise.all([Vapor.for(w), tintTexture(w.hole!.json.id)]);
  return new Steam(w, v, tint);
}
