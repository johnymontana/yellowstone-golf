/**
 * The game's questions, answered from the graph. This file decides what to ask, when to write, and how an answer is
 * said; the statements themselves are in queries.ts. Geometry (which zone is this?) is done here in plain code,
 * because a graph is no help with it.
 */
import { Surface, type SurfaceId } from '../course/surfaces.ts';
import type { XZ } from '../course/types.ts';
import type { ClubId, ShotType, V3 } from '../physics/types.ts';
import type { Db, Timing } from './client.ts';
import { Atlas, type Content, type FeatureRow, type How, type LinkRow, type Zone } from './content.ts';
import { type Save, holeSteps, parseSave, rebuild, saveSteps, step, writeSave, zonesFor } from './load.ts';
import { canHit, fallGain, hash, lieOf, windCarry, worth } from './model.ts';
import { type Envelope, GraphError, type Step } from './protocol.ts';
import { LABELS, Q } from './queries.ts';
import { BEFORE, BEST_STROKE, DECIDER, FIRSTS, FOUND_IN, LONGEST, PATTERNS, TOLD } from './sift.ts';
import type { SaveStore } from './store.ts';
import type {
  Advice,
  CausalStep,
  Forecast,
  GraphApi,
  GraphSlice,
  HerdState,
  JournalEntry,
  PlayLine,
  QueryTiming,
  Recap,
  Ref,
  RoundSetup,
  ShotRecord,
  Sight,
  Storage,
  Way,
} from './types.ts';
import { placeHerds } from './herds.ts';
import {
  FROM_GROUND,
  cap,
  clubName,
  clubTitle,
  count,
  ended,
  far,
  farWords,
  inMetres,
  goal,
  groundKind,
  leaning,
  minutes,
  puttWords,
  scoreName,
  standing,
  strokeWords,
  toParWords,
  when,
} from './words.ts';

/** A store with an owner: the browser's worker client, or the engine in this process for the tests. */
export interface Connection extends Db {
  readonly where: 'opfs' | 'memory' | null;
  readonly paused: boolean;
  readonly locked: boolean;
  open(steal?: boolean): Promise<void>;
  /** Erase what was left behind on a full disk. */
  forget?(): Promise<void>;
  close(): Promise<void>;
}
export interface Hooks {
  prepare: (db: Db, where: 'opfs' | 'memory') => Promise<void>;
  onFull: (db: Db) => Promise<void>;
  onPaused: () => void;
  onRestart: () => void;
  onTiming: (t: Timing) => void;
}
export interface ParkOptions {
  connect: (h: Hooks) => Connection;
  content: () => Promise<Content>;
  store: SaveStore;
  now?: () => Date;
  /** Storage, tab or readiness changed: look again at `ready`, `storage` and `tab`. */
  onChange?: () => void;
  /** After the first finished round: a moment to ask the browser to keep the data. */
  onWorthKeeping?: () => void;
}

type Row = Record<string, unknown>;
interface PastShot {
  id: string;
  round: string;
  carry: number;
  side: number;
  along: number;
  at: string;
  surface: SurfaceId;
  power: number;
}
/** A line as the store answers it: the first stroke, what the whole costs, and where it goes. */
interface Found {
  /** Missing where `clubs` has the first stroke, too. */
  club?: ClubId;
  expected: number;
  zones: string[];
  clubs: ClubId[];
  risk: number;
  been: boolean;
}
interface Behind {
  how: string | null;
  step: CausalStep;
}
interface ClubPast {
  club: ClubId;
  n: number;
  sg: number;
  along: number;
  side: number;
  carry: number;
  ratio: number;
  shots: PastShot[];
}

/** Shots kept one by one: some fourteen rounds of eighteen, or twice as many of nine. Older rounds are folded into averages (research: cap history from day one). */
const MAX_SHOTS = 1000;
/** Weight of the yardage book against the player's own shots. */
const PRIOR = 8;
/** New journal entries in one visit to a hole, eruptions aside: a hole should keep something for next time. */
const PER_HOLE = 3;
/** Fewer than this and the caddie does not claim to know you. */
const ENOUGH = 3;

const KIND_OF: Partial<Record<ShotType, string>> = {
  putt: 'putt',
  pitch: 'short',
  chip: 'short',
  flop: 'short',
  splash: 'short',
};
const dist = (ax: number, az: number, bx: number, bz: number): number => Math.hypot(ax - bx, az - bz);
const num = (v: unknown): number => (typeof v === 'number' ? v : 0);

export class Park implements GraphApi {
  ready = false;
  storage: Storage | null = null;
  /** The device has no room left: what happens from now on is remembered until the game is closed. */
  full = false;
  readonly timings: QueryTiming[] = [];
  /** What went wrong last, for the console and the lens. */
  trouble: string | null = null;

  private readonly o: ParkOptions;
  private atlas!: Atlas;
  private conn: Connection | null = null;
  private booting: Promise<boolean> | null = null;
  /** Everything runs one after the other, so a question asked after a shot sees the shot. */
  private turn: Promise<unknown> = Promise.resolve();
  /** Things that happened before the engine was up. */
  private early: (() => Promise<unknown>)[] = [];
  private stamp = 0;
  private readonly mapped = new Set<string>();
  private readonly known = new Set<string>();
  /** Last save as text and the writes since, to rebuild a store that lives only in memory. */
  private last: string | null = null;
  private since: Step[] = [];

  private round: { id: string; setup: RoundSetup } | null = null;
  private hole = '';
  private strokes = 0;
  /** Journal entries met since arriving, and whether a clue led to one of them. */
  private met = { all: 0, lead: false };
  private herds: HerdState[] = [];
  /** Vents at work now, and when each began on the trail clock; null when only the game knows. */
  private readonly erupting = new Map<string, number | null>();
  private readonly closed = new Map<string, string>();
  private readonly lineCause = new Map<string, { text: string; ref: Ref }>();
  private readonly adviceCause = new Map<
    string,
    { line: string; shots: PastShot[]; others?: Map<string, PastShot[]>; zone: string | undefined }
  >();

  constructor(o: ParkOptions) {
    this.o = o;
  }

  private get db(): Connection {
    if (!this.conn) throw new GraphError('the store is not open');
    return this.conn;
  }

  get tab(): 'mine' | 'held' | 'paused' {
    return this.conn?.paused ? 'paused' : this.conn?.locked ? 'held' : 'mine';
  }

  // Opening

  /** Safe to call again after it answered no. What was told meanwhile waits for the boot that succeeds. */
  boot(onProgress: (fraction: number, note: string) => void = () => {}): Promise<boolean> {
    return (this.booting ??= this.start(onProgress).then((ok) => {
      if (!ok) this.booting = null;
      this.o.onChange?.();
      return ok;
    }));
  }

  private async start(onProgress: (fraction: number, note: string) => void): Promise<boolean> {
    try {
      onProgress(0.05, 'Unfolding the map');
      this.atlas ??= new Atlas(await this.o.content());
      onProgress(0.2, 'Fetching the memory of the course');
      await this.conn?.close();
      this.conn = this.o.connect({
        prepare: (db, where) => this.prepare(db, where),
        onFull: (db) => this.rescue(db),
        onPaused: () => {
          this.ready = false;
          this.o.onChange?.();
        },
        onRestart: () => {
          if (this.conn?.where === null) {
            // It gave up. Another boot may still work.
            this.ready = false;
            this.booting = null;
          }
          this.o.onChange?.();
        },
        onTiming: (t) => {
          this.timings.push(t);
          if (this.timings.length > 80) this.timings.splice(0, 20);
        },
      });
      await this.db.open();
      onProgress(0.9, 'Waking the caddie');
      await this.warm();
      this.ready = true;
      const early = this.early;
      this.early = [];
      // All in line before anybody else can ask: what happened first is written first.
      await Promise.all(early.map((f) => this.serial(f).catch((e: unknown) => this.note(e))));
      onProgress(1, 'Ready');
      return true;
    } catch (e) {
      this.note(e);
      this.ready = false;
      const dead = this.conn;
      this.conn = null;
      await dead?.close().catch(() => {});
      return false;
    }
  }

  async takeOver(): Promise<boolean> {
    if (!this.conn) return false;
    try {
      await this.conn.open(true);
      this.ready = true;
      this.o.onChange?.();
      return this.tab === 'mine';
    } catch (e) {
      this.note(e);
      return false;
    }
  }

  /** The device is full, and the store can be read once more: take everything along. */
  private async rescue(db: Db): Promise<void> {
    this.full = true;
    const version = (await db.query<{ version: string }>(step('meta')))[0]?.version;
    if (!version) return;
    this.last = JSON.stringify(await writeSave(db, version, this.iso()));
    this.since = [];
  }

  /** Runs whenever a store has been opened: first start, new content, another tab's leftovers, a crash. */
  private async prepare(db: Db, where: 'opfs' | 'memory'): Promise<void> {
    this.mapped.clear();
    this.closed.clear();
    const version = (await db.query<{ version: string }>(step('meta')))[0]?.version;
    if (version === this.atlas.content.version && where === 'opfs') {
      for (const r of await db.query<{ id: string }>(step('loadedHoles'))) this.mapped.add(r.id);
    } else {
      // New content keeps the player's past: take it out, load the new park, put it back.
      const old = version ? await writeSave(db, version, this.iso()) : null;
      const text = old ? JSON.stringify(old) : (this.last ?? (await this.o.store.read()));
      const save = old ?? (text ? parseSave(text) : null);
      try {
        await rebuild(db, this.atlas, save);
      } catch (e) {
        if (!save) throw e;
        // The past does not fit. Set it aside, whole, and go on without it.
        this.note(e);
        if (text) await this.o.store.write(text, 'set-aside');
        await rebuild(db, this.atlas, null);
      }
      if (where === 'memory') {
        this.last = text;
        for (const s of [...zonesFor(this.since, this.atlas), ...this.since]) await db.query(s);
      }
    }
    if (where === 'opfs') this.storage = 'opfs';
    else
      this.storage =
        !this.full && !this.conn?.locked && (await this.o.store.write(this.last ?? 'null'))
          ? 'idb'
          : 'memory';
    await this.recall(db);
  }

