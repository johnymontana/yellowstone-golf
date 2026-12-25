/**
 * What forest and grass share: how plants take light, how they move in the wind, how instances are stored,
 * and the branch textures. Plants use a cheaper light model than the ground: Lambert with a soft terminator,
 * light passing through needles and blades toward the viewer, and sky light from the low mips of the sky map.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { loadBy } from '../course/files.ts';
import { attach } from './shared.ts';

/** Vertex side: call plantSky() once, fill vPlant, and set vPN to the world normal. */
export const PLANT_VERTEX = /* glsl */ `
uniform float uTime;
uniform vec3 uWind;
uniform sampler2D uSkyMap;
uniform vec4 uCloud;
varying vec3 vPN;
varying vec4 vPlant; // openness, baked sun, sky, leaf (1) or wood (0)
varying vec3 vTint;
varying vec3 vSkyUp;
varying vec3 vSkyLow;
varying float vCloud;
float cloudBit(vec2 p) {
  vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f);
  vec4 h = fract(sin(vec4(dot(i, vec2(127.1, 311.7)), dot(i + vec2(1, 0), vec2(127.1, 311.7)), dot(i + vec2(0, 1), vec2(127.1, 311.7)), dot(i + vec2(1, 1), vec2(127.1, 311.7)))) * 4375.85);
  return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y);
}
/** The same drifting cloud shade as the ground has (cloudShade() in shared.ts), once per vertex. */
float plantCloud(vec2 xz) {
  if (uCloud.x <= 0.0) return 1.0;
  vec2 p = xz * uCloud.y + uCloud.zw;
  float n = cloudBit(p) * 0.62 + cloudBit(p * 2.7 + 5.3) * 0.26 + cloudBit(p * 6.1 + 1.7) * 0.12;
  return 1.0 - uCloud.x * mix(0.35, 1.0, smoothstep(500.0, 1500.0, length(xz))) * smoothstep(0.52, 0.66, n);
}
void plantSky() {
  vSkyUp = 0.5 * (textureLod(uSkyMap, vec2(0.25, 0.75), 7.0).rgb + textureLod(uSkyMap, vec2(0.75, 0.75), 7.0).rgb);
  vSkyLow = 0.5 * (textureLod(uSkyMap, vec2(0.25, 0.5), 7.0).rgb + textureLod(uSkyMap, vec2(0.75, 0.5), 7.0).rgb);
}
float plantHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
/** Gusts that travel with the wind: 0-1. */
float gustAt(vec2 xz) {
  vec2 d = uWind.xz / max(length(uWind.xz), 0.1);
  float a = dot(xz, d), b = dot(xz, vec2(-d.y, d.x));
  float t = uTime * (1.5 + length(uWind.xz) * 0.8);
  float g = sin(a * 0.11 - t * 0.12 + sin(b * 0.07) * 1.6) * 0.5 + sin(a * 0.031 + b * 0.023 - t * 0.035) * 0.5;
  return 0.5 + 0.5 * g * (0.4 + 0.6 * uWind.y);
}
`;

const PLANT_FRAGMENT = /* glsl */ `
varying vec3 vPN;
varying vec4 vPlant;
varying vec3 vTint;
varying vec3 vSkyUp;
varying vec3 vSkyLow;
varying float vCloud;
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
/** Keep share f of the pixels; a negative f keeps exactly those that |f| gives up. */
bool dithered(float f) { return f >= 0.0 ? ign(gl_FragCoord.xy) >= f : ign(gl_FragCoord.xy) < -f; }
/** sun: visibility 0-1; leaf: 1 lets light through, 0 is wood or stone. */
vec3 plantLight(vec3 alb, vec3 n, float open, float sun, float sky, float leaf) {
  vec3 ray = normalize(vRay);
  float nl = dot(n, uSunDir);
  float front = mix(max(nl, 0.0), max(nl * 0.74 + 0.26, 0.0) * 0.92, leaf);
  float toward = max(dot(ray, uSunDir), 0.0);
#ifdef PLANT_THIN
  // A broad leaf is thinner than a needle: against the light a whole crown glows, not only what stands before the sun.
  float thru = leaf * (0.20 + 0.42 * toward * toward + 0.5 * pow(toward, 8.0)) * (1.0 - 0.6 * front);
#else
  float thru = leaf * (0.10 + 0.6 * pow(toward, 6.0)) * (1.0 - 0.6 * front);
#endif
  vec3 s = uSunColor * sun * vCloud * 0.31831;
  vec3 c = alb * s * front * (0.35 + 0.65 * open);
  c += alb * vec3(1.14, 1.08, 0.70) * s * thru * open;
  // Sky, and sunlight thrown back by the ground and the plants around.
  c += alb * (mix(vSkyLow, vSkyUp, n.y * 0.5 + 0.5) * sky + uSunColor * max(uSunDir.y, 0.1) * 0.02) * open;
#ifdef PLANT_SHEEN
  // The ground shader is a rough dielectric that turns pale against the light; blades over it have to do the same.
  float nv = max(-dot(n, ray), 0.05), l0 = max(nl, 0.0);
  vec3 h = normalize(uSunDir - ray);
  float nh = max(dot(n, h), 0.0), d = nh * nh * (0.81 - 1.0) + 1.0;
  float F = 0.04 + 0.96 * pow(1.0 - max(dot(uSunDir, h), 0.0), 5.0);
  float V = 0.5 / (l0 * sqrt(nv * nv * 0.19 + 0.81) + nv * sqrt(l0 * l0 * 0.19 + 0.81));
  c += (uSunColor * sun * vCloud * l0 * 0.81 / (3.14159 * d * d) * V * F + 0.038 * vSkyLow * sky) * open;
#endif
  return c;
}
`;

