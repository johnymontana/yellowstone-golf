/** Striped posts that stand in for a landing area the tee does not see (`posts` in hole.json). */
import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';
import { POST } from '../course/posts.ts';
import { attach } from './shared.ts';

const BANDS = 5;
/** Red and cream, as the markers of the tees have them. */
const RED = new THREE.Color(0xa62a1e);
const CREAM = new THREE.Color(0xe9e6dc);
/** Least width on the screen in CSS pixels, and most times its own size that a post and its ball are drawn for it. */
const LEAST = 2;
const MOST = 7;
/** The ball on top: wider than the line of the caddie, which runs right over a post that stands where one should aim. */
const BALL = { radius: 0.3, least: 9, most: 5 };
/** Metres from the lens: nearer than the first a post is gone, beyond the second it is all there. */
const CLEAR = [13, 24] as const;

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

/** The ball, its foot at the origin: red with a cream belt. */
function ball(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(BALL.radius, 16, 12).translate(0, BALL.radius * 0.96, 0).toNonIndexed();
  const at = g.getAttribute('position');
  const col = new Float32Array(at.count * 3);
  for (let i = 0; i < at.count; i += 3) {
    const y = (at.getY(i) + at.getY(i + 1) + at.getY(i + 2)) / 3 / BALL.radius - 0.96;
    for (let k = i; k < i + 3; k++) (Math.abs(y) < 0.3 ? CREAM : RED).toArray(col, k * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

const enamel = () =>
  attach(
    new THREE.MeshPhysicalMaterial({
      roughness: 0.45,
      vertexColors: true,
      clearcoat: 0.4,
      clearcoatRoughness: 0.3,
      transparent: true,
    }),
    { key: 'enamel' },
  );

export class Posts {
  readonly group = new THREE.Group();
  private readonly geo = shape();
  private readonly ball = ball();

  constructor(hole: Hole) {
    for (const [x, z] of hole.json.posts ?? []) {
      const post = new THREE.Group();
      const paint = enamel();
      post.position.set(x, hole.ground.height(x, z), z);
      for (const geo of [this.geo, this.ball]) {
        const m = new THREE.Mesh(geo, paint);
        m.castShadow = m.receiveShadow = true;
        post.add(m);
      }
      post.children[1]!.position.y = POST.height;
      this.group.add(post);
    }
  }

  /**
   * Thinner than a pixel from the tee: drawn wider from afar. `view`: metres to a CSS pixel, one metre away. A good
   * drive ends beside the post it was aimed at, and the lens right behind it: there the post makes way.
   */
  update(eye: THREE.Vector3, view: number): void {
    for (const post of this.group.children) {
      const [pole, top] = post.children as [THREE.Object3D, THREE.Object3D];
      const far = eye.distanceTo(post.position);
      const half = (view * far) / 2;
      const there = THREE.MathUtils.smoothstep(far, ...CLEAR);
      ((pole as THREE.Mesh).material as THREE.Material).opacity = there;
      post.visible = there > 0;
      const wide = THREE.MathUtils.clamp((LEAST * half) / POST.radius, 1, MOST);
      pole.scale.set(wide, 1, wide);
      top.scale.setScalar(THREE.MathUtils.clamp((BALL.least * half) / BALL.radius, 1, BALL.most));
    }
  }

  dispose(): void {
    this.geo.dispose();
    this.ball.dispose();
    for (const post of this.group.children)
      ((post.children[0] as THREE.Mesh).material as THREE.Material).dispose();
  }
}
