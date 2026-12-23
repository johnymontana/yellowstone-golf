/** Content into the store, and the player's part of the store in and out of a save file. */
import type { Db } from './client.ts';
import type { Atlas, HoleContent } from './content.ts';
import type { Step } from './protocol.ts';
import { DDL, LABELS, type Label, Q, SAVE_EDGES, SAVE_LABELS, SAVE_NODES, SAVE_RELS } from './queries.ts';

export const step = (q: keyof typeof Q, params?: unknown): Step => ({ q, cypher: Q[q], params });

const nodes = (label: Label, rows: object[]): Step => ({
  q: `load ${label}`,
  cypher: `UNWIND $rows AS row CREATE (n:${label}) SET n = row`,
  params: { rows },
});
const edges = (type: string, from: Label, to: Label, rows: { a: string; b: string; p?: object }[]): Step => ({
  q: `load ${type}`,
  cypher: `UNWIND $rows AS e MATCH (a:${from} {id: e.a}) MATCH (b:${to} {id: e.b}) CREATE (a)-[r:${type}]->(b) SET r = coalesce(e.p, {})`,
  params: { rows: rows.map((r) => ({ a: r.a, b: r.b, p: r.p ?? {} })) },
});

export const ddl = (): Step[] => DDL.map((cypher) => ({ q: 'schema', cypher }));

/** The zones of a hole. Two thirds of the park are zones, so they wait like the strokes until somebody plays there. */
const zoneSteps = (h: HoleContent, atlas: Atlas): Step =>
  step('mapZones', {
    hole: h.id,
    rows: (atlas.zones.get(h.id) ?? []).map((z) => ({
      id: z.id,
      hole: z.hole,
      kind: z.kind,
      name: z.name,
      x: z.x,
      z: z.z,
      toPin: z.pin,
      worth: z.j,
    })),
  });

/** The park without what belongs to one hole alone, zones and strokes: those come when the player gets there. */
export function parkSteps(atlas: Atlas): Step[] {
  const c = atlas.content;
  const grounds = c.holes.flatMap((h) => h.grounds.map(([g]) => atlas.ground(`${h.id}/${g}`)!));
  const home = new Map(c.herds.map((h) => [h.id, h.home]));
  const holeIds = new Set(atlas.holes.keys());
  const isHole = (id: string) => holeIds.has(id);
  const byType = new Map<string, { a: string; b: string; p: object }[]>();
  for (const l of c.links) {
    if (!byType.has(l.type)) byType.set(l.type, []);
    byType.get(l.type)!.push({
      a: l.from,
      b: l.to,
      p: { text: l.text, source: l.source, url: l.url, lagMin: l.lag?.[0], lagMax: l.lag?.[1] },
    });
  }
  return [
    nodes('Meta', [{ id: 'content', version: c.version }]),
    nodes(
      'Hole',
      c.holes.map((h) => ({
        id: h.id,
        number: h.number,
        name: h.name,
        place: h.place,
        par: h.par,
        lon: h.lon,
        lat: h.lat,
        season: h.season,
        elevation: h.elevation,
      })),
    ),
    nodes('Club', c.clubs),
    nodes(
      'Feature',
      c.features.map((f) => ({
        id: f.id,
        name: f.name,
        said: f.as ?? f.name,
        kind: f.kind,
        text: f.text,
        sourceTitle: f.source[0],
        source: f.source[1],
        lon: f.lonlat?.[0],
        lat: f.lonlat?.[1],
        starter: f.starter ? true : undefined,
        everyMin: f.geyser?.every ?? undefined,
        lastsMin: f.geyser?.lasts ?? undefined,
        heightM: f.geyser?.height ?? undefined,
      })),
    ),
    nodes(
      'Herd',
      c.herds.map((h) => ({ id: h.id, name: h.name, count: h.count, keep: h.keep, source: h.source[1] })),
    ),
    nodes('Ground', grounds),
    nodes(
      'Reason',
      c.reasons.map((r) => ({ id: r.id, text: r.text, sourceTitle: r.source[0], source: r.source[1] })),
    ),
    nodes('Place', c.places),
    edges(
      'SEEN_AT',
      'Feature',
      'Hole',
      c.features.flatMap((f) =>
        f.seen.map((s) => ({ a: f.id, b: s.hole, p: s.at ? { x: s.at[0], z: s.at[1], r: s.r ?? 30 } : {} })),
      ),
    ),
    ...[...byType].map(([type, rows]) => edges(type, 'Feature', 'Feature', rows)),
    edges(
      'OF_SPECIES',
      'Herd',
      'Feature',
      c.herds.map((h) => ({ a: h.id, b: h.species })),
    ),
    edges(
      'BECAUSE',
      'Feature',
      'Reason',
      c.features.flatMap((f) => (f.because ? [{ a: f.id, b: f.because }] : [])),
    ),
    edges(
      'BECAUSE',
      'Reason',
      'Reason',
      c.reasons.flatMap((r) => (r.because ? [{ a: r.id, b: r.because }] : [])),
    ),
    edges(
      'HABIT',
      'Feature',
      'Reason',
      c.habits.map((h, rank) => ({
        a: h.species,
        b: h.reason,
        p: { rank, seasons: h.seasons, holes: h.holes, lands: h.lands, rut: h.rut },
      })),
    ),
    edges(
      'RANGES',
      'Herd',
      'Hole',
      c.herds.flatMap((h) => h.range.map((r) => ({ a: h.id, b: r.hole, p: { seasons: r.seasons } }))),
    ),
    edges(
      'ON_HOLE',
      'Ground',
      'Hole',
      grounds.map((g) => ({ a: g.id, b: g.hole })),
    ),
    ...(['HOME', 'AT'] as const).map((t) =>
      edges(
        t,
        'Herd',
        'Ground',
        [...home].map(([a, b]) => ({ a, b, p: t === 'AT' ? { moved: false } : {} })),
      ),
    ),
    ...(
      [
        ['Hole', 'Place'],
        ['Place', 'Place'],
        ['Place', 'Hole'],
        ['Hole', 'Hole'],
      ] as const
    ).map(([from, to]) =>
      edges(
        'ROAD',
        from,
        to,
        c.roads
          .filter(([a, b]) => isHole(a) === (from === 'Hole') && isHole(b) === (to === 'Hole'))
          .map(([a, b, miles, foot]) => ({ a, b, p: { miles, foot: foot === 'foot' } })),
      ),
    ),
  ].filter((s) => (s.params as { rows: unknown[] }).rows.length);
}

