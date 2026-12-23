import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { Hole } from '../src/course/hole.ts';
import { CameraRig } from '../src/game/camera.ts';
import { Planner } from '../src/game/plan.ts';
import { Sim } from '../src/game/sim.ts';
import type { ShotResult, V3 } from '../src/physics/types.ts';
import { Golfer } from '../src/render/golfer.ts';
import type { World } from '../src/render/world.ts';
import { diskFetcher, holeIds } from './helpers.ts';
import { load } from './models.ts';

const HEAD = 0.135;
const PHONES = [
  [390, 844],
  [360, 640],
] as const;
const WIDE = [
  [1280, 720],
  [844, 390],
] as const;

interface Tee {
  id: string;
  tee: string;
  hole: Hole;
  sim: Sim;
  pin: V3;
  ball: V3;
  plan: Planner;
}

const tees: Tee[] = [];
let figure: GLTF;
let clubs: GLTF;

beforeAll(async () => {
  [figure, clubs] = [await load('golfer-a'), await load('clubs')];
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
      const plan = new Planner(sim, ball, 'standard', (aim) => sim.lie(ball, aim, 1, null, false));
      tees.push({ id, tee, hole, sim, pin, ball, plan });
    }
  }
}, 120_000);

/** The rig as it stands once it has settled behind the ball. */
function settle(
  hole: Hole,
  ball: V3,
  aim: number,
  [w, h]: readonly [number, number],
  lefty = false,
  putt = false,
) {
  const camera = new THREE.PerspectiveCamera(46, w / h, 0.08, 40_000);
  const rig = new CameraRig(camera, hole);
  rig.lefty = lefty;
  rig.setHole(hole, 0);
  rig.address(ball, aim, putt);
  for (let i = 0; i < 90; i++) rig.update(1 / 30);
  camera.updateMatrixWorld();
  const screen = (p: THREE.Vector3) => {
    const u = p.clone().project(camera);
    return new THREE.Vector2(((u.x + 1) / 2) * w, ((1 - u.y) / 2) * h);
  };
  return { rig, camera, screen };
}

/** Metres along the line where the ground first cuts it, or 0. */
function cut(hole: Hole, from: THREE.Vector3, to: V3): number {
  const far = Math.hypot(to[0] - from.x, to[2] - from.z);
  for (let s = 0.5; s < far - 1; s += 0.5) {
    const k = s / far;
    const [x, z] = [from.x + (to[0] - from.x) * k, from.z + (to[2] - from.z) * k];
    if (hole.ground.contains(x, z, 2) && hole.ground.height(x, z) > from.y + (to[1] - from.y) * k) return s;
  }
  return 0;
}

describe('behind the ball on the tee', () => {
  it('keeps the head of the player clear of the target on a phone', () => {
    const near: string[] = [];
    for (const { id, tee, hole, ball, plan } of tees)
      for (const lefty of [false, true]) {
        const world = {
          hole,
          camera: { position: new THREE.Vector3(ball[0], ball[1] + 1.5, ball[2]) },
          focus: new THREE.Vector3(...ball),
          quality: { tier: 'high' },
        } as unknown as World;
        const player = new Golfer(world, { figure, clubs });
        player.lefty = lefty;
        player.address(ball, plan.plan.aimDeg, plan.plan.club, plan.plan.type);
        for (let i = 0; i < 40; i++) player.update(1 / 60, world);
        const head = figureHead(player);
        for (const size of PHONES) {
          const { camera, screen } = settle(hole, ball, plan.plan.aimDeg, size, lefty);
          const radius =
            ((HEAD / head.distanceTo(camera.position)) * size[1]) /
            2 /
            Math.tan((camera.fov * Math.PI) / 360);
          const at = new THREE.Vector3(plan.target[0], hole.ground.height(...plan.target), plan.target[1]);
          const apart = screen(head).distanceTo(screen(at)) / radius;
          if (apart < 1.5)
            near.push(`${id} ${tee}${lefty ? ' left-handed' : ''} ${size.join('x')}: ${apart.toFixed(1)}`);
        }
      }
    expect(near).toEqual([]);
  }, 60_000);

  // From these two the flag stands behind a rise that no lens near the ball can look over.
  const HIDDEN = ['washburn red', 'hayden red'];

  it('sees the flag past the ground in front of the tee', () => {
    const hidden = new Set<string>();
    for (const { id, tee, hole, ball, pin, plan } of tees) {
      const off = Math.atan2(pin[0] - ball[0], -(pin[2] - ball[2])) - (plan.plan.aimDeg * Math.PI) / 180;
      for (const size of [...PHONES, ...WIDE]) {
        const { camera } = settle(hole, ball, plan.plan.aimDeg, size);
        const wide = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect) * 0.8;
        if (Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) > wide) continue;
        if (cut(hole, camera.position, [pin[0], pin[1] + 2, pin[2]])) hidden.add(`${id} ${tee}`);
      }
    }
    expect([...hidden].filter((t) => !HIDDEN.includes(t))).toEqual([]);
  });

  it('shows the green of the falls from every tee, with the ball still in the picture', () => {
    for (const { hole, ball, pin, plan } of tees.filter((t) => t.id === 'lower-falls'))
      for (const size of [...PHONES, ...WIDE]) {
        const { camera, screen } = settle(hole, ball, plan.plan.aimDeg, size);
        expect(cut(hole, camera.position, [pin[0], pin[1] + 0.3, pin[2]])).toBe(0);
        const [b, g] = [screen(new THREE.Vector3(...ball)), screen(new THREE.Vector3(...pin))];
        expect(b.y / size[1]).toBeLessThan(0.93);
        expect(g.y / size[1]).toBeGreaterThan(0.2);
        expect(g.y / size[1]).toBeLessThan(0.65);
      }
  });
});

