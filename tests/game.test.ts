import { afterEach, describe, expect, it, vi } from 'vitest';
import { Surface } from '../src/course/surfaces.ts';
import type { HerdState, Mode } from '../src/graph/types.ts';
import type { V3 } from '../src/physics/types.ts';
import { herdGap, rule, type Found } from '../src/game/rules.ts';
import { loadCards } from '../src/game/course.ts';
import * as S from '../src/game/state.ts';
import { holesOf, roundName, sides, stretchOf } from '../src/game/stretch.ts';
import { kept, keys, read, restore, write } from '../src/game/store.ts';
import { comingUp, finds, plain } from '../src/ui/recap.ts';
import { diskFetcher } from './helpers.ts';

const setup = {
  mode: 'loop' as const,
  holes: ['a', 'b', 'c'],
  tee: 'blue' as const,
  difficulty: 'standard' as const,
  seed: 7,
};
const fresh = () => S.startRound(setup, { a: 4, b: 3, c: 5 });
const rest = (surface: number, o: Partial<S.Outcome> = {}): S.Outcome => ({
  holed: false,
  end: [1, 2, 3],
  endSurface: surface as S.Outcome['endSurface'],
  ruling: null,
  ...o,
});
const play = (r: S.Round, putt: boolean, o: S.Outcome) => S.settle(S.strike(r, putt), o);
const penalty = (drop: V3 = [0, 0, 0]) => ({
  kind: 'water' as const,
  strokes: 1 as const,
  title: '',
  text: '',
  drop,
  surface: Surface.meadow,
});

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
    expect(r.scores[0]).toMatchObject({
      strokes: 4,
      putts: 2,
      penalties: 0,
      fairway: true,
      green: true,
      done: true,
    });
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

  it('goes round in the order it was laid out for whoever takes the road that is offered', async () => {
    const cards = await loadCards(diskFetcher);
    const at = new Map(cards.map((c) => [c.id, c.lonlat]));
    // As the crow flies: the next hole is often not among the nearest.
    const far = (a: string, b: string) =>
      Math.hypot((at.get(a)![0] - at.get(b)![0]) * 0.71, at.get(a)![1] - at.get(b)![1]);
    for (const [start, dir] of [
      [0, 1],
      [6, 1],
      [cards.length - 1, -1],
    ] as const) {
      const order = S.loopOrder(cards, [...cards].sort((a, b) => a.number - b.number)[start]!.id, dir);
      const played = [order[0]!];
      for (let left = order.slice(1); left.length; left = left.filter((h) => h !== played.at(-1))) {
        const near = [...left].sort((a, b) => far(played.at(-1)!, a) - far(played.at(-1)!, b));
        const ways = S.forks(left, near);
        expect(ways.length).toBe(Math.max(1, Math.min(3, left.length - 1)));
        // The finish is not given away.
        if (left.length > 1) expect(ways).not.toContain(order.at(-1));
        played.push(ways[0]!);
      }
      expect(played).toEqual(order);
    }
    // Whoever takes another road comes back to the order afterwards.
    let r = S.startRound(
      { mode: 'loop', holes: ['a', 'b', 'c', 'd'], tee: 'white', difficulty: 'casual', seed: 1 },
      { a: 4, b: 4, c: 3, d: 5 },
      null,
    );
    r = S.nextHole(play(S.address(S.teeUp(r, [0, 0, 0])), false, rest(Surface.green, { holed: true })));
    r = S.choose(r, 'c', 3);
    expect(r.setup.holes).toEqual(['a', 'c', 'b', 'd']);
  });

  it('names scores', () => {
    const n = (strokes: number, par: number) => S.scoreName({ strokes, par, pickedUp: false });
    expect([n(1, 3), n(2, 5), n(3, 5), n(3, 4), n(5, 4), n(6, 4), n(7, 4), n(8, 4)]).toEqual([
      'Hole in one',
      'Albatross',
      'Eagle',
      'Birdie',
      'Bogey',
      'Double bogey',
      'Triple bogey',
      '4 over par',
    ]);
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
    expect(S.parseRound(JSON.stringify({ ...fresh(), phase: 'elsewhere' }), known)).toBeNull();
  });
  it('come back on the card of a finished hole with its best, but not when the round is over', () => {
    const r = S.remember(S.pickUp(fresh()), 5);
    const back = S.parseRound(JSON.stringify(r), known)!;
    expect(back).toEqual(r);
    expect(S.current(back).before).toBe(5);
    let end = back;
    for (let i = 0; i < 2; i++) end = S.pickUp(S.nextHole(end));
    end = S.nextHole(end);
    expect(end.phase).toBe('finished');
    expect(S.parseRound(JSON.stringify(end), known)).toBeNull();
  });
});

