/**
 * What must be true of content.json, as a list of problems (empty when all is well). `check` looks at the file alone,
 * and the build refuses to write a file that fails it. `askEngine` loads the file into the real engine and asks the
 * same kind of question there, through the statements the game uses.
 */
import type { InitInput } from '@relate/relate-wasm';
import { Atlas, type Content, type HoleContent } from '../../src/graph/content.ts';
import { ddl, holeSteps, parkSteps, step } from '../../src/graph/load.ts';
import { Local } from '../../src/graph/local.ts';

const SOURCES = ['usgs', 'nps', 'paper', 'game'];
const HOSTS = ['nps.gov', 'usgs.gov', 'govinfo.gov', 'pmc.ncbi.nlm.nih.gov', 'doi.org'];
const KINDS = ['geyser', 'spring', 'mudpot', 'terrace', 'fumarole', 'waterfall', 'river', 'lake', 'canyon', 'mountain', 'rock', 'animal', 'bird', 'fish', 'plant', 'microbe', 'building', 'road', 'person', 'event'];
const SEASONS = ['winter', 'spring', 'summer', 'autumn'];
const HERD_KEYS = ['id', 'name', 'species', 'model', 'count', 'keep', 'home', 'range', 'source'];

const trusted = (url: string | undefined): boolean => {
  if (!url || !URL.canParse(url)) return false;
  const u = new URL(url);
  return u.protocol === 'https:' && HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
};

/** Everything that can be reached from `from`. */
export function reach<T>(from: Iterable<T>, next: Map<T, T[]>): Set<T> {
  const seen = new Set<T>();
  for (const todo = [...from]; todo.length; ) {
    const x = todo.pop()!;
    if (seen.has(x)) continue;
    seen.add(x);
    todo.push(...(next.get(x) ?? []));
  }
  return seen;
}

/** Zones of a hole from which the cup can be reached while `closed` (bits of a stroke's last field) is shut. */
function playable(h: HoleContent, closed = 0): Set<number> {
  const back = new Map<number, number[]>();
  for (let i = 0; i < h.plays.length; i += 7) {
    if (h.plays[i + 6]! & closed) continue;
    const to = h.plays[i + 1]!;
    if (!back.has(to)) back.set(to, []);
    back.get(to)!.push(h.plays[i]!);
  }
  return reach([h.zones.length - 1], back);
}

