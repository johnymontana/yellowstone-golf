import { describe, expect, it } from 'vitest';
import { Surface } from '../src/course/surfaces.ts';
import type { HerdState } from '../src/graph/types.ts';
import type { V3 } from '../src/physics/types.ts';
import { herdGap, rule, type Found } from '../src/game/rules.ts';
import * as S from '../src/game/state.ts';

const setup = { mode: 'loop' as const, holes: ['a', 'b', 'c'], tee: 'blue' as const, difficulty: 'standard' as const, seed: 7 };
const fresh = () => S.startRound(setup, { a: 4, b: 3, c: 5 });
const rest = (surface: number, o: Partial<S.Outcome> = {}): S.Outcome => ({ holed: false, end: [1, 2, 3], endSurface: surface as S.Outcome['endSurface'], ruling: null, ...o });
const play = (r: S.Round, putt: boolean, o: S.Outcome) => S.settle(S.strike(r, putt), o);
const penalty = (drop: V3 = [0, 0, 0]) => ({ kind: 'water' as const, strokes: 1 as const, title: '', text: '', drop, surface: Surface.meadow });

describe('stroke play', () => {
  it('scores a par with fairway, green in regulation and two putts', () => {
    let r = S.address(S.teeUp(fresh(), [9, 9, 9]));
    expect(S.strokeNo(r)).toBe(1);
    r = play(r, false, rest(Surface.fairway));
    expect(S.strokeNo(r)).toBe(2);
    r = play(r, false, rest(Surface.green));
    expect(r.putting).toBe(true);
    r = play(r, true, rest(Surface.green));
    r = play(r, true, rest(Surface.green, { holed: true }));
    expect(r.phase).toBe('holed');
    expect(r.scores[0]).toMatchObject({ strokes: 4, putts: 2, penalties: 0, fairway: true, green: true, done: true });
    expect(S.scoreName(r.scores[0]!)).toBe('Par');
  });

  it('adds penalties, moves the ball to the drop and does not count the green', () => {
    let r = S.address(fresh());
    r = play(r, false, rest(Surface.water, { ruling: penalty([5, 6, 7]) }));
    expect(r.ball).toEqual([5, 6, 7]);
    expect(r.surface).toBe(Surface.meadow);
    expect(S.strokeNo(r)).toBe(3);
    r = play(r, false, rest(Surface.green));
    expect(r.scores[0]).toMatchObject({ strokes: 3, penalties: 1, fairway: false, green: false });
  });

  it('picks the player up at five over par', () => {
    let r = S.address(fresh());
    for (let i = 0; i < 8; i++) r = play(r, false, rest(Surface.rough));
    expect(r.phase).toBe('address');
    r = play(r, false, rest(Surface.rough, { ruling: penalty() }));
    expect(r.phase).toBe('holed');
    expect(r.scores[0]).toMatchObject({ strokes: 9, pickedUp: true, done: true });
    expect(S.scoreName(r.scores[0]!)).toBe('Picked up');
  });

  it('refuses moves that make no sense', () => {
    const r = fresh();
    expect(() => S.strike(r, false)).toThrow();
    expect(() => S.nextHole(r)).toThrow();
  });

  it('runs a round to the end and totals only the holes played', () => {
    let r = fresh();
    for (let h = 0; h < 3; h++) {
      expect(S.totals(r.scores).holes).toBe(h);
      r = play(S.address(r), false, rest(Surface.green, { holed: true }));
      r = S.nextHole(r);
    }
    expect(r.phase).toBe('finished');
    expect(S.totals(r.scores)).toMatchObject({ strokes: 3, par: 12, toPar: -9, greens: 3 });
  });

  it('takes a drop for one stroke and keeps the clock running', () => {
    let r = S.address(fresh());
    r = S.takeDrop(r, { ...penalty([3, 0, 0]), kind: 'unplayable' });
    expect(r.scores[0]!.strokes).toBe(1);
    r = S.walk(r, 135);
    expect(r.clock).toBeCloseTo(100);
  });

  it('lets the road change the order of what is left', () => {
    let r = S.nextHole(play(S.address(fresh()), false, rest(Surface.green, { holed: true })));
    r = S.choose(r, 'c', 5);
    expect(r.setup.holes).toEqual(['a', 'c', 'b']);
    expect(S.current(r)).toMatchObject({ hole: 'c', par: 5 });
  });

  it('names scores', () => {
    const n = (strokes: number, par: number) => S.scoreName({ strokes, par, pickedUp: false });
    expect([n(1, 3), n(2, 5), n(3, 5), n(3, 4), n(5, 4), n(6, 4), n(7, 4), n(8, 4)]).toEqual(['Hole in one', 'Albatross', 'Eagle', 'Birdie', 'Bogey', 'Double bogey', 'Triple bogey', '4 over par']);
    expect([S.toParText(0), S.toParText(3), S.toParText(-2)]).toEqual(['E', '+3', '\u22122']);
  });
});

