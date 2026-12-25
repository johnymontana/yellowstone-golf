/**
 * Writes public/graph/content.json: everything the graph is loaded with.
 *
 *   node tools/graph/build.mjs [--holes=a,b] [--quiet]
 *
 * Reads the baked holes in public/holes/ and the hand-written content/park.json. Run it again whenever a hole or the
 * content changes. Nothing here knows a hole by name: sites are matched to holes by where they are on the map.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { Hole } from '../../src/course/hole.ts';
import { Surface } from '../../src/course/surfaces.ts';
import { CLUBS } from '../../src/physics/clubs.ts';
import { check } from './check.ts';
import {
  addGrounds,
  deriveGrounds,
  deriveStrokes,
  deriveZones,
  geyserCloser,
  herdCloser,
  inTheWay,
  keepWays,
  kindIndex,
} from './zones.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const say = (...a) => 'quiet' in args || console.log(...a);

/** A site belongs to the nearest hole, if that is within this distance. */
const SITE_KM = 6;
const KEEP = { bison: 23, elk: 23, wolf: 91, grizzly: 91, 'black-bear': 91, cougar: 91 };
/** Animals that stand on the ground in a group and have to be played around. */
const HERDS = new Set(['bison', 'elk', 'pronghorn', 'bighorn', 'wolf', 'grizzly', 'black-bear']);
const RADIUS = {
  geyser: 130,
  spring: 90,
  terrace: 110,
  fumarole: 110,
  waterfall: 400,
  mountain: 300,
  canyon: 400,
  building: 150,
  river: 70,
  lake: 150,
};

/** A first clue for entries that have lost their links to the rest while a hole is missing. */
const FIRST = {
  geyser: 'It throws its water higher than the trees.',
  spring: 'Hot, still water with colour in it.',
  terrace: 'White steps that are still being built.',
  waterfall: 'You will hear it before you see it.',
  mountain: 'High ground with a long view.',
  animal: 'It has seen you already.',
  bird: 'Look up.',
  plant: 'You have walked past it more than once.',
  building: 'Someone built this to look at the view.',
};

const slug = (s) =>
  s
    .toLowerCase()
    .replace(/['\u2019]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
const bare = (s) =>
  slug(s)
    .replace(/-(geyser|spring|pool|river|falls?)$/, '')
    .replace(/^(the|american|common|gray|grey|yellowstone)-/, '');
/** A text of park.json is a sentence, or a pair of the same one with feet and with metres. */
const both = (said) => (Array.isArray(said) ? { text: said[0], metric: said[1] } : { text: said });
const round = (v, k = 10) => Math.round(v * k) / k;
const hyp = Math.hypot;
const km = (a, b) => hyp((a[0] - b[0]) * 111.32 * Math.cos((a[1] * Math.PI) / 180), (a[1] - b[1]) * 110.57);
const season = (date) =>
  ({
    12: 'winter',
    1: 'winter',
    2: 'winter',
    3: 'spring',
    4: 'spring',
    5: 'spring',
    6: 'summer',
    7: 'summer',
    8: 'summer',
  })[Number(date.slice(0, 2))] ?? 'autumn';

/** What a herd finds where it stands. */
const landOf = (s) =>
  s === Surface.sage
    ? 'sage'
    : s === Surface.sinter || s === Surface.mat
      ? 'warm'
      : s === Surface.forest
        ? 'trees'
        : 'grass';

/** WGS84 to UTM zone 12N, metres. */
function utm([lon, lat]) {
  const a = 6378137;
  const e2 = 0.00669438;
  const ep = e2 / (1 - e2);
  const p = (lat * Math.PI) / 180;
  const n = a / Math.sqrt(1 - e2 * Math.sin(p) ** 2);
  const t = Math.tan(p) ** 2;
  const c = ep * Math.cos(p) ** 2;
  const A = (((lon + 111) * Math.PI) / 180) * Math.cos(p);
  const M =
    a *
    ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * p -
      ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * p) +
      ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * p) -
      ((35 * e2 ** 3) / 3072) * Math.sin(6 * p));
  const k = 0.9996;
  return [
    500000 +
      k * n * (A + ((1 - t + c) * A ** 3) / 6 + ((5 - 18 * t + t * t + 72 * c - 58 * ep) * A ** 5) / 120),
    k *
      (M +
        n *
          Math.tan(p) *
          (A ** 2 / 2 +
            ((5 - t + 9 * c + 4 * c * c) * A ** 4) / 24 +
            ((61 - 58 * t + t * t + 600 * c - 330 * ep) * A ** 6) / 720)),
  ];
}