  private async recall(db: Db): Promise<void> {
    this.known.clear();
    for (const r of await db.query<{ id: string }>(step('found'))) this.known.add(r.id);
    this.stamp = Math.max(this.stamp, (await db.query<{ seq: number | null }>(step('lastSeq')))[0]?.seq ?? 0);
  }

  /** The first run of a statement costs several times more (parsing, planning, compiling): pay before anyone waits. */
  private async warm(): Promise<void> {
    const hole = this.atlas.content.holes[0]?.id ?? '';
    const none = { hole, round: '', zone: '', from: '', cup: '', ground: 'fairway', id: '', lo: 0, hi: 1 };
    for (const q of [
      'shotsHere',
      'shotsLike',
      'tallies',
      'puttsLike',
      'linesFrom',
      'fewest',
      'herdsOn',
      'eruptionsOf',
      'signs',
      'traces',
      'frontier',
      'why',
      'best',
      'clubForm',
    ] as const)
      await this.db.query(step(q, none));
  }

  private note(e: unknown): void {
    this.trouble = e instanceof Error ? e.message : String(e);
  }
  private now(): Date {
    return this.o.now?.() ?? new Date();
  }
  private iso(): string {
    return this.now().toISOString();
  }
  /** Order of everything that happens: milliseconds, never the same twice. */
  private seq(): number {
    return (this.stamp = Math.max(this.stamp + 1, this.now().getTime()));
  }

  private serial<T>(f: () => Promise<T>): Promise<T> {
    const next = this.turn.then(f, f);
    this.turn = next.catch(() => {});
    return next;
  }
  /** A question: the documented empty answer until the engine is there, or if it fails. */
  private ask<T>(empty: T, f: () => Promise<T>): Promise<T> {
    if (!this.ready) return Promise.resolve(empty);
    return this.serial(f).catch((e: unknown) => {
      this.note(e);
      return empty;
    });
  }
  /** Something that happened: kept for later when the engine is not there yet. */
  private tell<T>(empty: T, f: () => Promise<T>): Promise<T> {
    if (this.ready) return this.ask(empty, f);
    if (!this.conn?.paused && this.early.length < 2000) this.early.push(f);
    return Promise.resolve(empty);
  }
  private async write(steps: Step[]): Promise<Row[][]> {
    const rows = await this.db.tx(steps);
    if (this.storage !== 'opfs') this.since.push(...steps);
    return rows;
  }
  private rows<T = Row>(q: keyof typeof Q, params?: unknown): Promise<T[]> {
    return this.db.query<T>(step(q, params));
  }

  // The round

  startRound(s: RoundSetup, resume = false): Promise<string> {
    const seq = this.seq();
    const at = this.iso();
    const fresh = `r${seq.toString(36)}`;
    const round = (this.round = { id: fresh, setup: s });
    return this.tell(fresh, async () => {
      this.hole = '';
      this.herds = [];
      this.erupting.clear();
      const same = { seed: s.seed, mode: s.mode };
      const open = resume ? (await this.rows<{ id: string }>('openRound', same))[0] : undefined;
      if (open) {
        round.id = open.id;
        // Another round has been begun in between, and its herds are not where this one left them.
        if ((await this.rows<{ round: string | null }>('placedFor'))[0]?.round !== open.id)
          await this.write(await this.placing(s, open.id, true));
        return open.id;
      }
      await this.write([
        step('leaveRounds', same),
        step('startRound', {
          id: fresh,
          at,
          seq,
          mode: s.mode,
          tee: s.tee,
          difficulty: s.difficulty,
          seed: s.seed,
          holes: s.holes,
        }),
      ]);
      await this.write(await this.placing(s, fresh, false));
      return fresh;
    });
  }

  /** Every herd to where the seed wants it, except those a ball has sent somewhere: these stay through the next round that is played. */
  private async placing(s: RoundSetup, round: string, again: boolean): Promise<Step[]> {
    const spots = await this.rows<{ herd: string; ground: string; chased: boolean; met: boolean }>(
      'herdSpots',
    );
    const held = new Map(spots.filter((h) => h.chased && (again || !h.met)).map((h) => [h.herd, h.ground]));
    const rows = placeHerds(this.atlas, s.seed, held, s.rut).map((p) => {
      const h = this.atlas.herds.get(p.herd)!;
      return {
        ...p,
        moved: h.home.split('/')[0] !== p.ground.split('/')[0],
        rut: (s.rut && h.model === 'elk') || null,
      };
    });
    return [
      ...(again ? [] : [step('holdHerds', { herds: [...held.keys()], round })]),
      step('unplace', { herds: rows.map((p) => p.herd) }),
      step('place', { rows, round }),
      step('placed', { round }),
    ];
  }

  /** Before the engine is there the answer is empty, but the visit is remembered: strokes told after it belong to it. */
  arrive(hole: string, clock: number): ReturnType<GraphApi['arrive']> {
    const during = this.round;
    return this.tell({ known: false, herds: [], forecasts: [], traces: [] }, async () => {
      this.hole = hole;
      this.strokes = 0;
      this.met = { all: 0, lead: false };
      this.herds = [];
      if (!this.atlas.holes.has(hole)) return { known: false, herds: [], forecasts: [], traces: [] };
      await this.map(hole);
      const form = await this.rows<{ club: string; extra: number }>('clubForm');
      await this.db.query(
        step('weigh', {
          hole,
          extra: Object.fromEntries(form.map((r) => [r.club, Math.round((r.extra ?? 0) * 20) / 20])),
        }),
      );
      this.closed.delete(hole);
      this.herds = await this.herdsHere(hole);
      await this.shut(hole, []);
      const id = during?.id ?? '';
      // Back on a hole that was left half played: go on counting where the strokes stopped.
      this.strokes = (await this.rows<{ k: number | null }>('lastStroke', { hole, round: id }))[0]?.k ?? 0;
      const forecasts = await this.predict(hole, clock, id);
      const past = await this.rows<{ round: string; at: string; strokes: number; froms: XZ[]; ends: XZ[] }>(
        'traces',
        { hole, round: id },
      );
      const traces = past.map((p) => ({
        round: p.round,
        when: when(p.at, this.now()),
        strokes: p.strokes,
        points: [...p.froms.slice(0, 1), ...p.ends],
      }));
      return { known: true, herds: this.herds, forecasts, traces };
    });
  }

  /** Zones, strokes and neighbours of a hole go into the store the first time the player gets there. */
  private async map(hole: string): Promise<void> {
    if (this.mapped.has(hole)) return;
    await this.db.tx(holeSteps(this.atlas.holes.get(hole)!, this.atlas));
    this.mapped.add(hole);
  }

  private async herdsHere(hole: string): Promise<HerdState[]> {
    const rows = await this.rows<{ id: string; ground: string; moved: boolean; event: string | null }>(
      'herdsOn',
      { hole },
    );
    return rows.flatMap((r) => this.herdAt(r.id, r.ground, r.moved) ?? []);
  }
  private herdAt(id: string, ground: string, moved: boolean): HerdState | null {
    const h = this.atlas.herds.get(id);
    const g = this.atlas.ground(ground);
    if (!h || !g) return null;
    return {
      id,
      species: h.model,
      name: h.name,
      count: h.count,
      hole: g.hole,
      at: [g.x, g.z],
      radius: g.radius,
      keep: h.keep,
      moved: moved ? { label: 'Herd', id } : null,
    };
  }

