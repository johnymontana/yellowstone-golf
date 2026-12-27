/**
 * The game: one round on real ground, from the title to the recap. It owns the loop and the rules'
 * order of events; drawing, ball flight, memory and sound are other modules' work, asked through
 * contracts. All motion comes from step(dt), so tests can run the world without a screen.
 */
import { Vector3 } from 'three';
import { outdated } from '../course/files.ts';
import { Hole, heading, httpFetcher, type Fetcher } from '../course/hole.ts';
import { Surface, SURFACE_LABEL, surfaceName } from '../course/surfaces.ts';
import type { GeyserDef, TeeId, XZ } from '../course/types.ts';
import type {
  Advice,
  Forecast,
  GraphApi,
  HerdState,
  JournalEntry,
  PastTrace,
  PlayLine,
  Ref,
  RoundSetup,
  ShotRecord,
  Way,
} from '../graph/types.ts';
import { keptHoles } from '../offline/holes.ts';
import { noNetwork } from '../offline/shelf.ts';
import type { ClubId, Lie, Penalty, ShotPlan, ShotResult, ShotType, Swing, V3 } from '../physics/types.ts';
import { landOf, type Land } from '../render/assets.ts';
import type { Quality, Tier } from '../render/quality.ts';
import { guessTier, QUALITY } from '../render/quality.ts';
import { shared } from '../render/shared.ts';
import { World } from '../render/world.ts';
import { aidsFor, type Aids } from './aids.ts';
import { CameraRig } from './camera.ts';
import { swingCard, type SwingCard } from './card.ts';
import { Cast, PARTS } from './cast.ts';
import { loadCards } from './course.ts';
import { GeyserClock, NEAR_GREEN, notice, splashRadius } from './geysers.ts';
import { countLoss, liftCeiling, lower, told, tooMuch, under, untold } from './ceiling.ts';
import { Governor, idleFrame } from './governor.ts';
import { Glances } from './glances.ts';
import { Diary, nearby, type Entry } from './diary.ts';
import { graphModule, report } from './modules.ts';
import { watchPicture } from './picture.ts';
import { APART, Planner, SHOT_LABEL } from './plan.ts';
import { clamp, hash, smooth } from './random.ts';
import { herdGap, rule, type Ruling } from './rules.ts';
import { sensible, tellApart, type Around } from './lines.ts';
import { averse } from './scatter.ts';
import { isStill, loadSettings, saveSettings, type Settings } from './settings.ts';
import { club, Sim, type Conditions } from './sim.ts';
import { Ears } from './ears.ts';
import { buzz, MARKS, strikeBuzz, type Mark } from './feel.ts';
import * as S from './state.ts';
import { bestScore, setBest } from './records.ts';
import { putAside, savedRounds } from './saves.ts';
import { read, readJson, write } from './store.ts';
import { ASSIST, RHYTHM, learnRhythm, strikeWords, type Finish, type Stroke } from './swing.ts';
import { duration, long, short, text, windSpeed, windWords } from './units.ts';
import { windAt } from './weather.ts';
import type { GameEvent, HudState, Stage } from './view.ts';

const STEP = 1 / 60;
const flat = (a: V3 | XZ, b: V3 | XZ): number =>
  Math.hypot(b[0] - a[0], (b.length === 3 ? b[2] : b[1]) - (a.length === 3 ? a[2] : a[1]));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Keep-away distances by kind of animal, metres (NPS: 25 and 100 yards). */
const KEEP: Record<string, number> = { bear: 91, grizzly: 91, 'black-bear': 91, wolf: 91 };
/** They fly or stand in the river: render/birds.ts draws them, and nobody has to play around them. */
const BIRDS = new Set(['osprey', 'raven', 'eagle', 'crane', 'swan', 'pelican']);
const HERD_NAME: Record<string, string> = {
  bison: 'the bison',
  elk: 'the elk',
  wolf: 'the wolves',
  bear: 'the bear',
  pronghorn: 'the pronghorn',
};

/** Pauses before the graph is asked for again by itself, ms. After that the player asks, or the connection comes back. */
const RETRY = [10_000, 60_000, 300_000];

const nameOf = (id: ClubId): string => club(id).name;
/** A sentence with one club put in the place of another. */
const named = (line: string, id: ClubId, by: ClubId): string =>
  line.replace(new RegExp(nameOf(id), 'i'), (m) =>
    m[0] === m[0]!.toUpperCase() ? nameOf(by) : nameOf(by).toLowerCase(),
  );
/** "The 5-wood to the fairway is closed: the bison are standing there." */
const closedWords = (line: string, by: string): string =>
  `The ${line.replace(/^\D/, (c) => c.toLowerCase()).replace(',', '')} is closed: ${by.replace(/^The /, 'the ')}.`;
/** With more of its balls than this among the animals a line is closed. */
const AMONG = 0.25;
/** Seconds for which a grid that fades is shown. */
const GLIMPSE = 6;
/** Milliseconds of work after which the page gets a moment for a frame. */
const SLICE = 6;
let since = 0;
/** Between two pieces of work: time for a frame, if the last one was some milliseconds ago. */
const breathe = async (): Promise<void> => {
  if (performance.now() - since < SLICE) return;
  await sleep(0);
  since = performance.now();
};

/**
 * How fast a ball is shown that came down `t` seconds ago: as it is at first, then faster and faster. One that tumbles down
 * a canyon for half a minute is at the bottom in ten seconds.
 */
export const rollPace = (t: number): number => (t > 5 ? Math.min(4, 1.8 + (t - 5) * 0.3) : 1);

export class Game {
  settings: Settings = loadSettings();
  cards: S.HoleCard[] = [];
  cardMap = new Map<string, S.HoleCard>();
  round: S.Round | null = null;
  stage: Stage = 'loading';
  /** Writes down what the graph must hear of while there is none. */
  private readonly diary = new Diary();
  graph: GraphApi = this.diary.graph;
  world!: World;
  rig!: CameraRig;
  cast!: Cast;
  hole: Hole | null = null;
  planner: Planner | null = null;
  herds: HerdState[] = [];
  lines: PlayLine[] = [];
  traces: PastTrace[] = [];
  hud: HudState;
  /** A sheet is open: the clock stands still. */
  paused = false;
  /** Nothing of the scene is visible: do not draw. */
  covered = false;
  readonly ears = new Ears();
  readonly governor = new Governor();
  private sim: Sim | null = null;
  private readonly canvas: HTMLCanvasElement;
  private readonly get: Fetcher;
  private readonly listeners = new Set<(e: GameEvent) => void>();
  private geysers: GeyserClock | null = null;
  private forecasts: Forecast[] = [];
  private advice: HudState['advice'] = null;
  private wind = { from: 250, speed: 3, gust: 5 };
  private pin: V3 = [0, 0, 0];
  private pinIndex = 0;
  private lastShot: { r: ShotResult; aim: number; putt: boolean; plan: ShotPlan } | null = null;
  private result: ShotResult | null = null;
  private playT = 0;
  private event = 0;
  /** Seconds until the club meets the ball when there is no golfer to say so, or the golfer is late. */
  private impactIn = Infinity;
  private struck = false;
  private restT = 0;
  private replaying = false;
  private lastSwing: Swing | null = null;
  /** What the hand did at the last stroke, and what came of it. */
  card: SwingCard | null = null;
  /** Metres to the right that the player's own hands sent the last shot. Slope and wind are not in it. */
  private side = 0;
  private fade = { from: 1, to: 1, t: 1, time: 0.3, then: null as (() => void) | null };
  private isFree = false;
  private dirty = true;
  private hudT = 0;
  private raf = 0;
  private lastFrame = 0;
  private drew = false;
  /** Milliseconds the page itself needed for the last picture. */
  private work = 0;
  private lastTouch = 0;
  private token = 0;
  private roundStarted = false;
  private entered = 0;
  private flying = '';
  private rhythm = readJson<{ r: number; n: number }>('rhythm', { r: RHYTHM, n: 0 });
  private closedNow = new Set<string>();
  private readonly facing = new Vector3();
  /** Tells the graph's wording which units to use. */
  private speak: (u: Settings['units']) => void = () => {};
  /** Last shot as the graph knows it, for the lens. */
  lastShotRef: Ref | null = null;

  constructor(canvas: HTMLCanvasElement, get: Fetcher = httpFetcher) {
    this.canvas = canvas;
    this.get = get;
    this.hud = this.makeHud();
  }

  listen(f: (e: GameEvent) => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }

  private emit(e: GameEvent): void {
    for (const f of this.listeners) f(e);
  }

  /* Start */

  /** Everything up to the first picture. Throws only if there is nothing to play. */
  async boot(): Promise<void> {
    this.cards = await loadCards(this.get);
    if (!this.cards.length) throw new Error('No holes found');
    this.cardMap = new Map(this.cards.map((c) => [c.id, c]));
    this.emit({ type: 'load', note: 'Drawing the sky', fraction: 0.05 });
    const tier = this.tier();
    // The world and its first hole come over the line together.
    const world = World.create(this.canvas, tier).then((w) => {
      this.world = w;
      watchPicture(this.canvas, document, {
        lost: () => this.lostPicture(),
        offer: () =>
          this.emit({
            type: 'fail',
            message: 'The picture was lost and did not come back. Your place is saved.',
          }),
        reload: () => location.reload(),
      });
    });
    Cast.fetch();
    this.governor.onScale = (s) => this.world.setScale(s);
    this.governor.onSlow = () => {
      const t = lower(this.world.quality.tier);
      if (t) this.emit({ type: 'slow', tier: t });
    };
    const saved = this.saved();
    const day = hash(S.dayOf(new Date()));
    // A new player first sees the most famous water in the park; later the title travels.
    const famous = read('explored') === null ? this.cards.find((c) => c.id === 'midway') : undefined;
    const first = saved?.setup.holes[saved.index] ?? famous?.id ?? this.cards[day % this.cards.length]!.id;
    await this.firstHole(first, { tier, world });
    if (this.gone) return;
    this.showTitle();
    void Promise.resolve(this.arriving).then(() => this.ears.load(this.settings.volume));
  }

  /** The hole behind the title. Without a network it is one that is kept on this device: the choice for today may not be. */
  private async firstHole(id: string, first: { tier: Tier; world: Promise<void> }): Promise<void> {
    const other = async () => {
      const kept = await keptHoles(first.tier);
      return kept.has(id) ? undefined : [...kept][0];
    };
    if (noNetwork()) id = (await other()) ?? id;
    try {
      await this.loadHole(id, first);
    } catch (e) {
      // The browser believed in a network that does not answer.
      const kept = outdated() ? undefined : await other();
      if (!kept) throw e;
      await this.loadHole(kept, first);
    }
  }

  private tier(): Tier {
    const want = this.settings.quality === 'auto' ? guessTier() : this.settings.quality;
    // The flag stays set when the page was killed while visible, which on a phone means out of memory.
    if (read('boot') === 'running') tooMuch(under(want));
    const mark = () => write('boot', document.hidden ? 'ok' : 'running');
    document.addEventListener('visibilitychange', mark);
    addEventListener('pagehide', () => write('boot', 'ok'));
    mark();
    this.lighter = untold(want);
    return under(want);
  }
  /** The picture has been made lighter, and there was no strip to say it in yet. */
  private lighter = false;
  private gone = false;

  /** The graphics context is gone. Answers whether to load the page again without asking. */
  private lostPicture(): boolean {
    this.gone = true;
    this.stop();
    // Browsers draw a broken picture in its place.
    this.canvas.style.visibility = 'hidden';
    // Whatever was still loading must not go on to show a picture.
    this.token++;
    this.entered++;
    if (this.round) this.save();
    const times = countLoss();
    if (times > 1) tooMuch(this.world.quality.tier);
    this.emit({ type: 'load', note: 'The picture was lost. Getting it back', fraction: 0 });
    this.setStage('loading');
    return times < 3;
  }

  get quality(): Quality {
    return this.world.quality;
  }

