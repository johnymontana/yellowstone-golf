import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';
import { Surface } from '../course/surfaces.ts';
import { hash, rng, type Rng } from '../game/random.ts';
import type { Quality } from './quality.ts';
import type { RockSheets } from './rock-sheets.ts';
import { LOOKS, rockOver } from './rock.ts';
import { attach } from './shared.ts';

/**
 * Blocks that have broken out of the rock and lie on its ledges and on the slopes below. A picture of stones on a slope
 * is flat against the sky and at the foot of a wall; these stand out of it. The ball does not know them, so they lie only
 * where nobody plays from: on steep ground, away from everything mown.
 */

/** Metres a side of the squares that are left out together when the camera looks past them. */
const TILE = 256;
/** Metres between two places where a block may lie. */
const STEP = 5;
/** Metres from mown turf, tees and sand within which none lies. The masks know of 8 m. */
const CLEAR = 7.8;

export interface Block {
  x: number;
  z: number;
  /** Metres across. */
  size: number;
  /** Number of the polygon in the hole's `rock`. */
  rock: number;
  column: boolean;
}

/** Where the blocks of a hole lie: the same ones every time. `most`: how many at most. */
export function blocks(hole: Hole, most: number): Block[] {
  const rock = hole.json.rock ?? [];
  const r = rng(hash(`talus:${hole.json.id}`));
  const half = hole.n / 2;
  const places = [...Object.values(hole.json.tees).map((t) => t.at), ...hole.json.pins];
  const out: (Block & { rank: number })[] = [];
  for (let z = -half + STEP; z < half - STEP; z += STEP)
    for (let x = -half + STEP; x < half - STEP; x += STEP) {
      const px = x + r() * STEP;
      const pz = z + r() * STEP;
      const [chance, size, rank] = [r(), r(), r()];
      const [y, gx, gz] = hole.ground.sample(px, pz);
      const slope = Math.hypot(gx, gz);
      // On less than 25 degrees a ball may stop. From 35 on fewer and fewer blocks hold, and from 48 none does.
      if (slope < 0.47 || slope > 0.7 + 0.4 * r()) continue;
      const s = hole.natural(px, pz);
      if (s === Surface.water || s === Surface.hotwater || s === Surface.boardwalk || s === Surface.paved)
        continue;
      // They come from a wall above, and lie thickest at its foot.
      const above = hole.ground.height(px + (gx / slope) * 14, pz + (gz / slope) * 14) - y - slope * 6;
      if (chance > 0.06 + 0.05 * Math.max(0, Math.min(above, 9))) continue;
      if (
        Math.max(...(['fairway', 'green', 'tee', 'sand'] as const).map((m) => hole.distance(m, px, pz))) >
        -CLEAR
      )
        continue;
      const id = rockOver(rock, px, y, pz);
      if (id < 0) continue;
      const kind = rock[id]!.kind;
      const near = places.reduce((a, p) => Math.min(a, Math.hypot(p[0] - px, p[1] - pz)), Infinity);
      // Many small ones and now and then one as large as a car. Where people stand, none that hides the view.
      const wide = 0.35 + 0.5 * size + (kind === 'scree' ? 0.9 : 2.6) * size ** 5;
      out.push({
        x: px,
        z: pz,
        size: near < 60 ? Math.min(wide, 0.8) : wide,
        rock: id,
        column: kind === 'basalt',
        // Where there may be fewer, the large ones stay, which are seen from afar, and those close to a tee or a green.
        rank: rank - size ** 4 - Math.max(0, 1 - near / 160),
      });
    }
  return out.sort((a, b) => a.rank - b.rank).slice(0, most);
}

/** A stone broken along a few planes: flat faces, each with its own piece of the grain. */
function stone(r: Rng, fine: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, fine);
  const p = g.getAttribute('position');
  const v = new THREE.Vector3();
  const cuts = Array.from({ length: 11 }, () => {
    const n = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
    return { n, d: 0.5 + 0.3 * r() };
  });
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    for (const c of cuts) {
      const over = v.dot(c.n) - c.d;
      if (over > 0) v.addScaledVector(c.n, -over);
    }
    p.setXYZ(i, v.x * 0.62, v.y * 0.5, v.z * 0.56);
  }
  return faced(g);
}

/** A piece of a basalt column, lying down. */
function drum(r: Rng): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.3, 0.32, 1.1 + 0.5 * r(), 6, 1);
  const p = g.getAttribute('position');
  // Ends break off slanting.
  for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + p.getX(i) * 0.4 * (r() > 0.5 ? 1 : 0.6));
  g.rotateZ(Math.PI / 2);
  return faced(g.toNonIndexed());
}

