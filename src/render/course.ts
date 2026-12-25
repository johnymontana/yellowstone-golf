/** Everything people have built on a hole: pin, tees, signs, bunkers' edges, boardwalks, bridges and lodges. */
import * as THREE from 'three';
import { deckAt } from '../course/decks.ts';
import type { Hole } from '../course/hole.ts';
import { stations } from '../course/spans.ts';
import { along } from '../course/hole.ts';
import { Surface } from '../course/surfaces.ts';
import type { TeeId, XZ } from '../course/types.ts';
import { holeLength, type Units } from '../game/units.ts';
import { lodge, plainLog, type LodgeKit } from './course-lodges.ts';
import { tower } from './course-tower.ts';
import { Builder, material, part, postFoot, rand, untile, type P3 } from './course-parts.ts';
import { benches } from './course-benches.ts';
import { coarse } from './course-coarse.ts';
import { placeDecks } from './course-decks.ts';
import { placeInn } from './course-inn.ts';
import { placeLandmarks } from './course-landmarks.ts';
import { fit, signColumns, stroke } from './course-sign.ts';
import { Walks, layDecks } from './course-walks.ts';
import { loadModel } from './models.ts';
import { Posts } from './posts.ts';
import { COMMON_GLSL, attach, shared } from './shared.ts';
import type { CourseActor, World } from './types.ts';

export const CUP_RADIUS = 0.054;
/** Shared with ball.ts: the cup draws a ball that has dropped below the turf, because the terrain hides the mesh. */
export const cup = {
  /** Ball centre relative to the middle of the hole at turf level; y > 1 = no ball. */
  uBall: { value: new THREE.Vector3(0, 9, 0) },
  at: new THREE.Vector3(0, -1e6, 0),
};

let walks: Walks | null = null;
/** Height of a boardwalk or footbridge deck over (x, z), or NaN. The terrain height field knows nothing of decks. */
export const deckHeight = (x: number, z: number): number => walks?.find(x, z) ?? NaN;

const TEE_COLOR: Record<TeeId, number> = { gold: 0xc8962a, blue: 0x1c4f8f, white: 0xe9e6dc, red: 0xa62a1e };

const SHADE_VERT = /* glsl */ `
attribute vec2 aShade;
varying vec2 vShade; varying vec3 vRay;
void main() {
  vShade = aShade;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vRay = mv.xyz * mat3(viewMatrix);
  gl_Position = projectionMatrix * mv;
  // The ground mesh is coarser than these strips: they are held in front of it, by centimetres near by and more far
  // away. A fixed step of depth will not do: at 15 m it is over a metre, and the shade lies on the deck above it.
  float far = length(mv.xyz);
  vec4 n = projectionMatrix * vec4(mv.xyz * (1.0 - min((0.03 + 0.004 * far) / far, 0.3)), 1.0);
  gl_Position.z = n.z / n.w * gl_Position.w;
}`;
/** Darkens the ground: x = contact shade, y = sun blocked where the live shadow map does not reach. */
const SHADE_FRAG = /* glsl */ `
${COMMON_GLSL}
varying vec2 vShade; varying vec3 vRay;
void main() {
  vec2 xz = (cameraPosition + vRay).xz;
  float sun = vShade.y * (1.0 - liveShadow(xz)) * bakedLight(xz).r * cloudShade(xz);
  float fade = exp(-length(vRay) / 500.0);
  gl_FragColor = vec4(vec3((1.0 - vShade.x * fade) * (1.0 - 0.62 * sun * fade)), 1.0);
}`;

/** Flat patches that darken the ground under things. */
class Shades {
  private readonly pos: number[] = [];
  private readonly val: number[] = [];
  private readonly idx: number[] = [];

  /** Quad from an inner to an outer line; shade falls from a to b across it. */
  strip(p: P3[], q: P3[], a: [number, number], b: [number, number]): void {
    const o = this.pos.length / 3;
    for (let i = 0; i < p.length; i++) {
      this.pos.push(...p[i]!, ...q[i]!);
      this.val.push(...a, ...b);
      if (i) this.idx.push(o + i * 2 - 2, o + i * 2 - 1, o + i * 2, o + i * 2, o + i * 2 - 1, o + i * 2 + 1);
    }
  }

  /**
   * Where something small stands: a soft ring of contact shade, and the first hand's width of its shadow,
   * which the shadow map leaves out (its bias lifts shadows off the ground).
   */
  foot(hole: Hole, x: number, z: number, r: number): void {
    const g = (a: number, b: number): P3 => [a, hole.ground.height(a, b) + 0.004, b];
    const n = 14;
    const inner: P3[] = [];
    const mid: P3[] = [];
    const outer: P3[] = [];
    for (let i = 0; i <= n; i++) {
      const c = Math.cos((i / n) * Math.PI * 2);
      const s = Math.sin((i / n) * Math.PI * 2);
      inner.push(g(x, z));
      mid.push(g(x + c * r, z + s * r));
      outer.push(g(x + c * r * 2.1, z + s * r * 2.1));
    }
    this.strip(inner, mid, [0.7, 0], [0.62, 0]);
    this.strip(mid, outer, [0.62, 0], [0, 0]);
    const s = shared.uSunDir.value;
    const l = Math.hypot(s.x, s.z) || 1;
    const reach = Math.min((0.055 * l) / Math.max(s.y, 0.08), 0.45) + r;
    const dx = -s.x / l;
    const dz = -s.z / l;
    const rail = (k: number): P3[] =>
      [0.4 * r, r + (reach - r) * 0.5, reach, reach + 0.05].map((d) =>
        g(x + dx * d - dz * k, z + dz * d + dx * k),
      );
    const o = this.pos.length / 3;
    const a = rail(-r * 0.9);
    const b = rail(r * 0.9);
    a.forEach((q, i) => {
      this.pos.push(...q, ...b[i]!);
      const v = [0.5, 0.5, 0.4, 0][i]!;
      this.val.push(v, 0, v, 0);
      if (i) this.idx.push(o + i * 2 - 2, o + i * 2 - 1, o + i * 2, o + i * 2, o + i * 2 - 1, o + i * 2 + 1);
    });
  }

  mesh(m: THREE.Material): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aShade', new THREE.Float32BufferAttribute(this.val, 2));
    g.setIndex(this.idx);
    const o = new THREE.Mesh(g, m);
    o.renderOrder = 1;
    return o;
  }
}

