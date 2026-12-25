/** Boulders that lie in a creek or along a river (`boulders` of a hole): one mesh for all of them, seen from afar too. */
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Hole } from '../course/hole.ts';
import { rng } from '../game/random.ts';

/** Shapes to choose from; turned and stretched, no two look alike. */
const SHAPES = 6;

/** A block with its edges worn off: a ball cut by a handful of planes, about one across. */
function shape(r: () => number, detail: number): THREE.BufferGeometry {
  const ball = new THREE.IcosahedronGeometry(0.5, detail);
  ball.deleteAttribute('uv');
  ball.deleteAttribute('normal');
  const g = mergeVertices(ball, 1e-4);
  const cuts = Array.from({ length: 11 }, () => {
    const n = new THREE.Vector3(r() - 0.5, (r() - 0.5) * 0.9, r() - 0.5).normalize();
    return { n, d: 0.3 + 0.17 * r() };
  });
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const k = cuts.reduce((a, c) => {
      const along = v.dot(c.n);
      return along > c.d ? Math.min(a, c.d / along) : a;
    }, 1);
    p.setXYZ(i, v.x * k, v.y * k, v.z * k);
  }
  g.computeVertexNormals();
  return g;
}

/** All boulders of a hole, or null. `fine`: triangles for looking at them from near; otherwise only the large ones. */
export function boulders(hole: Hole, fine: boolean): THREE.BufferGeometry | null {
  const all = (hole.json.boulders ?? []).filter((b) => fine || b[2] > 0.8);
  if (!all.length) return null;
  const r = rng(hole.json.number * 7919);
  const shapes = Array.from({ length: SHAPES }, () => shape(r, fine ? 3 : 1));
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const m = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const nm = new THREE.Matrix3();
  const v = new THREE.Vector3();
  for (const [x, z, size] of all) {
    const g = shapes[Math.floor(r() * SHAPES)]!;
    const y = hole.ground.height(x, z);
    turn.setFromEuler(new THREE.Euler((r() - 0.5) * 0.7, r() * Math.PI * 2, (r() - 0.5) * 0.7));
    const tall = size * (0.62 + 0.3 * r());
    m.compose(
      new THREE.Vector3(x, y + tall * 0.24, z),
      turn,
      new THREE.Vector3(size * (0.9 + 0.35 * r()), tall, size * (0.8 + 0.25 * r())),
    );
    nm.getNormalMatrix(m);
    const tone = 0.72 + 0.5 * r();
    const warm = (r() - 0.4) * 0.12;
    const first = position.length / 3;
    const [p, n] = [g.attributes.position!, g.attributes.normal!];
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m);
      position.push(v.x, v.y, v.z);
      // Wet and dark at its foot.
      const dry = Math.min(1, Math.max(0, (v.y - y - 0.06) / 0.22));
      const t = tone * (0.42 + 0.58 * dry);
      v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
      normal.push(v.x, v.y, v.z);
      color.push(t * (1 + warm), t, t * (1 - warm));
    }
    for (let i = 0; i < g.index!.count; i++) index.push(first + g.index!.getX(i));
  }
  shapes.forEach((g) => g.dispose());
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  out.setIndex(index);
  return out;
}
