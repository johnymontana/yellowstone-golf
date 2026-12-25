/**
 * The herds. Bodies are drawn in one call per kind and level of detail; every animal's pose is worked out here
 * each frame (wildlife-motion.ts) and handed to the GPU as one row of a texture, so forty cost little more than one.
 */
import * as THREE from 'three';
import type { XZ } from '../course/types.ts';
import type { HerdState } from '../graph/types.ts';
import type { Tier } from './quality.ts';
import type { WildlifeActor } from './types.ts';
import {
  animalDepth,
  animalMaterial,
  loadLooks,
  Pack,
  ROW,
  type CoatUniforms,
  type Look,
} from './wildlife-body.ts';
import { coatTexture } from './wildlife-coat.ts';
import { HerdShade, silhouette, Underfoot } from './wildlife-ground.ts';
import { Herd, site, SPECIES, type Site } from './wildlife-herd.ts';
import { reseed } from './wildlife-motion.ts';
import { shared } from './shared.ts';
import type { World } from './world.ts';

interface Plan {
  /** Share of the hair on the near and middle level. */
  hair: [number, number];
  /** Height on screen in pixels from which the near and the middle level are used, and how many near ones at most. */
  near: number;
  mid: number;
  most: number;
  coat: number;
  /** Width of a herd's shadow picture, its samples, and frames between two of them. */
  shade: number;
  samples: number;
  every: number;
}
const PLAN: Record<Tier, Plan> = {
  low: { hair: [0.35, 0.1], near: 150, mid: 44, most: 3, coat: 256, shade: 512, samples: 0, every: 3 },
  medium: { hair: [0.7, 0.17], near: 110, mid: 34, most: 8, coat: 512, shade: 1024, samples: 0, every: 2 },
  high: { hair: [1, 0.24], near: 84, mid: 26, most: 16, coat: 512, shade: 2048, samples: 4, every: 1 },
};
/** Seen from further away than this an animal is not drawn. */
const GONE = 1600;

/** Coats differ within a herd. rgb factors at the ends of two scales: brightness and warmth. */
const COATS: Record<string, { light: [number, number]; warm: [number, number, number] }> = {
  bison: { light: [0.78, 1.22], warm: [1.1, 1.0, 0.86] },
  elk: { light: [0.86, 1.14], warm: [1.07, 1.0, 0.9] },
  pronghorn: { light: [0.9, 1.1], warm: [1.05, 1.0, 0.94] },
  bighorn: { light: [0.86, 1.12], warm: [1.05, 1.0, 0.93] },
};

interface Member {
  herd: Herd;
  /** First row of this herd in the pose texture. */
  slot: number;
  looks: Look[];
  packs: Pack[][];
  scene: THREE.Scene;
  outlines: Pack[];
  shade: HerdShade;
  /** Level drawn last, plus one. */
  level: Uint8Array;
  /** In view this frame. */
  fresh: Uint8Array;
}

export interface Herds extends WildlifeActor {
  /** The herds as they stand now, for tests and the viewer. */
  readonly herds: readonly Herd[];
}