/** Normals of the faces, a little rounded at their edges as weather does it, and texture laid on each face from its front. */
function faced(g: THREE.BufferGeometry): THREE.BufferGeometry {
  g.computeVertexNormals();
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const uv = g.getAttribute('uv');
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i))];
    if (y > x && y > z) uv.setXY(i, p.getX(i), p.getZ(i));
    else if (x > z) uv.setXY(i, p.getZ(i), p.getY(i));
    else uv.setXY(i, p.getX(i), p.getY(i));
    v.fromBufferAttribute(p, i).normalize();
    n.setXYZ(i, n.getX(i) + 0.5 * v.x, n.getY(i) + 0.5 * v.y, n.getZ(i) + 0.5 * v.z);
  }
  g.normalizeNormals();
  return g;
}

/** They are of the rock above them: its sheet once more, a few metres wide. */
function material(sheets: RockSheets): THREE.MeshStandardMaterial {
  const layer = Math.max(
    sheets.names.findIndex((n) => n !== 'columns'),
    0,
  );
  return attach(new THREE.MeshStandardMaterial({ roughness: 0.95 }), {
    key: 'talus',
    patch: (s) => {
      s.uniforms.uWall = { value: sheets.walls };
      s.uniforms.uLayer = { value: layer };
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vFace;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           float across = length(instanceMatrix[0].xyz);
           vFace = vec3(uv * across / 3.4 + instanceMatrix[3].xz, position.y);`,
        );
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nprecision highp sampler2DArray;\nuniform sampler2DArray uWall;\nuniform float uLayer;\nvarying vec3 vFace;',
        )
        .replace(
          '#include <map_fragment>',
          `// Dust and shade gather at its foot.
           diffuseColor.rgb *= texture(uWall, vec3(vFace.xy, uLayer)).rgb * 2.0 * smoothstep(-0.55, 0.15, vFace.z);`,
        );
    },
  });
}

export class Talus {
  readonly group = new THREE.Group();
  private readonly material: THREE.MeshStandardMaterial;
  private readonly shapes: THREE.BufferGeometry[];

  constructor(hole: Hole, sheets: RockSheets, q: Quality) {
    const r = rng(hash(`stones:${hole.json.id}`));
    this.material = material(sheets);
    const fine = q.tier === 'high' ? 2 : 1;
    this.shapes = [stone(r, fine), stone(r, fine), drum(r)];
    const rock = hole.json.rock ?? [];
    const piles = new Map<string, Block[]>();
    for (const b of blocks(hole, q.talus)) {
      // Two shapes of stone, turned every way: one for every other square.
      const [i, j] = [Math.floor(b.x / TILE), Math.floor(b.z / TILE)];
      const key = `${i},${j},${b.column ? 2 : (i + j) & 1}`;
      piles.set(key, [...(piles.get(key) ?? []), b]);
    }
    const o = new THREE.Object3D();
    const up = new THREE.Vector3(0, 1, 0);
    const lean = new THREE.Vector3();
    const turn = new THREE.Quaternion();
    const c = new THREE.Color();
    for (const [key, list] of piles) {
      const m = new THREE.InstancedMesh(this.shapes[Number(key.split(',')[2])], this.material, list.length);
      list.forEach((b, k) => {
        const [y, gx, gz] = hole.ground.sample(b.x, b.z);
        o.position.set(b.x, y + b.size * 0.08, b.z);
        // Half the way between upright and flat on the slope.
        lean.set(-gx * 0.6, 1, -gz * 0.6).normalize();
        o.quaternion.setFromUnitVectors(up, lean).multiply(turn.setFromAxisAngle(up, r() * Math.PI * 2));
        o.scale.set(b.size, b.size * (0.75 + 0.5 * r()), b.size * (0.8 + 0.4 * r()));
        if (b.column) o.scale.setScalar(Math.max(b.size, 0.8));
        o.updateMatrix();
        m.setMatrixAt(k, o.matrix);
        const def = rock[b.rock]!;
        const tone = LOOKS[def.kind].tones[Math.floor(r() * 4)]!;
        const light = 0.75 + 0.45 * r();
        c.setRGB(...(tone.map((v, e) => v * light * (def.tint?.[e] ?? 1)) as [number, number, number]));
        m.setColorAt(k, c);
      });
      m.computeBoundingSphere();
      this.group.add(m);
    }
  }

  dispose(): void {
    for (const m of this.group.children) (m as THREE.InstancedMesh).dispose();
    this.shapes.forEach((g) => g.dispose());
    this.material.dispose();
  }
}