  /** The graph comes after the first picture and is never waited for: until it is there, and if it fails, the diary listens. */
  async bootGraph(): Promise<void> {
    if (this.booting || this.graph !== this.diary.graph) return;
    this.booting = true;
    clearTimeout(this.askAgain);
    this.graphIs('loading');
    let api: (GraphApi & { close?(): Promise<void> }) | null = null;
    let ok = false;
    try {
      const m = await graphModule<typeof import('../graph/index.ts')>();
      if (m) {
        const g = m.createGraph({ units: this.settings.units, onChange: () => this.graphChanged(g) });
        api = g;
        ok = await g.boot();
        if (ok) {
          this.speak = (u) => g.setUnits(u);
          this.speak(this.settings.units);
          // Another tab has the save: what waits here waits until the save is brought here.
          if (g.tab === 'held') this.graph = g;
          else ok = await this.catchUp(g, () => (this.graph = g));
        } else report('the graph', g.trouble);
      }
    } catch (e) {
      report('the graph', e);
      ok = false;
    }
    this.booting = false;
    if (!ok || !api) {
      this.graphFailed(api);
      return;
    }
    this.graphState = 'ready';
    this.graphChanged(api);
    await this.meetGraph(api.tab === 'held');
  }
  private booting = false;
  private attempts = 0;
  private askAgain: ReturnType<typeof setTimeout> | undefined;

  private graphIs(s: Game['graphState']): void {
    this.graphState = s;
    this.emit({ type: 'graph', ready: this.graph.ready });
  }

  private graphFailed(api: { close?(): Promise<void> } | null): void {
    void api?.close?.().catch(() => {});
    this.graph = this.diary.graph;
    this.graphIs('failed');
    if (!this.attempts) addEventListener('online', () => this.retryGraph());
    const pause = RETRY[this.attempts++];
    if (pause) this.askAgain = setTimeout(() => this.retryGraph(), pause);
  }

  /** The graph is there, or its past is another one: tell it about the round in play, unless it knows, and ask what it knows here. */
  private async meetGraph(tell: boolean): Promise<void> {
    if (tell) {
      this.roundStarted = false;
      this.carried = true;
    }
    if (!this.round || this.round.phase === 'finished' || this.stage === 'title' || this.stage === 'loading')
      return;
    await this.tellGraph();
    if (this.stage === 'aim') void this.think();
  }

  /** Tell the graph what the diary holds. */
  private async catchUp(g: GraphApi, done: () => void): Promise<boolean> {
    const found: JournalEntry[] = [];
    const hear = (e: Entry, answer: unknown) => {
      if (e[0] === 'see' || e[0] === 'stood') found.push(...(answer as JournalEntry[]));
      if (e[0] !== 'shot') return;
      const a = answer as Awaited<ReturnType<GraphApi['shot']>>;
      found.push(...a.found);
      if (a.id) this.lastShotRef = { label: 'Shot', id: a.id };
    };
    const all = await this.diary.into(g, hear, done);
    if (found.length) this.tellFound(found.slice(-3));
    return all;
  }

  /** Two tabs cannot write one save. The other one keeps it until the player says otherwise. */
  private graphChanged(api: GraphApi): void {
    if (api !== this.graph) return;
    const away = api.tab === 'held' || api.tab === 'paused';
    if (away !== this.elsewhere) {
      this.elsewhere = away;
      this.emit({ type: 'tab', away });
    }
    if (!api.ready && !away) {
      // The engine is gone for good. The diary goes on where it stopped, and a new one is sent for.
      this.graphFailed(api as GraphApi & { close?(): Promise<void> });
      void this.meetGraph(true);
      return;
    }
    this.emit({ type: 'graph', ready: api.ready });
  }
  private elsewhere = false;

  /**
   * For the journal and the settings: whether the player's record can be read, is still coming, or could not be fetched.
   * While another tab has it, `graph.tab` says so.
   */
  graphState: 'loading' | 'ready' | 'failed' = 'loading';

  /** Ask for the graph again after it failed. */
  retryGraph(): void {
    if (this.graphState === 'failed') void this.bootGraph();
  }

  /** The graph's past was erased or replaced, perhaps under a round in progress: tell it about this round again. */
  async recordReplaced(): Promise<void> {
    this.lastShotRef = null;
    this.traces = [];
    this.seen.clear();
    this.rhythm = readJson('rhythm', { r: RHYTHM, n: 0 });
    if (this.round && this.hole && this.stage !== 'title') {
      this.save();
      this.explored(this.hole.json.id);
    }
    this.graphIs(this.graphState);
    await this.meetGraph(true);
  }

  async bringHere(): Promise<void> {
    const g = this.graph;
    if (!(await g.takeOver?.())) return;
    await this.catchUp(g, () => {});
    await this.meetGraph(true);
  }

  /** The round that was saved last, if there is one that still makes sense. */
  saved(): S.Round | null {
    return this.savedAll()[0] ?? null;
  }

  /** Every saved round, one of a kind (loop, hole, Expedition), the latest first. */
  savedAll(): S.Round[] {
    return savedRounds(new Set(this.cards.map((c) => c.id)));
  }

  private save(): void {
    if (this.round) putAside(this.known ? { ...this.round, herds: this.herds } : this.round);
  }

  /* Holes */

  /** `first`: the title waits only for what it shows, and the world is still being made. */
  private async loadHole(id: string, first?: { tier: Tier; world: Promise<void> }): Promise<void> {
    if (this.hole?.json.id === id) {
      if (!this.arriving) return;
      this.setStage('loading');
      await Promise.race([this.arriving, sleep(25_000)]);
      this.governor.reset();
      return;
    }
    const t = ++this.token;
    const name = this.cardMap.get(id)?.name ?? id;
    let done = 0;
    let steps = 15 + PARTS.view + (first ? 1 : PARTS.rest);
    const tell = (note = `Laying out ${name}`) =>
      this.emit({ type: 'load', note, fraction: clamp(++done / steps, 0.06, 0.98) });
    this.setStage('loading');
    const get: Fetcher = async (p) => {
      const b = await this.get(p);
      tell();
      return b;
    };
    let land: Promise<Land> | undefined;
    const [hole] = await Promise.all([
      Hole.load(id, get, (json) => {
        land = landOf(json, first ? QUALITY[first.tier] : this.quality, get, tell);
        land.catch(() => {});
      }),
      first?.world.then(() => tell()),
    ]);
    if (t !== this.token) return;
    this.planner = null;
    // A part that never comes must not keep the player here.
    if (this.cast) await Promise.race([this.cast.leave(), sleep(8000)]);
    if (t !== this.token) return;
    await this.world.setHole(hole, land);
    if (t !== this.token) return;
    this.hole = hole;
    this.geysers = null;
    this.ears.place(hole);
    this.rig ??= new CameraRig(this.world.camera, hole);
    this.pinIndex = 0;
    this.rig.setHole(hole, 0);
    this.setPin(0);
    this.cast = new Cast(this.world, this.settings.golfer);
    // Enough to play with comes first; the rest may arrive while the camera is still flying over.
    const { view, whole } = this.cast.load(!!first, (part) => {
      tell(
        (
          {
            forest: 'Planting the trees',
            grass: 'Letting the grass grow',
            golfer: 'Finding your clubs',
            course: 'Cutting the hole',
            wildlife: 'Counting the herds',
          } as Record<string, string>
        )[part],
      );
      this.dressed(part);
    });
    const arriving = whole
      .catch((e) => report('part of the scenery', e))
      .then(() => {
        if (this.arriving === arriving) this.arriving = null;
      });
    this.arriving = arriving;
    await Promise.race([first ? view : whole, sleep(25_000)]);
    // Whoever starts on this hole before the rest is in waits for that alone.
    [done, steps] = [0, PARTS.rest];
    this.governor.reset();
  }
  /** Resolves when all parts of this hole are in; null once they are. */
  arriving: Promise<void> | null = null;

  /** A part of the scene has arrived: bring it up to date. */
  private dressed(part: string): void {
    const c = this.cast;
    if (part === 'golfer') {
      c.ask('golfer', (g) => {
        g.lefty = this.settings.lefty;
        g.setVisible(this.stage === 'aim' || this.stage === 'swing' || this.stage === 'flight');
      });
      this.stand();
    }
    if (part === 'course')
      c.ask('course', (a) => {
        a.setPin(this.pinIndex);
        a.units(this.settings.units);
      });
    if (part === 'wildlife') c.herds(this.herds);
    if (part === 'ball' && this.round && this.hole) c.place(this.round.ball);
    if (part === 'guides') this.planner?.touch();
  }

  private setPin(i: number): void {
    const p = this.hole!.json.pins[i] ?? this.hole!.json.pins[0]!;
    this.pinIndex = i;
    this.pin = [p[0], this.hole!.ground.height(p[0], p[1]), p[1]];
    this.sim = new Sim(this.hole!, this.pin, this.settings.difficulty);
    this.cast?.ask('course', (a) => a.setPin(i));
  }

  /* Rounds */

  showTitle(): void {
    this.result = null;
    this.cast.ask('golfer', (g) => g.setVisible(false));
    this.clean();
    this.herds = this.usualHerds();
    this.cast.herds(this.herds);
    this.geysers = new GeyserClock(
      this.hole!.json.geysers ?? [],
      hash(S.dayOf(new Date())),
      this.world.time,
      true,
    );
    this.rig.vista();
    // The stage first: whoever waits for a fade that this one replaces must see that the round is over.
    this.setStage('title');
    this.fadeTo(1, 0.8);
  }

  /** Nothing is left of the last stroke or the last hole. */
  private clean(): void {
    this.planner = null;
    this.lastShot = null;
    this.isFree = false;
    this.flagIsOut = false;
    this.due = null;
    this.cast.ask('course', (c) => c.flagOut(false));
    this.cast.ask('guides', (g) => {
      g.preview(null);
      g.grid(null);
      g.target(null);
    });
  }

  async begin(setup: RoundSetup, condition: S.ConditionId | null = null): Promise<void> {
    const pars = Object.fromEntries(this.cards.map((c) => [c.id, c.par]));
    this.round = S.startRound(setup, pars, condition);
    this.roundStarted = false;
    this.carried = false;
    await this.enter();
  }

  async resume(r: S.Round): Promise<void> {
    this.round = S.eased(r, r.setup.difficulty, this.settings.difficulty);
    this.roundStarted = false;
    this.carried = true;
    await this.enter();
  }

  /** The same hole once more. */
  async again(): Promise<void> {
    const r = this.round!;
    await this.begin({ ...r.setup, seed: (r.setup.seed + 1) >>> 0 }, r.condition);
  }

  leave(): void {
    this.save();
    // What is still on its way, a hole or the graph's answer, comes too late.
    this.entered++;
    this.round = null;
    this.showTitle();
  }

  /** A hole could not be loaded: back to the title with the one that was there before. */
  async home(): Promise<void> {
    const h = this.hole!;
    // The old scene may have been taken down already when the new one failed.
    if (this.world.hole !== h || !Object.keys(this.cast.parts).length) {
      this.hole = null;
      try {
        await this.loadHole(h.json.id);
      } finally {
        this.hole ??= h;
      }
    }
    // A round that never began must not take the place of a saved one.
    if (this.round?.phase === 'arrive' && this.round.index === 0) this.round = null;
    this.leave();
  }

