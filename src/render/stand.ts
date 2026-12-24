/**
 * Trees that share one set of textures, at every distance: full mesh near the camera, light mesh further out,
 * then pictures, one to a tree or five to a patch of hillside. forest.ts says where they stand.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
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
import { LEAVES, LEAVES_FRAGMENT, OLD_BARK, TREE_TINT } from './foliage.ts';
import { clumpGeometry, FAR, farMaterial, Impostors, type Model } from './impostors.ts';
import { loadModel } from './models.ts';
import type { Quality } from './quality.ts';
import { shared } from './shared.ts';

/** Share of a distance over which two levels of detail are mixed. */
const BAND = 0.12;

// aA: foot xyz, yaw    aB: height scale, crown scale, fade, random    aC: shade line, sky at the foot, height, model
const MESH_HEAD = /* glsl */ `
attribute vec4 aA;
attribute vec4 aB;
attribute vec4 aC;
attribute vec4 aFlora; // openness, flex, phase, trunk
varying vec2 vUvT;
varying float vFade;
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

/**
 * The sun is half a degree wide: what stands high up throws a shade as soft as it is far from the ground. Under a low sun
 * the tip of a bare trunk leaves nothing, and a branch no hard bar across the grass. The shadow map holds only yes or no,
 * so a share of its texels stays open, in a pattern that the filter of the shadow map turns into grey.
 */
const SOFT_VERTEX = /* glsl */ `
  float wide = mix(0.3, 0.34 * (1.0 - 0.85 * ty / aC.z), aFlora.w);
  vKeep = wide / max(0.0093 * ty / max(uSunDir.y, 0.08), wide);
`;
// Every other texel, as on a chessboard: the one pattern that the filter wipes out. Quarters came through as a grid of dots.
const SOFT_CUT = 'if (vKeep < 0.25 + 0.5 * mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.0)) discard;';

const MESH_LIGHT = /* glsl */ `
  float t = ty / aC.z;
  float inside = mix(aC.y, 1.0, smoothstep(0.15, 0.9, t));
  vPlant = vec4(aFlora.x * mix(0.72, 1.0, inside), smoothstep(aC.x - 0.14, aC.x + 0.14, t), inside, 1.0 - aFlora.w);
#ifdef LEAVES
  vTint = mix(leafColour(aB.w, aC.w), vec3(0.85 + 0.3 * fract(aB.w * 13.7)), aFlora.w);
  vQuake *= 0.4 + 0.6 * gust;
  vFoot = aC.w < 3.5 ? q.y : 9.0;
#else
  vTint = mix(treeTint(aB.w), vec3(0.85 + 0.3 * fract(aB.w * 13.7)), aFlora.w);
#endif
  plantSky();
`;

const MESH_FRAGMENT_HEAD = /* glsl */ `
varying vec2 vUvT;
varying float vFade;
uniform sampler2D uBranch;
uniform sampler2D uBranchN;
uniform float uBranchSize;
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
#ifdef LEAVES
  float leaf = smoothstep(0.04, 0.12, (tx.g - tx.r) / max(tx.g, 1e-3)) * plantLeaf;
  vec3 wood = tx.rgb * tx.rgb * mix(vTint, vec3(1.0), plantLeaf), blade = vTint * leafy(tx.rgb * tx.rgb);
#ifdef TREMBLE
  // Every leaf has a number, and turns to and fro in a time of its own.
  float own = texture2D(uBranchN, vUvT).z;
  if (own < uShed && leaf > 0.5) discard;
  float quake = leaf * vQuake * sin(uTime * (6.0 + 6.0 * own) + own * 90.0);
  plantNormal = normalize(plantNormal + quake * vec3(0.9, 0.35, -0.7));
  blade *= 1.0 + 0.30 * quake;
#else
  blade *= glitter(vUvT * 170.0);
#endif
  if (vFoot < 2.0) wood = oldBark(wood, vUvT);
  diffuseColor.rgb = mix(wood, blade, leaf);
  plantLeaf = leaf;
#endif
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

/** Models and the textures they are painted with. */
export interface Stock {
  models: Model[];
  /** Colour with alpha, and normals, as render targets. */
  branch: THREE.WebGLRenderTarget;
  branchN: THREE.WebGLRenderTarget;
  /** Broad leaves in the colour of the season: uniforms of foliage.ts, and the first model that has none at all. */
  leaves: { bare: number; uniforms: Record<string, THREE.IUniform> } | null;
}

/** Plants in chunks, STRIDE floats each: aA = foot and turn, aB = scales, fade, random, aC = shade line, sky, height, model. */
export interface Planted {
  chunks: Pick<Chunks, 'list'>;
  data: Float32Array;
}

