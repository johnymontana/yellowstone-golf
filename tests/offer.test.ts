import { beforeEach, describe, expect, it } from 'vitest';
import {
  chooseTee,
  daysRunning,
  expeditionLog,
  firstTee,
  forNew,
  lastWeek,
  standing,
  teeNote,
} from '../src/game/offer.ts';
import { bestScore, setBest } from '../src/game/records.ts';
import { rule } from '../src/game/rules.ts';
import * as S from '../src/game/state.ts';
import { keys, write } from '../src/game/store.ts';
import { byRoad, holeLength, length, prose, wayWords } from '../src/game/units.ts';
import { Surface } from '../src/course/surfaces.ts';

beforeEach(() => {
  for (const k of keys()) write(k, null);
});

describe('the tees offered', () => {
  it('are the red ones until a hole has been finished, whatever the difficulty', () => {
    expect([firstTee('casual'), firstTee('standard'), firstTee('sim')]).toEqual(['red', 'red', 'red']);
    expect(forNew()).toBe(true);
    setBest('a', 'red', 'standard', 6);
    expect([firstTee('casual'), firstTee('standard'), firstTee('pro'), firstTee('sim')]).toEqual([
      'red',
      'blue',
      'gold',
      'gold',
    ]);
    expect(forNew()).toBe(false);
  });
  it('are the ones the player chose, once chosen', () => {
    chooseTee('white');
    expect([firstTee('casual'), firstTee('sim')]).toEqual(['white', 'white']);
    expect(forNew()).toBe(false);
  });
  it('do not take the old default for a choice', () => {
    write('best/a', '5');
    write('tee', '"white"');
    expect(firstTee('standard')).toBe('blue');
    write('tee', '"gold"');
    expect(firstTee('casual')).toBe('gold');
    write('tees', '"nonsense"');
    write('tee', null);
    expect(firstTee('casual')).toBe('red');
  });
  it("say what they mean on the hole at hand, in the player's units", () => {
    const card = { par: 4, yards: { gold: 490, red: 334 } };
    expect(teeNote('gold', card, 'yards')).toBe('490 yd. A good drive leaves about 170 yd.');
    expect(teeNote('gold', card, 'metres')).toBe('448 m. A good drive leaves about 160 m.');
    expect(teeNote('red', card, 'yards')).toBe('334 yd. A good drive comes close to the green.');
    expect(teeNote('gold', { par: 3, yards: { gold: 214 } }, 'yards')).not.toContain('drive');
    // Nobody here is told that a driver carries 270 yards.
    expect(teeNote('gold', null, 'yards')).not.toMatch(/\d{3}/);
  });
});

describe('the best score', () => {
  it('belongs to the tees and the difficulty', () => {
    setBest('a', 'red', 'casual', 3);
    setBest('a', 'gold', 'sim', 6);
    expect([
      bestScore('a', 'red', 'casual'),
      bestScore('a', 'gold', 'sim'),
      bestScore('a', 'blue', 'standard'),
    ]).toEqual([3, 6, null]);
  });
});

describe('Expeditions of the last days', () => {
  const log = {
    '2026-03-01': '12, level par',
    '2026-02-28': '13, 1 over par, blue tees, standard',
    '2026-02-27': '14, 2 over par',
    '2026-02-24': '11, 1 under par',
  };
  it('are listed by the calendar, today first', () => {
    const w = lastWeek('2026-03-02', log);
    expect(w.map((d) => d.day)).toEqual([
      '2026-03-02',
      '2026-03-01',
      '2026-02-28',
      '2026-02-27',
      '2026-02-26',
      '2026-02-25',
      '2026-02-24',
    ]);
    expect(w.map((d) => d.result !== null)).toEqual([false, true, true, true, false, false, true]);
  });
  it('make a run that lasts until a day is missed', () => {
    expect(daysRunning('2026-03-01', log)).toBe(3);
    expect(daysRunning('2026-03-02', log)).toBe(3);
    expect(daysRunning('2026-03-03', log)).toBe(0);
    expect(daysRunning('2026-03-02', {})).toBe(0);
  });
  it('read as empty when the store holds something else', () => {
    write('expeditions', '7');
    expect(expeditionLog()).toEqual({});
    write('expeditions', '{"2026-03-01":"12, level par","2026-03-02":5}');
    expect(expeditionLog()).toEqual({ '2026-03-01': '12, level par' });
  });
});

