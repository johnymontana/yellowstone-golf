/** What the hands do to the club, what the club does to the ball, and what a lie does to both (docs/research/golf-physics.md, 7, 8.5 and 9.2). */
import { describe, expect, it } from 'vitest';
import { Surface } from '../src/course/surfaces.ts';
import { gauss, rng } from '../src/game/random.ts';
import { ASSIST, oneTap } from '../src/game/swing.ts';
import {
  airFor,
  bladed,
  drawLie,
  flat,
  launchFor,
  LEVEL,
  LOOSE,
  OVER,
  perfect,
  seeded,
  strikeOf,
  THUMB,
  WINDOWS,
  type Hands,
} from '../src/physics/index.ts';
import type { ClubId, Difficulty, Lie, ShotPlan, Swing } from '../src/physics/types.ts';

const YD = 0.9144;
const AIR = airFor(2250, 18);
const LEVELS: Difficulty[] = ['casual', 'standard', 'pro', 'sim'];
const plan = (club: ClubId, o: Partial<ShotPlan> = {}): ShotPlan => ({
  club,
  type: 'full',
  aimDeg: 0,
  power: 1,
  shape: 0,
  height: 0,
  ...o,
});
const still: Hands = { power: 1, flick: 0, cross: 0, tempo: 0, slows: 0 };
const launch = (p: ShotPlan, s: Partial<Swing> = {}, lie: Lie = LEVEL) =>
  launchFor(p, lie, { ...perfect(p), ...s });
/** Yards forward and to the right where the ball comes down on level ground. */
const lands = (p: ShotPlan, s: Partial<Swing> = {}, lie: Lie = LEVEL): { on: number; right: number } => {
  const l = launch(p, s, lie);
  const f = flat(l, AIR);
  const a = ((l.azDeg + f.angle) * Math.PI) / 180;
  return { on: (f.carry * Math.cos(a)) / YD, right: (f.carry * Math.sin(a)) / YD };
};
const sd = (x: number[]): number => {
  const m = x.reduce((a, b) => a + b, 0) / x.length;
  return Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1));
};
/** The rough as the ball may lie in it. */
const grass = (o: Partial<Lie>): Lie => ({ ...LEVEL, surface: Surface.rough, ...o });
const DOWN = grass({
  quality: 'down',
  speed: 0.9,
  spin: 0.7,
  launch: 0.5,
  error: 1.4,
  range: { speed: 0.08, spin: 0.2, jump: false },
});

describe('the hands on the club', () => {
  it('is a perfect strike when nothing goes wrong', () => {
    for (const d of LEVELS) {
      const s = strikeOf(still, WINDOWS[d]);
      expect(s).toMatchObject({ power: 1, strikeQ: 1 });
      for (const x of [s.pathDeg, s.faceDeg, s.low!, s.off!]) expect(x).toBeCloseTo(0);
    }
  });

  it('comes down fat when it is slow or dies on the way, and thin when it is quick or snatches', () => {
    const w = WINDOWS.sim;
    expect(strikeOf({ ...still, tempo: 0.5 }, w).low).toBeGreaterThan(0.3);
    expect(strikeOf({ ...still, slows: 0.5 }, w).low).toBeGreaterThan(0.3);
    expect(strikeOf({ ...still, tempo: -0.5 }, w).low).toBeLessThan(-0.3);
    expect(strikeOf({ ...still, slows: -0.5 }, w).low).toBeLessThan(-0.3);
  });

  it('asks for a steadier hand at every level', () => {
    for (const h of [
      { ...still, tempo: 0.6 },
      { ...still, slows: 0.5 },
      { ...still, flick: 8 },
      { ...still, cross: 0.09 },
    ]) {
      const cost = LEVELS.map((d) => {
        const s = strikeOf(h, WINDOWS[d]);
        return Math.abs(s.faceDeg) + 10 * Math.abs(s.low!) + Math.abs(s.off!);
      });
      for (let i = 1; i < cost.length; i++) expect(cost[i]!).toBeGreaterThan(cost[i - 1]!);
    }
  });

  it('past full the window is a third narrower and the face errs half as much again', () => {
    const w = WINDOWS.pro;
    const h = { ...still, power: 1 + OVER };
    expect(strikeOf({ ...h, tempo: w.tempoGood * 0.66 }, w).low).toBe(0);
    expect(strikeOf({ ...h, tempo: w.tempoGood * 0.7 }, w).low).toBeGreaterThan(0);
    const face = (power: number) => strikeOf({ ...still, power, cross: 0.03 }, w).faceDeg;
    expect(face(1 + OVER) / face(1)).toBeCloseTo(1.5);
  });
});