  /** Ids of vents come from the hole file; the journal may know the same vent under a slightly different one. */
  private vent(id: string): string {
    if (this.atlas.features.has(id)) return id;
    const slug = id
      .toLowerCase()
      .replace(/['\u2019]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/-geyser$/, '');
    return this.atlas.features.has(slug) ? slug : id;
  }

  private ventName(id: string): string {
    return (
      this.atlas.features.get(id)?.as ??
      this.atlas.features.get(id)?.name ??
      this.atlas.content.holes.flatMap((h) => h.vents).find((v) => v[0] === id)?.[1] ??
      'A geyser'
    );
  }

  eruption(geyser: string, hole: string, clock: number, phase: 'began' | 'ended'): Promise<void> {
    const seq = this.seq();
    const during = this.round;
    const from = Math.round(clock);
    const at = this.iso();
    return this.tell(undefined, async () => {
      const id = this.vent(geyser);
      const f = this.atlas.features.get(id);
      if (phase === 'began') this.erupting.set(id, from);
      else this.erupting.delete(id);
      if (phase === 'began' && f)
        await this.write([
          step('erupt', {
            geyser: id,
            id: `${during?.id}/${id}/${from}`,
            round: during?.id ?? '',
            hole,
            clock: from,
            at,
            seq,
            text: `${this.ventName(id)} began to erupt`,
          }),
        ]);
      if (this.mapped.has(hole)) await this.shut(hole, []);
    });
  }

  forecasts(hole: string, clock: number): Promise<Forecast[]> {
    const during = this.round;
    return this.ask([], () => this.predict(hole, clock, during?.id ?? ''));
  }

  private async predict(hole: string, clock: number, round: string): Promise<Forecast[]> {
    const ran = new Map(
      (await this.rows<{ geyser: string; last: number }>('eruptionsOf', { round, hole })).map((r) => [
        r.geyser,
        r.last,
      ]),
    );
    const signs = await this.rows<{
      geyser: string;
      sign: string;
      name: string;
      text: string;
      lagMin: number;
      lagMax: number;
      last: number | null;
    }>('signs', { round, hole });
    const out: Forecast[] = [];
    const vents = this.atlas.holes.get(hole)?.vents ?? [];
    for (const f of this.atlas.features.values()) {
      if (!f.geyser || !f.seen.some((s) => s.hole === hole)) continue;
      const g = f.geyser;
      const mine = signs.filter((s) => s.geyser === f.id);
      const running = mine.find(
        (s) => s.last !== null && clock - s.last < s.lagMax * 60 && (ran.get(f.id) ?? -1) < s.last,
      );
      const last = ran.get(f.id);
      let next: number | null = null;
      let window: number | null = null;
      let text = g.note;
      if (running && running.last !== null) {
        next = running.last + ((running.lagMin + running.lagMax) / 2) * 60;
        window = ((running.lagMax - running.lagMin) / 2) * 60;
        text = `${running.name} is running. ${this.said(running.text)}`;
      } else if (last !== undefined && g.every !== null) {
        next = last + g.every * 60;
        window = (g.spread ?? g.every * 0.2) * 60;
        text = `It last erupted ${minutes(clock - last)} ago. ${g.note}`;
      }
      // The game compares this with the ids in the hole file.
      out.push({
        geyser: vents.find((v) => this.vent(v[0]) === f.id)?.[0] ?? f.id,
        name: f.name,
        hole,
        next,
        window,
        text,
        signs: mine.map((s) => ({
          geyser: s.sign,
          name: s.name,
          text: `${s.name} is running. ${this.said(s.text)}`,
        })),
        ref: { label: 'Feature', id: f.id },
      });
    }
    return out;
  }

  // Closing and opening strokes

  /** Tell the store which strokes are impossible now. Writes only what changed, and nothing if nothing did. */
  private async shut(hole: string, extraZones: string[]): Promise<{ by: Set<string>; zones: Set<string> }> {
    const by = new Set<string>(this.erupting.keys());
    const zones = new Set<string>(extraZones);
    if (hole === this.hole)
      for (const h of this.herds)
        for (const z of this.atlas.zones.get(hole) ?? [])
          if (z.kind !== 'cup' && z.kind !== 'tee' && dist(z.x, z.z, h.at[0], h.at[1]) < h.radius + h.keep)
            zones.add(z.id);
    const key = [...by].sort().join() + '|' + [...zones].sort().join();
    if ((this.closed.get(hole) ?? '|') !== key) {
      await this.db.query(step('shut', { hole, by: [...by], zones: [...zones] }));
      this.closed.set(hole, key);
    }
    return { by, zones };
  }

  lines(
    hole: string,
    from: XZ,
    closed: { zones?: string[]; herds?: HerdState[]; geysers?: string[] },
  ): Promise<PlayLine[]> {
    return this.ask([], async () => {
      const start = this.atlas.zoneAt(hole, from[0], from[1]);
      const cup = this.atlas.cup(hole);
      if (!start || !cup) return [];
      await this.map(hole);
      // The game draws its own animals until it has heard where the graph's are; those close nothing here.
      const herds = closed.herds?.filter((h) => this.atlas.herds.has(h.id));
      if (herds && (herds.length || !closed.herds!.length)) this.herds = herds;
      if (closed.geysers) {
        const now = new Set(closed.geysers.map((g) => this.vent(g)));
        for (const g of this.erupting.keys()) if (!now.has(g)) this.erupting.delete(g);
        for (const g of now) if (!this.erupting.has(g)) this.erupting.set(g, null);
      }
      // On the green the ball rolls: there is one way, and what it costs depends on the ball and not on the place.
      if (start.kind === 'green') return [];
      const { by, zones } = await this.shut(hole, closed.zones ?? []);
      const at = { from: start.id, cup: cup.id };
      const open = await this.rows<Found>('linesFrom', at);
      const short = await this.rows<Found>('fewest', at);
      const out: PlayLine[] = [];
      const kept: Found[] = [];
      const add = (f: Found, kind: PlayLine['kind'], shut: PlayLine['closedBy'] = null): void => {
        const places = this.places(f);
        const clubs = f.club ? [f.club, ...f.clubs] : f.clubs;
        const line: PlayLine = {
          id: `l${hash(`${hole}|${f.zones.join()}|${kind}`).toString(36)}${shut ? 'x' : ''}`,
          kind,
          name: this.lineName(clubs[0]!, places),
          points: [from, ...places.map((p): XZ => [p.x, p.z])],
          clubs: clubs.slice(0, Math.max(1, places.length)),
          strokes: Math.max(1, places.length),
          expected: f.expected,
          open: !shut,
          closedBy: shut,
        };
        out.push(line);
        kept.push(f);
      };
      for (const [f, kind] of this.choose(open, short[0])) add(f, kind);
      const fresh = open.some((f) => f.been)
        ? open.find((f) => !f.been && f.expected <= open[0]!.expected + 0.8 && this.apart(f, kept))
        : undefined;
      if (fresh && out.length < 4) add(fresh, 'untried');
      // What an ordinary day would offer, if something is in its way now: the best line first, else the safe or the bold one.
      const all = by.size || zones.size ? await this.rows<Found & { by: string[][] }>('linesIfOpen', at) : [];
      for (const [f, kind] of this.choose(all)) {
        const lost = f as (typeof all)[number];
        const what =
          lost.by.length || lost.zones.some((z) => zones.has(z))
            ? this.closerOf(lost.by.flat(), lost.zones, by)
            : null;
        if (!what || (f !== all[0] && !this.apart(f, kept))) continue;
        add(f, kind, what);
        break;
      }
      this.tellApart(out, kept);
      for (const l of out)
        this.lineCause.set(
          l.id,
          l.closedBy
            ? { text: `${l.name} is closed`, ref: l.closedBy.ref }
            : {
                text: `${l.name}: about ${l.expected.toFixed(1)} strokes from here`,
                ref: { label: 'Zone', id: start.id },
              },
        );
      const order: PlayLine['kind'][] = ['safe', 'smart', 'bold', 'untried'];
      return out.sort(
        (a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || Number(b.open) - Number(a.open),
      );
    });
  }

  /** Where a line touches down on its way. */
  private places(f: Found): Zone[] {
    return f.zones.map((z) => this.atlas.zone(z)!).filter((z) => z.kind !== 'cup');
  }
  /** Do these begin with a really different stroke? */
  private apart(f: Found, others: Found[]): boolean {
    const z = this.atlas.zone(f.zones[0]!)!;
    return others.every((o) => {
      const q = this.atlas.zone(o.zones[0]!)!;
      return dist(q.x, q.z, z.x, z.z) > 17 || (o.zones.length !== f.zones.length && f.zones.length < 3);
    });
  }
  /** The sensible, the safe and the bold line among these, best first. The build marks grounds by the first two (tools/graph/zones.mjs, usualLines). */
  private choose(lines: Found[], shortest?: Found): [Found, PlayLine['kind']][] {
    const smart = lines[0];
    if (!smart) return [];
    const out: [Found, PlayLine['kind']][] = [[smart, 'smart']];
    const apart = (f: Found) =>
      this.apart(
        f,
        out.map((o) => o[0]),
      );
    const calm = lines
      .filter((f) => f.expected <= smart.expected + 0.45)
      .reduce((p, f) => (f.risk < p.risk - 0.04 ? f : p), smart);
    if (calm !== smart && apart(calm)) out.push([calm, 'safe']);
    if (
      shortest &&
      shortest.zones.length < smart.zones.length &&
      shortest.expected < smart.expected + 1.2 &&
      apart(shortest)
    )
      out.push([shortest, 'bold']);
    else {
      const first = (f: Found) => this.atlas.zone(f.zones[0]!)!.pin;
      const reach = lines
        .filter((f) => f.expected <= smart.expected + 0.6)
        .reduce((p, f) => (first(f) < first(p) - 12 ? f : p), smart);
      if (reach !== smart && apart(reach)) out.push([reach, 'bold']);
    }
    return out;
  }

  private lineName(first: ClubId, places: Zone[]): string {
    const z = places[0];
    if (!z) return 'Into the hole';
    const club = clubTitle(first);
    if (places.length > 1) return `${club} to ${goal(z.name)}`;
    if (z.kind === 'green' || z.kind === 'fringe') return `${club}, straight at the green`;
    // "just long and left of the green": a line at the green that leaves room on one side.
    const lean = /^just (.+?)( of)? the green$/.exec(z.name)?.[1];
    return lean
      ? `${club} at the green, a touch ${lean.replace('behind', 'long')}`
      : `${club} to ${goal(z.name)}`;
  }
  /** Lines of one name say how far the first stroke goes, or if that is the same, where the second one does. */
  private tellApart(out: PlayLine[], kept: Found[]): void {
    const names = out.map((l) => l.name);
    // Over zero where `l` starts to the right of `o`.
    const turn = (l: PlayLine, o: PlayLine) => {
      const [[x, z], [ax, az], [bx, bz]] = [l.points[0]!, o.points[1]!, l.points[1]!];
      return (ax - x) * (bz - z) - (az - z) * (bx - x);
    };
    out.forEach((l, i) => {
      const same = out.filter((_, k) => names[k] === names[i]);
      if (same.length < 2 || l.points.length < 2) return;
      const long = (o: PlayLine) =>
        farWords(dist(o.points[0]![0], o.points[0]![1], o.points[1]![0], o.points[1]![1]));
      const then = (o: PlayLine) => this.places(kept[out.indexOf(o)]!)[1]?.name;
      const alone = (say: (o: PlayLine) => string | undefined) =>
        same.every((o) => o === l || say(o) !== say(l));
      const next = then(l);
      if (alone(long)) l.name += `, ${long(l)}`;
      else if (next && alone(then)) l.name += `, then ${next}`;
      else {
        // Alike in both: one goes further left. Otherwise there are three, and it takes both to tell them apart.
        const twin = same.find((o) => o !== l && long(o) === long(l) && then(o) === next);
        l.name += twin
          ? `, further ${turn(l, twin) > 0 ? 'right' : 'left'}`
          : `, ${long(l)}${next ? `, then ${next}` : ''}`;
      }
    });
  }

  private closerOf(tags: string[], lineZones: string[], by: Set<string>): { text: string; ref: Ref } | null {
    const vent = tags.find((t) => by.has(t));
    if (vent) {
      const began = this.erupting.get(vent) ?? null;
      return {
        text: `${this.ventName(vent)} is erupting across it`,
        ref:
          began !== null && this.atlas.features.has(vent)
            ? { label: 'Eruption', id: `${this.round?.id}/${vent}/${began}` }
            : { label: 'Feature', id: vent },
      };
    }
    for (const id of lineZones) {
      const z = this.atlas.zone(id);
      const h = z && this.herds.find((q) => dist(z.x, z.z, q.at[0], q.at[1]) < q.radius + q.keep);
      if (h)
        return {
          text: `${cap(h.name)} are ${dist(z.x, z.z, h.at[0], h.at[1]) < h.radius ? 'standing there' : 'too close to it'}`,
          ref: { label: 'Herd', id: h.id },
        };
    }
    return null;
  }

  // Shots and discoveries

  shot(r: ShotRecord): Promise<{ id: string; found: JournalEntry[]; herdsMoved: HerdState[] }> {
    const seq = this.seq();
    const at = this.iso();
    const during = this.round;
    return this.tell({ id: '', found: [], herdsMoved: [] }, async () => {
      const round = during?.id ?? '';
      const k = ++this.strokes;
      const id = `${round}/${r.hole}/${String(k).padStart(2, '0')}`;
      const h = this.atlas.holes.get(r.hole);
      const { result } = r;
      const from = this.atlas.zoneAt(r.hole, r.from[0], r.from[2]);
      const penalty = r.lost?.by ?? result.penalty;
      const rest = r.lost?.drop ?? (penalty ? result.next : result.end);
      const to = result.holed ? this.atlas.cup(r.hole) : this.atlas.zoneAt(r.hole, rest[0], rest[2]);
      if (!h || !from || !to) throw new GraphError(`no zones on ${r.hole}`);
      await this.map(r.hole);

      const pin = h.pins.reduce((p, q) =>
        Math.abs(dist(q[0], q[1], r.from[0], r.from[2]) - r.toPin) <
        Math.abs(dist(p[0], p[1], r.from[0], r.from[2]) - r.toPin)
          ? q
          : p,
      );
      const aim = [r.target[0] - r.from[0], r.target[1] - r.from[2]] as const;
      const aimed = Math.hypot(...aim) || 1;
      const along =
        ((result.end[0] - r.from[0]) * aim[0] + (result.end[2] - r.from[2]) * aim[1]) / aimed - aimed;
      const kind = KIND_OF[r.type] ?? 'full';
      const restSurface = penalty ? Surface.rough : result.endSurface;
      const after = result.holed ? 0 : worth(restSurface, dist(rest[0], rest[2], pin[0], pin[1]));
      const sg = worth(r.lie.surface, Math.max(0.3, r.toPin)) - after - 1 - (penalty ? 1 : 0);
      const book = this.book(r.hole, r.club) * lieOf(r.lie.surface).carry;
      const wind = (r.wind.speed *
        -Math.cos(((r.wind.from - (Math.atan2(aim[0], -aim[1]) * 180) / Math.PI) * Math.PI) / 180)) as number;
      const fair =
        book +
        windCarry(wind, book) +
        fallGain(r.from[1] - result.end[1], h.lands[this.clubIndex(r.club)] ?? 45);
      const ratio =
        kind === 'full' && r.swing.power > 0.85 && fair > 20 && Number.isFinite(result.carry)
          ? Math.min(1.4, Math.max(0.4, result.carry / (fair * Math.min(1.05, r.swing.power))))
          : 1;

      const steps: Step[] = [
        step('shot', {
          round,
          id,
          k,
          hole: r.hole,
          club: r.club,
          from: from.id,
          to: to.id,
          sg,
          carry: Number.isFinite(result.carry) ? result.carry : 0,
          total: result.total,
          side: result.side,
          along,
          ratio,
          p: {
            seq,
            at,
            round,
            hole: r.hole,
            k,
            stroke: r.stroke,
            club: r.club,
            type: r.type,
            kind,
            ground: groundKind(r.lie.surface),
            surface: r.lie.surface,
            surface2: result.endSurface,
            power: Math.round(r.swing.power * 100) / 100,
            toPin: Math.round(r.toPin * 10) / 10,
            holed: result.holed,
            penalty: penalty ?? undefined,
            clock: Math.round(r.clock),
            wind: r.wind.speed,
            windFrom: r.wind.from,
            x: round1(r.from[0]),
            z: round1(r.from[2]),
            ex: round1(rest[0]),
            ez: round1(rest[2]),
          },
        }),
      ];
      const reads: { herd?: string; find?: boolean }[] = [{}];
      const put = (s: Step, r2: { herd?: string; find?: boolean } = {}) => {
        steps.push(s);
        reads.push(r2);
      };

      const met = new Map<string, How>();
      let bump = 0;
      if (r.hole === this.hole)
        for (const q of this.herds) {
          const d = dist(result.end[0], result.end[2], q.at[0], q.at[1]);
          const hit = result.events.some((e) => e.kind === 'herd' && (e.ref === q.id || e.ref === undefined));
          if (!hit && d > q.radius + q.keep) continue;
          const among = hit || d <= q.radius;
          const species = this.atlas.herds.get(q.id)?.species;
          // Animals the graph has never heard of cannot be told about, but the stroke can.
          if (!species) continue;
          const animals = this.atlas.features.get(species)?.as ?? `the ${q.species}`;
          const because = `${id}/d${bump}`;
          met.set(species, 'near');
          put(
            step('disturb', {
              herd: q.id,
              shot: id,
              id: because,
              round,
              seq: seq + bump,
              at,
              text: among
                ? `Your ball landed among ${animals}`
                : `Your ball stopped within ${farWords(q.keep)} of ${animals}`,
            }),
          );
          put(
            step('walkAway', { herd: q.id, because, id: `${id}/m${bump}`, round, seq: seq + bump + 1, at }),
            { herd: q.id },
          );
          bump += 2;
        }
      this.stamp = Math.max(this.stamp, seq + bump);
      const spots = [
        { x: r.from[0], z: r.from[2], surface: r.lie.surface },
        { x: rest[0], z: rest[2], surface: result.endSurface },
      ];
      if (r.hole === this.hole)
        for (const q of this.herds) {
          const species = this.atlas.herds.get(q.id)?.species;
          if (
            species &&
            this.met.all + met.size < PER_HOLE &&
            spots.some((s) => dist(s.x, s.z, q.at[0], q.at[1]) < q.radius + 140)
          )
            met.set(species, 'near');
        }
      const fresh = [...met].filter(([f]) => !this.known.has(f));
      const room = Math.min(2, PER_HOLE - this.met.all) - fresh.length;
      if (room > 0)
        for (const n of this.atlas.notice(
          r.hole,
          spots,
          new Set([...this.known, ...met.keys()]),
          room,
          !this.met.lead && !r.result.holed,
        ))
          fresh.push([n.id, n.how]);
      for (const [f, how] of fresh) {
        this.met.all++;
        if (how === 'looked') this.met.lead = true;
        for (const s of this.findSteps(f, r.hole, how, at, id, round)) put(s, { find: s.q === 'find' });
      }

      const rows = await this.write(steps).catch((e: unknown) => {
        // The stroke counts, whatever else went wrong around it.
        this.note(e);
        return this.write(steps.slice(0, 1));
      });
      if (!rows[0]?.length) throw new GraphError('the shot was not stored');
      const herdsMoved: HerdState[] = [];
      const found: string[] = [];
      rows.forEach((rs, i) => {
        const what = reads[i];
        if (what?.find) found.push(...rs.map((x) => String(x['id'])));
        if (!what?.herd || !rs[0]) return;
        const now = this.herdAt(what.herd, String(rs[0]['ground']), true);
        if (!now) return;
        herdsMoved.push(now);
        this.herds = this.herds.map((q) => (q.id === now.id ? now : q));
      });
      for (const f of found) this.known.add(f);
      if (herdsMoved.length && this.mapped.has(r.hole)) await this.shut(r.hole, []);
      return { id, found: found.length ? await this.entries(found) : [], herdsMoved };
    });
  }

  /** Full carry of a club on this hole from the yardage book, metres. */
  private book(hole: string, club: ClubId): number {
    const h = this.atlas.holes.get(hole);
    return h?.carries[this.clubIndex(club)] ?? 0;
  }
  private clubIndex(club: ClubId): number {
    return this.atlas.content.clubs.findIndex((c) => c.id === club);
  }

  private findSteps(
    id: string,
    hole: string,
    how: How,
    at: string,
    shot: string | null,
    round: string,
  ): Step[] {
    const seq = this.seq();
    const living = ['animal', 'bird', 'fish'].includes(this.atlas.features.get(id)?.kind ?? '');
    const verb = how !== 'looked' ? 'You found ' : living ? 'You noticed signs of ' : 'You noticed ';
    const out = [
      step('find', { ids: [id], hole, how, round, seq, at, verb, event: `f${seq.toString(36)}/` }),
      step('findCause', { seq }),
    ];
    if (shot) out.push(step('findByShot', { seq, shot }));
    return out;
  }

  see(feature: string, hole: string, how: How): Promise<JournalEntry[]> {
    const during = this.round;
    const at = this.iso();
    return this.tell([], async () => {
      const id = this.vent(feature);
      if (this.known.has(id) || !this.atlas.features.has(id)) return [];
      const rows = await this.write(this.findSteps(id, hole, how, at, null, during?.id ?? ''));
      if (!rows[0]?.length) return [];
      this.known.add(id);
      return this.entries([id]);
    });
  }

  sights(hole: string): Promise<Sight[]> {
    if (!this.atlas) return Promise.resolve([]);
    const out: Sight[] = [];
    for (const f of this.atlas.features.values()) {
      const s = f.seen.find((q) => q.hole === hole);
      if (!s) continue;
      const how: How = f.geyser ? 'eruption' : s.at ? 'near' : f.on ? 'ball' : 'looked';
      out.push({
        id: f.id,
        name: f.name,
        kind: f.kind,
        at: s.at ?? null,
        r: s.r ?? 30,
        how,
        found: this.known.has(f.id),
      });
    }
    return Promise.resolve(out);
  }

  // Journal

  /** Fails when the question does: an empty answer would tell the player that nothing was ever found. */
  journal(): Promise<JournalEntry[]> {
    if (!this.ready) return Promise.resolve([]);
    return this.serial(() => this.entries(null)).catch((e: unknown) => {
      this.note(e);
      throw e;
    });
  }

  /** A text about the park as this player reads it: with metres for those who have chosen them. */
  private said(text: string): string {
    return (inMetres() && this.atlas.metric.get(text)) || text;
  }

  /** A link as the journal words it, seen from the end that is known. */
  private linkText(l: LinkRow, known: string): { rel: string; clue: string } {
    const k = this.atlas.content.kinds[l.type]!;
    const out = l.from === known;
    const a = this.atlas.features.get(known)!;
    const kind = this.atlas.features.get(out ? l.to : l.from)!.kind;
    const what = SOMETHING[kind] ?? 'something else to see';
    const text = (out ? k.clue : k.clueBack)
      .replace('{a}', a.as ?? a.name)
      .replace('{k}', kind === a.kind ? what.replace(/^an? /, 'another ') : what);
    return { rel: out ? k.rel : k.back, clue: cap(text) };
  }

  /** Found things and the clues they give. `only` limits the answer to some of the found ones. */
  private async entries(only: string[] | null): Promise<JournalEntry[]> {
    const found = new Map(
      (await this.rows<{ id: string; at: string; hole: string }>('found')).map((r) => [r.id, r]),
    );
    const lead = await this.rows<{
      id: string;
      leads: number;
      via: { from: string; type: string; out: boolean }[];
    }>('frontier');
    const open = new Set(lead.map((l) => l.id));
    // Where to look: here if it is here, else the first place it is known from.
    const blank = (
      f: FeatureRow,
    ): Omit<JournalEntry, 'state' | 'clue' | 'text' | 'source' | 'links' | 'foundAt'> => {
      const s = f.seen.find((q) => q.hole === this.hole) ?? f.seen[0];
      return {
        id: f.id,
        name: f.name,
        kind: f.kind,
        hole: s?.hole ?? null,
        lonlat: f.lonlat ?? null,
        at: s?.at ?? null,
      };
    };
    const out: JournalEntry[] = [];
    for (const [id, r] of found) {
      const f = this.atlas.features.get(id);
      if (!f || (only && !only.includes(id))) continue;
      const said = new Set<string>();
      const links = this.atlas.links.get(id)!.flatMap((l) => {
        const to = l.from === id ? l.to : l.from;
        const known = found.has(to);
        if (!known && !open.has(to)) return [];
        const w = this.linkText(l, id);
        const again = said.has(w.clue);
        if (!known) said.add(w.clue);
        return [
          {
            to,
            rel: w.rel,
            text: known ? this.said(l.text) : again ? this.atlas.features.get(to)!.hint : w.clue,
            kind: l.source === 'game' ? ('game' as const) : ('science' as const),
          },
        ];
      });
      out.push({
        ...blank(f),
        hole: r.hole || (f.seen[0]?.hole ?? null),
        state: 'found',
        clue: null,
        text: this.said(f.text),
        source: { title: f.source[0], url: f.source[1] },
        links,
        foundAt: r.at,
      });
    }
    if (only) return only.flatMap((id) => out.find((e) => e.id === id) ?? []);

    const clue = (f: FeatureRow, text: string, links: JournalEntry['links']): JournalEntry => ({
      ...blank(f),
      state: 'clue',
      clue: `${text} ${text === f.starter ? '' : f.hint}`.trim(),
      text: null,
      source: null,
      links,
      foundAt: null,
    });
    // One sentence often fits several things. The first has it, the others go by their own hint.
    const said = new Set<string>();
    for (const l of lead) {
      const f = this.atlas.features.get(l.id);
      if (!f) continue;
      const links = l.via.flatMap((v) => {
        const row = this.atlas.content.links.find(
          (q) =>
            q.type === v.type &&
            (v.out ? q.from === v.from && q.to === l.id : q.to === v.from && q.from === l.id),
        );
        if (!row) return [];
        const w = this.linkText(row, v.from);
        return [
          {
            to: v.from,
            rel: w.rel,
            text: w.clue,
            kind: row.source === 'game' ? ('game' as const) : ('science' as const),
          },
        ];
      });
      if (!links[0]) continue;
      const text = links.find((k) => !said.has(k.text))?.text ?? '';
      said.add(text);
      out.push(clue(f, text, links));
    }
    for (const r of await this.rows<{ id: string }>('starters')) {
      const f = this.atlas.features.get(r.id);
      if (f && !open.has(r.id)) out.push(clue(f, f.starter ?? '', []));
    }
    return out;
  }

  // Caddie

  advise(q: {
    hole: string;
    at: V3;
    surface: SurfaceId;
    toPin: number;
    wind: { speed: number; from: number };
    lie: { surface: SurfaceId };
  }): Promise<Advice | null> {
    return this.ask(null, async () => {
      const zone = this.atlas.zoneAt(q.hole, q.at[0], q.at[2]);
      const cup = this.atlas.cup(q.hole);
      const h = this.atlas.holes.get(q.hole);
      if (!zone || !cup || !h) return null;
      await this.map(q.hole);
      const pin = h.pins.reduce((p, r) =>
        Math.abs(dist(r[0], r[1], q.at[0], q.at[2]) - q.toPin) <
        Math.abs(dist(p[0], p[1], q.at[0], q.at[2]) - q.toPin)
          ? r
          : p,
      );
      if (groundKind(q.surface) === 'green') return this.advisePutt(q.toPin, pin, zone.id);

      const ground = groundKind(q.surface);
      const like = await this.rows<ClubPast>('shotsLike', { ground });
      const old = new Map(
        (await this.rows<{ club: string; n: number; ratio: number }>('tallies', { ground })).map((t) => [
          t.club,
          t,
        ]),
      );
      const here = new Map(
        (await this.rows<ClubPast>('shotsHere', { zone: zone.id, ground })).map((r) => [r.club, r]),
      );
      const past = new Map(like.map((r) => [r.club, r]));

      const lines = await this.rows<{ club: ClubId; expected: number; zones: string[]; risk: number }>(
        'linesFrom',
        { from: zone.id, cup: cup.id },
      );
      const plan = lines[0] && this.atlas.zone(lines[0].zones[0]!);
      const green =
        !plan || plan.kind === 'green' || plan.kind === 'fringe' || dist(plan.x, plan.z, pin[0], pin[1]) < 14;
      const target: XZ = green ? [pin[0], pin[1]] : [plan.x, plan.z];
      const rise = (green ? cup.y : plan.y) - q.at[1];
      const flat = dist(target[0], target[1], q.at[0], q.at[2]);
      if (flat < 1) return null;
      const line = (Math.atan2(target[0] - q.at[0], -(target[1] - q.at[2])) * 180) / Math.PI;
      const tail = -q.wind.speed * Math.cos(((q.wind.from - line) * Math.PI) / 180);
      const usable = this.reaches(q.hole, q.surface, past, old).filter((c) => canHit(c.id, q.surface));
      /** The shortest club that gets there, as an index into `usable`. */
      const fit = (own: boolean): number => {
        for (let i = usable.length - 1; i > 0; i--)
          if (
            (own ? usable[i]!.own : usable[i]!.book) +
              fallGain(-rise, usable[i]!.land) +
              (own ? windCarry(tail, flat) : 0) >=
            flat * 0.985
          )
            return i;
        return 0;
      };
      // The line was worked out in still air for the reference player. Wind and your own shots move its club up or down;
      // at the flag, where the pin decides the number, the distance alone does.
      const lined = lines[0] && !green ? usable.findIndex((c) => c.id === lines[0]!.club) : -1;
      const at =
        lined < 0 ? fit(true) : Math.min(usable.length - 1, Math.max(0, lined + fit(true) - fit(false)));
      const shortest = usable[at]!;
      let pick = shortest;
      let turn: 'short' | 'long' | null = null;
      // From this very place the club has let you down before: one more, or one less.
      const before = here.get(pick.id);
      let missed: PastShot[] = [];
      if (before && before.n >= ENOUGH && before.sg < -0.12) {
        // Counted in the same strokes that are shown, and only when it is the rule and not one bad swing.
        const most = (f: (x: PastShot) => boolean) => (
          (missed = before.shots.filter(f)),
          missed.length * 2 > before.shots.length
        );
        if (usable[at - 1] && most((x) => x.along < -0.05 * flat)) [pick, turn] = [usable[at - 1]!, 'short'];
        else if (usable[at + 1] && most((x) => x.along > 0.06 * flat))
          [pick, turn] = [usable[at + 1]!, 'long'];
      }
      // What the number on the card should be: up is longer, a helping wind is shorter.
      const plays = Math.max(flat * 0.4, flat - fallGain(-rise, pick.land) - windCarry(tail, flat));

      const full = plays / pick.own > 0.8;
      const type: ShotType = full
        ? 'full'
        : ground === 'sand' && plays < 45
          ? 'splash'
          : plays < 22 && (ground === 'fairway' || ground === 'firstCut')
            ? 'chip'
            : 'pitch';
      const told = (id: ClubId) => {
        const evidence =
          (here.get(id)?.n ?? 0) >= ENOUGH
            ? here.get(id)!
            : (past.get(id)?.n ?? 0) >= ENOUGH
              ? past.get(id)!
              : null;
        if (!evidence) return null;
        const { shots } = evidence;
        const carry = shots.reduce((s, x) => s + x.carry, 0) / shots.length;
        const lean = leaning(shots.reduce((s, x) => s + x.side, 0) / shots.length, carry);
        const from = evidence === here.get(id) ? 'from here' : FROM_GROUND[ground];
        return {
          evidence,
          shots,
          lean,
          words: `Your last ${count(shots.length)} ${from} flew ${far(carry)}${lean ? `, ${lean}` : ''}.`,
        };
      };
      const known = full ? told(pick.id) : null;
      const words: string[] = [];
      const club = clubTitle(pick.id);
      const delta = plays - flat;
      const calls = Math.abs(delta) > 4.5 ? `, playing ${far(plays)}` : '';
      const where = green ? 'to the flag' : `to ${goal(plan.name)}`;
      words.push(
        full
          ? `${club}. ${farWords(flat)} ${where}${calls}.`
          : `${type === 'splash' ? `${club}, out of the sand` : `${club}, ${plays < 25 ? 'just a touch' : 'part of a swing'}`}. ${farWords(flat)} ${where}.`,
      );
      let shots: PastShot[] = [];
      if (turn) {
        shots = missed;
        const all = before!.shots.length;
        const what = `Your last ${count(all)} ${clubName(shortest.id)}s from here`;
        const how = turn === 'short' ? 'came up short' : 'went long';
        words.push(
          missed.length === all ? `${what} all ${how}.` : `${what}: ${count(missed.length)} ${how}.`,
        );
      } else if (known) {
        const { evidence, lean } = known;
        shots = known.shots;
        words.push(known.words);
        // Aim off by half of a habit: all of it would teach the caddie's mistake back to the player.
        if (lean) {
          const off = (-evidence.side / 2) * Math.min(1, evidence.n / 8);
          const rad = (line * Math.PI) / 180;
          target[0] += Math.cos(rad) * off;
          target[1] += Math.sin(rad) * off;
        }
      } else if (lines[0] && !green && lines[0].risk > 0.4)
        words.push('There is trouble on both sides. Commit to it.');
      const text = words.join(' ');
      const id = `a${this.seq().toString(36)}`;
      // The game may find that it takes another club today: then what counts is what the player did with that one.
      const others = new Map<string, PastShot[]>();
      const memory: Advice['memory'] = {};
      for (const c of full ? usable : []) {
        const m = c.id === pick.id ? null : told(c.id);
        if (m) (others.set(c.id, m.shots), (memory[c.id] = m.words));
      }
      this.adviceCause.set(id, {
        line: text,
        shots,
        others,
        zone: this.atlas.zoneAt(q.hole, target[0], target[1])?.id,
      });
      if (this.adviceCause.size > 40) this.adviceCause.delete(this.adviceCause.keys().next().value!);
      return {
        club: pick.id,
        type,
        target,
        line: text,
        evidence: shots.map((s) => ({
          shot: s.id,
          round: s.round,
          club: turn ? shortest.id : pick.id,
          carry: s.carry,
          side: s.side,
          surface: s.surface,
          when: when(s.at, this.now()),
        })),
        memory,
        ref: { label: 'Advice', id },
      };
    });
  }

  amend(ref: Ref, line: string, other: ClubId | null): void {
    const c = this.adviceCause.get(ref.id);
    if (c)
      this.adviceCause.set(ref.id, { ...c, line, shots: other ? (c.others?.get(other) ?? []) : c.shots });
  }

  /** How far each club goes for this player from this ground: the book, bent toward their own shots as these add up. */
  private reaches(
    hole: string,
    surface: SurfaceId,
    past: Map<string, ClubPast>,
    old: Map<string, { n: number; ratio: number }>,
  ): { id: ClubId; book: number; own: number; land: number }[] {
    const h = this.atlas.holes.get(hole)!;
    const lie = lieOf(surface).carry;
    return this.atlas.content.clubs.map((c, i) => {
      const p = past.get(c.id);
      const t = old.get(c.id);
      const n = (p?.n ?? 0) + (t?.n ?? 0);
      const own = n ? ((p ? p.n * p.ratio : 0) + (t ? num(t.ratio) : 0)) / n : 1;
      const ratio = (n * own + PRIOR) / (n + PRIOR);
      const carry = h.carries[i]! * lie;
      return { id: c.id, book: carry + h.runs[i]!, own: carry * ratio + h.runs[i]!, land: h.lands[i]! };
    });
  }

  private async advisePutt(toPin: number, pin: XZ, zone: string): Promise<Advice> {
    const r = (
      await this.rows<{ n: number; along: number; made: number; shots: PastShot[] }>('puttsLike', {
        lo: toPin * 0.65,
        hi: toPin * 1.45,
      })
    )[0];
    let line = `${puttWords(toPin)}.`;
    let shots: PastShot[] = [];
    if (r && r.n >= ENOUGH) {
      shots = r.shots;
      const miss = r.along;
      const holed = Math.round(r.made * r.n);
      // One bad putt among good ones is no reason to speak of all of them as short.
      line +=
        Math.abs(miss) > Math.max(0.25, toPin * 0.08) && holed * 2 < r.n
          ? ` Your last ${count(r.n)} from about here finished ${puttWords(Math.abs(miss))} ${miss < 0 ? 'short' : 'past'}.`
          : holed
            ? ` You holed ${holed === r.n ? '' : `${count(holed)} of `}your last ${count(r.n)} from about here.`
            : ' Your pace from here has been good.';
    }
    const id = `a${this.seq().toString(36)}`;
    this.adviceCause.set(id, { line, shots, zone });
    return {
      club: 'pt',
      type: 'putt',
      target: [pin[0], pin[1]],
      line,
      evidence: shots.map((s) => ({
        shot: s.id,
        round: s.round,
        club: 'pt',
        carry: s.carry,
        side: s.side,
        surface: s.surface,
        when: when(s.at, this.now()),
      })),
      ref: { label: 'Advice', id },
    };
  }

  // Why?

  why(ref: Ref): Promise<CausalStep[]> {
    return this.ask([], () => this.trace(ref, 0));
  }

  private async trace(ref: Ref, depth: number): Promise<CausalStep[]> {
    if (depth > 3) return [];
    switch (ref.label) {
      case 'Line': {
        const c = this.lineCause.get(ref.id);
        if (!c) return [];
        const rest = c.ref.label === 'Zone' ? [] : await this.trace(c.ref, depth + 1);
        return [{ text: c.text, ref, rel: rest.length ? 'because' : null }, ...rest];
      }
      case 'Advice': {
        const c = this.adviceCause.get(ref.id);
        if (!c) return [];
        const shots = c.shots.length
          ? await this.rows<{ p: Row }>('shotById', { ids: c.shots.map((s) => s.id) })
          : [];
        const steps = shots.map((s): CausalStep => ({
          text: this.shotText(s.p),
          ref: { label: 'Shot', id: String(s.p['id']) },
          rel: 'and',
        }));
        if (!steps.length)
          steps.push({
            text: 'The yardage book: how far each club flies in this air, and what each place is worth. You have not hit enough shots from here for more',
            ref,
            rel: null,
          });
        steps.at(-1)!.rel = null;
        return [{ text: c.line.replace(/\.$/, ''), ref, rel: 'because' }, ...steps];
      }
      case 'Shot': {
        const s = (await this.rows<{ p: Row }>('shotById', { ids: [ref.id] }))[0];
        return s ? [{ text: this.shotText(s.p), ref, rel: null }] : [];
      }
      case 'Eruption': {
        const chain = this.steps((await this.rows('whyEruption', { id: ref.id }))[0]);
        const id = ref.id.split('/')[1] ?? '';
        return this.join(
          chain,
          await this.behind(id, new Set(chain.map((s) => s.ref.id.split('/')[1] ?? ''))),
        );
      }
      case 'Entry':
        return this.found(ref.id);
      case 'Feature': {
        // Of a geyser people ask why it runs when it does; of anything else, how they came to know it.
        const id = this.vent(ref.id);
        const f = this.atlas.features.get(id);
        const rest = await this.behind(id, new Set());
        if (!rest.length) return this.found(ref.id);
        if (!f) return this.join([{ text: `${this.ventName(id)} erupts`, ref, rel: null }], rest);
        const text = f.geyser ? `${f.name}. ${f.geyser.note}`.replace(/\.$/, '') : f.name;
        return this.join(
          [{ text, ref, rel: null, ...(f.geyser && { source: { title: f.source[0], url: f.source[1] } }) }],
          rest,
        );
      }
      case 'Herd': {
        const h = (
          await this.rows<{ name: string; ground: string; chased: boolean; reason: string | null }>(
            'whyHere',
            { id: ref.id },
          )
        )[0];
        if (!h) return [];
        if (h.chased) return this.steps((await this.rows('why', { id: ref.id }))[0]);
        const why = h.reason ? await this.reasons(h.reason) : [];
        return why.length
          ? this.join([{ text: `${cap(h.name)} are ${standing(h.ground)}`, ref, rel: null }], why)
          : [];
      }
      case 'Reason':
        return this.join([], await this.reasons(ref.id));
      default:
        return [];
    }
  }

  /** How something came into the journal. */
  private async found(id: string): Promise<CausalStep[]> {
    return this.steps(
      (
        await this.db.query({
          q: 'why',
          cypher: Q.why.replace(':Herd', ':Feature'),
          params: { id: this.vent(id) },
        })
      )[0],
    );
  }
  /** `how` tells how each step hangs together with what stands before it. */
  private join(head: CausalStep[], rest: Behind[]): CausalStep[] {
    const all = [...head.map((step) => ({ how: null, step })), ...rest];
    return all.map(({ step }, i) => ({
      ...step,
      rel: i + 1 < head.length ? step.rel : (all[i + 1]?.how ?? null),
    }));
  }

  /** What stands behind an eruption: the neighbours a vent is joined to, then what the park says about it. */
  private async behind(id: string, skip: Set<string>): Promise<Behind[]> {
    const own =
      (await this.rows<{ reason: string }>('whyGeyser', { id }))[0]?.reason ??
      this.atlas.content.holes.flatMap((h) => h.vents).find((v) => v[0] === id)?.[2];
    const near = await this.plumbing(id, skip);
    // What the neighbours do and what the vent does by itself are two things, not one behind the other.
    return [
      ...near,
      ...(own ? await this.reasons(own) : []).map((r, i) => (near.length && !i ? { ...r, how: 'and' } : r)),
    ];
  }

  private async reasons(id: string): Promise<Behind[]> {
    const chain = (await this.rows<{ chain: Row[] }>('reasons', { id }))[0]?.chain ?? [];
    return chain.map((p) => ({
      how: 'because',
      step: {
        text: this.said(String(p['text'])).replace(/\.$/, ''),
        ref: { label: 'Reason', id: String(p['id']) },
        rel: null,
        source: { title: String(p['sourceTitle']), url: String(p['source']) },
      },
    }));
  }

  private async plumbing(id: string, skip: Set<string>): Promise<Behind[]> {
    const rows = await this.rows<{
      id: string;
      name: string;
      type: string;
      out: boolean;
      text: string;
      url: string | null;
    }>('whyVent', { id });
    return rows
      .filter((r) => !skip.has(r.id))
      .slice(0, 2)
      .map((r) => {
        const k = this.atlas.content.kinds[r.type]!;
        const said = this.said(r.text);
        const title = this.atlas.content.links.find((l) => l.url === r.url)?.title;
        return {
          how: r.out ? k.rel : k.back,
          step: {
            text: (said.startsWith(r.name) ? said : `${r.name}. ${said}`).replace(/\.$/, ''),
            ref: { label: 'Feature', id: r.id },
            rel: null,
            ...(r.url && title && { source: { title, url: r.url } }),
          },
        };
      });
  }

  /** A causal path as sentences. */
  private steps(row: Row | undefined): CausalStep[] {
    if (!row) return [];
    const chain = row['chain'] as { label: Ref['label'] | 'Event'; p: Row }[];
    const rels = row['rels'] as { rel?: string; type?: string; out?: boolean }[];
    return chain.map((n, i): CausalStep => {
      const r = rels[i];
      const next = chain[i + 1];
      const label: Ref['label'] =
        n.label === 'Event' ? (n.p['kind'] === 'found' ? 'Entry' : 'Herd') : n.label;
      const rel =
        !r || !next
          ? null
          : r.rel === 'clue'
            ? this.cluePhrase(r.type ?? '', r.out === true)
            : (r.rel ?? 'because');
      const text =
        n.label === 'Shot'
          ? this.shotText(n.p)
          : n.label === 'Event' && n.p['kind'] === 'found'
            ? `${String(n.p['text'])} ${when(String(n.p['at']), this.now())}`
            : cap(String(n.p['text'] ?? n.p['name'] ?? ''));
      return { text, ref: { label, id: n.label === 'Event' ? this.about(n.p) : String(n.p['id']) }, rel };
    });
  }
  /** What an event happened to. */
  private about(p: Row): string {
    const id = String(p['id']);
    return p['kind'] === 'found' ? id.slice(id.indexOf('/') + 1) : String(p['herd'] ?? id);
  }
  /** `out`: the link runs from the thing known first to the new one. */
  private cluePhrase(type: string, out: boolean): string {
    const k = this.atlas.content.kinds[type];
    return k ? `it ${out ? k.back : k.rel}` : 'after a clue from';
  }

  private shotText(p: Row): string {
    const hole = this.atlas.holes.get(String(p['hole']))?.name ?? String(p['hole']);
    const club = clubName(p['club'] as ClubId);
    const day = when(String(p['at']), this.now());
    if (p['kind'] === 'putt')
      return `Your putt from ${puttWords(num(p['toPin']))} on ${hole}, ${day}, ${p['holed'] ? 'went in' : `finished ${puttWords(Math.abs(num(p['along'])))} ${num(p['along']) < 0 ? 'short' : 'past'}`}`;
    const lean = leaning(num(p['side']), num(p['carry']));
    return `Your ${club} on ${hole}, ${day}: ${farWords(num(p['carry']))}${lean ? `, ${lean}` : ''}, ${p['holed'] ? 'and in' : `${p['penalty'] === 'edge' ? '' : 'to rest '}${ended(p['surface2'] as SurfaceId, p['penalty'])}`}`;
  }

  // Results

  finishHole(hole: string, strokes: number, putts: number): Promise<void> {
    const during = this.round;
    return this.tell(undefined, async () => {
      if (!during || !this.atlas.holes.has(hole)) return;
      const round = during.id;
      await this.write([step('card', { round, hole, id: `${round}/${hole}`, strokes, putts })]);
      await this.keep(false);
    });
  }

  /** The page is going away or into the background. */
  rest(): Promise<void> {
    return this.ask(undefined, async () => void (await this.db.query(step('checkpoint'))));
  }

  /**
   * Make the store cheap to reopen, and put a copy of the save beside it: after every hole where the copy is all
   * there is, after every round where it is the spare.
   */
  private async keep(spare = true): Promise<void> {
    // In memory, too: the log of changes grows there just the same.
    await this.db.query(step('checkpoint'));
    if (this.tab !== 'mine' || (this.storage === 'opfs' && !spare)) return;
    this.last = JSON.stringify(await writeSave(this.db, this.atlas.content.version, this.iso()));
    this.since = [];
    if (this.full || (await this.o.store.write(this.last)) || this.storage !== 'idb') return;
    this.storage = 'memory';
    this.full = true;
    this.o.onChange?.();
  }

  finishRound(): Promise<Recap | null> {
    const during = this.round;
    if (!during) return Promise.resolve(null);
    const seq = this.seq();
    const at = this.iso();
    return this.tell(null, async () => {
      const round = during.id;
      // Animals first: where they are next time belongs in the story.
      const upset = await this.rows<{ herd: string }>('disturbedIn', { round });
      if (upset.length)
        await this.write(
          upset.map((u, i) =>
            step('moveOn', { herd: u.herd, round, id: `${round}/on${i}`, seq: seq + i, at }),
          ),
        );
      this.stamp = Math.max(this.stamp, seq + upset.length);
      const recap = await this.recap(round);
      await this.write([step('dropEruptions', { keep: round })]);
      await this.prune(round);
      await this.keep();
      if (this.round === during) this.round = null;
      this.o.onWorthKeeping?.();
      return recap;
    });
  }

  private async recap(round: string): Promise<Recap | null> {
    const one = async (q: string, cypher: string): Promise<Row[]> =>
      this.db.query({ q, cypher, params: { round } });
    const firsts = await one('firsts', FIRSTS);
    if (!firsts.length) {
      await this.write([step('endRound', { round, told: [] })]);
      return null;
    }
    const told = (await one('told', TOLD)).flatMap((r) => r['told'] as string[]);
    const now = this.now();
    const lines: Recap['lines'] = [];
    const used: string[] = [];

    const d = (await one('decider', DECIDER))[0];
    // A hole in one has a sentence of its own.
    if (
      d &&
      Math.abs(num((d['p'] as Row)['sg'])) >= 0.25 &&
      !((d['p'] as Row)['holed'] && (d['p'] as Row)['k'] === 1)
    ) {
      const p = d['p'] as Row;
      const good = num(p['sg']) > 0;
      const what =
        p['kind'] === 'putt'
          ? `the putt from ${puttWords(num(p['toPin']))}`
          : `the ${clubName(p['club'] as ClubId)}`;
      lines.push({
        text: `It turned on ${what} on ${String(d['hole'])}. ${p['holed'] ? 'It went in' : `It ${p['penalty'] === 'edge' ? 'went' : 'finished'} ${ended(p['surface2'] as SurfaceId, p['penalty'])}`}, worth ${strokeWords(Math.abs(num(p['sg'])))} ${good ? 'to you' : 'against you'}.`,
        ref: { label: 'Shot', id: String(p['id']) },
      });
    }
    for (const p of PATTERNS) {
      if (lines.length >= 3) break;
      if (told.includes(p.id)) continue;
      const row = (await one(`sift ${p.id}`, p.cypher))[0];
      if (!row) continue;
      const line = p.say(row, now);
      if (lines.some((l) => l.ref && l.ref.id === line.ref?.id)) continue;
      lines.push(line);
      used.push(p.id);
    }

    const total = (await this.write([step('endRound', { round, told: used })]))[0]![0]!;
    const cards = num(total['cards']);
    const before = (await one('before', BEFORE))[0];
    const news: string[] = [];
    if (num(before?.['rounds']) === 0) news.push('Your first round');
    for (const f of firsts) {
      const s = num(f['strokes']);
      const par = num(f['par']);
      if (
        num(before?.['rounds']) > 0 &&
        s < par &&
        num(before?.['best']) >= 0 &&
        !news.some((n) => n.startsWith('Your first hole under'))
      )
        news.push(`Your first hole under par: ${scoreName(s, par)} on ${String(f['hole'])}`);
      else if (num(f['played']) > 0 && s < num(f['best']))
        news.push(`Your best on ${String(f['hole'])}: ${s}`);
    }
    const drive = (await one('longest', LONGEST))[0];
    if (num(drive?.['now']) > num(drive?.['before']) && num(drive?.['before']) > 0)
      news.push(`Your longest drive to finish on a fairway: ${farWords(num(drive?.['now']))}`);

    const found = (await one('foundIn', FOUND_IN)).map((r) => String(r['name']));
    const b = (await one('bestStroke', BEST_STROKE))[0];
    const bp = b?.['p'] as Row | undefined;
    const holes = cards === 1 ? String(firsts[0]!['hole']) : `${count(cards)} holes`;
    return {
      title: `${cap(toParWords(num(total['toPar'])))} ${cards === 1 ? 'on' : 'through'} ${holes}`,
      lines,
      firsts: news.slice(0, 3),
      found,
      best: bp ? { hole: String(bp['hole']), stroke: num(bp['stroke']), text: this.shotText(bp) } : null,
    };
  }

  /** Keep the newest shots one by one and older rounds as averages, so the save never outgrows a phone. */
  private async prune(keep: string): Promise<void> {
    const n = (await this.rows<{ n: number }>('shotCount'))[0]?.n ?? 0;
    if (n <= MAX_SHOTS) return;
    let over = n - MAX_SHOTS;
    const rounds: string[] = [];
    for (const r of await this.rows<{ id: string; n: number }>('oldRounds', { keep })) {
      if (over <= 0) break;
      if (!r.n) continue;
      rounds.push(r.id);
      over -= r.n;
    }
    if (rounds.length)
      await this.write([
        step('fold', { rounds }),
        step('foldLongest', { rounds }),
        step('dropWalks', { rounds }),
        step('dropShots', { rounds }),
      ]);
  }

  roads(from: string): Promise<Way[]> {
    return this.ask([], async () =>
      (await this.rows<Way>('roads', { from })).map((r) => ({
        ...r,
        miles: Math.round(r.miles * 10) / 10,
      })),
    );
  }

  best(hole: string): Promise<{ strokes: number; round: string } | null> {
    return this.ask(
      null,
      async () => (await this.rows<{ strokes: number; round: string }>('best', { hole }))[0] ?? null,
    );
  }

  // The lens

  neighbourhood(ref: Ref, hops = 1): Promise<GraphSlice> {
    return this.ask({ nodes: [], edges: [] }, async () => {
      // A line and an advice are not kept: what they rest on is.
      const advice = ref.label === 'Advice' ? this.adviceCause.get(ref.id) : undefined;
      const roots: [string, string][] =
        ref.label === 'Line'
          ? [this.lineCause.get(ref.id)?.ref].flatMap((r) => (r ? [[r.label, r.id]] : []))
          : ref.label === 'Advice'
            ? [
                ...(advice?.zone ? [['Zone', advice.zone] as [string, string]] : []),
                ...(advice?.shots ?? []).map((s): [string, string] => ['Shot', s.id]),
              ]
            : [
                ref.label === 'Entry' || ref.label === 'Feature'
                  ? ['Feature', this.vent(ref.id)]
                  : [ref.label, ref.id],
              ];
      const at = (l: string, cypher: string) => cypher.replace(':Herd {', `:${l} {`);
      const nodes = new Map<string, GraphSlice['nodes'][number]>();
      const edges = new Map<string, GraphSlice['edges'][number]>();
      const key = (l: string, i: string) => `${l}:${i}`;
      const add = (l: string, p: Row) => {
        const k = key(l, String(p['id']));
        if (!nodes.has(k)) nodes.set(k, { id: k, label: l, name: this.nodeName(l, p), props: p });
        return k;
      };
      let edge: [string, string][] = [];
      for (const [label, id] of roots) {
        const root = (LABELS as readonly string[]).includes(label)
          ? (await this.db.query<{ p: Row }>({ q: 'node', cypher: at(label, Q.node), params: { id } }))[0]
          : undefined;
        if (!root) continue;
        edge.push([label, id]);
        add(label, root.p);
      }
      for (let hop = 0; hop < Math.min(3, Math.max(1, hops)); hop++) {
        const next: [string, string][] = [];
        for (const [l, i] of edge.slice(0, 8)) {
          const from = key(l, i);
          for (const r of await this.db.query<{ out: boolean; type: string; rp: Row; label: string; p: Row }>(
            { q: 'around', cypher: at(l, Q.around), params: { id: i } },
          )) {
            const seen = nodes.has(key(r.label, String(r.p['id'])));
            if (!seen && nodes.size >= 90) continue;
            const to = add(r.label, r.p);
            const [a, b] = r.out ? [from, to] : [to, from];
            edges.set(`${a}|${r.type}|${b}`, { from: a, to: b, type: r.type, props: r.rp });
            if (!seen) next.push([r.label, String(r.p['id'])]);
          }
        }
        edge = next;
      }
      return { nodes: [...nodes.values()], edges: [...edges.values()] };
    });
  }

  private nodeName(label: string, p: Row): string {
    if (label === 'Shot') return `${clubName(p['club'] as ClubId)}, stroke ${String(p['stroke'])}`;
    if (label === 'Round') return `Round ${when(String(p['at']), this.now())}`;
    if (label === 'Card')
      return `${String(p['strokes'])} on ${this.atlas.holes.get(String(p['hole']))?.name ?? String(p['hole'])}`;
    if (label === 'Player') return 'You';
    return String(p['name'] ?? p['text'] ?? p['id']);
  }

  async cypher(q: string): Promise<{ columns: string[]; rows: Row[]; error: string | null; ms: number }> {
    if (!this.ready) return { columns: [], rows: [], error: 'The graph has not loaded.', ms: 0 };
    try {
      const { env, ms }: { env: Envelope<Row>; ms: number } = await this.serial(() =>
        this.db.ask({ q: 'lens', cypher: q }),
      );
      return { columns: env.columns ?? [], rows: (env.rows ?? []).slice(0, 300), error: env.error, ms };
    } catch (e) {
      return { columns: [], rows: [], error: e instanceof Error ? e.message : String(e), ms: 0 };
    }
  }

  // Saves

  exportSave(): Promise<string> {
    return this.ask('', async () =>
      JSON.stringify(await writeSave(this.db, this.atlas.content.version, this.iso())),
    );
  }

  importSave(json: string): Promise<boolean> {
    const save: Save | null = parseSave(json);
    if (!save) return Promise.resolve(false);
    return this.ask(false, async () => {
      await this.replace(save);
      return true;
    });
  }

  reset(): Promise<boolean> {
    if (this.tab !== 'mine') return Promise.resolve(false);
    return this.ask(false, async () => {
      await this.o.store.clear();
      if (this.full) {
        this.full = false;
        this.last = null;
        this.since = [];
        await this.db.forget?.();
        this.o.onChange?.();
      }
      await this.replace(null);
      return true;
    });
  }

  private async replace(save: Save | null): Promise<void> {
    // Checked against the engine before anything is thrown away: the whole exchange is one transaction.
    if (save) saveSteps(save, this.atlas);
    await rebuild(this.db, this.atlas, save);
    this.mapped.clear();
    this.closed.clear();
    this.round = null;
    this.herds = [];
    await this.recall(this.db);
    await this.keep();
  }

  close(): Promise<void> {
    this.ready = false;
    return this.conn ? this.conn.close() : Promise.resolve();
  }
}

const round1 = (v: number): number => Math.round(v * 10) / 10;

/** What the journal calls a thing it does not name yet. */
const SOMETHING: Partial<Record<FeatureRow['kind'], string>> = {
  geyser: 'a geyser',
  spring: 'a hot spring',
  terrace: 'a terrace of new stone',
  fumarole: 'a vent that roars',
  waterfall: 'a waterfall',
  river: 'a river',
  lake: 'a lake',
  canyon: 'a canyon',
  mountain: 'a mountain',
  rock: 'a stone with a story',
  animal: 'an animal to look out for',
  bird: 'a bird to listen for',
  plant: 'something growing',
  building: 'a building with a history',
};