export interface PlantOptions {
  key: string;
  uniforms: Record<string, THREE.IUniform>;
  /** Declarations, and code that sets \`vec3 plantP\` (world position) and \`vec3 plantN\`. */
  vertexHead: string;
  vertex: string;
  fragmentHead: string;
  /** Sets diffuseColor (with alpha) or discards. May change \`vec3 plantNormal\`, \`float plantOpen\`, \`float plantSun\`, \`float plantLeaf\`, or \`float plantLit\`, the share of the live sun that reaches the slope. */
  fragment: string;
  /** Take part in the live shadow map; without it only baked light is used. */
  live?: boolean;
  /** Alpha at which a texel counts as leaf; undefined for solid geometry. */
  alphaTest?: number;
  msaa?: boolean;
  side?: THREE.Side;
  /** Pale gloss at low angles, as the ground has it. */
  sheen?: boolean;
  /** Broad leaves, which let more light through than needles. */
  thin?: boolean;
  /** Mix with what lies behind by diffuseColor.a: for things narrower than a pixel. */
  blend?: boolean;
}

const LIVE = /* glsl */ `
#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
  float liveL = liveShadow((cameraPosition + vRay).xz);
  if (liveL > 0.0) {
    float sh = getShadow(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize, directionalLightShadows[0].shadowIntensity,
      directionalLightShadows[0].shadowBias, directionalLightShadows[0].shadowRadius, vDirectionalShadowCoord[0]);
    plantSun = mix(plantSun, sh * plantLit, liveL);
  }
#endif
`;

/** A Lambert material whose light comes from plantLight(). Haze is added by attach(). */
export function plantMaterial(o: PlantOptions): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({
    side: o.side ?? THREE.DoubleSide,
    transparent: !!o.blend,
    depthWrite: !o.blend,
  });
  const coverage = o.alphaTest !== undefined && !!o.msaa;
  m.alphaToCoverage = coverage;
  const cut =
    o.alphaTest === undefined
      ? o.blend
        ? ''
        : 'diffuseColor.a = 1.0;'
      : coverage
        ? `diffuseColor.a = smoothstep(${o.alphaTest.toFixed(3)} - 0.12, ${o.alphaTest.toFixed(3)} + max(fwidth(diffuseColor.a), 0.05), diffuseColor.a); if (diffuseColor.a < 0.02) discard;`
        : `if (diffuseColor.a < ${o.alphaTest.toFixed(3)}) discard; diffuseColor.a = 1.0;`;
  return attach(m, {
    baked: false,
    key: `plant:${o.key}:${coverage}:${!!o.sheen}${o.thin ? ':thin' : ''}`,
    patch: (s) => {
      Object.assign(s.uniforms, o.uniforms);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\n${PLANT_VERTEX}\n${o.vertexHead}`)
        .replace(
          '#include <beginnormal_vertex>',
          `vec3 plantP; vec3 plantN;\n${o.vertex}\nvPN = plantN; vCloud = plantCloud(plantP.xz);\nvec3 objectNormal = plantN;`,
        )
        .replace('#include <begin_vertex>', 'vec3 transformed = plantP;');
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <clipping_planes_pars_fragment>',
          `#include <clipping_planes_pars_fragment>\n${o.sheen ? '#define PLANT_SHEEN\n' : ''}${o.thin ? '#define PLANT_THIN\n' : ''}${PLANT_FRAGMENT}\n${o.fragmentHead}`,
        )
        .replace(
          '#include <map_fragment>',
          `vec3 plantNormal = normalize(vPN);
           float plantOpen = vPlant.x, plantSun = vPlant.y, plantLeaf = vPlant.w, plantLit = 1.0;
           ${o.fragment}
           ${cut}`,
        )
        .replace('#include <normal_fragment_begin>', 'vec3 normal = plantNormal;')
        .replace('#include <normal_fragment_maps>', '')
        .replace(
          '#include <lights_fragment_begin>',
          `${o.live ? LIVE : ''} reflectedLight.directDiffuse = plantLight(diffuseColor.rgb, plantNormal, plantOpen, plantSun, vPlant.z, plantLeaf);`,
        )
        .replace('#include <lights_fragment_maps>', '')
        .replace('#include <lights_fragment_end>', '')
        .replace('#include <aomap_fragment>', '');
    },
  });
}

