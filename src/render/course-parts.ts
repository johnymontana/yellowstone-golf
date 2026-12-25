/** Small tools shared by the things built on the course: model parts as plain geometry, and a mesh builder. */
import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';

export type P3 = readonly [number, number, number];

/** Geometry of a named node with its transform and quantisation taken out, ready to instance or merge. */
export function part(g: GLTF, name: string, material?: string): THREE.BufferGeometry {
  let hit: THREE.Mesh | null = null;
  g.scene.updateMatrixWorld(true);
  g.scene.getObjectByName(name)?.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !hit && (!material || (m.material as THREE.Material).name === material)) hit = m;
  });
  if (!hit) throw new Error(`course model has no part ${name}${material ? `/${material}` : ''}`);
  const src = (hit as THREE.Mesh).geometry;
  const out = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv', 'color']) {
    const a = src.getAttribute(k);
    if (!a) continue;
    const n = k === 'color' ? 3 : a.itemSize;
    const d = new Float32Array(a.count * n);
    for (let i = 0; i < a.count; i++) for (let c = 0; c < n; c++) d[i * n + c] = a.getComponent(i, c);
    out.setAttribute(k, new THREE.BufferAttribute(d, n));
  }
  const idx = src.getIndex();
  if (idx) out.setIndex(Array.from(idx.array));
  return out.applyMatrix4((hit as THREE.Mesh).matrixWorld);
}

export function material(g: GLTF, name: string): THREE.MeshStandardMaterial {
  let hit: THREE.MeshStandardMaterial | null = null;
  g.scene.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if (m?.name === name) hit = m;
  });
  if (!hit) throw new Error(`course model has no material ${name}`);
  return (hit as THREE.MeshStandardMaterial).clone();
}

/**
 * Walls and roofs repeat a two-metre sheet. This evens out the blotches that give the repeat away and lays the
 * sheet's own grain over it again at building scale. Of masonry it evens out only what is wider than a stone, and leaves
 * out the runs of rain: laid over the courses, both blur them.
 */
export const untile = (stone: boolean) => (s: THREE.WebGLProgramParametersWithUniforms) => {
  s.fragmentShader = s.fragmentShader.replace(
    '#include <map_fragment>',
    /* glsl */ `
    vec3 sheetMean = textureLod(map, vMapUv, 12.0).rgb;
    vec3 sheetLow = max(${stone ? 'textureLod(map, vMapUv, 7.0)' : 'texture2D(map, vMapUv, 4.0)'}.rgb, 0.01);
    vec3 sheet = texture2D(map, vMapUv).rgb * mix(vec3(1.0), sheetMean / sheetLow, 0.8);
    float weather = textureLod(map, vMapUv * 0.071 + 0.37, 4.0).g * ${stone ? 'sheetMean.g' : 'textureLod(map, vMapUv.yx * vec2(0.19, 0.027) + 0.11, 4.0).g'} / (sheetMean.g * sheetMean.g);
    diffuseColor.rgb *= sheet * clamp(mix(1.0, weather, 0.85), 0.55, 1.5);`,
  );
};

/** Strips of the wood sheet, see tools/blender/course_tex.py. */
export const WOOD = { log: 6, planks: 6, px: 1 / 8 } as const;
/** v at t (0-1) across strip k, clear of its neighbours. Images load with v = 0 at the top. */
export const stripV = (k: number, t: number) => (k + 0.04 + 0.92 * t) * WOOD.px;
/** Flat patches of the wood sheet. */
export const PATCH = { steel: [0.33, 0.94], white: [0.58, 0.94], grey: [0.83, 0.94] } as const;

const A = new THREE.Vector3();
const B = new THREE.Vector3();
const C = new THREE.Vector3();

/** The part of a round post under the foot of a model, `down` metres long; its top at the origin. */
export function postFoot(down: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.081, 0.084, down, 14, 1, true).translate(0, -down / 2, 0);
  const uv = g.getAttribute('uv');
  // The grain of the wood sheet runs along it.
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getY(i) * down) / 2, stripV(WOOD.log, uv.getX(i)));
  return g;
}

