import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Hole } from '../src/course/hole.ts';
import { along } from '../src/course/hole.ts';
import { Surface } from '../src/course/surfaces.ts';
import type { ClubId, ShotType, V3 } from '../src/physics/types.ts';
import { Golfer } from '../src/render/golfer.ts';
import type { World } from '../src/render/world.ts';

const BALL = 0.02135;

/** A packed model without its pictures, which need a browser. */
async function load(name: string): Promise<GLTF> {
  const b = readFileSync(new URL(`../public/models/${name}.glb`, import.meta.url));
  const n = b.readUInt32LE(12);
  const j = JSON.parse(b.subarray(20, 20 + n).toString());
  for (const k of ['images', 'textures', 'samplers']) delete j[k];
  j.materials = [{}];
  for (const m of j.meshes) for (const p of m.primitives) p.material = 0;
  for (const k of ['extensionsUsed', 'extensionsRequired'])
    j[k] = (j[k] as string[] | undefined)?.filter((e) => !e.includes('texture'));
  const text = Buffer.from(JSON.stringify(j));
  const pad = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
  const head = Buffer.alloc(20);
  const rest = b.subarray(20 + n);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + pad.length + rest.length, 8);
  head.writeUInt32LE(pad.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  const all = Buffer.concat([head, pad, rest]);
  return new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(all.buffer.slice(all.byteOffset, all.byteOffset + all.length), '');
}

type Land = (x: number, z: number) => number;
const LANDS: Record<string, Land> = {
  flat: () => 2200,
  'ball above the feet': (x) => 2200 + x * 0.17,
  'ball below the feet': (x) => 2200 - x * 0.17,
  uphill: (_, z) => 2200 - z * 0.17,
  rough: (x, z) => 2200 + 0.03 * Math.sin(x * 5) * Math.cos(z * 6),
};

function world(height: Land, surface: number = Surface.fairway): World {
  const hole = {
    json: { tees: { white: { at: [0, 0] } }, path: [[0, -100]], pins: [[0, -200, 0]] },
    ground: { height },
    surfaceAt: () => surface,
  } as unknown as Hole;
  return {
    hole,
    camera: { position: new THREE.Vector3(0, 2201.5, 9) },
    focus: new THREE.Vector3(),
    quality: { tier: 'high' },
  } as unknown as World;
}

let clubs: GLTF;
const people: Partial<Record<'a' | 'b' | 'a-lo' | 'b-lo', GLTF>> = {};
beforeAll(async () => {
  clubs = await load('clubs');
  for (const who of ['a', 'b', 'a-lo', 'b-lo'] as const) people[who] = await load(`golfer-${who}`);
});

const at = (o: THREE.Object3D): THREE.Vector3 => o.getWorldPosition(new THREE.Vector3());
const make = (w: World, who: 'a' | 'b' = 'a'): Golfer => new Golfer(w, { figure: people[who]!, clubs });

/** Play a stroke; `each` runs after every update. Returns seconds until impact. */
function play(
  g: Golfer,
  w: World,
  k: number,
  power: number,
  each?: (hit: boolean) => void,
  after = 0,
): number {
  for (let i = 0; i <= 12; i++) {
    g.backswing((k * i) / 12);
    g.update(1 / 60, w);
    each?.(false);
  }
  let hits = 0;
  let time = 0;
  g.strike(power, () => hits++);
  while (!hits && time < 3) {
    g.update(1 / 60, w);
    time += 1 / 60;
    each?.(hits > 0);
  }
  expect(hits).toBe(1);
  for (let t = 0; t < after; t += 1 / 60) {
    g.update(1 / 60, w);
    each?.(false);
  }
  expect(hits).toBe(1);
  return time;
}

const SHOTS: [ClubId, ShotType][] = [
  ['dr', 'full'],
  ['3w', 'full'],
  ['4h', 'full'],
  ['5i', 'full'],
  ['7i', 'full'],
  ['9i', 'knockdown'],
  ['3w', 'stinger'],
  ['pw', 'full'],
  ['lw', 'full'],
  ['sw', 'pitch'],
  ['gw', 'chip'],
  ['lw', 'flop'],
  ['sw', 'splash'],
  ['pt', 'putt'],
];

