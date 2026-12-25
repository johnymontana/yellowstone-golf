import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { along } from '../src/course/hole.ts';
import type { Hole } from '../src/course/hole.ts';
import type { HoleJson } from '../src/course/types.ts';
import { Glances } from '../src/game/glances.ts';
import { glance, offLine, sightOf } from '../src/game/sight.ts';
import type { V3 } from '../src/physics/types.ts';
import { PHONES, WIDE, allTees, cut, landing, lens, settle, stroke, withSight, type Tee } from './lens.ts';
import { Stand } from './stand.ts';

const DEG = Math.PI / 180;
/** Where the band at the head of the picture ends, as a share of its height. */
const band = ([, h]: readonly number[]) => 50 / h!;

let tees: Tee[] = [];
/** Holes with something to see: those that name it, and three that are given a peak, a fall and a geyser here. */
let sights: { name: string; hole: Hole; tee: Tee }[] = [];

/** A point at a compass heading and an elevation, seen from the tee. */
const peak = (t: Tee, turn: number, up: number, m = 1800): [number, number, number] => {
  const [x, z] = along(t.plan.plan.aimDeg + turn);
  return [t.ball[0] + x * m, t.ball[2] + z * m, t.ball[1] + Math.tan(up * DEG) * m];
};

beforeAll(async () => {
  tees = await allTees();
  const first = (id: string) => tees.find((t) => t.id === id)!;
  const [valley, falls, basin] = [first('lamar'), first('lower-falls'), first('upper-basin')];
  const old = basin.hole.json.geysers!.find((g) => g.id === 'old-faithful')!;
  sights = [
    { name: 'peak', hole: withSight(valley.hole, { name: 'Peak', at: peak(valley, 9, 24) }), tee: valley },
    {
      name: 'falls',
      hole: withSight(falls.hole, { name: 'Lower Falls', at: [-136, -21, 2237] }),
      tee: falls,
    },
    {
      name: 'geyser',
      hole: withSight(basin.hole, { name: 'Old Faithful', at: [...old.at, 2260] }),
      tee: basin,
    },
    ...tees
      .filter((t, i) => t.hole.json.sight && tees.findIndex((o) => o.id === t.id) === i)
      .map((t) => ({ name: t.id, hole: t.hole, tee: t })),
  ];
}, 120_000);

const elevation = (from: THREE.Vector3, [x, y, z]: V3) =>
  Math.atan2(y - from.y, Math.hypot(x - from.x, z - from.z)) / DEG;

