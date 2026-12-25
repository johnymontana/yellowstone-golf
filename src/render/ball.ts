/**
 * The ball: 332 dimples in icosahedral order, a maker's stamp so that spin shows, contact shade and its own small
 * sun shadow (the shadow map is too coarse for 43 mm), a tee peg, and the line it draws in the air.
 */
import * as THREE from 'three';
import type { World } from './world.ts';
import type { BallActor } from './types.ts';
import type { ShotResult, V3 } from '../physics/types.ts';
import { Surface } from '../course/surfaces.ts';
import { attach, COMMON_GLSL, shared } from './shared.ts';
import { cup, CUP_RADIUS, deckHeight } from './course.ts';
import { stroke } from './course-sign.ts';

export const RADIUS = 0.02135;
/** Never smaller than this on screen, in CSS pixels, or it is lost beyond a chip's length; larger in the air. */
const MIN_PX = 4;
const AIR_PX = 6.6;
/** How far a tee peg lifts the ball. */
const PEG = 0.024;
const HZ = 120;

const PHI = (1 + Math.sqrt(5)) / 2;
/** One dimple of each of the five free orbits, spread by repulsion; the other 332 follow by symmetry. */
const SEEDS: readonly V3[] = [
  [0.6986, 0.582, 0.4162],
  [-0.7111, 0.2596, -0.6533],
  [0.7215, 0.4232, 0.5481],
  [0.7868, 0.5716, 0.2329],
  [0.3467, 0.936, 0.0603],
];

/** Unit vectors of all dimples: 12 corners, 20 face centres and five orbits of 60. */
export function dimples(): V3[] {
  const turn = (ax: V3, a: number) =>
    new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(...ax).normalize(), a);
  const make = [turn([0, 1, PHI], (Math.PI * 2) / 5), turn([1, 1, 1], (Math.PI * 2) / 3)];
  const group = [new THREE.Matrix4()];
  for (let i = 0; i < group.length; i++) {
    for (const g of make) {
      const m = new THREE.Matrix4().multiplyMatrices(g, group[i]!);
      if (!group.some((h) => h.elements.every((x, k) => Math.abs(x - m.elements[k]!) < 1e-5))) group.push(m);
    }
  }
  const out: V3[] = [];
  const seeds: V3[] = [[0, 1, PHI], [1, 1, 1], ...SEEDS];
  for (const s of seeds) {
    const p = new THREE.Vector3(...s).normalize();
    for (const g of group) {
      const q = p.clone().applyMatrix4(g);
      if (!out.some((o) => Math.abs(o[0] - q.x) + Math.abs(o[1] - q.y) + Math.abs(o[2] - q.z) < 1e-3))
        out.push([q.x, q.y, q.z]);
    }
  }
  return out;
}