const CUP_FRAG = /* glsl */ `
${COMMON_GLSL}
uniform mat3 uToLocal;
uniform vec3 uBall;
uniform float uPole;
/** How much of the drawing is the sign for a hole instead of the hole itself, and the width of its rim in pixels. */
uniform vec2 uSign;
varying vec3 vLocal; varying vec3 vRay;
const float R = ${CUP_RADIUS}, D = 0.15;
float sphere(vec3 o, vec3 d, vec3 c, float r) {
  vec3 q = o - c; float b = dot(q, d), k = b * b - dot(q, q) + r * r;
  return k < 0.0 ? -1.0 : -b - sqrt(k);
}
float tube(vec3 o, vec3 d, float r, float side) {
  float a = dot(d.xz, d.xz), b = dot(o.xz, d.xz), k = b * b - a * (dot(o.xz, o.xz) - r * r);
  return k < 0.0 || a < 1e-8 ? -1.0 : (-b + side * sqrt(k)) / a;
}
/** Sun at a point in the hole: does the way out pass the rim? */
float sunAt(vec3 p, vec3 l) {
  vec2 q = p.xz + l.xz * (-p.y / max(l.y, 0.02));
  float s = 1.0 - smoothstep(R - 0.003, R + 0.002, length(q));
  if (uPole > 0.5) { // shadow of the stick
    float t = dot(-p.xz, normalize(l.xz + 1e-5)); vec2 c = p.xz + normalize(l.xz + 1e-5) * t;
    if (t > 0.0) s *= smoothstep(0.007, 0.012, length(c));
  }
  return s;
}
void main() {
  float r = length(vLocal.xz);
  float aa = max(fwidth(r), 1e-5);
  float alpha = 1.0 - smoothstep(R + 0.0006 - aa * 0.5, R + 0.0012 + aa, r);
  if (alpha < 0.004) discard;
  vec3 d = normalize(uToLocal * vRay);
  vec3 l = normalize(uToLocal * uSunDir);
  vec3 o = vec3(vLocal.x, 0.0, vLocal.z);
  if (r > R * 0.985) o.xz *= R * 0.985 / r;
  float tw = tube(o, d, R, 1.0), tf = D / max(-d.y, 1e-3);
  vec3 p, n, alb;
  float amb;
  if (tw > 0.0 && tw < tf) {
    p = o + d * tw;
    n = vec3(-p.x, 0.0, -p.z) / R;
    float h = -p.y;
    float a = atan(p.z, p.x);
    // An inch of cut turf and root, then the painted liner.
    float g = fract(sin(dot(floor(vec2(a * 90.0, h * 900.0)), vec2(12.99, 78.2))) * 43758.5);
    vec3 soil = mix(vec3(0.060, 0.082, 0.024), vec3(0.046, 0.036, 0.026), smoothstep(0.002, 0.012, h + g * 0.004)) * (0.65 + 0.7 * g);
    float lip = smoothstep(0.0245, 0.0252, h);
    alb = mix(soil, vec3(0.76, 0.755, 0.72) * (1.0 - 0.25 * smoothstep(0.03, 0.025, h)), lip);
    amb = 0.5 * R / sqrt(R * R + h * h) * (1.0 + 0.5 * lip);
  } else {
    p = o + d * tf;
    n = vec3(0.0, 1.0, 0.0);
    alb = vec3(0.32, 0.31, 0.28) * (length(p.xz) < 0.012 ? 0.2 : 1.0);
    amb = R * R / (R * R + D * D) * 1.25;
    tw = tf;
  }
  if (uPole > 0.5) {
    float t = tube(o, d, 0.0095, -1.0);
    if (t > 0.0 && t < tw) { tw = t; p = o + d * t; n = normalize(vec3(p.x, 0.0, p.z)); alb = vec3(0.62); amb = 0.4 * R / sqrt(R * R + p.y * p.y); }
  }
  if (uBall.y < 0.03) {
    float t = sphere(o, d, uBall, 0.02135);
    if (t > 0.0 && t < tw) { p = o + d * t; n = normalize(p - uBall); alb = vec3(0.80, 0.80, 0.77); amb = (0.3 + 0.35 * max(n.y, 0.0)) * R / sqrt(R * R + p.y * p.y * 0.5); }
  }
  vec2 xz = (cameraPosition + vRay).xz;
  vec3 base = bakedLight(xz);
  base.r *= cloudShade(xz);
  float sunE = max(dot(n, l), 0.0) * sunAt(p, l) * mix(base.r, 1.0, liveShadow(xz));
  // Sunlight on the liner lights the rest of the hole a little.
  float bounce = 0.10 * max(l.y, 0.0) * base.r;
  vec3 sky = textureLod(uSkyMap, vec2(0.5, 0.86), 6.0).rgb * 0.6 + textureLod(uSkyMap, vec2(0.5, 0.62), 8.0).rgb * 0.75;
  vec3 c = alb * (0.318 * uSunColor * (sunE + bounce * amb) + sky * amb * base.g);
  // From a few steps away only a hand's breadth of soil shows between two blades of grass. Drawn larger than life the hole is black, with its white liner for a rim.
  float lip = smoothstep(uSign.y + 0.5, uSign.y - 0.5, (R - r) / aa);
  vec3 paint = 0.8 * (0.318 * uSunColor * (0.25 + 0.55 * base.r) + sky * 0.8);
  c = mix(c, mix(vec3(0.003), paint, lip), uSign.x);
  gl_FragColor = vec4(aerial(c, vRay), alpha);
}`;

/** Least half width and half height of the hole on the screen, CSS pixels. */
const HOLE_PX = [8.8, 3.8] as const;

const COLS = 16;
const ROWS = 10;
const FLY = 0.52;
const HOIST = 0.36;
/** Metres from the lens within which the cloth moves at full pace, and beyond which it stands still. */
const NEAR = 50;
const FAR = 160;

/**
 * How fast the cloth has to move after `time` seconds of life: it is the dearest script of a frame. Far away one step in
 * every four will do for a thing of a few pixels, and beyond FAR, or outside the picture, it can rest once it hangs right.
 */
export function flagPace(time: number, dist: number, seen: boolean): number {
  if (time < 0.5) return 1;
  if (!seen || dist > FAR) return 0;
  return dist > NEAR ? 0.25 : 1;
}

/** A small cloth hung on the stick: position based, stepped at 120 Hz in world space. */
class Flag {
  readonly mesh: THREE.Mesh;
  private readonly p = new Float32Array((COLS + 1) * (ROWS + 1) * 3);
  private readonly q = new Float32Array((COLS + 1) * (ROWS + 1) * 3);
  private readonly links: { a: number; b: number; l: number; k: number }[] = [];
  private readonly geo = new THREE.PlaneGeometry(1, 1, COLS, ROWS);
  private debt = 0;
  time = 0;
  private started = false;

  constructor(map: THREE.Texture) {
    const id = (i: number, j: number) => j * (COLS + 1) + i;
    const link = (a: [number, number], b: [number, number], k: number) => {
      if (b[0] < 0 || b[0] > COLS || b[1] > ROWS) return;
      this.links.push({
        a: id(...a),
        b: id(...b),
        l: Math.hypot(((a[0] - b[0]) * FLY) / COLS, ((a[1] - b[1]) * HOIST) / ROWS),
        k,
      });
    };
    for (let j = 0; j <= ROWS; j++) {
      for (let i = 0; i <= COLS; i++) {
        link([i, j], [i + 1, j], 1);
        link([i, j], [i, j + 1], 1);
        link([i, j], [i + 1, j + 1], 0.6);
        link([i, j], [i - 1, j + 1], 0.6);
        link([i, j], [i + 2, j], 0.12);
        link([i, j], [i, j + 2], 0.12);
      }
    }
    const m = attach(new THREE.MeshStandardMaterial({ map, roughness: 0.82, side: THREE.DoubleSide }), {
      key: 'flag',
      patch: (s) => {
        s.fragmentShader = s.fragmentShader
          .replace(
            '#include <map_fragment>',
            'diffuseColor.rgb *= texture2D(map, gl_FrontFacing ? vMapUv : vec2(1.0 - vMapUv.x, vMapUv.y)).rgb;',
          )
          // Thin cloth: the sun behind it shows through.
          .replace(
            '#include <aomap_fragment>',
            `#include <aomap_fragment>
             reflectedLight.directDiffuse += diffuseColor.rgb * diffuseColor.rgb * uSunColor * max(-dot(normal, (viewMatrix * vec4(uSunDir, 0.0)).xyz), 0.0) * 0.30 * mix(bakedL.r, 1.0, liveL);`,
          );
      },
    });
    m.shadowSide = THREE.DoubleSide;
    this.mesh = new THREE.Mesh(this.geo, m);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }

