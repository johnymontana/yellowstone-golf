import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { Hole } from '../src/course/hole.ts';
import { isThermal, isWater, Surface } from '../src/course/surfaces.ts';
import { Atlas, type Content } from '../src/graph/content.ts';
import { canHit, fallGain, windCarry } from '../src/graph/model.ts';
import { farWords, goal, puttWords, speak, standing, strokeWords, when } from '../src/graph/words.ts';
import {
  airFor,
  CLUBS,
  launchFor,
  lieAt,
  makeWind,
  perfect,
  planTo,
  RADIUS,
  simulate,
} from '../src/physics/index.ts';
import type { V3 } from '../src/physics/types.ts';
import { askEngine, check } from '../tools/graph/check.ts';
import { diskFetcher, holeIds } from './helpers.ts';

vi.setConfig({ testTimeout: 120_000 });
const wasm = readFileSync(new URL('../node_modules/@relate/relate-wasm/relate_bg.wasm', import.meta.url));
const content = JSON.parse(
  readFileSync(new URL('../public/graph/content.json', import.meta.url), 'utf8'),
) as Content;

describe('the content', () => {
  it('has no problems in the file', () => expect(check(content)).toEqual([]));
  it('has no problems in the engine', async () => expect(await askEngine(content, wasm)).toEqual([]));

  it('stays small enough to load beside a hole', () =>
    expect(JSON.stringify(content).length).toBeLessThan(120_000 + 45_000 * content.holes.length));

  it('would be refused with a mistake in it', () => {
    const broken = (f: (c: Content) => void) => {
      const c = structuredClone(content);
      f(c);
      return check(c).join('\n');
    };
    expect(broken((c) => delete c.links.find((l) => l.source !== 'game')!.url)).toMatch(/needs a source/);
    expect(broken((c) => (c.features[0]!.source[1] = 'https://example.com/facts'))).toMatch(
      /no source, or one we do not accept/,
    );
    expect(broken((c) => (c.features[0]!.source[1] = 'https://nps.gov.example.com/'))).toMatch(
      /no source, or one we do not accept/,
    );
    expect(broken((c) => (c.links = c.links.slice(0, 5)))).toMatch(/no clue leads to it/);
    expect(broken((c) => c.features.push(c.features[0]!))).toMatch(/appears twice/);
    expect(broken((c) => Object.assign(c.herds[0]!, { leader: 'b7' }))).toMatch(/unexpected property leader/);
    expect(broken((c) => Object.assign(c.herds[0]!, { species: 'wolf' }))).toMatch(/at least 91 metres/);
    expect(broken((c) => (c.roads = c.roads.slice(0, 2)))).toMatch(/no road to/);
    expect(
      broken((c) => {
        // One geyser across every stroke of a hole.
        const h = c.holes[0]!;
        for (let i = 6; i < h.plays.length; i += 7) h.plays[i] = 1;
      }),
    ).toMatch(/closes every way from tee/);
  });
});

const ids = await holeIds();

describe('strokes from a tee high above the hole', () => {
  // The book of a level hole promises a run that a ball falling a hundred metres does not have.
  it.each(ids)('%s: go to where a ball ends that is struck well', async (id) => {
    const h = content.holes.find((q) => q.id === id)!;
    const tee = h.zones.findIndex((z) => z[0] === 'tee-white');
    const hole = await Hole.load(id, diskFetcher);
    const { from, min, max } = hole.json.wind;
    const [x, z] = hole.json.tees.white!.at;
    const y = hole.json.tees.white!.y;
    const ball: V3 = [x, y + RADIUS, z];
    const lie = lieAt(hole, x, z, 0, () => 0.5);
    const wind = makeWind({ from, speed: (min + max) / 2 }).steady;
    const env = { air: airFor(y, 18), wind, obstacles: [], stimp: 10, wet: 0.4 };
    for (let i = 0; i < h.plays.length; i += 7) {
      const to = h.zones[h.plays[i + 1]!]!;
      const way = Math.hypot(to[3] - x, to[4] - z);
      if (h.plays[i] !== tee || y - to[5] < 30 || way < 60) continue;
      const plan = planTo(hole, env, ball, [to[3], to[4]], lie, CLUBS[h.plays[i + 2]!]!.id);
      const r = simulate(hole, env, ball, launchFor(plan, lie, perfect(plan)), { seed: 1 });
      const off = Math.hypot(r.end[0] - to[3], r.end[2] - to[4]);
      expect(off / way, `${plan.club} to ${to[9]} ends ${off.toFixed()} m off`).toBeLessThan(
        to[2] === Surface.fairway ? 0.11 : 0.06,
      );
      expect(isWater(r.endSurface) || isThermal(r.endSurface), `${plan.club} to ${to[9]} is lost`).toBe(
        false,
      );
    }
  });
});

