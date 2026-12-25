/**
 * Contract between the game and the graph. The game never sees Cypher except in the graph lens.
 * Every method resolves; none throws for a missing engine. `ready` tells whether answers come from the
 * engine; before that, methods return their documented empty value.
 */
import type { ClubId, Difficulty, Lie, Penalty, ShotResult, ShotType, Swing, V3 } from '../physics/types.ts';
import type { SurfaceId } from '../course/surfaces.ts';
import type { TeeId, XZ } from '../course/types.ts';

export type Mode = 'loop' | 'hole' | 'expedition';
export type Storage = 'opfs' | 'idb' | 'memory';

export interface RoundSetup {
  mode: Mode;
  holes: string[];
  tee: TeeId;
  difficulty: Difficulty;
  seed: number;
  /** The day an Expedition belongs to, YYYY-MM-DD, whenever it is finished. */
  day?: string;
  /** The elk are in rut: they stand near the line of play. */
  rut?: boolean;
}

export interface ShotRecord {
  hole: string;
  /** 1-based stroke number on the hole, penalties included. */
  stroke: number;
  club: ClubId;
  type: ShotType;
  lie: Lie;
  from: V3;
  target: XZ;
  toPin: number;
  swing: Swing;
  wind: { speed: number; from: number };
  result: ShotResult;
  /** What the rules made of it, where that cost a stroke: the physics knows nothing of a canyon out of reach. */
  lost?: { by: Penalty | 'edge'; drop: V3 };
  /** Trail clock, seconds since the round began. */
  clock: number;
}

/** A thing the UI can put "Why?" beside: a herd's place, a closed line, a piece of advice. */
export interface Ref {
  label:
    | 'Shot'
    | 'Herd'
    | 'Eruption'
    | 'Line'
    | 'Advice'
    | 'Entry'
    | 'Round'
    | 'Hole'
    | 'Zone'
    | 'Feature'
    | 'Reason';
  id: string;
}

export interface CausalStep {
  text: string;
  ref: Ref;
  /** Relation to the next step, in words: "because", "after", "shares water with". */
  rel: string | null;
  /** Where it can be read, when it is about the real park. */
  source?: { title: string; url: string };
}

export interface Advice {
  club: ClubId;
  type: ShotType;
  /** Suggested aim point. */
  target: XZ;
  /** What the caddie says: one or two short sentences. */
  line: string;
  /** Your shots it relied on; empty when it speaks from the yardage book alone. */
  evidence: {
    shot: string;
    round: string;
    club: ClubId;
    carry: number;
    side: number;
    surface: SurfaceId;
    when: string;
  }[];
  /** What it remembers of the player's full swings from here with other clubs, in a sentence each. */
  memory?: Partial<Record<ClubId, string>>;
  ref: Ref;
}

export interface PlayLine {
  id: string;
  kind: 'safe' | 'smart' | 'bold' | 'untried';
  name: string;
  /** Ball positions from here to the green. */
  points: XZ[];
  clubs: ClubId[];
  strokes: number;
  expected: number;
  open: boolean;
  /** Why it is closed. */
  closedBy: { text: string; ref: Ref } | null;
  /** Degrees right (+) or left to start it, for slope and wind. The game works it out. */
  lead?: number;
  /** Struck straight at its spot the ball is lost: the aim comes with the lead in it. */
  astray?: boolean;
  /** Share of an ordinary player's balls that this stroke loses, by the trial of the caddie. */
  lost?: number;
}

export type FeatureKind =
  | 'geyser'
  | 'spring'
  | 'mudpot'
  | 'terrace'
  | 'fumarole'
  | 'waterfall'
  | 'river'
  | 'lake'
  | 'canyon'
  | 'mountain'
  | 'rock'
  | 'animal'
  | 'bird'
  | 'fish'
  | 'plant'
  | 'microbe'
  | 'building'
  | 'road'
  | 'person'
  | 'event';

export interface JournalEntry {
  id: string;
  name: string;
  kind: FeatureKind;
  /** Found, or on the frontier (name hidden, clue shown), or unknown (not returned). */
  state: 'found' | 'clue';
  clue: string | null;
  text: string | null;
  /** Where it is, if it has a place. */
  hole: string | null;
  lonlat: [number, number] | null;
  /** The same place in the hole's frame, when it is on a hole. */
  at?: XZ | null;
  source: { title: string; url: string } | null;
  links: { to: string; rel: string; text: string; kind: 'science' | 'game' }[];
  foundAt: string | null;
}

export interface Forecast {
  geyser: string;
  name: string;
  hole: string;
  /** Trail-clock seconds; null = no prediction possible. */
  next: number | null;
  /** Plus or minus, seconds. */
  window: number | null;
  /** Certainty in words: "usually", "sometimes". */
  text: string;
  signs: { geyser: string; name: string; text: string }[];
  ref: Ref;
}