  /** `top` is the upper hoist corner, `down` the direction along the stick. World space relative to the pin. */
  step(dt: number, top: THREE.Vector3, down: THREE.Vector3, floor: (x: number, z: number) => number): void {
    const p = this.p;
    const q = this.q;
    const w = shared.uWind.value;
    if (!this.started) {
      const l = Math.hypot(w.x, w.z) || 1;
      for (let j = 0, o = 0; j <= ROWS; j++) {
        for (let i = 0; i <= COLS; i++, o += 3) {
          const s = (i / COLS) * FLY;
          p[o] = top.x + ((w.x / l) * 0.5 + 0.02) * s;
          p[o + 1] = top.y - (j / ROWS) * HOIST - s * 0.8;
          p[o + 2] = top.z + ((w.z / l) * 0.5 + 0.02) * s;
        }
      }
      q.set(p);
      this.started = true;
    }
    this.debt = Math.min(this.debt + dt, 0.06);
    const h = 1 / 120;
    if (this.debt < h && this.time) return;
    const n = p.length;
    while (this.debt >= h) {
      this.debt -= h;
      this.time += h;
      const t = this.time;
      // Gusts pass every few seconds; small eddies shed from the stick make the cloth run.
      const gust =
        1.25 * (1 + 0.35 * Math.sin(t * 0.7) * Math.sin(t * 0.31 + 1) + 0.18 * Math.sin(t * 2.3 + 2));
      const sx = w.x * gust;
      const sz = w.z * gust;
      const sp = Math.hypot(sx, sz);
      for (let j = 0, o = 0; j <= ROWS; j++) {
        for (let i = 0; i <= COLS; i++, o += 3) {
          if (!i) continue;
          const vx = p[o]! - q[o]!;
          const vy = p[o + 1]! - q[o + 1]!;
          const vz = p[o + 2]! - q[o + 2]!;
          // Normal of the cloth here, from the neighbours.
          const a = o - 3;
          const b = i < COLS ? o + 3 : o;
          const c = j ? o - (COLS + 1) * 3 : o;
          const d = j < ROWS ? o + (COLS + 1) * 3 : o;
          const ux = p[b]! - p[a]!;
          const uy = p[b + 1]! - p[a + 1]!;
          const uz = p[b + 2]! - p[a + 2]!;
          const tx = p[d]! - p[c]!;
          const ty = p[d + 1]! - p[c + 1]!;
          const tz = p[d + 2]! - p[c + 2]!;
          let nx = uy * tz - uz * ty;
          let ny = uz * tx - ux * tz;
          let nz = ux * ty - uy * tx;
          const l = Math.hypot(nx, ny, nz) || 1;
          nx /= l;
          ny /= l;
          nz /= l;
          const f = i / COLS;
          const eddy = sp * 0.42 * Math.sin(t * (7 + sp * 1.6) - f * 7 + Math.sin(j * 0.8 + t * 1.7) * 0.7);
          const rx = sx - vx / h - (sz / (sp + 0.1)) * eddy;
          const ry = 0.12 * sp - vy / h;
          const rz = sz - vz / h + (sx / (sp + 0.1)) * eddy;
          const k = (rx * nx + ry * ny + rz * nz) * 5.2;
          const drag = 0.55;
          q[o] = p[o]!;
          q[o + 1] = p[o + 1]!;
          q[o + 2] = p[o + 2]!;
          p[o] = p[o]! + vx * 0.995 + (nx * k + rx * drag) * h * h;
          p[o + 1] = p[o + 1]! + vy * 0.995 + (ny * k + ry * drag - 9.81) * h * h;
          p[o + 2] = p[o + 2]! + vz * 0.995 + (nz * k + rz * drag) * h * h;
        }
      }
      for (let j = 0; j <= ROWS; j++) {
        const o = j * (COLS + 1) * 3;
        const s = (j / ROWS) * HOIST;
        p[o] = top.x + down.x * s;
        p[o + 1] = top.y + down.y * s;
        p[o + 2] = top.z + down.z * s;
      }
      for (let it = 0; it < 7; it++) {
        for (const e of this.links) {
          const a = e.a * 3;
          const b = e.b * 3;
          const dx = p[b]! - p[a]!;
          const dy = p[b + 1]! - p[a + 1]!;
          const dz = p[b + 2]! - p[a + 2]!;
          const l = Math.hypot(dx, dy, dz) || 1e-6;
          const wa = e.a % (COLS + 1) ? 1 : 0;
          const wb = e.b % (COLS + 1) ? 1 : 0;
          if (!(wa + wb)) continue;
          const c = ((l - e.l) / l / (wa + wb)) * e.k;
          p[a] = p[a]! + dx * c * wa;
          p[a + 1] = p[a + 1]! + dy * c * wa;
          p[a + 2] = p[a + 2]! + dz * c * wa;
          p[b] = p[b]! - dx * c * wb;
          p[b + 1] = p[b + 1]! - dy * c * wb;
          p[b + 2] = p[b + 2]! - dz * c * wb;
        }
      }
      if (top.y < 1.2) {
        for (let o = 0; o < n; o += 3) {
          const f = floor(p[o]!, p[o + 2]!) + 0.008;
          if (p[o + 1]! < f) {
            p[o + 1] = f;
            q[o] = p[o]! - (p[o]! - q[o]!) * 0.4;
            q[o + 2] = p[o + 2]! - (p[o + 2]! - q[o + 2]!) * 0.4;
          }
        }
      }
    }
    const a = this.geo.getAttribute('position') as THREE.BufferAttribute;
    (a.array as Float32Array).set(p);
    a.needsUpdate = true;
    this.geo.computeVertexNormals();
  }

  dispose(): void {
    this.geo.dispose();
    const m = this.mesh.material as THREE.MeshStandardMaterial;
    m.map?.dispose();
    m.dispose();
  }
}

