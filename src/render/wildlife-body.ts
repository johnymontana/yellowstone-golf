/** Meshes and materials of the animals: hair grown from its packed records, one draw call per kind and level. */
import * as THREE from 'three';
import { loadModel } from './models.ts';
import { attach } from './shared.ts';
import { TILE } from './wildlife-coat.ts';
import { BONES, Rig, type RigData } from './wildlife-motion.ts';

/** Same constants as tools/blender/wildlife_build.py. */
const UV_SPAN = 16;
const HAIR_MAX = 0.4;
/** Texels of one animal in the pose texture: three rows per bone, then tint. */
export const ROW = BONES * 3 + 1;

export interface Look {
  rig: Rig;
  height: number;
  /** Near, middle, far. */
  lod: THREE.BufferGeometry[];
}

/** An attribute of a loaded mesh as plain numbers. */
function read(g: THREE.BufferGeometry, name: string): { a: Float32Array; k: number } {
  const b = g.getAttribute(name) as THREE.BufferAttribute;
  const a = new Float32Array(b.count * b.itemSize);
  for (let i = 0; i < b.count; i++)
    for (let j = 0; j < b.itemSize; j++) a[i * b.itemSize + j] = b.getComponent(i, j);
  return { a, k: b.itemSize };
}

class Builder {
  readonly pos: Float32Array;
  readonly nor: Int8Array;
  readonly col: Uint8Array;
  readonly coat: Uint8Array;
  readonly uv: Float32Array;
  readonly bone: Uint8Array;
  readonly wgt: Uint8Array;
  readonly idx: Uint32Array;
  v = 0;
  t = 0;

  constructor(verts: number, tris: number) {
    this.pos = new Float32Array(verts * 3);
    this.nor = new Int8Array(verts * 4);
    this.col = new Uint8Array(verts * 4);
    this.coat = new Uint8Array(verts * 4);
    this.uv = new Float32Array(verts * 2);
    this.bone = new Uint8Array(verts * 4);
    this.wgt = new Uint8Array(verts * 4);
    this.idx = new Uint32Array(tris * 3);
  }

  weights(o: number, w: Float32Array, i: number): void {
    // Bytes that add up to 255, or limbs grow and shrink by a percent.
    let sum = 0;
    for (let j = 0; j < 4; j++) sum += w[i * 4 + j]!;
    let left = 255;
    for (let j = 3; j > 0; j--) left -= this.wgt[o * 4 + j] = Math.round((w[i * 4 + j]! / sum) * 255);
    this.wgt[o * 4] = left;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setIndex(new THREE.BufferAttribute(this.v < 65536 ? new Uint16Array(this.idx) : this.idx, 1));
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor, 4, true));
    g.setAttribute('aCol', new THREE.BufferAttribute(this.col, 4, true));
    g.setAttribute('aCoat', new THREE.BufferAttribute(this.coat, 4, true));
    g.setAttribute('aUv', new THREE.BufferAttribute(this.uv, 2));
    g.setAttribute('aBone', new THREE.BufferAttribute(this.bone, 4));
    g.setAttribute('aWeight', new THREE.BufferAttribute(this.wgt, 4, true));
    return g;
  }
}

const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));

