import { describe, expect, it } from 'vitest';
import { Heightfield } from '../src/course/heightfield.ts';
import { Hole } from '../src/course/hole.ts';
import { Surface, type SurfaceId } from '../src/course/surfaces.ts';
import { TreeSet } from '../src/course/trees.ts';
import type { HoleJson } from '../src/course/types.ts';
import {
  airFor,
  carryOf,
  club,
  CLUBS,
  expectedStrokes,
  fixtures,
  launchFor,
  lieAt,
  makeWind,
  perfect,
  planTo,
  playsLike,
  puttLine,
  RADIUS,
  relief,
  seeded,
  simulate,
  spread,
  steady,
  unplayable,
} from '../src/physics/index.ts';
import { greenRoll } from '../src/physics/turf.ts';
import type { ClubId, Env, Lie, Obstacle, ShotPlan, ShotType, V3 } from '../src/physics/types.ts';

const YD = 0.9144;
const FT = 0.3048;
const MPH = 0.44704;

type Ground = (x: number, z: number) => number;
type Tree = { x: number; z: number; h: number; r: number; kind: number };

/** A made-up hole: one surface all over, or by position; any ground; a few trees. */
function site(
  surface: SurfaceId | ((x: number, z: number) => SurfaceId),
  ground: Ground = () => 100,
  trees: Tree[] = [],
  size = 1024,
): Hole {
  const n = size + 1;
  const d = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) d[j * n + i] = ground(i - size / 2, j - size / 2);
  const raw = new Uint8Array(trees.length * 8);
  const v = new DataView(raw.buffer);
  trees.forEach((t, i) => {
    v.setInt16(i * 8, t.x * 50, true);
    v.setInt16(i * 8 + 2, t.z * 50, true);
    raw.set([t.h * 5, t.r * 50, t.kind, 0], i * 8 + 4);
  });
  const json = {
    id: 'site',
    size,
    pins: [[0, 0, ground(0, 0)]],
    tees: {},
    buildings: [],
  } as unknown as HoleJson;
  const blank = new Uint8Array(size * size);
  const hole = new Hole(
    json,
    new Heightfield(d, n, size),
    new TreeSet(raw, size),
    [blank, blank, blank, blank],
    [],
    [],
    blank,
  );
  hole.surfaceAt = typeof surface === 'function' ? surface : () => surface;
  return hole;
}

const SEA = { ...airFor(0, 25, 0.5), ball: 1 };
const still = (o: Partial<Env> = {}): Env => ({
  air: SEA,
  wind: () => [0, 0, 0],
  obstacles: [],
  stimp: 10,
  wet: 0.4,
  ...o,
});
const plan = (id: ClubId, o: Partial<ShotPlan> = {}): ShotPlan => ({
  club: id,
  type: id === 'pt' ? 'putt' : 'full',
  aimDeg: 0,
  power: 1,
  shape: 0,
  height: 0,
  ...o,
});
const FLAT: Lie = {
  surface: Surface.fairway,
  quality: 'clean',
  up: 0,
  side: 0,
  speed: 1,
  launch: 0,
  spin: 1,
  error: 1,
  blocked: false,
  label: '',
};
const turf = site(Surface.fairway);
const green = site(Surface.green);
const hit = (hole: Hole, env: Env, p: ShotPlan, from: V3 = [0, 100, 300], opts = {}, lie = FLAT) =>
  simulate(hole, env, from, launchFor(p, lie, perfect(p)), opts);

