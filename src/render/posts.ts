/** Striped posts that stand in for a landing area the tee does not see (`posts` in hole.json). */
import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';
import { POST } from '../course/posts.ts';
import { attach } from './shared.ts';

const BANDS = 5;
/** Red and cream, as the markers of the tees have them. */
const RED = new THREE.Color(0xa62a1e);
const CREAM = new THREE.Color(0xe9e6dc);
/** Least width on the screen in CSS pixels, and most times its own width that a post is drawn for it. */
const LEAST = 2;
const MOST = 7;

/** One post, its foot at the origin, a little of it in the ground. */
function shape(): THREE.BufferGeometry {
  const n = 12;
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const ring = (y: number, r: number, up: number, c: THREE.Color) => {
    for (let i = 0; i <= n; i++) {
      const [x, z] = [Math.cos((i / n) * Math.PI * 2), Math.sin((i / n) * Math.PI * 2)];
      pos.push(x * r, y, z * r);
      nor.push(x * Math.sqrt(1 - up * up), up, z * Math.sqrt(1 - up * up));
      col.push(c.r, c.g, c.b);
    }
    const o = pos.length / 3 - n - 1;
    return o;
  };
  const wall = (a: number, b: number) => {
    for (let i = 0; i < n; i++) idx.push(a + i, b + i, a + i + 1, a + i + 1, b + i, b + i + 1);
  };
  const tall = POST.height / BANDS;
  for (let k = 0; k < BANDS; k++) {
    const c = k % 2 ? CREAM : RED;
    wall(
      ring(k ? k * tall : -0.4, POST.radius, 0, c),
      ring((k + 1) * tall - (k === BANDS - 1 ? 0.04 : 0), POST.radius, 0, c),
    );
  }
  // A round head, so that rain runs off.
  const a = ring(POST.height - 0.04, POST.radius, 0.5, RED);
  const b = ring(POST.height, POST.radius * 0.45, 0.95, RED);
  wall(a, b);
  wall(b, ring(POST.height + 0.004, 0, 1, RED));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

export class Posts {
  readonly group = new THREE.Group();
  private readonly paint = attach(
    new THREE.MeshPhysicalMaterial({
      roughness: 0.45,
      vertexColors: true,
      clearcoat: 0.4,
      clearcoatRoughness: 0.3,
    }),
    { key: 'enamel' },
  );
  private readonly geo = shape();

  constructor(hole: Hole) {
    for (const [x, z] of hole.json.posts ?? []) {
      const m = new THREE.Mesh(this.geo, this.paint);
      m.position.set(x, hole.ground.height(x, z), z);
      m.castShadow = m.receiveShadow = true;
      this.group.add(m);
    }
  }

  /** Thinner than a pixel from the tee: drawn wider from afar. `view`: metres to a CSS pixel, one metre away. */
  update(eye: THREE.Vector3, view: number): void {
    for (const m of this.group.children) {
      const wide = (LEAST * view * eye.distanceTo(m.position)) / (2 * POST.radius);
      m.scale.x = m.scale.z = Math.min(Math.max(wide, 1), MOST);
    }
  }

  dispose(): void {
    this.geo.dispose();
    this.paint.dispose();
  }
}