const fetcher = async (path) => {
  const b = await readFile(`${ROOT}public/${path}`);
  const raw = b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b;
  return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
};

export async function build(ids) {
  const park = JSON.parse(readFileSync(`${ROOT}content/park.json`, 'utf8'));
  const holes = [];
  for (const id of ids) holes.push(await Hole.load(id, fetcher));

  // Which hole stands for which site.
  const siteOf = new Map();
  for (const [s, { at }] of Object.entries(park.sites)) {
    const near = holes
      .map((h) => [km(at, [h.json.lon, h.json.lat]), h.json.id])
      .sort((a, b) => a[0] - b[0])[0];
    if (near && near[0] < SITE_KM) siteOf.set(s, near[1]);
    else say(`no hole at ${s} yet: what is seen only there is left out`);
  }

  // Features, placed on the holes where they can be met.
  const local = (hole, lonlat) => {
    const [e, n] = utm(lonlat);
    return [round(e - hole.json.e0), round(hole.json.n0 - n)];
  };
  const onMap = (hole, f) => {
    const j = hole.json;
    const same = (n) => n && (slug(n) === f.id || bare(n) === bare(f.name) || bare(n) === bare(f.id));
    const g =
      (j.geysers ?? []).find((q) => same(q.id) || same(q.name)) ?? j.springs.find((q) => same(q.name));
    if (g) return g.at;
    const w = (j.falls ?? []).find((q) => same(q.name));
    if (w) return [w.top[0], w.top[1]];
    const r = j.streams.filter((q) => same(q.name)).flatMap((q) => q.pts);
    if (r.length) {
      // A river is met where it comes nearest to the line of play.
      const line = [Object.values(j.tees)[0].at, ...j.path];
      return r.reduce((p, q) =>
        Math.min(...line.map((l) => hyp(l[0] - q[0], l[1] - q[1]))) <
        Math.min(...line.map((l) => hyp(l[0] - p[0], l[1] - p[1])))
          ? q
          : p,
      );
    }
    const b = j.buildings.find((q) => same(q.name));
    if (b)
      return [
        b.poly.reduce((s, p) => s + p[0], 0) / b.poly.length,
        b.poly.reduce((s, p) => s + p[1], 0) / b.poly.length,
      ];
    return null;
  };
  const species = (name) =>
    park.features.find(
      (f) =>
        ['animal', 'bird', 'fish'].includes(f.kind) &&
        (f.id === slug(name) ||
          bare(f.id) === bare(name) ||
          bare(f.name) === bare(name) ||
          slug(f.name).endsWith(slug(name)) ||
          slug(name).startsWith(f.id)),
    )?.id;

  const byId = new Map(holes.map((h) => [h.json.id, h]));
  const features = [];
  for (const f of park.features) {
    const seen = [];
    for (const s of f.sites) {
      const hole = byId.get(siteOf.get(s));
      if (!hole || seen.some((q) => q.hole === hole.json.id)) continue;
      let at = onMap(hole, f);
      if (!at && f.at) {
        const p = local(hole, f.at);
        // A mountain is met from as far away as its entry says.
        if (Math.max(Math.abs(p[0]), Math.abs(p[1])) < hole.json.size / 2 + 150 || hyp(...p) < (f.r ?? 0))
          at = p;
      }
      const wild = (hole.json.wildlife ?? []).find((w) => species(w.species) === f.id && !HERDS.has(f.id));
      if (wild) at = wild.at;
      seen.push(
        at
          ? {
              hole: hole.json.id,
              at: at.map((v) => round(v)),
              r: wild ? Math.round(wild.radius + 60) : (f.r ?? RADIUS[f.kind] ?? 60),
            }
          : { hole: hole.json.id },
      );
    }
    if (!seen.length) continue;
    features.push({
      id: f.id,
      name: f.name,
      as: f.as,
      kind: f.kind,
      hint: f.hint,
      text: f.text,
      metric: f.metric,
      source: park.sources[f.source],
      seen,
      on: f.on?.map((n) => Surface[n]),
      lonlat: f.at,
      starter: f.starter,
      geyser: f.geyser,
      because: f.because ?? (f.geyser && 'geyser'),
    });
  }
  const known = new Set(features.map((f) => f.id));
  const links = park.links
    .filter(([a, , b]) => known.has(a) && known.has(b))
    .map(([from, type, to, said, source, key, lag]) => ({
      from,
      to,
      type,
      ...both(said),
      source,
      url: park.sources[key][1] || undefined,
      title: type === 'INDICATES' || type === 'SHARES_WATER_WITH' ? park.sources[key][0] : undefined,
      lag,
    }));

  // With holes missing, some things may have lost every link to what a new player meets. Let each such group begin itself.
  const next = new Map(features.map((f) => [f.id, []]));
  for (const l of links) {
    next.get(l.from).push(l.to);
    next.get(l.to).push(l.from);
  }
  const reach = (from, into) => {
    for (const todo = [...from]; todo.length;) {
      const x = todo.pop();
      if (into.has(x)) continue;
      into.add(x);
      todo.push(...next.get(x));
    }
    return into;
  };
  const open = reach(
    features.filter((f) => f.starter).map((f) => f.id),
    new Set(),
  );
  for (const f of [...features].sort((a, b) => Number(!!b.seen[0].at) - Number(!!a.seen[0].at)))
    if (!open.has(f.id)) {
      f.starter = FIRST[f.kind] ?? 'Something you cannot miss.';
      say(`${f.id} has no link to the rest yet: a new player can meet it without a clue`);
      reach([f.id], open);
    }

  // Herds: the designer's wildlife, named after the herds that use the valley; the rest of the herds stand by.
  const herds = [];
  const wild = new Map();
  const spare = [...park.herds];
  for (const hole of holes) {
    const j = hole.json;
    const groups = (j.wildlife ?? [])
      .map((w) => ({ ...w, id: species(w.species) }))
      .filter((w) => HERDS.has(w.id) && known.has(w.id));
    wild.set(j.id, groups);
    const count = new Map();
    groups.forEach((w, k) => {
      const i = spare.findIndex((h) => h.species === w.id && siteOf.get(h.range[0][0]) === j.id);
      const own = i >= 0 ? spare.splice(i, 1)[0] : null;
      const like =
        own ?? park.herds.find((h) => h.species === w.id && h.range.some(([s]) => siteOf.get(s) === j.id));
      const n = (count.get(w.id) ?? 0) + 1;
      count.set(w.id, n);
      herds.push({
        id: own?.id ?? `${j.id}-${w.id}${n > 1 || like ? `-${n}` : ''}`,
        name:
          own?.name ??
          (like && siteOf.get(like.range[0][0]) === j.id
            ? like.name.replace(
                /^the /,
                `the ${n > 2 ? (['third', 'fourth', 'fifth'][n - 3] ?? 'last') : 'other'} `,
              )
            : `the ${j.place.replace(/ ((Geyser )?Basin|Hot Springs|Valley)$/, '')} ${park.features.find((f) => f.id === w.id).as.replace(/^the /, '')}`),
        species: w.id,
        model: w.species,
        count: w.count,
        keep: KEEP[w.id] ?? 23,
        home: `${j.id}/h${k}`,
        range: (like?.range ?? [[null, ['spring', 'summer', 'autumn', 'winter']]])
          .map(([s, seasons]) => ({ hole: s === null ? j.id : siteOf.get(s), seasons }))
          .filter((r) => r.hole),
        source: park.sources[like?.source ?? park.features.find((f) => f.id === w.id).source],
      });
    });
  }

  const contentHoles = [];
  for (const hole of holes) {
    const j = hole.json;
    const t = performance.now();
    const d = deriveZones(hole);
    const visits = herds.filter((h) => h.home.startsWith(`${j.id}/`)).length;
    const guest = herds.some((h) => !h.home.startsWith(`${j.id}/`) && h.range.some((r) => r.hole === j.id));
    const own = wild.get(j.id).length;
    let grounds = visits || guest ? deriveGrounds(hole, d, wild.get(j.id)) : [];
    if (grounds.length)
      grounds = addGrounds(d, deriveStrokes(hole, d, []), grounds, own, (t) => say(`${j.id}: ${t}`));
    // An eruption may close a good deal, but never the only way to the green.
    let scale = 1;
    let strokes;
    let closers;
    for (;;) {
      closers = [
        ...(j.geysers ?? []).map((g) => geyserCloser(g, scale, j.wind)),
        ...grounds.map((g, i) => herdCloser(`${j.id}/h${i}`, g.at, g.radius, 23)),
      ];
      strokes = deriveStrokes(hole, d, closers);
      strokes.closers = closers.map((c) => c.id);
      const tees = strokes.stuck.filter((s) => s.zones.some((z) => z.startsWith('tee')));
      if (!tees.length || scale < 0.3) {
        // On a line without closing it: it would count as beside the way, and stand there together with one that does close it.
        const k = inTheWay(d, strokes, grounds).findLastIndex((w, i) => w.on && !w.shuts && i >= own);
        if (k < 0) break;
        say(`${j.id}: no ground at ${grounds[k].name}, which only narrows the way`);
        grounds.splice(k, 1);
        continue;
      }
      const herd = tees
        .map((s) => grounds.findIndex((_, i) => s.closed === `${j.id}/h${i}`))
        .filter((i) => i >= own);
      if (herd.length) for (const i of herd.sort((a, b) => b - a)) grounds.splice(i, 1);
      else scale -= 0.2;
      say(
        `${j.id}: ${tees.map((s) => s.closed ?? 'the hole itself').join(', ')} would close every way from a tee; trying again${herd.length ? ' without that ground' : ` with columns ${Math.round(scale * 100)}% wide`}`,
      );
    }
    const { V, kept, stuck, tight, table } = strokes;
    let way = inTheWay(d, strokes, grounds);
    // Herds stand where the seed puts them: one in the way, and all the others beside it. What is kept for such a day
    // may be a line of its own to show, so look again.
    for (let i = 0; i < 3; i++) {
      const ids = (shuts) => grounds.flatMap((_, k) => (way[k].shuts === shuts ? [`${j.id}/h${k}`] : []));
      keepWays(
        d.zones,
        strokes,
        closers,
        ids(true).map((id) => [id, ...ids(false)]),
      );
      way = inTheWay(d, strokes, grounds);
    }
    if (tight.length)
      say(`${j.id}: no way from a tee while both are closed: ${tight.map((p) => p.join(' + ')).join('; ')}`);
    if (stuck.length)
      say(
        `${j.id}: zones without a way on: ${stuck.map((s) => `${s.closed ?? 'always'}: ${s.zones.slice(0, 6).join(' ')}`).join('; ')}`,
      );
    contentHoles.push({
      id: j.id,
      number: j.number,
      name: j.name,
      place: j.place,
      par: j.par,
      lon: j.lon,
      lat: j.lat,
      elevation: Math.round(Object.values(j.tees)[0].y),
      season: season(j.light.date),
      carries: table.map((c) => round(c.carry)),
      runs: table.map((c) => round(c.run)),
      lands: table.map((c) => Math.round(c.land)),
      pins: j.pins.map((p) => [p[0], p[1]]),
      zones: d.zones.map((z, i) => [
        z.id,
        kindIndex(z.kind),
        z.surface,
        z.x,
        z.z,
        z.y,
        z.r,
        Math.round(V[i] * 100),
        round(z.pin),
        z.name,
      ]),
      near: d.near.flat(),
      plays: kept.flatMap((es, a) =>
        es.flatMap((e) => [
          a,
          e.to,
          e.club,
          e.carry,
          Math.round(e.w * 1000),
          Math.round(e.risk * 1000),
          e.by,
        ]),
      ),
      closers: strokes.closers,
      vents: (j.geysers ?? []).map((g) => [
        g.id,
        g.name,
        ...(known.has(g.id) ? [] : [park.vents[g.id] ?? 'geyser']),
      ]),
      grounds: grounds.map((g, i) => [
        `h${i}`,
        round(g.at[0]),
        round(g.at[1]),
        g.radius,
        g.name,
        landOf(d.R.surface(...g.at)),
        way[i].shuts ? 1 : 0,
        way[i].off,
      ]),
    });
    say(
      `${j.id}: ${d.zones.length} zones, ${kept.reduce((n, k) => n + k.length, 0)} strokes, ${grounds.length} grounds (${way.filter((w) => w.shuts).length} in the way), par ${j.par}; from the tees ${d.zones
        .map((z, i) => (z.kind === 'tee' ? `${z.id.slice(4)} ${V[i].toFixed(2)}` : ''))
        .filter(Boolean)
        .join(', ')} (${((performance.now() - t) / 1000).toFixed(1)} s)`,
    );
  }

  // Roads. A site without a hole is still a place the road goes through.
  const node = (id) => siteOf.get(id) ?? id;
  const isPlace = new Map(park.places);
  const places = park.places.map(([id, name]) => ({ id, name }));
  for (const [s, { name }] of Object.entries(park.sites)) if (!siteOf.has(s)) places.push({ id: s, name });
  const roads = park.roads.map(([a, b, miles, ...foot]) => {
    for (const e of [a, b])
      if (!isPlace.has(e) && !park.sites[e]) throw new Error(`road to an unknown place: ${e}`);
    return [node(a), node(b), miles, ...foot];
  });
  for (const h of holes)
    if (![...siteOf.values()].includes(h.json.id)) {
      const near = Object.entries(park.sites)
        .map(([s, { at }]) => [km(at, [h.json.lon, h.json.lat]), s])
        .sort((a, b) => a[0] - b[0])[0];
      roads.push([h.json.id, node(near[1]), round(near[0] * 0.75)]);
      say(`${h.json.id} is at no known site; joined to ${near[1]} by a straight road`);
    }

  const kinds = Object.fromEntries(
    Object.entries(park.kinds).filter(([k]) => links.some((l) => l.type === k)),
  );
  const reasons = park.reasons.map(([id, said, key, because]) => ({
    id,
    ...both(said),
    source: park.sources[key],
    because,
  }));
  const habits = park.habits
    .filter((h) => known.has(h.species))
    .map(({ sites, ...h }) => ({ ...h, holes: sites?.map((s) => siteOf.get(s)).filter(Boolean) }));
  const content = {
    version: '',
    inputs: '',
    clubs: CLUBS.map(({ id, name }) => ({ id, name })),
    holes: contentHoles.sort((a, b) => a.number - b.number),
    features,
    links,
    kinds,
    herds,
    reasons,
    habits,
    places,
    roads,
  };
  content.inputs = inputs(ids);
  content.version = createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 12);
  return content;
}