describe('saved rounds', () => {
  const known = new Set(['a', 'b', 'c']);
  it('come back, with a ball in the air played again', () => {
    const r = S.strike(S.address(fresh()), false);
    const back = S.parseRound(JSON.stringify(r), known)!;
    expect(back.phase).toBe('address');
    expect(back.scores[0]!.strokes).toBe(0);
  });
  it('are dropped when broken or about unknown holes', () => {
    expect(S.parseRound('{', known)).toBeNull();
    expect(S.parseRound('{"v":1}', known)).toBeNull();
    expect(S.parseRound(JSON.stringify(fresh()), new Set(['a']))).toBeNull();
  });
});

describe('expedition', () => {
  const holes = Array.from({ length: 9 }, (_, i) => ({ id: `h${i + 1}`, number: i + 1 }));
  it('is the same for everyone on a day, and joins neighbouring holes', () => {
    const seen = new Set<string>();
    for (let d = 1; d <= 28; d++) {
      const day = `2027-02-${String(d).padStart(2, '0')}`;
      const e = S.expedition(day, holes);
      expect(S.expedition(day, [...holes].reverse())).toEqual(e);
      expect(new Set(e.holes).size).toBe(3);
      const n = e.holes.map((h) => Number(h.slice(1)));
      for (let i = 1; i < 3; i++) expect([1, 8]).toContain(Math.abs(n[i]! - n[i - 1]!));
      seen.add(e.condition.id + e.holes.join());
    }
    expect(seen.size).toBeGreaterThan(15);
  });
  it('never sends anybody back to a hole of the day before', () => {
    const starts = new Set<string>();
    let old: string[] = [];
    for (let d = 0; d < 800; d++) {
      const e = S.expedition(new Date(Date.UTC(2025, 6, 1 + d)).toISOString().slice(0, 10), holes);
      expect(e.holes.filter((h) => old.includes(h)), e.day).toEqual([]);
      old = e.holes;
      starts.add(e.holes[0]!);
    }
    expect(starts.size).toBe(9);
    // With few holes there is no way round it, and no harm done.
    expect(S.expedition('2026-05-05', holes.slice(0, 2)).holes).toHaveLength(2);
  });
  it('orders the loop from any hole in either direction', () => {
    expect(S.loopOrder(holes, 'h8', 1).slice(0, 3)).toEqual(['h8', 'h9', 'h1']);
    expect(S.loopOrder(holes, 'h2', -1).slice(0, 3)).toEqual(['h2', 'h1', 'h9']);
  });
  it('finds the nearest tee a hole has', () => {
    expect(S.teeFor({ yards: { gold: 400, blue: 350 } }, 'red')).toBe('blue');
    expect(S.teeFor({ yards: { gold: 400, red: 300 } }, 'red')).toBe('red');
  });
});

describe('rulings', () => {
  const herd = (id: string, x: number): HerdState => ({ id, species: 'bison', name: 'The Hayden herd', count: 12, hole: 'a', at: [x, 100], radius: 15, keep: 23, moved: null });
  const herds = [herd('far', 400), herd('near', 100)];
  const found = (o: Partial<Found>): Found => ({ penalty: null, strokes: 0, free: false, next: [50, 100, 60], ...o });
  const on = (o: Partial<Found>, end: V3 = [130, 100, 100], surface: number = Surface.meadow) => rule(found(o), end, surface as typeof Surface.meadow, herds, () => Surface.meadow);

  it('a ball over the edge is not fetched', () => {
    const r = on({ penalty: 'unplayable', strokes: 1, edge: true })!;
    expect(r.kind).toBe('edge');
    expect(r.title).toBe('Over the edge');
    expect(r.strokes).toBe(1);
  });


  it('leaves a clean lie alone', () => expect(on({})).toBeNull());
  it('charges for water, thermal ground and landing among animals, and drops where the simulation says', () => {
    for (const penalty of ['water', 'thermal', 'out', 'unplayable', 'wildlife'] as const) {
      const r = on({ penalty, strokes: 1 })!;
      expect(r).toMatchObject({ kind: penalty, strokes: 1, drop: [50, 100, 60], surface: Surface.meadow });
      expect(r.text).toMatch(/^[A-Z].*\.$/);
      expect(r.herd).toBe(penalty === 'wildlife' ? 'near' : undefined);
    }
  });
  it('gives room to animals and relief from the boardwalk for free', () => {
    expect(on({ free: true })).toMatchObject({ kind: 'room', strokes: 0, herd: 'near' });
    expect(on({ free: true })!.text).toContain('25 yards from the Hayden herd');
    expect(on({ free: true }, [0, 0, 0], Surface.boardwalk)).toMatchObject({ kind: 'relief', strokes: 0 });
  });
  it('measures to the edge of a herd', () => {
    expect(herdGap(herds[1]!, 130, 100)).toBe(15);
    expect(herdGap(herds[1]!, 100, 105)).toBe(-10);
  });
});
