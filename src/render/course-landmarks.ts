/** Landmarks of a hole: cones with a picture of their own, pinnacles and pillars of rock, a viaduct, walls along a road and its lines. */
import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';
import type { Landmark } from '../course/types.ts';
import { boulders } from './boulders.ts';
import { material, part } from './course-parts.ts';
import { concrete, pinnacle, rock } from './course-stone.ts';
import { roadPaint } from './course-road.ts';
import { casts, guardWall, viaduct } from './course-viaduct.ts';
import { loadModel } from './models.ts';
import { attach } from './shared.ts';
import type { World } from './types.ts';

/** Radius and height the pinnacles were modelled in, tools/blender/stone.py. */
const SPIRE = { radius: 4, height: 14 } as const;
/** Height of the pillar's tip in its model. */
const PILLAR = 3.9;
/** Breccia of Tower Fall takes the buff of the walls it stands on; the travertine of the pillar is paler. */
const TONE = {
  spire: [0.7, 0.6, 0.42],
  pinnacle: [0.56, 0.5, 0.42],
  pillar: [0.92, 0.88, 0.8],
  boulder: [0.44, 0.42, 0.38],
} as const;
const BUILT = new Set(['viaduct', 'guardwall']);
/** Where the pillar stands on its foot of concrete, in its model, and how far down it is stained. */
const FOOT = { top: 0.45, stained: 2.5 } as const;

/** Rain has carried dust off the rock down its foot for a hundred years: the two end in one colour, not in an edge. */
function stainFoot(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const [p, c] = [g.getAttribute('position'), g.getAttribute('color')];
  for (let i = 0; i < p.count; i++) {
    const below = FOOT.top - p.getY(i);
    if (below < 0) continue;
    const k = 1 - 0.6 * Math.min(below / FOOT.stained, 1);
    c.setXYZ(i, c.getX(i) * (1 + 0.12 * k), c.getY(i) * (1 - 0.08 * k), c.getZ(i) * (1 - 0.24 * k));
  }
  return g;
}

const isRock = (k: Landmark) => k.model.startsWith('spire') || k.model === 'pillar';

export async function placeLandmarks(
  hole: Hole,
  w: World,
): Promise<{ group: THREE.Group; dispose(): void } | null> {
  const all = hole.json.landmarks ?? [];
  const loose = boulders(hole, w.quality.tier !== 'low');
  const paint = roadPaint(hole);
  if (!all.length && !loose && !paint) return null;
  const rocks = all.filter(isRock);
  const cones = all.filter((k) => !isRock(k) && !BUILT.has(k.model));
  const built = all.filter((k) => BUILT.has(k.model) && k.line);
  const [stone, landmarks] = await Promise.all([
    rocks.length ? loadModel('stone') : null,
    cones.length ? loadModel('landmarks') : null,
  ]);
  const group = new THREE.Group();
  const owned: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(t: T): T => (owned.push(t), t);
  const add = (m: THREE.Mesh) => {
    m.castShadow = m.receiveShadow = true;
    own(m.geometry);
    group.add(m);
  };

  if (paint) {
    paint.receiveShadow = true;
    own(paint.geometry);
    own(paint.material as THREE.Material);
    group.add(paint);
  }
  if (loose) add(new THREE.Mesh(loose, own(rock(w.detail, TONE.boulder))));
  if (landmarks)
    for (const k of cones) {
      const m = own(attach(material(landmarks, k.model), { key: 'sheet' }));
      for (const t of [m.map, m.normalMap]) if (t) t.anisotropy = w.quality.anisotropy;
      const src = landmarks.scene.getObjectByName(k.model) as THREE.Mesh;
      const mesh = new THREE.Mesh(src.geometry.clone(), m);
      mesh.applyMatrix4(src.matrixWorld);
      mesh.position.add(new THREE.Vector3(k.at[0], hole.ground.height(...k.at), k.at[1]));
      mesh.rotation.y = (-(k.yaw ?? 0) * Math.PI) / 180;
      add(mesh);
    }

  if (stone) {
    const sheets = w.land?.rock;
    const mats = {
      spire: own(
        sheets
          ? pinnacle(sheets, Math.max(sheets.names.indexOf('breccia'), 0), TONE.pinnacle)
          : rock(w.detail, TONE.spire),
      ),
      pillar: own(rock(w.detail, TONE.pillar)),
    };
    for (const k of rocks) {
      const mesh =
        k.model === 'pillar'
          ? new THREE.Mesh(stainFoot(part(stone, k.model)), mats.pillar)
          : new THREE.Mesh(part(stone, k.model), mats.spire);
      mesh.position.set(k.at[0], hole.ground.height(...k.at), k.at[1]);
      mesh.rotation.y = (-(k.yaw ?? 0) * Math.PI) / 180;
      // The pillar keeps its size: its foot of concrete goes down as far as the slope asks.
      if (k.model === 'pillar') mesh.position.y += k.height - PILLAR;
      else mesh.scale.set(k.radius / SPIRE.radius, k.height / SPIRE.height, k.radius / SPIRE.radius);
      add(mesh);
    }
  }

  if (built.length) {
    const [x, z] = built[0]!.line![0]!;
    const b = casts(new THREE.Vector3(x, hole.ground.height(x, z), z));
    built.forEach((k, i) =>
      k.model === 'viaduct'
        ? viaduct(k, hole.ground, b)
        : guardWall(k, hole.ground, b.rubble, i + hole.json.number),
    );
    const mats = {
      plain: () => concrete(false),
      boards: () => concrete(true),
      paint: () =>
        attach(new THREE.MeshStandardMaterial({ roughness: 0.6, vertexColors: true }), { key: 'enamel2' }),
      rubble: () => rock(w.detail, [0.42, 0.37, 0.29]),
    };
    for (const n of Object.keys(mats) as (keyof typeof mats)[])
      if (!b[n].empty) add(b[n].mesh(own(mats[n]())));
  }
  return { group, dispose: () => owned.forEach((o) => o.dispose()) };
}
