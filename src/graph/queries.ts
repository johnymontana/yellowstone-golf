/**
 * Every question the game asks the graph. Values are always parameters; labels and types are fixed text.
 * Timings and reasons: docs/graph.md. Traps to remember when editing (docs/research/relate-capabilities.md 7):
 * JSON has one number type, so floats go through toFloat(); a missing node makes a MATCH write nothing, silently;
 * a relationship cannot be read after DELETE in the same statement, so carry its values over in a WITH first.
 */
import { Surface } from '../course/surfaces.ts';

/** Labels a save file contains, and the relationship types that belong to the player rather than to the park. */
export const SAVE_LABELS = ['Player', 'Round', 'Card', 'Shot', 'Event', 'Eruption'] as const;
export const SAVE_RELS = [
  'PLAYED',
  'HAS_CARD',
  'CARD_OF',
  'THEN',
  'HAS_SHOT',
  'NEXT',
  'FROM',
  'TO',
  'WITH',
  'FOUND',
  'AT',
  'ABOUT',
  'CAUSED_BY',
  'OF',
  'TALLY',
] as const;
export const PARK_LABELS = [
  'Meta',
  'Hole',
  'Zone',
  'Club',
  'Feature',
  'Herd',
  'Ground',
  'Place',
  'Reason',
] as const;
export const LABELS = [...PARK_LABELS, ...SAVE_LABELS] as const;
export type Label = (typeof LABELS)[number];

export const DDL = [
  ...LABELS.map(
    (l) => `CREATE CONSTRAINT ${l.toLowerCase()}_id IF NOT EXISTS FOR (n:${l}) REQUIRE n.id IS UNIQUE`,
  ),
  'CREATE INDEX zone_hole IF NOT EXISTS FOR (z:Zone) ON (z.hole)',
  'CREATE INDEX shot_ground IF NOT EXISTS FOR (s:Shot) ON (s.ground)',
  'CREATE INDEX shot_round IF NOT EXISTS FOR (s:Shot) ON (s.round)',
];

