/**
 * Patterns looked for at the end of a round (design M8). Each is one question about how things in the round hang
 * together, and one sentence. The rarer ones come first; a pattern told in the last two rounds is skipped.
 */
import type { Ref } from './types.ts';
import type { ClubId } from '../physics/types.ts';
import { cap, clubName, count, ended, puttWords, scoreName, standing, when, farWords } from './words.ts';
import { Surface, type SurfaceId } from '../course/surfaces.ts';

type Row = Record<string, unknown>;
export interface Telling {
  text: string;
  ref: Ref | null;
}
export interface Pattern {
  id: string;
  cypher: string;
  say: (r: Row, now: Date) => Telling;
}

const n = (v: unknown): number => (typeof v === 'number' ? v : 0);
const s = (v: unknown): string => String(v ?? '');
const club = (v: unknown): string => clubName(s(v) as ClubId);
const shot = (r: Row): Ref => ({ label: 'Shot', id: s(r['id']) });

export const PATTERNS: Pattern[] = [
  {
    id: 'ace',
    cypher: `MATCH (:Round {id: $round})-[:HAS_CARD]->(c:Card)-[:CARD_OF]->(h:Hole)
MATCH (:Round {id: $round})-[:HAS_SHOT]->(x:Shot {hole: h.id, k: 1}) WHERE c.strokes = 1
RETURN x.id AS id, h.name AS hole, x.club AS club, x.total AS far LIMIT 1`,
    say: (r) => ({
      text: `One swing, one hole: the ${club(r['club'])} on ${s(r['hole'])}, ${farWords(n(r['far']))}.`,
      ref: shot(r),
    }),
  },
  {
    // Round to shot to herd to ground to hole: five hops, and the reason the next round looks different.
    id: 'herd-moved-on',
    cypher: `MATCH (:Round {id: $round})-[:HAS_SHOT]->(x:Shot)<-[:CAUSED_BY]-(:Event {kind: 'disturbed'})<-[:CAUSED_BY]-(m:Event {kind: 'moved'})-[:ABOUT]->(h:Herd)-[:AT]->(g:Ground)-[:ON_HOLE]->(t:Hole)
WITH x, m, h, g, t ORDER BY m.seq DESC LIMIT 1
RETURN h.id AS id, x.club AS club, h.name AS herd, t.name AS hole, g.name AS ground, x.hole = t.id AS same`,
    say: (r) => ({
      text: r['same']
        ? `Your ${club(r['club'])} moved ${s(r['herd'])}. They are ${standing(s(r['ground']))} now.`
        : `Your ${club(r['club'])} moved ${s(r['herd'])}. Next time, look for them on ${s(r['hole'])}.`,
      ref: { label: 'Herd', id: s(r['id']) },
    }),
  },
  {
    id: 'foretold',
    cypher: `MATCH (e:Eruption {round: $round})-[:CAUSED_BY]->(i:Eruption), (e)-[:OF]->(f:Feature)
RETURN e.id AS id, e.name AS name, i.name AS sign, e.clock - i.clock AS gap ORDER BY e.seq DESC LIMIT 1`,
    say: (r) => ({
      text: `${s(r['sign'])} spoke first, and ${s(r['name'])} followed ${count(Math.max(1, Math.round(n(r['gap']) / 60)))} minutes later.`,
      ref: { label: 'Eruption', id: s(r['id']) },
    }),
  },
  {
    // The same patch of ground, two different days.
    id: 'redemption',
    cypher: `MATCH (:Round {id: $round})-[:HAS_SHOT]->(x:Shot)-[:FROM]->(z:Zone)<-[:FROM]-(o:Shot)<-[:HAS_SHOT]-(p:Round)
WHERE p.id <> $round AND o.sg < -0.8 AND x.sg > 0.3 AND x.kind <> 'putt'
RETURN x.id AS id, z.name AS zone, z.hole AS hole, o.club AS thenClub, o.surface2 AS thenEnd, o.penalty AS thenLost, o.at AS at, x.club AS club, x.surface2 AS nowEnd
ORDER BY x.sg - o.sg DESC LIMIT 1`,
    say: (r, now) => ({
      text: `From the same place where your ${club(r['thenClub'])} finished ${ended(n(r['thenEnd']) as SurfaceId, r['thenLost'])} ${when(s(r['at']), now)}, the ${club(r['club'])} finished ${ended(n(r['nowEnd']) as SurfaceId)}.`,
      ref: shot(r),
    }),
  },
  {
    id: 'one-thing-led',
    cypher: `MATCH (b:Event {kind: 'found', round: $round})-[c:CAUSED_BY {rel: 'clue'}]->(a:Event {kind: 'found'}), (a)-[:ABOUT]->(x:Feature), (b)-[:ABOUT]->(y:Feature)
RETURN y.id AS id, x.said AS first, y.said AS second ORDER BY b.seq DESC LIMIT 1`,
    say: (r) => ({
      text: `${cap(s(r['first']))} led you to ${s(r['second'])}.`,
      ref: { label: 'Entry', id: s(r['id']) },
    }),
  },
  {
    id: 'rescue',
    cypher: `MATCH (:Round {id: $round})-[:HAS_CARD]->(c:Card)-[:CARD_OF]->(h:Hole)
MATCH (:Round {id: $round})-[:HAS_SHOT]->(x:Shot {hole: h.id}) WHERE x.penalty IS NOT NULL AND c.toPar <= 0
RETURN x.id AS id, h.name AS hole, c.strokes AS strokes, c.par AS par, x.penalty AS penalty LIMIT 1`,
    say: (r) => ({
      text: `You lost a stroke to ${({ water: 'the water', thermal: 'the hot ground', wildlife: 'the herd', edge: 'the long drop' } as Record<string, string>)[s(r['penalty'])] ?? 'a penalty'} on ${s(r['hole'])} and still made ${scoreName(n(r['strokes']), n(r['par']))}.`,
      ref: shot(r),
    }),
  },
  {
    id: 'bounce-back',
    cypher: `MATCH (:Round {id: $round})-[:HAS_CARD]->(a:Card)-[:THEN]->(b:Card)-[:CARD_OF]->(h:Hole), (a)-[:CARD_OF]->(g:Hole)
WHERE a.toPar >= 2 AND b.toPar <= -1
RETURN b.id AS id, h.id AS hid, g.name AS first, a.strokes AS s1, a.par AS p1, h.name AS second, b.strokes AS s2, b.par AS p2 LIMIT 1`,
    say: (r) => ({
      text: `${cap(scoreName(n(r['s1']), n(r['p1'])))} on ${s(r['first'])}, then ${scoreName(n(r['s2']), n(r['p2']))} on ${s(r['second'])}.`,
      ref: { label: 'Hole', id: s(r['hid']) },
    }),
  },
  {
    // Three strokes in a row that each beat the expectation.
    id: 'three-good',
    cypher: `MATCH (:Round {id: $round})-[:HAS_SHOT]->(a:Shot)-[:NEXT]->(b:Shot)-[:NEXT]->(c:Shot), (h:Hole {id: a.hole})
WHERE a.sg > 0.1 AND b.sg > 0.1 AND c.sg > 0.1
RETURN a.id AS id, h.name AS hole, a.club AS c1, b.club AS c2, c.club AS c3, c.holed AS holed ORDER BY a.sg + b.sg + c.sg DESC LIMIT 1`,
    say: (r) => ({
      text: `${cap(club(r['c1']))}, ${club(r['c2'])}, ${club(r['c3'])}: three good ones in a row on ${s(r['hole'])}.`,
      ref: shot(r),
    }),
  },
  {
    id: 'hot-club',
    cypher: `MATCH (:Round {id: $round})-[:HAS_SHOT]->(x:Shot)-[:WITH]->(c:Club) WHERE x.kind <> 'putt'
WITH c, count(x) AS n, sum(x.sg) AS sg, min(x.sg) AS worst, collect(x.id)[0] AS id WHERE n >= 3 AND worst > -0.15 AND sg > 0.4
RETURN id, c.id AS club, n, sg ORDER BY sg DESC LIMIT 1`,
    say: (r) => ({
      text: `The ${club(r['club'])} did not miss: ${count(n(r['n']))} swings, every one of them useful.`,
      ref: shot(r),
    }),
  },
  {
    id: 'old-friend',
    cypher: `MATCH (:Round {id: $round})-[:HAS_SHOT]->(x:Shot)-[:FROM]->(z:Zone)<-[:FROM]-(o:Shot), (h:Hole {id: z.hole})
WHERE z.kind <> 'tee' AND z.kind <> 'green' AND o.round <> $round
WITH z, h, count(DISTINCT o.round) AS times, max(x.id) AS id WHERE times >= 3
RETURN id, z.name AS zone, h.name AS hole, times ORDER BY times DESC LIMIT 1`,
    say: (r) => ({
      text: `You know this spot by now: ${s(r['zone'])}, on ${s(r['hole'])}. That makes ${count(n(r['times']) + 1)} rounds.`,
      ref: shot(r),
    }),
  },
  {
    id: 'many-grounds',
    cypher: `MATCH (:Round {id: $round})-[:HAS_SHOT]->(x:Shot), (h:Hole {id: x.hole})
WITH h, collect(DISTINCT x.ground) AS grounds, max(x.id) AS id WHERE size(grounds) >= 5
RETURN id, h.name AS hole, size(grounds) AS n LIMIT 1`,
    say: (r) => ({
      text: `You played ${s(r['hole'])} off ${count(n(r['n']))} kinds of ground. The course has seen less of itself than you have.`,
      ref: shot(r),
    }),
  },
  {
    id: 'long-putt',
    cypher: `MATCH (:Round {id: $round})-[:HAS_SHOT]->(x:Shot {kind: 'putt'}), (h:Hole {id: x.hole}) WHERE x.holed AND x.toPin > 6
RETURN x.id AS id, h.name AS hole, x.toPin AS far ORDER BY far DESC LIMIT 1`,
    say: (r) => ({ text: `A putt of ${puttWords(n(r['far']))} went in on ${s(r['hole'])}.`, ref: shot(r) }),
  },
  {
    id: 'clean-feet',
    cypher: `MATCH (:Round {id: $round})-[:HAS_CARD]->(c:Card)
WITH count(c) AS holes, sum(c.toPar) AS toPar
OPTIONAL MATCH (:Round {id: $round})-[:HAS_SHOT]->(x:Shot) WHERE x.penalty IS NOT NULL
WITH holes, count(x) AS lost WHERE holes >= 3 AND lost = 0
RETURN $round AS id, holes`,
    say: (r) => ({
      text: `${cap(count(n(r['holes'])))} holes and not one penalty.`,
      ref: { label: 'Round', id: s(r['id']) },
    }),
  },
];

