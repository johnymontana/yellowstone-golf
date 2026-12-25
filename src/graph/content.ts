/** Shape of public/graph/content.json (written by tools/graph/build.mjs) and the lookups the game does without a query. */
import type { SurfaceId } from '../course/surfaces.ts';
import type { XZ } from '../course/types.ts';
import type { ClubId } from '../physics/types.ts';
import type { FeatureKind } from './types.ts';

export type ZoneKind = 'tee' | 'fairway' | 'rough' | 'trees' | 'sand' | 'fringe' | 'green' | 'cup';
export const ZONE_KINDS: ZoneKind[] = ['tee', 'fairway', 'rough', 'trees', 'sand', 'fringe', 'green', 'cup'];

/** [id without the hole, kind, surface, x, z, elevation, radius, expected strokes x100, metres to the pin, name] */
export type ZoneRow = [
  id: string,
  kind: number,
  surface: number,
  x: number,
  z: number,
  y: number,
  r: number,
  j100: number,
  pin: number,
  name: string,
];
/** [from, to, club, carry m, cost x1000, chance of trouble x1000, closers as bits] */
export type PlayRow = [
  from: number,
  to: number,
  club: number,
  carry: number,
  w1000: number,
  risk1000: number,
  by: number,
];

export interface HoleContent {
  id: string;
  number: number;
  name: string;
  place: string;
  par: number;
  lon: number;
  lat: number;
  elevation: number;
  season: Season;
  /** Carry and run of each full club here, metres, in the order of `Content.clubs`. */
  carries: number[];
  runs: number[];
  /** Angle at which each comes down, degrees. */
  lands: number[];
  pins: XZ[];
  zones: ZoneRow[];
  /** Pairs of neighbouring zones, flattened. */
  near: number[];
  /** PlayRow after PlayRow. */
  plays: number[];
  /** Ids of geysers and grazing grounds, by bit number of PlayRow's last field. */
  closers: string[];
  /** Geysers that erupt on this hole, whether or not the journal knows them. */
  /** With the reason for a vent that has no entry in the journal. */
  vents: [id: string, name: string, because?: string][];
  /**
   * [id without the hole, x, z, radius, name, what grows there, 1 if a herd there closes a line shown from the usual
   * tee, metres from these lines]
   */
  grounds: [
    id: string,
    x: number,
    z: number,
    radius: number,
    name: string,
    land: Land,
    shuts: 0 | 1,
    off: number,
  ][];
}
export type Land = 'grass' | 'sage' | 'warm' | 'trees';

export type Season = 'winter' | 'spring' | 'summer' | 'autumn';
export type How = 'near' | 'eruption' | 'ball' | 'looked';

export interface FeatureRow {
  id: string;
  name: string;
  /** The name inside a sentence, always singular: "the wolf". Left out when it is the name itself. */
  as?: string;
  kind: FeatureKind;
  /** A few words that go with any clue to it. */
  hint: string;
  text: string;
  source: [title: string, url: string];
  /** Places it can be met: hole id, position there if it has one, distance from which it counts as seen. */
  seen: { hole: string; at?: XZ; r?: number }[];
  /** A ball coming to rest on one of these surfaces meets it, on the holes in `seen`. */
  on?: SurfaceId[];
  lonlat?: [number, number];
  /** A new player can meet it without another entry leading there; this is what the journal says about it until then. */
  starter?: string;
  geyser?: Geyser;
  /** ReasonRow.id: why it runs when it does. */
  because?: string;
  /** `text` for players who have chosen metres, where it holds feet, miles, pounds, acres or degrees Fahrenheit. */
  metric?: string;
}

/** Something true about the park that answers a "Why?". */
export interface ReasonRow {
  id: string;
  text: string;
  source: [title: string, url: string];
  /** The reason behind it. */
  because?: string;
  /** As FeatureRow.metric. */
  metric?: string;
}
/** Why animals of one kind are found somewhere: the first that fits the place, the season and the day is the answer. */
export interface HabitRow {
  species: string;
  reason: string;
  /** Left out: any. */
  seasons?: Season[];
  holes?: string[];
  lands?: Land[];
  /** Only on days of the elk rut. */
  rut?: true;
}

export interface Geyser {
  /** Minutes between eruptions, and the spread the park gives; null when nobody can predict it. */
  every: number | null;
  spread: number | null;
  /** Minutes an eruption lasts; null when no source says. */
  lasts: number | null;
  /** Metres; null when no source says. */
  height: number | null;
  /** One sentence about when it runs. */
  note: string;
}

export interface LinkRow {
  from: string;
  to: string;
  type: string;
  /** What the journal says once both ends are known. */
  text: string;
  /** As FeatureRow.metric. */
  metric?: string;
  source: 'usgs' | 'nps' | 'paper' | 'game';
  url?: string;
  /** Of the page at `url`. */
  title?: string;
  /** Minutes from the first to the second, for INDICATES. */
  lag?: [min: number, max: number];
}

/** Wording of a kind of link, read forwards (from the first thing) and backwards. */
export interface LinkKind {
  rel: string;
  back: string;
  clue: string;
  clueBack: string;
}