export function check(c: Content): string[] {
  const bad: string[] = [];
  const need = (ok: unknown, text: string): void => void (ok || bad.push(text));
  const unique = (what: string, ids: (string | number)[]): void => {
    const seen = new Set<string | number>();
    for (const id of ids) {
      need(!seen.has(id), `${what} ${id} appears twice`);
      seen.add(id);
    }
  };

  need(c.holes.length > 0, 'there are no holes');
  unique('hole', c.holes.map((h) => h.id));
  unique('hole number', c.holes.map((h) => h.number));
  unique('entry', c.features.map((f) => f.id));
  unique('entry name', c.features.map((f) => f.name));
  unique('herd', c.herds.map((h) => h.id));
  unique('herd name', c.herds.map((h) => h.name));
  unique('place', [...c.places.map((p) => p.id), ...c.holes.map((h) => h.id)]);
  unique('link', c.links.map((l) => `${l.from} ${l.type} ${l.to}`));
  need(!/\b(TODO|TBD|FIXME|lorem|placeholder)\b/i.test(JSON.stringify(c)), 'unfinished text in the content');

  const holes = new Set(c.holes.map((h) => h.id));
  const features = new Set(c.features.map((f) => f.id));

  for (const h of c.holes) {
    const n = h.zones.length;
    unique(`${h.id}: zone`, h.zones.map((z) => z[0]));
    need(h.zones[n - 1]?.[0] === 'cup', `${h.id}: the last zone must be the cup`);
    need(h.closers.length <= 30, `${h.id}: more than 30 things that can close a stroke`);
    need([h.carries, h.runs, h.lands].every((a) => a.length === c.clubs.length), `${h.id}: a club has no yardage`);
    need(h.pins.length > 0, `${h.id}: no pins`);
    need(SEASONS.includes(h.season), `${h.id}: no season`);
    let sound = h.plays.length % 7 === 0;
    for (let i = 0; i < h.plays.length; i += 7) {
      const [a, b, club, carry, w, risk, by] = h.plays.slice(i, i + 7) as [number, number, number, number, number, number, number];
      sound &&= a < n && b < n && a !== b && !!c.clubs[club] && carry >= 0 && w > 0 && risk >= 0 && risk <= 1000 && by < 2 ** h.closers.length;
    }
    need(sound, `${h.id}: a stroke has impossible numbers`);
    const tees = h.zones.flatMap((z, i) => (z[1] === 0 ? [i] : []));
    need(tees.length > 0, `${h.id}: no tees`);
    const open = playable(h);
    h.zones.forEach((z, i) => need(open.has(i), `${h.id}: no way to the hole from ${z[0]}`));
    h.closers.forEach((what, bit) => {
      const left = playable(h, 1 << bit);
      for (const t of tees) need(left.has(t), `${h.id}: ${what} closes every way from ${h.zones[t]![0]}`);
    });
  }

  for (const f of c.features) {
    need(KINDS.includes(f.kind), `${f.id}: unknown kind ${f.kind}`);
    const sentences = f.text.split(/[.!?](?:\s|$)/).filter((s) => s.trim()).length;
    need(sentences >= 1 && sentences <= 4 && f.text.length <= 330, `${f.id}: the text should be one to three sentences (has ${sentences}, ${f.text.length} characters)`);
    need(trusted(f.source?.[1]), `${f.id}: no source, or one we do not accept (${f.source?.[1]})`);
    need(f.hint?.length > 5 && f.hint.length < 80, `${f.id}: needs a short hint for its clues`);
    need(f.seen.length > 0, `${f.id}: cannot be met anywhere`);
    for (const s of f.seen) need(holes.has(s.hole), `${f.id}: seen on ${s.hole}, which does not exist`);
  }

  const next = new Map<string, string[]>(c.features.map((f) => [f.id, []]));
  for (const l of c.links) {
    const name = `${l.from} ${l.type} ${l.to}`;
    need(features.has(l.from) && features.has(l.to), `${name}: an end is missing`);
    need(c.kinds[l.type], `${name}: no wording for this kind of link`);
    need(SOURCES.includes(l.source), `${name}: unknown source tag`);
    need(l.source === 'game' || trusted(l.url), `${name}: a claim about the real park needs a source we accept`);
    need(l.text?.length > 8, `${name}: no text`);
    if (l.type === 'INDICATES') need(l.lag?.length === 2 && l.lag[0] <= l.lag[1], `${name}: needs the minutes from the sign to the eruption`);
    next.get(l.from)?.push(l.to);
    next.get(l.to)?.push(l.from);
  }
  for (const [k, v] of Object.entries(c.kinds)) need([v.clue, v.clueBack].every((t) => t?.includes('{a}')) && v.rel && v.back, `${k}: a clue needs {a} in both directions, and both relations in words`);
  const met = reach(c.features.filter((f) => f.starter).map((f) => f.id), next);
  for (const f of c.features) need(met.has(f.id), `${f.id}: no clue leads to it from what a new player meets`);

  const grounds = new Set(c.holes.flatMap((h) => h.grounds.map((g) => `${h.id}/${g[0]}`)));
  unique('home ground of a herd', c.herds.map((h) => h.home));
  for (const h of c.herds) {
    need(grounds.has(h.home), `${h.id}: its home ground ${h.home} does not exist`);
    need(features.has(h.species), `${h.id}: no journal entry for ${h.species}`);
    need(h.keep >= 23, `${h.id}: the park asks for at least 23 metres`);
    need(h.count > 1, `${h.id}: one animal is not a herd`);
    need(h.range.some((r) => h.home.startsWith(`${r.hole}/`)), `${h.id}: its range leaves out its home`);
    for (const r of h.range) need(holes.has(r.hole) && r.seasons.length > 0 && r.seasons.every((s) => SEASONS.includes(s)), `${h.id}: bad range`);
    need(trusted(h.source?.[1]), `${h.id}: no source for its range`);
    // By design: a herd is a group and nothing more. No leader, no rank, no order of any kind.
    for (const k of Object.keys(h)) need(HERD_KEYS.includes(k), `${h.id}: unexpected property ${k}`);
  }

  const roads = new Map<string, string[]>();
  for (const [a, b, miles] of c.roads) {
    need(miles > 0, `road ${a} to ${b} has no length`);
    roads.set(a, [...(roads.get(a) ?? []), b]);
    roads.set(b, [...(roads.get(b) ?? []), a]);
  }
  if (c.holes.length > 1) {
    const all = reach([c.holes[0]!.id], roads);
    for (const h of c.holes) need(all.has(h.id), `no road to ${h.id}`);
  }
  return bad;
}