describe('the sight of a hole, before the way over it', () => {
  it('stands in the free part of the picture, high enough and with nothing before it', () => {
    for (const { name, hole } of sights)
      for (const size of [...PHONES, ...WIDE]) {
        const { rig, camera, screen, run } = lens(hole, size);
        rig.middle = 0.44;
        expect(rig.overture(), name).toBe(true);
        const { hold = 3, look } = hole.json.sight!;
        run(hold - 0.1);
        expect(rig.progress, name).toBeLessThan(1);
        const s = sightOf(hole)!;
        const top: V3 = look ? [look[0], look[2], look[1]] : [s.at[0], s.top, s.at[2]];
        const at = screen(new THREE.Vector3(...top));
        expect(Math.abs(at.x / size[0] - 0.5), name).toBeLessThan(0.1);
        expect(at.y / size[1], name).toBeGreaterThan(band(size) + 0.03);
        expect(at.y / size[1], name).toBeLessThan(0.5);
        expect(cut(hole, camera.position, top), name).toBe(0);
        run(0.4);
        expect(rig.progress, name).toBe(1);
      }
  });

  it('moves slowly, and not at all when motion is reduced', () => {
    for (const { name, hole } of sights)
      for (const still of [false, true]) {
        const { rig, camera, run } = lens(hole, PHONES[0]!);
        rig.still = still;
        rig.overture();
        run(0.1);
        let was = camera.position.clone();
        let fastest = 0;
        run(3, () => {
          fastest = Math.max(fastest, camera.position.distanceTo(was) * 30);
          was = camera.position.clone();
        });
        if (still) expect(fastest, name).toBeLessThan(1e-6);
        else expect(fastest, name).toBeLessThan(1.6);
      }
  });

  it('goes on into the hole without a cut where the design leads the way', () => {
    const { hole, tee } = sights[0]!;
    const [x, y, z] = tee.ball;
    const [dx, dz] = along(tee.plan.plan.aimDeg);
    const behind = (back: number, up: number): [number, number, number] => [
      x - dx * back,
      z - dz * back,
      y + up,
    ];
    const led = withSight(hole, {
      ...hole.json.sight!,
      from: behind(150, 40),
      look: behind(90, 20),
      way: [behind(90, 36), behind(30, 26)],
    });
    const { rig, camera, screen, run } = lens(led, PHONES[0]!);
    expect(rig.leads).toBe(false);
    rig.overture();
    expect(rig.leads).toBe(true);
    run(3.4);
    const seen = screen(new THREE.Vector3(x - dx * 90, y + 20, z - dz * 90));
    expect(Math.abs(seen.x / PHONES[0]![0] - 0.5)).toBeLessThan(0.1);
    let was = camera.position.clone();
    let looked = camera.getWorldDirection(new THREE.Vector3());
    const time = rig.flyover(tee.ball);
    run(time, () => {
      expect(camera.position.distanceTo(was) * 30).toBeLessThan(110);
      const at = camera.getWorldDirection(new THREE.Vector3());
      expect(at.angleTo(looked) / DEG).toBeLessThan(3);
      was = camera.position.clone();
      looked = at;
    });
    // It ends over the green like any other.
    const [px, pz] = led.json.pins[0]!;
    expect(Math.hypot(camera.position.x - px, camera.position.z - pz)).toBeLessThan(120);
    // With reduced motion the way is left out: one still picture of the hole.
    rig.still = true;
    rig.overture();
    expect(rig.leads).toBe(false);
  });

  it('is left out where a hole names none', () => {
    const { rig } = lens(tees.find((t) => t.id === 'midway')!.hole, PHONES[0]!);
    expect(rig.overture()).toBe(false);
  });

  it('gives way to the way over the hole, or at one touch to the ball', async () => {
    const s = new Stand();
    const g = s.game;
    const calls: string[] = [];
    const rig = {
      mode: 'free',
      still: true,
      progress: 0,
      lean: 0,
      overture: () => ((rig.mode = 'sight'), calls.push('sight'), true),
      flyover: () => ((rig.mode = 'flyover'), (rig.progress = 0), calls.push('way'), 9),
      address: () => ((rig.mode = 'address'), calls.push('ball')),
      farewell: () => calls.push('farewell'),
      setHole: () => {},
      cut: () => {},
      update: () => {},
      vista: () => {},
      setShotTime: () => {},
      follow: () => {},
    };
    Object.assign(g, { rig });
    await s.tee('midway');
    expect(calls.filter((c, i) => c !== calls[i - 1])).toEqual(['sight', 'ball']);

    const run = (n: number) => {
      for (let i = 0; i < n; i++) (g as unknown as { step(dt: number): void }).step(1 / 30);
    };
    calls.length = 0;
    (g.hole as { json: HoleJson }).json = { ...g.hole!.json, sight: { name: 'Falls', at: [0, 0, 0] } };
    rig.overture();
    (g as unknown as { setStage(s: string): void }).setStage('intro');
    run(3);
    expect(calls).toEqual(['sight']);
    expect(g.hud.sight).toBe('Falls');
    rig.progress = 1;
    run(30);
    expect(calls).toEqual(['sight', 'way']);
    expect(g.hud.sight).toBeNull();
    expect(g.stage).toBe('intro');
    rig.progress = 1;
    run(30);
    expect(calls).toContain('ball');
    expect(g.stage).toBe('aim');
  });
});

