/** What each level shows before a stroke and what the card says after it (docs/adr/ADR/0084.md). */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { XZ } from '../src/course/types.ts';
import { AIDS, aidsFor, CHOICES, knownAids, ROWS, type Aids } from '../src/game/aids.ts';
import { traced } from '../src/game/card.ts';
import { buzz, MARKS, strikeBuzz } from '../src/game/feel.ts';
import { Surface } from '../src/course/surfaces.ts';
import type { Difficulty } from '../src/physics/types.ts';
import { rows } from '../src/ui/swingcard.ts';
import { PERFECT, Stand } from './stand.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const LEVELS: Difficulty[] = ['casual', 'standard', 'pro', 'sim'];
const flat = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a.at(-1)! - b.at(-1)!);

describe('the table of aids', () => {
  it('never shows more on a harder level', () => {
    for (const k of ROWS) {
      const at = LEVELS.map((d) => (CHOICES[k] as readonly string[]).indexOf(AIDS[d][k]));
      expect(at[0], k).toBe(0);
      expect(at.at(-1), k).toBe(CHOICES[k].length - 1);
      for (let i = 1; i < at.length; i++) expect(at[i]!, k).toBeGreaterThanOrEqual(at[i - 1]!);
    }
  });

  it('lets each row be set by itself, and forgets what it does not know', () => {
    const own = knownAids({ arc: 'full', ring: 'huge', nothing: 1 });
    expect(own).toEqual({ arc: 'full' });
    expect(aidsFor('sim', own)).toEqual({ ...AIDS.sim, arc: 'full' });
    expect(knownAids(undefined)).toEqual({});
    expect(knownAids(null)).toEqual({});
  });
});

describe('before a stroke', () => {
  let s: Stand;
  beforeAll(() => {
    s = new Stand();
  });
  const at = async (difficulty: Difficulty, own: Partial<Aids> = {}) => {
    s.game.change({ aids: own });
    await s.tee('hayden', { tee: 'gold', seed: 1, difficulty, condition: 'south-wind' });
    return s.planner;
  };

  it('draws the flight with the wind, without it, or not at all', async () => {
    const end = async (d: Difficulty) => {
      const p = await at(d);
      p.update(true);
      return p.preview && { off: Math.abs(p.preview.side), ring: p.landing() };
    };
    const [casual, standard, pro, sim] = [
      await end('casual'),
      await end('standard'),
      await end('pro'),
      await end('sim'),
    ];
    expect(casual!.off).toBeGreaterThan(5);
    expect(standard!.off).toBeLessThan(casual!.off * 0.6);
    expect(pro).toBeNull();
    expect(sim).toBeNull();
    // The ring of the likely miss is the wider one, by more than the level itself accounts for.
    expect(standard!.ring!.across).toBeGreaterThan(casual!.ring!.across * 1.8);
  });

  it('marks the exact power, the one for a flat and calm shot, or none', async () => {
    const exact = (await at('casual')).scale('yards');
    const p = await at('standard');
    const level = p.scale('yards');
    expect(exact.target).not.toBeNull();
    // By the yardage book: the mark stands where the gauge says the distance to the target.
    const far = flat([p.ball[0], p.ball[2]], p.target) / 0.9144;
    if (level.target! < 1) expect(Math.abs(parseInt(level.live!(level.target!)) - far)).toBeLessThan(4);
    for (const d of ['pro', 'sim'] as const) {
      const g = (await at(d)).scale('yards');
      expect(g.target).toBeNull();
      expect(g.live).toBeNull();
      expect(g.marks.map((m) => m.label)).toEqual(['1/4', '1/2', '3/4', 'Full']);
    }
  });

  it('tells what the distance plays, its parts, or nothing but the distance', async () => {
    const hud = async (d: Difficulty) => {
      await at(d);
      return s.game.hud;
    };
    const [standard, pro, sim] = [await hud('standard'), await hud('pro'), await hud('sim')];
    expect(standard.playsLike).not.toBeNull();
    expect(pro.playsLike).toBeNull();
    expect(pro.rise).not.toBe('');
    expect(sim.playsLike).toBeNull();
    expect(sim.rise).toBe('');
    for (const h of [standard, pro, sim]) expect(h.wind.words).not.toBe('');
  });

  it('says what a lie costs to the yard, as a range, or not in yards', async () => {
    const words = async (d: Difficulty) => {
      await at(d);
      const [x, z] = s.planner.target;
      const hole = s.game.hole!;
      let rough: XZ | null = null;
      for (let r = 10; r < 90 && !rough; r += 3)
        for (let a = 0; a < 360 && !rough; a += 15) {
          const q: XZ = [x + r * Math.cos((a * Math.PI) / 180), z + r * Math.sin((a * Math.PI) / 180)];
          if (hole.surfaceAt(q[0], q[1]) === Surface.rough) rough = q;
        }
      await s.at(rough!);
      return s.game.hud.lieCost;
    };
    expect(await words('casual')).toMatch(/^(\d+ yd (short|long))?$/);
    expect(await words('standard')).toMatch(/\d+ (to \d+ )?yd short/);
    expect(await words('pro')).toBe('');
    expect(await words('sim')).toBe('');
  });

  it('takes a row that the player has set over that of the level', async () => {
    const p = await at('sim', { arc: 'full', mark: 'exact' });
    p.update(true);
    expect(p.preview).not.toBeNull();
    expect(p.scale('yards').target).toBeCloseTo(p.plan.power);
    expect(p.landing === undefined).toBe(false);
    s.game.change({ aids: {} });
  });

  it('takes away the grid of a green after a while on Pro, and gives it back to those who walk', async () => {
    await at('pro');
    const [x, , z] = s.inside.pin;
    const near = [
      [6, 0],
      [0, 6],
      [-6, 0],
      [0, -6],
    ]
      .map(([a, b]): XZ => [x + a!, z + b!])
      .find((q) => s.game.hole!.surfaceAt(...q) === Surface.green)!;
    await s.at(near);
    const on = () => (s.game as unknown as { gridOn: boolean }).gridOn;
    expect(on()).toBe(true);
    s.game.advance(7000);
    expect(on()).toBe(false);
    s.game.freeLook(true);
    expect(on()).toBe(true);
    s.game.freeLook(false);
    expect(on()).toBe(true);
    s.game.advance(7000);
    expect(on()).toBe(false);
  });
});