  /** Arrive at the current hole of the round: fresh, half played, or with its card still open. */
  private async enter(): Promise<void> {
    const me = ++this.entered;
    const gone = () => me !== this.entered || !this.round;
    const cur = S.current(this.round!);
    if (this.hole && this.hole.json.id !== cur.hole && this.stage !== 'title' && this.stage !== 'loading')
      await this.fadeOut();
    if (gone()) return;
    await this.loadHole(cur.hole);
    if (gone()) return;
    if (this.cast.who !== this.settings.golfer) {
      this.setStage('loading');
      this.emit({ type: 'load', note: 'Finding your clubs', fraction: 0.6 });
      await this.cast.recast(this.settings.golfer);
      if (gone()) return;
    }
    const { herds, ...r } = this.round!;
    this.round = r;
    const j = this.hole!.json;
    const card = this.cardMap.get(cur.hole)!;
    this.clean();
    this.setPin(hash(`${r.setup.seed}/${j.id}`) % j.pins.length);
    this.rig.setHole(this.hole!, this.pinIndex);
    this.glances.reset();
    this.lefty();
    this.weather();
    this.geysers = new GeyserClock(
      j.geysers ?? [],
      (r.setup.seed ^ hash(j.id)) >>> 0,
      r.clock,
      r.phase === 'arrive',
    );
    this.forecasts = [];
    this.lines = [];
    this.advice = null;
    this.closedNow.clear();
    // Carried on in the middle of a hole: the animals are where they were, and nothing has to move once the graph has spoken.
    const stood = r.phase !== 'arrive' && herds?.every((h) => h.hole === cur.hole) ? herds : null;
    this.herds = stood ?? this.usualHerds();
    this.known = stood !== null;
    this.cast.herds(this.herds);
    this.explored(cur.hole);

    if (r.phase === 'arrive') {
      const tee = j.tees[S.teeFor(card, r.setup.tee)] ?? Object.values(j.tees)[0]!;
      this.round = S.teeUp(r, [tee.at[0], this.hole!.ground.height(...tee.at), tee.at[1]]);
    }
    const at = this.round!.ball;
    if (this.nearGreen(at)) this.geysers.arrive(r.clock);
    this.cast.place(this.round!.ball);
    this.world.focus.set(...this.round!.ball);
    this.save();
    const heard = this.tellGraph();
    if (r.phase === 'arrive') {
      this.stand();
      this.setStage('intro');
      if (!this.rig.overture()) this.rig.flyover(this.round!.ball);
      this.fadeTo(1, 0.6);
      return;
    }
    // No fly-over to hide it when the animals are elsewhere today: a moment in the dark, if the graph can say.
    this.fadeTo(0, 0.01);
    this.world.post.fade = 0;
    if (this.graph.ready) await Promise.race([heard, sleep(700)]);
    if (gone()) return;
    if (r.phase === 'holed') {
      this.byTheHole();
      this.showCard();
    } else this.toBall();
    this.fadeTo(1, 0.5);
  }

  /** The view after the last putt, for a card that is opened again. */
  private byTheHole(): void {
    const path = this.hole!.json.path;
    const from = path[path.length - 2] ?? Object.values(this.hole!.json.tees)[0]!.at;
    const aim = heading(from, [this.pin[0], this.pin[2]]);
    const a = (aim * Math.PI) / 180;
    const start: V3 = [this.pin[0] - Math.sin(a) * 3, this.pin[1], this.pin[2] + Math.cos(a) * 3];
    this.cast.ask('golfer', (g) => g.setVisible(false));
    this.rig.address(start, aim, true);
    this.rig.follow(
      {
        track: new Float32Array([0, ...start, 1, ...this.pin]),
        duration: 1,
        events: [],
        start,
        end: this.pin,
        endSurface: Surface.green,
        carry: NaN,
        total: 3,
        side: 0,
        apex: 0,
        landDeg: 0,
        holed: true,
        penalty: null,
        next: this.pin,
      },
      aim,
      true,
    );
    this.rig.setShotTime(1);
    this.rig.cut();
  }

  private lefty(): void {
    this.rig.lefty = this.settings.lefty;
    this.rig.still = isStill(this.settings);
    this.cast.ask('golfer', (g) => (g.lefty = this.settings.lefty));
  }

  private explored(hole: string): void {
    const s = new Set(readJson<string[]>('explored', []));
    if (!s.has(hole)) write('explored', JSON.stringify([...s, hole]));
  }

  private usualHerds(): HerdState[] {
    const j = this.hole!.json;
    return (j.wildlife ?? [])
      .map((w, i) => ({
        id: `${j.id}/${w.species}-${i}`,
        species: w.species,
        name: HERD_NAME[w.species] ?? `the ${w.species}`,
        count: w.count,
        hole: j.id,
        at: w.at,
        radius: w.radius,
        keep: KEEP[w.species] ?? 23,
        moved: null,
      }))
      .filter((h) => !BIRDS.has(h.species));
  }

  /** The wind of this moment, and the simulation set for it. */
  private weather(): void {
    const r = this.round!;
    const j = this.hole!.json;
    this.wind = windAt(
      r.setup.seed,
      j.id,
      j.wind ?? { from: 250, min: 1, max: 4 },
      S.conditionOf(r.condition),
      r.clock,
    );
    const a = (this.wind.from * Math.PI) / 180;
    shared.uWind.value.set(
      -Math.sin(a) * this.wind.speed,
      clamp(this.wind.speed / 8, 0.1, 1),
      Math.cos(a) * this.wind.speed,
    );
    this.setEnv();
  }

  /** The seed for one thing that happens by chance: another for each stroke, and the same again for whoever plays the same round. */
  chance(what: string): number {
    const r = this.round;
    return r ? hash(`${r.setup.seed}/${this.hole!.json.id}/${what}/${S.current(r).strokes}`) : 1;
  }

  private conditions(): Conditions {
    const c = S.conditionOf(this.round?.condition ?? null);
    const month = Number(this.hole!.json.light.date.slice(0, 2));
    const hour = Number(this.hole!.json.light.time.slice(0, 2));
    // Mild afternoons, cold mornings: near the park's normals at 2,300 m.
    const temp = ({ 5: 9, 6: 14, 7: 19, 8: 18, 9: 12, 10: 5 } as Record<number, number>)[month] ?? 10;
    return {
      wind: { ...this.wind, seed: this.chance('gusts') },
      tempC: temp - (hour < 9 ? 8 : 0) + (c?.warmth ?? 0),
      stimp: c?.stimp ?? 10,
      wet: c?.wet ?? 0.35,
    };
  }

  private setEnv(): void {
    if (!this.sim || !this.hole) return;
    const on = this.geysers?.erupting(this.round?.clock ?? 0) ?? [];
    this.sim.set(this.conditions(), {
      herds: this.herds,
      flag: !this.flagIsOut,
      geysers: on.map((def) => ({ def, radius: splashRadius(def) * 0.4 })),
    });
    this.planner?.touch();
  }
  private flagIsOut = false;

  /* The graph, always in the background */

  private async tellGraph(): Promise<void> {
    if (!this.round) return;
    const me = this.entered;
    try {
      if (!this.roundStarted) {
        this.roundStarted = true;
        // Not waited for: a stroke must never come between the round and the hole.
        void this.graph
          .startRound(this.round.setup, this.carried)
          .catch((e: unknown) => report('the graph', e));
      }
      if (me === this.entered) await this.arrived();
    } catch (e) {
      report('the graph', e);
    }
  }
  /** The round was saved and carried on, or the graph has heard of it before: it may join an open round. */
  private carried = false;

  private async arrived(): Promise<void> {
    const me = this.entered;
    const a = await this.graph.arrive(this.hole!.json.id, this.round!.clock);
    if (me !== this.entered || !this.round) return;
    // An empty list is an answer, too: they have moved to another hole.
    this.known = a.known;
    if (a.known) this.meet(a.herds.filter((x) => x.hole === this.hole!.json.id));
    this.forecasts = a.forecasts;
    this.traces = a.traces;
    this.dirty = true;
  }

  /** The animals of today. While somebody watches they do not jump there: they wait until the picture is dark. */
  private meet(herds: HerdState[]): void {
    const same =
      herds.length === this.herds.length && herds.every((h) => this.herds.some((o) => o.id === h.id));
    const watched =
      this.stage !== 'intro' && this.stage !== 'title' && !this.covered && this.world.post.fade > 0.05;
    if (watched && !same) {
      this.due = herds;
      return;
    }
    this.due = null;
    this.herds = herds;
    this.cast.herds(herds);
    this.setEnv();
  }
  private due: HerdState[] | null = null;
  /** The herds come from the graph. It cannot place the usual ones. */
  private known = false;

  /** Ask for advice and lines from here. Answers that come too late are dropped. */
  private async think(): Promise<void> {
    const p = this.planner;
    const r = this.round;
    if (!p || !r) return;
    const me = ++this.thought;
    // Once the ball is away nobody needs the answer, and the flight needs the frames.
    const { hole } = this;
    const late = () =>
      this.planner !== p ||
      this.hole !== hole ||
      this.thought !== me ||
      this.stage === 'flight' ||
      this.stage === 'rest';
    if (this.thinker !== p || !this.graph.ready) {
      this.thinker = p;
      this.advice = this.plainAdvice(p);
      this.lines = [];
      this.dirty = true;
    }
    if (p.thinking) {
      const moved = await p.study(breathe, () => p === this.planner && this.stage === 'aim', late);
      if (late()) return;
      if (moved) this.changed(false);
      this.advice = this.plainAdvice(p);
      this.dirty = true;
    }
    if (!this.graph.ready) return;
    try {
      const { id } = hole!.json;
      const [a, lines] = await Promise.all([
        p.putting && !p.onGreen
          ? null
          : this.graph.advise({
              hole: id,
              at: p.ball,
              surface: p.lie.surface,
              toPin: p.toPin,
              wind: { speed: this.wind.speed, from: this.wind.from },
              lie: p.lie,
            }),
        this.graph.lines(id, [p.ball[0], p.ball[2]], {
          geysers: this.erupting().map((g) => g.id),
          // Those that can be seen: the stroke is ruled by them, too.
          ...(this.known && { herds: this.herds }),
        }),
      ]);
      if (late()) return;
      const said = a && (p.onGreen ? this.recalled(p, a) : await this.checked(p, a, late));
      if (late()) return;
      this.advice = said ?? this.plainAdvice(p);
      this.dirty = true;
      const real = p.onGreen ? lines : await this.playable(p, lines);
      if (late()) return;
      if (!p.onGreen) this.tellClosed(real);
      this.lines = real;
      this.dirty = true;
      this.emit({ type: 'lines' });
    } catch (e) {
      report('the caddie', e);
    }
  }
  private thought = 0;
  private thinker: Planner | null = null;

  /**
   * The caddie remembers; the simulation measures. If the club it names cannot get there today, it names the one that
   * can. Then its idea and the planner's are both played out, and one of them wins: it goes into the hand, if the player
   * has not chosen yet, and into the words. Null: the planner's idea, and nothing to remember about it.
   */
  private async checked(p: Planner, a: Advice, late: () => boolean): Promise<HudState['advice']> {
    const want = Math.hypot(a.target[0] - p.ball[0], a.target[1] - p.ball[2]);
    // It would go straight at a flag that is better left alone.
    if (p.aside && flat(a.target, this.pin) < 6) return this.recalled(p, a);
    let { club: id, type, line } = a;
    if (type === 'full') {
      const fit = await p.fit(id, a.target, breathe);
      if (late()) return null;
      if (fit.share < 0.95) return this.recalled(p, a);
      if (fit.id !== id) {
        line = named(line, id, fit.id);
        // What it said it remembers is about the first club; about this one it may know something too.
        line = line.replace(/ Your last [^.]*\./, '');
        const memory = a.memory?.[fit.id];
        if (memory) line = `${line.replace(/ There is trouble .*$/, '')} ${memory}`;
      }
      id = fit.id;
    }
    // Never into the room of the animals, unless there is no way round.
    const mine = this.sim!.crowded(p.idea.target)
      ? Infinity
      : (await p.value(p.own, p.idea.target, breathe)).value;
    if (late()) return null;
    if (mine < Infinity && this.sim!.crowded(a.target)) return this.recalled(p, a);
    const idea = await p.appraise(id, type, a.target, breathe);
    if (late()) return null;
    if (idea.value > mine + 0.1) return this.recalled(p, a);
    if (!p.touched && p === this.planner && this.stage === 'aim') {
      const moved = p.plan.club !== id || p.plan.type !== type || flat(p.target, a.target) > 1;
      p.take(idea);
      if (moved) this.changed(false);
    } else p.idea = idea;
    if (Math.hypot(a.target[0] - this.pin[0], a.target[1] - this.pin[2]) < 6)
      line = line.replace(
        /playing \d+/,
        `playing ${long(p.playsTo([this.pin[0], this.pin[2]]), this.settings.units).n}`,
      );
    if (this.aids.plays !== 'told') line = line.replace(/, playing \d+/, '');
    line += this.lead(idea.lead, want, p.led);
    if (line !== a.line) this.graph.amend?.(a.ref, line, id === a.club ? null : id);
    return { ref: a.ref, line, club: id, type, target: a.target };
  }