describe('difficulty changed on the way', () => {
  it('counts a hole for the easiest setting a stroke was played with', () => {
    let r = S.address(fresh());
    r = S.eased(r, 'standard', 'casual');
    r = S.eased(r, 'casual', 'pro');
    expect(S.current(r).eased).toBeUndefined();
    r = play(r, false, rest(Surface.fairway));
    r = S.eased(r, 'pro', 'casual');
    r = S.eased(S.address(r), 'casual', 'sim');
    expect(S.current(r).eased).toBe('casual');
    r = S.nextHole(S.pickUp(r));
    expect(S.current(r).eased).toBeUndefined();
    expect(r.setup.difficulty).toBe('sim');
  });
});

describe('the store', () => {
  const device = () => {
    const kept = new Map<string, string>();
    return {
      kept,
      full: false,
      get length() {
        return kept.size;
      },
      key: (i: number) => [...kept.keys()][i] ?? null,
      getItem: (k: string) => kept.get(k) ?? null,
      setItem(k: string, v: string) {
        if (this.full) throw new Error('full');
        kept.set(k, v);
      },
      removeItem: (k: string) => void kept.delete(k),
    };
  };
  afterEach(() => vi.unstubAllGlobals());

  it('hands everything to the next version of the page but the mark of a start', () => {
    vi.stubGlobal('localStorage', device());
    write('boot', '1');
    write('best/a/blue/pro', '3');
    expect(kept()).toHaveProperty('best/a/blue/pro', '3');
    expect(kept()).not.toHaveProperty('boot');
  });
  it('believes the device, which another tab may have changed, and keeps what does not fit', () => {
    const d = device();
    vi.stubGlobal('localStorage', d);
    write('one', '1');
    d.kept.delete('grand-loop/one');
    expect(read('one')).toBeNull();
    d.full = true;
    write('two', '2');
    expect(read('two')).toBe('2');
    expect(keys()).toEqual(['two']);
    d.full = false;
    write('two', '3');
    expect(d.kept.get('grand-loop/two')).toBe('3');
  });
  it('works without a device', () => {
    vi.stubGlobal('localStorage', undefined);
    write('one', '1');
    expect(read('one')).toBe('1');
    write('one', null);
    expect(read('one')).toBeNull();
    restore({ three: '3', four: 4 });
    expect(read('three')).toBe('3');
    expect(read('four')).toBeNull();
  });
});