describe('flight against the reference model (research 2.4, 3.1, 3.2)', () => {
  const table: [ClubId, carry: number, apex: number, land: number, run: number][] = [
    ['dr', 272.2, 33.2, 39.5, 22.9],
    ['3w', 246.1, 31.1, 42.7, 17],
    ['5w', 231.0, 32.0, 45.5, 13],
    ['4h', 220.6, 31.0, 45.3, 13],
    ['4i', 203.6, 29.0, 45.1, 13],
    ['5i', 193.4, 29.6, 46.5, 11],
    ['6i', 182.6, 31.8, 49.0, 8],
    ['7i', 169.1, 32.0, 50.1, 6],
    ['8i', 159.3, 32.0, 50.8, 5],
    ['9i', 148.2, 31.5, 51.4, 4],
    ['pw', 134.7, 31.7, 52.9, 3],
    ['gw', 122, 29, 52, 3],
    ['sw', 109, 27, 52, 3],
    ['lw', 89, 22, 51, 3],
  ];
  it.each(table)('%s carries %d yd', (id, carry, apex, land, run) => {
    const r = hit(turf, still(), plan(id));
    expect(Math.abs(r.carry / YD / carry - 1)).toBeLessThan(0.01);
    expect(Math.abs(r.apex / YD - apex)).toBeLessThan(0.6);
    expect(Math.abs(r.landDeg - land)).toBeLessThan(0.7);
    expect(Math.abs((r.total - r.carry) / YD - run)).toBeLessThan(1);
    expect(Math.abs(r.side)).toBeLessThan(0.01);
    expect(r.penalty).toBeNull();
  });

  it('goes farther and lands flatter at 7,350 ft', () => {
    const air = airFor(7350 * FT, (70 - 32) / 1.8);
    expect(air.rho).toBeCloseTo(0.91, 2);
    const r = hit(turf, still({ air }), plan('dr'));
    expect(Math.abs(r.carry / YD / 291.7 - 1)).toBeLessThan(0.01);
    expect(r.landDeg).toBeCloseTo(32, 0);
    expect((r.total - r.carry) / YD).toBeGreaterThan(33);
    for (const [id, carry] of [
      ['5i', 207],
      ['7i', 181],
      ['pw', 142],
    ] as const)
      expect(Math.abs(carryOf(id, air) / YD / carry - 1), id).toBeLessThan(0.01);
    // A cold ball is a slow ball.
    expect(airFor(2240, 0).ball).toBeLessThan(0.99);
  });

  it('answers to wind as the table says', () => {
    const air = airFor(7350 * FT, (70 - 32) / 1.8);
    const blow = (from: number, mph: number, id: ClubId) =>
      hit(turf, still({ air, wind: makeWind({ from, speed: mph * MPH, gust: 0 }) }), plan(id));
    const rows: [number, ClubId, head: number, tail: number, cross: number][] = [
      [5, 'dr', 287, 295, 7],
      [10, 'dr', 281, 298, 13],
      [20, 'dr', 266, 301, 26],
      [10, '6i', 185, 201, 13],
      [20, '6i', 166, 201, 26],
      [10, 'pw', 132, 148, 11],
      [20, 'pw', 115, 150, 22],
    ];
    for (const [mph, id, head, tail, cross] of rows) {
      expect(Math.abs(blow(0, mph, id).carry / YD - head), `${id} head ${mph}`).toBeLessThan(2);
      expect(Math.abs(blow(180, mph, id).carry / YD - tail), `${id} tail ${mph}`).toBeLessThan(2);
      const land = blow(270, mph, id).events[0]!.at;
      expect(Math.abs(land[0] / YD - cross), `${id} cross ${mph}`).toBeLessThan(1.5);
    }
  });

  it('curves with face to path, and a planned shape comes back to the line', () => {
    const curve = (id: ClubId, faceDeg: number) => {
      const p = plan(id);
      const l = launchFor(p, FLAT, { ...perfect(p), faceDeg });
      return simulate(turf, still(), [0, 100, 300], { ...l, azDeg: 0 }).events[0]!.at[0] / YD;
    };
    expect(curve('dr', 2)).toBeCloseTo(18.7, 0);
    expect(curve('dr', 5)).toBeCloseTo(41.2, 0);
    expect(curve('6i', 5)).toBeCloseTo(19.1, 0);
    for (const id of ['dr', '5i', 'pw'] as const) {
      for (const shape of [-2, -1, 1, 2] as const) {
        const r = hit(turf, still({ air: airFor(2240, 15) }), plan(id, { shape }));
        const bow = Math.max(
          ...Array.from({ length: r.track.length / 4 }, (_, i) => r.track[i * 4 + 1]! * -Math.sign(shape)),
        );
        expect(Math.abs(r.events[0]!.at[0]), `${id} ${shape} lands on line`).toBeLessThan(1.5);
        expect(bow, `${id} ${shape} bows the other way first`).toBeGreaterThan(0.3 * Math.abs(shape));
      }
    }
  });

  it('gusts vary around the mean, come from the seed, and have no seam', () => {
    const w = makeWind({ from: 90, speed: 6, seed: 9 });
    const again = makeWind({ from: 90, speed: 6, seed: 9 });
    let sum = 0;
    let last = NaN;
    for (let i = 0; i < 4000; i++) {
      const [x, y, z] = w(0, 0, 0, i / 10);
      const v = Math.hypot(x, z);
      expect(y).toBe(0);
      expect(again(0, 0, 0, i / 10)[0]).toBe(x);
      if (i) expect(Math.abs(v - last)).toBeLessThan(1.6);
      last = v;
      sum += v;
    }
    expect(sum / 4000).toBeGreaterThan(5);
    expect(sum / 4000).toBeLessThan(7);
    expect(w.steady(5, 5, 5, 77)[0]).toBeCloseTo(-6, 6);
    expect(steady({ ...still(), wind: w }).wind(0, 0, 0, 50)[0]).toBeCloseTo(-6, 6);
  });

  it('is weaker near the ground and in the lee of trees', () => {
    const trees: Tree[] = [];
    for (let x = -60; x <= -20; x += 5)
      for (let z = -60; z <= 60; z += 5) trees.push({ x, z, h: 20, r: 2.5, kind: 0 });
    const w = makeWind({ from: 270, speed: 8, gust: 0 }).over(site(Surface.meadow, () => 100, trees));
    const at = (x: number, up: number) => w(x, 100 + up, 0, 0)[0];
    expect(at(300, 10)).toBeCloseTo(8, 1);
    expect(at(300, 2) / 8).toBeCloseTo(0.73, 1);
    expect(at(0, 8)).toBeLessThan(0.6 * at(300, 8));
    expect(at(0, 40)).toBeCloseTo(at(300, 40), 3);
    expect(at(-90, 8)).toBeCloseTo(at(300, 8), 3);
  });
});