export const Q = {
  // Opening and content

  meta: `MATCH (m:Meta {id: 'content'}) RETURN m.version AS version`,

  loadedHoles: `MATCH (h:Hole) WHERE h.mapped RETURN h.id AS id`,

  /** They may be there already: strokes from an old save need them before the hole is played again. */
  mapZones: `MATCH (h:Hole {id: $hole})
UNWIND $rows AS row
MERGE (z:Zone {id: row.id}) SET z = row
MERGE (h)-[:HAS_ZONE]->(z)`,

  mapPlays: `UNWIND $rows AS e
MATCH (a:Zone {id: e.a}) MATCH (b:Zone {id: e.b})
CREATE (a)-[:PLAYS_TO {club: e.club, carry: e.carry, w: toFloat(e.w), mine: toFloat(e.w), now: toFloat(e.w), risk: toFloat(e.risk), by: e.by}]->(b)`,

  mapNear: `UNWIND $rows AS e
MATCH (a:Zone {id: e[0]}) MATCH (b:Zone {id: e[1]})
CREATE (a)-[:NEXT_TO]->(b)`,

  mapDone: `MATCH (h:Hole {id: $hole}) SET h.mapped = true`,

  // A round

  startRound: `MERGE (p:Player {id: 'me'})
CREATE (p)-[:PLAYED]->(r:Round {id: $id, at: $at, seq: $seq, mode: $mode, tee: $tee, difficulty: $difficulty, seed: $seed, holes: $holes, done: false})
RETURN r.id AS id`,

  /** The round a saved game belongs to, however long ago it was left. */
  openRound: `MATCH (r:Round {seed: $seed, mode: $mode, done: false}) RETURN r.id AS id ORDER BY r.seq DESC LIMIT 1`,

  /** Begun again from the start: the try before it is over. Its strokes still say how you hit the ball, its cards count nowhere. */
  leaveRounds: `MATCH (r:Round {seed: $seed, mode: $mode, done: false}) SET r.done = true, r.left = true`,

  /** The newest moment on record: a device clock that was set back must not repeat an id or an order. */
  lastSeq: `MATCH (n) WHERE n:Round OR n:Shot OR n:Event RETURN max(n.seq) AS seq`,

  lastStroke: `MATCH (s:Shot {round: $round}) WHERE s.hole = $hole RETURN max(s.k) AS k`,

  /** How each club does for this player, against the player's own average: more than zero costs strokes. */
  clubForm: `MATCH (s:Shot) WHERE s.club <> 'pt'
WITH avg(s.sg) AS usual
MATCH (s:Shot) WHERE s.club <> 'pt'
WITH usual, s.club AS club, count(s) AS n, avg(s.sg) AS sg
RETURN club, (usual - sg) * n / (n + 12.0) AS extra`,

  /** On arrival every line is open and costs what it costs this player. Writes only what differs: a hole is over a thousand strokes. */
  weigh: `MATCH (:Zone {hole: $hole})-[r:PLAYS_TO]->(:Zone)
WITH r, r.w + coalesce($extra[r.club], 0.0) AS mine
WITH r, CASE WHEN mine < 0.05 THEN 0.05 ELSE mine END AS mine
WHERE r.now IS NULL OR r.now <> mine
SET r.mine = mine, r.now = mine
RETURN count(r) AS n`,

  /** Close and open strokes. Only those whose state changes are written. */
  shut: `MATCH (:Zone {hole: $hole})-[r:PLAYS_TO]->(b:Zone)
WITH r, (b.id IN $zones OR any(x IN r.by WHERE x IN $by)) AS shut
WHERE shut <> (r.now IS NULL)
SET r.now = CASE WHEN shut THEN null ELSE r.mine END
RETURN count(r) AS n`,

  herdsOn: `MATCH (h:Herd)-[at:AT]->(g:Ground)-[:ON_HOLE]->(:Hole {id: $hole})
RETURN h.id AS id, g.id AS ground, at.moved AS moved, at.event AS event`,

  eruptionsOf: `MATCH (e:Eruption {round: $round})-[:OF]->(f:Feature)-[:SEEN_AT]->(:Hole {id: $hole})
RETURN f.id AS geyser, max(e.clock) AS last`,

  /** Vents whose activity says something about another vent, and when they last ran in this round. */
  signs: `MATCH (s:Feature)-[l:INDICATES]->(g:Feature)-[:SEEN_AT]->(:Hole {id: $hole})
OPTIONAL MATCH (e:Eruption {round: $round})-[:OF]->(s)
RETURN g.id AS geyser, s.id AS sign, s.name AS name, l.text AS text, l.lagMin AS lagMin, l.lagMax AS lagMax, max(e.clock) AS last`,

  traces: `MATCH (r:Round)-[:HAS_CARD]->(c:Card)-[:CARD_OF]->(:Hole {id: $hole})
WHERE r.id <> $round AND r.left IS NULL
WITH r, c ORDER BY r.seq DESC LIMIT 3
MATCH (r)-[:HAS_SHOT]->(s:Shot {hole: $hole})
WITH r, c, s ORDER BY s.k
RETURN r.id AS round, r.at AS at, c.strokes AS strokes, collect([s.x, s.z]) AS froms, collect([s.ex, s.ez]) AS ends
ORDER BY strokes`,

  // Eruptions

  /** Once per eruption: coming back to a saved round, the game may report one that is still going on again. */
  erupt: `MATCH (f:Feature {id: $geyser})
WHERE NOT EXISTS { (o:Eruption {round: $round})-[:OF]->(f) WHERE abs(o.clock - $clock) < 90 }
CREATE (e:Eruption {id: $id, round: $round, hole: $hole, clock: $clock, at: $at, seq: $seq, name: f.name, text: $text})-[:OF]->(f)
WITH e, f
OPTIONAL MATCH (sign:Eruption {round: $round})-[:OF]->(s:Feature)-[l:INDICATES]->(f)
WHERE sign.clock <= $clock AND $clock - sign.clock <= l.lagMax * 90
WITH e, sign ORDER BY sign.clock DESC LIMIT 1
FOREACH (x IN CASE WHEN sign IS NULL THEN [] ELSE [sign] END | CREATE (e)-[:CAUSED_BY {rel: 'after'}]->(x))
RETURN e.id AS id`,

  // A shot, everything it caused, in one commit

  shot: `MATCH (r:Round {id: $round}), (c:Club {id: $club}), (a:Zone {id: $from}), (b:Zone {id: $to})
OPTIONAL MATCH (r)-[:HAS_SHOT]->(prev:Shot {hole: $hole, k: $k - 1})
CREATE (s:Shot {id: $id})
SET s += $p, s.sg = toFloat($sg), s.carry = toFloat($carry), s.total = toFloat($total), s.side = toFloat($side), s.along = toFloat($along), s.ratio = toFloat($ratio)
CREATE (r)-[:HAS_SHOT]->(s), (s)-[:WITH]->(c), (s)-[:FROM]->(a), (s)-[:TO]->(b)
FOREACH (x IN CASE WHEN prev IS NULL THEN [] ELSE [prev] END | CREATE (x)-[:NEXT]->(s))
RETURN s.id AS id`,

  disturb: `MATCH (h:Herd {id: $herd}), (s:Shot {id: $shot})
CREATE (h)<-[:ABOUT]-(d:Event {id: $id, kind: 'disturbed', herd: h.id, round: $round, seq: $seq, at: $at, text: $text})-[:CAUSED_BY {rel: 'because'}]->(s)
RETURN d.id AS id`,

  /** Where every herd stands, whether a ball sent it there, and whether a round has been played since. */
  herdSpots: `MATCH (h:Herd)-[at:AT]->(g:Ground)
OPTIONAL MATCH (r:Round {id: at.held})-[:HAS_CARD]->(c:Card) WHERE r.left IS NULL
RETURN h.id AS herd, g.id AS ground, at.event IS NOT NULL AS chased, count(c) > 0 AS met`,

  /** A chased herd is still there when the next round begins. */
  holdHerds: `MATCH (h:Herd)-[at:AT]->(:Ground) WHERE h.id IN $herds SET at.held = $round`,

  unplace: `MATCH (h:Herd)-[at:AT]->(:Ground) WHERE h.id IN $herds DELETE at`,

  place: `UNWIND $rows AS e
MATCH (h:Herd {id: e.herd}) MATCH (g:Ground {id: e.ground})
CREATE (h)-[:AT {moved: e.moved, rut: e.rut, round: $round}]->(g)
RETURN count(h) AS n`,

  placedFor: `MATCH (p:Player {id: 'me'}) RETURN p.placed AS round`,

  placed: `MATCH (p:Player {id: 'me'}) SET p.placed = $round`,

  /** The herd walks to a free place on the same hole: near, but clearly somewhere else. */
  walkAway: `MATCH (h:Herd {id: $herd})-[at:AT]->(here:Ground)-[:ON_HOLE]->(:Hole)<-[:ON_HOLE]-(g:Ground)
WHERE g.id <> here.id AND NOT EXISTS { (:Herd)-[:AT]->(g) }
MATCH (d:Event {id: $because})
WITH h, at, here, g, d, sqrt((g.x - here.x) ^ 2 + (g.z - here.z) ^ 2) AS far
ORDER BY CASE WHEN far < 60 THEN 1 ELSE 0 END, far, g.id LIMIT 1
DELETE at
CREATE (h)-[:AT {moved: true, event: $id, round: $round}]->(g)
CREATE (h)<-[:ABOUT]-(m:Event {id: $id, kind: 'moved', herd: h.id, round: $round, seq: $seq, at: $at, text: h.name + ' walked to ' + g.name})-[:CAUSED_BY {rel: 'because'}]->(d)
CREATE (m)-[:ABOUT]->(g)
RETURN h.id AS id, g.id AS ground, m.id AS event`,

  // The journal

  /** Mark things as found; the clue that led there becomes the cause. Things already found are left alone. */
  find: `MATCH (p:Player {id: 'me'})
UNWIND $ids AS fid
MATCH (f:Feature {id: fid}) WHERE NOT EXISTS { (p)-[:FOUND]->(f) }
CREATE (p)-[:FOUND {at: $at, hole: $hole, how: $how, round: $round, seq: $seq}]->(f)
CREATE (e:Event {id: $event + f.id, kind: 'found', round: $round, seq: $seq, at: $at, how: $how, hole: $hole, text: $verb + f.said})-[:ABOUT]->(f)
RETURN f.id AS id`,

  findCause: `MATCH (e:Event {kind: 'found', seq: $seq})-[:ABOUT]->(f:Feature)-[l]-(k:Feature)<-[:ABOUT]-(b:Event {kind: 'found'})
WHERE b.seq < $seq
WITH e, l, k, b ORDER BY b.seq DESC
WITH e, collect({l: type(l), out: startNode(l) = k, b: b})[0] AS best
WITH e, best, best.b AS b
CREATE (e)-[:CAUSED_BY {rel: 'clue', type: best.l, out: best.out}]->(b)`,

  findByShot: `MATCH (e:Event {kind: 'found', seq: $seq}), (s:Shot {id: $shot})
WHERE NOT EXISTS { (e)-[:CAUSED_BY]->() }
CREATE (e)-[:CAUSED_BY {rel: 'because'}]->(s)`,

  found: `MATCH (:Player {id: 'me'})-[f:FOUND]->(k:Feature)
RETURN k.id AS id, f.at AS at, f.hole AS hole ORDER BY f.seq, k.id`,

  /** The frontier: things not yet found, one link away from things found, with the links as leads, the newest first. */
  frontier: `MATCH (p:Player {id: 'me'})-[f:FOUND]->(k:Feature)-[l]-(u:Feature)
WHERE NOT EXISTS { (p)-[:FOUND]->(u) }
WITH u, l, k, f ORDER BY f.seq DESC, type(l)
RETURN u.id AS id, count(l) AS leads, collect({from: k.id, type: type(l), out: startNode(l) = k}) AS via
ORDER BY leads DESC, id`,

  starters: `MATCH (u:Feature) WHERE u.starter AND NOT EXISTS { (:Player {id: 'me'})-[:FOUND]->(u) }
RETURN u.id AS id ORDER BY id`,

  // Caddie

  /** Your own shots from this kind of ground, here and next door, by club. */
  shotsHere: `MATCH (z:Zone {id: $zone})-[:NEXT_TO]-{0,1}(near:Zone)
WITH DISTINCT near
MATCH (near)<-[:FROM]-(s:Shot {ground: $ground})-[:WITH]->(c:Club)
WHERE s.kind <> 'putt'
WITH c, s ORDER BY s.seq DESC
WITH c.id AS club, count(s) AS n, avg(s.sg) AS sg, avg(s.along) AS along, avg(s.side) AS side,
     collect({id: s.id, round: s.round, carry: s.carry, side: s.side, along: s.along, at: s.at, surface: s.surface, power: s.power})[0..6] AS shots
RETURN club, n, sg, along, side, shots ORDER BY n DESC`,

  /** The same from this kind of ground on every hole: full swings only, for how far each club really goes. */
  shotsLike: `MATCH (s:Shot {ground: $ground})
WHERE s.kind <> 'putt' AND s.power >= 0.88
WITH s ORDER BY s.seq DESC
WITH s.club AS club, count(s) AS n, avg(s.ratio) AS ratio, avg(s.carry) AS carry, avg(s.side) AS side, avg(s.along) AS along,
     collect({id: s.id, round: s.round, carry: s.carry, side: s.side, along: s.along, at: s.at, surface: s.surface, power: s.power})[0..6] AS shots
RETURN club, n, ratio, carry, side, along, shots`,

  /** Rounds folded away by the cap still count in the averages. */
  tallies: `MATCH (:Zone)-[t:TALLY {ground: $ground}]->(c:Club)
RETURN c.id AS club, sum(t.n) AS n, sum(t.n * t.ratio) AS ratio`,

  puttsLike: `MATCH (s:Shot {kind: 'putt'}) WHERE s.toPin >= $lo AND s.toPin <= $hi
WITH s ORDER BY s.seq DESC LIMIT 6
RETURN count(s) AS n, avg(s.along) AS along, avg(CASE WHEN s.holed THEN 1.0 ELSE 0.0 END) AS made,
       collect({id: s.id, round: s.round, carry: s.total, side: s.side, along: s.along, at: s.at, surface: s.surface, power: s.power}) AS shots`,

  // Lines of play

  /** For each stroke that is possible now: the best way on from where it ends. */
  linesFrom: `MATCH (a:Zone {id: $from})-[r:PLAYS_TO]->(b:Zone), (t:Zone {id: $cup})
WHERE r.now IS NOT NULL
CALL apoc.algo.dijkstra(b, t, 'PLAYS_TO>', 'now') YIELD path, weight
WITH r, b, weight, nodes(path) AS ns, relationships(path) AS rs
RETURN r.club AS club, r.now + weight AS expected, [b.id] + [n IN tail(ns) | n.id] AS zones, [x IN rs | x.club] AS clubs,
       r.risk + reduce(s = 0.0, x IN rs | s + x.risk) AS risk,
       EXISTS { (:Shot)-[:TO]->(b) } AS been
ORDER BY expected`,

  /** The same as if nothing were closed, to say what has been lost. */
  linesIfOpen: `MATCH (a:Zone {id: $from})-[r:PLAYS_TO]->(b:Zone), (t:Zone {id: $cup})
CALL apoc.algo.dijkstra(b, t, 'PLAYS_TO>', 'mine') YIELD path, weight
WITH r, b, r.mine + weight AS expected, nodes(path) AS ns, [r] + relationships(path) AS rs
RETURN expected, [b.id] + [n IN tail(ns) | n.id] AS zones, [x IN rs | x.club] AS clubs, reduce(s = 0.0, x IN rs | s + x.risk) AS risk,
       [x IN rs WHERE x.now IS NULL | x.by] AS by ORDER BY expected`,

  /** Fewest strokes to the green, whatever the risk. */
  fewest: `MATCH (a:Zone {id: $from}), (t:Zone {id: $cup})
MATCH p = ALL SHORTEST (a)-[r:PLAYS_TO WHERE r.now IS NOT NULL]->+(t)
WITH nodes(p) AS ns, r AS rs, reduce(s = 0.0, x IN r | s + x.now) AS expected
ORDER BY expected LIMIT 1
RETURN expected, [n IN tail(ns) | n.id] AS zones, [x IN rs | x.club] AS clubs, reduce(s = 0.0, x IN rs | s + x.risk) AS risk`,

  // Roads, results

  roads: `MATCH (a:Hole {id: $from}), (b:Hole) WHERE b.id <> $from
CALL apoc.algo.dijkstra(a, b, 'ROAD', 'miles') YIELD path, weight
RETURN b.id AS hole, weight AS miles, [n IN nodes(path) WHERE n:Place | n.name] AS via, [r IN relationships(path) | r.foot] AS feet ORDER BY miles`,

  best: `MATCH (r:Round)-[:HAS_CARD]->(c:Card)-[:CARD_OF]->(:Hole {id: $hole}) WHERE r.left IS NULL
RETURN c.strokes AS strokes, r.id AS round ORDER BY c.strokes, r.seq LIMIT 1`,

  /** One card a hole: finishing it again in the same round writes over the first. */
  card: `MATCH (r:Round {id: $round}), (h:Hole {id: $hole})
OPTIONAL MATCH (r)-[:HAS_CARD]->(o:Card) WHERE o.id <> $id
WITH r, h, count(o) + 1 AS k
MERGE (c:Card {id: $id})
SET c.k = coalesce(c.k, k), c.hole = $hole, c.par = h.par, c.strokes = $strokes, c.putts = $putts, c.toPar = $strokes - h.par
MERGE (r)-[:HAS_CARD]->(c)
MERGE (c)-[:CARD_OF]->(h)
WITH r, c
OPTIONAL MATCH (r)-[:HAS_CARD]->(prev:Card {k: c.k - 1}) WHERE NOT EXISTS { (prev)-[:THEN]->(c) }
FOREACH (x IN CASE WHEN prev IS NULL THEN [] ELSE [prev] END | CREATE (x)-[:THEN]->(c))
RETURN c.id AS id`,

  endRound: `MATCH (r:Round {id: $round})
OPTIONAL MATCH (r)-[:HAS_CARD]->(c:Card)
WITH r, sum(c.strokes) AS strokes, sum(c.toPar) AS toPar, count(c) AS cards
SET r.done = true, r.strokes = strokes, r.toPar = toPar, r.cards = cards, r.told = $told
RETURN strokes, toPar, cards`,

  // Herds between rounds

  disturbedIn: `MATCH (d:Event {kind: 'disturbed', round: $round})-[:ABOUT]->(h:Herd)
RETURN h.id AS herd, max(d.seq) AS seq`,

  /** A herd that was disturbed is on another hole of its published range next time, the nearest with room. */
  moveOn: `MATCH (h:Herd {id: $herd})-[at:AT]->(:Ground)-[:ON_HOLE]->(here:Hole)
MATCH (h)-[u:RANGES]->(there:Hole)<-[:ON_HOLE]-(g:Ground)
WHERE there.id <> here.id AND there.season IN u.seasons AND NOT EXISTS { (:Herd)-[:AT]->(g) }
MATCH (d:Event {kind: 'disturbed', round: $round})-[:ABOUT]->(h)
WITH h, at, here, there, g, d
ORDER BY point.distance(point({longitude: here.lon, latitude: here.lat}), point({longitude: there.lon, latitude: there.lat})), g.id, d.seq DESC LIMIT 1
DELETE at
CREATE (h)-[:AT {moved: true, event: $id, round: $round}]->(g)
CREATE (h)<-[:ABOUT]-(m:Event {id: $id, kind: 'moved', herd: h.id, round: $round, seq: $seq, at: $at, text: h.name + ' left ' + here.place + ' for ' + there.place})-[:CAUSED_BY {rel: 'because'}]->(d)
CREATE (m)-[:ABOUT]->(g)
RETURN h.id AS id, there.id AS hole`,

  // Why?

  /** From the newest thing that happened to it, back to the first cause. \`Herd\` is replaced by the label asked for. */
  why: `MATCH (x:Herd {id: $id})<-[:ABOUT]-(e:Event)
WITH e ORDER BY e.seq DESC, e.id DESC LIMIT 1
MATCH p = (e)-[:CAUSED_BY*0..12]->(root) WHERE NOT EXISTS { (root)-[:CAUSED_BY]->() }
RETURN [n IN nodes(p) | {label: labels(n)[0], p: properties(n)}] AS chain, [r IN relationships(p) | properties(r)] AS rels
ORDER BY length(p) DESC LIMIT 1`,

  /** Where a herd stands, and the first reason that fits the animal, the place, the season and the day. */
  whyHere: `MATCH (h:Herd {id: $id})-[at:AT]->(g:Ground)-[:ON_HOLE]->(o:Hole)
OPTIONAL MATCH (h)-[:OF_SPECIES]->(:Feature)-[u:HABIT]->(r:Reason)
WHERE (u.rut IS NULL OR at.rut) AND (u.seasons IS NULL OR o.season IN u.seasons) AND (u.holes IS NULL OR o.id IN u.holes) AND (u.lands IS NULL OR g.land IN u.lands)
WITH h, at, g, u, r ORDER BY u.rank LIMIT 1
RETURN h.name AS name, g.name AS ground, at.event IS NOT NULL AS chased, r.id AS reason`,

  whyGeyser: `MATCH (f:Feature {id: $id})-[:BECAUSE]->(r:Reason) RETURN r.id AS reason`,

  /** A reason and the reasons behind it. */
  reasons: `MATCH p = (r:Reason {id: $id})-[:BECAUSE*0..5]->(root:Reason) WHERE NOT EXISTS { (root)-[:BECAUSE]->() }
RETURN [n IN nodes(p) | properties(n)] AS chain LIMIT 1`,

  whyEruption: `MATCH (e:Eruption {id: $id})
MATCH p = (e)-[:CAUSED_BY*0..12]->(root) WHERE NOT EXISTS { (root)-[:CAUSED_BY]->() }
RETURN [n IN nodes(p) | {label: labels(n)[0], p: properties(n)}] AS chain, [r IN relationships(p) | properties(r)] AS rels
ORDER BY length(p) DESC LIMIT 1`,

  shotById: `MATCH (s:Shot) WHERE s.id IN $ids RETURN properties(s) AS p ORDER BY s.seq DESC`,

  /** What the park's own plumbing says about a vent. */
  whyVent: `MATCH (g:Feature {id: $id})-[l:INDICATES|SHARES_WATER_WITH]-(o:Feature)
RETURN o.id AS id, o.name AS name, type(l) AS type, startNode(l).id = $id AS out, l.text AS text, l.url AS url ORDER BY CASE type(l) WHEN 'INDICATES' THEN 0 ELSE 1 END, id`,

  // The lens

  around: `MATCH (a:Herd {id: $id})
MATCH (a)-[r]-(b)
WITH a, r, b LIMIT 60
RETURN startNode(r).id = a.id AND labels(startNode(r))[0] = labels(a)[0] AS out, type(r) AS type, properties(r) AS rp, labels(b)[0] AS label, properties(b) AS p`,

  node: `MATCH (a:Herd {id: $id}) RETURN properties(a) AS p`,

  // Saves and housekeeping

  checkpoint: `CALL db.checkpoint()`,

  shotCount: `MATCH (s:Shot) RETURN count(s) AS n`,

  oldRounds: `MATCH (r:Round) WHERE r.id <> $keep
OPTIONAL MATCH (r)-[:HAS_SHOT]->(s:Shot)
WITH r, count(s) AS n ORDER BY r.seq
RETURN r.id AS id, n`,

  /** Add a round's shots to the running totals before they are deleted. */
  fold: `UNWIND $rounds AS rid
MATCH (:Round {id: rid})-[:HAS_SHOT]->(s:Shot)-[:FROM]->(z:Zone), (s)-[:WITH]->(c:Club)
WHERE s.kind <> 'putt' AND s.power >= 0.88
WITH z, c, s.ground AS ground, count(s) AS n, avg(s.ratio) AS ratio
MERGE (z)-[t:TALLY {ground: ground}]->(c)
SET t.ratio = (coalesce(t.n, 0) * coalesce(t.ratio, 0.0) + n * ratio) / (coalesce(t.n, 0) + n), t.n = coalesce(t.n, 0) + n`,

  /** The longest drive to finish on a fairway outlives the stroke. */
  foldLongest: `UNWIND $rounds AS rid
MATCH (:Round {id: rid})-[:HAS_SHOT]->(s:Shot) WHERE s.club = 'dr' AND s.surface2 = ${Surface.fairway}
WITH max(s.total) AS far
MATCH (p:Player {id: 'me'}) WHERE far > coalesce(p.longest, 0.0)
SET p.longest = far`,

  /** Old walks of the herds, except the ones that explain where a herd is now. */
  dropWalks: `MATCH (e:Event) WHERE e.round IN $rounds AND e.kind IN ['disturbed', 'moved']
  AND NOT EXISTS { (:Herd)-[a:AT]->() WHERE a.event = e.id }
  AND NOT EXISTS { (e)<-[:CAUSED_BY]-(m:Event), (:Herd)-[a:AT]->() WHERE a.event = m.id }
DETACH DELETE e`,

  /** Except those that are the cause of something still told. */
  dropShots: `UNWIND $rounds AS rid
MATCH (:Round {id: rid})-[:HAS_SHOT]->(s:Shot) WHERE NOT EXISTS { (s)<-[:CAUSED_BY]-() }
DETACH DELETE s`,

  /** Eruptions matter for one round; discoveries and herd moves stay. */
  dropEruptions: `MATCH (e:Eruption) WHERE e.round <> $keep DETACH DELETE e`,

  wipe: `MATCH (n) DETACH DELETE n`,
} as const;

/** One statement per label: starting from the player's part keeps the thousands of strokes of the course out of it. */
export const SAVE_NODES = SAVE_LABELS.map((l) => `MATCH (n:${l}) RETURN '${l}' AS l, properties(n) AS p`);
const PAST = `RETURN type(r) AS t, labels(a)[0] AS al, a.id AS a, labels(b)[0] AS bl, b.id AS b, properties(r) AS p`;
export const SAVE_EDGES = [
  ...SAVE_LABELS.map((l) => `MATCH (a:${l})-[r]->(b) ${PAST}`),
  `MATCH (a:Herd)-[r:AT]->(b) ${PAST}`,
  `MATCH (a:Zone)-[r:TALLY]->(b) ${PAST}`,
];

export type QueryName = keyof typeof Q;