describe('after a stroke', () => {
  it('has a card with the hand, the club and the ball, in the words of the strike', async () => {
    const s = new Stand();
    await s.tee('hayden', { tee: 'blue', seed: 2, difficulty: 'sim' });
    expect(s.game.hud.card).toBe(false);
    const trace = traced(
      Array.from({ length: 300 }, (_, i) => ({ x: 200, y: 500 + i, t: i * 4 })),
      219,
    );
    expect(trace.length).toBeLessThan(120);
    expect(trace[0]).toEqual([0, 0]);
    s.game.hit({ ...PERFECT, pathDeg: 4, faceDeg: 1.8, flick: 10, cross: 0, slows: 0 }, trace);
    const c = s.game.card!;
    expect(s.game.hud.card).toBe(true);
    expect(c.trace).toBe(trace);
    expect(c.words).toMatch(/draw|hook/);
    expect(c.why).toMatch(/^The flick leaned 10° to the right/);
    expect(c.carry).toBeGreaterThan(100);
    const names = rows(c, 'yards').map(([k]) => k);
    for (const k of ['Path', 'Face', 'Tempo', 'Ball speed', 'Launch', 'Spin', 'Carry', 'Miss'])
      expect(names).toContain(k);
    expect(rows(c, 'yards').every(([, v]) => v !== '' && !/NaN|undefined/.test(v))).toBe(true);
  });

  it('feels different for a clean strike and a poor one', () => {
    const at = (o: object) => strikeBuzz({ ...PERFECT, ...o }, false).join();
    const kinds = [at({}), at({ low: 0.5 }), at({ low: -0.5 }), at({ off: 14 })];
    expect(new Set(kinds).size).toBe(kinds.length);
    const shaken: unknown[] = [];
    vi.stubGlobal('navigator', { vibrate: (b: unknown) => shaken.push(b) });
    buzz(MARKS.top, false);
    expect(shaken).toEqual([]);
    buzz(MARKS.top, true);
    expect(shaken).toEqual([[...MARKS.top]]);
    vi.stubGlobal('navigator', {});
    expect(() => buzz(MARKS.top, true)).not.toThrow();
    vi.unstubAllGlobals();
  });
});