describe('bounce and roll (research 5)', () => {
  /** A ball arriving at `v` m/s, `deg` below the horizontal. Yards from the pitch mark. */
  const arrive = (hole: Hole, wet: number, v: number, deg: number, spin: number) => {
    const r = simulate(hole, still({ wet }), [0, 100 + RADIUS + 0.001, 300], {
      speed: v,
      launchDeg: -deg,
      azDeg: 0,
      spinRpm: spin,
      axisDeg: 0,
    });
    return -(r.end[2] - r.events[0]!.at[2]) / YD;
  };
  it.each<
    [string, Hole, wet: number, v: number, deg: number, spin: number, yards: number, tolerance: number]
  >([
    ['fairway, driver', turf, 0.4, 28.6, 36, 2250, 27.5, 2],
    ['soaked fairway, driver', turf, 1, 28.6, 36, 2250, 6.6, 1],
    ['dry fairway at 30 degrees', turf, 0, 30.5, 30, 2500, 52, 4],
    ['fairway at 30 degrees', turf, 0.4, 30.5, 30, 2500, 39, 3],
    ['dry green, 5-iron', green, 0, 25.3, 44, 4550, 11.6, 1],
    ['green, 5-iron', green, 0.4, 25.3, 44, 4550, 6.4, 1],
    ['soaked green, 5-iron', green, 1, 25.3, 44, 4550, 0.8, 1],
    ['dry green, sand wedge', green, 0, 23.5, 51, 9000, 1.0, 0.7],
    ['green, sand wedge spins back', green, 0.4, 23.5, 51, 9000, -0.5, 0.7],
  ])('%s', (_, hole, wet, v, deg, spin, yards, tolerance) => {
    expect(Math.abs(arrive(hole, wet, v, deg, spin) - yards)).toBeLessThan(tolerance);
  });

  it('sand and mat stop the ball, stone does not', () => {
    const run = (s: SurfaceId) => {
      const r = hit(site(s), still(), plan('7i'), [0, 100, 400]);
      return (r.total - r.carry) / YD;
    };
    expect(run(Surface.sand)).toBeLessThan(1);
    expect(run(Surface.mat)).toBeLessThan(1);
    expect(run(Surface.rough)).toBeLessThan(4);
    expect(run(Surface.rock)).toBeGreaterThan(40);
    expect(run(Surface.paved)).toBeGreaterThan(run(Surface.rock));
  });

  it('rests one radius above the ground, on a slope too steep to hold it rolls down', () => {
    const slope = site(Surface.fairway, (x) => 200 - 0.3 * x);
    const r = simulate(slope, still(), [0, 0, 0], {
      speed: 0.1,
      launchDeg: 0,
      azDeg: 90,
      spinRpm: 0,
      axisDeg: 0,
    });
    expect(r.end[0]).toBeGreaterThan(20);
    expect(r.duration).toBeLessThan(60);
    const hold = site(Surface.meadow, (x) => 200 - 0.3 * x);
    const q = simulate(hold, still(), [0, 0, 0], {
      speed: 0.5,
      launchDeg: 0,
      azDeg: 90,
      spinRpm: 0,
      axisDeg: 0,
    });
    expect(q.end[0]).toBeLessThan(0.5);
    expect(q.end[1]).toBeCloseTo(hold.ground.height(q.end[0], q.end[2]) + RADIUS, 6);
  });
});