function flagTexture(n: number): THREE.Texture {
  const c = new OffscreenCanvas(384, 266);
  const g = c.getContext('2d')!;
  g.fillStyle = '#a5281a';
  g.fillRect(0, 0, 384, 266);
  // Weave and a hem at the hoist and fly.
  for (let y = 0; y < 266; y += 2) {
    g.fillStyle = `rgba(0,0,0,${0.03 + 0.05 * rand(y, 3)})`;
    g.fillRect(0, y, 384, 1);
  }
  for (let x = 0; x < 384; x += 2) {
    g.fillStyle = `rgba(255,220,200,${0.05 * rand(x, 5)})`;
    g.fillRect(x, 0, 1, 266);
  }
  g.strokeStyle = 'rgba(60,0,0,.45)';
  g.lineWidth = 2;
  g.strokeRect(7, 7, 370, 252);
  g.fillStyle = 'rgba(70,0,0,.35)';
  g.fillRect(0, 0, 26, 266);
  g.strokeStyle = '#f2ead6';
  stroke(g, String(n), 205, 62, 142, 25, true);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Dark stained board with letters cut by a router and painted yellow. */
function signTextures(
  wood: THREE.Texture,
  lines: { n: number; name: string; par: number; length: string },
  big: boolean,
): { map: THREE.Texture; normalMap: THREE.Texture } {
  const W = big ? 1024 : 512;
  const H = Math.round(W * 0.46);
  const c = new OffscreenCanvas(W, H);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const src = wood.image as ImageBitmap;
  const s = src.width / 8;
  for (let i = 0; i < 4; i++) {
    // Four boards, glued up from the pine strip of the wood sheet.
    g.drawImage(src, src.width * 0.13 * i, s * 6 + 4, src.width * 0.6, s - 8, 0, (i * H) / 4, W, H / 4 + 1);
  }
  g.globalCompositeOperation = 'multiply';
  g.fillStyle = 'rgb(128,84,60)';
  g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = 'rgba(15,8,4,.5)';
  for (let i = 1; i < 4; i++) g.fillRect(0, (i * H) / 4 - 1, W, 1.6);

  const hc = new OffscreenCanvas(W, H);
  const h = hc.getContext('2d', { willReadFrequently: true })!;
  h.fillStyle = '#fff';
  h.fillRect(0, 0, W, H);
  const k = W / 1024;
  const col = signColumns(lines.n);
  const text = (ink: OffscreenCanvasRenderingContext2D, grow: number) => {
    ink.lineCap = 'round';
    stroke(ink, String(lines.n), col.number * k, (225 - col.high / 2) * k, col.high * k, 27 * k + grow, true);
    const nh = fit(lines.name, (962 - col.name) * k, 104 * k);
    stroke(ink, lines.name, col.name * k, (130 + 52) * k - nh / 2, nh, nh * 0.155 + grow);
    const facts = `Par ${lines.par}   ${lines.length}`;
    const fh = fit(facts, (922 - col.name) * k, 56 * k);
    stroke(ink, facts, col.name * k, 314 * k - fh / 2, fh, fh * 0.165 + grow);
    ink.lineWidth = 7 * k + grow;
    ink.beginPath();
    ink.roundRect(26 * k, 26 * k, W - 52 * k, H - 52 * k, 26 * k);
    ink.stroke();
  };
  g.strokeStyle = 'rgba(12,6,2,.75)';
  text(g, 5 * k);
  g.strokeStyle = '#e8c766';
  text(g, 0);
  // Paint has thinned in the high spots.
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `rgba(70,42,24,${0.1 + 0.25 * rand(i, 1)})`;
    g.fillRect(rand(i, 2) * W, rand(i, 3) * H, (4 + 26 * rand(i, 4)) * k, 1.2 * k);
  }
  for (const [grow, v] of [
    [6, 190],
    [3, 130],
    [0, 70],
    [-3, 30],
  ] as const) {
    h.strokeStyle = `rgb(${v},${v},${v})`;
    text(h, grow * k);
  }
  const a = h.getImageData(0, 0, W, H).data;
  const b = g.getImageData(0, 0, W, H).data;
  const n = new Uint8Array(W * H * 4);
  const at = (x: number, y: number) => {
    const o = (Math.min(Math.max(y, 0), H - 1) * W + Math.min(Math.max(x, 0), W - 1)) * 4;
    return a[o]! * 0.9 + b[o]! * 0.14;
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const gx = ((at(x + 1, y) - at(x - 1, y)) * 0.018) / k;
      const gy = ((at(x, y + 1) - at(x, y - 1)) * 0.018) / k;
      const l = 1 / Math.hypot(gx, gy, 1);
      const o = (y * W + x) * 4;
      n[o] = 127.5 - gx * l * 127;
      n[o + 1] = 127.5 + gy * l * 127;
      n[o + 2] = 127.5 + l * 127;
      n[o + 3] = 255;
    }
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = false;
  map.anisotropy = 4;
  const nm = new THREE.DataTexture(n, W, H);
  nm.generateMipmaps = true;
  nm.minFilter = THREE.LinearMipmapLinearFilter;
  nm.magFilter = THREE.LinearFilter;
  nm.needsUpdate = true;
  return { map, normalMap: nm };
}

const m4 = new THREE.Matrix4();
const v3 = new THREE.Vector3();
const frustum = new THREE.Frustum();
const sphere = new THREE.Sphere();
const n3 = new THREE.Vector3();
const e1 = new THREE.Vector3();
const e2 = new THREE.Vector3();
const quat = new THREE.Quaternion();
const one = new THREE.Vector3(1, 1, 1);

/** Stands a part on the ground at (x, z), its front (+z) turned to a compass heading, leaning `tilt` with the slope. */
function stand(hole: Hole, x: number, z: number, face: number, tilt = 0, sink = 0): THREE.Matrix4 {
  hole.ground.normal(x, z, n3);
  n3.lerp(v3.set(0, 1, 0), 1 - tilt).normalize();
  const [fx, fz] = along(face);
  e2.set(fx, 0, fz);
  e1.crossVectors(n3, e2).normalize();
  e2.crossVectors(e1, n3).normalize();
  return new THREE.Matrix4().makeBasis(e1, n3, e2).setPosition(x, hole.ground.height(x, z) - sink, z);
}

/** Lays a long thing down: its origin at a, its -z axis along the ground toward b. */
function lay(hole: Hole, a: XZ, b: XZ, up: number): THREE.Matrix4 {
  const g = hole.ground;
  const y = g.height(...a);
  e2.set(a[0] - b[0], y - g.height(...b), a[1] - b[1]).normalize();
  g.normal(a[0], a[1], n3);
  e1.crossVectors(n3, e2).normalize();
  n3.crossVectors(e2, e1).normalize();
  return new THREE.Matrix4().makeBasis(e1, n3, e2).setPosition(a[0], y + up, a[1]);
}

const TURF = new Set<number>([
  Surface.fairway,
  Surface.firstCut,
  Surface.rough,
  Surface.fringe,
  Surface.green,
  Surface.tee,
  Surface.meadow,
  Surface.sage,
  Surface.forest,
]);
const LIP_RANGE = { low: 26, medium: 45, high: 80 } as const;