describe('the sight of a hole at the ball', () => {
  it('is in the picture with ball and target where the lens can bring it there', () => {
    for (const { name, hole, tee } of sights)
      for (const size of [...PHONES, ...WIDE])
        for (const lefty of [false, true]) {
          const aim = tee.plan.plan.aimDeg;
          const { camera, screen } = settle(hole, tee.ball, aim, size, lefty);
          const label = `${name} ${size.join('x')}${lefty ? ' left-handed' : ''}`;
          const [w, h] = size;
          const ball = screen(new THREE.Vector3(...tee.ball));
          // Clear of the clubs, which lie across the whole foot of an upright phone.
          expect(ball.y / h, label).toBeLessThan(w < h ? 0.86 : 0.9);
          expect(ball.y / h, label).toBeGreaterThan(0.55);
          expect(Math.abs(ball.x / w - 0.5), label).toBeLessThan(0.24);
          const [tx, tz] = tee.plan.target;
          const target = screen(new THREE.Vector3(tx, hole.ground.height(tx, tz), tz));
          expect(target.x / w, label).toBeGreaterThan(0.15);
          expect(target.x / w, label).toBeLessThan(0.85);
          expect(target.y / h, label).toBeGreaterThan(band(size));
          // The player is not cut off by the edge of the picture beside him.
          const [dx, dz] = along(aim);
          const k = lefty ? 1 : -1;
          const back = screen(new THREE.Vector3(tee.ball[0] - dz * k, tee.ball[1] + 1, tee.ball[2] + dx * k));
          expect(back.x / w, label).toBeGreaterThan(0);
          expect(back.x / w, label).toBeLessThan(1);
          const s = sightOf(hole)!;
          const top: V3 = [s.at[0], s.top, s.at[2]];
          const at = new THREE.Vector3(...top).project(camera);
          if (at.z > 1 || Math.abs(at.x) > 1 || elevation(camera.position, top) > 30) continue;
          if (cut(hole, camera.position, top)) continue;
          expect((1 - at.y) / 2, label).toBeGreaterThan(band(size));
        }
  });

  it('turns the lens toward it, no farther than it may and only where it has to', () => {
    const { hole, ball, plan } = tees.find((t) => t.id === 'lamar')!;
    const aim = plan.plan.aimDeg;
    const turned = (turn: number, size: (typeof PHONES)[number], most?: number) => {
      const [x, z] = along(aim + turn);
      const at: [number, number, number] = [ball[0] + x * 1800, ball[2] + z * 1800, ball[1] + 200];
      const { camera } = settle(withSight(hole, { name: 'Peak', at, turn: most }), ball, aim, size);
      const e = camera.matrixWorld.elements;
      const off = Math.atan2(-e[8]!, e[10]!) / DEG - aim;
      return ((off + 900) % 360) - 180;
    };
    const base = turned(120, PHONES[0]!);
    for (const turn of [-60, -24, -12, -6, 0, 6, 12, 24, 60]) {
      const off = turned(turn, PHONES[0]!) - base;
      expect(Math.abs(off), `${turn}`).toBeLessThan(8.1);
      // Near the line it is in the picture anyway.
      if (Math.abs(turn) > 9 && Math.abs(turn) < 16) expect(Math.sign(off), `${turn}`).toBe(Math.sign(turn));
      // On a wide screen there is room for it beside the line.
      const wide = turned(turn, WIDE[0]!) - turned(120, WIDE[0]!);
      expect(Math.abs(wide), `${turn}`).toBeLessThan(Math.abs(turn) < 15 || Math.abs(turn) > 50 ? 0.1 : 8.1);
    }
    expect(turned(-12, PHONES[0]!) - base).toBeLessThan(-5);
    expect(turned(24, WIDE[0]!) - turned(120, WIDE[0]!)).toBeGreaterThan(5);
    expect(Math.abs(turned(24, WIDE[0]!, 2) - turned(120, WIDE[0]!, 2))).toBeLessThan(2.1);
  });
});

describe('a sight that lies wide of the line', () => {
  it('comes into an upright phone where the design asks for a longer turn, and else is let go', () => {
    const [w, h] = PHONES[0]!;
    const far = (21 * Math.PI) / 180;
    const falls = { at: [Math.sin(far) * 700, -60, -Math.cos(far) * 700] as V3, low: -90, top: -30 };
    const plain = { dist: 5.4, up: 2.1, fov: 56, sit: 0.5 };
    const look = (most?: number) => glance([0, 0, 0], 0, falls, w / h, -1, plain, most);
    expect(look().turn).toBe(0);
    const g = look(10);
    const half = Math.atan(Math.tan((g.fov * Math.PI) / 360) * (w / h)) * (180 / Math.PI);
    expect(offLine([0, 2, g.dist], falls.at, 0) - g.turn).toBeLessThan(half * 0.9);
    // The player, who stands on the other side, stays whole.
    expect(half - g.turn).toBeGreaterThan((Math.atan2(1.15, g.dist) * 180) / Math.PI);
  });
});