export async function create(w: World): Promise<Herds> {
  const plan = PLAN[w.quality.tier];
  const hole = w.hole!;
  const land: Site = site(hole);
  const group = new THREE.Group();
  group.name = 'wildlife';
  const pose = new THREE.DataTexture(new Float32Array(ROW * 4), ROW, 1, THREE.RGBAFormat, THREE.FloatType);
  const u: CoatUniforms = {
    uPose: { value: pose },
    uCoat: { value: coatTexture(plan.coat, Math.min(4, w.quality.anisotropy)) },
  };
  const material = animalMaterial(u);
  const depth = animalDepth(u);
  const outline = silhouette(u);
  const looks = new Map<string, Promise<Look[]>>();
  let members: Member[] = [];
  let packs: Pack[] = [];
  let feet: Underfoot | null = null;
  let frame = 0;
  let gone = false;
  /** The herds asked for last, while their models load. */
  let asked: HerdState[] = [];
  const later: (() => void)[] = [];

  const look = (species: string) => {
    let p = looks.get(species);
    if (!p) {
      p = loadLooks(
        species,
        SPECIES[species]!.kinds.map((k) => k.name),
        plan.hair,
      );
      // A model that will not load leaves its herd out; the round goes on.
      p = p.catch((e: unknown) => (console.warn(`No ${species}:`, e), []));
      looks.set(species, p);
    }
    return p;
  };

  const drop = (m: Member) => {
    group.remove(m.shade.mesh);
    m.shade.dispose();
    for (const p of m.outlines) p.mesh.geometry.dispose();
  };

  /** Rows of the pose texture and draw calls for the herds there are now. */
  const lay = () => {
    for (const p of packs) {
      group.remove(p.mesh);
      p.mesh.geometry.dispose();
    }
    packs = [];
    const total = members.reduce((n, m) => n + m.herd.animals.length, 0);
    u.uPose.value.dispose();
    const t = new THREE.DataTexture(
      new Float32Array(ROW * 4 * Math.max(1, total)),
      ROW,
      Math.max(1, total),
      THREE.RGBAFormat,
      THREE.FloatType,
    );
    t.minFilter = t.magFilter = THREE.NearestFilter;
    t.needsUpdate = true;
    u.uPose.value = t;
    const px = t.image.data as Float32Array;
    const shared2 = new Map<string, Pack[][]>();
    let slot = 0;
    for (const m of members) {
      m.slot = slot;
      const s = m.herd.species;
      let p = shared2.get(s);
      if (!p) {
        const most = members
          .filter((x) => x.herd.species === s)
          .reduce((n, x) => n + x.herd.animals.length, 0);
        p = m.looks.map((l) =>
          l.lod.map((g, i) => {
            const k = new Pack(g, material, most);
            k.mesh.castShadow = true;
            k.mesh.receiveShadow = i < 2;
            k.mesh.customDepthMaterial = depth;
            k.mesh.renderOrder = 6;
            group.add(k.mesh);
            packs.push(k);
            return k;
          }),
        );
        shared2.set(s, p);
      }
      m.packs = p;
      const c = COATS[s]!;
      for (const a of m.herd.animals) {
        const o = slot * ROW * 4 + (ROW - 1) * 4;
        const b = c.light[0] + (c.light[1] - c.light[0]) * a.shade;
        for (let i = 0; i < 3; i++) px[o + i] = Math.sqrt(b * (1 + (c.warm[i]! - 1) * (a.warm * 2 - 1)));
        px[o + 3] = a.warm;
        slot++;
      }
      m.scene.clear();
      for (const q of m.outlines) q.mesh.geometry.dispose();
      m.outlines = m.looks.map((l) => new Pack(l.lod[2]!, outline, m.herd.animals.length));
      m.herd.animals.forEach((a, i) => m.outlines[a.kind]!.push(m.slot + i));
      for (const q of m.outlines) {
        q.flush();
        m.scene.add(q.mesh);
      }
    }
    if (feet) {
      group.remove(feet.mesh);
      feet.dispose();
    }
    feet = new Underfoot(Math.max(1, total));
    group.add(feet.mesh);
  };

  const settle = async (herds: HerdState[]) => {
    const mine = herds.filter((h) => SPECIES[h.species] && (h.hole === null || h.hole === hole.json.id));
    await Promise.all(mine.map((h) => look(h.species)));
    if (gone || asked !== herds) return;
    const keep: Member[] = [];
    let changed = false;
    for (const h of mine) {
      const old = members.find((m) => m.herd.id === h.id && m.herd.species === h.species);
      if (old) {
        keep.push(old);
        // Known here already: it walks to its new ground, unless it is on the way there.
        const d = Math.hypot(old.herd.at[0] - h.at[0], old.herd.at[1] - h.at[1]);
        old.herd.radius = h.radius;
        if (d > 3) old.herd.move(h.at, null);
        continue;
      }
      changed = true;
      reseed(h.id.length * 7919 + Math.round(h.at[0] * 31 + h.at[1] * 17));
      const l = await look(h.species);
      if (!l.length) continue;
      const herd = new Herd(
        h.id,
        h.species,
        h.count,
        h.at,
        h.radius,
        l.map((k) => k.rig),
        land,
      );
      const shade = new HerdShade(plan.shade, plan.samples, land.y);
      group.add(shade.mesh);
      keep.push({
        herd,
        slot: 0,
        looks: l,
        packs: [],
        scene: new THREE.Scene(),
        outlines: [],
        shade,
        level: new Uint8Array(herd.animals.length),
        fresh: new Uint8Array(herd.animals.length),
      });
    }
    // While the shaders of those that leave are still there.
    void w.prepare(actor);
    for (const m of members) {
      if (keep.includes(m)) continue;
      drop(m);
      changed = true;
    }
    members = keep;
    if (changed) lay();
    for (const f of later.splice(0)) f();
  };

  const frustum = new THREE.Frustum();
  const view = new THREE.Matrix4();
  const ball = new THREE.Sphere();
  interface Seen {
    m: Member;
    i: number;
    px: number;
  }
  const seen: Seen[] = [];

  const actor: Herds = {
    object: group,
    get apart() {
      return members.map((m) => m.scene);
    },
    get herds() {
      return members.map((m) => m.herd);
    },
    setHerds(h) {
      asked = h;
      void settle(h);
    },
    startle(id: string, from: XZ, to: XZ) {
      const go = () => members.find((m) => m.herd.id === id)?.herd.move(to, from);
      // Before the models are in there is nobody to startle.
      if (members.some((m) => m.herd.id === id)) go();
      else later.push(go);
    },
    update(dt: number) {
      if (!members.length || !feet) return;
      frame++;
      const cam = w.camera;
      view.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      frustum.setFromProjectionMatrix(view);
      const scale = w.renderer.domElement.height / (2 * Math.tan((cam.fov * Math.PI) / 360));
      for (const p of packs) p.clear();
      feet.clear();
      seen.length = 0;
      const data = u.uPose.value.image as { data: Float32Array };
      const sun = shared.uSunDir.value;
      for (const m of members) {
        m.herd.update(dt);
        let x0 = Infinity;
        let x1 = -Infinity;
        let z0 = Infinity;
        let z1 = -Infinity;
        let inView = false;
        const tall = m.looks[0]!.height;
        m.fresh.fill(0);
        m.herd.animals.forEach((a, i) => {
          const b = a.body;
          x0 = Math.min(x0, b.x);
          x1 = Math.max(x1, b.x);
          z0 = Math.min(z0, b.z);
          z1 = Math.max(z1, b.z);
          const h = m.looks[a.kind]!.height * b.size;
          ball.center.set(b.x, b.y + h * 0.5, b.z);
          const d = ball.center.distanceTo(cam.position);
          // Behind the player it may still throw a shadow into the picture.
          ball.radius = h * (d < w.quality.shadowRadius * 1.5 ? 1.2 + 1 / Math.max(sun.y, 0.12) : 1.5);
          if (d > GONE || !frustum.intersectsSphere(ball)) return;
          inView = true;
          const px = (h * scale) / d;
          m.fresh[i] = 1;
          // Far ones are posed every other frame.
          if (px > 40 || (frame + i) % 2 === 0 || frame < 4)
            b.pose(data.data, (m.slot + i) * ROW * 4, land.y);
          seen.push({ m, i, px });
          const [, gx, gz] = hole.ground.sample(b.x, b.z);
          const lie = b.lie;
          feet!.push(
            b.x + Math.cos(b.psi) * h * 0.05,
            b.y,
            b.z - Math.sin(b.psi) * h * 0.05,
            b.psi,
            h * 1.02,
            h * (0.42 + lie * 0.1),
            gx,
            gz,
          );
        });
        m.shade.mesh.visible = inView;
        // Those out of view are still in the shadow picture.
        if (inView)
          m.herd.animals.forEach(
            (a, i) =>
              !m.fresh[i] && (frame + i) % 4 === 0 && a.body.pose(data.data, (m.slot + i) * ROW * 4, land.y),
          );
        if (inView && (frame % plan.every === 0 || frame < 4)) {
          const cx = (x0 + x1) / 2;
          const cz = (z0 + z1) / 2;
          due.push({ m, x: cx, z: cz, reach: Math.hypot(x1 - x0, z1 - z0) / 2 + tall, tall });
        }
      }
      u.uPose.value.needsUpdate = true;
      seen.sort((a, b) => b.px - a.px);
      let near = 0;
      for (const s of seen) {
        const a = s.m.herd.animals[s.i]!;
        const p = s.m.packs[a.kind]!;
        // A little slack, so an animal at the limit does not flicker between two levels.
        const slack = s.m.level[s.i]!;
        const l =
          s.px > plan.near * (slack === 1 ? 0.88 : 1) && near < plan.most
            ? 0
            : s.px > plan.mid * (slack === 2 || slack === 1 ? 0.88 : 1)
              ? 1
              : 2;
        if (l === 0) near++;
        s.m.level[s.i] = l + 1;
        p[l]!.push(s.m.slot + s.i);
      }
      for (const p of packs) p.flush();
      feet.flush();
      for (const d of due) d.m.shade.update(w.renderer, d.m.scene, d.x, d.z, d.reach, d.tall);
      due.length = 0;
    },
    dispose() {
      gone = true;
      for (const m of members) drop(m);
      for (const p of packs) p.mesh.geometry.dispose();
      feet?.dispose();
      void Promise.all(looks.values()).then((all) => {
        for (const l of all.flat()) for (const g of l.lod) g.dispose();
      });
      material.dispose();
      depth.dispose();
      outline.dispose();
      u.uPose.value.dispose();
      u.uCoat.value.dispose();
      members = [];
      packs = [];
    },
  };
  const due: { m: Member; x: number; z: number; reach: number; tall: number }[] = [];

  // The hole's usual herds stand there at once; the game sends the real ones when the graph has spoken.
  const usual = (hole.json.wildlife ?? []).map((h, i): HerdState => ({
    id: `${hole.json.id}/${h.species}-${i}`,
    species: h.species,
    name: h.species,
    count: h.count,
    hole: hole.json.id,
    at: h.at,
    radius: h.radius,
    keep: 23,
    moved: null,
  }));
  asked = usual;
  await settle(usual);
  return actor;
}