export async function create(w: World): Promise<CourseActor> {
  const hole = w.hole!;
  const j = hole.json;
  const inn = j.buildings.findIndex((b) => /old faithful inn/i.test(b.name ?? ''));
  const laid = layDecks(hole);
  // Most holes have no buildings: they skip the wall and roof sheets.
  const [kit, sheets, innModel, landmarks] = await Promise.all([
    loadModel('course-kit'),
    j.buildings.length || laid.roads.length ? loadModel('course-lodge') : null,
    inn >= 0 ? loadModel('course-inn') : null,
    placeLandmarks(hole, w),
  ]);
  const ground = hole.ground;
  const group = new THREE.Group();
  const owned: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(t: T): T => (owned.push(t), t);
  const wood = own(material(kit, 'wood'));
  wood.vertexColors = false;
  for (const t of [wood.map, wood.normalMap]) if (t) t.anisotropy = w.quality.anisotropy;
  const painted = own(attach(wood.clone(), { key: 'wood' }));
  painted.vertexColors = true;

  // ---------------------------------------------------------------- decks and bridges
  const deck = new Walks(
    hole,
    laid,
    wood,
    sheets && material(sheets, 'stone'),
    part(kit, 'plank'),
    w.quality,
  );
  walks = deck;
  group.add(deck.group);

  // ---------------------------------------------------------------- pin
  const pin = new THREE.Group();
  const pole = new THREE.Mesh(own(part(kit, 'pole')), painted);
  pole.castShadow = pole.receiveShadow = true;
  const flag = new Flag(flagTexture(j.number));
  const cupGeo = own(new THREE.CircleGeometry(CUP_RADIUS + 0.004, 40).rotateX(-Math.PI / 2));
  const cupMat = own(
    new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `uniform vec4 uWide; uniform vec2 uSign; varying vec3 vLocal; varying vec3 vRay;
        void main() {
          vLocal = position;
          vec3 p = position;
          p.xz = uWide.xy * dot(p.xz, uWide.xy) * uWide.z + vec2(-uWide.y, uWide.x) * dot(p.xz, vec2(-uWide.y, uWide.x)) * uWide.w;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vRay = mv.xyz * mat3(viewMatrix);
          gl_Position = projectionMatrix * mv;
          float far = length(mv.xyz);
          vec4 n = projectionMatrix * vec4(mv.xyz * (1.0 - uSign.x * min((0.02 + 0.006 * far) / far, 0.2)), 1.0);
          gl_Position.z = (n.z / n.w - 0.00006) * gl_Position.w;
        }`,
      fragmentShader: CUP_FRAG,
      uniforms: {
        ...shared,
        uToLocal: { value: new THREE.Matrix3() },
        uBall: cup.uBall,
        uPole: { value: 1 },
        uSign: { value: new THREE.Vector2(0, 1) },
        uWide: { value: new THREE.Vector4(1, 0, 1, 1) },
      },
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -8,
    }),
  );
  const hollow = new THREE.Mesh(cupGeo, cupMat);
  // Over the lines and beads of the putting grid: nothing on a green is drawn on top of the hole.
  hollow.renderOrder = 5.5;
  cupGeo.computeBoundingSphere();
  cupGeo.boundingSphere!.radius = 1;
  pin.add(pole, flag.mesh, hollow);
  group.add(pin);
  const poleUp = new THREE.Vector3(0, 0, 0);
  const lieAt = new THREE.Vector3();
  const lieQ = new THREE.Quaternion();
  const upQ = new THREE.Quaternion();
  const topAt = new THREE.Vector3();
  const down = new THREE.Vector3();
  let out = false;
  let lift = 0;
  const floor = (x: number, z: number) =>
    ground.height(pin.position.x + x, pin.position.z + z) - pin.position.y;

  const setPin = (index: number) => {
    const p = j.pins[Math.min(Math.max(index, 0), j.pins.length - 1)]!;
    pin.position.set(p[0], ground.height(p[0], p[1]), p[1]);
    cup.at.copy(pin.position);
    cup.uBall.value.set(0, 9, 0);
    ground.normal(p[0], p[1], n3);
    hollow.quaternion.setFromUnitVectors(v3.set(0, 1, 0), n3);
    m4.makeRotationFromQuaternion(hollow.quaternion).transpose();
    (cupMat.uniforms.uToLocal!.value as THREE.Matrix3).setFromMatrix4(m4);
    // Where the stick lies when it is out: beside the hole, across the line of play, downwind.
    const [tx, tz] = (Object.values(j.tees)[0] ?? { at: [0, 0] }).at;
    const l = Math.hypot(tx - p[0], tz - p[1]) || 1;
    const px = (tz - p[1]) / l;
    const pz = -(tx - p[0]) / l;
    const s = shared.uWind.value.x * px + shared.uWind.value.z * pz > 0 ? 1 : -1;
    lieAt.set(px * s * 2.6 - ((tx - p[0]) / l) * 2.2, 0, pz * s * 2.6 - ((tz - p[1]) / l) * 2.2);
    const d = v3.set(px * s * 0.35 - (tx - p[0]) / l, 0, pz * s * 0.35 - (tz - p[1]) / l).normalize();
    const y0 = floor(lieAt.x, lieAt.z);
    const y1 = floor(lieAt.x + d.x * 2, lieAt.z + d.z * 2);
    lieAt.y = y0 + 0.012;
    d.y = (y1 - y0) / 2;
    lieQ.setFromUnitVectors(n3.set(0, 1, 0), d.normalize());
    pose();
  };
  const pose = () => {
    const a = Math.min(lift / 0.35, 1);
    const b = Math.min(Math.max((lift - 0.2) / 0.8, 0), 1);
    const s = b * b * (3 - 2 * b);
    pole.position.copy(poleUp).lerp(lieAt, s);
    pole.position.y +=
      0.45 * Math.sin(Math.min(a, 1) * Math.PI * 0.5) * (1 - s) + 0.5 * Math.sin(Math.PI * s);
    pole.quaternion.copy(upQ).slerp(lieQ, s);
    cupMat.uniforms.uPole!.value = lift < 0.3 ? 1 : 0;
  };
  /** The hole keeps a least size on the screen, `px` metres to a CSS pixel, as long as somebody may be putting at it. */
  const showHole = (eye: THREE.Vector3, dist: number, px: number, dpr: number) => {
    const u = cupMat.uniforms;
    v3.subVectors(pin.position, eye).applyMatrix3(u.uToLocal!.value as THREE.Matrix3);
    const flat = Math.hypot(v3.x, v3.z) || 1;
    const near = Math.min(Math.max((45 - dist) / 20, 0), 1);
    const across = Math.max((near * HOLE_PX[0] * px) / CUP_RADIUS, 1);
    // Seen from low down a circle is a line: it is drawn longer, away from the eye.
    const deep = Math.min(
      Math.max((near * HOLE_PX[1] * px * dist) / Math.max(-v3.y, 0.05) / CUP_RADIUS, 1),
      14,
    );
    (u.uWide!.value as THREE.Vector4).set(v3.x / flat, v3.z / flat, deep, across);
    (u.uSign!.value as THREE.Vector2).set(
      Math.min(Math.max((Math.max(deep, across) - 1.1) / 0.6, 0), 1),
      1.2 * dpr,
    );
  };
  setPin(0);

  const shades = new Shades();

  // ---------------------------------------------------------------- tees
  const props = new Builder(new THREE.Vector3(j.pins[0]![0], j.pins[0]![2], j.pins[0]![1]));
  const disc = new Builder(props.origin);
  const marker = part(kit, 'marker', 'wood');
  const inlay = part(kit, 'marker', 'inlay');
  const tint = new THREE.Color();
  const signs: XZ[] = [];
  let lengths: Units = 'yards';
  const boards: ((u: Units) => void)[] = [];
  const tees = Object.entries(j.tees) as [TeeId, NonNullable<(typeof j.tees)[TeeId]>][];
  for (const [id, t] of tees) {
    const [fx, fz] = along(t.yaw);
    tint.set(TEE_COLOR[id]);
    for (const s of [-1, 1]) {
      let d = 2.75;
      const at = (k: number): XZ => [t.at[0] + fx * 0.3 - fz * s * k, t.at[1] + fz * 0.3 + fx * s * k];
      while (d > 1.6 && hole.distance('tee', ...at(d)) < 0.35) d -= 0.15;
      const [x, z] = at(d);
      const m = stand(hole, x, z, t.yaw + 180 + s * 14, 0.6, 0.004);
      props.add(marker, m);
      disc.add(inlay, m, [tint.r * 1.2, tint.g * 1.2, tint.b * 1.2]);
      shades.foot(hole, x, z, 0.068);
    }
    if (!signs.some((q) => Math.hypot(q[0] - t.at[0], q[1] - t.at[1]) < 30)) {
      const spot = signSpot(hole, t.at, t.yaw);
      if (!spot) continue;
      signs.push(t.at);
      const face =
        (Math.atan2(t.at[0] - fx * 2.2 - spot.at[0], -(t.at[1] - fz * 2.2 - spot.at[1])) * 180) / Math.PI;
      const m = stand(hole, spot.at[0], spot.at[1], face, 0, 0.02);
      props.add(part(kit, 'sign', 'wood'), m);
      const paint = (u: Units) =>
        signTextures(
          wood.map!,
          { n: j.number, name: j.name, par: j.par, length: holeLength(t.yards, u, true) },
          w.quality.tier === 'high',
        );
      const fm = own(
        attach(new THREE.MeshStandardMaterial({ ...paint(lengths), roughness: 0.72 }), { key: 'sign' }),
      );
      boards.push((u) => {
        fm.map!.dispose();
        fm.normalMap!.dispose();
        Object.assign(fm, paint(u));
      });
      own({ dispose: () => (fm.map!.dispose(), fm.normalMap!.dispose()) });
      const g = own(part(kit, 'sign', 'face'));
      g.deleteAttribute('color');
      const board = new THREE.Mesh(g, fm);
      board.applyMatrix4(m);
      board.castShadow = board.receiveShadow = true;
      group.add(board);
      for (const k of [-0.835, 0.835]) {
        v3.set(k, 0, 0).applyMatrix4(m);
        shades.foot(hole, v3.x, v3.z, 0.085);
        // On a slope the post of the lower side goes on down to the ground.
        const gap = v3.y - ground.height(v3.x, v3.z);
        if (gap > -0.05) props.add(own(postFoot(gap + 0.25)), m4.makeTranslation(v3.x, v3.y, v3.z));
      }
      const seat = stand(
        hole,
        spot.bench[0],
        spot.bench[1],
        t.yaw + (spot.side > 0 ? -90 : 90) + spot.side * 25,
        0.8,
        0.02,
      );
      props.add(part(kit, 'bench'), seat);
      for (const k of [-0.55, 0.55]) {
        for (const q of [-0.14, 0.14]) {
          v3.set(k, 0, q).applyMatrix4(seat);
          shades.foot(hole, v3.x, v3.z, 0.13);
        }
      }
    }
  }

  if (j.benches)
    benches(props, j.benches, (x, z) => {
      const y = deck.find(x, z);
      return Number.isNaN(y) ? ground.height(x, z) : y;
    });
  const stage = placeDecks(hole, props, shades, w.detail);
  if (stage) group.add(own(stage).mesh);

  // ---------------------------------------------------------------- bunkers
  const lips: { mesh: THREE.InstancedMesh; at: XZ; r: number }[] = [];
  const sod = new Builder(props.origin);
  const blade = own(tuft());
  const grass = own(tuftMaterial());
  const sparse = w.quality.tier === 'low' ? 2 : 1;
  j.bunkers.forEach((poly, bi) => {
    const l = lip(hole, poly, bi, sparse, sod);
    for (const { matrices, colors } of l.tufts) {
      const mesh = own(new THREE.InstancedMesh(blade, grass, matrices.length / 16));
      mesh.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(matrices), 16);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(colors), 3);
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
      const { center, radius } = mesh.boundingSphere!;
      lips.push({ mesh, at: [center.x, center.z], r: radius });
    }
    if (l.rake) props.add(part(kit, 'rake'), l.rake);
  });

  if (landmarks) group.add(own(landmarks).group);

  // ---------------------------------------------------------------- buildings
  const play = Object.values(j.tees).flatMap((t) => stations([t.at, ...j.path], 15));
  /** Placed in the world, and on the lowest level without what is too small to be seen. */
  const lean = (m: THREE.Mesh): THREE.Mesh => {
    m.updateMatrixWorld();
    if (w.quality.tier === 'low') m.geometry = own(coarse(m.geometry, m.matrixWorld, play));
    return m;
  };
  const shadeMat = own(
    new THREE.ShaderMaterial({
      vertexShader: SHADE_VERT,
      fragmentShader: SHADE_FRAG,
      uniforms: shared,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.ZeroFactor,
      blendDst: THREE.SrcColorFactor,
      side: THREE.DoubleSide,
    }),
  );
  if (sheets && j.buildings.length) {
    const o = new THREE.Vector3(0, ground.height(0, 0), 0);
    const k: LodgeKit = {
      logs: new Builder(o),
      shingle: new Builder(o),
      stone: new Builder(o),
      window: new Builder(o),
      wood: new Builder(o),
      log: part(kit, 'log'),
    };
    const far: LodgeKit = { ...k, log: own(plainLog()) };
    j.buildings.forEach((b, i) => {
      const near = play.some((s) => b.poly.some((p) => Math.hypot(p[0] - s.x, p[1] - s.z) < 90));
      if (/lookout/i.test(b.name ?? '')) tower(k, hole, b);
      else if (i !== inn) lodge(near ? k : far, hole, b, i + j.number * 40, near);
      skirt(shades, hole, b.poly);
    });
    const mats: Record<string, THREE.Material> = { wood: painted };
    for (const n of ['logs', 'shingle', 'stone', 'window'] as const) {
      const m = own(
        attach(
          material(sheets, n),
          n === 'window'
            ? { key: 'sheet' }
            : { key: n === 'stone' ? 'masonry' : 'untiled', patch: untile(n === 'stone') },
        ),
      );
      m.vertexColors = true;
      for (const t of [m.map, m.normalMap]) if (t) t.anisotropy = w.quality.anisotropy;
      if (n === 'window') m.envMapIntensity = 1.1;
      // A century of sun and creosote: the sheets are new wood.
      else if (n === 'shingle') m.color.setRGB(0.92, 0.89, 0.86);
      else if (n === 'logs') m.color.setRGB(0.68, 0.54, 0.43);
      mats[n] = m;
    }
    for (const n of ['logs', 'shingle', 'stone', 'window', 'wood'] as const)
      if (!k[n].empty) group.add(lean(k[n].mesh(mats[n]!)));
    if (innModel) {
      const house = placeInn(innModel, hole, j.buildings[inn]!.poly, mats);
      house.group.updateMatrixWorld(true);
      house.walls.forEach(lean);
      owned.push(house);
      group.add(house.group);
    }
  }
  for (const d of deck.decks) {
    const mid: P3[] = [];
    const l: P3[] = [];
    const r: P3[] = [];
    const s = shared.uSunDir.value;
    for (let i = 0; i < d.n; i += 6) {
      if (!d.use[i]) continue;
      const h = Math.min(d.y[i]! - d.ground[i]!, 1.2) / Math.max(s.y, 0.12);
      const ox = -s.x * h;
      const oz = -s.z * h;
      const put = (a: P3[], k: number, f: number) => {
        const x = d.x[i]! - d.dz[i]! * k + ox * f;
        const z = d.z[i]! + d.dx[i]! * k + oz * f;
        a.push([x, ground.height(x, z) + 0.02, z]);
      };
      put(mid, 0, 0.6);
      put(l, -d.half * 1.22, 0.6);
      put(r, d.half * 1.22, 0.6);
    }
    if (mid.length > 1) {
      shades.strip(mid, l, [0.75, 0.9], [0, 0]);
      shades.strip(mid, r, [0.75, 0.9], [0, 0]);
    }
  }
  const posts = own(new Posts(hole));
  for (const m of posts.group.children) shades.foot(hole, m.position.x, m.position.z, 0.1);
  group.add(posts.group);
  group.add(shades.mesh(shadeMat));

  if (!props.empty) group.add(lean(props.mesh(painted)));
  if (!disc.empty) {
    const m = own(
      attach(
        new THREE.MeshPhysicalMaterial({
          roughness: 0.35,
          vertexColors: true,
          clearcoat: 0.6,
          clearcoatRoughness: 0.2,
        }),
        { key: 'enamel' },
      ),
    );
    group.add(disc.mesh(m));
  }
  if (!sod.empty) {
    const m = own(
      attach(new THREE.MeshStandardMaterial({ roughness: 1, vertexColors: true }), {
        key: 'sod',
        patch: soil,
      }),
    );
    const cut = sod.mesh(m, true);
    cut.castShadow = false;
    group.add(cut);
  }

  const range = LIP_RANGE[w.quality.tier];
  return {
    object: group,
    setPin,
    units(u) {
      if (u === lengths) return;
      lengths = u;
      for (const b of boards) b(u);
    },
    flagOut: (o) => {
      out = o;
    },
    update(dt, world) {
      const c = world.camera;
      deck.update(c);
      for (const l of lips)
        l.mesh.visible = Math.hypot(c.position.x - l.at[0], c.position.z - l.at[1]) < range + l.r;
      if (out ? lift < 1 : lift > 0) {
        lift = Math.min(Math.max(lift + (out ? dt : -dt) / 1.1, 0), 1);
        pose();
      }
      // A 2 cm stick is thinner than a pixel beyond about 40 m: keep both it and the flag readable.
      const dist = c.position.distanceTo(pin.position);
      const css = Math.max(world.renderer.domElement.clientHeight, 1);
      const tan = Math.tan((c.fov * Math.PI) / 360);
      posts.update(c.position, (2 * tan) / css);
      const px = (2 * dist * tan) / Math.max(world.post.target.height, 1);
      const thick = Math.min(Math.max((1.5 * px) / 0.016, 1), 6);
      pole.scale.set(thick, 1, thick);
      const big = Math.min(Math.max((9 * px) / FLY, 1), 2.4);
      pole.updateMatrix();
      topAt.set(0, 2.1, 0).applyQuaternion(pole.quaternion).add(pole.position);
      down.set(0, -1, 0).applyQuaternion(pole.quaternion);
      showHole(c.position, dist, (px * world.post.target.height) / css, world.post.target.height / css);
      // The cloth is simulated life-size around its upper hoist corner and drawn larger from afar.
      flag.mesh.scale.setScalar(big);
      flag.mesh.position.copy(topAt).multiplyScalar(1 - big);
      flag.mesh.visible = frustum
        .setFromProjectionMatrix(m4.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse))
        .intersectsSphere(sphere.set(v3.copy(pin.position).add(topAt), 1.6));
      const pace = flagPace(flag.time, dist, flag.mesh.visible || (lift > 0 && lift < 1));
      if (pace) flag.step(dt * pace, topAt, down, floor);
    },
    dispose() {
      if (walks === deck) walks = null;
      deck.dispose();
      flag.dispose();
      group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      owned.forEach((o) => o.dispose());
    },
  };
}

