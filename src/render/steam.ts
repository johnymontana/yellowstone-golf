import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { load } from '../course/files.ts';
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
  const b = await createImageBitmap(await load(path, (r) => r.blob()), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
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
 * How far into its first step each ray of a 4 x 4 block starts, in sixteenths; SMOOTH averages the block. Every row and
 * column holds near and far starts alike: in the usual order for dithering two columns take all the extremes, and
 * thin vapour shows upright stripes.
 */
export const ORDER = [7, 13, 0, 8, 14, 4, 11, 3, 2, 9, 6, 15, 10, 1, 12, 5];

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
uniform vec4 uSight; // what the player aims at, and how much the view of it is cleared
${COMMON_GLSL}
float hg(float c, float g) { return (1.0 - g * g) / (12.566 * pow(max(1.0 + g * g - 2.0 * g * c, 1e-4), 1.5)); }
vec3 toFrame(vec3 v) { return vec3(dot(v.xz, uFrame.zw), v.y, dot(v.xz, vec2(-uFrame.w, uFrame.z))); }
vec2 puff(vec3 q, float lod) { return textureLod(uPuff, q, lod).rg; }
const float ORDER[16] = float[16](${ORDER.map((v) => v.toFixed(1)).join(', ')});
${body}
#ifndef BILLOW
#define BILLOW 1.0 // size of the folds, against those over a pool
#define THROUGH vec3(1.0, 0.13, 0.2) // how fast sunlight fades in it; how much is left after many turns, and how fast that fades
#endif
#ifndef LENS
// Never blind the player: vapour right at the lens thins out. \`t\`: metres from the lens.
#define LENS(t) (smoothstep(1.0, 16.0, t) * 0.85 + 0.15 * smoothstep(0.5, 3.0, t))
#define VEIL(t) 1.0 // the most a wall of it hides, by how far off it stands
#endif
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
  ivec2 c = ivec2(gl_FragCoord.xy) & 3;
  float jit = (ORDER[c.y * 4 + c.x] + 0.5) / 16.0;
  // Steps grow with distance past the first 15 m.
  float r = log((t1 + 15.0) / (t0 + 15.0)) / vSteps;
  float mu = dot(rd, uSunDir);
  // Droplets throw light forward; many bounces inside the cloud even it out.
  float phase = 0.55 * hg(mu, 0.72) + 0.25 * hg(mu, 0.3) + 0.2 * hg(mu, -0.25);
  vec3 sky = textureLod(uSkyMap, vec2(0.5, 0.86), 6.0).rgb;
  // Light that has bounced many times between droplets has lost most of its colour. Beside the blue of a clear
  // sky the eye takes it for white, so it is a little cooler than grey.
  const float WHITE = 0.85;
  vec3 sunlight = mix(uSunColor, dot(uSunColor, vec3(0.3, 0.5, 0.2)) * vec3(0.97, 1.0, 1.06), WHITE);
  // Along a line of sight the steam between lens and target thins, in a soft cone round the target.
  vec3 sight = uSight.xyz - cameraPosition;
  float goal = length(sight), ahead = dot(rd, sight / goal), narrow = clamp(goal * 0.1, 3.0, 9.0);
  float open = uSight.w <= 0.0 || ahead <= 0.1 ? 0.0 : uSight.w * (1.0 - smoothstep(narrow, narrow * 2.8, goal * sqrt(max(1.0 - ahead * ahead, 0.0)) / ahead));
  vec3 sum = vec3(0.0);
  float trans = 1.0, depth = 0.0, first = -1.0;
  for (float i = 0.0; i < vSteps; i++) {
    float t = (t0 + 15.0) * exp(r * (i + jit)) - 15.0;
    float dt = (t + 15.0) * r;
    vec3 p = cameraPosition + rd * t;
    float h;
    float s = vapor(p, log2(max(dt * 0.07, t * 0.0025)), true, h);
    s *= LENS(t);
    s *= 1.0 - open * smoothstep(goal + 6.0, goal - 14.0, t);
    if (s <= 0.0) continue;
    float od = 0.0, hh;
#if SUN_TAPS > 1
    // The nearer sample keeps the fine shape: it is what models one billow against the next.
    od += vapor(p + uSunDir * 1.4 * BILLOW, 0.3, true, hh) * 3.0;
    od += vapor(p + uSunDir * 6.0 * BILLOW, 2.0, false, hh) * 7.0;
#else
    od += vapor(p + uSunDir * 3.0 * BILLOW, 1.5, false, hh) * 6.0;
#endif
    float vis; vec3 bounce;
    shade(p, h, vis, bounce);
    vec3 light = sunlight * vis * (phase * exp(-od * THROUGH.x) + THROUGH.y * exp(-od * THROUGH.z)) + sky * 0.85 + bounce * 0.4;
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
  vec3 col = aerial(sum / alpha, rd * mean);
  alpha *= VEIL(mean);
  col *= alpha;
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
      const a = new THREE.InstancedBufferAttribute(new Float32Array(max * n), n).setUsage(
        THREE.DynamicDrawUsage,
      ) as THREE.InstancedBufferAttribute;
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
      uniforms: {
        ...shared,
        uPuff: { value: v.puff },
        uForward: v.forward,
        uReach: { value: v.reach.texture },
        uGround: { value: v.ground },
        uBase: { value: v.base },
        uFrame: this.frame,
        uSight: v.sight,
        ...uniforms,
      },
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

/** Share of the steam that is taken out of the line of sight; opens in about two seconds, closes in four. */
export const clear = (now: number, aiming: boolean, dt: number): number => {
  const to = aiming ? 0.9 : 0;
  const next = now + (to - now) * (1 - Math.exp(-dt / (aiming ? 0.9 : 1.6)));
  return Math.abs(next - to) < 0.004 ? to : next;
};

const live = new WeakMap<World, Promise<Vapor>>();

/** The shared low-resolution pass. One per hole; made by whichever of steam, geysers and falls comes first. */
export class Vapor implements Actor {
  readonly object: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  readonly march: March;
  readonly puff: THREE.Data3DTexture;
  /** Ground height above `base` on a 2 m grid. */
  readonly ground: THREE.DataTexture;
  readonly base: number;
  readonly reach = new THREE.WebGLRenderTarget(4, 4, {
    type: THREE.HalfFloatType,
    format: THREE.RedFormat,
    depthBuffer: false,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
  readonly forward = { value: new THREE.Vector3() };
  readonly sight = { value: new THREE.Vector4() };
  /** Where the player aims, or null while the ball is on its way. */
  aim: () => XZ | null = () => null;
  private readonly targets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private readonly smooth: FullScreenQuad;
  private readonly horizon: FullScreenQuad;
  private readonly unproject = new THREE.Matrix4();
  private readonly eye = new THREE.Vector3();
  private readonly px = { value: new THREE.Vector2() };
  private readonly scene = new THREE.Scene();
  readonly apart = [this.scene];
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
      // The next hole asks for it again.
      p.catch(() => live.delete(w));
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
        uniforms: {
          uGround: { value: this.ground },
          uBase: { value: this.base },
          uHoleSize: shared.uHoleSize,
          uTop: { value: hole.ground.max },
          uUnproject: { value: this.unproject },
          cameraAt: { value: this.eye },
        },
        depthTest: false,
        depthWrite: false,
      }),
    );
    const target = () =>
      new THREE.WebGLRenderTarget(4, 4, { count: 2, type: THREE.HalfFloatType, depthBuffer: false });
    this.targets = [target(), target()];
    const read = (t: THREE.WebGLRenderTarget) => ({
      uColor: { value: t.textures[0] },
      uDepth: { value: t.textures[1] },
      uPx: this.px,
    });
    this.smooth = new FullScreenQuad(
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: LAY_VERT,
        fragmentShader: SMOOTH,
        uniforms: read(this.targets[0]),
        depthTest: false,
        depthWrite: false,
      }),
    );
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
    const first = new THREE.Mesh(
      new THREE.BufferGeometry().setAttribute(
        'position',
        new THREE.Float32BufferAttribute(new Float32Array(9), 3),
      ),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }),
    );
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

  update(dt: number): void {
    this.object.visible = this.scene.children.some((c) => c.visible);
    const at = this.aim();
    const s = this.sight.value;
    if (at) {
      // A new target draws the opening along; the first one opens where it is.
      const k = s.w < 0.01 ? 1 : 1 - Math.exp(-dt / 0.35);
      s.x += (at[0] - s.x) * k;
      s.z += (at[1] - s.z) * k;
      s.y += (this.world.hole!.ground.height(at[0], at[1]) + 1.5 - s.y) * k;
    }
    // Slow enough to pass for a shift in the wind.
    s.w = clear(s.w, !!at, dt);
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
/** Seconds the full wind has had to carry the vapour, for each metre it has risen. */
const LEAN = 1.15;

const STEAM_BODY = /* glsl */ `
uniform highp sampler2D uHeat; // r: how hard the ground steams, g: that times how high it reaches; a coarser level is the plume further up
uniform sampler2D uTint;
uniform float uCold;
uniform vec2 uDrift; // metres the air has moved downwind and the vapour has risen
float vapor(vec3 p, float lod, bool fine, out float h) {
  vec2 uv = p.xz / uHoleSize + 0.5;
  h = p.y - uBase - textureLod(uGround, uv, 0.0).r;
  float a = max(h, 0.0);
  // Trace the parcel back to the water it left: slow air near the ground, then the full wind.
  vec2 lean = uWind.xz * a * a / (a + 3.0) * ${LEAN};
  vec2 heat = textureLod(uHeat, uv - lean / uHoleSize, min(log2(1.0 + a * 0.5), 5.5)).rg;
  float s = heat.r * exp(-a / ((6.0 + 5.0 * uCold) * clamp(heat.g / max(heat.r, 1e-4), 0.25, 2.0)));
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
  if (wide < 1.0) n += (1.0 - wide) * puff((q - vec3(run * 0.1, uDrift.y * 1.6, 0.0)) / 8.0, max(lod + 2.0, 0.0)).r;
  // Gusts open gaps and close them again.
  float gust = puff(vec3(q.x - run * 0.35, 3.0 + uDrift.y * 0.3, q.z) / 150.0, 1.0).r;
  s *= mix(0.8, 0.3, wide) + mix(0.5, 1.25, wide) * gust;
  float cover = min(s, 1.0);
  float d = clamp((n - 1.0 + cover * 1.12) / 0.85, 0.0, 1.0);
  if (fine && d > 0.0) {
    vec2 f = puff((q - vec3(run * 0.42, uDrift.y * 1.5, 0.0)) / mix(4.0, 11.0, step(0.5, wide)) + n * 0.22, max(lod + mix(4.0, 2.5, step(0.5, wide)), 0.0));
    d = clamp(d - (1.0 - mix(f.g, f.r, 0.3)) * 0.62 * (1.0 - d * 0.7), 0.0, 1.0);
  }
  // A wide pool makes a thin veil. Small vents take turns, or a row of them stands there like equal puffs of cotton wool.
  return d * d * mix(mix(0.04, 0.5, gust), 0.24, pool) * (0.4 + 0.6 * exp(-a / 12.0)) * smoothstep(0.0, 0.7, h);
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

/** The water connected to `at`, as cells of the surface map; null if it goes on for more than `reach` metres. */
function pool(hole: Hole, at: XZ, reach: number): Set<number> | null {
  const n = hole.n;
  const seen = new Set<number>();
  const i0 = Math.floor(at[0] + n / 2);
  const j0 = Math.floor(at[1] + n / 2);
  const queue = [j0 * n + i0];
  while (queue.length) {
    const o = queue.pop()!;
    const i = o % n;
    const j = (o - i) / n;
    if (seen.has(o) || hole.surface[o] !== Surface.water) continue;
    if (Math.hypot(i - i0, j - j0) > reach) return null;
    seen.add(o);
    if (i > 0) queue.push(o - 1);
    if (i < n - 1) queue.push(o + 1);
    if (j > 0) queue.push(o - n);
    if (j < n - 1) queue.push(o + n);
  }
  return seen;
}

/** A square half-float map with mipmaps, of one channel or two. */
function halfMap(
  n: number,
  at: (i: number, j: number) => number,
  second?: (i: number, j: number) => number,
): THREE.DataTexture {
  const c = second ? 2 : 1;
  const d = new Uint16Array(n * n * c);
  for (let j = 0, o = 0; j < n; j++) {
    for (let i = 0; i < n; i++, o += c) {
      d[o] = THREE.DataUtils.toHalfFloat(at(i, j));
      if (second) d[o + 1] = THREE.DataUtils.toHalfFloat(second(i, j));
    }
  }
  const t = new THREE.DataTexture(d, n, n, second ? THREE.RGFormat : THREE.RedFormat, THREE.HalfFloatType);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export interface Breath {
  /** Times the ordinary output of its size. */
  rate: number;
  /** Times the ordinary height. */
  tall: number;
}
/** Vents that visitors know by their steam, or by the lack of it. */
const KNOWN: [RegExp, Breath][] = [
  [/fishing cone/i, { rate: 0.3, tall: 0.45 }],
  [/old faithful|castle/i, { rate: 1.3, tall: 1.2 }],
  [/growler|hurricane|vents?$|steamer/i, { rate: 1.5, tall: 1.5 }],
];

/**
 * No two vents breathe alike: most give off a wisp, a few a column, and nearly half of the small ones nothing
 * that can be seen. The answer follows from the place, so it is the same on every visit. `area` in square metres.
 */
export function breath(at: XZ, area: number, name = ''): Breath {
  const known = KNOWN.find(([k]) => k.test(name));
  if (known) return known[1];
  const u = chance(at[0], at[1]);
  const v = chance(at[1] + 31.7, at[0] - 8.3);
  if (area > 300) return { rate: 0.85 + 0.3 * u, tall: 1 };
  if (area > 12) return { rate: 0.3 + 1.1 * u * u, tall: 0.55 + 0.8 * v };
  return u < 0.4
    ? { rate: 0, tall: 1 }
    : { rate: 0.35 + 1.8 * ((u - 0.4) / 0.6) ** 2, tall: 0.4 + 1.4 * v * v };
}
/** A small vent is hotter than its area says; mist over wide water is not. `r`: its radius in metres. */
export const lone = (r: number): number => 1.5 - 0.5 * THREE.MathUtils.smoothstep(r, 2, 12);
/** 0-1, even and without a pattern. */
function chance(x: number, z: number): number {
  let h = Math.imul(Math.round(x * 10) | 0, 0x9e3779b1) ^ Math.imul(Math.round(z * 10) | 0, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** How hard each 2 m cell steams and how high, from the map of hot water, the springs and the vents. */
export function sources(hole: Hole): { heat: Float32Array; tall: Float32Array } {
  const n = hole.n / CELL;
  const heat = new Float32Array(n * n);
  const tall = new Float32Array(n * n).fill(1);
  const s = hole.surface;
  for (let j = 0; j < hole.n; j++) {
    for (let i = 0; i < hole.n; i++)
      if (s[j * hole.n + i] === Surface.hotwater) heat[(j >> 1) * n + (i >> 1)]! += 1 / (CELL * CELL);
  }
  const add = (x: number, z: number, r: number, v: number, high: number) => {
    if (v <= 0) return;
    const u = x / CELL + n / 2 - 0.5;
    const w = z / CELL + n / 2 - 0.5;
    const k = Math.ceil(r / CELL) + 1;
    const total = Math.PI * r * r * lone(r);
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
    for (const [o, f] of cells) {
      const q = (f * total * v) / (sum * CELL * CELL);
      if (q <= heat[o]!) continue;
      heat[o] = q;
      tall[o] = high;
    }
  };
  const near = (x: number, z: number) => Math.floor(z / CELL + n / 2) * n + Math.floor(x / CELL + n / 2);
  const hot = (x: number, z: number) => heat[near(x, z)] ?? 0;
  for (const p of hole.json.springs) {
    if (p.poly && /features|basin|group/i.test(p.name ?? '')) {
      // The outline of a whole basin: most of it is dry ground.
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++)
          if (heat[j * n + i]! && inside(p.poly, (i + 0.5 - n / 2) * CELL, (j + 0.5 - n / 2) * CELL))
            heat[j * n + i]! *= 0.12;
    }
  }
  // Every pool of hot water, joined cells of the map, has its own way of steaming.
  pools(heat, n, (cells) => {
    let [x, z, area] = [0, 0, 0];
    for (const o of cells) {
      x += (o % n) + 0.5 - n / 2;
      z += Math.floor(o / n) + 0.5 - n / 2;
      area += heat[o]! * CELL * CELL;
    }
    const at: XZ = [(x / cells.length) * CELL, (z / cells.length) * CELL];
    const hotter = lone(Math.sqrt(area / Math.PI));
    const b = breath(
      at,
      area,
      hole.json.springs.find((p) => p.name && Math.hypot(p.at[0] - at[0], p.at[1] - at[1]) < 3)?.name ?? '',
    );
    for (const o of cells) {
      heat[o]! *= b.rate * hotter;
      tall[o] = b.tall;
    }
  });
  const water = hole.surface;
  const isHot = (x: number, z: number) =>
    water[Math.floor(z + hole.n / 2) * hole.n + Math.floor(x + hole.n / 2)] === Surface.hotwater;
  for (const p of hole.json.springs) {
    if (hot(p.at[0], p.at[1]) > 0.1 || isHot(p.at[0], p.at[1])) continue;
    // A pool that the map takes for plain water. A vent on the shore of a lake does not make the lake steam.
    const wet = hole.natural(p.at[0], p.at[1]) === Surface.water ? pool(hole, p.at, 45) : null;
    if (wet) {
      for (const o of wet)
        heat[(Math.floor(o / hole.n) >> 1) * n + ((o % hole.n) >> 1)]! += 1 / (CELL * CELL);
      continue;
    }
    const a = p.poly
      ? Math.abs(
          p.poly.reduce(
            (q, [x, z], i) =>
              q + x * p.poly![(i + 1) % p.poly!.length]![1] - p.poly![(i + 1) % p.poly!.length]![0] * z,
            0,
          ),
        ) / 2
      : 0;
    // Large outlines without water in them are whole basins, not pools.
    if (a >= 2500) continue;
    const b = breath(p.at, a, p.name ?? '');
    if (p.poly)
      add(p.at[0], p.at[1], Math.max(1.2, Math.sqrt(a / Math.PI)), (a < 60 ? 2 : 1) * b.rate, b.tall);
    else add(p.at[0], p.at[1], 1.6, 2 * b.rate, b.tall);
  }
  // Near a waterfall it is spray, which falls.ts draws.
  const spray = (at: XZ) =>
    hole.json.falls?.some((f) => Math.hypot(f.bottom[0] - at[0], f.bottom[1] - at[1]) < 80);
  for (const p of hole.json.steam ?? []) {
    if (spray(p.at)) continue;
    const name =
      hole.json.springs.find((q) => q.name && Math.hypot(q.at[0] - p.at[0], q.at[1] - p.at[1]) < 3)?.name ??
      '';
    const known = KNOWN.find(([k]) => k.test(name))?.[1];
    add(p.at[0], p.at[1], p.radius, p.rate * Math.min(known?.rate ?? 1, 1), known?.tall ?? 1);
  }
  for (const p of hole.json.geysers ?? []) {
    const b = breath(p.at, 20, p.name);
    add(p.at[0], p.at[1], 1.2 + p.height * 0.02, 1.6 * b.rate, b.tall);
  }
  for (const p of hole.json.pools ?? []) {
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++)
        if (Math.hypot((i + 0.5 - n / 2) * CELL - p.at[0], (j + 0.5 - n / 2) * CELL - p.at[1]) < p.radius + 3)
          heat[j * n + i]! *= p.steam ?? 1;
  }
  return { heat, tall };
}

/** Visit each group of cells that touch and give off heat. */
function pools(heat: Float32Array, n: number, visit: (cells: number[]) => void): void {
  const seen = new Uint8Array(heat.length);
  for (let start = 0; start < heat.length; start++) {
    if (seen[start] || !heat[start]) continue;
    const cells = [start];
    seen[start] = 1;
    for (let k = 0; k < cells.length; k++) {
      const o = cells[k]!;
      const i = o % n;
      for (const [q, ok] of [
        [o - 1, i > 0],
        [o + 1, i < n - 1],
        [o - n, o >= n],
        [o + n, o < heat.length - n],
      ] as const) {
        if (!ok || seen[q] || !heat[q]) continue;
        seen[q] = 1;
        cells.push(q);
      }
    }
    visit(cells);
  }
}

/** Cold air shows more steam: early hours, low sun, late and early in the year. */
export function coldness(hole: Hole): number {
  const [m = 7] = hole.json.light.date.split('-').map(Number);
  const [hour = 12] = hole.json.light.time.split(':').map(Number);
  const season = (Math.cos(((m - 1) / 6) * Math.PI) + 1) / 2;
  const early = Math.max(0, 1 - Math.abs(hour - 6) / 6);
  const mood = /^(steamy|crisp)$/.test(hole.json.light.mood ?? '') ? 0.3 : 0;
  return Math.min(1.5, 0.62 + 0.42 * early + 0.3 * season + mood);
}

export interface SteamActor extends Actor {
  /** Asked each frame: where the player aims. Steam in the way of it thins out; null brings it back. */
  sight(aim: () => XZ | null): void;
}

class Steam implements SteamActor {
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
    const from = sources(hole);
    this.heat = from.heat;
    this.map = halfMap(
      n,
      (i, j) => from.heat[j * n + i]!,
      (i, j) => from.heat[j * n + i]! * from.tall[j * n + i]!,
    );
    this.volume = new Volume(
      v,
      STEAM_BODY,
      {
        uHeat: { value: this.map },
        uTint: { value: tint },
        uCold: { value: this.cold },
        uDrift: { value: this.drift },
      },
      (hole.n / TILE) ** 2,
    );
    v.add(this.volume);
  }

  sight(aim: () => XZ | null): void {
    this.vapor.aim = aim;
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
          const lean = ((a * a) / (a + 3)) * LEAN + 4 * (1 - s);
          const o = 5 + a * 0.4;
          for (const [ex, ez] of [
            [-o, -o],
            [o, -o],
            [-o, o],
            [o, o],
          ] as const) {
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
        this.tiles.push({
          box: new THREE.Box3(
            new THREE.Vector3(x, lo - 0.5, z),
            new THREE.Vector3(x + TILE, hi + top, z + TILE),
          ),
          near: 0,
        });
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
    this.frustum.setFromProjectionMatrix(
      this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse),
    );
    const p = cam.position;
    const v = this.volume;
    v.begin();
    // Grid order from the camera's own cell outward is a correct depth order for boxes on a grid.
    const cx = Math.floor(p.x / TILE);
    const cz = Math.floor(p.z / TILE);
    for (const t of this.tiles)
      t.near =
        Math.abs(Math.floor(t.box.min.x / TILE + 0.5) - cx) +
        Math.abs(Math.floor(t.box.min.z / TILE + 0.5) - cz);
    this.tiles.sort((a, b) => b.near - a.near);
    const m = this.vapor.march;
    for (const t of this.tiles) {
      if (!this.frustum.intersectsBox(t.box)) continue;
      v.push(
        t.box.min,
        t.box.max,
        Math.round(THREE.MathUtils.lerp(m.near, m.far, Math.min(1, t.box.distanceToPoint(p) / 420))),
      );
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
async function tintTexture(photo: ImageData): Promise<THREE.Texture> {
  const b = await createImageBitmap(photo, { resizeWidth: 256, resizeHeight: 256, resizeQuality: 'medium' });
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
export async function create(w: World): Promise<SteamActor> {
  const [v, tint] = await Promise.all([Vapor.for(w), tintTexture(w.land!.small)]);
  return new Steam(w, v, tint);
}
