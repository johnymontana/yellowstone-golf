/**
 * Trunks on the ground: what fire and wind threw down, and what a lake washed ashore. Close by a mesh with roots, stubs and
 * broken ends, further out a plain stick, and beyond that a ribbon along the trunk that is never thinner than a pixel
 * but the fainter for it, so that a burnt slope keeps its pattern of pale lines from 400 m.
 */
import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';
import { restsOf, TAPER } from '../course/deadfall.ts';
import { Chunks, plantMaterial, plantDepth, STRIDE, Swarm } from './flora.ts';
import type { Model } from './impostors.ts';
import type { Quality, Tier } from './quality.ts';
import { shared } from './shared.ts';
import type { Stock } from './stand.ts';

/** Where the mesh, the stick and the ribbon end, metres. */
const REACH: Record<Tier, [number, number, number]> = {
  low: [14, 55, 330],
  medium: [24, 90, 520],
  high: [40, 150, 760],
};

/** Radius on the screen, in pixels, from which a trunk casts a shadow. */
const SHADOW_PIXELS = 2.5;

// aA: root end xyz, radius    aB: tip xyz, fade    aC: random, baked sun, sky, model
const HEAD = /* glsl */ `
attribute vec4 aA;
attribute vec4 aB;
attribute vec4 aC;
`;
/** Colour of the wood: silver where the sun bleached it, brown where it rots, dark where fire charred it. By chance `r`, the same near and far. */
const WOOD = /* glsl */ `
vec3 woodTint(float r) {
  float age = fract(r * 7.3), burnt = step(0.86, fract(r * 23.0));
  vec3 c = mix(vec3(0.62, 0.52, 0.42), vec3(1.12, 1.10, 1.06), smoothstep(0.0, 0.75, age));
  return mix(c, vec3(0.34, 0.32, 0.31), burnt * 0.8);
}
`;
const MESH = /* glsl */ `
  vec3 run = aB.xyz - aA.xyz;
  float len = length(run);
  vec3 X = run / len, Z = normalize(cross(X, vec3(0.0, 1.0, 0.0))), Y = cross(Z, X);
  float roll = (aC.x - 0.5) * 0.9, cr = cos(roll), sr = sin(roll);
  vec3 Yr = Y * cr + Z * sr, Zr = Z * cr - Y * sr;
  plantP = mix(aA.xyz, aB.xyz, 0.5) + X * position.x * len + (Yr * position.y + Zr * position.z) * aA.w;
  plantN = normalize(X * normal.x + Yr * normal.y + Zr * normal.z);
  vUvL = uv + vec2(0.0, floor(aC.x * 16.0) / 16.0 * step(aC.w, 1.5));
  vFade = aB.w;
`;
const MESH_LIGHT = /* glsl */ `
  // The underside lies in its own shade, on the ground.
  vPlant = vec4(aFlora.x * mix(0.30, 1.0, smoothstep(-0.9, 0.35, plantN.y)), aC.y, aC.z, 0.0);
  vTint = woodTint(aC.x);
  plantSky();
`;
const RIBBON = /* glsl */ `
  vec3 run = aB.xyz - aA.xyz;
  vec3 on = mix(aA.xyz, aB.xyz, position.x * 0.5 + 0.5);
  vec3 toCam = cameraPosition - on;
  float dist = length(toCam);
  vec3 side = normalize(cross(run, toCam) + vec3(1e-6));
  float r = aA.w * mix(1.0, ${TAPER.toFixed(2)}, position.x * 0.5 + 0.5);
  float thin = dist * uPixel * 0.75;
  plantP = on + side * position.y * max(r, thin);
  plantN = normalize(normalize(cross(side, run)) * sign(dot(cross(side, run), toCam)) + side * position.y * 0.5 + vec3(0.0, 0.35, 0.0));
  // Farther out it covers less than its pixel.
  vThin = min(r / thin, 1.0) * clamp((dist - uMid.x) / uMid.y, 0.0, 1.0) * (1.0 - smoothstep(uMid.z * 0.7, uMid.z, dist));
  vPlant = vec4(0.88, aC.y, aC.z, 0.0);
  vTint = (aC.w > 1.5 && aC.w < 2.5 ? vec3(0.085, 0.080, 0.077) : vec3(0.292, 0.278, 0.255) * woodTint(aC.x));
  plantSky();
`;

