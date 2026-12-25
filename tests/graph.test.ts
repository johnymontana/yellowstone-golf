import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Surface } from '../src/course/surfaces.ts';
import type { Db } from '../src/graph/client.ts';
import { Atlas, type Content } from '../src/graph/content.ts';
import { placeHerds } from '../src/graph/herds.ts';
import type { Park } from '../src/graph/park.ts';
import type { Advice, HerdState, RoundSetup } from '../src/graph/types.ts';
import type { ClubId } from '../src/physics/types.ts';
import { speak, standing } from '../src/graph/words.ts';
import { journalState, NOTHING, type JournalState } from '../src/ui/journal.ts';
import { lie, parkOf, play, record } from '../tools/graph/golfer.ts';

// The machine that runs these may be busy with other things.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const wasm = readFileSync(new URL('../node_modules/@relate/relate-wasm/relate_bg.wasm', import.meta.url));
const content = JSON.parse(
  readFileSync(new URL('../public/graph/content.json', import.meta.url), 'utf8'),
) as Content;
const atlas = new Atlas(content);
const holes = content.holes.map((h) => h.id);
const setup = (seed: number, list = holes): RoundSetup => ({
  mode: 'loop',
  holes: list,
  tee: 'white',
  difficulty: 'standard',
  seed,
});
const tee = (hole: string) => atlas.zones.get(hole)![0]!;
const pinOf = (hole: string) => atlas.holes.get(hole)!.pins[0]!;

/** A clock the tests can move, so that "yesterday" is yesterday. */
function clock(start = '2026-06-01T15:00:00Z') {
  let t = Date.parse(start);
  return { now: () => new Date((t += 40)), later: (days: number) => void (t += days * 86_400_000) };
}
const fine = (p: Park) => expect(p.trouble).toBeNull();
const fromTee = (park: Park, hole: string, wind = { speed: 0, from: 0 }): Promise<Advice | null> => {
  const t = tee(hole);
  const pin = pinOf(hole);
  return park.advise({
    hole,
    at: [t.x, t.y, t.z],
    surface: Surface.tee,
    toPin: Math.hypot(pin[0] - t.x, pin[1] - t.z),
    wind,
    lie: lie(Surface.tee),
  });
};
/** One ball from the tee into a herd, sent back to the tee by the rules. */
const intoHerd = (park: Park, hole: string, q: HerdState) => {
  const t = tee(hole);
  return park.shot(
    record({
      hole,
      stroke: 1,
      club: '7i',
      from: [t.x, t.z],
      to: [q.at[0] + 3, q.at[1]],
      surface: Surface.tee,
      endSurface: Surface.meadow,
      pin: pinOf(hole),
      penalty: 'wildlife',
      next: [t.x, t.z],
    }),
  );
};

describe('a ball that nobody goes after', () => {
  it('is told by what took it, not by the ground at the bottom of the canyon', async () => {
    const park = parkOf(content, wasm, { now: clock().now });
    await park.boot();
    await park.startRound(setup(2, ['golden-gate']));
    await park.arrive('golden-gate', 0);
    const t = tee('golden-gate');
    const [x, z] = pinOf('golden-gate');
    const stroke = record({
      hole: 'golden-gate',
      stroke: 1,
      club: 'dr',
      from: [t.x, t.z],
      to: [t.x + (x - t.x) * 0.5, t.z + (z - t.z) * 0.5],
      surface: Surface.tee,
      endSurface: Surface.water,
      pin: pinOf('golden-gate'),
    });
    const text = async (id: string) => (await park.why({ label: 'Shot', id })).map((s) => s.text).join(' ');
    const { id } = await park.shot({ ...stroke, lost: { by: 'edge', drop: [t.x, t.y, t.z] } });
    expect(await text(id)).toMatch(/over the edge/);
    expect(await text(id)).not.toMatch(/in the water/);
    // The stroke that it cost is in the books, too.
    const recap = await park.finishHole('golden-gate', 6, 2).then(() => park.finishRound());
    expect(recap!.lines[0]!.text).toMatch(/It went over the edge, worth [2-9.]+ strokes against you/);
  });
});