describe('putting (research 6)', () => {
  const putt = (
    hole: Hole,
    stimp: number,
    d: number,
    o: Partial<ShotPlan> = {},
    from: V3 = [0, 100, 0],
    opts = {},
  ) =>
    hit(hole, still({ stimp }), plan('pt', { power: 1, puttRange: d, ...o }), from, { putt: true, ...opts });

  it.each([8, 10, 12, 13])('rolls the length it was given at stimp %d', (stimp) => {
    for (const d of [0.5, 2, 5, 12, 25, 50]) {
      const r = putt(green, stimp, d);
      expect(Math.abs(r.total - d), `${d} m`).toBeLessThan(0.03 * d + 0.03);
      expect(r.carry).toBeNaN();
      expect(r.events.map((e) => e.kind)).toEqual(['rest']);
    }
  });

  it('a stimpmeter reads the stimp', () => {
    // Released rolling at 1.83 m/s.
    const r = simulate(green, still({ stimp: 10 }), [0, 0, 0], {
      speed: 1.83,
      launchDeg: 0,
      azDeg: 0,
      spinRpm: (-1.83 / RADIUS) * (30 / Math.PI),
      axisDeg: 0,
    });
    expect(r.total / FT).toBeCloseTo(10, 0);
  });

  it('breaks as the table says', () => {
    for (const [stimp, pct, cm] of [
      [8, 2, 22],
      [10, 1, 13],
      [10, 2, 27],
      [10, 3, 42],
      [12, 2, 33],
      [12, 4, 71],
    ] as const) {
      const hole = site(Surface.green, (x) => 100 + (x * pct) / 100);
      const read = puttLine(hole, still({ stimp }), [0, 100, 3], [0, 100, 0])!;
      const aim = Math.tan((read.aimDeg * Math.PI) / 180) * 300;
      // Aim up the hill, which is to the right.
      expect(Math.abs(aim - cm), `stimp ${stimp}, ${pct}%`).toBeLessThan(0.09 * cm + 1);
      const r = hit(
        hole,
        still({ stimp }),
        plan('pt', { aimDeg: read.aimDeg, power: read.power, puttRange: read.puttRange }),
        [0, 100, 3],
        { putt: true, pin: [0, 100, 0] },
      );
      expect(r.holed).toBe(true);
      expect(read.points.length).toBeGreaterThan(10);
      const last = read.points[read.points.length - 1]!;
      expect(Math.hypot(last[0], last[2])).toBeLessThan(0.05);
    }
  });

  it('plays longer uphill', () => {
    // 5 m up 2% at stimp 10 plays 6.3 m if it rolled all the way; the slide at the start takes less from the slope.
    const up = site(Surface.green, (_, z) => 100 - 0.02 * z);
    expect(Math.abs(playsLike(up, still(), [0, 100, 5], [0, 100, 0]) - 6.2)).toBeLessThan(0.2);
    expect(playsLike(up, still(), [0, 100, -5], [0, 100, 0])).toBeLessThan(4);
  });

  it('the hole catches slow balls and centred ones', () => {
    const at = (off: number, v: number, obstacles: Obstacle[] = []) =>
      simulate(
        green,
        still({ obstacles }),
        [off, 0, 0.0545],
        { speed: v, launchDeg: 0, azDeg: 0, spinRpm: (-v / RADIUS) * (30 / Math.PI), axisDeg: 0 },
        { pin: [0, 100, 0] },
      );
    for (const [cm, most] of [
      [0, 1.63],
      [1, 1.57],
      [2, 1.41],
      [3, 1.13],
      [4, 0.74],
    ] as const) {
      expect(at(cm / 100, most * 0.96).holed, `${cm} cm`).toBe(true);
      const r = at(cm / 100, most * 1.08);
      expect(r.holed, `${cm} cm`).toBe(false);
      expect(r.events.some((e) => e.kind === 'lip')).toBe(true);
    }
    // A lip-out turns toward the side the hole was on.
    expect(at(0.03, 1.3).end[0]).toBeLessThan(0);
    // The flagstick helps a firm putt.
    const stick = fixtures(green, [0, 100, 0]);
    expect(at(0, 3, stick).holed).toBe(true);
    expect(at(0, 3).holed).toBe(false);
    const down = at(0, 1).end;
    expect(down[1]).toBeCloseTo(100 - 0.1016 + RADIUS, 3);
    expect(Math.hypot(down[0], down[2])).toBeLessThan(0.054);
  });

  it('mercy widens the catch, maxTime stops the clock', () => {
    const roll = (v: number, o: object) =>
      simulate(
        green,
        still(),
        [0, 0, 0.0545],
        { speed: v, launchDeg: 0, azDeg: 0, spinRpm: (-v / RADIUS) * (30 / Math.PI), axisDeg: 0 },
        { pin: [0, 100, 0], ...o },
      );
    expect(roll(1.75, {}).holed).toBe(false);
    expect(roll(1.75, { mercy: 1.15 }).holed).toBe(true);
    const cut = hit(turf, still(), plan('dr'), [0, 100, 300], { maxTime: 9 });
    expect(cut.duration).toBeCloseTo(9, 1);
    expect(cut.events[cut.events.length - 1]!.kind).toBe('rest');
  });

  it('a wedge that drops from the sky into the hole stays there', () => {
    const r = simulate(
      green,
      still(),
      [0, 104, 0],
      { speed: 0.01, launchDeg: 0, azDeg: 0, spinRpm: 0, axisDeg: 0 },
      { pin: [0, 100, 0] },
    );
    expect(r.holed).toBe(true);
    expect(r.next).toEqual(r.end);
  });
});