describe('the way over the hole', () => {
  const fly = (
    hole: Hole,
    ball: V3,
    flag: number,
    each: (camera: THREE.PerspectiveCamera, progress: number, pin: THREE.Vector3) => void,
  ) => {
    const { rig, camera } = settle(hole, ball, 0, PHONES[0]);
    rig.setHole(hole, flag);
    const [x, z] = hole.json.pins[flag]!;
    const pin = new THREE.Vector3(x, hole.ground.height(x, z), z);
    const time = rig.flyover(ball);
    for (let t = 0; t < time; t += 1 / 30) {
      rig.update(1 / 30);
      camera.updateMatrixWorld();
      each(camera, rig.progress, pin);
    }
    return { camera, pin };
  };
  const inside = (p: THREE.Vector3, camera: THREE.PerspectiveCamera, share: number) => {
    const u = p.clone().project(camera);
    return u.z < 1 && Math.max(Math.abs(u.x), Math.abs(u.y)) < share;
  };

  it('keeps an even speed', () => {
    for (const t of tees.filter((t) => t.tee === 'white')) {
      const speed: number[] = [];
      let was: THREE.Vector3 | null = null;
      fly(t.hole, t.ball, 0, (camera, progress) => {
        if (was && progress > 0.2 && progress < 0.8) speed.push(camera.position.distanceTo(was));
        was = camera.position.clone();
      });
      expect(Math.max(...speed) / Math.min(...speed), t.id).toBeLessThan(1.7);
    }
  });

  it('has the flag in sight on the way in, wherever on the green it stands', () => {
    for (const t of tees.filter((t) => t.tee === 'white'))
      t.hole.json.pins.forEach((_, flag) =>
        fly(t.hole, t.ball, flag, (camera, progress, pin) => {
          if (progress < 0.65) return;
          expect(inside(pin, camera, 1), `${t.id}, flag ${flag}, ${progress.toFixed(2)} of the way`).toBe(
            true,
          );
          expect(
            cut(t.hole, camera.position, [pin.x, pin.y + 1, pin.z]),
            `${t.id}, flag ${flag}, ${progress.toFixed(2)} of the way`,
          ).toBe(0);
        }),
      );
  });

  it('ends with the falls behind the green', () => {
    const { hole, ball } = tees.find((t) => t.id === 'lower-falls')!;
    const { top, bottom } = hole.json.falls![0]!;
    // Half way down the water.
    const falls = new THREE.Vector3(bottom[0], (top[2] + bottom[2]) / 2, bottom[1]);
    hole.json.pins.forEach((_, flag) => {
      const { camera, pin } = fly(hole, ball, flag, () => {});
      expect(inside(pin, camera, 0.8)).toBe(true);
      expect(inside(falls, camera, 0.8)).toBe(true);
      expect(cut(hole, camera.position, [falls.x, falls.y, falls.z])).toBe(0);
    });
  });
});