/** The stroke that moved the score most, for better or worse. */
export const DECIDER = `MATCH (:Round {id: $round})-[:HAS_SHOT]->(x:Shot), (h:Hole {id: x.hole})
RETURN properties(x) AS p, h.name AS hole ORDER BY abs(x.sg) DESC LIMIT 1`;

export const BEST_STROKE = `MATCH (:Round {id: $round})-[:HAS_SHOT]->(x:Shot), (h:Hole {id: x.hole})
RETURN properties(x) AS p, h.name AS hole ORDER BY x.sg DESC LIMIT 1`;

/** Things that happened in this round and in none before it. */
export const FIRSTS = `MATCH (r:Round {id: $round})-[:HAS_CARD]->(c:Card)-[:CARD_OF]->(h:Hole)
OPTIONAL MATCH (o:Round)-[:HAS_CARD]->(p:Card)-[:CARD_OF]->(h) WHERE o.id <> $round AND o.left IS NULL
WITH c, h, count(p) AS played, min(p.strokes) AS best
RETURN h.name AS hole, c.strokes AS strokes, c.par AS par, played, best ORDER BY c.k`;

export const BEFORE = `MATCH (r:Round)-[:HAS_CARD]->(c:Card) WHERE r.id <> $round AND r.left IS NULL
RETURN count(DISTINCT r) AS rounds, min(c.toPar) AS best`;

/** `before` includes the record of strokes that are no longer kept one by one. */
export const LONGEST = `MATCH (p:Player {id: 'me'})
MATCH (s:Shot) WHERE s.club = 'dr' AND s.surface2 = ${Surface.fairway}
WITH coalesce(p.longest, 0.0) AS old, max(CASE WHEN s.round = $round THEN s.total ELSE 0.0 END) AS now, max(CASE WHEN s.round = $round THEN 0.0 ELSE s.total END) AS before
RETURN now, CASE WHEN old > before THEN old ELSE before END AS before`;

export const TOLD = `MATCH (r:Round) WHERE r.id <> $round AND r.told IS NOT NULL
RETURN r.told AS told ORDER BY r.seq DESC LIMIT 2`;

export const FOUND_IN = `MATCH (:Player {id: 'me'})-[f:FOUND {round: $round}]->(k:Feature) RETURN k.name AS name ORDER BY f.seq`;
