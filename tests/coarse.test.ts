import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Builder } from '../src/render/course-parts.ts';
import { coarse } from '../src/render/course-coarse.ts';

/** Two benches: one beside the tee, one 300 m on. */
const seats = () => {
  const b = new Builder(new THREE.Vector3(0, 10, 0));
  for (const x of [2, 300]) b.beam([x, 10, 0], [x + 2.4, 10, 0], 0.19, 0.045, 2);
  return b.mesh(new THREE.MeshBasicMaterial());
};
const triangles = (g: THREE.BufferGeometry, from: number) => {
  const [p, i] = [g.getAttribute('position'), g.getIndex()!];
  let n = 0;
  for (let k = 0; k < i.count; k += 3) if (p.getX(i.getX(k)) >= from) n++;
  return n;
};

describe('coarse buildings for a phone', () => {
  it('keeps all that stands near and drops what would be smaller than a pixel far away', () => {
    const m = seats();
    const g = coarse(m.geometry, m.matrixWorld, [{ x: 0, z: 0 }]);
    expect(triangles(m.geometry, 0)).toBe(24);
    expect(triangles(g, 0) - triangles(g, 200)).toBe(12);
    // The seat itself is still there, its end grain and its edges are not.
    expect(triangles(g, 200)).toBe(4);
  });

  it('measures in the world, not in the units of the model', () => {
    const m = seats();
    const at = m.matrixWorld.clone().scale(new THREE.Vector3(0.01, 0.01, 0.01));
    expect(coarse(m.geometry, at, [{ x: 0, z: 400 }]).getIndex()!.count).toBe(0);
  });
});