describe('things in the way (research 8.4)', () => {
  const wood = (kind: number, h = 20, r = 2) => site(Surface.forest, () => 100, [{ x: 0, z: 0, h, r, kind }]);
  const past = (hole: Hole, y: number, x: number, seed?: number, v = 40) =>
    simulate(
      hole,
      still(),
      [x, y, 6],
      { speed: v, launchDeg: 0, azDeg: 0, spinRpm: 0, axisDeg: 0 },
      seed === undefined ? {} : { seed },
    );

  it('a trunk sends the ball back', () => {
    for (let seed = 0; seed < 40; seed++) {
      const r = past(wood(0), 102, 0, seed);
      expect(r.events[0]!.kind).toBe('trunk');
      expect(r.events[0]!.speed).toBeGreaterThan(38);
      expect(r.end[2]).toBeGreaterThan(0.1);
    }
    // Half a metre to the side it flies by.
    expect(past(wood(0), 102, 0.5, 1).events[0]!.kind).toBe('bounce');
  });

  it.each([
    [0, 0.12],
    [1, 0.35],
    [2, 0.04],
  ])('crowns of kind %d touch about as many balls as they should', (kind, kappa) => {
    // A tall tree with a wide crown, crossed off the trunk near the bottom of the crown.
    const hole = wood(kind, 30, 4);
    const y = 100 + 30 * (kind === 0 ? 0.47 : kind === 1 ? 0.15 : 0.38);
    let touched = 0;
    const n = 600;
    for (let seed = 0; seed < n; seed++)
      if (past(hole, y, 1.2, seed, 60).events[0]!.kind === 'canopy') touched++;
    const chord = 7.2;
    const expected = 1 - Math.exp(-kappa * chord);
    expect(Math.abs(touched / n - expected)).toBeLessThan(0.1);
  });

  it('without a seed a crown stops the ball only where a hit is likely', () => {
    expect(past(wood(0), 111, 1.2).events[0]!.kind).toBe('bounce');
    expect(past(wood(1, 25, 4), 106, 1.2).events[0]!.kind).toBe('canopy');
  });

  it.each([false, true])(
    'walls and roofs keep the ball out, whichever way round they are drawn (%s)',
    (other) => {
      const poly: [number, number][] = [
        [-8, -5],
        [8, -5],
        [8, 5],
        [-8, 5],
        [-8, -5],
      ];
      if (other) poly.reverse();
      const house: Obstacle = { id: 'inn', kind: 'building', at: [0, 100, 0], radius: 9.5, height: 6, poly };
      const env = still({ obstacles: [house] });
      const within = (p: V3) => Math.abs(p[0]) < 8 && Math.abs(p[2]) < 5;
      const r = seeded(4);
      let struck = 0;
      for (let i = 0; i < 400; i++) {
        const a = r() * 360;
        const from: V3 = [-Math.sin((a * Math.PI) / 180) * 30, 100, Math.cos((a * Math.PI) / 180) * 30];
        const s = simulate(
          turf,
          env,
          from,
          {
            speed: 8 + 25 * r(),
            launchDeg: 70 * r(),
            azDeg: a + 20 * (r() - 0.5),
            spinRpm: 3000,
            axisDeg: 0,
          },
          { seed: i },
        );
        if (s.events.some((e) => e.kind === 'building')) struck++;
        expect(within(s.end), `${i} ${s.end}`).toBe(false);
        for (let o = 0; o < s.track.length; o += 4) {
          const p: V3 = [s.track[o + 1]!, s.track[o + 2]!, s.track[o + 3]!];
          if (p[1] < 105.9) expect(within([p[0] * 1.002, 0, p[2] * 1.002]), `${i} at ${p}`).toBe(false);
        }
      }
      expect(struck).toBeGreaterThan(200);
    },
  );

  it('a ball that rolls down against a wall or a trunk leans on it without trembling', () => {
    const slope: Ground = (x) => 200 - 0.2 * x;
    const poly: [number, number][] = [
      [10, -20],
      [20, -20],
      [20, 20],
      [10, 20],
    ];
    const house: Obstacle = { id: 'inn', kind: 'building', at: [15, 198, 0], radius: 23, height: 8, poly };
    const roll = { speed: 2, launchDeg: 0, azDeg: 90, spinRpm: 0, axisDeg: 0 };
    const walled = simulate(site(Surface.fairway, slope), still({ obstacles: [house] }), [0, 0, 0], roll);
    const treed = simulate(
      site(Surface.fairway, slope, [{ x: 10, z: 0, h: 25, r: 2, kind: 0 }]),
      still(),
      [0, 0, 0],
      roll,
    );
    for (const r of [walled, treed]) {
      const t = r.track;
      let turns = 0;
      for (let o = Math.max(8, t.length - 480); o < t.length; o += 4)
        if ((t[o + 1]! - t[o - 3]!) * (t[o - 3]! - t[o - 7]!) < 0) turns++;
      expect(r.end[0]).toBeGreaterThan(9.5);
      expect(r.end[0]).toBeLessThan(10);
      expect(turns).toBeLessThan(4);
    }
  });

  it('an eruption throws the ball up and aside', () => {
    const env = still({
      obstacles: [{ id: 'beehive', kind: 'geyser', at: [0, 100, 0], radius: 1.5, height: 45 }],
    });
    const l = { speed: 25, launchDeg: 25, azDeg: 0, spinRpm: 5000, axisDeg: 0 };
    const calm = simulate(turf, still(), [0, 100, 12], l);
    const r = simulate(turf, env, [0, 100, 12], l, { seed: 2 });
    expect(r.events[0]).toMatchObject({ kind: 'geyser', ref: 'beehive' });
    expect(r.apex).toBeGreaterThan(calm.apex);
    expect(r.duration).toBeLessThan(40);
  });

  it('a ball among bison costs a stroke and is dropped well away; a ball near them is moved free', () => {
    const herd: Obstacle = { id: 'bison-1', kind: 'herd', at: [0, 100, 0], radius: 15, height: 1.8 };
    const env = still({ obstacles: [herd] });
    const r = simulate(
      site(Surface.meadow),
      env,
      [0, 100, 100],
      { speed: 41, launchDeg: 45, azDeg: 0, spinRpm: 6000, axisDeg: 0 },
      { seed: 1 },
    );
    expect(r.events.some((e) => e.kind === 'herd' && e.ref === 'bison-1')).toBe(true);
    expect(r.penalty).toBe('wildlife');
    expect(Math.hypot(r.next[0], r.next[2])).toBeGreaterThanOrEqual(38);
    const near = simulate(
      site(Surface.meadow),
      env,
      [0, 100, 48],
      { speed: 14, launchDeg: 45, azDeg: 0, spinRpm: 6000, axisDeg: 0 },
      { seed: 1 },
    );
    expect(Math.hypot(near.end[0], near.end[2])).toBeLessThan(38);
    expect(near.penalty).toBeNull();
    expect(Math.hypot(near.next[0], near.next[2])).toBeGreaterThanOrEqual(38);
    expect(relief(site(Surface.meadow), env, near).free).toBe(true);
    // Bears need 91 metres.
    const bear = still({ obstacles: [{ ...herd, id: 'grizzly-1', radius: 4 }] });
    const far = simulate(
      site(Surface.meadow),
      bear,
      [0, 100, 100],
      { speed: 14, launchDeg: 45, azDeg: 0, spinRpm: 6000, axisDeg: 0 },
      { seed: 1 },
    );
    expect(Math.hypot(far.next[0], far.next[2])).toBeGreaterThanOrEqual(95);
  });
});