describe('the club on the ball', () => {
  it('fat takes a tenth to a third of the ball speed', () => {
    const w = WINDOWS.sim;
    const speed = (low: number) => {
      const s = strikeOf({ ...still, tempo: 0, slows: low }, w);
      return launch(plan('7i'), s).speed / launch(plan('7i')).speed;
    };
    expect(speed(0.3)).toBeGreaterThan(0.87);
    expect(speed(0.3)).toBeLessThan(0.91);
    expect(speed(1)).toBeCloseTo(0.65, 2);
  });

  it('thin flies lower, with less spin, and lands short of a clean one', () => {
    const clean = launch(plan('7i'));
    const thin = launch(plan('7i'), strikeOf({ ...still, slows: -1 }, WINDOWS.sim));
    expect(clean.launchDeg - thin.launchDeg).toBeCloseTo(5, 0);
    expect(thin.spinRpm / clean.spinRpm).toBeCloseTo(0.7, 1);
    expect(lands(plan('7i'), { low: -1, strikeQ: 0.92 }).on).toBeLessThan(lands(plan('7i')).on - 15);
  });

  it('a driver off the toe curves back, an iron loses distance', () => {
    const crossed = strikeOf({ ...still, cross: 0.1 }, WINDOWS.sim);
    const flush = { ...crossed, off: 0 };
    const [a, b] = [lands(plan('dr'), crossed), lands(plan('dr'), flush)];
    // Both miss to the right, but the gear effect brings the ball back towards its line.
    expect(b.right).toBeGreaterThan(20);
    expect(a.right).toBeLessThan(b.right * 0.75);
    expect(a.right).toBeGreaterThan(0);
    const iron = (off: number) => lands(plan('7i'), { off }).on;
    expect(iron(0) - iron(crossed.off!)).toBeGreaterThan(4);
    expect(iron(crossed.off!)).toBeCloseTo(iron(-crossed.off!), 0);
  });

  it('a driver past full is worth up to 3% ball speed, and no more', () => {
    const at = (power: number) => launch(plan('dr'), { power }).speed / launch(plan('dr')).speed;
    expect(at(1 + OVER)).toBeCloseTo(1.03, 3);
    expect(at(1 + OVER / 2)).toBeGreaterThan(1.01);
    const gain = lands(plan('dr'), { power: 1 + OVER }).on - lands(plan('dr')).on;
    expect(gain).toBeGreaterThan(6);
    expect(gain).toBeLessThan(16);
  });
});

describe('out of a bunker', () => {
  const sand: Lie = { ...LEVEL, surface: Surface.sand, speed: 0.93, spin: 0.85, launch: -0.5, error: 1.3 };
  const splash = (entry: -1 | 0 | 1) => plan('sw', { type: 'splash', sand: entry, power: 0.6 });

  it('close behind the ball spins more and flies farther, well behind it runs', () => {
    const [far, usual, close] = ([-1, 0, 1] as const).map((e) => launch(splash(e), {}, sand));
    expect(far!.spinRpm).toBeLessThan(usual!.spinRpm * 0.7);
    expect(close!.spinRpm).toBeGreaterThan(usual!.spinRpm * 1.6);
    expect(far!.speed).toBeLessThan(usual!.speed);
    expect(close!.speed).toBeGreaterThan(usual!.speed);
  });

  it('close behind the ball a thin one is bladed, well behind it is not', () => {
    const thin = { ...perfect(splash(1)), low: -0.3 };
    expect(bladed(splash(1), thin)).toBeGreaterThan(0.5);
    expect(bladed(splash(0), thin)).toBe(0);
    expect(bladed(splash(-1), thin)).toBe(0);
    expect(launch(splash(1), { low: -0.3 }, sand).speed).toBeGreaterThan(
      launch(splash(1), {}, sand).speed * 1.5,
    );
    // Only sand asks for it.
    expect(bladed(plan('sw'), thin)).toBe(0);
  });
});