describe('the lens in flight', () => {
  const at = (r: ShotResult, t: number) => {
    const o = Math.min(r.track.length / 4 - 1, Math.round(t * 120)) * 4;
    return new THREE.Vector3(r.track[o + 1], r.track[o + 2]! + 0.03, r.track[o + 3]);
  };
  const landing = (r: ShotResult) =>
    r.events.find((e) => e.kind !== 'canopy' && e.kind !== 'trunk')?.t ?? r.duration;
  const white = () => tees.filter((t) => t.tee === 'white');

  function* fly(t: Tee, size: readonly [number, number], still = false) {
    const p = t.plan.plan;
    const r = t.sim.shoot(
      p,
      { power: p.power, pathDeg: 0, faceDeg: 0, strikeQ: 1, tempo: 0 },
      t.ball,
      t.plan.lie,
      5,
    );
    const view = settle(t.hole, t.ball, p.aimDeg, size);
    view.rig.still = still;
    view.rig.follow(r, p.aimDeg, false);
    for (let s = 0; s < landing(r) + 1; s += 1 / 30) {
      view.rig.setShotTime(s);
      view.rig.update(1 / 30);
      view.camera.updateMatrixWorld();
      yield { r, s, ball: at(r, s), ...view };
    }
  }

  it('keeps the ball in the picture and no ground in front of it', () => {
    for (const t of white())
      for (const size of [PHONES[0], WIDE[0]])
        for (const f of fly(t, size)) {
          const u = f.ball.clone().project(f.camera);
          expect(Math.max(Math.abs(u.x), Math.abs(u.y)), `${t.id} at ${f.s.toFixed(1)} s`).toBeLessThan(0.9);
          expect(u.z).toBeLessThan(1);
          expect(
            cut(t.hole, f.camera.position, [f.ball.x, f.ball.y, f.ball.z]),
            `${t.id} at ${f.s.toFixed(1)} s`,
          ).toBe(0);
        }
  });

  it('stands beside the line, so that the way of the ball is a curve and not a pole', () => {
    for (const t of white()) {
      const lean: number[] = [];
      for (const f of fly(t, PHONES[0])) {
        const u = f.s / landing(f.r);
        if (u < 0.3 || u > 0.75) continue;
        const trail = f.screen(at(f.r, f.s - 0.6)).sub(f.screen(f.ball));
        lean.push((Math.atan2(Math.abs(trail.x), Math.abs(trail.y)) * 180) / Math.PI);
      }
      expect(lean.reduce((n, v) => n + v, 0) / lean.length, t.id).toBeGreaterThan(35);
    }
  });

  it('stands in two places and travels to neither when motion is reduced', () => {
    for (const t of white()) {
      const spots: THREE.Vector3[] = [];
      for (const f of fly(t, PHONES[0], true)) {
        const u = f.ball.clone().project(f.camera);
        expect(Math.max(Math.abs(u.x), Math.abs(u.y)), `${t.id} at ${f.s.toFixed(1)} s`).toBeLessThan(0.9);
        if (!spots.length || spots[spots.length - 1]!.distanceTo(f.camera.position) > 0.05)
          spots.push(f.camera.position.clone());
      }
      expect(spots.length, t.id).toBeLessThanOrEqual(2);
    }
  });
});

describe('beside the hole after a short putt', () => {
  it('shows the player from the cap to the shoes, or not at all', () => {
    const bad: string[] = [];
    for (const { id, hole, pin } of tees.filter((t) => t.tee === 'white'))
      for (const total of [0.2, 0.6, 1, 1.4, 1.75])
        for (const lefty of [false, true])
          for (const size of [...PHONES, ...WIDE, [2560, 1080]] as const) {
            const x = pin[0];
            const z = pin[2] + total;
            const ball: V3 = [x, hole.ground.height(x, z), z];
            const { rig, camera, screen } = settle(hole, ball, 0, size, lefty, true);
            rig.follow(
              {
                track: new Float32Array([0, ...ball, 1, ...pin]),
                duration: 1,
                events: [],
                start: ball,
                end: pin,
                holed: true,
              } as unknown as ShotResult,
              0,
              true,
            );
            rig.setShotTime(1);
            for (let i = 0; i < 120; i++) rig.update(1 / 30);
            camera.updateMatrixWorld();
            // He stands beside the ball, on the left of the line if he is right-handed.
            const at = (up: number) => screen(new THREE.Vector3(x + (lefty ? 0.75 : -0.75), ball[1] + up, z));
            const [cap, shoes, cup] = [at(1.85), at(0), screen(new THREE.Vector3(...pin))];
            const [w, h] = size;
            const inside = (p: THREE.Vector2) => p.x > w * 0.1 && p.x < w * 0.9 && p.y > 50 && p.y < h * 0.95;
            if (!inside(cap) || !inside(shoes) || !inside(cup))
              bad.push(
                `${id} ${total} m${lefty ? ' left-handed' : ''} ${size.join('x')}: ${[cap, shoes, cup].map((p) => p.toArray().map(Math.round).join()).join(' ')}`,
              );
          }
    expect(bad).toEqual([]);
  });
});

function figureHead(player: Golfer): THREE.Vector3 {
  const { head } = (player as unknown as { bones: Record<string, THREE.Object3D> }).bones;
  const p = head!.getWorldPosition(new THREE.Vector3());
  p.y += 0.03;
  return p;
}