/** How far a sign at p stands in a view from `eye` toward `to`: 1 in the middle of the picture, 0 out of it. */
function inView(eye: XZ, to: XZ, p: XZ): number {
  const near = Math.hypot(p[0] - eye[0], p[1] - eye[1]);
  if (near > 90 || near > Math.hypot(to[0] - eye[0], to[1] - eye[1])) return 0;
  const a = Math.atan2(p[0] - eye[0], p[1] - eye[1]) - Math.atan2(to[0] - eye[0], to[1] - eye[1]);
  const off = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
  return Math.max(0, 1 - off / (0.12 + Math.atan(3 / near)));
}

/** Level ground beside the tee, out of the way of every tee's view of the landing ground and the green. */
export function signSpot(hole: Hole, at: XZ, yaw: number): { at: XZ; bench: XZ; side: number } | null {
  const [fx, fz] = along(yaw);
  const j = hole.json;
  const targets: XZ[] = [j.path[0]!, [j.pins[0]![0], j.pins[0]![1]]];
  const eyes = Object.values(j.tees).map((t): XZ => {
    const [x, z] = along(t.yaw);
    return [t.at[0] - x * 4.5, t.at[1] - z * 4.5];
  });
  const hides = (p: XZ) => Math.max(...eyes.flatMap((e) => targets.map((t) => inView(e, t, p))));
  let best = Infinity;
  let hit: { at: XZ; bench: XZ; side: number } | null = null;
  const { ground } = hole;
  const { decks } = ground;
  // The rail of a deck needs room beside it.
  const rail = deckAt(decks, ...at) ? 0.9 : 0;
  for (const side of [-1, 1]) {
    for (const f of [3.4, 2.2, 1, -0.5, -2]) {
      for (const s of [4.7 + rail, 5.6 + rail, 6.6 + rail]) {
        const p = (a: number, b: number): XZ => [
          at[0] + fx * a - fz * side * b,
          at[1] + fz * a + fx * side * b,
        ];
        const q = p(f, s);
        const b = p(-3.4, s + 0.6);
        if (!hole.ground.contains(q[0], q[1], 4) || !hole.ground.contains(b[0], b[1], 4)) continue;
        const y = hole.ground.height(...at);
        const bad = [q, b].reduce((a, r) => {
          const n = hole.natural(...r);
          return (
            a +
            (n === Surface.water || n === Surface.hotwater ? 50 : 0) +
            (n === Surface.paved || n === Surface.boardwalk ? 8 : 0) +
            (hole.distance('tee', ...r) > -0.3 ? 4 : 0) +
            (deckAt(decks, ...r) ? 50 : 0) +
            Math.abs(hole.ground.height(...r) - y) * 1.6
          );
        }, 0);
        // Not over an edge: each of its two posts wants ground under it.
        const turn = 0.85 / Math.hypot(s, f + 2.2);
        const drop = [-turn, turn].map((d) =>
          Math.abs(ground.height(...p(f + s * d, s - (f + 2.2) * d)) - ground.height(...q)),
        );
        const score =
          bad +
          Math.max(...drop) * 14 +
          hides(q) * 34 +
          (s - rail - 4.7) * 0.3 +
          (3.4 - f) * 0.4 +
          (side > 0 ? 0.1 : 0);
        if (score < best) {
          best = score;
          hit = { at: q, bench: b, side };
        }
      }
    }
  }
  return best < 60 ? hit : null;
}