/** Depth-only twin of a plant material for the shadow map. */
export function plantDepth(
  o: Pick<PlantOptions, 'key' | 'uniforms' | 'vertexHead' | 'vertex'> & { cut: string; cutHead: string },
): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  const u = o.uniforms;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${PLANT_VERTEX}\n${o.vertexHead}`)
      .replace(
        '#include <begin_vertex>',
        `vec3 plantP; vec3 plantN;\n${o.vertex}\nvec3 transformed = plantP;`,
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${o.cutHead}`)
      .replace('#include <map_fragment>', o.cut);
  };
  m.customProgramCacheKey = () => `gl:depth:${o.key}`;
  return m;
}

/** Floats per plant in a Swarm: aA = foot xyz, yaw; aB, aC = what the shader makes of them. */
export const STRIDE = 12;

/** Many copies of one geometry, refilled on the CPU as the camera moves. */
export class Swarm {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.Material>;
  count = 0;
  data: Float32Array<ArrayBuffer>;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private buffer!: THREE.InstancedInterleavedBuffer;

  constructor(src: THREE.BufferGeometry, material: THREE.Material, capacity: number) {
    for (const k of Object.keys(src.attributes)) this.geometry.setAttribute(k, src.getAttribute(k));
    this.geometry.setIndex(src.getIndex());
    this.data = new Float32Array(capacity * STRIDE);
    this.bind();
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
  }

  private bind(): void {
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    ['aA', 'aB', 'aC'].forEach((k, i) =>
      this.geometry.setAttribute(k, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4)),
    );
  }

  private room(n: number): void {
    if (n * STRIDE <= this.data.length) return;
    const d = new Float32Array(Math.max(this.data.length * 2, n * STRIDE));
    d.set(this.data);
    this.data = d;
    this.bind();
  }

  begin(): void {
    this.count = 0;
  }

  /** Copy plant i of `src`; returns the offset of its floats for changes. */
  push(src: Float32Array, i: number): number {
    this.room(this.count + 1);
    const o = this.count++ * STRIDE;
    const s = i * STRIDE;
    for (let k = 0; k < STRIDE; k++) this.data[o + k] = src[s + k]!;
    return o;
  }

  /** Copy plants [from, to) of `src`. */
  append(src: Float32Array, from: number, to: number): void {
    this.room(this.count + to - from);
    this.data.set(src.subarray(from * STRIDE, to * STRIDE), this.count * STRIDE);
    this.count += to - from;
  }

  end(): void {
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (!this.count) return;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, this.count * STRIDE);
    this.buffer.needsUpdate = true;
  }

  /** Draw in the shadow pass only. */
  shadowOnly(depth: THREE.Material): this {
    this.mesh.castShadow = true;
    this.mesh.customDepthMaterial = depth;
    this.mesh.onBeforeShadow = () => void (this.geometry.instanceCount = this.count);
    this.mesh.onBeforeRender = () => void (this.geometry.instanceCount = 0);
    return this;
  }

  dispose(): void {
    this.geometry.dispose();
  }
}

/** Plants sorted into square chunks, so that whole chunks can be skipped. */
export class Chunks {
  /** x, z of the corner, lowest and highest point, first plant, one past the last. */
  readonly list: { box: THREE.Box3; from: number; to: number; near: number }[] = [];
  /** Plant indices in chunk order. */
  readonly order: Uint32Array;