describe('a look over at the sight from the ball', () => {
  it('has all of it in the picture that can be seen from there, and comes back to the ball', () => {
    let seen = 0;
    for (const t of tees.filter((k) => k.hole.json.sight))
      for (const size of [PHONES[0]!, ...WIDE]) {
        const label = `${t.id}, ${t.tee}, ${size.join(' x ')}`;
        const { rig, camera, run } = settle(t.hole, t.ball, t.plan.plan.aimDeg, size);
        const [from, turn] = [camera.position.clone(), camera.quaternion.clone()];
        if (!rig.lookOver(3)) continue;
        seen++;
        run(3.7);
        expect(rig.away, label).toBe(true);
        const s = sightOf(t.hole)!;
        for (const y of [s.low, s.top]) {
          const p = new THREE.Vector3(s.at[0], y, s.at[2]).project(camera);
          expect(Math.abs(p.x), label).toBeLessThan(0.1);
          expect(Math.abs(p.y), label).toBeLessThan(0.75);
        }
        expect(cut(t.hole, camera.position, [s.at[0], s.top, s.at[2]]), label).toBe(0);
        const p = camera.position;
        expect(p.y - t.hole.ground.height(p.x, p.z), label).toBeGreaterThan(0.29);
        run(7);
        expect(rig.away, label).toBe(false);
        expect(camera.position.distanceTo(from), label).toBeLessThan(0.05);
        expect(camera.quaternion.angleTo(turn), label).toBeLessThan(0.01);
      }
    expect(seen).toBeGreaterThan(40);
  });

  it('ends at once when it is called back, and is a cut where motion is reduced', () => {
    const t = tees.find((k) => k.id === 'south-rim')!;
    const { rig, camera, run } = settle(t.hole, t.ball, t.plan.plan.aimDeg, PHONES[0]!);
    const from = camera.position.clone();
    expect(rig.lookOver(5)).toBe(true);
    run(2);
    rig.lookBack();
    run(0.7);
    expect(rig.away).toBe(false);
    run(1);
    expect(camera.position.distanceTo(from)).toBeLessThan(0.1);

    rig.still = true;
    rig.lookOver(1);
    const at: THREE.Vector3[] = [];
    run(3, () => at.push(camera.position.clone()));
    const moves = at.filter((p, i) => i > 0 && p.distanceTo(at[i - 1]!) > 1e-4);
    expect(moves.length).toBe(1);
    expect(at.at(-1)!.distanceTo(from)).toBeLessThan(0.1);
  });

  it('goes from the green to the famous pool beside it, from above, where the hole is there for something else', () => {
    const { hole } = tees.find((k) => k.id === 'riverside')!;
    const morning = hole.json.springs.find((s) => /^Morning Glory/.test(s.name ?? ''))!;
    for (const [px, pz] of hole.json.pins)
      for (const size of [PHONES[0]!, ...WIDE]) {
        const ball: V3 = [px + 5, hole.ground.height(px + 5, pz - 4), pz - 4];
        const { rig, camera, run } = settle(hole, ball, 230, size, false, true);
        expect(rig.pool).toBe(true);
        expect(rig.lookOver(5)).toBe(true);
        run(5);
        const rims = [-4, 0, 4].map((k): V3 => [morning.at[0], morning.y, morning.at[1] + k]);
        for (const r of rims) {
          const p = new THREE.Vector3(...r).project(camera);
          expect(Math.abs(p.x)).toBeLessThan(0.6);
          expect(Math.abs(p.y)).toBeLessThan(0.5);
          expect(cut(hole, camera.position, r)).toBe(0);
        }
        // Seen from above enough for its colours to be more than a line.
        expect(elevation(camera.position, rims[1]!)).toBeLessThan(-7);
      }
    for (const t of tees.filter((k) => k.id !== 'riverside'))
      expect(lens(t.hole, WIDE[0]!).rig.pool).toBe(false);
  });

  it('never carries the lens into a stroke', () => {
    const t = tees.find((k) => k.id === 'riverside')!;
    const { rig } = settle(t.hole, t.ball, t.plan.plan.aimDeg, PHONES[0]!);
    expect(rig.lookOver(5)).toBe(true);
    rig.follow(stroke(t), t.plan.plan.aimDeg, false);
    expect(rig.away).toBe(false);
    expect(rig.lookOver(5)).toBe(false);
  });
});