describe('the recap without the graph', () => {
  const scores = (...list: [strokes: number, pickedUp?: boolean][]): S.HoleScore[] =>
    list.map(([strokes, pickedUp = false], i) => ({
      ...S.startRound(setup, {}).scores[0]!,
      hole: 'abc'[i]!,
      par: 4,
      strokes,
      putts: 2,
      done: true,
      pickedUp,
    }));
  const name = (id: string) => id.toUpperCase();
  it('does not praise a hole that was not finished', () => {
    expect(plain(scores([9, true]), name)).toEqual(['You picked up at A.']);
    expect(plain(scores([9, true], [9, true]), name)).toEqual(['You picked up on every hole.']);
    expect(plain(scores([9, true], [4]), name)).toEqual([
      'Par at B was the best of it.',
      'A took the most: you picked up.',
      '4 putts in 2 holes.',
    ]);
    expect(plain(scores([5]), name)).toEqual(['Bogey at A.']);
    expect(plain([], name)).toEqual([]);
    expect(finds(['A', 'B'])).toBe('A, B.');
    expect(finds(['A', 'B', 'C', 'D', 'E'])).toBe('5 entries, among them A, B and C.');
  });
  it('says what tomorrow brings after an Expedition, and what today does after an older one', async () => {
    const cards = await loadCards(diskFetcher);
    const now = new Date(2026, 8, 30, 23, 30);
    const next = S.expedition('2026-10-01', cards);
    expect(comingUp('2026-09-30', cards, now)).toBe(
      `Tomorrow: ${next.condition.name.toLowerCase()}, starting at ${cards.find((c) => c.id === next.holes[0])!.name}.`,
    );
    expect(comingUp('2026-09-29', cards, now)).toMatch(/^Today's Expedition: /);
  });
});

describe.each([9, 18])('expedition on a course of %i', (size) => {
  const holes = Array.from({ length: size }, (_, i) => ({ id: `h${i + 1}`, number: i + 1 }));
  it('is the same for everyone on a day, and joins neighbouring holes', () => {
    const seen = new Set<string>();
    for (let d = 1; d <= 28; d++) {
      const day = `2027-02-${String(d).padStart(2, '0')}`;
      const e = S.expedition(day, holes);
      expect(S.expedition(day, [...holes].reverse())).toEqual(e);
      expect(new Set(e.holes).size).toBe(3);
      const n = e.holes.map((h) => Number(h.slice(1)));
      for (let i = 1; i < 3; i++) expect([1, size - 1]).toContain(Math.abs(n[i]! - n[i - 1]!));
      seen.add(e.condition.id + e.holes.join());
    }
    expect(seen.size).toBeGreaterThan(15);
  });
  it('never sends anybody back to a hole of the day before', () => {
    const starts = new Set<string>();
    let old: string[] = [];
    for (let d = 0; d < 800; d++) {
      const e = S.expedition(new Date(Date.UTC(2025, 6, 1 + d)).toISOString().slice(0, 10), holes);
      expect(
        e.holes.filter((h) => old.includes(h)),
        e.day,
      ).toEqual([]);
      old = e.holes;
      starts.add(e.holes[0]!);
    }
    expect(starts.size).toBe(size);
    // With few holes there is no way round it, and no harm done.
    expect(S.expedition('2026-05-05', holes.slice(0, 2)).holes).toHaveLength(2);
  });
  it('orders the loop from any hole in either direction', () => {
    expect(S.loopOrder(holes, `h${size - 1}`, 1).slice(0, 3)).toEqual([`h${size - 1}`, `h${size}`, 'h1']);
    expect(S.loopOrder(holes, 'h2', -1).slice(0, 3)).toEqual(['h2', 'h1', `h${size}`]);
  });
  it('finds the nearest tee a hole has', () => {
    expect(S.teeFor({ yards: { gold: 400, blue: 350 } }, 'red')).toBe('blue');
    expect(S.teeFor({ yards: { gold: 400, red: 300 } }, 'red')).toBe('red');
  });
});

describe('which holes a round goes over', () => {
  const cards = Array.from({ length: 18 }, (_, i) => ({
    id: `h${i + 1}`,
    number: i + 1,
    name: `Hole ${i + 1}`,
  })) as S.HoleCard[];
  const ids = (from: number, to: number) => cards.slice(from - 1, to).map((c) => c.id);
  it('knows the card, its sides and a choice of holes, in any order of play', () => {
    expect(holesOf(cards, 'out').map((c) => c.id)).toEqual(ids(1, 9));
    expect(holesOf(cards, 'in').map((c) => c.id)).toEqual(ids(10, 18));
    expect(holesOf(cards, 'own', ['h12', 'h3', 'gone']).map((c) => c.id)).toEqual(['h3', 'h12']);
    expect(stretchOf(S.loopOrder(cards, 'h7', -1), cards)).toBe('all');
    expect(stretchOf([...ids(4, 9), ...ids(1, 3)], cards)).toBe('out');
    expect(stretchOf(ids(10, 18), cards)).toBe('in');
    expect(stretchOf(ids(2, 10), cards)).toBe('own');
    // On a course of nine all of it is one side of a card.
    expect(stretchOf(ids(1, 9), cards.slice(0, 9))).toBe('all');
    expect(sides(cards.slice(0, 9))).toHaveLength(1);
    expect(sides([cards[11]!, cards[2]!]).map((s) => [s.out, s.holes[0]!.number])).toEqual([
      [true, 3],
      [false, 12],
    ]);
  });
  it('gives a round its name', () => {
    const name = (mode: Mode, holes: string[]) => roundName({ mode, holes }, cards);
    expect(name('loop', ids(1, 18))).toBe('Grand Loop');
    // A round put aside when there were nine holes is still whole.
    expect(name('loop', ids(1, 9))).toBe('Front nine');
    expect(name('loop', ids(3, 6))).toBe('4 of 18 holes');
    expect(name('expedition', ids(1, 9))).toBe('Expedition');
    expect(name('hole', ['h4'])).toBe('Hole 4');
    const old = S.startRound({ ...setup, mode: 'loop', holes: ids(1, 9) }, {});
    expect(S.parseRound(JSON.stringify(old), new Set(ids(1, 18)))).toEqual(old);
  });
});

describe('rulings', () => {
  const herd = (id: string, x: number): HerdState => ({
    id,
    species: 'bison',
    name: 'The Hayden herd',
    count: 12,
    hole: 'a',
    at: [x, 100],
    radius: 15,
    keep: 23,
    moved: null,
  });
  const herds = [herd('far', 400), herd('near', 100)];
  const found = (o: Partial<Found>): Found => ({
    penalty: null,
    strokes: 0,
    free: false,
    next: [50, 100, 60],
    ...o,
  });
  const on = (o: Partial<Found>, end: V3 = [130, 100, 100], surface: number = Surface.meadow) =>
    rule(found(o), end, surface as typeof Surface.meadow, herds, () => Surface.meadow);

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
