/** The lens at work on real holes, for the tests that look at what it has in the picture. */
import * as THREE from 'three';
import { Hole } from '../src/course/hole.ts';
import type { FallsDef, HoleJson, SightDef } from '../src/course/types.ts';
import { CameraRig } from '../src/game/camera.ts';
import { Planner } from '../src/game/plan.ts';
import { Sim } from '../src/game/sim.ts';
import type { ShotResult, V3 } from '../src/physics/types.ts';
import { diskFetcher, holeIds } from './helpers.ts';

export type Size = readonly [w: number, h: number];
export const PHONES: readonly Size[] = [
  [390, 844],
  [360, 640],
];
export const WIDE: readonly Size[] = [
  [1280, 720],
  [844, 390],
];

export interface Tee {
  id: string;
  tee: string;
  hole: Hole;
  sim: Sim;
  pin: V3;
  ball: V3;
  plan: Planner;
}

/** Every tee of every hole, with the stroke the caddie proposes there. */
export async function allTees(): Promise<Tee[]> {
  const tees: Tee[] = [];
  for (const id of await holeIds()) {
    const hole = await Hole.load(id, diskFetcher);
    const [x, z] = hole.json.pins[0]!;
    const pin: V3 = [x, hole.ground.height(x, z), z];
    const sim = new Sim(hole, pin, 'standard');
    sim.set(
      { wind: { from: 250, speed: 2.5, gust: 4, seed: 1 }, tempC: 14, stimp: 10, wet: 0.3 },
      { herds: [], geysers: [], flag: true },
    );
    for (const [tee, { at }] of Object.entries(hole.json.tees)) {
      const ball: V3 = [at[0], hole.ground.height(...at), at[1]];
      const plan = new Planner(sim, ball, 'standard', (aim) => sim.lie(ball, aim, 1, null, false)).studied();
      tees.push({ id, tee, hole, sim, pin, ball, plan });
    }
  }
  return tees;
}

/** The same hole with something to see that its design does not name. */
export function withSight(hole: Hole, sight: SightDef, falls?: FallsDef[]): Hole {
  const json: HoleJson = { ...hole.json, sight, ...(falls ? { falls } : {}) };
  return Object.assign(Object.create(Object.getPrototypeOf(hole) as object) as Hole, hole, { json });
}

export function lens(hole: Hole, [w, h]: Size) {
  const camera = new THREE.PerspectiveCamera(46, w / h, 0.08, 40_000);
  const rig = new CameraRig(camera, hole);
  rig.setHole(hole, 0);
  /** Where a point stands in the picture, in pixels from its upper left corner. */
  const screen = (p: THREE.Vector3) => {
    const u = p.clone().project(camera);
    return new THREE.Vector2(((u.x + 1) / 2) * w, ((1 - u.y) / 2) * h);
  };
  const run = (seconds: number, each?: () => void) => {
    for (let t = 0; t < seconds; t += 1 / 30) {
      rig.update(1 / 30);
      camera.updateMatrixWorld();
      each?.();
    }
  };
  return { rig, camera, screen, run };
}

/** The rig as it stands once it has settled behind the ball. */
export function settle(hole: Hole, ball: V3, aim: number, size: Size, lefty = false, putt = false) {
  const view = lens(hole, size);
  view.rig.lefty = lefty;
  view.rig.address(ball, aim, putt);
  view.run(3);
  return view;
}

/** Metres along the line where the ground first cuts it, or 0. */
export function cut(hole: Hole, from: THREE.Vector3, to: V3): number {
  const far = Math.hypot(to[0] - from.x, to[2] - from.z);
  for (let s = 0.5; s < far - 1; s += 0.5) {
    const k = s / far;
    const [x, z] = [from.x + (to[0] - from.x) * k, from.z + (to[2] - from.z) * k];
    if (hole.ground.contains(x, z, 2) && hole.ground.height(x, z) > from.y + (to[1] - from.y) * k) return s;
  }
  return 0;
}

export const landing = (r: ShotResult): number =>
  r.events.find((e) => e.kind !== 'canopy' && e.kind !== 'trunk')?.t ?? r.duration;

/** The proposed stroke, struck well. */
export const stroke = (t: Tee): ShotResult =>
  t.sim.shoot(
    t.plan.plan,
    { power: t.plan.plan.power, pathDeg: 0, faceDeg: 0, strikeQ: 1, tempo: 0 },
    t.ball,
    t.plan.lie,
    5,
  );