/** Collects triangles for one material. Positions are world metres relative to `origin`. */
export class Builder {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly col: number[] = [];
  readonly idx: number[] = [];
  readonly origin: THREE.Vector3;

  constructor(origin: THREE.Vector3) {
    this.origin = origin;
  }

  get empty(): boolean {
    return this.idx.length === 0;
  }

  vert(p: P3, n: P3, u: number, v: number, c: number | P3 = 1): number {
    const o = this.origin;
    this.pos.push(p[0] - o.x, p[1] - o.y, p[2] - o.z);
    this.nor.push(n[0], n[1], n[2]);
    this.uv.push(u, v);
    if (typeof c === 'number') this.col.push(c, c, c);
    else this.col.push(c[0], c[1], c[2]);
    return this.pos.length / 3 - 1;
  }

  /** Counter-clockwise from the outside. uv: one pair per corner. Shade: one value, or one per corner. */
  quad(
    a: P3,
    b: P3,
    c: P3,
    d: P3,
    uv: readonly [number, number][],
    shade: number | readonly [number, number, number, number] = 1,
    tint: P3 = [1, 1, 1],
  ): void {
    A.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    B.set(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    C.crossVectors(A, B);
    if (C.lengthSq() < 1e-12) {
      A.set(c[0] - b[0], c[1] - b[1], c[2] - b[2]);
      B.set(d[0] - b[0], d[1] - b[1], d[2] - b[2]);
      C.crossVectors(A, B);
    }
    C.normalize();
    const n: P3 = [C.x, C.y, C.z];
    const s = (i: number): P3 => {
      const k = typeof shade === 'number' ? shade : shade[i]!;
      return [tint[0] * k, tint[1] * k, tint[2] * k];
    };
    const i = this.vert(a, n, uv[0]![0], uv[0]![1], s(0));
    this.vert(b, n, uv[1]![0], uv[1]![1], s(1));
    this.vert(c, n, uv[2]![0], uv[2]![1], s(2));
    this.vert(d, n, uv[3]![0], uv[3]![1], s(3));
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  tri(a: P3, b: P3, c: P3, uv: readonly [number, number][], tint: P3 = [1, 1, 1]): void {
    A.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    B.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    C.crossVectors(A, B).normalize();
    const n: P3 = [C.x, C.y, C.z];
    const i = this.vert(a, n, uv[0]![0], uv[0]![1], tint);
    this.vert(b, n, uv[1]![0], uv[1]![1], tint);
    this.vert(c, n, uv[2]![0], uv[2]![1], tint);
    this.idx.push(i, i + 1, i + 2);
  }

  /**
   * A squared timber from a to b: `w` wide (horizontal), `h` high, its top face on the line a-b.
   * Grain runs along it, from strip `k` of the wood sheet.
   */
  beam(a: P3, b: P3, w: number, h: number, k: number, shade = 1, u0 = 0, ends = true): void {
    const dx = b[0] - a[0];
    const dz = b[2] - a[2];
    const l = Math.hypot(dx, dz) || 1e-6;
    const sx = (-dz / l) * (w / 2);
    const sz = (dx / l) * (w / 2);
    const u1 = u0 + Math.hypot(l, b[1] - a[1]) / 2;
    const p = (q: P3, s: number, y: number): P3 => [q[0] + sx * s, q[1] + y, q[2] + sz * s];
    const v0 = stripV(k, 0);
    const v1 = stripV(k, 1);
    const uv = (x: number, y: number): [number, number][] => [
      [u0, x],
      [u1, x],
      [u1, y],
      [u0, y],
    ];
    this.quad(p(a, 1, 0), p(b, 1, 0), p(b, -1, 0), p(a, -1, 0), uv(v0, v1), shade);
    this.quad(p(a, 1, -h), p(b, 1, -h), p(b, 1, 0), p(a, 1, 0), uv(v1, v0), [
      shade * 0.72,
      shade * 0.72,
      shade,
      shade,
    ]);
    this.quad(
      p(b, -1, -h),
      p(a, -1, -h),
      p(a, -1, 0),
      p(b, -1, 0),
      [
        [u1, v1],
        [u0, v1],
        [u0, v0],
        [u1, v0],
      ],
      [shade * 0.72, shade * 0.72, shade, shade],
    );
    this.quad(
      p(b, 1, -h),
      p(a, 1, -h),
      p(a, -1, -h),
      p(b, -1, -h),
      [
        [u1, v0],
        [u0, v0],
        [u0, v1],
        [u1, v1],
      ],
      shade * 0.5,
    );
    if (!ends) return;
    const e: [number, number][] = [
      [0.13, 0.99],
      [0.24, 0.99],
      [0.24, 0.885],
      [0.13, 0.885],
    ];
    this.quad(p(a, -1, -h), p(a, 1, -h), p(a, 1, 0), p(a, -1, 0), e, shade * 0.9);
    this.quad(p(b, 1, -h), p(b, -1, -h), p(b, -1, 0), p(b, 1, 0), e, shade * 0.9);
  }

  /** An upright squared post standing at p with its top at p.y; `ax` is a unit horizontal direction. */
  post(p: P3, ax: readonly [number, number], w: number, h: number, k: number, shade = 1): void {
    const a = w / 2;
    const c = (i: number, j: number, y: number): P3 => [
      p[0] + (ax[0] * i - ax[1] * j) * a,
      p[1] + y,
      p[2] + (ax[1] * i + ax[0] * j) * a,
    ];
    const s: [number, number][] = [
      [1, -1],
      [1, 1],
      [-1, 1],
      [-1, -1],
    ];
    const u = Math.abs(p[0] * 3.7 + p[2] * 1.3) % 1;
    for (let i = 0; i < 4; i++) {
      const [x0, z0] = s[i]!;
      const [x1, z1] = s[(i + 1) % 4]!;
      const v0 = stripV(k, 0.1);
      const v1 = stripV(k, 0.9);
      this.quad(
        c(x1, z1, -h),
        c(x0, z0, -h),
        c(x0, z0, 0),
        c(x1, z1, 0),
        [
          [u, v0],
          [u, v1],
          [u + h / 2, v1],
          [u + h / 2, v0],
        ],
        [shade * 0.55, shade * 0.55, shade, shade],
      );
    }
    this.quad(
      c(-1, -1, 0),
      c(-1, 1, 0),
      c(1, 1, 0),
      c(1, -1, 0),
      [
        [0.13, 0.885],
        [0.24, 0.885],
        [0.24, 0.99],
        [0.13, 0.99],
      ],
      shade,
    );
  }

  /** Copy a part in with a transform and a tint. */
  add(g: THREE.BufferGeometry, m: THREE.Matrix4, tint: P3 = [1, 1, 1]): void {
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const t = g.getAttribute('uv');
    const c = g.getAttribute('color') as THREE.BufferAttribute | undefined;
    const nm = N3.getNormalMatrix(m);
    const base = this.pos.length / 3;
    for (let i = 0; i < p.count; i++) {
      A.fromBufferAttribute(p, i).applyMatrix4(m);
      B.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
      this.vert([A.x, A.y, A.z], [B.x, B.y, B.z], t.getX(i), t.getY(i), [
        tint[0] * (c?.getX(i) ?? 1),
        tint[1] * (c?.getY(i) ?? 1),
        tint[2] * (c?.getZ(i) ?? 1),
      ]);
    }
    const x = g.getIndex()!;
    for (let i = 0; i < x.count; i++) this.idx.push(base + x.getX(i));
  }

  mesh(m: THREE.Material, shadow = true): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    const o = new THREE.Mesh(g, m);
    o.position.copy(this.origin);
    o.updateMatrixWorld();
    o.castShadow = o.receiveShadow = shadow;
    return o;
  }
}
const N3 = new THREE.Matrix3();

/** Cheap repeatable noise for an integer. */
export const rand = (i: number, k = 0): number => {
  const s = Math.sin(i * 127.1 + k * 311.7 + 74.7) * 43758.5453;
  return s - Math.floor(s);
};