/** Models of a file in public/models that come in two levels of detail. */
export async function loadModels(glb: string, names: readonly string[]): Promise<Model[]> {
  const g = await loadModel(glb);
  g.scene.updateMatrixWorld(true);
  return names.map((name) => {
    const at = (l: number) => g.scene.getObjectByName(`${name}_lod${l}`) as THREE.Mesh;
    const { height, radius } = at(0).userData as { height: number; radius: number };
    return { name, height, radius, lods: [plantGeometry(at(0)), plantGeometry(at(1))] };
  });
}

export async function loadStock(
  r: THREE.WebGLRenderer,
  q: Quality,
  names: readonly string[],
  glb: string,
  texture: string,
  leaves: Stock['leaves'] = null,
): Promise<Stock> {
  const size = FAR[q.tier].branches;
  const [models, branch, normals] = await Promise.all([
    loadModels(glb, names),
    cutoutTexture(r, `${texture}-color`, `${texture}-alpha`, size, q.anisotropy, THREE.RepeatWrapping),
    rawTexture(`${texture}-normal`, false),
  ]);
  const branchN = textureTarget(size / 2, size / 2, 1);
  branchN.texture.wrapT = THREE.RepeatWrapping;
  copy(r, normals, branchN);
  normals.dispose();
  return { models, branch, branchN, leaves };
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

export class Stand {
  readonly object = new THREE.Group();
  readonly textureBytes: number;
  private readonly models: Model[];
  private readonly near: Swarm[][];
  private readonly casters: Swarm[];
  private readonly far: Swarm;
  private readonly ring: Swarm;
  private readonly pictures: Impostors;
  private readonly materials: THREE.Material[] = [];
  private readonly targets: THREE.WebGLRenderTarget[];
  /** First model without leaves. */
  private readonly bare: number;
  private readonly dNear: number;
  private readonly dMid: number;
  private readonly dFar: number;
  /** Trees one by one, and handfuls of five. */
  private readonly trees: Planted;
  private readonly clumps: Planted;

  constructor(r: THREE.WebGLRenderer, q: Quality, stock: Stock, trees: Planted, clumps: Planted) {
    const { models, branch, branchN, leaves } = stock;
    this.models = models;
    this.trees = trees;
    this.clumps = clumps;
    this.targets = [branch, branchN];
    this.bare = leaves?.bare ?? Infinity;
    this.dNear = q.treeNear;
    this.dMid = q.treeMid;
    this.dFar = q.treeFar;
    this.pictures = new Impostors(
      r,
      models,
      branch.texture,
      branchN.texture,
      FAR[q.tier],
      Math.min(q.anisotropy, 4),
      leaves?.uniforms.uShed!.value as number | undefined,
    );
    this.pictures.uniforms.uMid!.value.set(this.dMid * (1 - BAND), this.dMid * BAND);
    this.textureBytes = [branch, branchN, this.pictures.color, this.pictures.normal].reduce(
      (n, t) => n + bytes(t),
      0,
    );
    const uniforms = {
      uBranch: { value: branch.texture },
      uBranchN: { value: branchN.texture },
      uBranchSize: { value: branch.width },
      ...leaves?.uniforms,
    };
    const msaa = q.msaa > 0;
    const keep = <T extends THREE.Material>(m: T) => (this.materials.push(m), m);
    const mesh = (lod: number) =>
      keep(
        plantMaterial({
          key: `tree${lod}${leaves ? ':leaves' : ''}`,
          uniforms,
          vertexHead:
            (leaves ? `#define LEAVES\nvarying float vFoot;\n${LEAVES}` : '') + MESH_HEAD + TREE_TINT,
          vertex: MESH_VERTEX + MESH_LIGHT,
          fragmentHead:
            (q.tier !== 'low' && lod === 0 ? '#define PLANT_NORMALS\n' : '') +
            (leaves
              ? `#define LEAVES\n${lod === 0 ? '#define TREMBLE\n' : ''}${LEAVES_FRAGMENT}${OLD_BARK}`
              : '') +
            MESH_FRAGMENT_HEAD,
          fragment: MESH_FRAGMENT,
          alphaTest: 0.42,
          msaa,
          live: true,
          thin: !!leaves,
        }),
      );
    const depth = keep(
      plantDepth({
        key: 'tree',
        uniforms: { ...shared, ...uniforms },
        vertexHead: `${MESH_HEAD}${TREE_TINT}uniform vec3 uSunDir; varying float vKeep;`,
        vertex: MESH_VERTEX + SOFT_VERTEX,
        cutHead: 'varying vec2 vUvT; uniform sampler2D uBranch; varying float vKeep;',
        cut: `if (texture2D(uBranch, vUvT).a < 0.36) discard;\n${SOFT_CUT}`,
      }),
    );
    const cap = q.tier === 'high' ? 256 : 96;
    const mats = [mesh(0), mesh(1)];
    this.near = mats.map((mat, l) =>
      models.map((m) => this.add(new Swarm(m.lods[l]!, mat, l ? cap * 3 : cap), true)),
    );
    this.casters = models.map((m) => this.add(new Swarm(m.lods[1], mats[1]!, cap), false).shadowOnly(depth));
    const picture = (ring: boolean) =>
      keep(farMaterial({ impostors: this.pictures, models: models.length, ring, leaves, msaa }));
    const room = (p: Planted) => Math.max(p.data.length / STRIDE, 1);
    this.far = this.add(new Swarm(this.pictures.quad, picture(false), room(trees)), false);
    this.ring = this.add(new Swarm(clumpGeometry(5), picture(true), room(clumps)), false);
  }

  private add(s: Swarm, receive: boolean): Swarm {
    s.mesh.receiveShadow = receive;
    this.object.add(s.mesh);
    return s;
  }

  /** Sort out what is drawn, and how, from a camera at `p`. */
  cull(p: THREE.Vector3, frustum: THREE.Frustum, clear: THREE.Vector3 | null): void {
    const { near, far } = this;
    const trees = this.trees.data;
    const n1 = this.dNear * (1 - BAND);
    const m1 = this.dMid * (1 - BAND);
    for (const l of near) for (const s of l) s.begin();
    far.begin();
    for (const c of inSight(this.trees.chunks, p, frustum)) {
      if (c.near < this.dMid) {
        for (let i = c.from; i < c.to; i++) {
          const o = i * STRIDE;
          const model = trees[o + 11]!;
          let d = Math.hypot(trees[o]! - p.x, trees[o + 1]! - p.y, trees[o + 2]! - p.z);
          // Two bare trunks that share their pixels look like a string of beads: change over at once.
          if (model >= this.bare) d = snap(snap(d, n1, this.dNear), m1, this.dMid);
          if (d >= this.dMid) continue;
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
    this.ring.begin();
    for (const c of inSight(this.clumps.chunks, p, frustum)) this.ring.append(this.clumps.data, c.from, c.to);
    this.ring.end();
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
  cast(at: THREE.Vector3, radius: number): void {
    const s = shared.uSunDir.value;
    const flat = Math.hypot(s.x, s.z) || 1;
    const dx = s.x / flat;
    const dz = s.z / flat;
    const run = flat / Math.max(s.y, 0.05);
    const t = this.trees.data;
    for (const c of this.casters) c.begin();
    for (const c of this.trees.chunks.list) {
      const b = c.box;
      const cx = (b.min.x + b.max.x) / 2 - at.x;
      const cz = (b.min.z + b.max.z) / 2 - at.z;
      const far = radius + 26 + Math.min((b.max.y - b.min.y) * run, 160);
      if (cx * cx + cz * cz > far * far) continue;
      for (let i = c.from; i < c.to; i++) {
        const o = i * STRIDE;
        const x = t[o]! - at.x;
        const z = t[o + 2]! - at.z;
        const a = x * dx + z * dz;
        const p = Math.abs(x * dz - z * dx);
        if (p > radius + 3 || a < -radius - 3 || a > radius + Math.min(t[o + 10]! * run, 150)) continue;
        this.casters[t[o + 11]!]!.push(t, i);
      }
    }
    for (const c of this.casters) c.end();
  }

  dispose(): void {
    for (const s of [...this.near.flat(), ...this.casters, this.far, this.ring]) s.dispose();
    this.materials.forEach((m) => m.dispose());
    this.targets.forEach((t) => t.dispose());
    this.pictures.dispose();
  }
}

/** The nearer end of a band for a distance inside it. */
const snap = (d: number, from: number, to: number) =>
  d > from && d < to ? (d < (from + to) / 2 ? from : to) : d;

/** Chunks in the picture, nearest first, so that depth testing hides what stands behind. */
function inSight(chunks: Pick<Chunks, 'list'>, p: THREE.Vector3, frustum: THREE.Frustum): Chunks['list'] {
  const seen: Chunks['list'] = [];
  for (const c of chunks.list) {
    c.near = c.box.distanceToPoint(p);
    if (frustum.intersectsBox(c.box)) seen.push(c);
  }
  return seen.sort((a, b) => a.near - b.near);
}