describe('when the player looks up', () => {
  const watch = (shown = false, pool = false) => {
    const asked: [number, boolean][] = [];
    const lens = { shown, pool, lookOver: (stay: number, big = false) => (asked.push([stay, big]), true) };
    const g = new Glances();
    const run = (s: number, place: 'tee' | 'green' | null, jet: number | null, still = false) => {
      for (let t = 0; t < s; t += 1 / 30) g.step(1 / 30, place, jet, still, lens);
    };
    return { g, asked, run };
  };

  it('is once on the tee and once on the green, a moment after he has come', () => {
    const { g, asked, run } = watch();
    run(0.5, 'tee', null);
    expect(asked).toEqual([]);
    run(20, 'tee', null);
    expect(asked.length).toBe(1);
    run(5, null, null);
    expect(asked.length).toBe(1);
    run(5, 'green', null);
    run(5, 'green', null);
    expect(asked.length).toBe(2);
    g.reset();
    run(5, 'tee', null);
    expect(asked.length).toBe(3);
  });

  it('is not while a hand is at work, nor where the sight stands in the picture anyway', () => {
    const busy = watch();
    for (let i = 0; i < 100; i++) {
      busy.g.touch();
      busy.run(0.1, 'tee', 1);
    }
    expect(busy.asked).toEqual([]);
    const shown = watch(true);
    shown.run(9, 'tee', null);
    expect(shown.asked).toEqual([]);
  });

  it('is once for each eruption, with reduced motion too, and not at a geyser at rest', () => {
    const { asked, run } = watch(true);
    run(9, 'green', 0, true);
    expect(asked).toEqual([]);
    run(30, null, 0.9, true);
    run(30, 'green', 0.6, true);
    expect(asked).toEqual([[expect.any(Number), true]]);
    run(1, 'green', 0);
    run(5, 'green', 0.8);
    expect(asked.length).toBe(2);
    // A famous pool beside the green has its turn while the geyser of the hole rests.
    const pool = watch(true, true);
    pool.run(9, 'tee', 0);
    expect(pool.asked).toEqual([]);
    pool.run(9, 'green', 0);
    expect(pool.asked).toEqual([[expect.any(Number), false]]);
  });
});

describe('the green, once the ball is in', () => {
  it('has the sight behind it', () => {
    for (const { name, hole } of sights)
      for (const size of [PHONES[0]!, ...WIDE]) {
        const [x, z] = hole.json.pins[0]!;
        const pin: V3 = [x, hole.ground.height(x, z), z];
        const { rig, camera, screen, run } = settle(hole, [x + 1, pin[1], z], 270, size, false, true);
        // On a phone the card covers the lower quarter, on a wide screen one side.
        rig.middle = size[0] < size[1] ? 0.4 : 0.5;
        rig.farewell();
        const speed: number[] = [];
        let was = camera.position.clone();
        run(9, () => {
          speed.push(camera.position.distanceTo(was) * 30);
          was = camera.position.clone();
          expect(
            camera.position.y - hole.ground.height(camera.position.x, camera.position.z),
            name,
          ).toBeGreaterThan(0.29);
        });
        expect(Math.max(...speed), name).toBeLessThan(16);
        expect(speed.at(-1), name).toBeLessThan(0.05);
        const at = screen(new THREE.Vector3(...pin));
        expect(Math.abs(at.x / size[0] - 0.5), name).toBeLessThan(0.36);
        const s = new THREE.Vector3(...sightOf(hole)!.at).project(camera);
        // At the pool it is the pool, not the geyser on the river.
        if (name !== 'riverside') expect(Math.abs(s.x), name).toBeLessThan(0.75);
        expect(at.y / size[1], `${name} ${size.join('x')}`).toBeLessThan(size[0] < size[1] ? 0.72 : 0.9);
        expect(at.y / size[1], name).toBeGreaterThan(0.3);
        expect(cut(hole, camera.position, [pin[0], pin[1] + 0.3, pin[2]]), name).toBe(0);
      }
  });
});