export interface HerdRow {
  id: string;
  name: string;
  /** Feature.id of the animal. */
  species: string;
  /** The same animal as the hole file and the models call it. */
  model: string;
  count: number;
  keep: number;
  /** Ground it is on in a new save. */
  home: string;
  /** Holes it uses, by season, as published. */
  range: { hole: string; seasons: Season[] }[];
  source: [title: string, url: string];
}

export interface Content {
  version: string;
  /** Fingerprint of the files it was built from. */
  inputs: string;
  clubs: { id: ClubId; name: string }[];
  holes: HoleContent[];
  features: FeatureRow[];
  links: LinkRow[];
  kinds: Record<string, LinkKind>;
  herds: HerdRow[];
  reasons: ReasonRow[];
  habits: HabitRow[];
  /** Road junctions and villages. */
  places: { id: string; name: string }[];
  /** [from, to, miles]; ends are hole ids or place ids. With 'foot': a path that nobody can drive. */
  roads: ([string, string, number] | [string, string, number, 'foot'])[];
}

export interface Zone {
  id: string;
  hole: string;
  kind: ZoneKind;
  surface: SurfaceId;
  x: number;
  z: number;
  y: number;
  r: number;
  /** Expected strokes to hole out for the reference player. */
  j: number;
  pin: number;
  name: string;
}

/** Content plus the lookups that are plain geometry and so stay out of the graph. */
export class Atlas {
  readonly content: Content;
  readonly holes = new Map<string, HoleContent>();
  readonly zones = new Map<string, Zone[]>();
  readonly features = new Map<string, FeatureRow>();
  readonly herds = new Map<string, HerdRow>();
  /** Links at each end of which a feature stands. */
  readonly links = new Map<string, LinkRow[]>();
  /** From each text that holds feet or miles to the one that says the same in metres. The graph holds only the first. */
  readonly metric = new Map<string, string>();
  private readonly byId = new Map<string, Zone>();

  constructor(content: Content) {
    this.content = content;
    for (const h of content.holes) {
      this.holes.set(h.id, h);
      const zs = h.zones.map(([id, k, s, x, z, y, r, j, pin, name]): Zone => ({
        id: `${h.id}/${id}`,
        hole: h.id,
        kind: ZONE_KINDS[k]!,
        surface: s as SurfaceId,
        x,
        z,
        y,
        r,
        j: j / 100,
        pin,
        name,
      }));
      this.zones.set(h.id, zs);
      for (const z of zs) this.byId.set(z.id, z);
    }
    for (const f of content.features) this.features.set(f.id, f);
    for (const h of content.herds) this.herds.set(h.id, h);
    for (const f of content.features) this.links.set(f.id, []);
    for (const l of content.links) {
      this.links.get(l.from)!.push(l);
      this.links.get(l.to)!.push(l);
    }
    for (const { text, metric } of [...content.features, ...content.links, ...content.reasons])
      if (metric) this.metric.set(text, metric);
  }

  zone(id: string): Zone | undefined {
    return this.byId.get(id);
  }

  cup(hole: string): Zone | undefined {
    return this.zones.get(hole)?.find((z) => z.kind === 'cup');
  }

  /** The zone a point belongs to: the nearest centre, counted in zone radii. */
  zoneAt(hole: string, x: number, z: number): Zone | null {
    let best: Zone | null = null;
    let d = Infinity;
    for (const q of this.zones.get(hole) ?? []) {
      if (q.kind === 'cup') continue;
      const e = ((q.x - x) ** 2 + (q.z - z) ** 2) / (q.r * q.r);
      if (e < d) {
        d = e;
        best = q;
      }
    }
    return best;
  }

  ground(
    id: string,
  ): { id: string; hole: string; x: number; z: number; radius: number; name: string; land: Land } | null {
    const [hole, g] = id.split('/');
    const r = this.holes.get(hole!)?.grounds.find((q) => q[0] === g);
    return r ? { id, hole: hole!, x: r[1], z: r[2], radius: r[3], name: r[4], land: r[5] } : null;
  }

  /**
   * What a player who has been at these spots comes across next: things standing close by, the ground underfoot,
   * and then, with `lead`, what a clue has taught them to look for.
   */
  notice(
    hole: string,
    spots: { x: number; z: number; surface: SurfaceId }[],
    known: ReadonlySet<string>,
    most: number,
    lead: boolean,
  ): { id: string; how: How }[] {
    const out: { id: string; how: How; rank: number }[] = [];
    for (const f of this.features.values()) {
      const here = f.seen.find((s) => s.hole === hole);
      if (!here || known.has(f.id)) continue;
      const near = here.at
        ? Math.min(...spots.map((s) => Math.hypot(here.at![0] - s.x, here.at![1] - s.z))) / (here.r ?? 60)
        : Infinity;
      if (near <= 1) out.push({ id: f.id, how: 'near', rank: (f.starter ? 0 : 1) + near });
      else if (f.on && spots.some((s) => f.on!.includes(s.surface)))
        out.push({ id: f.id, how: 'ball', rank: 3 });
      else if (lead && this.links.get(f.id)!.some((l) => known.has(l.from === f.id ? l.to : l.from)))
        out.push({ id: f.id, how: 'looked', rank: 4 });
    }
    out.sort((a, b) => a.rank - b.rank);
    const looked = out.findIndex((o) => o.how === 'looked');
    return out.slice(0, looked < 0 ? most : Math.min(most, looked + 1)).map(({ id, how }) => ({ id, how }));
  }
}