export function assemble(
  body: THREE.Mesh,
  hair: THREE.Object3D | undefined,
  part: number,
  widen: number,
): THREE.BufferGeometry {
  body.updateWorldMatrix(true, false);
  const g = body.geometry;
  const n = g.getAttribute('position').count;
  const hg = part > 0 ? (hair as THREE.Points | undefined)?.geometry : undefined;
  const locks = hg ? Math.floor(hg.getAttribute('position').count * part) : 0;
  const tris = g.index!.count / 3;
  const b = new Builder(n + locks * 5, tris + locks * 3);
  const p = new THREE.Vector3();
  const mat = body.matrixWorld;
  {
    const [pos, nor, col, joint, weight, uv, uv1, uv2] = [
      'position',
      'normal',
      'color',
      'skinIndex',
      'skinWeight',
      'uv',
      'uv1',
      'uv2',
    ].map((k) => read(g, k));
    const ck = col!.k;
    for (let i = 0; i < n; i++) {
      p.fromArray(pos!.a, i * 3)
        .applyMatrix4(mat)
        .toArray(b.pos, i * 3);
      for (let j = 0; j < 3; j++) {
        b.nor[i * 4 + j] = Math.round(nor!.a[i * 3 + j]! * 127);
        b.col[i * 4 + j] = byte(col!.a[i * ck + j]!);
      }
      b.col[i * 4 + 3] = byte(uv1!.a[i * 2]!);
      b.coat[i * 4] = byte(uv1!.a[i * 2 + 1]!);
      b.coat[i * 4 + 1] = byte(uv2!.a[i * 2]!);
      b.uv[i * 2] = (uv!.a[i * 2]! - 0.5) * UV_SPAN;
      b.uv[i * 2 + 1] = (uv!.a[i * 2 + 1]! - 0.5) * UV_SPAN;
      for (let j = 0; j < 4; j++) b.bone[i * 4 + j] = joint!.a[i * 4 + j]!;
      b.weights(i, weight!.a, i);
    }
    b.idx.set(g.index!.array as ArrayLike<number>);
    b.v = n;
    b.t = tris;
  }
  if (hg && hair) {
    hair.updateWorldMatrix(true, false);
    const hm = hair.matrixWorld;
    const [pos, nor, col, joint, weight, size, uv1, low, tip] = [
      'position',
      'normal',
      'color',
      'skinIndex',
      'skinWeight',
      'uv',
      'uv1',
      '_low',
      '_tip',
    ].map((k) => read(hg, k));
    const m = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const s = new THREE.Vector3();
    const q = new THREE.Vector3();
    const w = new THREE.Vector3();
    const ck = col!.k;
    // Darker at the root, bleached at the tip.
    const tone = [0.72, 0.72, 1, 1, 1.28].map(Math.sqrt);
    // The packer sorts the records along a curve in space: take an even spread of them, not the first ones.
    const total = hg.getAttribute('position').count;
    for (let i = 0; i < locks; i++) {
      const h = Math.floor(((i + 0.5) * total) / locks);
      p.fromArray(pos!.a, h * 3).applyMatrix4(hm);
      m.fromArray(nor!.a, h * 3).normalize();
      e1.fromArray(low!.a, h * low!.k).normalize();
      e2.fromArray(tip!.a, h * tip!.k).normalize();
      const len = size!.a[h * 2]! * HAIR_MAX * (1 + (widen - 1) * 0.25);
      const half = ((size!.a[h * 2 + 1]! * HAIR_MAX) / 8) * widen;
      s.crossVectors(m, e1).normalize();
      for (let k = 0; k < 5; k++) {
        const o = b.v + k;
        const side = k === 4 ? 0 : k & 1 ? 1 : -1;
        q.copy(p).addScaledVector(s, side * half * (k > 1 ? 0.85 : 1));
        if (k > 1) q.addScaledVector(e1, len * 0.5);
        if (k === 4) q.addScaledVector(e2, len * 0.55);
        q.toArray(b.pos, o * 3);
        w.copy(m).addScaledVector(s, side * 0.45);
        if (k === 4) w.addScaledVector(e2, 0.35);
        else if (k > 1) w.addScaledVector(e1, 0.12);
        w.normalize();
        b.nor[o * 4] = Math.round(w.x * 127);
        b.nor[o * 4 + 1] = Math.round(w.y * 127);
        b.nor[o * 4 + 2] = Math.round(w.z * 127);
        for (let j = 0; j < 3; j++) b.col[o * 4 + j] = byte(col!.a[h * ck + j]! * tone[k]!);
        b.col[o * 4 + 3] = byte(uv1!.a[h * 2]! + (k > 1 ? 0.1 : 0));
        b.coat[o * 4] = byte(uv1!.a[h * 2 + 1]!);
        b.coat[o * 4 + 3] = 255;
        b.coat[o * 4 + 2] = byte(k === 4 ? Math.min(1, len * 6) : k > 1 ? Math.min(1, len * 6) * 0.45 : 0);
        b.uv[o * 2] = p.x * 3.1 + (k > 1 ? len * 0.5 : 0) + (k === 4 ? len * 0.5 : 0);
        b.uv[o * 2 + 1] = p.y * 2.7 + p.z * 1.9 + (side + 1) * half;
        for (let j = 0; j < 4; j++) b.bone[o * 4 + j] = joint!.a[h * 4 + j]!;
        b.weights(o, weight!.a, h);
      }
      const v = b.v;
      b.idx.set([v, v + 1, v + 3, v, v + 3, v + 2, v + 2, v + 3, v + 4], b.t * 3);
      b.v += 5;
      b.t += 3;
    }
  }
  return b.build();
}

/** `hair`: share of the locks used on the near and the middle level. */
export async function loadLooks(species: string, kinds: string[], hair: [number, number]): Promise<Look[]> {
  const { scene } = await loadModel(`animal-${species}`);
  const node = (n: string) => scene.getObjectByName(n);
  return kinds.map((k) => {
    const near = node(`${k}_0`) as THREE.Mesh;
    const data = near.userData.rig as RigData;
    const h = node(`${k}_hair`);
    return {
      rig: new Rig(data),
      height: data.height,
      lod: [
        assemble(near, h, hair[0], Math.min(1.8, 1 / Math.sqrt(hair[0]))),
        assemble(node(`${k}_1`) as THREE.Mesh, h, hair[1], Math.min(2.4, 0.95 / Math.sqrt(hair[1]))),
        assemble(node(`${k}_2`) as THREE.Mesh, undefined, 0, 1),
      ],
    };
  });
}