describe('a ball in the air before a fall', () => {
  it('has the fall in the picture until it lands', () => {
    for (const t of tees.filter((k) => k.id === 'fairy-falls'))
      for (const size of [PHONES[0]!, ...WIDE]) {
        const r = stroke(t);
        const { rig, camera, run } = settle(t.hole, t.ball, t.plan.plan.aimDeg, size);
        rig.follow(r, t.plan.plan.aimDeg, false);
        const T = landing(r);
        const s = sightOf(t.hole)!;
        let now = 0;
        run(T + 0.3, () => {
          rig.setShotTime((now += 1 / 30));
          const label = `${t.tee} ${size.join(' x ')} at ${(now / T).toFixed(2)}`;
          const o = Math.min(r.track.length / 4 - 1, Math.round((now - 1 / 30) * 120)) * 4;
          const u = new THREE.Vector3(r.track[o + 1], r.track[o + 2]!, r.track[o + 3]).project(camera);
          expect(Math.max(Math.abs(u.x), Math.abs(u.y)), label).toBeLessThan(0.93);
          // The upper half of it may stand above the picture from close by.
          const fall = new THREE.Vector3(s.at[0], s.low + (s.top - s.low) * 0.3, s.at[2]).project(camera);
          if (now < 1.5) return;
          expect(Math.abs(fall.x), label).toBeLessThan(0.98);
          expect(Math.abs(fall.y), label).toBeLessThan(0.98);
        });
      }
  });
});

describe('over a long drop', () => {
  /** Strokes that fall at least as far as the lens needs to stay up. */
  const drops = () =>
    tees.flatMap((t) => {
      const r = stroke(t);
      const land = r.events.find((e) => e.kind !== 'canopy' && e.kind !== 'trunk')?.at ?? r.end;
      return t.ball[1] - land[1] > 35 && landing(r) > 6.5 ? [{ t, r }] : [];
    });

  it('keeps the horizon until the ball is well down, and the ball always', () => {
    const all = drops();
    expect(all.length).toBeGreaterThan(5);
    for (const { t, r } of all)
      for (const size of [PHONES[0]!, WIDE[0]!]) {
        const { rig, camera, run } = settle(t.hole, t.ball, t.plan.plan.aimDeg, size);
        rig.follow(r, t.plan.plan.aimDeg, false);
        const T = landing(r);
        let s = 0;
        run(Math.min(r.duration, T + 1.5), () => {
          const label = `${t.id} ${t.tee} ${size.join('x')} at ${(s / T).toFixed(2)}`;
          rig.setShotTime((s += 1 / 30));
          const o = Math.min(r.track.length / 4 - 1, Math.round((s - 1 / 30) * 120)) * 4;
          const u = new THREE.Vector3(r.track[o + 1], r.track[o + 2]!, r.track[o + 3]).project(camera);
          expect(Math.max(Math.abs(u.x), Math.abs(u.y)), label).toBeLessThan(0.93);
          const up = Math.asin(-camera.matrixWorld.elements[9]!) / DEG + camera.fov / 2;
          if (s > 1.2 && s < T * 0.5) expect(up, label).toBeGreaterThan(3);
          const p = camera.position;
          if (t.hole.ground.contains(p.x, p.z, 2))
            expect(p.y - t.hole.ground.height(p.x, p.z), label).toBeGreaterThan(0.4);
        });
      }
  });

  it('flies smoothly: no jerk on the way', () => {
    for (const { t, r } of drops()) {
      const { rig, camera, run } = settle(t.hole, t.ball, t.plan.plan.aimDeg, PHONES[0]!);
      rig.follow(r, t.plan.plan.aimDeg, false);
      let [s, was, v] = [0, camera.position.clone(), new THREE.Vector3()];
      let worst = 0;
      run(Math.min(r.duration, landing(r) + 1.5), () => {
        rig.setShotTime((s += 1 / 30));
        const now = camera.position.clone().sub(was).multiplyScalar(30);
        if (s > 0.5) worst = Math.max(worst, now.distanceTo(v) * 30);
        [was, v] = [camera.position.clone(), now];
      });
      expect(worst, `${t.id} ${t.tee}`).toBeLessThan(40);
    }
  });
});