export class Deadfall {
  readonly object = new THREE.Group();
  private readonly near: Swarm[][];
  private readonly casters: Swarm[];
  private readonly far: Swarm;
  private readonly chunks: Chunks;
  private readonly data: Float32Array;
  private readonly reach: [number, number, number];
  private readonly materials: THREE.Material[];
  private readonly uPixel = { value: 0.001 };
  private readonly eye = new THREE.Vector3();

  constructor(hole: Hole, q: Quality, models: Model[], stock: Stock) {
    const rests = restsOf(hole);
    this.reach = REACH[q.tier];
    const mid = (i: number): [number, number] => {
      const { root, tip } = rests[i]!;
      return [(root[0] + tip[0]) / 2, (root[2] + tip[2]) / 2];
    };
    this.chunks = new Chunks(rests.length, 32, mid, (i) => {
      const { root, tip } = rests[i]!;
      const half = Math.hypot(tip[0] - root[0], tip[2] - root[2]) / 2;
      return [Math.min(root[1], tip[1]) - 1, Math.max(root[1], tip[1]) + 1, half + 0.5];
    });
    this.data = new Float32Array(rests.length * STRIDE);
    this.chunks.order.forEach((i, k) => {
      const { root, tip, girth, drift } = rests[i]!;
      const [x, z] = mid(i);
      const rnd = Math.abs(Math.sin(x * 91.7 + z * 37.3) * 4373.1) % 1;
      // Most were rotten where they broke, the others came out of the ground with their roots. Waves carry small wood without.
      const model = drift ? (girth > 0.085 && rnd < 0.6 ? 3 : 1) : rnd < 0.4 ? 0 : rnd < 0.84 ? 1 : 2;
      const light = (p: number) => hole.plane(hole.light[p]!, x, z) / 255;
      const turned = (rnd * 7.7) % 1;
      this.data.set([...root, girth, ...tip, 1, turned, light(0), light(1), model], k * STRIDE);
    });

    const uniforms = { uBranch: { value: stock.branch.texture }, uBranchN: { value: stock.branchN.texture } };
    const mesh = (lod: number) =>
      plantMaterial({
        key: `log${lod}`,
        uniforms,
        vertexHead: `${HEAD}${WOOD}attribute vec4 aFlora;\nvarying vec2 vUvL;\nvarying float vFade;\n`,
        vertex: MESH + MESH_LIGHT,
        fragmentHead: `varying vec2 vUvL;\nvarying float vFade;\nuniform sampler2D uBranch, uBranchN;\n`,
        fragment: /* glsl */ `
          if (vFade < 1.0 && dithered(vFade)) discard;
          vec3 tx = texture2D(uBranch, vUvL).rgb;
          diffuseColor.rgb = tx * tx * vTint;
          ${lod === 0 ? WOOD_NORMAL : ''}`,
        live: true,
      });
    const depth = plantDepth({
      key: 'log',
      uniforms: { ...shared },
      vertexHead: `${HEAD}varying vec2 vUvL;\nvarying float vFade;\n`,
      vertex: MESH,
      cutHead: '',
      cut: '',
    });
    const ribbon = plantMaterial({
      key: 'logfar',
      uniforms: {
        uPixel: this.uPixel,
        uMid: { value: new THREE.Vector3(this.reach[1] * 0.88, this.reach[1] * 0.12, this.reach[2]) },
      },
      vertexHead: `${HEAD}${WOOD}uniform float uPixel;\nuniform vec3 uMid;\nvarying float vThin;\n`,
      vertex: RIBBON,
      fragmentHead: 'varying float vThin;\n',
      fragment: 'diffuseColor = vec4(vTint, vThin);',
      blend: true,
    });
    const mats = [mesh(0), mesh(1)];
    this.materials = [...mats, depth, ribbon];
    const add = (s: Swarm, receive: boolean) => {
      s.mesh.receiveShadow = receive;
      this.object.add(s.mesh);
      return s;
    };
    this.near = mats.map((m, l) => models.map((g) => add(new Swarm(g.lods[l]!, m, 128), true)));
    this.casters = models.map((g) => add(new Swarm(g.lods[1], mats[1]!, 128), false).shadowOnly(depth));
    const strip = new THREE.PlaneGeometry(2, 2);
    this.far = add(new Swarm(strip, ribbon, Math.max(rests.length, 1)), false);
  }