describe('a new player', () => {
  let park: Park;
  beforeAll(async () => {
    park = parkOf(content, wasm, { now: clock().now });
    expect(await park.boot()).toBe(true);
    await park.startRound(setup(1));
  });

  it('gets sensible answers on every hole with no history', async () => {
    for (const hole of holes) {
      const a = await park.arrive(hole, 0);
      expect(a.traces).toEqual([]);
      for (const h of a.herds) expect(h.hole).toBe(hole);
      expect(await park.best(hole)).toBeNull();
      const advice = (await fromTee(park, hole))!;
      expect(advice.evidence).toEqual([]);
      expect(advice.line).toMatch(/^[A-Z0-9].*\d+ yards to .*\.$/);
      const lines = await park.lines(hole, [tee(hole).x, tee(hole).z], {});
      const smart = lines.find((l) => l.kind === 'smart')!;
      expect(smart.open).toBe(true);
      expect(smart.points.length).toBe(smart.strokes + 1);
      expect(smart.expected).toBeGreaterThan(1.5);
      expect(new Set(lines.map((l) => l.id)).size).toBe(lines.length);
      expect(new Set(lines.map((l) => l.name)).size).toBe(lines.length);
      // Each opens where a herd or an eruption is not, and says what is there where it does not.
      for (const l of lines) expect(l.open).toBe(l.closedBy === null);
      // Caddie and lines read the same graph, so in still air they name the same club.
      const [x, z] = smart.points[1]!;
      if (Math.hypot(x - pinOf(hole)[0], z - pinOf(hole)[1]) > 40) expect(advice.club).toBe(smart.clubs[0]);
      fine(park);
    }
  });

  it('has a journal of first clues only, without giving names away', async () => {
    const j = await park.journal();
    expect(j.length).toBe(content.features.filter((f) => f.starter).length);
    for (const e of j) {
      expect(e).toMatchObject({ state: 'clue', text: null, source: null, foundAt: null });
      expect(e.clue).toMatch(/[.?!]$/);
      expect(e.hole).toBeTruthy();
    }
  });

  it('says why even when there is nothing to tell', async () => {
    const advice = (await fromTee(park, holes[0]!))!;
    const why = await park.why(advice.ref);
    expect(why.length).toBe(2);
    expect(why[1]!.text).toMatch(/yardage book/);
    // Without a stroke to rest on it still leads somewhere: to the place it aims at.
    const seen = await park.neighbourhood(advice.ref, 2);
    expect(seen.nodes[0]!.label).toBe('Zone');
    expect(seen.edges.length).toBeGreaterThan(1);
    expect(await park.why({ label: 'Herd', id: 'unicorns' })).toEqual([]);
    expect(await park.why({ label: 'Shot', id: 'nothing' })).toEqual([]);
  });

  it("knows why every herd is where it is, from the park's own pages", async () => {
    for (const hole of holes)
      for (const h of (await park.arrive(hole, 0)).herds) {
        const why = await park.why({ label: 'Herd', id: h.id });
        expect(why.length).toBeGreaterThan(1);
        const g = atlas.holes.get(hole)!.grounds.find((q) => q[1] === h.at[0] && q[2] === h.at[1])!;
        expect(why[0]!.text).toBe(`T${h.name.slice(1)} are ${standing(g[4])}`);
        expect(why.map((s) => s.rel)).toEqual([...why.slice(1).map(() => 'because'), null]);
        for (const s of why.slice(1)) {
          expect(s.source!.url).toMatch(/^https:\/\/www\.nps\.gov\//);
          expect((await park.neighbourhood(s.ref)).nodes.length).toBeGreaterThan(1);
        }
      }
    fine(park);
  });

  it('knows why every geyser on the holes runs when it does', async () => {
    for (const h of content.holes)
      for (const [id, name] of h.vents) {
        const why = await park.why({ label: 'Feature', id });
        expect(why.length, name).toBeGreaterThan(2);
        expect(why[0]!.text).toContain(name);
        expect(why.at(-1)!.rel).toBeNull();
        for (const s of why.slice(1)) expect(s.source, s.text).toBeTruthy();
      }
    const said = async (id: string) =>
      (await park.why({ label: 'Feature', id })).map((s) => s.text).join(' ');
    expect(await said('old-faithful')).toMatch(/long eruption uses up more water and heat/);
    expect(await said('grand')).toMatch(/Turban/);
    expect(await said('steamboat')).toMatch(/Nobody can predict it/);
    // What the park says nothing about gets no reason made up.
    expect(await park.why({ label: 'Feature', id: 'morning-glory' })).toEqual([]);
    expect(await park.why({ label: 'Feature', id: 'no-such-geyser' })).toEqual([]);
    fine(park);
  });

  it('knows the roads between all holes', async () => {
    for (const hole of holes) {
      const r = await park.roads(hole);
      expect(r.map((x) => x.hole).sort()).toEqual(holes.filter((h) => h !== hole).sort());
      expect(r.every((x, i) => x.miles > 0 && (i === 0 || x.miles >= r[i - 1]!.miles))).toBe(true);
    }
    fine(park);
  });

  it('answers without a round, on unknown holes and for unknown things', async () => {
    const p = parkOf(content, wasm);
    await p.boot();
    expect(await p.finishRound()).toBeNull();
    expect(await p.arrive('nowhere', 0)).toEqual({ known: false, herds: [], forecasts: [], traces: [] });
    expect(await p.lines('nowhere', [0, 0], {})).toEqual([]);
    expect(await p.see('unicorn', holes[0]!, 'near')).toEqual([]);
    expect(await p.neighbourhood({ label: 'Herd', id: 'unicorns' })).toEqual({ nodes: [], edges: [] });
    fine(p);
  });
});

describe('before the engine is there', () => {
  it('returns empty values and keeps what happened', async () => {
    const park = parkOf(content, wasm, { now: clock().now });
    expect(await park.journal()).toEqual([]);
    expect(await fromTee(park, holes[0]!)).toBeNull();
    expect((await park.cypher('RETURN 1')).error).toBeTruthy();
    // The first strokes can be faster than the download.
    await park.startRound(setup(3));
    await park.arrive(holes[0]!, 0);
    const t = tee(holes[0]!);
    const pin = pinOf(holes[0]!);
    await park.shot(
      record({
        hole: holes[0]!,
        stroke: 1,
        club: 'dr',
        from: [t.x, t.z],
        to: pin,
        surface: Surface.tee,
        endSurface: Surface.green,
        pin,
        holed: true,
      }),
    );
    await park.finishHole(holes[0]!, 1, 0);
    expect(await park.boot()).toBe(true);
    expect(await park.best(holes[0]!)).toMatchObject({ strokes: 1 });
    const recap = (await park.finishRound())!;
    expect(recap.lines.map((l) => l.text).join(' ')).toMatch(/One swing, one hole/);
    fine(park);
  });

  it('writes down a whole round played before it came, in order, through a boot that failed', async () => {
    let online = false;
    const time = clock();
    const early = parkOf(content, wasm, {
      now: time.now,
      content: () => (online ? Promise.resolve(content) : Promise.reject(new Error('offline'))),
    });
    const live = parkOf(content, wasm, { now: clock().now });
    await live.boot();
    const three = holes.slice(0, 3);
    const during = async (p: Park, upTo: number) => {
      await p.startRound(setup(8, three));
      let t = 0;
      for (const hole of three.slice(0, upTo)) {
        await p.arrive(hole, t);
        const vent = atlas.holes.get(hole)!.vents[0]?.[0];
        if (vent) await p.eruption(vent, hole, t + 10, 'began');
        const out = await play(p, atlas, hole, 7, () => void (t += 60));
        await p.finishHole(hole, out.strokes, out.putts);
      }
    };
    await during(early, 1);
    expect(await early.boot()).toBe(false);
    expect(early.trouble).toMatch(/offline/);
    expect(await early.journal()).toEqual([]);
    expect(await early.takeOver()).toBe(false);
    // The rest of the round, still without a graph; it comes while the last hole is over and the recap is asked for.
    let t = 1000;
    for (const hole of three.slice(1)) {
      await early.arrive(hole, t);
      const out = await play(early, atlas, hole, 7, () => void (t += 60));
      await early.finishHole(hole, out.strokes, out.putts);
    }
    early.trouble = null;
    online = true;
    const up = early.boot();
    const recap = early.finishRound();
    expect(await up).toBe(true);
    await recap;
    fine(early);
    await during(live, 3);
    await live.finishRound();
    const story = async (p: Park) =>
      (
        await p.cypher(
          `MATCH (r:Round)-[:HAS_CARD]->(c:Card) MATCH (r)-[:HAS_SHOT]->(s:Shot {hole: c.hole}) WITH r, c, s ORDER BY s.k RETURN r.done AS done, c.k AS card, c.hole AS hole, c.strokes AS strokes, collect(s.k) AS ks, collect(s.club) AS clubs ORDER BY card`,
        )
      ).rows;
    expect((await story(early)).map((x) => x['hole'])).toEqual(three);
    expect(await story(early)).toEqual(await story(live));
  });

  it('keeps the order when the game goes on while the early strokes are being written', async () => {
    const park = parkOf(content, wasm, { now: clock().now });
    const hole = holes[0]!;
    const t = tee(hole);
    const swing = (stroke: number) =>
      park.shot(
        record({
          hole,
          stroke,
          club: '7i',
          from: [t.x, t.z],
          to: [t.x + stroke, t.z + 9],
          surface: Surface.tee,
          endSurface: Surface.rough,
          pin: pinOf(hole),
        }),
      );
    await park.startRound(setup(4));
    await park.arrive(hole, 0);
    for (const k of [1, 2, 3]) await swing(k);
    const up = park.boot();
    while (!park.ready) await new Promise((r) => setTimeout(r));
    await swing(4);
    await up;
    fine(park);
    expect(
      (await park.cypher('MATCH (s:Shot) RETURN s.k AS k, s.stroke AS stroke ORDER BY s.k')).rows,
    ).toEqual([1, 2, 3, 4].map((k) => ({ k, stroke: k })));
  });
});

describe('a player with a past', () => {
  const time = clock();
  let park: Park;
  let moved: HerdState;
  /** The first herd met that has somewhere else to go, and the hole it was met on. */
  let where = content.herds[0]!;
  let home = '';

  beforeAll(async () => {
    park = parkOf(content, wasm, { now: time.now });
    await park.boot();
    await park.startRound(setup(11));
    let clock = 0;
    for (const hole of holes) {
      const a = await park.arrive(hole, clock);
      const met = home
        ? undefined
        : a.herds.find((h) =>
            atlas.herds
              .get(h.id)!
              .range.some((r) => r.hole !== hole && r.seasons.includes(atlas.holes.get(r.hole)!.season)),
          );
      if (met) {
        where = atlas.herds.get(met.id)!;
        home = hole;
        const r = await intoHerd(park, hole, met);
        moved = r.herdsMoved[0]!;
        expect(r.found.map((f) => f.id)).toContain(where.species);
      }
      const out = await play(park, atlas, hole, 7 + clock, () => void (clock += 60));
      await park.finishHole(hole, out.strokes, out.putts);
      fine(park);
    }
  });

  it('moves a herd that a ball came near, and can say why', async () => {
    expect(moved).toMatchObject({ id: where.id, hole: home });
    expect(moved.moved).toEqual({ label: 'Herd', id: where.id });
    const why = await park.why(moved.moved!);
    expect(why.map((s) => s.rel)).toEqual(['because', 'because', null]);
    expect(why[0]!.text).toMatch(/walked to/);
    expect(why[1]!.text).toMatch(/Your ball/);
    expect(why[2]!.text).toMatch(/^Your 7-iron on .*, today/);
    expect(why[2]!.ref.label).toBe('Shot');
    // Each step can be followed in the lens.
    for (const step of why) expect((await park.neighbourhood(step.ref)).nodes.length).toBeGreaterThan(1);
    expect(why[0]!.ref).toEqual({ label: 'Herd', id: where.id });
  });

  it('tells the round in three lines and takes the herd off the hole for next time', async () => {
    const recap = (await park.finishRound())!;
    fine(park);
    expect(recap.title).toMatch(/through|on/);
    expect(recap.lines.length).toBeGreaterThan(0);
    expect(recap.lines.length).toBeLessThanOrEqual(3);
    expect(recap.firsts).toContain('Your first round');
    expect(recap.found.length).toBeGreaterThan(5);
    expect(recap.lines.map((l) => l.text).join(' ')).toMatch(/moved the .*Next time, look for them on/);

    time.later(1);
    await park.startRound(setup(12));
    expect(placeHerds(atlas, 12).find((p) => p.herd === where.id)!.ground).toMatch(new RegExp(`^${home}/`));
    const here = await park.arrive(home, 0);
    expect(here.herds.map((h) => h.id)).not.toContain(where.id);
    const found = await find();
    expect(found.moved).toBeTruthy();
    // The recap speaks of one herd: it is where the recap said.
    const [, name, place] = /moved (the .*?)\. Next time, look for them on (.*?)\./.exec(
      recap.lines.map((l) => l.text).join(' '),
    )!;
    const named = await find(content.herds.find((h) => h.name === name)!.id);
    expect(atlas.holes.get(named.hole!)!.name).toBe(place);
    const why = await park.why(found.moved!);
    expect(why[0]!.text).toMatch(/left .* for /);
    expect(why.at(-1)!.text).toMatch(/yesterday/);
  });

  const find = async (id = where.id): Promise<HerdState> => {
    for (const hole of holes) for (const h of (await park.arrive(hole, 0)).herds) if (h.id === id) return h;
    throw new Error('the herd is nowhere');
  };

  it('lets the herd wander by the seed again after the next round that was played', async () => {
    const stays = await find();
    // Begun and left without a card: that was no next time.
    await park.startRound(setup(13));
    expect(await find()).toEqual(stays);
    await park.startRound(setup(14, [home]));
    expect(await find()).toEqual(stays);
    await park.arrive(home, 0);
    const t = tee(home);
    await park.shot(
      record({
        hole: home,
        stroke: 1,
        club: '9i',
        from: [t.x, t.z],
        to: [t.x + 1, t.z + 1],
        surface: Surface.tee,
        endSurface: Surface.tee,
        pin: pinOf(home),
      }),
    );
    await park.finishHole(home, 9, 2);
    await park.finishRound();
    await park.startRound(setup(15));
    const p = await find();
    const ground = placeHerds(atlas, 15).find((q) => q.herd === where.id)!.ground;
    expect([p.hole, ...p.at]).toEqual([
      ground.split('/')[0],
      ...[atlas.ground(ground)!].flatMap((g) => [g.x, g.z]),
    ]);
    expect((await park.why({ label: 'Herd', id: where.id })).at(-1)!.ref.label).toBe('Reason');
    fine(park);
  });

  it('draws your old balls and remembers your best', async () => {
    const hole = holes.find((h) => h !== home)!;
    const a = await park.arrive(hole, 0);
    expect(a.traces.length).toBe(1);
    expect(a.traces[0]!.points.length).toBe(a.traces[0]!.strokes + 1);
    expect(await park.best(hole)).toMatchObject({ strokes: a.traces[0]!.strokes });
  });
});

describe('a round that was left', () => {
  it('goes on where it stopped', async () => {
    const time = clock();
    const park = parkOf(content, wasm, { now: time.now });
    await park.boot();
    const hole = holes[0]!;
    const t = tee(hole);
    const pin = pinOf(hole);
    const swing = (stroke: number) =>
      park.shot(
        record({
          hole,
          stroke,
          club: '7i',
          from: [t.x, t.z],
          to: [t.x + stroke, t.z + 9],
          surface: Surface.tee,
          endSurface: Surface.rough,
          pin,
        }),
      );
    const id = await park.startRound(setup(77));
    await park.arrive(hole, 0);
    await swing(1);
    await swing(2);
    // The tab was closed, for days. The game loads its own save and carries on.
    time.later(3);
    expect(await park.startRound(setup(77), true)).toBe(id);
    await park.arrive(hole, 300);
    expect((await swing(3)).id).toBe(`${id}/${hole}/03`);
    await park.finishHole(hole, 3, 0);
    fine(park);
    expect((await park.cypher('MATCH (:Shot)-[r:NEXT]->(:Shot) RETURN count(r) AS n')).rows[0]!['n']).toBe(2);
    expect(await park.startRound(setup(77))).not.toBe(id);
  });

  it('begun again from the start is a new round, and the first try counts nowhere', async () => {
    const time = clock();
    const park = parkOf(content, wasm, { now: time.now });
    await park.boot();
    const [a, b] = holes as [string, string];
    const day: RoundSetup = {
      mode: 'expedition',
      holes: [a, b],
      tee: 'white',
      difficulty: 'standard',
      seed: 4242,
    };
    const card = async (hole: string, strokes: number) => {
      await park.arrive(hole, 0);
      const t = tee(hole);
      await park.shot(
        record({
          hole,
          stroke: 1,
          club: '7i',
          from: [t.x, t.z],
          to: [t.x, t.z + 9],
          surface: Surface.tee,
          endSurface: Surface.rough,
          pin: pinOf(hole),
        }),
      );
      await park.finishHole(hole, strokes, 1);
    };
    const first = await park.startRound(day);
    await card(a, 3);
    expect(await park.startRound(day)).not.toBe(first);
    await card(a, 5);
    // The same hole reported twice, as a game does that was closed on the card.
    await park.finishHole(a, 5, 1);
    await card(b, 6);
    const par = atlas.holes.get(a)!.par + atlas.holes.get(b)!.par;
    const recap = (await park.finishRound())!;
    fine(park);
    const over = 11 - par;
    expect(recap.title).toBe(
      `${['Level par', 'One over', 'Two over', 'Three over', 'Four over'][over]} through two holes`,
    );
    expect(recap.firsts).toContain('Your first round');
    expect((await park.best(a))!.strokes).toBe(5);
    time.later(1);
    await park.startRound(setup(1));
    expect((await park.arrive(a, 0)).traces.map((t) => t.strokes)).toEqual([5]);
    expect((await park.cypher('MATCH (:Card)-[r:THEN]->(:Card) RETURN count(r) AS n')).rows[0]!['n']).toBe(1);
    // An unfinished round of another day is not touched by this one.
    expect(await park.startRound(setup(2), true)).toBeTruthy();
    fine(park);
  });
});

describe('where the herds stand', () => {
  const seeds = Array.from({ length: 600 }, (_, i) => i * 7919 + 1);
  const shuts = (id: string) =>
    atlas.holes.get(id.split('/')[0]!)!.grounds.find((g) => g[0] === id.split('/')[1])![6] === 1;

  it('is in the way of a line on about one hole in three, and never the same for long', () => {
    const closed = new Map(holes.map((h) => [h, 0]));
    const used = new Map<string, number>();
    for (const seed of seeds) {
      const p = placeHerds(atlas, seed);
      expect(p.map((q) => q.herd).sort()).toEqual(content.herds.map((h) => h.id).sort());
      expect(new Set(p.map((q) => q.ground)).size).toBe(p.length);
      for (const q of p) used.set(q.ground, (used.get(q.ground) ?? 0) + 1);
      for (const h of new Set(p.filter((q) => shuts(q.ground)).map((q) => q.ground.split('/')[0]!)))
        closed.set(h, closed.get(h)! + 1);
      // Animals in their season only, and not two herds in the way of one hole.
      for (const q of p) {
        const hole = atlas.holes.get(q.ground.split('/')[0]!)!;
        expect(
          atlas.herds.get(q.herd)!.range.some((r) => r.hole === hole.id && r.seasons.includes(hole.season)),
        ).toBe(true);
      }
      expect(new Set(p.filter((q) => shuts(q.ground)).map((q) => q.ground.split('/')[0])).size).toBe(
        p.filter((q) => shuts(q.ground)).length,
      );
    }
    const share = [...closed.values()].reduce((s, n) => s + n, 0) / seeds.length / holes.length;
    expect(share).toBeGreaterThan(0.27);
    expect(share).toBeLessThan(0.4);
    for (const h of content.holes) {
      if (h.grounds.some((g) => g[6])) expect(closed.get(h.id)! / seeds.length, h.id).toBeGreaterThan(0.25);
      expect(closed.get(h.id)! / seeds.length, h.id).toBeLessThan(0.8);
    }
    for (const n of used.values()) expect(n / seeds.length).toBeLessThan(0.6);
  });

  it('is the same for everyone with the same seed', async () => {
    const at = async (park: Park) => {
      const out: unknown[] = [];
      for (const hole of holes)
        for (const h of (await park.arrive(hole, 0)).herds) out.push([h.id, h.hole, h.at]);
      return out;
    };
    const [a, b] = [parkOf(content, wasm), parkOf(content, wasm)];
    await a.boot();
    await b.boot();
    // One of them has played before.
    await b.startRound(setup(5));
    await b.startRound({ ...setup(99), mode: 'expedition' });
    await a.startRound({ ...setup(99), mode: 'expedition' });
    const places = await at(a);
    expect(places.length).toBe(content.herds.length);
    expect(await at(b)).toEqual(places);
    await b.startRound(setup(6));
    expect(await at(b)).not.toEqual(places);
    // Back to the round that was left: its animals are where they were.
    await b.startRound({ ...setup(99), mode: 'expedition' }, true);
    expect(await at(b)).toEqual(places);
    fine(a);
    fine(b);
  });

  it('brings elk near the line of play in the rut', () => {
    const elk = content.herds.filter((h) => h.model === 'elk');
    expect(elk.length).toBeGreaterThan(0);
    const off = (id: string) =>
      atlas.holes.get(id.split('/')[0]!)!.grounds.find((g) => g[0] === id.split('/')[1])![7];
    const far = (rut: boolean, herd: string) =>
      seeds.reduce(
        (s, n) => s + off(placeHerds(atlas, n, new Map(), rut).find((p) => p.herd === herd)!.ground),
        0,
      ) / seeds.length;
    for (const h of elk) {
      const g = atlas.holes.get(h.home.split('/')[0]!)!.grounds;
      expect(far(true, h.id)).toBeLessThan(far(false, h.id));
      if (g.some((x) => x[6]))
        for (const n of seeds.slice(0, 60))
          expect(shuts(placeHerds(atlas, n, new Map(), true).find((p) => p.herd === h.id)!.ground)).toBe(
            true,
          );
    }
  });

  it('leaves a good line from every tee, whatever stands where, and says which one is closed and why', async () => {
    const park = parkOf(content, wasm);
    await park.boot();
    await park.startRound(setup(1));
    for (const h of content.holes) {
      if (!h.grounds.length) continue;
      await park.arrive(h.id, 0);
      const herd = content.herds.find((q) => q.range.some((r) => r.hole === h.id))!;
      const on = (g: (typeof h.grounds)[number]): HerdState => ({
        id: herd.id,
        species: herd.model,
        name: herd.name,
        count: herd.count,
        hole: h.id,
        at: [g[1], g[2]],
        radius: g[3],
        keep: herd.keep,
        moved: null,
      });
      const beside = h.grounds.filter((g) => !g[6]).map(on);
      for (const t of atlas.zones.get(h.id)!.filter((z) => z.kind === 'tee')) {
        const free = await park.lines(h.id, [t.x, t.z], { herds: [] });
        const best = Math.min(...free.map((l) => l.expected));
        for (const g of h.grounds) {
          const now = await park.lines(h.id, [t.x, t.z], { herds: g[6] ? [on(g), ...beside] : beside });
          const open = now.filter((l) => l.open);
          expect(open.length, `${h.id}/${g[0]} from ${t.id}`).toBeGreaterThan(0);
          expect(
            Math.min(...open.map((l) => l.expected)) - best,
            `${h.id}/${g[0]} from ${t.id}`,
          ).toBeLessThan(0.8);
          if (t.id.endsWith('tee-white'))
            expect(
              now.some((l) => !l.open),
              `${h.id}/${g[0]} closes a line`,
            ).toBe(g[6] === 1);
          for (const l of now)
            if (!l.open) {
              const why = await park.why({ label: 'Line', id: l.id });
              expect(why[0]!.text).toBe(`${l.name} is closed`);
              expect(why[1]!.ref).toEqual({ label: 'Herd', id: herd.id });
            }
        }
      }
    }
    fine(park);
  });
});

describe('animals the graph does not know', () => {
  it('never cost a stroke, and close nothing', async () => {
    const park = parkOf(content, wasm, { now: clock().now });
    await park.boot();
    const hole = content.herds[0]!.home.split('/')[0]!;
    await park.startRound(setup(1, [hole]));
    await park.arrive(hole, 0);
    const t = tee(hole);
    const smart = (await park.lines(hole, [t.x, t.z], { herds: [] })).find((l) => l.kind === 'smart')!;
    const ghost: HerdState = {
      id: `${hole}/bison-0`,
      species: 'bison',
      name: 'the bison',
      count: 9,
      hole,
      at: smart.points[1]!,
      radius: 30,
      keep: 23,
      moved: null,
    };
    expect((await park.lines(hole, [t.x, t.z], { herds: [ghost] })).every((l) => l.open)).toBe(true);
    const r = await intoHerd(park, hole, ghost);
    expect(r.id).toBeTruthy();
    expect(r.herdsMoved).toEqual([]);
    fine(park);
  });
});

describe('the caddie', () => {
  it('uses your own shots from the same place, and shows them', async () => {
    const time = clock();
    const park = parkOf(content, wasm, { now: time.now });
    await park.boot();
    const hole = content.holes.find((h) => h.par === 3)!.id;
    const t = tee(hole);
    const pin = pinOf(hole);
    await park.startRound(setup(1, [hole]));
    await park.arrive(hole, 0);
    const first = (await fromTee(park, hole))!;
    // Four rounds, always twenty percent short with the club the caddie named.
    for (let k = 0; k < 4; k++) {
      time.later(1);
      await park.startRound(setup(30 + k, [hole]));
      await park.arrive(hole, 0);
      const to: [number, number] = [t.x + (pin[0] - t.x) * 0.8, t.z + (pin[1] - t.z) * 0.8];
      await park.shot(
        record({
          hole,
          stroke: 1,
          club: first.club,
          from: [t.x, t.z],
          to,
          target: pin,
          surface: Surface.tee,
          endSurface: Surface.rough,
          pin,
        }),
      );
      await park.finishHole(hole, 4, 1);
      await park.finishRound();
    }
    await park.startRound(setup(40, [hole]));
    await park.arrive(hole, 0);
    const now = (await fromTee(park, hole))!;
    fine(park);
    const order = content.clubs.map((c) => c.id as ClubId);
    expect(order.indexOf(now.club)).toBeLessThan(order.indexOf(first.club));
    expect(now.evidence.length).toBeGreaterThan(2);
    expect(now.evidence[0]).toMatchObject({ when: 'today' });
    expect(now.line).toMatch(/Your last four \S+s from here all came up short\.$/);
    const why = await park.why(now.ref);
    expect(why.length).toBe(now.evidence.length + 1);
    expect(why[1]!.text).toMatch(/to rest in the rough/);
    const seen = (await park.neighbourhood(now.ref)).nodes.map((n) => n.label);
    expect(seen[0]).toBe('Zone');
    expect(seen.filter((l) => l === 'Shot').length).toBeGreaterThanOrEqual(now.evidence.length);
  });

  it('says how many of how many, and shows exactly those', async () => {
    const time = clock();
    const hole = content.holes.find((h) => h.par === 3)!.id;
    const t = tee(hole);
    const pin = pinOf(hole);
    const after = async (shares: number[]) => {
      const park = parkOf(content, wasm, { now: time.now });
      await park.boot();
      await park.startRound(setup(1, [hole]));
      await park.arrive(hole, 0);
      const { club } = (await fromTee(park, hole))!;
      for (const [i, f] of shares.entries())
        await park.shot(
          record({
            hole,
            stroke: i + 1,
            club,
            from: [t.x, t.z],
            to: [t.x + (pin[0] - t.x) * f, t.z + (pin[1] - t.z) * f],
            target: pin,
            surface: Surface.tee,
            endSurface: Surface.rough,
            pin,
          }),
        );
      const now = (await fromTee(park, hole))!;
      fine(park);
      return { now, club };
    };
    // Two bad swings of five are no reason for another club, whatever their average says.
    const two = await after([0.75, 0.75, 0.96, 0.96, 0.96]);
    expect(two.now.club).toBe(two.club);
    expect(two.now.line).not.toMatch(/short/);
    const three = await after([0.8, 0.8, 0.8, 0.96, 0.96]);
    expect(three.now.line).toMatch(/Your last five \S+s from here: three came up short\.$/);
    expect(three.now.evidence.length).toBe(3);
    expect(three.now.evidence.every((e) => e.club === three.club)).toBe(true);
  });

  it('knows what the player did with the other clubs, for when one of them is the one to take', async () => {
    const hole = content.holes.find((h) => h.par === 3)!.id;
    const t = tee(hole);
    const pin = pinOf(hole);
    const park = parkOf(content, wasm);
    await park.boot();
    await park.startRound(setup(1, [hole]));
    await park.arrive(hole, 0);
    const first = (await fromTee(park, hole))!;
    expect(first.memory).toEqual({});
    const order = content.clubs.map((c) => c.id as ClubId);
    const longer = order[order.indexOf(first.club) - 1]!;
    for (let k = 1; k <= 3; k++)
      await park.shot(
        record({
          hole,
          stroke: k,
          club: longer,
          from: [t.x, t.z],
          to: [pin[0], pin[1]],
          target: pin,
          surface: Surface.tee,
          endSurface: Surface.green,
          pin,
        }),
      );
    const now = (await fromTee(park, hole))!;
    expect(now.club).toBe(first.club);
    expect(now.evidence).toEqual([]);
    expect(now.memory![longer]).toMatch(/^Your last three from here flew \d+/);
    park.amend(now.ref, 'The longer one.', longer);
    const why = await park.why(now.ref);
    expect(why[0]!.text).toBe('The longer one');
    expect(why.length).toBe(4);
    fine(park);
  });

  it('takes a longer club into the wind and a shorter one with it', async () => {
    const park = parkOf(content, wasm);
    await park.boot();
    const hole = content.holes.find((h) => h.par === 3)!.id;
    await park.startRound(setup(1, [hole]));
    await park.arrive(hole, 0);
    const order = content.clubs.map((c) => c.id as ClubId);
    const line = (Math.atan2(pinOf(hole)[0] - tee(hole).x, -(pinOf(hole)[1] - tee(hole).z)) * 180) / Math.PI;
    const [calm, into, help] = [
      await fromTee(park, hole),
      await fromTee(park, hole, { speed: 9, from: line }),
      await fromTee(park, hole, { speed: 9, from: line + 180 }),
    ];
    expect(order.indexOf(into!.club)).toBeLessThan(order.indexOf(calm!.club));
    expect(order.indexOf(help!.club)).toBeGreaterThan(order.indexOf(calm!.club));
  });

  it('reads putts from your putts', async () => {
    const park = parkOf(content, wasm);
    await park.boot();
    const hole = holes[0]!;
    const pin = pinOf(hole);
    await park.startRound(setup(1, [hole]));
    await park.arrive(hole, 0);
    const ask = () =>
      park.advise({
        hole,
        at: [pin[0] + 6, 0, pin[1]],
        surface: Surface.green,
        toPin: 6,
        wind: { speed: 0, from: 0 },
        lie: lie(Surface.green),
      });
    expect(await ask()).toMatchObject({ club: 'pt', type: 'putt', line: '20 feet.', evidence: [] });
    for (let k = 1; k <= 4; k++)
      await park.shot(
        record({
          hole,
          stroke: k,
          club: 'pt',
          from: [pin[0] + 6, pin[1]],
          to: [pin[0] + 1.2, pin[1]],
          target: pin,
          surface: Surface.green,
          endSurface: Surface.green,
          pin,
        }),
      );
    expect((await ask())!.line).toBe('20 feet. Your last four from about here finished 4 feet short.');
    const hole6 = (k: number) =>
      park.shot(
        record({
          hole,
          stroke: k,
          club: 'pt',
          from: [pin[0] + 6, pin[1]],
          to: pin,
          target: pin,
          surface: Surface.green,
          endSurface: Surface.green,
          pin,
          holed: true,
        }),
      );
    for (let k = 5; k <= 9; k++) await hole6(k);
    expect((await ask())!.line).toBe('20 feet. You holed five of your last six from about here.');
    await hole6(10);
    expect((await ask())!.line).toBe('20 feet. You holed your last six from about here.');
    fine(park);
  });
});

describe('lines of play', () => {
  /** The content with one geyser standing in the way of the best stroke from a tee. */
  const withVent = (): { c: Content; hole: string; vent: string } => {
    const c = structuredClone(content);
    const h = c.holes.find((q) => q.par > 3)!;
    const vent = c.features.find((f) => f.kind === 'geyser')!;
    h.closers.push(vent.id);
    h.vents.push([vent.id, vent.name]);
    const tees = h.zones.findIndex((z) => z[1] !== 0);
    for (let a = 0; a < tees; a++) {
      const best = h.plays.findIndex((v, i) => i % 7 === 0 && v === a);
      h.plays[best + 6] = h.plays[best + 6]! | (1 << (h.closers.length - 1));
    }
    return { c, hole: h.id, vent: vent.id };
  };

  it('close while a geyser erupts across them, and open again', async () => {
    const { c, hole, vent } = withVent();
    const park = parkOf(c, wasm);
    await park.boot();
    await park.startRound(setup(1));
    await park.arrive(hole, 0);
    const at: [number, number] = [tee(hole).x, tee(hole).z];
    const before = await park.lines(hole, at, {});
    expect(before.every((l) => l.open)).toBe(true);
    await park.eruption(vent, hole, 100, 'began');
    const during = await park.lines(hole, at, { geysers: [vent] });
    const shut = during.find((l) => !l.open)!;
    expect(shut.closedBy!.text).toMatch(/is erupting across it$/);
    expect(shut.points[1]).toEqual(before.find((l) => l.kind === 'smart')!.points[1]);
    expect(during.some((l) => l.open && l.kind === 'smart')).toBe(true);
    const why = await park.why({ label: 'Line', id: shut.id });
    expect(why[0]!.text).toMatch(/is closed$/);
    expect(why[1]!.text).toMatch(/began to erupt$/);
    await park.eruption(vent, hole, 400, 'ended');
    expect((await park.lines(hole, at, { geysers: [] })).map((l) => l.id)).toEqual(before.map((l) => l.id));
    fine(park);
  });

  it('close where a herd stands', async () => {
    const park = parkOf(content, wasm);
    await park.boot();
    await park.startRound(setup(1));
    let near = 0;
    for (const herd of content.herds) {
      const hole = herd.home.split('/')[0]!;
      const { herds } = await park.arrive(hole, 0);
      const here = herds.find((h) => h.id === herd.id);
      // Out on another hole of its range in this round.
      if (!here) continue;
      const at: [number, number] = [tee(hole).x, tee(hole).z];
      // The best line of all, whatever the herd of this round is in the way of: a closed one is shown only for being better.
      const lines = await park.lines(hole, at, { herds: [] });
      const smart = lines.find((l) => l.kind === 'smart' && l.open)!;
      const there: HerdState = { ...here, at: smart.points[1]! };
      // From the first place of a line that is too near to them.
      const far = (l: { points: [number, number][] }, [hx, hz]: readonly [number, number]): number =>
        l.points
          .slice(1)
          .map((q) => Math.hypot(q[0] - hx, q[1] - hz))
          .find((q) => q < there.radius + there.keep)!;
      const now = await park.lines(hole, at, { herds: [there] });
      const shut = now.find((l) => !l.open)!;
      expect(shut.closedBy!.ref).toEqual({ label: 'Herd', id: herd.id });
      expect(shut.closedBy!.text).toMatch(
        far(shut, there.at) < there.radius ? / are standing there$/ : / are too close to it$/,
      );
      // Beside the place the ball goes to, but nearer than one may come: then it is not said to be there.
      const [x, z] = smart.points[1]!;
      const beside: [number, number] = [x + there.radius + 5, z];
      for (const l of (await park.lines(hole, at, { herds: [{ ...there, at: beside }] })).filter(
        (q) => !q.open,
      )) {
        const d = far(l, beside);
        expect(l.closedBy!.text).toMatch(d < there.radius ? / are standing there$/ : / are too close to it$/);
        if (d >= there.radius) near++;
      }
      for (const l of now)
        if (l.open)
          expect(Math.hypot(l.points[1]![0] - there.at[0], l.points[1]![1] - there.at[1])).toBeGreaterThan(
            there.radius + there.keep,
          );
      // On any of the places where herds really stand there is still a way.
      for (const g of atlas.holes.get(hole)!.grounds) {
        const open = await park.lines(hole, at, { herds: [{ ...there, at: [g[1], g[2]], radius: g[3] }] });
        expect(open.some((l) => l.open && l.kind === 'smart')).toBe(true);
      }
    }
    expect(near).toBeGreaterThan(0);
    fine(park);
  });
});

describe('the list of lines', () => {
  it('is empty while putting', async () => {
    const park = parkOf(content, wasm);
    await park.boot();
    await park.startRound(setup(1));
    for (const h of content.holes) {
      await park.arrive(h.id, 0);
      const pin = pinOf(h.id);
      expect(await park.lines(h.id, [pin[0] + 1.5, pin[1]], {})).toEqual([]);
    }
    fine(park);
  });

  it('never gives two lines the same name, from any tee or fairway', async () => {
    const park = parkOf(content, wasm);
    await park.boot();
    await park.startRound(setup(1));
    let far = 0;
    for (const h of content.holes) {
      await park.arrive(h.id, 0);
      for (const z of atlas.zones.get(h.id)!.filter((q) => q.kind === 'tee' || q.kind === 'fairway')) {
        const lines = await park.lines(h.id, [z.x, z.z], { herds: [] });
        expect(new Set(lines.map((l) => l.name)).size, lines.map((l) => l.name).join(' | ')).toBe(
          lines.length,
        );
        // "Driver to a spot short of the green", not "Driver to short of the green".
        for (const l of lines) expect(l.name).not.toMatch(/ to (?!the |a )/);
        if (lines.some((l) => /, \d+ yards$/.test(l.name))) far++;
      }
    }
    expect(far).toBeGreaterThan(0);
    fine(park);
  });
});

describe('geysers', () => {
  const pair = content.links.find((l) => l.type === 'INDICATES');
  it.runIf(pair)('a sign gives a forecast, and the eruption remembers it', async () => {
    const park = parkOf(content, wasm);
    await park.boot();
    const hole = atlas.features.get(pair!.to)!.seen[0]!.hole;
    await park.startRound(setup(1));
    const a = await park.arrive(hole, 0);
    expect(a.forecasts.find((f) => f.geyser === pair!.to)).toMatchObject({
      next: null,
      signs: [expect.objectContaining({ geyser: pair!.from })],
    });
    await park.eruption(pair!.from, hole, 600, 'began');
    const f = (await park.forecasts(hole, 700)).find((x) => x.geyser === pair!.to)!;
    expect(f.next! - f.window!).toBe(600 + pair!.lag![0] * 60);
    expect(f.text).toMatch(/is running/);
    await park.eruption(pair!.to, hole, 900, 'began');
    const id = (await park.cypher(`MATCH (e:Eruption {clock: 900}) RETURN e.id AS id`)).rows[0]![
      'id'
    ] as string;
    const why = await park.why({ label: 'Eruption', id });
    expect(why.map((s) => s.rel)[0]).toBe('after');
    expect((await park.see(pair!.to, hole, 'eruption'))[0]).toMatchObject({ id: pair!.to, state: 'found' });
    expect(await park.see(pair!.to, hole, 'eruption')).toEqual([]);
    fine(park);
  });
});

describe('the journal', () => {
  it('says what is the matter when it has nothing to show', () => {
    const say = (
      graphState: 'loading' | 'ready' | 'failed',
      graph: { ready: boolean; tab?: 'mine' | 'held' | 'paused'; full?: boolean },
      failed = false,
    ): JournalState => journalState({ graphState, graph }, failed);
    expect(say('loading', { ready: false })).toBe('loading');
    expect(say('failed', { ready: false })).toBe('failed');
    expect(say('ready', { ready: false, tab: 'held' })).toBe('elsewhere');
    expect(say('ready', { ready: true, tab: 'paused' })).toBe('elsewhere');
    expect(say('ready', { ready: true, tab: 'mine' }, true)).toBe('unread');
    expect(say('ready', { ready: true, tab: 'mine', full: true })).toBe('full');
    expect(say('ready', { ready: true, tab: 'mine' })).toBe('empty');
    expect(new Set(Object.values(NOTHING)).size).toBe(6);
    // "Nothing yet" is said only where that is so.
    for (const k of ['loading', 'failed', 'elsewhere', 'unread'] as const)
      expect(NOTHING[k]).not.toMatch(/nothing yet/i);
  });

  it('does not take a question that failed for an empty journal', async () => {
    const park = parkOf(content, wasm);
    await park.boot();
    vi.spyOn(Reflect.get(park, 'conn') as Db, 'query').mockRejectedValueOnce(new Error('busy'));
    await expect(park.journal()).rejects.toThrow('busy');
    expect((await park.journal()).length).toBeGreaterThan(0);
  });

  it('opens like a map: a find gives clues, and a clue leads to the next find', async () => {
    const park = parkOf(content, wasm);
    await park.boot();
    await park.startRound(setup(1));
    const start = content.features.find((f) => f.starter && atlas.links.get(f.id)!.length > 3)!;
    const [entry] = await park.see(start.id, start.seen[0]!.hole, 'near');
    expect(entry).toMatchObject({ state: 'found', name: start.name });
    expect(entry!.source!.url).toMatch(/^https:/);
    const j = await park.journal();
    const lead = j.find((e) => e.state === 'clue' && e.links.some((l) => l.to === start.id))!;
    expect(lead.clue).not.toContain(atlas.features.get(lead.id)!.name);
    await park.see(lead.id, lead.hole!, 'looked');
    const why = await park.why({ label: 'Entry', id: lead.id });
    expect(why.length).toBe(2);
    expect(why[1]!.text).toContain(start.as ?? start.name);
    expect(why[1]!.ref).toEqual({ label: 'Entry', id: start.id });
    fine(park);
  });

  it('speaks metres to those who have chosen them, in what is known already as well', async () => {
    const park = parkOf(content, wasm);
    await park.boot();
    await park.startRound(setup(1));
    for (const f of content.features)
      if (f.metric || atlas.links.get(f.id)!.some((l) => l.metric)) await park.see(f.id, holes[0]!, 'near');
    const said = async () =>
      (await park.journal()).flatMap((e) => [e.text ?? '', ...e.links.map((l) => l.text)]).filter(Boolean);
    const long = [...content.features, ...content.links].filter((t) => t.metric);
    const before = await said();
    for (const t of long) expect(before).toContain(t.text);
    speak('metres');
    const after = await said();
    const why = await park.why({ label: 'Feature', id: 'steamboat' });
    speak('yards');
    for (const t of long) {
      expect(after).toContain(t.metric);
      expect(after).not.toContain(t.text);
    }
    expect(why.map((w) => w.text).join('. ')).toMatch(/140 metres/);
    expect(await said()).toEqual(before);
    fine(park);
  });

  it('can be completed, and keeps something for later on every hole', async () => {
    const time = clock();
    const park = parkOf(content, wasm, { now: time.now });
    await park.boot();
    let most = 0;
    let rounds = 0;
    const found = () => park.journal().then((j) => j.filter((e) => e.state === 'found').length);
    for (; rounds < 12 && (await found()) < content.features.length; rounds++) {
      await park.startRound(setup(rounds));
      for (const hole of holes) {
        const before = await found();
        await park.arrive(hole, 0);
        // Somebody who goes to look at everything and stops at every eruption.
        for (const f of await park.sights(hole))
          if (f.how === 'eruption' && !f.found) await park.see(f.id, hole, 'eruption');
        const seen = await found();
        for (const f of await park.sights(hole)) {
          const x = f.at ?? [tee(hole).x, tee(hole).z];
          const on = content.features.find((q) => q.id === f.id)!.on?.[0] ?? Surface.fairway;
          await park.shot(
            record({
              hole,
              stroke: 1,
              club: '9i',
              from: x,
              to: x,
              surface: on,
              endSurface: on,
              pin: pinOf(hole),
            }),
          );
        }
        most = Math.max(most, (await found()) - seen);
        expect(before).toBeLessThanOrEqual(seen);
      }
      time.later(1);
    }
    fine(park);
    expect(await found()).toBe(content.features.length);
    // Three in a visit, and one more only when a ball upsets animals the player had not met.
    expect(most).toBeLessThanOrEqual(4);
    expect(rounds).toBeGreaterThan(2);
    expect((await park.journal()).every((e) => e.state === 'found')).toBe(true);
  });
});