describe('the journal in metres', () => {
  /** "At the foot of" and "warm feet" are no lengths. */
  const strange = (text: string): string[] =>
    text
      .replace(/\bat the foot of\b|\bfoot of a\b|\b(warm|its) feet\b/g, '')
      .match(
        /\b(feet|foot|miles?|yards?|inch(es)?|pounds?|acres?|gallons?|Fahrenheit|quarts?|tons?|half a mile)\b|°F/gi,
      ) ?? [];
  const texts = [...content.features, ...content.links, ...content.reasons];

  it('has a second text wherever the first holds feet, miles, pounds or Fahrenheit', () => {
    expect(texts.filter((t) => strange(t.text).length && !t.metric).map((t) => t.text)).toEqual([]);
    expect(texts.filter((t) => t.metric).length).toBeGreaterThan(30);
  });
  it('says the same in both, but for the figures', () => {
    for (const { text, metric } of texts) {
      if (!metric) continue;
      expect(strange(metric), metric).toEqual([]);
      expect(strange(text).length, `${text} needs no second text`).toBeGreaterThan(0);
      const bare = (s: string) =>
        s
          .replace(/\d[\d,.]*/g, '')
          .split(/[^\p{L}]+/u)
          .filter((w) => w.length > 3 && !/^(metres?|feet|foot|miles?)$/.test(w));
      const kept = bare(text).filter((w) => bare(metric).includes(w)).length;
      expect(kept / bare(text).length, metric).toBeGreaterThan(0.6);
    }
  });
  it('keeps lengths out of what has no second text', () => {
    const others = [
      ...content.features.flatMap((f) => [f.hint, f.starter ?? '', f.geyser?.note ?? '', f.name]),
      ...Object.values(content.kinds).flatMap((k) => [k.clue, k.clueBack, k.rel, k.back]),
    ];
    expect(others.filter((t) => strange(t).length)).toEqual([]);
  });
});

describe('places', () => {
  const atlas = new Atlas(content);
  it('every zone holds its own middle', () => {
    for (const [hole, zones] of atlas.zones)
      for (const z of zones)
        if (z.kind !== 'cup')
          expect(
            Math.hypot(atlas.zoneAt(hole, z.x, z.z)!.x - z.x, atlas.zoneAt(hole, z.x, z.z)!.z - z.z),
          ).toBeLessThan(6);
  });
  it('gives a zone anywhere on the hole, and none on a hole that does not exist', () => {
    expect(atlas.zoneAt(content.holes[0]!.id, 900, -900)).toBeTruthy();
    expect(atlas.zoneAt('nowhere', 0, 0)).toBeNull();
  });
});

describe('numbers', () => {
  it('wind against takes more than wind behind gives', () => {
    expect(windCarry(8, 150)).toBeGreaterThan(0);
    expect(-windCarry(-8, 150)).toBeGreaterThan(windCarry(8, 150));
    expect(Math.abs(windCarry(0, 150))).toBe(0);
  });
  it('a drop adds, a climb takes away, and a steep flight feels both less', () => {
    expect(fallGain(20, 35)).toBeGreaterThan(fallGain(20, 48));
    expect(fallGain(-20, 40)).toBeLessThan(0);
  });
  it('a driver is for tees', () => {
    expect([Surface.tee, Surface.fairway, Surface.forest].map((s) => canHit('dr', s))).toEqual([
      true,
      false,
      false,
    ]);
    expect(canHit('5w', Surface.sage)).toBe(false);
  });
  it('speaks yards, or metres when asked', () => {
    expect([farWords(100), puttWords(3), puttWords(0.1)]).toEqual(['109 yards', '10 feet', 'one foot']);
    speak('metres');
    expect([farWords(100), puttWords(3)]).toEqual(['100 metres', '3.0 metres']);
    speak('yards');
  });
  it('counts strokes the way people do, and puts animals on, in or at a place', () => {
    expect([0.42, 0.97, 1.04, 1.26].map(strokeWords)).toEqual([
      '0.4 of a stroke',
      'one stroke',
      'one stroke',
      '1.3 strokes',
    ]);
    expect(
      [
        'the left side of the fairway',
        'the middle of the fairway',
        'the meadow on the right',
        'the sagebrush east of the green',
      ].map(standing),
    ).toEqual([
      'on the left side of the fairway',
      'in the middle of the fairway',
      'in the meadow on the right',
      'in the sagebrush east of the green',
    ]);
  });
  it('says where a stroke goes, also when the place has no name of its own', () => {
    expect(['the left side of the fairway', 'a fairway bunker', 'well short of the green'].map(goal)).toEqual(
      ['the left side of the fairway', 'a fairway bunker', 'a spot well short of the green'],
    );
  });
  it('names days the way people do', () => {
    const now = new Date(2026, 5, 10, 9);
    const ago = (days: number) => when(new Date(2026, 5, 10 - days, 22).toISOString(), now);
    expect([ago(0), ago(1), ago(3), ago(20)]).toEqual(['today', 'yesterday', 'on Sunday', 'on 21 May']);
  });
});