/** The same content in the engine. `count` receives how many questions were asked of what. */
export async function askEngine(c: Content, wasm: InitInput, count: (what: string, n: number) => void = () => {}): Promise<string[]> {
  const bad: string[] = [];
  const db = new Local(wasm);
  await db.open();
  const atlas = new Atlas(c);
  for (const s of ddl()) await db.query(s);
  await db.tx(parkSteps(atlas));
  const ask = (q: string, cypher: string, params?: unknown) => db.query<Record<string, unknown>>({ q, cypher, params });
  const none = async (q: string, cypher: string, say: (r: Record<string, unknown>) => string): Promise<void> => {
    for (const r of await ask(q, cypher)) bad.push(say(r));
  };

  // A MATCH that finds nothing writes nothing and says nothing, so count what arrived.
  const [arrived] = await ask('counts', `MATCH (z:Zone) WITH count(z) AS zones MATCH (f:Feature) WITH zones, count(f) AS features MATCH (:Feature)-[l]->(:Feature) RETURN zones, features, count(l) AS links`);
  const sent = { zones: c.holes.reduce((n, h) => n + h.zones.length, 0), features: c.features.length, links: c.links.length };
  for (const [k, n] of Object.entries(sent)) if (arrived?.[k] !== n) bad.push(`${k}: ${n} in the file, ${String(arrived?.[k])} in the store`);

  // Open the journal the way a player does: meet the first things, then follow every clue until none is left.
  await ask('player', `CREATE (:Player {id: 'me'})`);
  let ids = (await db.query<{ id: string }>(step('starters'))).map((r) => r.id);
  let rounds = 0;
  for (; ids.length && rounds < 50; rounds++) {
    await db.query(step('find', { ids, hole: '', how: 'near', round: '', seq: rounds, at: '', verb: '', event: `${rounds}/` }));
    ids = (await db.query<{ id: string }>(step('frontier'))).map((r) => r.id);
  }
  await none('entries without a clue', `MATCH (u:Feature) WHERE NOT EXISTS { (:Player)-[:FOUND]->(u) } RETURN u.id AS id`, (r) => `${String(r['id'])}: no clue leads to it`);
  await none('claims without a source', `MATCH (a:Feature)-[l]->(b:Feature) WHERE l.source <> 'game' AND l.url IS NULL RETURN a.id AS a, type(l) AS t, b.id AS b`, (r) => `${String(r['a'])} ${String(r['t'])} ${String(r['b'])}: no source`);
  await none('orphans', `MATCH (n) WHERE NOT n:Meta AND NOT n:Club AND NOT EXISTS { (n)--() } RETURN labels(n)[0] AS l, n.id AS id`, (r) => `${String(r['l'])} ${String(r['id'])} has no links at all`);
  await none('herds without ground', `MATCH (h:Herd) WHERE NOT EXISTS { (h)-[:AT]->(:Ground)-[:ON_HOLE]->(:Hole) } RETURN h.id AS id`, (r) => `${String(r['id'])} stands nowhere`);
  count('journal entries', c.features.length);
  count('links', c.links.length);

  let closures = 0;
  for (const h of c.holes) {
    const steps = holeSteps(h, c.clubs);
    await db.tx(steps);
    const [n] = await ask('strokes', 'MATCH (:Zone {hole: $hole})-[r:PLAYS_TO]->() RETURN count(r) AS n', { hole: h.id });
    if (n?.['n'] !== h.plays.length / 7) bad.push(`${h.id}: ${h.plays.length / 7} strokes in the file, ${String(n?.['n'])} in the store`);
    for (const what of [null, ...h.closers]) {
      await db.query(step('shut', { hole: h.id, by: what ? [what] : [], zones: [] }));
      for (const t of atlas.zones.get(h.id)!.filter((z) => z.kind === 'tee')) {
        closures++;
        const way = await db.query<{ zones: string[] }>(step('fewest', { from: t.id, cup: atlas.cup(h.id)!.id }));
        const lines = await db.query<{ expected: number }>(step('linesFrom', { from: t.id, cup: atlas.cup(h.id)!.id }));
        if (!way.length || !lines.length) bad.push(`${h.id}: no way from ${t.id}${what ? ` while ${what} is in the way` : ''}`);
      }
    }
  }
  count('ways from a tee, with and without each closure', closures);

  let trips = 0;
  for (const h of c.holes) {
    const r = await db.query<{ hole: string }>(step('roads', { from: h.id }));
    trips += r.length;
    if (r.length !== c.holes.length - 1) bad.push(`${h.id}: roads lead to ${r.length} of ${c.holes.length - 1} other holes`);
  }
  count('road trips', trips);
  await db.close();
  return bad;
}