describe('a lie that is not known before the swing', () => {
  it('is the same for the same seed, and stays in its range', () => {
    for (let seed = 1; seed < 200; seed++) {
      const a = drawLie(DOWN, seeded(seed));
      expect(drawLie(DOWN, seeded(seed))).toEqual(a);
      expect(Math.abs(a.speed / DOWN.speed - 1)).toBeLessThanOrEqual(0.08);
      expect(Math.abs(a.spin / DOWN.spin - 1)).toBeLessThanOrEqual(0.2001);
    }
    // On Casual the lie does what it says, and a fairway does so everywhere.
    expect(drawLie(DOWN, seeded(3), WINDOWS.casual.luck).speed).toBe(DOWN.speed);
    expect(drawLie(LEVEL, seeded(3)).speed).toBe(LEVEL.speed);
  });

  it('one flier in three jumps, 8 to 15 yards with a 7-iron', () => {
    const flier = grass({
      quality: 'flier',
      speed: 0.96,
      spin: 0.55,
      launch: 1.5,
      range: { speed: 0, spin: 0, jump: true },
    });
    const usual = lands(plan('7i'), {}, flier).on;
    const more = Array.from(
      { length: 900 },
      (_, i) => lands(plan('7i'), {}, drawLie(flier, seeded(i + 1))).on - usual,
    );
    const jumps = more.filter((x) => x > 1);
    expect(jumps.length / more.length).toBeGreaterThan(0.28);
    expect(jumps.length / more.length).toBeLessThan(0.39);
    expect(Math.min(...jumps)).toBeGreaterThan(6);
    expect(Math.max(...jumps)).toBeLessThan(17);
  });

  it('sitting down spreads the distance at least twice as much as a fairway does on Sim', () => {
    const r = rng(11);
    const strokes = (lie: Lie) =>
      Array.from({ length: 700 }, (_, i) => {
        const s = strikeOf(
          {
            power: 1 + THUMB.power * gauss(r),
            flick: THUMB.flick * gauss(r),
            cross: THUMB.cross * gauss(r),
            tempo: THUMB.tempo * gauss(r),
            slows: 0,
          },
          WINDOWS.sim,
        );
        return lands(plan('7i'), s, drawLie(lie, seeded(i + 1), WINDOWS.sim.luck)).on;
      });
    const [fairway, down] = [sd(strokes(LEVEL)), sd(strokes(DOWN))];
    expect(down).toBeGreaterThan(2 * fairway);
  });
});

describe('one tap', () => {
  it('misses to the side at least as much as an ordinary flick, at every level', () => {
    for (const d of LEVELS)
      for (const club of ['dr', '7i'] as const) {
        const [r, q] = [rng(5), rng(6)];
        const side = (make: () => Swing) =>
          sd(Array.from({ length: 900 }, () => lands(plan(club), make()).right));
        const tap = side(() => oneTap(1, false, r, d));
        const flick = side(() =>
          strikeOf(
            {
              power: 1 + LOOSE * THUMB.power * gauss(q),
              flick: LOOSE * THUMB.flick * gauss(q),
              cross: LOOSE * THUMB.cross * gauss(q),
              tempo: LOOSE * THUMB.tempo * gauss(q),
              slows: 0,
            },
            ASSIST[d],
          ),
        );
        expect(tap, `${d} ${club}`).toBeGreaterThan(flick);
      }
  });
});