/** Shade where walls meet the ground. */
function skirt(s: Shades, hole: Hole, poly: XZ[]): void {
  const p =
    poly.length > 1 && poly[0]![0] === poly.at(-1)![0] && poly[0]![1] === poly.at(-1)![1]
      ? poly.slice(0, -1)
      : poly;
  const n = p.length;
  if (n < 3) return;
  let a = 0;
  for (let i = 0; i < n; i++) a += p[i]![0] * p[(i + 1) % n]![1] - p[(i + 1) % n]![0] * p[i]![1];
  const sg = a > 0 ? 1 : -1;
  const g = (x: number, z: number): P3 => [x, hole.ground.height(x, z) + 0.03, z];
  for (let i = 0; i < n; i++) {
    const [ax, az] = p[i]!;
    const [bx, bz] = p[(i + 1) % n]!;
    const l = Math.hypot(bx - ax, bz - az);
    if (l < 0.3) continue;
    const nx = (sg * (bz - az)) / l;
    const nz = (-sg * (bx - ax)) / l;
    const m = Math.max(1, Math.ceil(l / 3));
    const inner: P3[] = [];
    const outer: P3[] = [];
    for (let k = 0; k <= m; k++) {
      const x = ax + ((bx - ax) * k) / m;
      const z = az + ((bz - az) * k) / m;
      inner.push(g(x - nx * 0.1, z - nz * 0.1));
      outer.push(g(x + nx * 1.3, z + nz * 1.3));
    }
    s.strip(inner, outer, [0.6, 0], [0, 0]);
  }
}