describe('rules (design 3)', () => {
  const env = still();
  const toHole = (p: V3) => Math.hypot(p[0], p[2]);

  it('water: a stroke, and a drop behind where it went in', () => {
    const pond = site((_, z) => (z < 80 && z > 40 ? Surface.water : Surface.fairway));
    const r = hit(pond, env, plan('sw', { power: 0.9 }), [3, 100, 150]);
    expect(r.events[r.events.length - 1]!.kind).toBe('splash');
    expect(r.penalty).toBe('water');
    expect(r.end[1]).toBeCloseTo(100 + RADIUS, 3);
    expect(r.next[2]).toBeGreaterThan(80);
    expect(r.next[2]).toBeLessThan(86);
    expect(r.duration).toBeCloseTo(r.events[r.events.length - 1]!.t, 1);
  });

  it('water: the drop is on even ground, not on the brink of the bank', () => {
    // The ground falls to a river from z = 84 on, by a fifth.
    const bank = (z: number) => 100 - Math.max(0, Math.min(0.8, (84 - z) * 0.2));
    const river = site(
      (_, z) => (z < 80 && z > 40 ? Surface.water : Surface.meadow),
      (_, z) => bank(z),
    );
    const r = hit(river, env, plan('sw', { power: 0.9 }), [3, 100, 150]);
    expect(r.penalty).toBe('water');
    const lie = lieAt(river, r.next[0], r.next[2], 0, () => 0);
    expect(Math.hypot(lie.up, lie.side)).toBeLessThan(4);
    expect(r.next[2]).toBeGreaterThan(80);
    expect(r.next[2]).toBeLessThan(90);
  });

  it('hot ground: a stroke, and the nearest safe place no nearer the hole', () => {
    const basin = site((x, z) =>
      Math.hypot(x - 5, z - 60) < 25
        ? Math.hypot(x - 5, z - 60) < 8
          ? Surface.hotwater
          : Surface.sinter
        : Surface.fairway,
    );
    const pool = hit(basin, env, plan('sw', { power: 0.86 }), [0, 100, 150]);
    expect(pool.events[pool.events.length - 1]!.kind).toBe('scald');
    const crust = hit(basin, env, plan('sw', { power: 1, type: 'pitch', aimDeg: 3 }), [0, 100, 130]);
    for (const r of [pool, crust]) {
      expect(r.penalty).toBe('thermal');
      expect(Math.hypot(r.next[0] - 5, r.next[2] - 60)).toBeGreaterThan(26);
      expect(toHole(r.next)).toBeGreaterThanOrEqual(toHole(r.end) - 0.01);
    }
  });

  it('out of bounds: a stroke, from the same spot', () => {
    const r = hit(turf, env, plan('dr'), [0, 100, -350]);
    expect(r.events[r.events.length - 1]!.kind).toBe('out');
    expect(r.penalty).toBe('out');
    expect(r.next).toEqual(r.start);
  });

  it('boardwalk, road and walls: free relief', () => {
    const walk = site((x) => (Math.abs(x) < 1.5 ? Surface.boardwalk : Surface.meadow));
    const r = simulate(walk, env, [0, 100, 60], {
      speed: 0.2,
      launchDeg: 1,
      azDeg: 0,
      spinRpm: 0,
      axisDeg: 0,
    });
    expect(r.penalty).toBeNull();
    expect(Math.abs(r.next[0])).toBeGreaterThan(1.5);
    expect(Math.hypot(r.next[0] - r.end[0], r.next[2] - r.end[2])).toBeLessThan(3);
    const q = unplayable(turf, env, [0, 100, 50], [0, 100, 200]);
    expect(q).toMatchObject({ penalty: 'unplayable', strokes: 1 });
    expect(toHole(q.next)).toBeGreaterThanOrEqual(50 - 1e-6);
  });

  it('a drop away from a trunk leaves it behind, however thin it is', () => {
    // A young pine a metre from the ball, on the way to the hole.
    const wood = site(Surface.forest, () => 100, [{ x: 0, z: 49, h: 6, r: 0.6, kind: 1 }]);
    expect(lieAt(wood, 0, 50, 0, () => 0.1).blocked).toBe(true);
    const { next } = unplayable(wood, env, [0, 100, 50], [0, 100, 200]);
    for (let aim = 0; aim < 360; aim += 10)
      expect(lieAt(wood, next[0], next[2], aim, () => 0.1).blocked, `toward ${aim}`).toBe(false);
  });
});