  /** The planner's words, with what the caddie remembers where it is about the same stroke. */
  private recalled(p: Planner, a: Advice): HudState['advice'] {
    const plain = this.plainAdvice(p);
    const other = a.club !== p.idea.club;
    const memory = other
      ? p.idea.type === 'full' && a.memory?.[p.idea.club]
      : a.evidence.length > 0 && / ((?:From here your|Your?) .*)$/.exec(a.line)?.[1];
    if (!plain || !memory) return plain;
    let line = `${plain.line} ${memory}`;
    // Two lines of a phone: the pace can be seen on the grid, the memory cannot.
    if (p.onGreen && line.length > 84) line = `${plain.line.replace(/, and it is [^.]*/, '')} ${memory}`;
    this.graph.amend?.(a.ref, line, other ? p.idea.club : null);
    return { ...plain, line, ref: a.ref };
  }

  /**
   * The lines of play with clubs that get there today. Where the longest falls short of the spot but still finds the same
   * ground, the spot moves; a line that no club gets along is left out, and so is one on which a good swing loses the ball.
   */
  private async playable(p: Planner, lines: PlayLine[]): Promise<PlayLine[]> {
    const out: PlayLine[] = [];
    const ground = (at: XZ) => surfaceName(this.hole!.surfaceAt(...at));
    const { units } = this.settings;
    const far = (at: XZ) => long(flat(p.ball, at), units).n;
    const pin: XZ = [this.pin[0], this.pin[2]];
    const { idea } = p;
    // The line that comes down where the caddie sends the ball is his: with his club, his very spot and his lead.
    const his = lines.reduce<PlayLine | null>((n, l) => {
      const at = l.points[1];
      const same = at && ground(at) === ground(idea.target) && ground(at) !== 'green';
      return same &&
        l.open &&
        idea.type === 'full' &&
        flat(at, idea.target) < (n ? flat(n.points[1]!, idea.target) : APART)
        ? l
        : n;
    }, null);
    for (const l of lines) {
      const id = l.clubs[0];
      let at = l.points[1];
      if (!id || !at) {
        out.push(l);
        continue;
      }
      let { name, expected } = l;
      let f = { id, share: 1 };
      if (l === his) {
        at = idea.target;
        f.id = idea.club;
        name = name.replace(/, \d+ /, `, ${far(at)} `);
      } else if (ground(at) === 'green') {
        // At the green is at today's flag, and with the caddie's club if that is where the caddie sends you.
        at = pin;
        name = `${nameOf(id)}, straight at the green`;
        if (idea.type !== 'putt' && flat(idea.target, pin) < 1) f.id = idea.club;
        else f = await p.fit(id, pin, breathe);
      } else f = await p.fit(id, at, breathe);
      if (f.share < 0.95) {
        const near: XZ = [
          p.ball[0] + (at[0] - p.ball[0]) * f.share,
          p.ball[2] + (at[1] - p.ball[2]) * f.share,
        ];
        if (f.share < 0.8 || ground(near) !== ground(at) || (l.open && !p.open(near))) continue;
        expected += p.odds(near).strokes - p.odds(at).strokes;
        at = near;
        name = name.replace(/, \d+ /, `, ${far(at)} `);
      }
      const played = l.open && l !== his ? await p.appraise(f.id, 'full', at, breathe) : null;
      if (played?.lost && played.herd <= AMONG) continue;
      // The graph counts from the yardage book: where the ground of today asks for more, that is the number.
      const o = p.odds(at);
      expected = Math.max(expected, o.strokes);
      // It ends in the open, but too many of its balls run on to the animals or fall short among them.
      const by = played && played.herd > AMONG ? this.closestHerd(at) : null;
      if (played?.stray && !by) expected = Math.max(expected, 1 + played.value - averse(played.stray));
      out.push({
        ...l,
        ...(by && {
          open: false,
          closedBy: {
            text: `${by.name.replace(/^./, (c) => c.toUpperCase())} are too close to it`,
            ref: { label: 'Herd' as const, id: by.id },
          },
        }),
        name: named(name, id, f.id),
        points: [l.points[0]!, at, ...l.points.slice(2)],
        clubs: [f.id, ...l.clubs.slice(1)],
        expected,
        lead: played?.lead ?? (l === his ? idea.lead : undefined),
        astray: played?.astray ?? (l === his && idea.astray),
        lost: l === his ? (idea.stray ?? o.lost) : Math.max(played?.stray ?? 0, o.lost),
      });
    }
    const real = tellApart(out, (l) => `${far(l.points[1] ?? pin)} ${units}`);
    const start = p.lie.surface === Surface.tee && this.hole!.json.par > 3;
    const around: Around = {
      ball: [p.ball[0], p.ball[2]],
      pin,
      surfaceAt: (q) => this.hole!.surfaceAt(...q),
      idea: idea.type === 'putt' ? null : idea.target,
      start,
    };
    const some = sensible(real, around);
    // From far off the course none of the graph's lines may be left: then what the caddie says is one.
    return p.aside || !some.some((l) => l.open) || start
      ? sensible(await this.another(p, some, lines), around)
      : some;
  }
  private closestHerd(at: XZ): HerdState | null {
    return this.herds.reduce<HerdState | null>(
      (n, h) => (n && herdGap(n, ...at) <= herdGap(h, ...at) ? n : h),
      null,
    );
  }