/** Object-space normals in rgb, paint (1) to ink (0) in alpha. A cube map has no seam and no poles. */
function skin(n: number): THREE.CubeTexture {
  const d = dimples();
  const flat = new Float32Array(d.flat());
  const reach = 0.0972;
  const steep = 0.2;
  const W = 256;
  const c = new OffscreenCanvas(W, W);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, W, W);
  g.strokeStyle = '#1a2230';
  stroke(g, 'Grand Loop', W / 2, 84, 25, 5.4, true);
  stroke(g, '3', W / 2, 132, 44, 8, true);
  const front = g.getImageData(0, 0, W, W).data;
  g.fillRect(0, 0, W, W);
  // The line on the back that players set toward the hole.
  g.fillStyle = '#1a2230';
  g.fillRect(28, 124, 200, 8);
  g.beginPath();
  g.moveTo(236, 128);
  g.lineTo(212, 112);
  g.lineTo(212, 144);
  g.fill();
  const back = g.getImageData(0, 0, W, W).data;
  const ink = (a: Uint8ClampedArray, x: number, y: number): number => {
    const u = (x / 0.5) * 0.5 * W + W / 2;
    const v = (-y / 0.5) * 0.5 * W + W / 2;
    const i = Math.floor(u);
    const j = Math.floor(v);
    if (i < 0 || j < 0 || i >= W - 1 || j >= W - 1) return 1;
    const fx = u - i;
    const fy = v - j;
    const o = (j * W + i) * 4;
    return (
      ((a[o]! * (1 - fx) + a[o + 4]! * fx) * (1 - fy) +
        (a[o + W * 4]! * (1 - fx) + a[o + W * 4 + 4]! * fx) * fy) /
      255
    );
  };
  const faces: THREE.DataTexture[] = [];
  for (let f = 0; f < 6; f++) {
    const px = new Uint8Array(n * n * 4);
    for (let j = 0, o = 0; j < n; j++) {
      for (let i = 0; i < n; i++, o += 4) {
        const s = ((i + 0.5) / n) * 2 - 1;
        const t = ((j + 0.5) / n) * 2 - 1;
        let x = f === 0 ? 1 : f === 1 ? -1 : f === 5 ? -s : s;
        let y = f === 2 ? 1 : f === 3 ? -1 : -t;
        let z = f === 0 ? -s : f === 1 ? s : f === 2 ? t : f === 3 ? -t : f === 4 ? 1 : -1;
        const l = 1 / Math.hypot(x, y, z);
        x *= l;
        y *= l;
        z *= l;
        let best = -1;
        let k = 0;
        for (let q = 0; q < flat.length; q += 3) {
          const c0 = x * flat[q]! + y * flat[q + 1]! + z * flat[q + 2]!;
          if (c0 > best) {
            best = c0;
            k = q;
          }
        }
        const a = Math.acos(Math.min(best, 1)) / reach;
        // A shallow bowl with a rounded rim: the slope grows to the edge, then turns back to the land.
        const rim = Math.min(Math.max((1.04 - a) / 0.16, 0), 1);
        const m =
          (steep * a * rim * rim * (3 - 2 * rim)) / Math.max(Math.sin(Math.acos(Math.min(best, 1))), 1e-4);
        let nx = x + (flat[k]! - x * best) * m;
        let ny = y + (flat[k + 1]! - y * best) * m;
        let nz = z + (flat[k + 2]! - z * best) * m;
        const b = 1 / Math.hypot(nx, ny, nz);
        nx *= b;
        ny *= b;
        nz *= b;
        // Paint, a club's scuff and a little of the last bunker.
        let paint = z > 0.5 ? ink(front, x, y) : z < -0.5 ? ink(back, x, y) : 1;
        const u = (x * 0.71 + y * 0.62 - z * 0.33) * 9;
        const v = (x * -0.2 + y * 0.55 + z * 0.8) * 60;
        const mark =
          Math.exp(-((x - 0.62) ** 2 + (y - 0.55) ** 2 + (z + 0.56) ** 2) * 26) *
          (0.5 + 0.5 * Math.sin(v + Math.sin(u * 3) * 2));
        paint *= 1 - 0.3 * mark - (a < 1 ? 0.025 : 0);
        px[o] = 127.5 + nx * 127;
        px[o + 1] = 127.5 + ny * 127;
        px[o + 2] = 127.5 + nz * 127;
        px[o + 3] = 255 * paint;
      }
    }
    const t = new THREE.DataTexture(px, n, n);
    t.needsUpdate = true;
    faces.push(t);
  }
  const t = new THREE.CubeTexture(faces as unknown as HTMLImageElement[]);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.colorSpace = THREE.NoColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

const own = {
  /** 1 on the ground, 0 well above it: light from the turf and the lack of sky under the ball. */
  uLow: { value: 1 },
  /** Fast spin smears dimples and stamp into one white. */
  uSmear: { value: 0 },
  uSkin: { value: null as THREE.CubeTexture | null },
  /** 1 once the ball is a dot: a dot in its own shade would be lost, so it keeps to the white of its lit side. */
  uDot: { value: 0 },
};

