import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { heading, type Hole } from '../src/course/hole.ts';
import { POST } from '../src/course/posts.ts';
import { Surface } from '../src/course/surfaces.ts';
import { Room } from '../src/game/room.ts';
import type { ShotResult, V3 } from '../src/physics/types.ts';
import { Golfer } from '../src/render/golfer.ts';
import type { World } from '../src/render/world.ts';
import { PHONES, WIDE, allTees, cut, landing, settle, stroke, type Size, type Tee } from './lens.ts';
import { load } from './models.ts';

const HEAD = 0.135;
let tees: Tee[] = [];
let figure: GLTF;
let clubs: GLTF;

beforeAll(async () => {
  [figure, clubs] = [await load('golfer-a'), await load('clubs')];
  tees = await allTees();
}, 120_000);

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
          // In radii of the head: at 1 the two would touch.
          if (apart < 1.4)
            near.push(`${id} ${tee}${lefty ? ' left-handed' : ''} ${size.join('x')}: ${apart.toFixed(1)}`);
        }
      }
    expect(near).toEqual([]);
  }, 60_000);

  /** Names in either list only, so that a tee whose ground has been laid open is struck off, too. */
  const exactly = (found: Set<string>, named: string[]) => expect([...found].sort()).toEqual(named.sort());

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
    // From these the flag stands behind a rise that no lens near the ball can look over.
    exactly(hidden, ['washburn red', 'hayden red']);
  });

  it('sees some of the ground where the ball will land, or a post that stands for it', () => {
    const blind = new Set<string>();
    for (const { id, tee, hole, ball, plan } of tees) {
      const room = new Room(hole);
      const [tx, tz] = plan.target;
      for (const size of [PHONES[0]!, ...WIDE]) {
        const { camera } = settle(hole, ball, plan.plan.aimDeg, size);
        const open = (x: number, z: number, up: number) => {
          const p = new THREE.Vector3(x, hole.ground.height(x, z) + up, z);
          const u = p.clone().project(camera);
          return !room.between(camera.position, p) && Math.max(Math.abs(u.x), Math.abs(u.y)) < 1 && u.z < 1;
        };
        let seen = 0;
        for (const dx of [-20, -10, 0, 10, 20])
          for (const dz of [-10, 0, 10]) if (open(tx + dx, tz + dz, 0.3)) seen++;
        // A post stands where the ball comes down, or on the brow over which it goes.
        const post = hole.json.posts?.some(([x, z]) => {
          const off = heading([ball[0], ball[2]], [x, z]) - heading([ball[0], ball[2]], plan.target);
          return Math.abs(((off + 540) % 360) - 180) < 3 && open(x, z, POST.height - 1);
        });
        if (seen < 3 && !post) blind.add(`${id} ${tee}`);
      }
    }
    // Over the shoulder of the mountain, 9 m up: the caddie names the line.
    exactly(blind, ['washburn red']);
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
    const { rig, camera } = settle(hole, ball, 0, PHONES[0]!);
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
  const white = () => tees.filter((t) => t.tee === 'white');

  function* fly(t: Tee, size: Size, still = false) {
    const p = t.plan.plan;
    const r = stroke(t);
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
      for (const size of [PHONES[0]!, WIDE[0]!])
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
      for (const f of fly(t, PHONES[0]!)) {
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
      for (const f of fly(t, PHONES[0]!, true)) {
        const u = f.ball.clone().project(f.camera);
        expect(Math.max(Math.abs(u.x), Math.abs(u.y)), `${t.id} at ${f.s.toFixed(1)} s`).toBeLessThan(0.9);
        if (!spots.length || spots[spots.length - 1]!.distanceTo(f.camera.position) > 0.05)
          spots.push(f.camera.position.clone());
      }
      expect(spots.length, t.id).toBeLessThanOrEqual(2);
    }
  });
});

describe('behind a putt', () => {
  it('has the hole in the picture with room for the flag, downhill too, and the ball', () => {
    const bad: string[] = [];
    let seen = 0;
    for (const { id, hole, pin } of tees.filter((t) => t.tee === 'white'))
      for (const far of [4, 7, 11])
        for (let k = 0; k < 8; k++) {
          const a = (k * Math.PI) / 4;
          const [x, z] = [pin[0] + Math.sin(a) * far, pin[2] - Math.cos(a) * far];
          if (hole.surfaceAt(x, z) !== Surface.green) continue;
          const ball: V3 = [x, hole.ground.height(x, z), z];
          for (const size of [PHONES[0]!, [1280, 800]] as const) {
            seen++;
            const { screen } = settle(hole, ball, heading([x, z], [pin[0], pin[2]]), size, false, true);
            const [cup, at] = [screen(new THREE.Vector3(...pin)), screen(new THREE.Vector3(...ball))];
            if (cup.y < size[1] * 0.22 || at.y > size[1] * 0.88)
              bad.push(
                `${id} ${far} m from ${k * 45}, ${size.join('x')}: hole ${Math.round(cup.y)}, ball ${Math.round(at.y)}`,
              );
          }
        }
    expect(seen).toBeGreaterThan(200);
    expect(bad).toEqual([]);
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