  constructor(
    n: number,
    size: number,
    at: (i: number) => [x: number, z: number],
    span: (i: number) => [lo: number, hi: number, r: number],
  ) {
    const cells = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const [x, z] = at(i);
      const k = (Math.floor(z / size) + 512) * 1024 + Math.floor(x / size) + 512;
      let c = cells.get(k);
      if (!c) cells.set(k, (c = []));
      c.push(i);
    }
    this.order = new Uint32Array(n);
    let o = 0;
    for (const c of cells.values()) {
      const box = new THREE.Box3();
      const from = o;
      for (const i of c) {
        const [x, z] = at(i);
        const [lo, hi, r] = span(i);
        box.expandByPoint(P.set(x - r, lo, z - r)).expandByPoint(P.set(x + r, hi, z + r));
        this.order[o++] = i;
      }
      this.list.push({ box, from, to: o, near: 0 });
    }
  }
}
const P = new THREE.Vector3();

/** A packed plant mesh with its positions back in metres and its texture rows counted from the bottom, as render targets have them. */
export function plantGeometry(m: THREE.Mesh): THREE.BufferGeometry {
  m.updateWorldMatrix(true, false);
  const src = m.geometry;
  const out = new THREE.BufferGeometry();
  const float = (k: string, size: number) => {
    const a = src.getAttribute(k);
    const f = new Float32Array(a.count * size);
    for (let i = 0; i < a.count; i++) for (let c = 0; c < size; c++) f[i * size + c] = a.getComponent(i, c);
    return new THREE.BufferAttribute(f, size);
  };
  const pack = (a: THREE.BufferAttribute, k: number, T: typeof Int8Array | typeof Uint8Array) => {
    const v = new T(a.array.length);
    for (let i = 0; i < v.length; i++) v[i] = Math.round(a.array[i]! * k);
    return new THREE.BufferAttribute(v, a.itemSize, true);
  };
  const uv = float('uv', 2);
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  out.setAttribute('position', float('position', 3).applyMatrix4(m.matrixWorld));
  out.setAttribute('normal', pack(float('normal', 3), 127, Int8Array));
  out.setAttribute('uv', uv);
  out.setAttribute('aFlora', pack(float('_flora', 4), 255, Uint8Array));
  out.setIndex(src.getIndex());
  return out;
}

const COPY_VERT = /* glsl */ `out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** A render target used as a plain texture with mips. */
export function textureTarget(w: number, h: number, anisotropy: number, count = 1): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(w, h, {
    count,
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    anisotropy,
  });
}

export const bytes = (t: THREE.WebGLRenderTarget) =>
  Math.round(((t.width * t.height * 4 * 4) / 3) * t.textures.length);

const loader = new THREE.TextureLoader();
export async function rawTexture(name: string, srgb: boolean): Promise<THREE.Texture> {
  const t = await loadBy(`textures/${name}.webp`, (url) => loader.loadAsync(url));
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/**
 * Colour and alpha travel as two opaque images, because browsers may drop the colour under transparent pixels.
 * They are joined on the GPU; colour is stored as its square root, which every phone can render to and filter.
 */
export async function cutoutTexture(
  r: THREE.WebGLRenderer,
  color: string,
  alpha: string,
  size: number,
  anisotropy: number,
  wrap: THREE.Wrapping,
  /** Height, where it is not the width. */
  high = size,
): Promise<THREE.WebGLRenderTarget> {
  const [c, a] = await Promise.all([rawTexture(color, true), rawTexture(alpha, false)]);
  const t = textureTarget(size, high, anisotropy);
  t.texture.wrapT = wrap;
  const q = new FullScreenQuad(
    new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: COPY_VERT,
      fragmentShader: /* glsl */ `in vec2 vUv; out vec4 o; uniform sampler2D uC, uA;
        void main() { o = vec4(sqrt(texture(uC, vUv).rgb), texture(uA, vUv).r); }`,
      uniforms: { uC: { value: c }, uA: { value: a } },
      depthTest: false,
      depthWrite: false,
    }),
  );
  const prev = r.getRenderTarget();
  r.setRenderTarget(t);
  q.render(r);
  r.setRenderTarget(prev);
  q.material.dispose();
  q.dispose();
  c.dispose();
  a.dispose();
  return t;
}