export interface HerdState {
  id: string;
  species: string;
  name: string;
  count: number;
  hole: string | null;
  at: XZ;
  radius: number;
  /** 23 or 91 metres */
  keep: number;
  /** Set when it is not in its usual place. */
  moved: Ref | null;
}

export interface Recap {
  title: string;
  lines: { text: string; ref: Ref | null }[];
  firsts: string[];
  found: string[];
  best: { hole: string; stroke: number; text: string } | null;
}

export interface GraphSlice {
  nodes: { id: string; label: string; name: string; props: Record<string, unknown> }[];
  edges: { from: string; to: string; type: string; props: Record<string, unknown> }[];
}

export interface PastTrace {
  round: string;
  when: string;
  strokes: number;
  points: XZ[];
}

/** Something on a hole that can be met: walk within `r` of it, or see it erupt, and call `see`. */
export interface Sight {
  id: string;
  name: string;
  kind: FeatureKind;
  at: XZ | null;
  r: number;
  how: 'near' | 'eruption' | 'ball' | 'looked';
  found: boolean;
}

export interface QueryTiming {
  q: string;
  ms: number;
  rows: number;
  cypher: string;
}

/** From one hole to another. */
export interface Way {
  hole: string;
  miles: number;
  /** Junctions and villages it goes through. */
  via: string[];
  /** Leg by leg: whether it is a path that nobody can drive. */
  feet: boolean[];
}

export interface GraphApi {
  readonly ready: boolean;
  readonly storage: Storage | null;
  /** Load the engine and content. Safe to call once at start; never blocks play. */
  boot(onProgress?: (fraction: number, note: string) => void): Promise<boolean>;

  /** `resume`: this is a saved round carried on, however old. Only then may an open round with this seed and mode be joined. */
  startRound(s: RoundSetup, resume?: boolean): Promise<string>;
  /**
   * Herds and conditions for a hole, given what happened before. Call on arrival. `known`: the graph has this
   * hole and has answered, so an empty list of herds means that no herd is here.
   */
  arrive(
    hole: string,
    clock: number,
  ): Promise<{ known: boolean; herds: HerdState[]; forecasts: Forecast[]; traces: PastTrace[] }>;
  /** Tell the graph about the world, so lines open and close and the journal grows. */
  eruption(geyser: string, hole: string, clock: number, phase: 'began' | 'ended'): Promise<void>;
  see(feature: string, hole: string, how: 'near' | 'eruption' | 'ball' | 'looked'): Promise<JournalEntry[]>;
  shot(r: ShotRecord): Promise<{ id: string; found: JournalEntry[]; herdsMoved: HerdState[] }>;
  finishHole(hole: string, strokes: number, putts: number): Promise<void>;
  finishRound(): Promise<Recap | null>;

  advise(q: {
    hole: string;
    at: V3;
    surface: SurfaceId;
    toPin: number;
    wind: { speed: number; from: number };
    lie: Lie;
  }): Promise<Advice | null>;
  lines(
    hole: string,
    from: XZ,
    closed: { zones?: string[]; herds?: HerdState[]; geysers?: string[] },
  ): Promise<PlayLine[]>;
  /** Empty when there is nothing true to say: offer no "Why?" then. */
  why(ref: Ref): Promise<CausalStep[]>;
  /** Rejects when it could not be read. */
  journal(): Promise<JournalEntry[]>;
  /** Next holes by road from here, nearest first, and the way there. */
  roads(from: string): Promise<Way[]>;
  best(hole: string): Promise<{ strokes: number; round: string } | null>;

  neighbourhood(ref: Ref, hops?: number): Promise<GraphSlice>;
  /** Read-only Cypher for the graph lens. */
  cypher(
    q: string,
  ): Promise<{ columns: string[]; rows: Record<string, unknown>[]; error: string | null; ms: number }>;
  exportSave(): Promise<string>;
  importSave(json: string): Promise<boolean>;
  /** False when there was nothing to erase it from: the engine is not there, or another tab has the save. */
  reset(): Promise<boolean>;

  // Added by the graph module; optional so that a stand-in without them still satisfies the contract.

  /** The game measured the shot and changed what the caddie says; "Why?" then starts from the new words. `other`: the club it named instead; the shots with that one then speak for it. */
  amend?(ref: Ref, line: string, other: ClubId | null): void;
  /** What can be met on a hole, found or not. */
  sights?(hole: string): Promise<Sight[]>;
  /** Forecasts again, after an eruption or a wait. */
  forecasts?(hole: string, clock: number): Promise<Forecast[]>;
  /** The newest statements with the time the engine took, for the graph lens. */
  readonly timings?: readonly QueryTiming[];
  /** Another tab holds the save: `held` from the start, `paused` when it was taken away. `takeOver` brings it here. */
  readonly tab?: 'mine' | 'held' | 'paused';
  /** The device has no room left: what happens from now on is remembered for this visit only. */
  readonly full?: boolean;
  takeOver?(): Promise<boolean>;
}