describe('lies and launch (research 7, 9.4)', () => {
  it('slopes tilt the launch', () => {
    // Rises 10% toward the north and 5% toward the east.
    const hole = site(Surface.fairway, (x, z) => 100 - 0.1 * z + 0.05 * x);
    const north = lieAt(hole, 0, 0, 0, () => 0);
    expect(north.up).toBeCloseTo(5.71, 1);
    expect(north.side).toBeCloseTo(2.86, 1);
    const east = lieAt(hole, 0, 0, 90, () => 0);
    expect(east.up).toBeCloseTo(2.86, 1);
    expect(east.side).toBeCloseTo(-5.71, 1);
    expect(east.label).toBe('Fairway, ball below your feet');
    expect(lieAt(hole, 0, 0, 90, () => 0, undefined, true).label).toBe('Fairway, ball above your feet');
    const l = launchFor(plan('7i'), north, perfect(plan('7i')));
    expect(l.launchDeg).toBeGreaterThan(club('7i').launch + 3);
    // Ball above the feet of a right-hander: it starts and curves left.
    expect(l.azDeg).toBeGreaterThan(350);
    expect(l.axisDeg).toBeLessThan(0);
    expect(l.aimDeg).toBe(0);
  });

  it('says what is wrong with a bad lie', () => {
    const cliff = site(Surface.rock, (x) => 500 - 0.6 * x);
    expect(lieAt(cliff, 0, 0, 90, () => 0.5).blocked).toBe(true);
    const tree = site(Surface.forest, () => 100, [{ x: 0, z: -0.4, h: 25, r: 2, kind: 1 }]);
    expect(lieAt(tree, 0, 0, 0, () => 0.1)).toMatchObject({
      blocked: true,
      label: 'Forest floor, on pine needles, a trunk in the way',
    });
    expect(lieAt(tree, 0, 0, 180, () => 0.1)).toMatchObject({ blocked: false });
    const seen = new Set(
      Array.from({ length: 20 }, (_, i) => lieAt(site(Surface.rough), 0, 0, 0, () => i / 20).quality),
    );
    expect([...seen].sort()).toEqual(['down', 'flier', 'sitting']);
  });

  it('a hard, steep landing in sand may plug, and the next lie knows', () => {
    const beach = site(Surface.sand);
    const p = plan('sw');
    let plugs = 0;
    for (let seed = 0; seed < 300; seed++) {
      const r = simulate(beach, still(), [0, 100, 200], launchFor(p, FLAT, perfect(p)), { seed });
      const lie = lieAt(beach, r.end[0], r.end[2], 0, () => 0.5, r);
      if (lie.quality === 'plugged') {
        plugs++;
        expect(r.end[0]).toBeCloseTo(r.events[0]!.at[0], 5);
        expect(lie.speed).toBe(0.55);
      }
    }
    expect(plugs).toBeGreaterThan(45);
    expect(plugs).toBeLessThan(110);
  });

  it('every shot type of every club flies, and short ones stay short', () => {
    const got = new Map<string, number>();
    for (const c of CLUBS) {
      for (const type of c.types) {
        const p = plan(c.id, { type, puttRange: 10 });
        const r = hit(turf, still({ air: airFor(2240, 15) }), p, [0, 100, 300], { putt: type === 'putt' });
        expect(r.total, `${c.id} ${type}`).toBeGreaterThan(3);
        got.set(`${c.id} ${type}`, r.carry / YD);
      }
    }
    const of = (id: ClubId, t: ShotType) => got.get(`${id} ${t}`)!;
    expect(of('sw', 'pitch')).toBeLessThan(65);
    expect(of('sw', 'chip')).toBeLessThan(20);
    expect(of('7i', 'knockdown')).toBeLessThan(of('7i', 'full'));
    expect(hit(turf, still(), plan('sw', { type: 'flop' })).landDeg).toBeGreaterThan(50);
    expect(hit(turf, still(), plan('4i', { type: 'stinger' })).apex).toBeLessThan(
      0.6 * hit(turf, still(), plan('4i')).apex,
    );
  });

  it('half power carries about half as far', () => {
    const k = (power: number) =>
      hit(turf, still(), plan('7i', { power })).carry / hit(turf, still(), plan('7i')).carry;
    expect(Math.abs(k(0.5) - 0.55)).toBeLessThan(0.05);
    expect(Math.abs(k(0.7) - 0.76)).toBeLessThan(0.05);
  });
});