/** Fingerprint of everything the build reads, so that a stale content.json can be told from a fresh one. */
export function inputs(ids) {
  const h = createHash('sha256').update(readFileSync(`${ROOT}content/park.json`));
  for (const id of [...ids].sort())
    for (const f of ['hole.json', 'height.bin', 'surface.bin', 'trees.bin'])
      h.update(readFileSync(`${ROOT}public/holes/${id}/${f}`));
  return h.digest('hex').slice(0, 12);
}

/** Holes that can be played: those in the course's list. */
export function holeIds() {
  const list = `${ROOT}public/holes/index.json`;
  const all = existsSync(list)
    ? JSON.parse(readFileSync(list, 'utf8')).map((h) => h.id)
    : readdirSync(`${ROOT}public/holes`);
  return all.filter((id) => existsSync(`${ROOT}public/holes/${id}/hole.json`));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const content = await build(args.holes ? args.holes.split(',') : holeIds());
  const problems = check(content);
  for (const p of problems) console.error(`problem: ${p}`);
  if (problems.length) process.exit(1);
  mkdirSync(`${ROOT}public/graph`, { recursive: true });
  const text = JSON.stringify(content);
  writeFileSync(`${ROOT}public/graph/content.json`, text);
  say(
    `public/graph/content.json: version ${content.version}, ${content.holes.length} holes, ${content.features.length} journal entries, ${content.links.length} links, ${content.herds.length} herds, ${Math.round(text.length / 1024)} KB`,
  );
}