export function holeSteps(h: HoleContent, atlas: Atlas): Step[] {
  const { clubs } = atlas.content;
  const zone = (i: number) => `${h.id}/${h.zones[i]![0]}`;
  const plays = [];
  for (let i = 0; i < h.plays.length; i += 7) {
    const [a, b, club, carry, w, risk, by] = h.plays.slice(i, i + 7) as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    plays.push({
      a: zone(a),
      b: zone(b),
      club: clubs[club]!.id,
      carry,
      w: w / 1000,
      risk: risk / 1000,
      by: h.closers.filter((_, k) => by & (1 << k)),
    });
  }
  const near = [];
  for (let i = 0; i < h.near.length; i += 2) near.push([zone(h.near[i]!), zone(h.near[i + 1]!)]);
  return [
    zoneSteps(h, atlas),
    step('mapPlays', { rows: plays }),
    step('mapNear', { rows: near }),
    step('mapDone', { hole: h.id }),
  ];
}

export interface Save {
  game: 'grand-loop';
  format: 1;
  content: string;
  saved: string;
  nodes: [label: string, props: Record<string, unknown>][];
  rels: [
    type: string,
    fromLabel: string,
    from: string,
    toLabel: string,
    to: string,
    props: Record<string, unknown>,
  ][];
}