/** Five blades, unit height, leaning toward +z. */
function tuft(): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (let b = 0; b < 8; b++) {
    const a = rand(b, 1) * Math.PI * 2;
    const bx = (rand(b, 2) - 0.5) * 0.7;
    const bz = (rand(b, 3) - 0.5) * 0.35;
    const h = 0.62 + 0.45 * rand(b, 4);
    const w = 0.027 + 0.017 * rand(b, 5);
    const lean = 0.22 + 0.5 * rand(b, 6);
    const o = pos.length / 3;
    const cx = Math.cos(a);
    const cz = Math.sin(a);
    for (const [t, k] of [
      [0, 1],
      [0.55, 0.8],
      [1, 0],
    ] as const) {
      const y = h * (t - 0.22 * t * t);
      const z = bz + lean * h * t * t;
      const x = bx + (rand(b, 7) - 0.5) * 0.5 * t * t;
      const s = 0.62 + 0.78 * t;
      for (const e of k ? [-1, 1] : [0]) {
        pos.push(x + cx * w * k * e, y, z + cz * w * k * e);
        // Lit mostly like the turf they stand in.
        nor.push(-cz * 0.35, 0.9, cx * 0.35 + 0.1);
        col.push(s, s, s * 0.95);
      }
    }
    idx.push(o, o + 1, o + 2, o + 2, o + 1, o + 3, o + 2, o + 3, o + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

function tuftMaterial(): THREE.MeshStandardMaterial {
  return attach(
    new THREE.MeshStandardMaterial({
      roughness: 1,
      envMapIntensity: 0.6,
      vertexColors: true,
      side: THREE.DoubleSide,
    }),
    {
      key: 'lip',
      patch: (s) => {
        s.vertexShader = s.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uTime; uniform vec3 uWind;')
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
         vec2 rootAt = instanceMatrix[3].xz;
         float sway = sin(uTime * 2.1 + rootAt.x * 1.7 + rootAt.y * 1.1) * 0.5 + sin(uTime * 5.3 + rootAt.x * 5.0) * 0.2;
         transformed.xz += (0.10 + 0.05 * sway) * min(length(uWind.xz) * 0.25, 1.2) * position.y * position.y * vec2(sin(rootAt.x), 0.4);`,
          );
        s.fragmentShader = s.fragmentShader
          // Both faces of a blade take the light from above.
          .replace(
            '#include <normal_fragment_begin>',
            'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;',
          )
          .replace(
            '#include <aomap_fragment>',
            `#include <aomap_fragment>
           reflectedLight.directDiffuse *= 1.0 + 0.8 * pow(max(dot(normalize(vRay), uSunDir), 0.0), 3.0);`,
          );
      },
    },
  );
}

/** The cut face of a bunker: dark under the roots, then packed soil in thin beds. Vertex colour: how far down, metres along the edge. */
function soil(s: THREE.WebGLProgramParametersWithUniforms): void {
  s.fragmentShader = s.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
      float bit(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float crumb(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return mix(mix(bit(i), bit(i + vec2(1, 0)), f.x), mix(bit(i + vec2(0, 1)), bit(i + vec2(1, 1)), f.x), f.y); }`,
    )
    .replace(
      '#include <color_fragment>',
      `float down = vColor.r, far = vColor.g;
      float rough = crumb(vec2(far * 2.3, down * 1.5)) * 0.6 + crumb(vec2(far * 13.0, down * 5.0)) * 0.4;
      float fine = 1.0 - smoothstep(0.01, 0.05, fwidth(far));
      float grit = mix(0.5, crumb(vec2(far * 90.0, down * 9.0)), fine);
      diffuseColor.rgb = mix(vec3(0.085, 0.068, 0.044), vec3(0.210, 0.165, 0.110), smoothstep(0.0, 0.75, down + (rough - 0.5) * 0.9)) * (0.6 + 0.8 * grit);`,
    )
    // It faces bright sand: turned away from the sun it stands in the light of that, not in the dark.
    .replace(
      '#include <aomap_fragment>',
      `#include <aomap_fragment>
      reflectedLight.indirectDiffuse += diffuseColor.rgb * uSunColor * max(uSunDir.y, 0.0) * 0.1 * bakedL.r * cloudL;`,
    );
}

interface Lip {
  /** Grass along the edge, piece by piece: the bank of a wash is longer than the eye sees tufts. */
  tufts: { matrices: number[]; colors: number[] }[];
  rake: THREE.Matrix4 | null;
}
/** A bunker with an edge up to this long is one piece, a longer one goes in pieces, metres. */
const LIP_WHOLE = 75;
const LIP_PIECE = 25;

/** A hand-cut edge: a face of sod, grass hanging over it, and a rake left on the sand. */
export function lip(hole: Hole, poly: XZ[], seed: number, sparse: number, sod: Builder): Lip {
  const pts: { x: number; z: number; nx: number; nz: number }[] = [];
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i]!;
    const [bx, bz] = poly[(i + 1) % poly.length]!;
    area += ax * bz - bx * az;
  }
  const sg = area > 0 ? 1 : -1;
  const step = 0.034 * sparse;
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i]!;
    const [bx, bz] = poly[(i + 1) % poly.length]!;
    const l = Math.hypot(bx - ax, bz - az);
    if (l < 1e-3) continue;
    // Outward normal: away from the sand.
    const nx = (sg * (bz - az)) / l;
    const nz = (-sg * (bx - ax)) / l;
    for (let s = 0; s < l; s += step)
      pts.push({ x: ax + ((bx - ax) * s) / l, z: az + ((bz - az) * s) / l, nx, nz });
  }
  const long = pts.length * step;
  const pieces = long > LIP_WHOLE ? Math.round(long / LIP_PIECE) : 1;
  const tufts = Array.from({ length: pieces }, () => ({ matrices: [] as number[], colors: [] as number[] }));
  const g = hole.ground;
  let prev = -1;
  let bestRake = Infinity;
  let rake: THREE.Matrix4 | null = null;
  const pin = hole.json.pins[0]!;
  pts.forEach((p, i) => {
    const { matrices, colors } = tufts[Math.floor((i / pts.length) * pieces)]!;
    const s = hole.surfaceAt(p.x + p.nx * 0.45, p.z + p.nz * 0.45);
    const green = TURF.has(s);
    if (i % (4 / sparse) === 0) {
      // The cut face, a hand high: no higher than the turf behind it, whose blades hang over it.
      const wob = 0.02 * (rand(i, seed) - 0.5);
      const [hx, hz] = [p.x + p.nx * (0.03 + wob), p.z + p.nz * (0.03 + wob)];
      const [lx, lz] = [p.x - p.nx * (0.02 - wob), p.z - p.nz * (0.02 - wob)];
      let at = -1;
      if (green) {
        // It bends with the edge instead of folding at every corner.
        const [a, b] = [pts[(i + pts.length - 9) % pts.length]!, pts[(i + 9) % pts.length]!];
        const nor: P3 = [-(a.nx + b.nx + p.nx) / 3, 0.3, -(a.nz + b.nz + p.nz) / 3];
        const far = i * step;
        at = sod.vert([hx, g.height(hx, hz) + 0.02, hz], nor, 0, 0, [0, far, 0]);
        sod.vert([lx, g.height(lx, lz) - 0.05, lz], nor, 0, 0, [1, far, 0]);
        // The front looks to the sand; from the turf the back would stand up as a black line.
        if (prev >= 0) {
          const [m, n] = sg > 0 ? [prev, at] : [at, prev];
          sod.idx.push(m + 1, n + 1, n, m + 1, n, m);
        }
      }
      prev = at;
    }
    if (i % 40 === 0) {
      const x = p.x - p.nx * 0.9;
      const z = p.z - p.nz * 0.9;
      const [, gx, gz] = g.sample(x, z);
      const score =
        Math.hypot(gx, gz) * 8 -
        Math.min(Math.hypot(x - pin[0], z - pin[1]), 25) * 0.06 +
        (hole.distance('sand', x, z) < 0.5 ? 5 : 0);
      if (score < bestRake) {
        bestRake = score;
        // Along the edge, handle a little toward the bank.
        rake = lay(hole, [x, z], [x + p.nz * 1.6 + p.nx * 0.4, z - p.nx * 1.6 + p.nz * 0.4], -0.004);
      }
    }
    if (!green) return;
    const wild = s === Surface.meadow || s === Surface.sage || s === Surface.forest;
    const rows = wild || s === Surface.rough ? 2 : 1;
    for (let r = 0; r < rows; r++) {
      const k = i * 2 + r;
      const off = 0.035 + r * 0.07 + 0.05 * (rand(k, seed) - 0.5);
      const x = p.x + p.nx * off + p.nz * 0.03 * (rand(k, 11) - 0.5);
      const z = p.z + p.nz * off - p.nx * 0.03 * (rand(k, 11) - 0.5);
      const h = (rows === 1 ? 0.055 : 0.085) * (0.65 + 0.7 * rand(k, 12));
      // z of the tuft points out over the sand.
      const yaw = Math.atan2(-p.nx, -p.nz) + (rand(k, 13) - 0.5) * 1.5;
      quat.setFromAxisAngle(v3.set(0, 1, 0), yaw);
      m4.compose(v3.set(x, g.height(x, z) - 0.006, z), quat, one.set(h * 1.1, h, h * 1.1));
      one.set(1, 1, 1);
      matrices.push(...m4.elements);
      const t = 0.7 + 0.5 * rand(k, 14);
      const dry = rand(k, 15) < (wild ? 0.6 : rows === 2 ? 0.28 : 0.08);
      if (dry) colors.push(0.15 * t, 0.127 * t, 0.068 * t);
      else if (rows === 1) colors.push(0.104 * t, 0.14 * t, 0.055 * t);
      else colors.push(0.098 * t, 0.114 * t, 0.049 * t);
    }
  });
  return { tufts: tufts.filter((t) => t.colors.length), rake };
}