describe('planning', () => {
  const env = still({ air: airFor(2240, 15), wind: makeWind({ from: 200, speed: 5, gust: 0 }) });
  it('finds club, power and aim that finish at the target', () => {
    for (const [d, a] of [
      [6, 10],
      [20, 80],
      [45, 130],
      [80, 200],
      [110, 300],
      [150, 0],
      [190, 60],
      [230, 250],
    ] as const) {
      const target: [number, number] = [d * Math.sin(a), -d * Math.cos(a)];
      const p = planTo(turf, env, [0, 100, 0], target, FLAT);
      const r = hit(turf, env, p, [0, 100, 0]);
      expect(
        Math.hypot(r.end[0] - target[0], r.end[2] - target[1]),
        `${d} m with ${p.club} ${p.type}`,
      ).toBeLessThan(0.02 * d + 0.5);
      expect(p.club).not.toBe('dr');
    }
    // The player's own club is kept.
    expect(planTo(turf, env, [0, 100, 0], [0, -120], FLAT, '5i')).toMatchObject({ club: '5i', type: 'full' });
    // Out of reach: the longest club that suits the lie, flat out.
    expect(planTo(turf, env, [0, 100, 0], [0, -400], FLAT)).toMatchObject({ club: '3w', power: 1 });
  });

  it('plays longer uphill and into the wind', () => {
    const hill = (dir: number) => site(Surface.fairway, (_, z) => 100 - dir * 0.12 * z);
    const from = (h: Hole): V3 => [0, h.ground.height(0, 75) + RADIUS, 75];
    const pin = (h: Hole): V3 => [0, h.ground.height(0, -75), -75];
    const calm = still({ air: airFor(2240, 15) });
    const flat = playsLike(turf, calm, [0, 100, 75], [0, 100, -75]);
    expect(Math.abs(flat - 150)).toBeLessThan(1);
    // 18 m up: about 18 / tan(50 degrees) more.
    const up = playsLike(hill(1), calm, from(hill(1)), pin(hill(1)));
    expect(up).toBeGreaterThan(160);
    expect(up).toBeLessThan(175);
    expect(playsLike(hill(-1), calm, from(hill(-1)), pin(hill(-1)))).toBeLessThan(140);
    expect(
      playsLike(
        turf,
        { ...calm, wind: makeWind({ from: 0, speed: 6, gust: 0 }) },
        [0, 100, 75],
        [0, 100, -75],
      ),
    ).toBeGreaterThan(155);
  });

  it('spread widens with difficulty, with a bad lie and with the length of the club', () => {
    const wide = (['casual', 'standard', 'pro', 'sim'] as const).map(
      (d) => (Math.atan(spread('dr', FLAT, d).across / carryOf('dr', env.air)) * 180) / Math.PI,
    );
    // The table in golf-physics.md, 9.2.
    [0.8, 1.7, 2.3, 2.9].forEach((deg, i) =>
      expect(Math.abs(wide[i]! / deg - 1), `level ${i}`).toBeLessThan(0.1),
    );
    const seven = spread('7i', FLAT, 'standard');
    expect(seven.across).toBeLessThan(spread('dr', FLAT, 'standard').across);
    expect(spread('7i', { ...FLAT, error: 1.4 }, 'standard').across).toBeGreaterThan(1.3 * seven.across);
    expect(seven.along).toBeGreaterThan(0.5);
  });

  it('expects as many strokes as the published tables', () => {
    expect(expectedStrokes(0, Surface.green)).toBe(0);
    expect(expectedStrokes(8 * FT, Surface.green)).toBeCloseTo(1.52, 2);
    expect(expectedStrokes(400 * YD * 1.07, Surface.tee)).toBeCloseTo(3.99, 2);
    expect(expectedStrokes(160 * YD * 1.07, Surface.sand)).toBeCloseTo(3.28, 2);
    for (const s of [Surface.fairway, Surface.rough, Surface.forest, Surface.green]) {
      let last = 0;
      for (let d = 0.2; d < (s === Surface.green ? 40 : 60); d += 0.5) {
        expect(expectedStrokes(d, s)).toBeGreaterThanOrEqual(last);
        last = expectedStrokes(d, s);
      }
    }
  });
});

it('green speeds follow the stimpmeter', () => {
  expect(greenRoll(10)).toBeCloseTo(0.056, 6);
});

describe('a fallen trunk', () => {
  // Kind 8 is a trunk on the ground: 20 m long, 0.4 m thick, across the way to the hole.
  const log = { x: 0, z: 280, h: 20, r: 0.2 * 5, kind: 8 };
  const across = site(Surface.fairway, () => 100, [log]);

  it('is not counted as a standing tree', () => {
    expect(across.trees.count).toBe(0);
    expect(across.trees.fallen).toHaveLength(1);
  });

  it('stops a rolling ball in front of it, from either side', () => {
    const putt = (from: V3, aimDeg: number) =>
      hit(across, still(), plan('pt', { power: 0.9, aimDeg }), from, { putt: true });
    const open = hit(turf, still(), plan('pt', { power: 0.9 }), [0, 100, 283], { putt: true });
    expect(open.end[2]).toBeLessThan(279);
    expect(putt([0, 100, 283], 0).end[2]).toBeGreaterThan(280.2);
    expect(putt([0, 100, 277], 180).end[2]).toBeLessThan(279.8);
    expect(putt([0, 100, 283], 0).events.some((e) => e.kind === 'trunk')).toBe(true);
  });

  it('holds a ball that rolls down a slope against it', () => {
    const slope = site(Surface.fairway, (_, z) => 100 + z * 0.3, [log]);
    const r = hit(slope, still(), plan('pt', { power: 0.2 }), [0, 185, 283], { putt: true });
    expect(r.end[2]).toBeGreaterThan(280.1);
    expect(r.end[2]).toBeLessThan(280.5);
    expect(r.duration).toBeLessThan(8);
  });

  it('lets a ball roll along it at the speed it has', () => {
    // Down the slope and against the bark at once.
    const slope = site(Surface.fairway, (x, z) => 100 + x * 0.27 + z * 0.47, [log]);
    const from: V3 = [9, slope.ground.height(9, 280.3), 280.3];
    const { track, end } = hit(slope, still(), plan('pt', { power: 1, aimDeg: 270 }), from, { putt: true });
    const steps: number[] = [];
    for (let o = 4; o < track.length && track[o + 1]! > -8; o += 4)
      if (track[o + 1]! < 8) steps.push(track[o - 3]! - track[o + 1]!);
    expect(end[2]).toBeGreaterThan(280);
    // One knock when they meet, and then friction bit by bit: it never waits for a moment and goes on.
    const knocks = steps.slice(1).filter((d, i) => Math.abs(d - steps[i]!) > 4e-3);
    expect(knocks).toHaveLength(1);
  });

  it('lets a ball fly over it', () => {
    const over = hit(across, still(), plan('7i'), [0, 100, 300]);
    const free = hit(turf, still(), plan('7i'), [0, 100, 300]);
    expect(over.end[2]).toBeLessThan(200);
    expect(over.end).toEqual(free.end);
  });

  it('does not hold a ball that lies against it', () => {
    const away = hit(across, still(), plan('7i'), [0, 100, 280.25]);
    expect(280 - away.end[2]).toBeGreaterThan(80);
  });
});