export async function writeSave(db: Db, version: string, saved: string): Promise<Save> {
  const n: { l: string; p: Record<string, unknown> }[] = [];
  const r: { t: string; al: string; a: string; bl: string; b: string; p: Record<string, unknown> }[] = [];
  for (const cypher of SAVE_NODES) n.push(...(await db.query<(typeof n)[number]>({ q: 'save', cypher })));
  for (const cypher of SAVE_EDGES) r.push(...(await db.query<(typeof r)[number]>({ q: 'save', cypher })));
  return {
    game: 'grand-loop',
    format: 1,
    content: version,
    saved,
    nodes: n.map((x) => [x.l, x.p]),
    rels: r.map((x) => [x.t, x.al, x.a, x.bl, x.b, x.p]),
  };
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A save file comes from outside: names are checked against fixed lists because they become part of statements. */
export function parseSave(json: string): Save | null {
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return null;
  }
  if (
    !isObject(v) ||
    v['game'] !== 'grand-loop' ||
    v['format'] !== 1 ||
    !Array.isArray(v['nodes']) ||
    !Array.isArray(v['rels'])
  )
    return null;
  const labels: readonly string[] = LABELS;
  const own: readonly string[] = SAVE_LABELS;
  const types: readonly string[] = SAVE_RELS;
  const nodesOk = v['nodes'].every(
    (n) =>
      Array.isArray(n) && own.includes(n[0] as string) && isObject(n[1]) && typeof n[1]['id'] === 'string',
  );
  const relsOk = v['rels'].every(
    (r) =>
      Array.isArray(r) &&
      types.includes(r[0] as string) &&
      labels.includes(r[1] as string) &&
      typeof r[2] === 'string' &&
      labels.includes(r[3] as string) &&
      typeof r[4] === 'string' &&
      isObject(r[5]),
  );
  return nodesOk && relsOk ? (v as unknown as Save) : null;
}

/**
 * Steps that put a save on top of freshly loaded content. Shots whose zone no longer exists (the hole was redrawn)
 * are tied to the zone that now covers the spot; other links to things that are gone are dropped.
 */
export function saveSteps(save: Save, atlas: Atlas): Step[] {
  const out: Step[] = [];
  const group = <T>(rows: T[], key: (t: T) => string): Map<string, T[]> => {
    const m = new Map<string, T[]>();
    for (const r of rows) {
      const k = key(r);
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(r);
    }
    return m;
  };
  for (const [label, rows] of group(save.nodes, (n) => n[0]))
    out.push(
      nodes(
        label as Label,
        rows.map((r) => r[1]),
      ),
    );
  const shots = new Map(save.nodes.filter((n) => n[0] === 'Shot').map((n) => [n[1]['id'] as string, n[1]]));
  const rels = save.rels.map((r): Save['rels'][number] => {
    if ((r[0] !== 'FROM' && r[0] !== 'TO') || atlas.zone(r[4])) return r;
    const s = shots.get(r[2]);
    const z =
      s &&
      atlas.zoneAt(
        s['hole'] as string,
        (r[0] === 'FROM' ? s['x'] : s['ex']) as number,
        (r[0] === 'FROM' ? s['z'] : s['ez']) as number,
      );
    return z ? [r[0], r[1], r[2], r[3], z.id, r[5]] : r;
  });
  // A herd whose ground has gone stays at home, where the content put it.
  const at = rels.filter((r) => r[0] === 'AT' && atlas.herds.has(r[2]) && atlas.ground(r[4]));
  if (at.length)
    out.push({
      q: 'load herds',
      cypher: 'MATCH (h:Herd)-[r:AT]->() WHERE h.id IN $ids DELETE r',
      params: { ids: at.map((r) => r[2]) },
    });
  const keep = [...rels.filter((r) => r[0] !== 'AT'), ...at];
  for (const [, rows] of group(keep, (r) => `${r[0]}|${r[1]}|${r[3]}`)) {
    const [type, from, , to] = rows[0]!;
    out.push(
      edges(
        type,
        from as Label,
        to as Label,
        rows.map((r) => ({ a: r[2], b: r[4], p: r[5] })),
      ),
    );
  }
  return out;
}

/** The zones that the strokes in these steps are tied to: a save, or what was written since. */
export function zonesFor(steps: Step[], atlas: Atlas): Step[] {
  const holes = new Set<string>();
  const add = (zone: string): void => void holes.add(zone.split('/')[0]!);
  for (const { q, params } of steps) {
    if (q === 'shot') add((params as { from: string }).from);
    if (q === 'load FROM' || q === 'load TO')
      for (const e of (params as { rows: { b: string }[] }).rows) add(e.b);
    if (q === 'load TALLY') for (const e of (params as { rows: { a: string }[] }).rows) add(e.a);
  }
  return atlas.content.holes.filter((h) => holes.has(h.id)).map((h) => zoneSteps(h, atlas));
}

/** Throw away everything and load the park, then the save. One transaction: a crash in the middle changes nothing. */
export async function rebuild(db: Db, atlas: Atlas, save: Save | null): Promise<void> {
  for (const s of ddl()) await db.query(s);
  const past = save ? saveSteps(save, atlas) : [];
  await db.tx([step('wipe'), ...parkSteps(atlas), ...zonesFor(past, atlas), ...past]);
}