  /**
   * Off the tee of a longer hole there is more than one way to begin. What the caddie says is always one of the lines, and
   * when those that are open all come down in one place, or all close to trouble, the planner looks for another. `known`:
   * what the graph had to offer, whether a club gets there or not.
   */
  private async another(p: Planner, lines: PlayLine[], known: PlayLine[]): Promise<PlayLine[]> {
    const pin: XZ = [this.pin[0], this.pin[2]];
    const spot = (l: PlayLine): XZ => l.points[1] ?? pin;
    const order: PlayLine['kind'][] = ['safe', 'smart', 'bold', 'untried'];
    for (let i = 0; i < 2; i++) {
      const open = lines.filter((l) => l.open);
      const { idea } = p;
      const own = p.aside
        ? !i
        : (idea.type === 'full' || (idea.type !== 'putt' && !open.length)) &&
          open.every((l) => flat(spot(l), idea.target) > APART);
      // Four are enough, but what the caddie says is never left out.
      if (!own && lines.length >= 4) break;
      const alone = open.every((l) => flat(spot(l), spot(open[0]!)) < APART);
      const far = open.map((l) => flat(p.ball, spot(l)));
      const wild =
        Math.min(...far) > Math.max(...far) * 0.8 && open.every((l) => p.odds(spot(l)).lost > 0.05);
      const way = own
        ? { club: idea.club, at: idea.target, lead: idea.lead, stray: idea.stray }
        : open.length && !p.aside && (alone || wild)
          ? await p.other(open.map(spot), !alone, breathe)
          : null;
      if (!way) break;
      const { club: id, at, lead, stray } = way;
      const left = flat(at, pin);
      const beside = (l: PlayLine) =>
        flat(p.ball, spot(l)) < flat(p.ball, at) ? ('safe' as const) : ('bold' as const);
      // The graph knows what the hole really costs: its number for the nearest line sets the level for this one.
      const near = known.reduce<PlayLine | null>(
        (n, l) => (n && flat(spot(n), at) <= flat(spot(l), at) ? n : l),
        null,
      );
      const line: PlayLine = {
        id: `own${i}`,
        kind: own ? 'smart' : beside(open[0]!) === 'safe' ? 'bold' : 'safe',
        name:
          own && p.aside
            ? `${nameOf(id)} to the safe side of the flag`
            : left < 1
              ? `${nameOf(id)}, straight at the green`
              : left < 75
                ? `${nameOf(id)} toward the green`
                : `${nameOf(id)} to the ${SURFACE_LABEL[surfaceName(this.hole!.surfaceAt(...at))].toLowerCase()}`,
        points: [[p.ball[0], p.ball[2]], at, ...(left < 1 ? [] : [pin])],
        clubs: [id],
        strokes: left < 1 ? 1 : 2,
        expected:
          p.odds(at).strokes + (near ? clamp(near.expected - p.odds(spot(near)).strokes, 0, 0.15) : 0),
        open: true,
        closedBy: null,
        lead,
        lost: stray,
      };
      // Sensible is what the caddie says, safe the shorter one. What was called so before is the safer or the bolder of the two today.
      const others = lines.map((l) =>
        l.open && (own ? l.kind === 'smart' : l.kind === 'safe' && line.kind === 'safe')
          ? { ...l, kind: p.aside ? 'bold' : beside(l) }
          : l,
      );
      lines = [...others, line].sort(
        (a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || Number(b.open) - Number(a.open),
      );
    }
    return lines;
  }

  /** "Start it 12 yd left." where slope or wind asks for it. `led`: the aim is on that line already. */
  private lead(deg: number, d: number, led: boolean): string {
    const off = Math.tan((deg * Math.PI) / 180) * d;
    const { arc, plays } = this.aids;
    if (led || plays !== 'told' || (Math.abs(off) < Math.max(3.5, d * 0.03) && Math.abs(deg) < 5)) return '';
    const side = off > 0 ? 'right' : 'left';
    // Who sees the ball bend on the picture is told by how much; everybody else is to find that out.
    return arc === 'full'
      ? ` Start it ${text(long(Math.abs(off), this.settings.units))} ${side}.`
      : ` Start it to the ${side} of that.`;
  }

  /** One sentence about a line that is shut, and only one for each line and what shuts it. */
  private tellClosed(lines: PlayLine[]): void {
    let news: PlayLine | null = null;
    for (const l of lines) {
      const key = `${l.id} ${l.closedBy?.text}`;
      if (l.open || !l.closedBy || this.closedNow.has(key)) continue;
      this.closedNow.add(key);
      news ??= l;
    }
    if (news)
      this.emit({ type: 'say', text: closedWords(news.name, news.closedBy!.text), ref: news.closedBy!.ref });
  }

  /** The yardage book speaks when the caddie has nothing to remember. */
  private plainAdvice(p: Planner): HudState['advice'] {
    const u = this.settings.units;
    const { club: id, type, target } = p.idea;
    const base = { ref: null, club: id, type, target };
    if (p.onGreen) {
      const { green } = this.aids;
      if (green === 'fade' || green === 'walk' || !p.read) return null;
      const off =
        Math.tan(
          ((p.read.aimDeg - heading([p.ball[0], p.ball[2]], [this.pin[0], this.pin[2]])) * Math.PI) / 180,
        ) * p.toPin;
      const cups = Math.abs(off) / 0.108;
      const where =
        cups < 0.5
          ? 'Straight in'
          : green === 'grid'
            ? `It breaks ${cups < 2 ? 'a little ' : ''}to the ${off > 0 ? 'left' : 'right'}`
            : `Aim ${cups < 1.5 ? 'a cup' : cups < 6 ? `${Math.round(cups)} cups` : text(short(Math.abs(off), u))} ${off > 0 ? 'right' : 'left'}`;
      const slope = this.pin[1] - p.ball[1];
      const pace =
        Math.abs(slope) < 0.012 * p.toPin ? '' : slope > 0 ? ', and it is uphill' : ', and it is downhill';
      return { ...base, line: `${where}${pace}.` };
    }
    if (type === 'putt')
      return { ...base, line: `Putter. ${text(short(p.toPin, u))} to the flag over short grass.` };
    const name = club(id).name;
    const d = flat(p.ball, target);
    const pinShot = flat(target, this.pin) < 4;
    const shot = type === 'full' ? name : `${name}, ${SHOT_LABEL[type].toLowerCase()}`;
    const plays = p.playsTo(pinShot ? [this.pin[0], this.pin[2]] : target);
    const diff = Math.round((plays - d) / 0.9144);
    const reason = this.reason(p, target);
    const why =
      Math.abs(diff) < 4 || this.aids.plays === 'bare'
        ? ''
        : this.aids.plays === 'told'
          ? ` It plays ${text(long(plays, u))}${reason && `, ${reason}`}.`
          : reason && ` It is ${reason}.`;
    return {
      ...base,
      line:
        (p.aside
          ? `${shot} to the safe side of the flag, ${text(long(d, u))}.${why}`
          : pinShot
            ? `${shot}. ${text(long(d, u))} to the flag.${why}`
            : `${shot} to the ${SURFACE_LABEL[surfaceName(this.hole!.surfaceAt(...target))].toLowerCase()}, ${text(long(d, u))}. ${text(long(flat(target, this.pin), u))} will be left.`) +
        this.lead(p.lead, d, p.led),
    };
  }

  private reason(p: Planner, target: XZ): string {
    const rise = this.hole!.ground.height(...target) - p.ball[1];
    const parts: string[] = [];
    if (Math.abs(rise) > 3) parts.push(rise > 0 ? 'uphill' : 'downhill');
    const a =
      Math.cos(((this.wind.from - heading([p.ball[0], p.ball[2]], target)) * Math.PI) / 180) *
      this.wind.speed;
    if (Math.abs(a) > 1.2) parts.push(a > 0 ? 'into the wind' : 'wind behind');
    return parts.join(' and ');
  }

  /* Playing */

  private setStage(s: Stage): void {
    this.stage = s;
    this.dirty = true;
    this.hud = this.makeHud();
    this.emit({ type: 'stage', stage: s });
    this.emit({ type: 'hud' });
  }

  /** Put the golfer at the ball. */
  private stand(): void {
    const r = this.round;
    if (!r || !this.hole) return;
    const p = this.planner;
    const aim =
      p?.plan.aimDeg ?? heading([r.ball[0], r.ball[2]], this.hole.json.path[0] ?? [this.pin[0], this.pin[2]]);
    this.cast.ask('golfer', (g) => {
      g.setVisible(true);
      g.address(r.ball, aim, p?.plan.club ?? 'dr', p?.plan.type ?? 'full');
    });
  }

  /** Ready for the next stroke. */
  private toBall(): void {
    if (!this.round) return;
    const r = (this.round = S.address(this.round!));
    this.result = null;
    this.replaying = false;
    this.isFree = false;
    const near = flat(r.ball, this.pin);
    // Farther off the flag is what shows where the hole is; the ball may roll against the stick.
    this.flagIsOut = r.putting && near < 3;
    this.cast.ask('course', (c) => c.flagOut(this.flagIsOut));
    this.weather();
    const seed = hash(`${r.setup.seed}/${this.hole!.json.id}/lie/${S.current(r).strokes}`);
    this.planner = new Planner(
      this.sim!,
      r.ball,
      this.settings.difficulty,
      (aim) => this.sim!.lie(r.ball, aim, seed, this.lastShot?.r ?? null, this.settings.lefty),
      this.aids,
    );
    this.looked = 0;
    this.cast.place(r.ball);
    this.stand();
    this.world.focus.set(...r.ball);
    this.rig.lean = 0;
    this.rig.address(r.ball, this.planner.plan.aimDeg, this.planner.putting);
    this.planner.update(true);
    this.save();
    this.glances.touch();
    this.setStage('aim');
    this.draw();
    void this.think();
    void this.look();
  }

  /** Things of note close by go into the journal. */
  private async look(): Promise<void> {
    if (!this.round) return;
    const at = this.round.ball;
    const id = this.hole!.json.id;
    if (!this.graph.ready) {
      if (this.graph === this.diary.graph) this.diary.stood(id, at);
      return;
    }
    const sights = (await this.graph.sights?.(id).catch(() => [])) ?? [];
    for (const s of nearby(sights, [at[0], at[2]])) {
      if (this.seen.has(s.id)) continue;
      this.seen.add(s.id);
      await this.note(s.id, id, 'near');
    }
  }
  private readonly seen = new Set<string>();
  private readonly glances = new Glances();

  private async note(
    feature: string,
    hole: string,
    how: 'near' | 'eruption' | 'ball' | 'looked',
  ): Promise<void> {
    try {
      const entries = await this.graph.see(feature, hole, how);
      if (entries.length) this.tellFound(entries);
    } catch (e) {
      report('the journal', e);
    }
  }

  /** Aim arc, landing ellipse and putting grid. */
  private guide(): void {
    const p = this.planner;
    if (!p) return;
    p.update(true);
    this.draw();
  }

  private draw(): void {
    const p = this.planner!;
    const show = this.stage === 'aim' || this.stage === 'swing' || this.stage === 'intro';
    const l = p.landing();
    // Asked by the steam each frame, so that it closes again as soon as the ball is away.
    this.cast.ask('steam', (s) =>
      s.sight(() => (this.stage === 'aim' || this.stage === 'swing' ? (this.planner?.target ?? null) : null)),
    );
    this.cast.ask('guides', (g) => {
      const { arc, ring, green } = this.aids;
      if (p.plan.type === 'putt') {
        g.preview(null);
        const line =
          green === 'line' && p.preview ? this.lineOf(p.preview) : green === 'grid' ? this.offLine(p) : null;
        g.grid(show && this.gridOn ? { from: p.ball, to: this.pin, line, open: green !== 'line' } : null);
        g.target(null);
      } else {
        g.grid(null);
        g.preview(
          show
            ? {
                aimDeg: p.plan.aimDeg,
                track: arc === 'full' || arc === 'still' ? (p.preview?.track ?? null) : null,
                land: ring === 'none' ? null : l,
                start: arc === 'start' ? p.ball : null,
              }
            : null,
        );
        g.target(show ? p.target : null);
      }
    });
  }
  /** The player has walked round the green since the last stroke. */
  private walked = false;
  /** Seconds that the grid has been looked at from here. */
  private looked = 0;

  /** The grid of the green, by what the level shows of it: always, for a while, or only to those who walk. */
  private get gridOn(): boolean {
    const { green } = this.aids;
    return green === 'fade'
      ? this.isFree || this.looked < GLIMPSE
      : green !== 'walk' || this.isFree || this.walked;
  }

  /** What is shown before a stroke: that of the level, and what the player has set by hand. */
  get aids(): Aids {
    return aidsFor(this.settings.difficulty, this.settings.aids);
  }

  private lineOf(r: ShotResult): V3[] {
    const out: V3[] = [];
    const n = r.track.length / 4;
    const step = Math.max(1, Math.floor(n / 60));
    for (let i = 0; i < n; i += step)
      out.push([r.track[i * 4 + 1]!, r.track[i * 4 + 2]!, r.track[i * 4 + 3]!]);
    out.push(r.end);
    return out;
  }

  /** The way a putt sets off: a chalk line a few feet long. */
  private offLine(p: Planner): V3[] {
    const a = (p.plan.aimDeg * Math.PI) / 180;
    const l = clamp(p.toPin * 0.45, 0.8, 3.5);
    return [p.ball, [p.ball[0] + Math.sin(a) * l, p.ball[1], p.ball[2] - Math.cos(a) * l]];
  }

  private changed(byHand = true): void {
    const p = this.planner;
    if (!p) return;
    if (byHand) this.attend();
    this.lastTouch = performance.now();
    if (!this.isFree) this.rig.address(p.ball, p.plan.aimDeg, p.plan.type === 'putt');
    this.cast.ask('golfer', (g) => g.address(p.ball, p.plan.aimDeg, p.plan.club, p.plan.type));
    this.dirty = true;
  }

  private get canPlan(): Planner | null {
    return this.stage === 'aim' ? this.planner : null;
  }

  nudge(deg: number, metres = 0): void {
    this.canPlan?.nudge(deg, metres);
    this.changed();
  }

  aimAt(at: XZ): void {
    this.canPlan?.aimAt(at);
    this.changed();
  }

  /** Aim at what is under a point of the screen. */
  aimAtScreen(nx: number, ny: number): void {
    // A tap while the lens looks elsewhere only calls it back.
    const at = this.stage === 'aim' && !this.isFree && !this.rig.away ? this.rig.pick(nx, ny) : null;
    if (at && this.hole!.ground.contains(at[0], at[1], 8)) this.aimAt(at);
  }

  stepClub(d: -1 | 1): void {
    this.canPlan?.step(d);
    this.ears.play('ui-tick');
    this.changed();
  }

  setClub(id: ClubId): void {
    this.canPlan?.setClub(id);
    this.changed();
  }

  setType(t: ShotType): void {
    this.canPlan?.setType(t);
    this.changed();
  }

  setShape(shape: ShotPlan['shape'], height: ShotPlan['height']): void {
    this.canPlan?.shape(shape, height);
    this.changed();
  }

  setSand(sand: -1 | 0 | 1): void {
    this.canPlan?.dig(sand);
    this.changed();
  }

  takeAdvice(): void {
    const p = this.canPlan;
    if (!this.advice || !p || p.onGreen) return;
    p.touched = true;
    p.take(p.idea);
    this.changed();
  }

  /** A line of the hole map: its spot, its club and, on Casual, its lead. Returns the words about the lead for everybody else. */
  takeLine(l: PlayLine): string {
    const p = this.canPlan;
    const at = l.points[Math.min(1, l.points.length - 1)];
    if (!p || !at) return '';
    p.aimAt(at);
    // After the aim: a club that can be pitched looks at how far it has to go.
    if (l.clubs[0]) p.setClub(l.clubs[0]);
    const { idea } = p;
    if (l.lead) p.take({ club: p.plan.club, type: p.plan.type, target: at, lead: l.lead, astray: l.astray });
    const { led } = p;
    p.idea = idea;
    this.changed();
    return this.lead(l.lead ?? 0, flat(p.ball, at), led);
  }

  /** Club back, 0-1. */
  backswing(k: number): void {
    if (this.busy) return;
    if (this.stage === 'aim') this.setStage('swing');
    if (this.stage !== 'swing') return;
    this.attend();
    this.coming = false;
    this.rig.lean = k;
    this.cast.ask('golfer', (g) => g.backswing(Math.min(1, k)));
  }

  /** The hand is on its way to the ball: this share of the way, 0-1. The club comes down with it. */
  downswing(x: number): void {
    if (this.stage !== 'swing' || this.busy) return;
    this.coming = true;
    this.cast.ask('golfer', (g) => g.downswing(x));
  }
  /** The club is coming down with the hand, and meets the ball when the hand does. */
  private coming = false;

  /** A mark was passed on the way back: heard, and felt where the device can. */
  tick(m: Mark): void {
    this.ears.play(`ui-${m}`);
    buzz(MARKS[m], this.settings.buzz);
  }

  cancelSwing(): void {
    if (this.stage !== 'swing') return;
    this.coming = false;
    this.rig.lean = 0;
    this.cast.ask('golfer', (g) => g.cancel());
    this.setStage('aim');
  }

  get assist(): (typeof ASSIST)['standard'] {
    return ASSIST[this.settings.difficulty];
  }

  get tempo(): number {
    return this.rhythm.r;
  }

  /** Remember how this player swings. */
  learn(raw: number): void {
    this.rhythm = { r: learnRhythm(this.rhythm.r, raw, this.rhythm.n), n: this.rhythm.n + 1 };
    write('rhythm', JSON.stringify(this.rhythm));
  }

  /** `trace`: the way of the thumb, for the swing card. */
  hit(s: Swing & Partial<Stroke>, trace: SwingCard['trace'] = null): boolean {
    const p = this.planner;
    if (!p || !this.sim || (this.stage !== 'aim' && this.stage !== 'swing')) return false;
    // The picture is fading: the ball is about to lie somewhere else, or the clock to move on.
    if (this.busy) return false;
    if (p.lie.blocked && p.plan.type !== 'putt') {
      this.cancelSwing();
      this.emit({ type: 'say', text: 'There is no swing on this line. Turn the aim, or take a drop.' });
      return false;
    }
    const putt = p.plan.type === 'putt';
    this.isFree = false;
    this.round = S.strike(this.round!, putt);
    const seed = hash(`${this.round.setup.seed}/${this.hole!.json.id}/${S.current(this.round).strokes}`);
    this.setEnv();
    const plan = { ...p.plan };
    const out = this.sim.strike(plan, s, p.lie, seed);
    const mark = p.mark;
    this.result = this.sim.shoot(plan, s, p.ball, p.lie, seed);
    this.lastSwing = s;
    this.lastShot = { r: this.result, aim: p.plan.aimDeg, putt, plan: { ...p.plan } };
    let finish: Finish;
    if (putt) {
      this.side = this.result.side;
      const start = Math.sin((s.faceDeg * Math.PI) / 180) * p.toPin;
      finish = { side: this.side, start, length: p.toPin };
    } else {
      const straight = this.sim.preview({ ...plan, power: s.power }, p.ball, p.lie);
      this.side = this.sim.miss(plan, this.result, straight);
      finish = this.sim.finish(plan, s, out.launch, p.lie, this.result, straight);
    }
    const { lefty, difficulty } = this.settings;
    const words = strikeWords(s, putt, this.assist, finish, lefty);
    const shot = plan.type === 'full' || putt ? '' : `, ${SHOT_LABEL[plan.type].toLowerCase()}`;
    this.card = swingCard({
      plan,
      shot: `${nameOf(plan.club)}${shot}`,
      swing: s,
      words,
      trace,
      mark,
      launch: out.launch,
      result: this.result,
      finish,
      lie: { usual: p.lie, drawn: out.lie },
      level: difficulty,
      lefty,
    });
    this.struck = false;
    this.playT = 0;
    this.event = 0;
    this.flying = '';
    // The hand has brought the club down already, or the golfer still has to swing it.
    const { coming } = this;
    this.coming = false;
    this.impactIn = coming ? 0 : 0.12;
    this.setStage('flight');
    this.cast.ask('guides', (g) => {
      g.preview(null);
      g.target(null);
      if (this.aids.green !== 'line') g.grid(null);
    });
    this.cast.ask('golfer', (g) => {
      // The club decides when it meets the ball, but never leaves the game waiting.
      this.impactIn = coming ? 0.05 : 1.6;
      g.strike(Math.min(1, s.power), () => (this.impactIn = 0));
    });
    write('played', '1');
    this.emit({ type: 'strike', words, swing: s, putt });
    return true;
  }

  private impact(): void {
    const s = this.lastShot!;
    this.struck = true;
    this.impactIn = Infinity;
    this.rig.lean = 0;
    this.rig.follow(s.r, s.aim, s.putt);
    this.ears.strike(s.plan.club, this.lastSwing!, s.r.start);
    if (!this.replaying)
      buzz(strikeBuzz(this.lastSwing!, s.putt, this.card?.finish.bladed), this.settings.buzz);
    if (!s.putt) {
      const surface = this.planner?.lie.surface ?? Surface.fairway;
      const kind =
        surface === Surface.sand ? 'sand' : surface === Surface.tee && s.plan.club === 'dr' ? null : 'turf';
      if (kind)
        this.cast.ask('effects', (e) => e.burst(kind, s.r.start, 26 * (this.lastSwing?.power ?? 1), s.aim));
    }
    this.cast.ask('ball', (b) => (b.tracer = !s.putt));
  }

  /** Straight to the end of what is on screen. */
  skip(): void {
    if (this.stage === 'intro') this.afterIntro();
    else if (this.stage === 'flight' && this.struck && this.result)
      this.playT = Math.max(this.playT, this.result.duration - 0.05);
  }

  /** The sight has been seen: now the way to the green. */
  private overHole(): void {
    if (this.fade.then) return;
    // Where the design leads from the opening view into the hole, nothing comes between the two.
    if (this.rig.leads) {
      this.rig.flyover(this.round!.ball);
      this.dirty = true;
      return;
    }
    this.fadeTo(0, 0.3, () => {
      // Skipped meanwhile: another fade is on its way to the ball.
      if (this.stage !== 'intro' || this.fade.then) return;
      this.rig.flyover(this.round!.ball);
      this.dirty = true;
      this.fadeTo(1, 0.45);
    });
  }

  /** Asked for again at every step until the ball is there: one that is under way is left to end. */
  private afterIntro(): void {
    if (this.stage === 'intro' && this.fade.then !== this.toTee) this.fadeTo(0, 0.22, this.toTee);
  }
  private readonly toTee = (): void => {
    if (this.stage !== 'intro') return;
    // Old Faithful has been seen from the tee. The hole is played toward its next time.
    const later = this.geysers?.meanwhile(this.round!.clock);
    if (later) {
      this.round = S.pass(this.round!, later.seconds);
      this.tickGeysers(true);
    }
    this.rig.cut();
    this.toBall();
    if (later)
      this.emit({
        type: 'say',
        text: `${duration(later.seconds)} later. ${later.name} goes again while you play.`,
      });
    this.fadeTo(1, 0.4);
  };

  replay(): void {
    if (this.stage !== 'aim' || !this.lastShot) return;
    this.result = this.lastShot.r;
    this.replaying = true;
    this.playT = 0;
    this.event = 0;
    this.cast.ask('golfer', (g) => {
      g.address(
        this.lastShot!.r.start,
        this.lastShot!.aim,
        this.lastShot!.plan.club,
        this.lastShot!.plan.type,
      );
      g.react('watch');
    });
    this.rig.address(this.lastShot.r.start, this.lastShot.aim, this.lastShot.putt);
    this.rig.cut();
    this.cast.place(this.lastShot.r.start);
    this.setStage('flight');
    this.cast.ask('guides', (g) => {
      g.preview(null);
      g.target(null);
      g.grid(null);
    });
    this.struck = false;
    this.impactIn = 0.7;
  }

  /** Escape or Back during a replay: straight back to the ball. */
  endReplay(): boolean {
    if (!this.replaying || (this.stage !== 'flight' && this.stage !== 'rest')) return false;
    if (!this.fade.then) this.go(() => this.toBall());
    return true;
  }

  /* Ball in the air */

  private fly(dt: number): void {
    if (!this.struck) {
      this.impactIn -= dt;
      if (this.impactIn <= 0) this.impact();
      return;
    }
    const r = this.result!;
    const i = Math.min(r.track.length / 4 - 2, Math.max(0, Math.floor(this.playT * 120))) * 4;
    const b: V3 = [r.track[i + 1]!, r.track[i + 2]!, r.track[i + 3]!];
    const v = Math.hypot(r.track[i + 5]! - b[0], r.track[i + 6]! - b[1], r.track[i + 7]! - b[2]) * 120;
    // Hold the breath near the hole; do not make anyone watch a long roll in full.
    const close = flat(b, this.pin) < 2 && v < 4 && b[1] - this.pin[1] < 0.3;
    const down = this.event > 0 && !this.lastShot!.putt ? this.playT - (r.events[0]?.t ?? 0) : 0;
    const pace = close ? (this.rig.still ? 1 : 0.6) : rollPace(down);
    this.playT = Math.min(r.duration, this.playT + dt * pace);
    this.cast.ask('ball', (a) => a.show(r, this.playT));
    this.rig.setShotTime(this.playT);
    if (this.playT > 1.2 || this.lastShot!.putt) this.world.focus.set(...b);
    while (this.event < r.events.length && r.events[this.event]!.t <= this.playT)
      this.happen(r.events[this.event++]!, r);
    this.flown(b);
    if (this.playT >= r.duration - 1e-6) {
      this.restT = 0;
      this.setStage('rest');
      if (!this.replaying) this.atRest(r);
    }
  }

  private happen(e: ShotResult['events'][number], r: ShotResult): void {
    this.cast.burst(e, r);
    this.ears.event(e);
    if (e.kind === 'herd' || e.kind === 'bounce' || e.kind === 'sand')
      this.disturb(e.at, e.kind === 'herd' ? e.ref : undefined);
  }

  /** A ball among animals: they look up, then walk away from it. `hit`: the herd it struck. */
  private disturb(at: V3, hit?: string): void {
    if (this.replaying) return;
    this.herds = this.herds.map((h) => {
      if (h.id !== hit && herdGap(h, at[0], at[2]) > 6) return h;
      const away = Math.atan2(h.at[0] - at[0], h.at[1] - at[2]);
      const to: XZ = [
        clamp(h.at[0] + Math.sin(away) * 60, -480, 480),
        clamp(h.at[1] + Math.cos(away) * 60, -480, 480),
      ];
      this.cast.ask('wildlife', (w) => w.startle(h.id, [at[0], at[2]], to));
      this.ears.herd(h.species, [h.at[0], this.hole!.ground.height(...h.at), h.at[1]]);
      return { ...h, at: to };
    });
  }

  private flown(b: V3): void {
    const r = this.result!;
    if (this.lastShot!.putt) return;
    const u = this.settings.units;
    const d = text(long(flat(r.start, b), u));
    if (d !== this.flying) {
      this.flying = d;
      this.dirty = true;
    }
  }

  private atRest(r: ShotResult): void {
    const good = r.holed
      ? 'holed'
      : r.penalty
        ? 'bad'
        : r.endSurface === Surface.green ||
            (r.endSurface === Surface.fairway && !this.lastShot!.putt) ||
            flat(r.end, this.pin) < 1.5
          ? 'good'
          : 'watch';
    this.cast.ask('golfer', (g) => g.react(good));
  }

  private rest(dt: number): void {
    this.restT += dt;
    const r = this.result!;
    const pause = this.replaying ? 0.6 : r.holed ? 2.4 : this.lastShot!.putt ? 0.9 : 1.5;
    if (this.restT < pause || this.fade.then) return;
    this.restT = -Infinity;
    if (this.replaying) {
      this.go(() => this.toBall());
      return;
    }
    this.settle(r);
  }

  private settle(r: ShotResult): void {
    const before = this.round!;
    const stroke = S.current(before).strokes;
    // Asked again now: a herd may have moved or a geyser stopped while the ball was in the air.
    const ruling = rule(
      this.sim!.relief(r),
      r.end,
      r.endSurface,
      this.herds,
      (x, z) => this.hole!.surfaceAt(x, z),
      this.settings.units,
    );
    this.round = S.walk(
      S.settle(before, { holed: r.holed, end: r.end, endSurface: r.endSurface, ruling }),
      flat(r.start, r.end),
    );
    this.record(r, stroke, before.clock, ruling);
    if (this.nearGreen(this.round.ball)) this.geysers?.arrive(this.round.clock);
    if (ruling?.herd) this.herdMovesOff(ruling.herd, r.end);
    this.walked = false;
    this.save();
    if (this.round.phase === 'holed') {
      const s = S.current(this.round);
      if (ruling) this.emit({ type: 'ruling', ruling });
      void this.holedOut(s);
      return;
    }
    if (ruling) {
      this.emit({ type: 'ruling', ruling });
    }
    this.go(() => this.toBall());
  }

  /** Fade when the walk is long, glide when it is not. */
  private go(then: () => void): void {
    const cam = this.world.camera.position;
    const b = this.round!.ball;
    const far = Math.hypot(cam.x - b[0], cam.z - b[2]) > 16 || this.rig.still || this.due !== null;
    if (!far) {
      then();
      return;
    }
    this.fadeTo(0, 0.28, () => {
      if (this.due) this.meet(this.due);
      this.rig.cut();
      then();
      this.fadeTo(1, 0.4);
    });
  }

  /** After relief the herd has moved on, so nobody is stuck behind it. */
  private herdMovesOff(id: string, from: V3): void {
    this.herds = this.herds.map((h) => {
      if (h.id !== id) return h;
      const away = Math.atan2(h.at[0] - from[0], h.at[1] - from[2]);
      const d = h.keep + h.radius + 30;
      const at: XZ = [
        clamp(from[0] + Math.sin(away) * d, -480, 480),
        clamp(from[2] + Math.cos(away) * d, -480, 480),
      ];
      return { ...h, at };
    });
    this.cast.herds(this.herds);
  }

  private tellFound(entries: JournalEntry[]): void {
    if (entries.some((e) => e.state === 'found')) this.ears.play('found');
    this.emit({ type: 'found', entries });
  }

  private record(r: ShotResult, stroke: number, clock: number, ruling: Ruling | null): void {
    const p = this.planner;
    if (!p) return;
    const rec: ShotRecord = {
      hole: this.hole!.json.id,
      stroke,
      club: p.plan.club,
      type: p.plan.type,
      lie: p.lie,
      from: p.ball,
      target: p.target,
      toPin: p.toPin,
      swing: this.lastSwing!,
      wind: { speed: this.wind.speed, from: this.wind.from },
      result: { ...r, side: this.side },
      ...(ruling?.strokes && { lost: { by: ruling.kind as Penalty | 'edge', drop: ruling.drop } }),
      clock,
    };
    const me = this.entered;
    this.graph.shot(rec).then(
      (a) => {
        if (a.id) this.lastShotRef = { label: 'Shot', id: a.id };
        if (a.found.length) this.tellFound(a.found);
        if (me !== this.entered || !a.herdsMoved.length) return;
        const moved = new Map(a.herdsMoved.map((h) => [h.id, h]));
        const now = [
          ...(this.due ?? this.herds).filter((h) => !moved.has(h.id)),
          ...a.herdsMoved.filter((h) => h.hole === this.hole!.json.id),
        ];
        if (this.due) this.due = now;
        else {
          this.cast.herds((this.herds = now));
          // Already at the ball: the way is open or closed by where they stand now.
          this.setEnv();
          if (this.stage === 'aim') void this.think();
        }
        this.dirty = true;
      },
      (e) => report('the graph', e),
    );
  }

  private async holedOut(s: S.HoleScore): Promise<void> {
    const r = this.round!;
    const tee = S.teeFor(this.cardMap.get(s.hole)!, r.setup.tee);
    const difficulty = s.eased ?? this.settings.difficulty;
    const before = bestScore(s.hole, tee, difficulty);
    if (!s.pickedUp) setBest(s.hole, tee, difficulty, s.strokes);
    this.round = S.remember(r, before);
    this.save();
    void this.graph.finishHole(s.hole, s.strokes, s.putts).catch((e: unknown) => report('the graph', e));
    this.showCard();
  }

  /** The card of the hole just finished, now or after a break. */
  private showCard(): void {
    const r = this.round!;
    const s = S.current(r);
    // On Casual it stays while the ball rolls.
    this.cast.ask('guides', (g) => g.grid(null));
    this.rig.farewell();
    this.setStage('holed');
    this.emit({
      type: 'holed',
      score: s,
      card: this.cardMap.get(s.hole)!,
      last: r.index + 1 >= r.setup.holes.length,
      best: s.before ?? null,
    });
  }

  /** From the card to the next tee, or to the recap. */
  async next(choice?: string): Promise<void> {
    let r = this.round!;
    // Asked once more, because the next hole could not be loaded.
    if (r.phase === 'arrive') return this.enter();
    if (r.phase !== 'holed') return;
    if (choice) r = S.choose(r, choice, this.cardMap.get(choice)?.par ?? 4);
    r = this.round = S.nextHole(r);
    this.save();
    if (r.phase === 'finished') {
      let recap = null;
      // Carried on from the last card right after the start: without the graph there is no story to tell.
      for (let i = 0; i < 16 && this.carried && this.graphState === 'loading'; i++) await sleep(250);
      try {
        recap = await Promise.race([this.graph.finishRound(), sleep(6000).then(() => null)]);
      } catch (e) {
        report('the recap', e);
      }
      this.emit({ type: 'finished', round: r, recap });
      return;
    }
    await this.enter();
  }

  /** Where the road leads from the hole just played: hole ids, nearest first. */
  async ways(): Promise<(Omit<Way, 'miles'> & { miles: number | null })[]> {
    const r = this.round!;
    const left = r.setup.holes.slice(r.index + 1);
    if (!left.length) return [];
    // Carried on from here right after the start, the graph is only moments behind.
    for (let i = 0; i < 10 && this.carried && r.setup.mode === 'loop' && this.graphState === 'loading'; i++)
      await sleep(250);
    if (this.graph.ready && r.setup.mode === 'loop') {
      try {
        const roads = await Promise.race([
          this.graph.roads(r.setup.holes[r.index]!),
          sleep(1500).then(() => []),
        ]);
        const open = roads.filter((x) => left.includes(x.hole));
        if (open.length) return open;
      } catch (e) {
        report('the road map', e);
      }
    }
    return left.map((hole) => ({ hole, miles: null, via: [], feet: [] }));
  }

  pickUp(): void {
    if (this.stage !== 'aim' && this.stage !== 'intro') return;
    this.round = S.pickUp(this.round!);
    this.save();
    void this.holedOut(S.current(this.round));
  }

  drop(): void {
    if (this.stage !== 'aim' || this.busy) return;
    const r = this.round!;
    const ruling = rule(
      this.sim!.unplayable(r.ball, this.lastShot?.r.start ?? r.ball),
      r.ball,
      r.surface,
      this.herds,
      (x, z) => this.hole!.surfaceAt(x, z),
      this.settings.units,
    )!;
    this.round = S.takeDrop(r, ruling);
    this.emit({ type: 'ruling', ruling });
    if (this.round.phase === 'holed') void this.holedOut(S.current(this.round));
    else {
      this.busy = true;
      this.go(() => {
        this.busy = false;
        if (this.stage === 'aim') this.toBall();
      });
    }
  }
  /** A drop or a wait is under way: no second one, and no swing, until the ball is at rest again. */
  private busy = false;

  /* Time */

  private nearGreen(at: V3): boolean {
    return this.hole!.surfaceAt(at[0], at[2]) === Surface.green || flat(at, this.pin) < NEAR_GREEN;
  }

  private erupting(): GeyserDef[] {
    return this.geysers && this.round ? this.geysers.erupting(this.round.clock) : [];
  }

  /** Seconds until what "Wait" is waiting for, and what to call it. */
  private waiting(): { seconds: number; label: string; why: string } | null {
    const t = this.round?.clock ?? 0;
    const n = this.geysers?.watch(t);
    if (!n) return null;
    const s = n.at - t;
    if (s >= 45 * 60) return { seconds: 300, label: 'Wait 5 min', why: '' };
    return n.kind === 'end'
      ? { seconds: s + 5, label: 'Wait it out', why: `${n.name} has stopped` }
      : { seconds: Math.max(5, s - 6), label: 'Wait for it', why: `${n.name} is about to go` };
  }

  async wait(until: 'event' | 'five'): Promise<void> {
    if (this.stage !== 'aim' || this.busy) return;
    const w = until === 'event' ? this.waiting() : null;
    const s = w ? w.seconds : 300;
    const me = this.entered;
    this.busy = true;
    this.dirty = true;
    await new Promise<void>((done) => this.fadeTo(0, 0.35, done));
    this.busy = false;
    if (me !== this.entered || !this.round) return;
    if (this.stage === 'aim') {
      this.round = S.pass(this.round, s);
      this.tickGeysers(true);
      this.toBall();
      this.emit({
        type: 'say',
        text: `${s < 60 ? 'A moment' : duration(s)} later.${w?.why ? ` ${w.why}.` : ''}`,
      });
    }
    this.fadeTo(1, 0.6);
  }

  private tickGeysers(quiet = false): void {
    const g = this.geysers;
    if (!g || !this.hole) return;
    const t = this.round?.clock ?? this.world.time;
    for (const e of g.step(t)) {
      const def = this.hole.json.geysers!.find((x) => x.id === e.id)!;
      if (!this.round || this.stage === 'title') continue;
      if (e.kind !== 'preplay') {
        this.setEnv();
        const hole = this.hole.json.id;
        const told = this.graph.eruption(e.id, hole, t, e.kind);
        told
          .then(async () => {
            const f = await this.graph.forecasts?.(hole, t);
            if (f && this.hole?.json.id === hole) this.forecasts = f;
            this.dirty = true;
          })
          .catch((x: unknown) => report('the graph', x));
        if (e.kind === 'began') {
          void this.note(e.id, this.hole.json.id, 'eruption');
          if (!quiet && this.stage !== 'intro') void this.goingUp(def, told);
        }
        if (this.stage === 'aim') void this.think();
      }
      this.dirty = true;
    }
    for (const def of this.hole.json.geysers ?? []) {
      const power = g.power(def.id, t);
      const splashes = g.preplay(def.id, t);
      this.cast.ask('geysers', (a) => (a.setPower(def.id, power), a.setPreplay(def.id, splashes)));
      this.ears.geyser(def.id, [def.at[0], this.hole.ground.height(...def.at), def.at[1]], power, splashes);
    }
  }

  /** "Why?" stands beside it only where the graph has an answer, and the sentence does not wait long for that. */
  private async goingUp(def: GeyserDef, told: Promise<void>): Promise<void> {
    const ref: Ref = { label: 'Feature', id: def.id };
    const me = this.entered;
    const chain = await Promise.race([told.then(() => this.graph.why(ref)), sleep(700).then(() => [])]).catch(
      () => [],
    );
    if (me === this.entered && this.round)
      this.emit({ type: 'say', text: `${def.name} is going up.`, ref: chain.length > 1 ? ref : null });
  }

  /** Ground shut for now, for the hole map. */
  closures(): { at: XZ; radius: number; text: string }[] {
    const wet = this.erupting().map((g) => ({
      at: g.at,
      radius: splashRadius(g),
      text: `${g.name} is erupting`,
    }));
    return [
      ...wet,
      ...this.herds.map((h) => ({ at: h.at, radius: h.radius + h.keep, text: `Give ${h.name} room` })),
    ];
  }

  /* Looking */

  freeLook(on: boolean): void {
    if (this.stage !== 'aim' || !this.planner || on === this.isFree) return;
    this.isFree = on;
    this.attend();
    if (on) {
      this.rig.free(this.planner.ball, this.planner.plan.aimDeg);
      if (this.planner.putting) this.walked = true;
      this.looked = 0;
    } else this.rig.address(this.planner.ball, this.planner.plan.aimDeg, this.planner.putting);
    this.guide();
    this.dirty = true;
  }

  get free(): boolean {
    return this.isFree;
  }

  orbit(yaw: number, pitch: number, zoom: number): void {
    const o = this.rig.orbit;
    o.yaw = (o.yaw + yaw + 360) % 360;
    o.pitch = clamp(o.pitch + pitch, 0.03, 1.45);
    o.dist = clamp(o.dist * zoom, 2.2, 70);
    this.lastTouch = performance.now();
  }

  /* Settings */

  change(patch: Partial<Settings>): void {
    const was = this.settings.difficulty;
    this.settings = { ...this.settings, ...patch };
    saveSettings(this.settings);
    if (patch.quality) liftCeiling();
    this.ears.volume(this.settings.volume);
    if (patch.units) this.speak(patch.units);
    if (this.world && this.cast && this.rig) {
      this.lefty();
      if (patch.units) this.cast.ask('course', (a) => a.units(patch.units!));
      if ('difficulty' in patch && this.hole) {
        this.sim = new Sim(this.hole, this.pin, this.settings.difficulty);
        this.setEnv();
        if (this.round) this.round = S.eased(this.round, was, this.settings.difficulty);
      }
      if (this.stage === 'aim' && patch.units) void this.think();
      if (this.stage === 'aim' && ('lefty' in patch || 'difficulty' in patch || 'aids' in patch)) {
        if ('lefty' in patch) this.stand();
        this.toBall();
        this.rig.cut();
      }
      this.dirty = true;
    }
  }

  /* Interface state */

  private makeHud(): HudState {
    const r = this.round;
    const h = this.hole;
    const card = r && this.cardMap.get(S.current(r).hole);
    const u = this.settings.units;
    const p = this.planner;
    const base: HudState = {
      stage: this.stage,
      hole: card ?? null,
      sight: (this.rig?.mode === 'sight' && h?.json.sight?.name) || null,
      yards: 0,
      tee: r?.setup.tee ?? 'white',
      stroke: r ? (r.phase === 'holed' || r.phase === 'finished' ? S.current(r).strokes : S.strokeNo(r)) : 1,
      toPar: null,
      putting: false,
      toPin: { n: '', unit: '' },
      playsLike: null,
      rise: '',
      lie: '',
      lieCost: '',
      blocked: false,
      wind: { n: '', unit: '', turn: 0, words: '', calm: true },
      club: { id: '7i', name: '', short: '', reach: '' },
      type: { id: 'full', label: 'Full' },
      types: [],
      shape: 0,
      height: 0,
      advice: null,
      geyser: null,
      result: null,
      free: this.isFree,
      away: this.rig?.away ?? false,
      ballAt: this.rig?.ballAt ?? [0.5, 0.75],
      canReplay: this.lastShot !== null,
      card: this.card !== null,
      teach: read('swung') === null && this.settings.swing === 'flick',
    };
    if (!r || !h || !card) return base;
    base.yards = card.yards[S.teeFor(card, r.setup.tee)] ?? 0;
    const t = S.totals(r.scores);
    base.toPar = t.holes ? t.toPar : null;
    base.geyser = this.geyserLine();
    if (this.result && (this.stage === 'flight' || this.stage === 'rest'))
      base.result = this.resultText(this.result);
    if (!p || !this.sim) return base;
    const d = p.toPin;
    base.putting = p.putting;
    base.toPin = base.putting ? short(d, u) : long(d, u);
    const pl = base.putting ? short(p.plays, u) : long(p.playsTo([this.pin[0], this.pin[2]]), u);
    const { plays } = this.aids;
    base.playsLike = pl.n !== base.toPin.n && plays === 'told' ? pl : null;
    const rise = this.pin[1] - p.ball[1];
    if (plays !== 'bare' && Math.abs(rise) > (base.putting ? 0.03 : 1.5)) {
      base.rise = base.putting
        ? `${u === 'yards' ? `${Math.round(Math.abs(rise) / 0.0254)} in` : `${Math.round(Math.abs(rise) * 100)} cm`} ${rise > 0 ? 'uphill' : 'downhill'}`
        : `${text(short(Math.abs(rise), u))} ${rise > 0 ? 'up' : 'down'}`;
    }
    base.lie = p.lie.label;
    base.lieCost = this.costWords(p);
    base.blocked = p.lie.blocked;
    const w = windSpeed(this.wind.speed, u);
    base.wind = {
      ...w,
      turn: (this.wind.from + 180 - p.plan.aimDeg + 720) % 360,
      words: windWords(this.wind.from, p.plan.aimDeg, this.wind.speed),
      calm: this.wind.speed < 0.7,
    };
    const c = club(p.plan.club);
    base.club = {
      id: c.id,
      name: c.name,
      short: c.short,
      reach:
        p.plan.type === 'putt'
          ? `Full pull ${text(short(p.plan.puttRange!, u))}`
          : `Full ${p.plan.type === 'full' ? 'swing' : SHOT_LABEL[p.plan.type].toLowerCase()} ${text(long(p.full, u))}`,
    };
    base.type = { id: p.plan.type, label: SHOT_LABEL[p.plan.type] };
    base.types = p.types.map((id) => ({ id, label: SHOT_LABEL[id] }));
    base.shape = p.plan.shape;
    base.height = p.plan.height;
    base.advice = this.advice;
    return base;
  }

  /** What the lie takes off the stroke, as far as the level says: "21 yd short", "12 to 30 yd short", or nothing. */
  private costWords(p: Planner): string {
    const c = this.aids.lie === 'words' ? null : p.cost;
    if (!c) return '';
    const u = this.settings.units;
    const n = (m: number) => Number(long(Math.abs(m), u).n);
    const unit = long(0, u).unit;
    const usual = (c.least + c.most) / 2;
    if (this.aids.lie === 'exact' || n(c.least) === n(c.most))
      return n(usual) < 2 ? '' : `${n(usual)} ${unit} ${usual > 0 ? 'short' : 'long'}`;
    const range =
      c.least > 0
        ? `${n(c.least)} to ${n(c.most)} ${unit} short`
        : c.most < 0
          ? `${n(c.most)} to ${n(c.least)} ${unit} long`
          : `Up to ${n(c.most)} ${unit} short`;
    return c.jump ? `${range}, or it jumps ${n(c.jump[0])} to ${n(c.jump[1])} ${unit}` : range;
  }

  private geyserLine(): HudState['geyser'] {
    const g = this.geysers;
    const t = this.round?.clock ?? 0;
    const n = g?.watch(t);
    if (!g || !n) return null;
    const on = n.kind === 'end';
    const splashing = g.preplay(n.id, t) || g.sign(n.id, t) !== null;
    const f = this.forecasts.find((x) => x.geyser === n.id) ?? null;
    // Rare geysers with nothing to say stay out of the way.
    if (!on && !splashing && !f && !g.forecast(n.id, t)) return null;
    return {
      text: notice(g, n.id, n.name, t, f, this.aside(n.vent)),
      state: on ? 'erupting' : splashing ? 'preplay' : 'quiet',
      ref: f?.ref ?? { label: 'Feature', id: n.id },
      wait: this.busy ? null : (this.waiting()?.label ?? null),
    };
  }

  /** Where to turn to see a geyser that is not in the picture. */
  private aside(at: XZ): string {
    const { position: eye, fov, aspect } = this.world.camera;
    const [dx, dz] = [at[0] - eye.x, at[1] - eye.z];
    const off = Math.atan2(this.facing.x * dz - this.facing.z * dx, this.facing.x * dx + this.facing.z * dz);
    if (Math.abs(off) < Math.atan(Math.tan((fov * Math.PI) / 360) * aspect)) return '';
    return Math.abs(off) > 2.4 ? 'behind you' : off > 0 ? 'to your right' : 'to your left';
  }

  private resultText(r: ShotResult): HudState['result'] {
    const u = this.settings.units;
    if (this.lastShot?.putt) {
      if (this.stage !== 'rest') return null;
      return r.holed
        ? { big: 'In', small: '' }
        : { big: text(short(flat(r.end, this.pin), u)), small: 'to the hole' };
    }
    if (this.stage !== 'rest') return this.struck ? { big: this.flying, small: '' } : null;
    if (r.holed) return { big: 'Holed', small: `from ${text(long(flat(r.start, this.pin), u))}` };
    const where = SURFACE_LABEL[surfaceName(r.endSurface)].toLowerCase();
    return {
      big: text(long(flat(r.start, r.end), u)),
      small: `Carry ${text(long(r.carry || 0, u))}, ${r.endSurface === Surface.green ? `${text(short(flat(r.end, this.pin), u))} from the hole` : `in the ${where}`}`,
    };
  }

  /** A look up from the ball at the sight of the hole, when there is a moment for it. */
  private glance(dt: number): void {
    const p = this.planner;
    const { vent, still } = this.rig;
    if (!p) return;
    const jet = vent ? (this.geysers?.power(vent, this.round!.clock) ?? 0) : null;
    const place = p.putting ? 'green' : S.current(this.round!).strokes === 0 ? 'tee' : null;
    this.glances.step(dt, place, jet, still, this.rig);
  }

  /* Loop */

  private fadeTo(to: number, time: number, then: (() => void) | null = null): void {
    const f = this.fade;
    const old = f.then;
    f.from = this.world.post.fade;
    f.to = to;
    f.t = 0;
    f.time = this.rig?.still ? 0.05 : time;
    f.then = then;
    // Whoever waited for the fade that this one replaces must not wait for ever.
    old?.();
  }

  private fadeOut(): Promise<void> {
    return new Promise((r) => this.fadeTo(0, 0.3, r));
  }

  /** Advance the whole world by `dt` seconds. */
  step(dt: number): void {
    if (!this.hole || !this.cast) return;
    const f = this.fade;
    if (f.t < 1) {
      f.t = Math.min(1, f.t + dt / f.time);
      this.world.post.fade = f.from + (f.to - f.from) * smooth(0, 1, f.t);
      if (f.t >= 1) {
        const then = f.then;
        f.then = null;
        then?.();
      }
    }
    if (
      this.round &&
      !this.paused &&
      (this.stage === 'aim' ||
        this.stage === 'flight' ||
        this.stage === 'swing' ||
        this.stage === 'rest' ||
        this.stage === 'intro')
    )
      this.round = S.pass(this.round, dt);
    if (!this.paused || this.stage === 'title') this.tickGeysers();
    if (this.stage === 'intro' && this.rig.progress >= 1) {
      if (this.rig.mode === 'sight') this.overHole();
      else this.afterIntro();
    } else if (this.stage === 'flight') this.fly(dt);
    else if (this.stage === 'rest') this.rest(dt);
    if (this.stage === 'aim' && this.planner?.update(performance.now() - this.lastTouch > 160)) this.draw();
    if (this.stage === 'aim' && this.planner?.putting && !this.paused && !this.isFree) {
      const was = this.gridOn;
      this.looked += dt;
      if (was !== this.gridOn) this.draw();
    }
    if (this.stage === 'aim' && !this.paused && !this.isFree && !this.busy && this.fade.t >= 1)
      this.glance(dt);
    this.rig.update(dt);
    if (this.rig.away !== this.hud.away) this.dirty = true;
    this.clearing();
    this.world.update(dt);
    const c = this.world.camera;
    c.getWorldDirection(this.facing);
    this.ears.update(
      dt,
      [c.position.x, c.position.y, c.position.z],
      (Math.atan2(this.facing.x, -this.facing.z) * 180) / Math.PI,
    );
    this.hudT += dt;
    if (this.dirty || this.hudT > 0.5) {
      this.hudT = 0;
      this.dirty = false;
      this.hud = this.makeHud();
      this.emit({ type: 'hud' });
    }
  }

  /** Nothing that grows may stand between the player and the lens, or hide the ball. */
  private clearing(): void {
    const b =
      this.round && this.stage !== 'title' && this.stage !== 'intro' ? this.cast.parts.ball?.position : null;
    this.cast.ask(
      'forest',
      (f) =>
        (f.keepClear = b ? this.clearAt.set(b[0], b[1] + (this.stage === 'flight' ? 0 : 0.9), b[2]) : null),
    );
    this.cast.ask('grass', (g) => (g.keepClear = b ? this.clearAt : null));
  }
  private readonly clearAt = new Vector3();

  start(): void {
    if (this.gone) return;
    const frame = (now: number) => {
      this.raf = requestAnimationFrame(frame);
      const ms = now - this.lastFrame;
      this.lastFrame = now;
      const drew = this.drew;
      this.drew = false;
      if (document.hidden || !this.hole || this.stage === 'loading') return;
      if (drew) this.governor.frame(ms, this.work);
      const idle =
        (this.stage === 'aim' || this.stage === 'title') &&
        now - this.lastTouch > 1500 &&
        !this.rig.away &&
        this.world.quality.tier !== 'high';
      this.acc += Math.min(0.1, ms / 1000);
      if (idle && !idleFrame(this.acc)) return;
      const dt = this.acc;
      this.acc = 0;
      if (this.covered) return;
      const from = performance.now();
      this.step(dt);
      this.world.render();
      this.drew = true;
      this.work = performance.now() - from;
      if (this.lighter && this.stage === 'aim' && !this.paused) {
        this.lighter = false;
        told();
        this.emit({
          type: 'say',
          text: 'The picture was too heavy for this device, so it is lighter now. You can change it in the settings.',
        });
      }
    };
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(frame);
  }
  private acc = 0;

  stop(): void {
    cancelAnimationFrame(this.raf);
  }

  /** Tests: run the world forward without waiting for it. */
  advance(ms: number, render = false): void {
    const n = Math.max(1, Math.round(ms / 1000 / (2 * STEP)));
    for (let i = 0; i < n; i++) this.step(2 * STEP);
    if (render) this.world.render();
  }

  /** Tests and links: straight to the first tee of a hole. */
  async goto(id: string, tee: TeeId = 'white', seed = 1): Promise<void> {
    await this.begin({ mode: 'hole', holes: [id], tee, difficulty: this.settings.difficulty, seed });
    this.skip();
    this.advance(400);
  }

  /** For tests: carry on from anywhere on the hole. */
  debugPlace(at: V3): void {
    this.round = {
      ...S.address(this.round!),
      ball: at,
      surface: this.hole!.surfaceAt(at[0], at[2]),
      putting: this.hole!.surfaceAt(at[0], at[2]) === Surface.green,
    };
    this.rig.cut();
    this.toBall();
  }

  get debug(): { pin: V3; wind: { from: number; speed: number }; lie: Lie | null } {
    return { pin: this.pin, wind: this.wind, lie: this.planner?.lie ?? null };
  }

  touched(): void {
    this.lastTouch = performance.now();
    this.attend();
  }

  /** The hand is at work: the lens stays with the ball, or comes back to it. */
  attend(): void {
    this.glances.touch();
    this.rig.lookBack();
  }
}