describe('a saved round in words', () => {
  const cards = new Map([
    ['x', { number: 7 }],
    ['y', { number: 8 }],
  ]) as unknown as Map<string, S.HoleCard>;
  const setup = {
    mode: 'loop' as const,
    holes: ['x', 'y'],
    tee: 'blue' as const,
    difficulty: 'standard' as const,
    seed: 7,
  };
  const start = () => S.address(S.startRound(setup, { x: 4, y: 3 }));
  const out = (holed: boolean): S.Outcome => ({
    holed,
    end: [0, 0, 0],
    endSurface: Surface.green,
    ruling: null,
  });
  it('says where it stands', () => {
    expect(standing(start(), cards)).toBe('at hole 7');
    let r = S.settle(S.strike(start(), false), out(false));
    expect(standing(r, cards)).toBe('at hole 7, 1 stroke played');
    r = S.settle(S.strike(r, true), out(true));
    expect(standing(r, cards)).toBe('after hole 7, 2 under par');
    expect(standing(S.nextHole(r), cards)).toBe('at hole 8, 2 under par');
  });
});

describe('metres', () => {
  it('reach every length', () => {
    expect([length(100, 'metres'), length(91.44, 'yards'), length(100, 'metres', true)]).toEqual([
      '100 m',
      '100 yd',
      '100 metres',
    ]);
    expect([holeLength(437, 'yards'), holeLength(437, 'metres'), holeLength(437, 'yards', true)]).toEqual([
      '437 yd',
      '400 m',
      '437 yards',
    ]);
    expect([byRoad(19.4, 'yards'), byRoad(19.4, 'metres'), byRoad(1.2, 'yards')]).toEqual([
      '19 miles',
      '31 km',
      '1 mile',
    ]);
    expect([byRoad(0.4, 'yards'), byRoad(0.4, 'metres')]).toEqual(['0.4 miles', '0.6 km']);
    expect(prose('From Lookout Point, 230 feet down, 1,000 yards on.', 'metres')).toBe(
      'From Lookout Point, 70 metres down, 914 metres on.',
    );
    expect(prose('230 feet', 'yards')).toBe('230 feet');
    // In words it is meant loosely.
    expect(prose('five hundred feet above, more than three thousand feet over it', 'metres')).toBe(
      '150 metres above, more than 900 metres over it',
    );
    expect(prose('two thousand yards', 'metres')).toBe('1,800 metres');
    expect(prose('five hundred feet', 'yards')).toBe('five hundred feet');
  });
  it('say how to get there, by road, on foot or both', () => {
    expect(wayWords(['Tower Junction', 'Mammoth', 'Norris'], [false, false, false])).toBe(
      'By Tower Junction and Mammoth',
    );
    expect(wayWords([], [true, true])).toBe('On foot');
    expect(wayWords(['the trailhead'], [false, true])).toBe('By the trailhead, then on foot');
    expect(wayWords(['the trailhead'], [true, false])).toBe('On foot, then by the trailhead');
    expect(wayWords([], [])).toBe('');
  });
  it('reach the rules', () => {
    const herd = {
      id: 'h',
      species: 'bison',
      name: 'The herd',
      count: 3,
      hole: 'a',
      at: [0, 0] as [number, number],
      radius: 10,
      keep: 23,
      moved: null,
    };
    const say = (u: 'yards' | 'metres', keep = 23) =>
      rule(
        { penalty: null, strokes: 0, free: true, next: [50, 0, 50] },
        [5, 0, 5],
        Surface.meadow,
        [{ ...herd, keep }],
        () => Surface.meadow,
        u,
      )!.text;
    expect(say('yards')).toContain('you stay 25 yards from the herd');
    expect(say('metres')).toContain('you stay 23 metres from the herd');
    expect(say('metres', 91)).toContain('91 metres');
  });
});