describe('golfer', () => {
  it('ships small figures with one skin each', () => {
    for (const [who, most] of [
      ['a', 14000],
      ['b', 14000],
      ['a-lo', 5600],
      ['b-lo', 5600],
    ] as const) {
      let tris = 0;
      people[who]!.scene.traverse((o) => {
        const m = o as THREE.SkinnedMesh;
        if (m.isSkinnedMesh) tris += m.geometry.index!.count / 3;
      });
      expect(tris).toBeGreaterThan(3500);
      expect(tris).toBeLessThan(most);
    }
  });

  for (const who of ['a', 'b'] as const) {
    for (const [land, height] of Object.entries(LANDS)) {
      it(`${who} meets the ball with every club: ${land}`, () => {
        const w = world(height);
        const g = make(w, who);
        const face = new THREE.Vector3();
        for (const [club, type] of SHOTS) {
          for (const lefty of [false, true]) {
            g.lefty = lefty;
            const ball: V3 = [3, height(3, -7), -7];
            g.address(ball, 40, club, type);
            const centre = new THREE.Vector3(ball[0], ball[1] + BALL, ball[2]);
            const feet = [new THREE.Vector3(), new THREE.Vector3()];
            let worst = 0;
            let slip = 0;
            // Changing clubs takes a few steps.
            for (let i = 0; i < 90; i++) g.update(1 / 60, w);
            g.object.updateMatrixWorld(true);
            feet[0]!.copy(at(g.bones.ball_l!));
            feet[1]!.copy(at(g.bones.ball_r!));
            play(g, w, 1, 1, (hit) => {
              g.face(face);
              if (hit) worst = face.distanceTo(centre);
              slip = Math.max(slip, at(g.bones.ball_l!).distanceTo(feet[0]!));
              for (const n of ['hand_l', 'hand_r', 'head'])
                expect(Number.isFinite(g.bones[n]!.position.x)).toBe(true);
            });
            expect(worst, `${club} ${type} lefty ${lefty}`).toBeLessThan(0.02);
            expect(slip, `${club} ${type} lead foot`).toBeLessThan(0.004);
          }
        }
      });
    }

    it(`${who} keeps both hands on the club from address to finish`, () => {
      const w = world(LANDS.flat!);
      const g = make(w, who);
      const notes = (
        people[who]!.scene.getObjectByName('golfer')!.userData as { grip: Record<'l' | 'r', { at: V3 }> }
      ).grip;
      for (const [club, type] of SHOTS) {
        g.address([0, 2200, 0], 0, club, type);
        let far = 0;
        play(
          g,
          w,
          1,
          1,
          () => {
            const c = g.object.children[1]!;
            for (const s of ['l', 'r'] as const)
              far = Math.max(
                far,
                new THREE.Vector3(...notes[s].at)
                  .applyQuaternion(c.quaternion)
                  .add(c.position)
                  .distanceTo(g.bones[`hand_${s}`]!.position),
              );
          },
          0.5,
        );
        expect(far, `${club} ${type}`).toBeLessThan(0.012);
      }
    });
  }

  it('stands on the left of the ball, looking at right angles to the target line', () => {
    const w = world(LANDS.flat!);
    const g = make(w);
    for (const aim of [0, 75, 210]) {
      for (const lefty of [false, true]) {
        g.lefty = lefty;
        g.address([10, 2200, 20], aim, '7i', 'full');
        g.update(1 / 60, w);
        const p = g.object.position;
        const [fx, fz] = along(aim);
        // Right of the line is (-fz, fx).
        const side = (p.x - 10) * -fz + (p.z - 20) * fx;
        expect(Math.sign(side)).toBe(lefty ? 1 : -1);
        expect(Math.abs(side)).toBeGreaterThan(0.55);
        expect(Math.abs(side)).toBeLessThan(0.95);
      }
    }
  });

  it('steps round the ball when the aim changes: no foot moves without being lifted', () => {
    const w = world(LANDS.flat!);
    for (const lefty of [false, true]) {
      const g = make(w);
      g.lefty = lefty;
      g.address([0, 2200, 0], 0, '7i', 'full');
      for (let i = 0; i < 90; i++) g.update(1 / 60, w);
      const was = [at(g.bones.ball_l!), at(g.bones.ball_r!)];
      const start = was.map((v) => v.clone());
      const low = was[0]!.y;
      for (let i = 0; i < 180; i++) {
        if (i < 60) g.address([0, 2200, 0], i * 0.4, '7i', 'full');
        g.update(1 / 60, w);
        const now = [at(g.bones.ball_l!), at(g.bones.ball_r!)];
        for (const s of [0, 1]) {
          const d = Math.hypot(now[s]!.x - was[s]!.x, now[s]!.z - was[s]!.z);
          if (now[s]!.y < low + 1e-5 && was[s]!.y < low + 1e-5) expect(d).toBeLessThan(0.002);
        }
        was.splice(0, 2, ...now);
      }
      // In the end he stands to the new line as he did to the old one.
      const turn = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        (-59 * 0.4 * Math.PI) / 180,
      );
      const c = new THREE.Vector3(0, 0, 0);
      for (const s of [0, 1])
        expect(start[s]!.clone().sub(c).applyQuaternion(turn).distanceTo(was[s]!)).toBeLessThan(0.004);
    }
  });

  it('follows the thumb at once, both ways', () => {
    const w = world(LANDS.flat!);
    const g = make(w);
    g.address([0, 2200, 0], 0, '7i', 'full');
    for (let i = 0; i < 90; i++) g.update(1 / 60, w);
    const a = g.face(new THREE.Vector3());
    for (let i = 0; i < 30; i++) (g.backswing(0), g.update(1 / 60, w));
    g.backswing(0.5);
    g.update(1 / 60, w);
    const half = g.face(new THREE.Vector3());
    expect(half.distanceTo(a)).toBeGreaterThan(1);
    g.backswing(0.5);
    g.update(1 / 60, w);
    expect(g.face(new THREE.Vector3()).distanceTo(half)).toBeLessThan(0.02);
    g.backswing(0);
    g.update(1 / 60, w);
    expect(g.face(new THREE.Vector3()).distanceTo(a)).toBeLessThan(0.02);
    g.cancel();
    for (let i = 0; i < 60; i++) g.update(1 / 60, w);
    expect(g.face(new THREE.Vector3()).distanceTo(a)).toBeLessThan(0.02);
  });

  it('never keeps the game waiting, whatever the frame rate', () => {
    const w = world(LANDS.flat!);
    const g = make(w);
    for (const [club, type] of SHOTS) {
      g.address([0, 2200, 0], 0, club, type);
      let hits = 0;
      g.strike(1, () => hits++);
      let t = 0;
      for (; !hits && t < 3; t += 0.1) g.update(0.1, w);
      expect(t).toBeLessThan(1.5);
      expect(hits).toBe(1);
      g.address([1, 2200, 0], 0, club, type);
      expect(play(g, w, 1, 1)).toBeLessThan(0.45);
      g.address([0, 2200, 0], 0, club, type);
    }
  });

  it('reacts and comes back to a quiet stand with the feet where they were', () => {
    const w = world(LANDS.flat!);
    const g = make(w);
    for (const mood of ['good', 'bad', 'holed', 'watch'] as const) {
      g.address([0, 2200, 0], 0, 'dr', 'full');
      play(g, w, 1, 1, undefined, 3.6);
      const foot = at(g.bones.ball_l!);
      const toe = at(g.bones.ball_r!);
      g.react(mood);
      let slip = 0;
      let move = 0;
      const hand = at(g.bones.hand_r!);
      for (let i = 0; i < 300; i++) {
        g.update(1 / 60, w);
        slip = Math.max(slip, at(g.bones.ball_l!).distanceTo(foot), at(g.bones.ball_r!).distanceTo(toe));
        move = Math.max(move, at(g.bones.hand_r!).distanceTo(hand));
      }
      expect(slip).toBeLessThan(0.006);
      if (mood !== 'watch') expect(move, mood).toBeGreaterThan(0.15);
      expect(at(g.bones.hand_r!).distanceTo(hand)).toBeLessThan(0.05);
    }
  });
});