function ballMaterial(rich: boolean): THREE.MeshStandardMaterial {
  const base = { color: 0xe9e8e1, roughness: 0.42 };
  const m = rich
    ? new THREE.MeshPhysicalMaterial({ ...base, clearcoat: 0.75, clearcoatRoughness: 0.13 })
    : new THREE.MeshStandardMaterial({ ...base, roughness: 0.3 });
  return attach(m, {
    key: 'ball',
    patch: (s) => {
      Object.assign(s.uniforms, own);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vSkin;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkin = position;');
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying vec3 vSkin; uniform samplerCube uSkin; uniform float uLow, uSmear, uDot; uniform mat3 normalMatrix;\nvec4 skinT; vec3 skinN; float skinL;',
        )
        .replace(
          '#include <map_fragment>',
          `skinT = texture(uSkin, vSkin);
           skinN = skinT.xyz * 2.0 - 1.0;
           skinL = clamp(length(skinN), 0.2, 1.0);
           skinN = normalize(mix(skinN / skinL, normalize(vSkin), uSmear));
           diffuseColor.rgb *= mix(mix(vec3(0.03, 0.04, 0.07), vec3(1.0), skinT.a), vec3(0.94), uSmear);`,
        )
        // Dimples too small to see still spread the highlight.
        .replace(
          '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\nroughnessFactor = min(roughnessFactor + (1.0 - skinL) * 2.0, 0.8);',
        )
        .replace(
          '#include <normal_fragment_begin>',
          'vec3 normal = normalize(normalMatrix * skinN); vec3 nonPerturbedNormal = normal;',
        )
        .replace(
          '#include <clearcoat_normal_fragment_begin>',
          '#ifdef USE_CLEARCOAT\nvec3 clearcoatNormal = normal;\n#endif',
        )
        .replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
           float upN = (vec4(normal, 0.0) * viewMatrix).y;
           float open = 1.0 - uLow * 0.62 * smoothstep(0.35, -0.9, upN);
           reflectedLight.indirectDiffuse *= open;
           reflectedLight.indirectSpecular *= open * mix(1.0, smoothstep(-0.7, 0.2, upN), uLow);
           // Sunlit turf shines up under it.
           reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.030, 0.042, 0.012) * uSunColor * uSunDir.y * (0.5 - 0.5 * upN) * mix(0.35, 0.75, uLow) * mix(bakedL.r, 1.0, liveL);
           reflectedLight.directDiffuse = max(reflectedLight.directDiffuse, diffuseColor.rgb * uSunColor * 0.30 * uDot * max(bakedL.r, 0.35));`,
        );
    },
  });
}

/**
 * The ground mesh is coarser than the height field, so a decal may lie just inside it. Give it the depth of a point
 * a little nearer to the eye, without moving it on screen.
 */
const NEARER = `{ float far = length(mvPosition.xyz);
  vec4 near = projectionMatrix * vec4(mvPosition.xyz * (1.0 - min((0.02 + 0.004 * far) / far, 0.3)), 1.0);
  gl_Position.z = near.z / near.w * gl_Position.w; }`;

/** Lit like white paper, then turned into the share of light that the ball leaves on the ground. */
function shadeMaterial(): THREE.MeshLambertMaterial {
  return attach(
    new THREE.MeshLambertMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.ZeroFactor,
      blendDst: THREE.SrcColorFactor,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    }),
    {
      key: 'ballshade',
      patch: (s) => {
        Object.assign(s.uniforms, { uFrom: shadeAt.from, uSize: shadeAt.size });
        s.vertexShader = s.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vFrom; uniform vec3 uFrom;')
          .replace(
            '#include <project_vertex>',
            '#include <project_vertex>\nvFrom = mat3(modelMatrix) * position + uFrom;\n' + NEARER,
          );
        s.fragmentShader = s.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vFrom; uniform float uSize;')
          .replace(
            '#include <opaque_fragment>',
            /* glsl */ `
            vec3 toC = -vFrom;
            // The ball itself is not in its own shade: drop what lies behind it.
            vec3 eye = normalize(vRay);
            vec3 q = toC - eye * dot(toC, eye);
            if (dot(toC, eye) < 0.0 && dot(q, q) < uSize * uSize) discard;
            float along = dot(toC, uSunDir);
            float off = length(toC - uSunDir * along);
            float soft = 0.0047 * max(along, 0.0) + uSize * 0.10;
            float full = min(1.0, uSize * uSize / (soft * soft * 0.8 + 1e-9));
            float sunK = along > 0.0 ? full * (1.0 - smoothstep(uSize - soft, uSize + soft, off)) : 0.0;
            float r2 = dot(toC, toC);
            float skyK = 0.92 * uSize * uSize / r2 * clamp(toC.y / sqrt(r2) * 1.25, 0.0, 1.0);
            vec3 sunL = reflectedLight.directDiffuse;
            vec3 skyL = reflectedLight.indirectDiffuse;
            gl_FragColor = vec4((sunL * (1.0 - sunK) + skyL * (1.0 - skyK)) / max(sunL + skyL, vec3(1e-5)), 1.0);`,
          )
          .replace('gl_FragColor.rgb = aerial(gl_FragColor.rgb, vRay);', '');
      },
    },
  );
}
const shadeAt = { from: { value: new THREE.Vector3() }, size: { value: RADIUS } };

const TRACE = 320;
const premultiplied = {
  transparent: true,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
} as const;

/**
 * How strongly the line shows at a point of the flight. The lens follows the ball, so the line comes from below it
 * and straight at the ball: it has to thin out with its length on the screen and toward the lens.
 */
const STRENGTH = /* glsl */ `
uniform vec3 uView; uniform vec2 uEye; uniform float uShow;
/** \`px\`: CSS pixels from the ball; \`near\`: distance from the lens; \`turn\`: sine of the angle to the line of sight. */
float strength(float px, float near, float turn) {
  float s = px / (uView.y / uView.z);
  return uShow * (0.80 * exp(-s * 6.5) + 0.20 * exp(-s * 2.2)) * smoothstep(0.22, 0.9, near / uEye.x) * mix(0.45, 1.0, smoothstep(0.08, 0.4, turn));
}`;

/** A ribbon through the whole flight, laid down once; the head time decides how much of it shows. */
class Tracer {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly pos: THREE.BufferAttribute;
  private readonly dir: THREE.BufferAttribute;
  private readonly at: THREE.BufferAttribute;
  private end = 0;

  constructor() {
    const g = new THREE.BufferGeometry();
    const n = TRACE * 2;
    this.pos = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
    this.dir = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
    this.at = new THREE.BufferAttribute(new Float32Array(n * 2), 2);
    const idx: number[] = [];
    for (let i = 0; i < TRACE - 1; i++)
      idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    g.setAttribute('position', this.pos);
    g.setAttribute('aDir', this.dir);
    g.setAttribute('aAt', this.at);
    g.setIndex(idx);
    const m = new THREE.ShaderMaterial({
      uniforms: {
        ...shared,
        uHead: { value: new THREE.Vector4() },
        uView: { value: new THREE.Vector3(1280, 720, 1) },
        uEye: { value: new THREE.Vector2(1, 2) },
        uShow: { value: 0 },
      },
      vertexShader: /* glsl */ `
        ${STRENGTH}
        attribute vec3 aDir; attribute vec2 aAt;
        uniform vec4 uHead;
        varying vec2 vSide; varying float vTurn; varying vec3 vRay; flat varying vec2 vHead;
        void main() {
          vec3 p = aAt.x > uHead.w ? uHead.xyz : position;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vRay = mv.xyz * mat3(viewMatrix);
          vec4 a = projectionMatrix * mv;
          vec4 b = projectionMatrix * (modelViewMatrix * vec4(p + aDir * 0.4, 1.0));
          vec4 h = projectionMatrix * (modelViewMatrix * vec4(uHead.xyz, 1.0));
          vHead = (h.xy / max(h.w, 0.05) * 0.5 + 0.5) * uView.xy;
          vTurn = length(cross(normalize(vRay), normalize(aDir + 1e-5)));
          vec2 d = (b.xy / max(b.w, 0.05) - a.xy / max(a.w, 0.05)) * uView.xy;
          d = dot(d, d) > 1e-8 ? normalize(d) : vec2(1.0, 0.0);
          float px = distance((a.xy / max(a.w, 0.05) * 0.5 + 0.5) * uView.xy, vHead) / uView.z;
          // Half its width in pixels, and room for a smooth edge and the shade beside it.
          float w = 0.5 * uView.z * mix(1.1, 2.6, strength(px, length(vRay), vTurn)), wide = w + 1.0 + 1.6 * uView.z;
          vSide = vec2(aAt.y * wide, w);
          a.xy += vec2(-d.y, d.x) * aAt.y * wide * 2.0 / uView.xy * a.w;
          gl_Position = a;
        }`,
      fragmentShader: /* glsl */ `
        ${COMMON_GLSL}
        ${STRENGTH}
        varying vec2 vSide; varying float vTurn; varying vec3 vRay; flat varying vec2 vHead;
        void main() {
          float px = distance(gl_FragCoord.xy, vHead) / uView.z;
          float out_ = abs(vSide.x) - vSide.y;
          // It ends a little before the ball, which is never behind it.
          float k = strength(px, length(vRay), vTurn) * smoothstep(uEye.y + 1.0, uEye.y + 9.0, px) * smoothstep(0.8, 4.0, length(vRay));
          float a = k * clamp(0.5 - out_, 0.0, 1.0);
          // White on snow, sinter or cloud shows only by its shade.
          float dark = k * 0.4 * (1.0 - a) * smoothstep(1.6, 0.0, out_ / uView.z);
          if (a + dark < 0.004) discard;
          vec3 sky = textureLod(uSkyMap, vec2(0.5, 0.9), 6.0).rgb;
          vec3 c = vec3(0.95, 0.94, 0.90) * (0.318 * uSunColor * 0.95 + sky);
          gl_FragColor = vec4(aerial(c, vRay) * a, a + dark);
        }`,
      ...premultiplied,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
  }

  /** Lay the ribbon along a shot, from the strike to the first touch of the ground. */
  load(r: ShotResult): void {
    const k = r.track;
    const n = k.length / 4;
    this.end = touch(r);
    this.mesh.position.set(k[1]!, k[2]!, k[3]!);
    const p = this.pos.array as Float32Array;
    const d = this.dir.array as Float32Array;
    const a = this.at.array as Float32Array;
    for (let i = 0; i < TRACE; i++) {
      const t = (i / (TRACE - 1)) * this.end;
      const f = Math.min(t * HZ, n - 1.001);
      const j = Math.max(Math.floor(f), 0) * 4;
      const s = f - Math.floor(f);
      for (let c = 0; c < 3; c++) {
        const v0 = k[j + 1 + c]!;
        const v1 = k[Math.min(j + 5 + c, k.length - 3 + c)]!;
        const q = v0 + (v1 - v0) * s - k[1 + c]!;
        p[i * 6 + c] = p[i * 6 + 3 + c] = q;
        d[i * 6 + c] = d[i * 6 + 3 + c] = (v1 - v0) * 4;
      }
      a[i * 4] = a[i * 4 + 2] = t;
      a[i * 4 + 1] = 1;
      a[i * 4 + 3] = -1;
    }
    this.pos.needsUpdate = this.dir.needsUpdate = this.at.needsUpdate = true;
  }

  head(at: THREE.Vector3, t: number): void {
    const u = this.mesh.material.uniforms;
    const o = this.mesh.position;
    (u.uHead!.value as THREE.Vector4).set(at.x - o.x, at.y - o.y, at.z - o.z, Math.min(t, this.end));
    const left = afterglow(t - this.end);
    u.uShow!.value = left;
    this.mesh.visible = left > 0.01 && this.end > 0.2;
  }

  /** Size of the picture, pixels to a CSS pixel; how far the ball is, and its radius on the screen. */
  view(w: number, h: number, dpr: number, dist: number, radius: number): void {
    const u = this.mesh.material.uniforms;
    (u.uView!.value as THREE.Vector3).set(w, h, dpr);
    (u.uEye!.value as THREE.Vector2).set(Math.max(dist, 1), radius);
  }
}

/** Seconds from the strike to the first touch of the ground, or of water or an animal; leaves do not end a flight. */
export function touch(r: Pick<ShotResult, 'events' | 'duration'>): number {
  const land = r.events.find((e) => e.t > 0.15 && e.kind !== 'trunk' && e.kind !== 'canopy');
  return Math.min(land?.t ?? r.duration, r.duration);
}

/** What is left of the line `s` seconds after landing: gone before the ball has bounced twice. */
export const afterglow = (s: number): number => Math.max(1 - Math.max(s, 0) / 0.3, 0) ** 2;

/** A thin dark edge and a trace of light round a ball too small to show its own shape. More light than this fills the edge up again. */
function rimMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uBall: { value: new THREE.Vector4() } }, // radius and reach, metres; radius, CSS pixels; strength
    vertexShader: /* glsl */ `
      uniform vec4 uBall; varying vec2 vAt;
      void main() {
        vAt = position.xy * uBall.y / uBall.x * uBall.z;
        vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        gl_Position = projectionMatrix * (mv + vec4(position.xy * uBall.y, 0.0, 0.0));
      }`,
    fragmentShader: /* glsl */ `
      uniform vec4 uBall; uniform vec3 uSunColor; varying vec2 vAt;
      void main() {
        float d = length(vAt) - uBall.z;
        float edge = 0.85 * exp(-max(d, 0.0) * 0.6) * smoothstep(-1.2, 0.0, d) * smoothstep(9.0, 4.0, d);
        float glow = 0.004 * exp(-max(d, 0.0) * 0.35) * smoothstep(9.0, 4.0, d);
        gl_FragColor = vec4(uSunColor * glow, edge) * uBall.w;
      }`,
    ...premultiplied,
  });
}

/** Position on a 120 Hz track, straight between samples. */
export function sample(track: Float32Array, t: number, out: THREE.Vector3): THREE.Vector3 {
  const n = track.length / 4;
  const f = Math.min(Math.max(t * HZ, 0), n - 1);
  const i = Math.min(Math.floor(f), Math.max(n - 2, 0));
  const s = n > 1 ? f - i : 0;
  const a = i * 4;
  const b = Math.min(i + 1, n - 1) * 4;
  return out.set(
    track[a + 1]! + (track[b + 1]! - track[a + 1]!) * s,
    track[a + 2]! + (track[b + 2]! - track[a + 2]!) * s,
    track[a + 3]! + (track[b + 3]! - track[a + 3]!) * s,
  );
}

function pegGeometry(): THREE.BufferGeometry {
  const p: [number, number][] = [
    [0.0002, -0.03],
    [0.0021, -0.02],
    [0.0022, 0.012],
    [0.0026, 0.017],
    [0.0052, 0.0225],
    [0.0056, 0.0238],
    [0.005, 0.0242],
    [0.003, 0.023],
    [0.0002, 0.0225],
  ];
  return new THREE.LatheGeometry(
    p.map(([x, y]) => new THREE.Vector2(x, y)),
    14,
  );
}

export async function create(w: World): Promise<BallActor> {
  const hole = w.hole!;
  const ground = hole.ground;
  const tier = w.quality.tier;
  const group = new THREE.Group();
  const cube = skin(tier === 'high' ? 192 : tier === 'medium' ? 128 : 96);
  cube.anisotropy = w.quality.anisotropy;
  own.uSkin.value = cube;
  const sphere = new THREE.IcosahedronGeometry(1, tier === 'low' ? 7 : 14);
  sphere.setAttribute('normal', sphere.getAttribute('position').clone());
  const mat = ballMaterial(tier !== 'low');
  const mesh = new THREE.Mesh(sphere, mat);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  const shade = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), shadeMaterial());
  shade.receiveShadow = true;
  shade.frustumCulled = false;
  shade.renderOrder = 3;
  const peg = new THREE.Mesh(
    pegGeometry(),
    attach(new THREE.MeshStandardMaterial({ color: 0xc99a62, roughness: 0.6 }), { key: 'peg' }),
  );
  peg.receiveShadow = true;
  peg.visible = false;
  const tracer = new Tracer();
  const rim = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), rimMaterial());
  rim.frustumCulled = false;
  // After the steam (40) and the jets (41): a white ball in a white cloud is found by its dark edge.
  rim.renderOrder = 42;
  group.add(shade, mesh, peg, tracer.mesh, rim);

  const at = new THREE.Vector3(0, -1e4, 0);
  const prev = new THREE.Vector3();
  const raw = new THREE.Vector3();
  const move = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const nor = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const out: [number, number, number] = [0, 0, 0];
  let shot: ShotResult | null = null;
  let time = 0;
  let teed = 0;
  let lift = 0;
  let on = true;
  /** 1 while a full shot is under way: the ball is drawn larger, with a rim. */
  let air = 0;
  let peak = 0;

  /** Height of whatever the ball would lie on: turf, or a deck above it. */
  const floorAt = (x: number, z: number, y: number): number => {
    const g = ground.height(x, z);
    const d = deckHeight(x, z);
    // A deck counts once the ball is over it, not when it rolls underneath a high bridge.
    return d > g && y > g - 0.05 && d - y < 0.6 ? d : g;
  };

  const settle = (dt: number) => {
    at.copy(raw);
    const f = floorAt(raw.x, raw.z, raw.y);
    // Falling into the cup it goes below the turf, and nothing lifts it out.
    const sunk = Math.hypot(raw.x - cup.at.x, raw.z - cup.at.z) < CUP_RADIUS && raw.y < f + RADIUS * 0.9;
    const want = sunk ? 0 : Math.max(f + RADIUS - raw.y, 0);
    const need = want > 0.012 ? want : 0;
    lift = need > lift || dt === 0 ? need : Math.max(need, lift - dt * 1.5);
    at.y += lift;
  };

  const place = (p: V3) => {
    shot = null;
    air = 0;
    tracer.mesh.visible = false;
    const g = ground.height(p[0], p[2]);
    const x = p[0] - cup.at.x;
    const z = p[2] - cup.at.z;
    const holed = Math.hypot(x, z) < CUP_RADIUS && p[1] < g;
    // The game hands over a spot on the ground or the ball's centre: both mean "lying there".
    raw.set(p[0], holed || p[1] > g + 0.2 ? p[1] : g + RADIUS, p[2]);
    settle(0);
    peg.visible = !holed && hole.surfaceAt(p[0], p[2]) === Surface.tee;
    teed = peg.visible ? PEG : 0;
    peg.position.set(p[0], g, p[2]);
    // Stamp up and facing back, the line toward the flag.
    const yaw = Math.atan2(-x, -z);
    mesh.quaternion
      .setFromAxisAngle(e1.set(0, 1, 0), yaw + Math.PI + 0.25)
      .multiply(q.setFromAxisAngle(e1.set(1, 0, 0), -0.75));
    own.uSmear.value = 0;
  };

  const spin = (dt: number) => {
    if (dt <= 0) return;
    move.subVectors(at, prev);
    const d = Math.hypot(move.x, move.z);
    const high = at.y - floorAt(at.x, at.z, at.y) - RADIUS;
    let turn = 0;
    if (high < 0.012) {
      if (d < 1e-7) return void (own.uSmear.value = 0);
      axis.set(move.z / d, 0, -move.x / d);
      turn = move.length() / RADIUS;
    } else if (d > 1e-7) {
      // Backspin on the way out, forward roll once it has bounced.
      const first = shot?.events.find((e) => e.t > 0.15)?.t ?? Infinity;
      axis.set(move.z / d, 0, -move.x / d);
      turn = (time < first ? -140 : Math.min(d / dt / RADIUS, 160)) * dt;
    }
    if (!turn) return;
    mesh.quaternion.premultiply(q.setFromAxisAngle(axis, turn)).normalize();
    const rate = Math.abs(turn) / dt;
    own.uSmear.value = Math.min(Math.max((rate - 35) / 70, 0), 0.85);
  };

  const s = shared.uSunDir.value;
  const actor: BallActor = {
    object: group,
    get position(): V3 {
      out[0] = at.x;
      out[1] = at.y;
      out[2] = at.z;
      return out;
    },
    get tracer() {
      return on;
    },
    set tracer(v: boolean) {
      on = v;
      if (!v) tracer.mesh.visible = false;
    },
    place,
    show(r, t) {
      const fresh = r !== shot;
      if (fresh) {
        shot = r;
        tracer.load(r);
        peak = 0;
        for (let i = 2; i < r.track.length; i += 4) peak = Math.max(peak, r.track[i]! - r.start[1]);
        peg.visible = hole.surfaceAt(r.start[0], r.start[2]) === Surface.tee;
        teed = peg.visible ? PEG : 0;
        peg.position.set(r.start[0], ground.height(r.start[0], r.start[2]), r.start[2]);
      }
      const dt = fresh ? 0 : t - time;
      prev.copy(at);
      sample(r.track, t, raw);
      settle(Math.max(dt, 0));
      time = t;
      if (dt > 0 && dt < 0.3) spin(dt);
      if (t > 0) teed *= Math.exp(-Math.max(dt, 0) * 40);
      if (on) tracer.head(at, t);
      // Not from the first moment: at the club it is still close to the lens and has its true size.
      const flown = peak > 0.6 && t < r.duration - 0.05 ? 1 : 0;
      air = dt > 0 ? air + (flown - air) * (1 - Math.exp(-dt * (flown ? 6 : 3))) : 0;
    },
    update(_dt, world) {
      const cam = world.camera;
      const size = world.post.target;
      const css = Math.max(world.renderer.domElement.clientHeight, 1);
      const per = size.height / css;
      const dist = cam.position.distanceTo(at);
      const px = (2 * dist * Math.tan((cam.fov * Math.PI) / 360)) / css;
      const R = Math.max(RADIUS, ((MIN_PX + (AIR_PX - MIN_PX) * air) / 2) * px);
      tracer.view(size.width, size.height, Math.max(per, 0.6), dist, R / px);

      // Inside the cup the hole's own shader draws it, below turf that is not really cut.
      const cx = at.x - cup.at.x;
      const cz = at.z - cup.at.z;
      const cy = at.y - ground.height(cup.at.x, cup.at.z);
      const inside = Math.hypot(cx, cz) < CUP_RADIUS + 0.004 && cy < RADIUS * 0.9;
      cup.uBall.value.set(cx, inside ? cy : 9, cz);
      mesh.visible = shade.visible = !(inside && (cy < -RADIUS || R > RADIUS * 1.4));

      own.uDot.value = Math.min(Math.max((R / RADIUS - 0.8) / 0.6, 0), 1);

      const f = floorAt(at.x, at.z, at.y);
      const up = Math.max(at.y - f - RADIUS, 0);
      const low = Math.exp(-up / 0.06);
      own.uLow.value = low;
      mesh.position.copy(at);
      mesh.position.y += teed + (R - RADIUS) * Math.exp(-up / (R * 3));
      mesh.scale.setScalar(R);

      rim.visible = mesh.visible && air > 0.02 && own.uDot.value > 0;
      rim.position.copy(mesh.position);
      rim.material.uniforms.uBall!.value.set(R, R + 9 * px, R / px, air * own.uDot.value);

      if (!shade.visible) return;
      const y0 = mesh.position.y;
      const c = shade.position;
      ground.normal(at.x, at.z, nor);
      if (f > ground.height(at.x, at.z) + 0.01) nor.set(0, 1, 0);
      // Where the sun's ray through the ball meets the ground plane under it.
      const run = Math.min((y0 - f) / Math.max(s.dot(nor), 0.06) / 1, 60);
      const far = up > 0.4;
      e1.set(-s.x * run, 0, -s.z * run);
      const reach = e1.length();
      const pad = R * 3.4 + 0.0047 * run;
      if (far) {
        // Aloft: only the small soft shadow travelling over the ground.
        c.set(at.x + e1.x, 0, at.z + e1.z);
        c.y = floorAt(c.x, c.z, at.y);
        ground.normal(c.x, c.z, nor);
        shade.visible = up < 12 && ground.contains(c.x, c.z, 2);
      } else {
        c.set(at.x + e1.x / 2, f, at.z + e1.z / 2);
        c.y -= ((c.x - at.x) * nor.x + (c.z - at.z) * nor.z) / nor.y;
      }
      const l = reach || 1;
      e1.divideScalar(l);
      e1.addScaledVector(nor, -e1.dot(nor)).normalize();
      e2.crossVectors(e1, nor);
      basis.makeBasis(e1, nor, e2);
      shade.quaternion.setFromRotationMatrix(basis);
      shade.scale.set((far ? 0 : reach) + pad * 2 + (R / Math.max(s.y, 0.1)) * 1.5, 1, pad * 2);
      shadeAt.from.value.copy(c).sub(mesh.position);
      shadeAt.size.value = R;
    },
    dispose() {
      cup.uBall.value.set(0, 9, 0);
      cube.dispose();
      sphere.dispose();
      mat.dispose();
      for (const o of [shade, peg, tracer.mesh, rim] as THREE.Mesh[]) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    },
  };
  const tee = Object.values(hole.json.tees)[0]!.at;
  place([tee[0], ground.height(...tee), tee[1]]);
  return actor;
}