  /** `pixel`: width of a pixel at one metre. */
  cull(p: THREE.Vector3, frustum: THREE.Frustum, pixel: number): void {
    this.uPixel.value = pixel;
    this.eye.copy(p);
    const [r0, r1, r2] = this.reach;
    const { near, far, data } = this;
    for (const l of near) for (const s of l) s.begin();
    far.begin();
    for (const c of this.chunks.list) {
      const d = c.box.distanceToPoint(p);
      if (d > r2 || !frustum.intersectsBox(c.box)) continue;
      for (let i = c.from; i < c.to && d < r1; i++) {
        const o = i * STRIDE;
        const e = Math.hypot(
          (data[o]! + data[o + 4]!) / 2 - p.x,
          (data[o + 1]! + data[o + 5]!) / 2 - p.y,
          (data[o + 2]! + data[o + 6]!) / 2 - p.z,
        );
        if (e >= r1) continue;
        const model = data[o + 11]!;
        const edge = r0 * 0.88;
        if (e < r0) {
          const s = near[0]![model]!;
          s.data[s.push(data, i) + 7] = e > edge ? (r0 - e) / (r0 - edge) : 1;
        }
        if (e > edge) {
          const s = near[1]![model]!;
          s.data[s.push(data, i) + 7] =
            e < r0
              ? Math.min((e - r0) / (r0 - edge), -1e-3)
              : e > r1 * 0.88
                ? 1 - (e - r1 * 0.88) / (r1 * 0.12)
                : 1;
        }
      }
      if (d + c.box.max.distanceTo(c.box.min) > r1 * 0.88) far.append(data, c.from, c.to);
    }
    for (const l of near) for (const s of l) s.end();
    far.end();
  }

  /** Trunks inside the live shadow map. One so thin on the screen that its shadow would break up into dots casts none. */
  cast(at: THREE.Vector3, radius: number): void {
    const { data, eye } = this;
    const thin = SHADOW_PIXELS * this.uPixel.value;
    for (const s of this.casters) s.begin();
    for (const c of this.chunks.list) {
      const dx = Math.max(c.box.min.x - at.x, 0, at.x - c.box.max.x);
      const dz = Math.max(c.box.min.z - at.z, 0, at.z - c.box.max.z);
      if (Math.max(dx, dz) > radius) continue;
      for (let i = c.from; i < c.to; i++) {
        const o = i * STRIDE;
        const away = Math.hypot(data[o]! - eye.x, data[o + 1]! - eye.y, data[o + 2]! - eye.z);
        if (data[o + 3]! > away * thin) this.casters[data[o + 11]!]!.push(data, i);
      }
    }
    for (const s of this.casters) s.end();
  }

  dispose(): void {
    for (const s of [...this.near.flat(), ...this.casters, this.far]) s.dispose();
    this.materials.forEach((m) => m.dispose());
  }
}

/** The grain and the cracks of the wood, from the normal map of the atlas. */
const WOOD_NORMAL = /* glsl */ `
  vec3 e1 = dFdx(vRay), e2 = dFdy(vRay);
  vec2 dx = dFdx(vUvL), dy = dFdy(vUvL);
  vec3 r1 = cross(e2, plantNormal), r2 = cross(plantNormal, e1);
  float det = dot(e1, r1);
  vec3 T = (dx.x * r1 + dy.x * r2) * sign(det), B = (dx.y * r1 + dy.y * r2) * sign(det);
  float k = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
  vec2 nt = texture2D(uBranchN, vUvL).xy * 2.0 - 1.0;
  plantNormal = normalize(plantNormal + (T * nt.x + B * nt.y) * k * 1.1);
`;