/** Skinning from the pose texture. Declares animalM (3 rows), animalP and animalN. */
export const SKIN_HEAD = /* glsl */ `
uniform highp sampler2D uPose;
attribute vec4 aBone;
attribute vec4 aWeight;
attribute float aSlot;
`;
export const SKIN = /* glsl */ `
int slot = int(aSlot + 0.5);
vec4 ax = vec4(0.0), ay = vec4(0.0), az = vec4(0.0);
for (int i = 0; i < 4; i++) {
  float w = aWeight[i];
  if (w <= 0.0) continue;
  int c = int(aBone[i] + 0.5) * 3;
  ax += w * texelFetch(uPose, ivec2(c, slot), 0);
  ay += w * texelFetch(uPose, ivec2(c + 1, slot), 0);
  az += w * texelFetch(uPose, ivec2(c + 2, slot), 0);
}
vec4 rest = vec4(position, 1.0);
vec3 animalP = vec3(dot(ax, rest), dot(ay, rest), dot(az, rest));
`;

export interface CoatUniforms {
  uPose: { value: THREE.Texture };
  uCoat: { value: THREE.Texture };
}

/** `aloft`: for birds in the air, which the light baked for the ground does not reach. */
export function animalMaterial(u: CoatUniforms, aloft = false): THREE.MeshStandardMaterial {
  // Hair strips are seen from both sides but lit from the side they grew on.
  const m = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0, side: THREE.DoubleSide });
  return attach(m, {
    key: aloft ? 'animal-aloft' : 'animal',
    baked: !aloft,
    patch: (s) => {
      Object.assign(s.uniforms, u);
      s.vertexShader = s.vertexShader
        .replace(
          '#include <common>',
          `#include <common>\n${SKIN_HEAD}\nuniform float uTime;\nuniform vec3 uWind;\nattribute vec4 aCol;\nattribute vec4 aCoat;\nattribute vec2 aUv;\nvarying vec4 vCol;\nvarying vec4 vCoat;\nvarying vec2 vCoatUv;`,
        )
        .replace(
          '#include <beginnormal_vertex>',
          `${SKIN}
           vec3 objectNormal = normalize(vec3(dot(ax.xyz, normal), dot(ay.xyz, normal), dot(az.xyz, normal)));
           // Long hair stirs in the wind.
           float gust = sin(uTime * 2.3 + animalP.x * 1.7 + animalP.z * 1.3) * 0.6 + sin(uTime * 5.1 + animalP.y * 9.0 + animalP.x * 3.1) * 0.4;
           animalP += vec3(uWind.x, 0.0, uWind.z) * aCoat.z * aCoat.z * 0.0045 * (1.0 + gust);
           vec4 tint = texelFetch(uPose, ivec2(${ROW - 1}, slot), 0);
           vCol = vec4(aCol.rgb * mix(tint.rgb, vec3(1.0), aCoat.y), aCol.a);
           vCoat = aCoat;
           vCoatUv = aUv + tint.a * 3.7;`,
        )
        .replace('#include <begin_vertex>', 'vec3 transformed = animalP;');
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <clipping_planes_pars_fragment>',
          `#include <clipping_planes_pars_fragment>
           uniform mediump sampler2DArray uCoat;
           varying vec4 vCol;
           varying vec4 vCoat;
           varying vec2 vCoatUv;
           /** Bend a normal by a tangent-space slope whose axes follow the coat coordinates. */
           vec3 combed(vec3 n, vec3 p, vec2 uv, vec2 k) {
             vec3 q0 = dFdx(p), q1 = dFdy(p);
             vec2 a = dFdx(uv), b = dFdy(uv);
             vec3 r0 = cross(q1, n), r1 = cross(n, q0);
             vec3 t = r0 * a.x + r1 * b.x, c = r0 * a.y + r1 * b.y;
             float d = max(dot(t, t), dot(c, c));
             float s = d == 0.0 ? 0.0 : inversesqrt(d);
             return normalize(n + (t * k.x + c * k.y) * s);
           }`,
        )
        .replace(
          '#include <map_fragment>',
          `vec3 hairS = texture(uCoat, vec3(vCoatUv / ${TILE.short.toFixed(3)}, 0.0)).rgb;
           vec3 hairW = texture(uCoat, vec3(vCoatUv / ${TILE.wool.toFixed(3)}, 1.0)).rgb;
           vec3 hairT = mix(hairS, hairW, vCoat.x);
           float hairy = 1.0 - vCoat.y;
           // Licks and clumps a hand or two wide keep the coat from looking like clay further off.
           float lick = texture(uCoat, vec3(vCoatUv / ${(TILE.wool * 4.3).toFixed(3)}, 1.0)).r + texture(uCoat, vec3(vCoatUv.yx / ${(TILE.wool * 7.1).toFixed(3)}, 0.0)).r - 1.0;
           // Stored as square roots.
           diffuseColor.rgb = vCol.rgb * vCol.rgb * (1.0 + ((hairT.r - 0.5) * mix(0.8, 1.5, vCoat.x) + lick * mix(0.5, 0.7, vCoat.x)) * hairy);`,
        )
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.32, vCoat.y);')
        .replace(
          '#include <normal_fragment_begin>',
          'float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;',
        )
        .replace(
          '#include <normal_fragment_maps>',
          'normal = combed(normal, -vViewPosition, vCoatUv, (hairT.gb * 2.0 - 1.0) * hairy * mix(0.55, 0.9, vCoat.x));',
        )
        .replace(
          'reflectedLight.directDiffuse *= mix(bakedL.r, 1.0, liveL) * cloudL;',
          `// Light that grazes hair is scattered on around the edge: soft terminator, bright rim against the sun.
           vec3 sunV = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
           float edge = pow(1.0 - saturate(dot(nonPerturbedNormal, geometryViewDir)), 2.6);
           float round = saturate(dot(nonPerturbedNormal, sunV) * 0.7 + 0.3);
           float behind = pow(saturate(-dot(geometryViewDir, sunV)), 3.0);
           // A strip shows its edge all the time: it gets less of this, or single hairs flash.
           vec3 rim = min(diffuseColor.rgb * 0.55 + 0.012, vec3(0.09)) * edge * (0.7 + 5.0 * behind) * mix(1.0, 0.4, vCoat.w);
           reflectedLight.directDiffuse += rim * uSunColor * 0.3183 * hairy * round;
           // Short hair lies flat and shines a little, more across its direction than along it.
           float gleam = pow(saturate(dot(normal, normalize(sunV + geometryViewDir))), 14.0) * saturate(dot(nonPerturbedNormal, sunV) * 3.0);
           reflectedLight.directSpecular = reflectedLight.directSpecular * mix(0.45, 1.0, vCoat.y) + uSunColor * gleam * 0.0065 * hairy * (1.0 - 0.7 * vCoat.x) * (0.4 + 1.2 * hairT.r);
           reflectedLight.directDiffuse *= mix(bakedL.r, 1.0, liveL) * cloudL * mix(0.55, 1.0, vCol.a);`,
        )
        // Birds in the air: shade from their own bodies, and sun through the thin flight feathers.
        .replace(
          '#include <aomap_fragment>',
          aloft
            ? `reflectedLight.indirectDiffuse *= vCol.a;
           reflectedLight.indirectSpecular *= vCol.a * 0.5;
           reflectedLight.directDiffuse += diffuseColor.rgb * uSunColor * 0.3183 * 0.22 * saturate(-dot(nonPerturbedNormal, normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz)));`
            : '#include <aomap_fragment>',
        )
        .replace(
          'reflectedLight.indirectDiffuse *= bakedL.g;',
          'reflectedLight.indirectDiffuse *= bakedL.g * vCol.a;',
        )
        .replace(
          'reflectedLight.indirectSpecular *= bakedL.g;',
          'reflectedLight.indirectSpecular *= bakedL.g * vCol.a * mix(0.35, 1.0, vCoat.y);',
        );
    },
  });
}

export function animalDepth(u: CoatUniforms): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${SKIN_HEAD}`)
      .replace('#include <begin_vertex>', `${SKIN}\nvec3 transformed = animalP;`);
  };
  m.customProgramCacheKey = () => 'gl:depth:animal';
  return m;
}

/** Instances of one mesh; each names its row in the pose texture. */
export class Pack {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.Material>;
  private readonly slots: THREE.InstancedBufferAttribute;
  n = 0;

  constructor(base: THREE.BufferGeometry, material: THREE.Material, most: number) {
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    for (const [k, a] of Object.entries(base.attributes)) g.setAttribute(k, a);
    this.slots = new THREE.InstancedBufferAttribute(new Float32Array(most), 1);
    this.slots.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aSlot', this.slots);
    g.instanceCount = 0;
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
  }

  clear(): void {
    this.n = 0;
  }

  push(slot: number): void {
    this.slots.array[this.n++] = slot;
  }

  flush(): void {
    this.mesh.geometry.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    this.slots.clearUpdateRanges();
    this.slots.addUpdateRange(0, this.n);
    this.slots.needsUpdate = true;
  }
}
