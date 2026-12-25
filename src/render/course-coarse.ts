/**
 * A village has a hundred thousand sills, end grains and feet of benches that are smaller than a pixel from anywhere on the
 * hole. A phone on the lowest level leaves them out.
 */
import * as THREE from 'three';

/** Radians to a pixel of an upright phone at the pixel ratio of the lowest level. */
const PIXEL = 0.00077;
/** A triangle has to cover this many pixels, seen square on from the nearest place of play. */
const LEAST = 2;

/** The same shape without what is too small to be seen. `at` brings it into the world, `play` are places along the hole. */
export function coarse(
  g: THREE.BufferGeometry,
  at: THREE.Matrix4,
  play: readonly { x: number; z: number }[],
): THREE.BufferGeometry {
  const from = g.getAttribute('position');
  const index = g.getIndex();
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const kept: number[] = [];
  const n = index?.count ?? from.count;
  for (let t = 0; t < n; t += 3) {
    const ids = [t, t + 1, t + 2].map((k) => (index ? index.getX(k) : k));
    [a, b, c].forEach((v, k) => v.fromBufferAttribute(from, ids[k]!).applyMatrix4(at));
    let far = Infinity;
    for (const s of play) far = Math.min(far, (s.x - a.x) ** 2 + (s.z - a.z) ** 2);
    if (b.sub(a).cross(c.sub(a)).length() / 2 >= LEAST * PIXEL ** 2 * far) kept.push(...ids);
  }
  const out = new THREE.BufferGeometry();
  for (const [name, values] of Object.entries(g.attributes)) out.setAttribute(name, values);
  return out.setIndex(kept);
}
