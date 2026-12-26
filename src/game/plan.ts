/** What the player means to do next: club, shot, aim point and power, with the preview that follows from them. */
import { along, heading } from '../course/hole.ts';
import { Surface, isThermal, isWater, type SurfaceId } from '../course/surfaces.ts';
import type { XZ } from '../course/types.ts';
import { perfect, SPARE } from '../physics/index.ts';
import { AIDS, type Aids } from './aids.ts';
import type { Club, ClubId, Difficulty, Lie, ShotPlan, ShotResult, ShotType, V3 } from '../physics/types.ts';
import { clamp } from './random.ts';
import { averse, FAN, LOOSE, ragged, SURE, THIN, TRIAL, type Spread, type Trial } from './scatter.ts';
import { club, clubs, strokesFrom, type Sim } from './sim.ts';
import { long, short, text, type Units } from './units.ts';
import type { GaugeScale } from './view.ts';

export const SHOT_LABEL: Record<ShotType, string> = {
  full: 'Full',
  knockdown: 'Knock-down',
  stinger: 'Stinger',
  pitch: 'Pitch',
  chip: 'Chip',
  flop: 'Flop',
  splash: 'Splash',
  putt: 'Putt',
};
export const SHOT_NOTE: Record<ShotType, string> = {
  full: 'A whole swing',
  knockdown: 'Lower and shorter, for wind',
  stinger: 'Very low, with a lot of run',
  pitch: 'A short swing that lands softly',
  chip: 'Low, then it rolls like a putt',
  flop: 'Straight up and straight down. Needs a clean lie',
  splash: 'Out of sand, with some of the sand',
  putt: 'Along the ground',
};

const RAD = Math.PI / 180;
const to = (a: V3, b: XZ): number => Math.hypot(b[0] - a[0], b[1] - a[2]);
const now = (): number => performance.now();

/** A club, a kind of shot and a spot: the planner's own idea, or the caddie's. */
export interface Idea {
  club: ClubId;
  type: ShotType;
  target: XZ;
  /** Degrees right (+) or left of the target on which to start it: slope and wind bring it back. */
  lead: number;
  /** Struck straight at the target the ball is lost, and with the lead it is not. */
  astray?: boolean;
  /** Share of the balls that were lost when it was played out. */
  stray?: number;
}
/** A stroke at a spot, and what becomes of it. */
interface Choice {
  at: XZ;
  plan: ShotPlan;
  /** Null: not played out yet. */
  trial: Trial | null;
  astray?: boolean;
}
type Tried = Choice & { trial: Trial };
/**
 * Flights that go into one thought at most. Few places need more than half of it: on a canyon wall nearly every way is a
 * bad one, and there is no end to trying.
 */
const PATIENCE = 260;
/** Lets the screen draw between two flights: each takes a phone a few milliseconds. */
export type Rest = () => Promise<void>;

/** Where a steady amateur's long shots come down round the spot they are meant for: share, and metres right and beyond for each metre of the shot. */
const SCATTER = [
  [0.3, 0, 0],
  [0.15, 0.055, -0.02],
  [0.15, -0.055, -0.02],
  [0.2, 0, -0.06],
  [0.1, 0.11, -0.05],
  [0.1, -0.11, -0.05],
] as const;
/** Ground from which the next stroke is a real one. */
const TURF: ReadonlySet<SurfaceId> = new Set([
  Surface.fairway,
  Surface.firstCut,
  Surface.rough,
  Surface.meadow,
  Surface.fringe,
  Surface.green,
]);
/** Two ways that begin nearer to each other than this are the same, metres. */
export const APART = 25;
/** Degrees of loft: with more nobody begins a hole that takes two strokes, unless the ground asks for it. */
export const WEDGE = 44;

export class Planner {
  plan: ShotPlan = { club: '7i', type: 'full', aimDeg: 0, power: 1, shape: 0, height: 0 };
  target: XZ = [0, 0];
  preview: ShotResult | null = null;
  /** Metres along the ground of a full swing with this club and shot from here. */
  reach = 0;
  lie: Lie;
  /** On the green, or the putter in hand beside it. */
  readonly onGreen: boolean;
  readonly toPin: number;
  /** The distance to the flag that asks for the same swing on the level, in still air. */
  readonly plays: number;
  /** Line of a putt that drops. */
  readonly read: { aimDeg: number; power: number; puttRange: number; points: V3[] } | null = null;
  /** The player has chosen a club, a shot or a line. From then on nobody else does. */
  touched = false;
  /** What is suggested from here, whatever the player makes of it: the planner's own idea, or the caddie's once it was taken. */
  idea: Idea;
  /** The safe side of the flag, where the planner prefers it to the flag itself. */
  private side: XZ | null = null;
  /** The planner's own, ready to be played out. */
  own: ShotPlan;
  readonly ball: V3;
  readonly pin: V3;
  private readonly sim: Sim;
  private readonly helped: boolean;
  private readonly casual: boolean;
  private readonly aids: Aids;
  private readonly lieFor: (aimDeg: number) => Lie;
  /** Aim the lie was worked out for: a tree or a slope is in the way of some lines and not of others. */
  private lieAim: number;
  private stale = true;
  /** Aim of the shot the preview was worked out for. */
  private aimed = 0;
  /** Milliseconds that the last preview took. */
  private took = 0;
  private last = -1e9;

  constructor(
    sim: Sim,
    ball: V3,
    difficulty: Difficulty,
    lie: (aimDeg: number) => Lie,
    aids: Aids = AIDS[difficulty],
  ) {
    this.sim = sim;
    this.aids = aids;
    this.ball = ball;
    this.pin = sim.pin;
    this.casual = difficulty === 'casual';
    this.helped = this.casual || difficulty === 'standard';
    const pin: XZ = [this.pin[0], this.pin[2]];
    const bearing = heading([ball[0], ball[2]], pin);
    this.toPin = to(ball, pin);
    this.lieFor = lie;
    this.lieAim = bearing;
    this.lie = lie(bearing);
    this.onGreen = this.lie.surface === Surface.green;
    this.target = pin;
    this.plan.aimDeg = bearing;
    if (this.onGreen) {
      this.read = sim.read(ball);
      const plays = this.read ? this.read.power * this.read.puttRange : this.toPin + 0.45;
      this.plays = Math.max(0.1, plays - 0.45);
      this.plan = { ...this.plan, club: 'pt', type: 'putt', puttRange: sim.puttRange(plays), power: 0.5 };
      // Whoever is shown the line starts on it; everyone else has to find it.
      if (aids.green === 'line' && this.read) this.plan.aimDeg = this.read.aimDeg;
      const exact = aids.mark === 'exact';
      this.plan.power = clamp((exact ? plays : this.toPin + 0.45) / this.plan.puttRange!, 0.03, 1);
      this.own = { ...this.plan };
      this.idea = { club: 'pt', type: 'putt', target: pin, lead: 0 };
      return;
    }
    this.plays = sim.playsLike(ball, this.pin);
    // A first look, as quick as the walk to the ball: the best spot by the map alone, and the club that gets there.
    const at = (this.toPin < 40 ? null : this.spots(this.range, false)[0]?.at) ?? pin;
    this.own = sim.best(ball, at, this.lie);
    this.plans.set(at.join(), this.own);
    this.idea = { club: this.own.club, type: this.own.type, target: at, lead: 0 };
    this.settle({ at, plan: this.own, trial: null }, true);
    this.work = this.suggest();
  }

  /** What is left to think about; null once the thought is finished. */
  private work: Generator<void, void> | null = null;

  /** The first look has not been played out yet. */
  get thinking(): boolean {
    return this.work !== null;
  }

  /**
   * Play the likely ideas out as an ordinary player plays them, and settle on the best. One flight after another, with a
   * `rest` between two, so that it can go on while the picture moves. It stops when it is `late`; called again it goes on
   * where it was left. `free`: the hand may still be given another club and line. Returns whether it was.
   */
  async study(rest: Rest, free: () => boolean, late: () => boolean): Promise<boolean> {
    const before = this.plan;
    this.free = free;
    while (this.work) {
      if (this.work.next().done) this.work = null;
      else await rest();
      if (late()) break;
    }
    return this.plan !== before;
  }
  private free = (): boolean => true;

  /** The whole thought in one go, where nobody waits for a picture. */
  studied(): this {
    while (this.work && !this.work.next().done);
    this.work = null;
    return this;
  }

  /** Make this the planner's own idea, and put it into the player's hands if `give`. */
  private settle({ at, plan, trial, astray }: Choice, give: boolean): void {
    const [here, straight] = [this.ball, heading([this.ball[0], this.ball[2]], at)];
    const lead = ((plan.aimDeg - straight + 540) % 360) - 180;
    this.own = plan;
    this.idea = { club: plan.club, type: plan.type, target: at, lead, astray, stray: trial?.stray };
    if (give) {
      this.target = at;
      this.plan = { ...plan, aimDeg: this.aimFor(this.idea) };
      this.solve(4);
      // The mark stands at the power that was played out. Worked out anew for the straight line it can lie on the other side
      // of a brink.
      this.plan.power = plan.power;
      this.powers.set(this.swing, plan.power);
      if (plan.type !== 'putt') this.solved.set(this.asked, { power: plan.power, reach: this.reach });
    }
    if (plan.type === 'putt') return;
    // Nobody is told to aim at a spot that the club does not get to. Started where it should, it may pass by what stands
    // on the straight line.
    const reach = Math.max(give ? this.reach : 0, trial ? to(here, [trial.end[0], trial.end[2]]) : 0);
    const a = along(straight);
    const near: XZ = [here[0] + a[0] * reach, here[2] + a[1] * reach];
    if (reach >= to(here, at) * 0.98 || this.barred(near)) return;
    this.idea.target = near;
    if (give) this.target = near;
  }

  /**
   * The aim that this idea is given with. On Casual it is the line the ball has to start on. Everybody else finds that one
   * from the words, except where nothing else on the screen says that the straight one is lost.
   */
  private aimFor(i: Idea): number {
    const straight = heading([this.ball[0], this.ball[2]], i.target);
    return this.casual || (this.helped && i.astray) ? (straight + i.lead + 360) % 360 : straight;
  }

  /** The aim that comes with the idea is the line on which to start: there is nothing left to say about it. */
  get led(): boolean {
    return this.casual || (this.helped && !!this.idea.astray);
  }

  get putting(): boolean {
    return this.plan.type === 'putt';
  }

  get lead(): number {
    return this.idea.lead;
  }

  /** Whether the idea is to stay on the safe side of the flag. */
  get aside(): boolean {
    return this.side !== null && this.idea.target === this.side;
  }

  /** The distance to a spot that asks for the same swing on the level, in still air. */
  playsTo(at: XZ): number {
    const [x, z] = this.target;
    const told = Math.hypot(x - at[0], z - at[1]) < 0.01 ? this.told : null;
    return told ?? this.measured(at);
  }

  /** The same without a look at the stroke in hand. It is worked out once for each spot. */
  private measured(at: XZ): number {
    if (at[0] === this.pin[0] && at[1] === this.pin[2]) return this.plays;
    const key = at.join();
    let d = this.played.get(key);
    if (d === undefined)
      this.played.set(
        key,
        (d = this.sim.playsLike(this.ball, [at[0], this.sim.hole.ground.height(at[0], at[1]), at[1]])),
      );
    return d;
  }
  private readonly played = new Map<string, number>();

  /**
   * What the stroke in hand plays by the yardage book: whoever pulls to that figure gets to the target. What the lie takes is
   * not in it. Where all of the stroke is just enough or too little, it is all of the stroke, or more. Null for a putt, and for
   * a ball that cannot get out this way.
   */
  private get told(): number | null {
    if (this.putting) return null;
    const { power } = this.plan;
    const c = this.cost;
    const reach = Math.max(1, this.book.reach(power) - (c ? (c.least + c.most) / 2 : 0));
    if (power <= 0.995) return reach;
    const { ball, target } = this;
    if (Math.hypot(target[0] - ball[0], target[1] - ball[2]) < 0.3 * reach) return null;
    return Math.max(reach, this.measured(target));
  }

  /** Clubs this lie allows, longest first. */
  get clubs(): Club[] {
    if (this.onGreen) return clubs.filter((c) => c.id === 'pt');
    const list = clubs.filter(
      (c) =>
        this.sim.usable(c.id, this.lie) &&
        (c.id !== 'pt' || (this.toPin < 40 && this.lie.surface !== Surface.tee)),
    );
    return list.length ? list : clubs.filter((c) => c.id === 'sw');
  }

  /** Room under the ball for an open face. */
  private get good(): boolean {
    return this.lie.quality === 'clean' || this.lie.quality === 'tee' || this.lie.quality === 'sitting';
  }

  get types(): ShotType[] {
    return club(this.plan.club).types.filter(
      (t) => (t !== 'flop' || this.good) && (t !== 'splash' || this.lie.surface === Surface.sand),
    );
  }

  /** What the longest club carries from this lie, metres. */
  private get range(): number {
    return this.sim.carry(this.clubs[0]!.id) * this.lie.speed * 1.04;
  }

  /**
   * Where a sensible player would aim: at the flag if it can be reached, else at the spot in range from which the hole takes
   * the fewest strokes, counted over the strokes of an ordinary player and with what he hates to lose. It stops after every
   * flight.
   */
  private *suggest(): Generator<void, void> {
    const think = this.toPin < 40 ? this.chips() : this.shots();
    // Out of patience: the best that was found so far.
    for (let n = 0; n < PATIENCE && !think.next().done; n++) yield;
    const { before } = this;
    const first =
      before && !(this.first && this.first.trial.value < before.trial.value - 0.1) ? before : this.first;
    if (!first) return;
    this.first = first;
    first.astray = yield* this.strays(first.plan, first.at, first.trial);
    this.settle(first, !this.touched && this.free());
  }

  /** Straight at the target, not on the line it should start on, this stroke is lost, or many more like it are. */
  private *strays(plan: ShotPlan, target: XZ, led: Trial): Generator<void, boolean> {
    const aimDeg = heading([this.ball[0], this.ball[2]], target);
    const turn = Math.abs(((plan.aimDeg - aimDeg + 540) % 360) - 180);
    // Only for who is helped, and is not given the line anyway.
    if (!this.helped || this.casual || led.lost || plan.type === 'putt' || turn < 0.5) return false;
    const g = this.trial({ ...plan, aimDeg }, 1);
    let n = g.next();
    for (; !n.done; n = g.next()) yield;
    return n.value.stray > led.stray + 0.15;
  }

  /** On the tee of a par 3. */
  private get oneShot(): boolean {
    return this.lie.surface === Surface.tee && this.sim.hole.json.par === 3;
  }

  private *shots(): Generator<void, void> {
    const near = this.spots(this.range, false);
    yield* this.pick(near);
    const { first } = this;
    // Nobody lays up from the tee of a par 3 whose flag is in reach.
    if (first && this.oneShot) return;
    // At the flag one ball in four is lost, or a tree or a house stands in the way: is there a way to lay up, or round it?
    if (first && first.trial.stray <= 0.25 && !this.stopped(first.trial, first.at)) return;
    const all = this.spots(this.range, true);
    // With the flag out of reach these are the same.
    if (all.length === near.length) return yield* this.choose(near.slice(4, 8));
    this.before = first;
    this.first = null;
    yield* this.pick(all);
  }
  /** What was best before another way was looked for: it is still there if that comes to nothing, or patience ends on the way. */
  private before: Tried | null = null;

  /** From close by: at the flag, or where that is a risk, to a side to miss on, or back to level ground first. */
  private *chips(): Generator<void, void> {
    if (this.toPin < 6) return;
    const pin: XZ = [this.pin[0], this.pin[2]];
    const here: XZ = [this.ball[0], this.ball[2]];
    yield* this.attempt(pin, yield* this.planFor(pin));
    if (this.first!.trial.stray < 0.1 && this.first!.trial.value < 3.1) return;
    const a = along(heading(here, pin));
    const tries: XZ[] = [
      [-6, 0],
      [-3, 5],
      [-3, -5],
      [0, 8],
      [0, -8],
      [4, 0],
    ].map(([f, r]) => [pin[0] + a[0] * f! - a[1] * r!, pin[1] + a[1] * f! + a[0] * r!]);
    for (let k = 0; k < 8; k++) {
      const o = along(k * 45);
      tries.push([here[0] + o[0] * 22, here[1] + o[1] * 22]);
    }
    const found: { at: XZ; plan: ShotPlan; v: number }[] = [];
    for (const at of tries) {
      const s = this.sim.hole.surfaceAt(at[0], at[1]);
      if (!TURF.has(s) || s === Surface.meadow) continue;
      const o = yield* this.over(at);
      found.push({ at, plan: o.plan, v: o.v + 0.05 });
    }
    // One flight says little on a wall. The likely ones are played out.
    for (const { at, plan, v } of found.sort((p, q) => p.v - q.v).slice(0, 4)) {
      const { trial: best } = this.first!;
      if (best.value < v - 0.25) break;
      const trial = yield* this.outcome(plan, best.value);
      if (trial) this.first = { at, plan, trial };
    }
  }

  /** The best of some spots, the likely ones first. More than four are looked at only where all of these come to grief. */
  private *pick(spots: { at: XZ; v: number }[]): Generator<void, void> {
    if (!spots[0]) return;
    // The one that looks best on the map is played out at once. The others have to beat it.
    yield* this.attempt(spots[0].at, yield* this.planFor(spots[0].at));
    yield* this.choose(spots.slice(0, 4));
    const rest = spots.slice(4, 8);
    if (rest[0] && this.first!.trial.value >= rest[0].v + 0.4) yield* this.choose(rest);
  }

  /** Each spot is flown once, and the best of them are played as an ordinary player plays them, to see if one beats the `first`. */
  private *choose(spots: { at: XZ; v: number }[]): Generator<void, void> {
    const tried: { at: XZ; plan: ShotPlan; w: number }[] = [];
    const add = function* (this: Planner, at: XZ): Generator<void, number> {
      const plan = yield* this.planFor(at);
      const w = this.worth(plan);
      yield;
      tried.push({ at, plan, w });
      return w;
    }.bind(this);
    for (const { at, v } of spots) {
      // A way that holds is not given up for another that looks hardly better even on the map.
      if (this.first && this.first.trial.stray < 0.1 && this.first.trial.value < v + 0.1) break;
      if ((yield* add(at)) < v + 0.5) continue;
      // It looks much better on the map than it flies. Often it lies a little too far on.
      const k = 1 - 30 / to(this.ball, at);
      const short: XZ = [
        this.ball[0] + (at[0] - this.ball[0]) * k,
        this.ball[2] + (at[1] - this.ball[2]) * k,
      ];
      if (k > 0.5 && !this.oneShot && this.open(short)) yield* add(short);
    }
    for (const { at, plan, w } of tried.sort((a, b) => a.w - b.w).slice(0, 4)) {
      // Better than the rest can well turn out: no need to try more.
      if (this.first && this.first.trial.value < w - 0.25) break;
      if (this.first?.plan !== plan) yield* this.attempt(at, plan, w);
    }
  }

  /** Play a stroke out, and where too many are lost or something stands in the way the same with other clubs. `w`: what one flight said. */
  private *attempt(at: XZ, plan: ShotPlan, w = Infinity): Generator<void, void> {
    const limit = this.first?.trial.value ?? Infinity;
    const trial = yield* this.outcome(plan, limit);
    if (trial) this.first = { at, plan, trial };
    const blocked = trial !== null && this.stopped(trial, at);
    if (trial ? trial.stray < 0.1 && !blocked : w > limit - 0.2) return;
    // A good place, but too many are lost on the way. A longer club with an easy swing strays less, and does not spin
    // back over an edge. Over a tree or a roof it takes a shorter one.
    for (const club of this.beyond(plan.club, blocked ? 3 : -2)) {
      const other = yield* this.sim.planning(this.ball, at, this.lie, club);
      const better = yield* this.outcome(other, (this.first?.trial.value ?? Infinity) - 0.1);
      if (better) this.first = { at, plan: other, trial: better };
    }
  }

  /** The stroke that finishes at a spot. */
  private *planFor(at: XZ): Generator<void, ShotPlan> {
    const key = at.join();
    let plan = this.plans.get(key);
    if (!plan) this.plans.set(key, (plan = yield* this.sim.planning(this.ball, at, this.lie)));
    return plan;
  }
  private readonly plans = new Map<string, ShotPlan>();

  /** What becomes of this stroke, if that is better than `limit`. */
  private *outcome(plan: ShotPlan, limit: number): Generator<void, Trial | null> {
    const g = this.trial(plan, 2);
    let n = g.next();
    while (!n.done && n.value < limit) {
      yield;
      n = g.next();
    }
    return n.done && n.value.value < limit - 0.02 ? n.value : null;
  }

  /** The next clubs after this one: `n` shorter ones, or as many longer ones if it is negative. */
  private beyond(id: ClubId, n: number): ClubId[] {
    const i = this.clubs.findIndex((c) => c.id === id);
    const next =
      n > 0 ? this.clubs.slice(i + 1, i + 1 + n) : this.clubs.slice(Math.max(0, i + n), Math.max(0, i));
    return next.map((c) => c.id).filter((c) => c !== 'pt');
  }

  /** Something stood in the way of a stroke at `at`: struck well, it did not get halfway. */
  private stopped(t: Trial, at: XZ): boolean {
    return to(t.end, at) > to(this.ball, at) * 0.5;
  }

  /** The best stroke that `suggest` has found, and what became of it. */
  private first: Tried | null = null;

  /**
   * Where a stroke from here may be meant for, with what it is worth by the map alone, best first: the flag, where it is in
   * reach. Short of it only off the tee of a par 4, or if `short` asks for it.
   */
  private spots(range: number, short: boolean): { at: XZ; v: number }[] {
    const pin: XZ = [this.pin[0], this.pin[2]];
    const hole = this.sim.hole;
    const spots: { at: XZ; v: number }[] = [];
    const weigh = (p: XZ): number | null => {
      const d = to(this.ball, p);
      // Downhill the ball flies on, uphill it stops short. From a mountain it gains more for each metre: it falls ever steeper,
      // but with the way of a whole flight behind it.
      const down = this.ball[1] - hole.ground.height(p[0], p[1]);
      const drop = down * (0.6 + 0.2 * Math.min(1, Math.max(0, down - 40) / 60));
      const c = this.clubFor((d - drop) / this.lie.speed);
      const run = d * (c.loft < 20 ? 0.09 : c.loft < 30 ? 0.05 : 0.02);
      if (d - run > range + drop || !this.open(p)) return null;
      const k = run / d;
      const back: XZ = [(p[0] - this.ball[0]) * k, (p[1] - this.ball[2]) * k];
      const from: XZ = [this.ball[0], this.ball[2]];
      const at: XZ = [p[0] - back[0], p[1] - back[1]];
      const f = this.scatter(from, at, back, this.spread({ club: c.id, type: 'full' }));
      return f.strokes + averse(f.lost) + this.next(p);
    };
    if (this.plays <= range && !this.sim.crowded(pin)) {
      const a = along(heading([this.ball[0], this.ball[2]], pin));
      this.side = this.beside();
      for (const at of this.side ? [this.side] : [pin, [pin[0] + a[0] * 6, pin[1] + a[1] * 6] as XZ])
        spots.push({ at, v: weigh(at) ?? strokesFrom(to(this.pin, at), Surface.green) });
    }
    // Off the tee of a par 4 that can be reached, a shorter shot is an idea, too.
    const inReach = spots.length > 0;
    if (!inReach || short || (this.lie.surface === Surface.tee && hole.json.par > 3))
      for (const at of this.sweep(range)) {
        const d = to(this.ball, at);
        if (d < Math.max(Math.min(40, range * 0.4), inReach ? range * 0.4 : 0)) continue;
        // Where the flag is in reach nobody plays away from it.
        if (inReach && to(this.pin, at) > this.toPin * 0.9) continue;
        const v = weigh(at);
        if (v === null) continue;
        // One of each neighbourhood is enough.
        const near = spots.findIndex((q) => Math.hypot(q.at[0] - at[0], q.at[1] - at[1]) < 20);
        if (near < 0) spots.push({ at, v });
        else if (v < spots[near]!.v) spots[near] = { at, v };
      }
    return spots.sort((a, b) => a.v - b.v);
  }

  /** Spots to look at: along the way of the hole, and fanned out from the ball. */
  private *sweep(range: number): Generator<XZ> {
    const pin: XZ = [this.pin[0], this.pin[2]];
    const here: XZ = [this.ball[0], this.ball[2]];
    let from = here;
    for (const p of [...this.sim.hole.json.path, pin]) {
      const n = Math.max(1, Math.ceil(Math.hypot(p[0] - from[0], p[1] - from[1]) / 10));
      for (let k = 1; k <= n; k++)
        yield [from[0] + ((p[0] - from[0]) * k) / n, from[1] + ((p[1] - from[1]) * k) / n];
      from = p;
    }
    const bearing = heading(here, pin);
    for (let turn = -50; turn <= 50; turn += 5) {
      const a = along(bearing + turn);
      for (let d = 0.45; d <= 1.01; d += 0.11) yield [here[0] + a[0] * range * d, here[1] + a[1] * range * d];
    }
  }

  /** Strokes from here by way of a spot, with a usual scatter round it, and the share of the shots at it that end in trouble. */
  odds(at: XZ): { strokes: number; risk: number; lost: number } {
    const d = to(this.ball, at);
    const a = along(heading([this.ball[0], this.ball[2]], at));
    let strokes = 1;
    let risk = 0;
    let gone = 0;
    for (const [share, right, on] of SCATTER) {
      const p: XZ = [at[0] + (a[0] * on - a[1] * right) * d, at[1] + (a[1] * on + a[0] * right) * d];
      const s = this.sim.hole.surfaceAt(p[0], p[1]);
      const lost = this.barred(p) || this.sheer(at, p);
      // Nobody hits the very spot.
      const left = Math.hypot(to(this.pin, p), d * 0.04);
      strokes += share * (lost ? 1 + strokesFrom(left, Surface.rough) : strokesFrom(left, s));
      if (lost) gone += share;
      if (lost || s === Surface.sand || s === Surface.sage || s === Surface.forest) risk += share;
    }
    return { strokes, risk, lost: gone };
  }

  /** Coming down at `p`, off the spot, a ball falls down a wall or rolls on over its edge. */
  private sheer(at: XZ, p: XZ): boolean {
    const g = this.sim.hole.ground;
    const d = Math.hypot(p[0] - at[0], p[1] - at[1]);
    if (d < 1) return false;
    const y = (m: number) => g.height(at[0] + ((p[0] - at[0]) / d) * m, at[1] + ((p[1] - at[1]) / d) * m);
    for (let m = d % 4; m <= d; m += 4) if (y(m) - y(m + 8) > 3.2 && y(0) - y(m + 8) > 3.2) return true;
    return false;
  }

  /** The safe side of a flag that stands close to water or to an edge. Null: straight at it is as good. From far away a few metres to one side change nothing. */
  private beside(): XZ | null {
    const pin: XZ = [this.pin[0], this.pin[2]];
    const cost = (at: XZ) => {
      const o = this.odds(at);
      return { lost: o.lost, all: o.strokes + o.lost };
    };
    const flag = cost(pin);
    if (this.toPin > 200 || flag.lost < 0.2) return null;
    let best: XZ | null = null;
    let least = flag.all - 0.15;
    for (const r of [4, 7, 10]) {
      for (let k = 0; k < 8; k++) {
        const a = along(k * 45);
        const at: XZ = [pin[0] + a[0] * r, pin[1] + a[1] * r];
        const c = this.sim.hole.surfaceAt(at[0], at[1]) === Surface.green ? cost(at) : null;
        if (c && c.all < least) [best, least] = [at, c.all];
      }
    }
    return best;
  }

  /** A ball can be meant for here. */
  open(at: XZ): boolean {
    const { sim } = this;
    return (
      sim.hole.ground.contains(at[0], at[1], 20) && !this.barred(at) && !sim.crowded(at) && !sim.built(at)
    );
  }

  /** The short shot at a spot, and what it is worth, clean or a little hot. */
  private *over(at: XZ): Generator<void, { plan: ShotPlan; v: number }> {
    const plan = yield* this.planFor(at);
    const v = this.worth(plan);
    yield;
    const hot = this.worth({ ...plan, power: Math.min(1, plan.power * 1.1) });
    yield;
    return { plan, v: (v + hot) / 2 };
  }

  /** Ground that no ball is played from. */
  private barred(at: XZ): boolean {
    const s = this.sim.hole.surfaceAt(at[0], at[1]);
    return isThermal(s) || isWater(s);
  }

  /** The shortest club that carries this far on the level. */
  private clubFor(d: number): Club {
    const bag = this.clubs.filter((c) => c.id !== 'pt');
    return bag.findLast((c) => this.sim.carry(c.id) * 1.06 > d) ?? bag[0]!;
  }

  /**
   * What the shot at the flag from there is likely to cost in lost balls, or for a house in the way: a place is no better
   * than what comes after it.
   */
  private next(at: XZ): number {
    const pin: XZ = [this.pin[0], this.pin[2]];
    const d = to(this.pin, at);
    const shut = this.sim.shut(at, pin) ? 0.5 : 0;
    if (d < 45 || d > 190) return shut;
    const { lost } = this.scatter(at, pin, [0, 0], this.spread({ club: this.clubFor(d).id, type: 'full' }));
    // Part of it can be helped by aiming at the safe side.
    return shut + lost * 1.2;
  }

  /** Where the next ball is dropped if this one is gone, down a wall, in hot or cold water, or among animals. */
  private lost(r: ShotResult): { at: V3; herd: boolean } | null {
    const f = this.sim.relief(r);
    const herd = f.penalty === 'wildlife';
    return herd || isThermal(r.endSurface) || isWater(r.endSurface) || f.edge ? { at: f.next, herd } : null;
  }

  /** Strokes still to come from where this ball ends, or from where the next one is dropped. */
  private after(r: ShotResult, drop: V3 | null): number {
    const [x, , z] = drop ?? r.end;
    return (
      (drop ? 1 : 0) +
      strokesFrom(Math.max(1, to(this.pin, [x, z])), drop ? this.sim.hole.surfaceAt(x, z) : r.endSurface) +
      this.next([x, z]) +
      (!drop && this.sim.crowded([x, z]) ? 0.4 : 0)
    );
  }

  /** What a stroke is worth by one flight, and by the map round the place where that one comes down. */
  private worth(plan: ShotPlan): number {
    const r = this.sim.preview(plan, this.ball, this.lie);
    const drop = this.lost(r);
    if (drop) return this.after(r, drop.at) + averse(1);
    const f = this.fan(r, plan);
    return (
      f.strokes +
      averse(f.lost) +
      this.after(r, null) -
      strokesFrom(Math.max(1, to(this.pin, [r.end[0], r.end[2]])), r.endSurface)
    );
  }

  /**
   * Strokes like this one, scattered as this player scatters them with this club: what they leave on average, and the share
   * that is lost in water, on thermal ground or down a wall. Each lands round the spot where this one landed and runs on as
   * far as this one ran.
   */
  private fan(r: ShotResult, plan: ShotPlan): { strokes: number; lost: number } {
    const at = r.carry > 0 && r.events[0] ? r.events[0].at : r.end;
    const from: XZ = [this.ball[0], this.ball[2]];
    const run: XZ = [r.end[0] - at[0], r.end[2] - at[2]];
    return this.scatter(from, [at[0], at[2]], run, this.spread(plan));
  }

  /** The same for a ball from `from` that is meant to come down at `at` and to run on by `run`. */
  private scatter(from: XZ, at: XZ, run: XZ, s: Spread): { strokes: number; lost: number } {
    const [x, z] = [at[0] - from[0], at[1] - from[1]];
    // A ball that falls a long way has more time to curve.
    const far = Math.sqrt(Math.max(1, Math.hypot(x, z) / s.carry));
    let strokes = 0;
    let lost = 0;
    for (const [share, right, on] of FAN) {
      const [u, v] = [on * s.along, right * s.across * far];
      const p: XZ = [at[0] + x * u - z * v, at[1] + z * u + x * v];
      const end: XZ = [p[0] + run[0], p[1] + run[1]];
      const gone =
        [0, 0.33, 0.67, 1].some((k) => this.barred([p[0] + run[0] * k, p[1] + run[1] * k])) ||
        this.sheer(at, p);
      const left = Math.max(to(this.pin, end), 1);
      if (gone) lost += share;
      strokes +=
        share *
        (gone ? 1 + strokesFrom(left, Surface.rough) : strokesFrom(left, this.sim.hole.surfaceAt(...end)));
    }
    return { strokes, lost };
  }

  /** How the strokes of this player with a club scatter: shares of the way they fly, and degrees of open face. */
  private spread(plan: Pick<ShotPlan, 'club' | 'type'>): Spread {
    const key = `${plan.club} ${plan.type}`;
    let s = this.spreads.get(key);
    if (!s) {
      const f = this.sim.spread({ ...plan, aimDeg: 0, shape: 0, height: 0, power: 1 }, this.lie);
      const far = Math.max(1, f.carry);
      const along = Math.hypot(f.along * LOOSE, f.chance) / far;
      s = { along, across: (f.across * LOOSE) / far, face: f.face * LOOSE, carry: far };
      this.spreads.set(key, s);
    }
    return s;
  }
  private readonly spreads = new Map<string, Spread>();

  /**
   * A stroke as this player would play it a number of times: strokes still to come with what a lost ball costs, the share
   * of lost balls, and how the one that is struck well ends. Where some are lost, further `rounds` have other bounces: on
   * an edge it is luck which of them fall. It stops after every flight and says what the value will hardly fall below.
   */
  private *trial(plan: ShotPlan, rounds: number): Generator<number, Trial> {
    const s = this.spread(plan);
    const well = this.sim.preview(plan, this.ball, this.lie);
    const gone = this.lost(well);
    let done = SURE;
    let value = done * this.after(well, gone && gone.at);
    let lost = gone ? done : 0;
    let herd = gone?.herd ? done : 0;
    yield 0;
    for (let luck = 1; luck <= rounds; luck++) {
      for (const [i, [right, on, share]] of TRIAL.entries()) {
        const power = clamp(plan.power * (1 + on * s.along), 0.02, 1.04);
        const swing = { ...perfect(plan), power, faceDeg: right * s.face, strikeQ: THIN };
        const r = this.sim.shoot(plan, swing, this.ball, this.lie, luck * 100 + i, true);
        const drop = this.lost(r);
        done += share;
        value += share * (this.after(r, drop && drop.at) + (drop ? 0 : ragged(r.endSurface)));
        if (drop) lost += share;
        if (drop?.herd) herd += share;
        yield value / done + averse(lost) - 0.5 * (1 - Math.min(1, done));
      }
      if (!lost) break;
    }
    lost /= done;
    return {
      value: value / done + averse(lost),
      stray: lost,
      herd: herd / done,
      lost: gone !== null,
      end: well.end,
    };
  }

  /** What a stroke at this target is worth, played a number of times. */
  async value(plan: ShotPlan, target: XZ, rest: Rest): Promise<Trial & { off: number }> {
    const first = this.first?.plan === plan && !this.first.trial.stray && this.first.trial;
    if (first) return { ...first, off: to(first.end, target) };
    const g = this.trial(plan, 3);
    let n = g.next();
    for (; !n.done; n = g.next()) await rest();
    return { ...n.value, off: to(n.value.end, target) };
  }

  /** Somebody else's idea, looked at as the planner looks at its own. */
  async appraise(
    id: ClubId,
    type: ShotType,
    target: XZ,
    rest: Rest,
  ): Promise<Idea & Trial & { power: number; off: number }> {
    const straight = heading([this.ball[0], this.ball[2]], target);
    const plan: ShotPlan = { club: id, type, aimDeg: straight, power: 1, shape: 0, height: 0 };
    let lead = 0;
    for (let i = 0; i < 2; i++) {
      const s = this.sim.solving(
        plan,
        this.ball,
        this.lie,
        to(this.ball, target),
        2,
        i ? plan.power : undefined,
      );
      let n = s.next();
      for (; !n.done; n = s.next()) await rest();
      plan.power = n.value.power;
      lead = -this.sim.stray(plan, this.ball, this.lie);
      plan.aimDeg = straight + lead;
      await rest();
    }
    const played = await this.value(plan, target, rest);
    const s = this.strays(plan, target, played);
    let n = s.next();
    for (; !n.done; n = s.next()) await rest();
    const astray = n.value;
    return { club: id, type, target, lead, astray, power: plan.power, ...played };
  }

  /**
   * The club itself if a full swing with it gets to the spot today with a little to spare, or else the next longer one that
   * does, with the share of the way it gets: under 0.95 there is no club here that does.
   */
  async fit(id: ClubId, target: XZ, rest: Rest): Promise<{ id: ClubId; share: number }> {
    const list = this.clubs.filter((c) => c.id !== 'pt');
    const want = to(this.ball, target);
    const aimDeg = heading([this.ball[0], this.ball[2]], target);
    const order = clubs.findIndex((c) => c.id === id);
    // Not from this lie? Then the longest that the lie allows, no longer than that.
    let at = list.findIndex((c) => clubs.indexOf(c) >= order);
    if (at < 0) at = list.length - 1;
    let most = { id, share: 0 };
    const gets = async (c: Club): Promise<boolean> => {
      const r = this.sim.reachOf(
        { club: c.id, type: 'full', aimDeg, power: 1, shape: 0, height: 0 },
        this.ball,
        this.lie,
      );
      await rest();
      if (r / want > most.share) most = { id: c.id, share: r / want };
      return r / want >= 1 + SPARE;
    };
    for (let i = at; i >= 0; i--) if (await gets(list[i]!)) return most;
    // A bank in front may stop the long clubs and let a lofted one through.
    for (let i = at + 1; i < Math.min(list.length, at + 4); i++) if (await gets(list[i]!)) return most;
    return most;
  }

  /**
   * Another way to begin than these: a shorter one with less trouble about it, or (unless `safer`) one that goes farther
   * on. Every club is tried out. Null: the ground offers none that is worth a thought.
   */
  async other(
    spots: readonly XZ[],
    safer: boolean,
    rest: Rest,
  ): Promise<{ club: ClubId; at: XZ; lead: number; stray: number } | null> {
    const pin: XZ = [this.pin[0], this.pin[2]];
    const bag = this.clubs.filter((c) => c.id !== 'pt');
    const short = Math.min(...spots.map((s) => to(this.ball, s)));
    const left = Math.min(...spots.map((s) => to(this.pin, s)));
    const known = spots.map((s) => this.odds(s));
    const start = this.lie.surface === Surface.tee && !this.oneShot;
    const best = Math.min(...known.map((o) => o.strokes));
    const calm = Math.min(...known.map((o) => o.risk));
    const kindOf = (p: XZ): 'safe' | 'bold' | null =>
      to(this.ball, p) < short - APART ? 'safe' : !safer && to(this.pin, p) < left - APART ? 'bold' : null;
    const good = (p: XZ, o = this.odds(p)): boolean => {
      const kind = kindOf(p);
      if (!kind || !this.open(p) || o.strokes > best + 0.6) return false;
      const s = this.sim.hole.surfaceAt(p[0], p[1]);
      return kind === 'safe' ? o.risk < Math.max(0.03, calm - 0.04) && s === Surface.fairway : TURF.has(s);
    };
    // Downhill the ball flies on, uphill it stops short.
    const drop = (p: XZ) => (this.ball[1] - this.sim.hole.ground.height(p[0], p[1])) * 0.6;
    const range = this.sim.carry(bag[0]!.id) * this.lie.speed * 1.04;
    const list: { at: XZ; v: number }[] = [];
    for (const at of [pin, ...this.sweep(range)]) {
      const o = this.odds(at);
      if (to(this.ball, at) < range * 1.05 + drop(at) && good(at, o)) list.push({ at, v: o.strokes });
    }
    await rest();
    const seen: XZ[] = [];
    for (const { at } of list.sort((a, b) => a.v - b.v)) {
      if (seen.some((s) => Math.hypot(s[0] - at[0], s[1] - at[1]) < APART)) continue;
      if (seen.push(at) > 5) break;
      const d = to(this.ball, at);
      const book =
        [...bag].reverse().find((c) => this.sim.carry(c.id) * this.lie.speed * 1.08 + drop(at) > d) ??
        bag[0]!;
      const f = await this.fit(book.id, at, rest);
      if (start && club(f.id).loft >= WEDGE) continue;
      const k = f.share < 0.98 ? f.share : 1;
      const spot: XZ =
        k < 1 ? [this.ball[0] + (at[0] - this.ball[0]) * k, this.ball[2] + (at[1] - this.ball[2]) * k] : at;
      if (k < 1 && !good(spot)) continue;
      // Played out, too: well struck, a little short, and a little to either side.
      const idea = await this.appraise(f.id, 'full', spot, rest);
      if (
        idea.lost ||
        idea.stray > 0.08 ||
        idea.off > APART ||
        (kindOf(spot) === 'safe' &&
          idea.value > strokesFrom(to(this.pin, spot), this.sim.hole.surfaceAt(spot[0], spot[1])) + 0.8)
      )
        continue;
      let held = true;
      for (const turn of [-2, 2]) {
        await rest();
        const aimDeg = heading([this.ball[0], this.ball[2]], spot) + idea.lead + turn;
        held &&= !this.lost(
          this.sim.preview(
            { club: f.id, type: 'full', aimDeg, power: idea.power, shape: 0, height: 0 },
            this.ball,
            this.lie,
          ),
        );
      }
      if (!held) continue;
      return { club: f.id, at: spot, lead: idea.lead, stray: idea.stray };
    }
    return null;
  }

  /** Put an idea into the player's hands. */
  take(i: Idea): void {
    this.idea = i;
    this.target = i.target;
    this.plan = {
      ...this.plan,
      club: i.club,
      type: i.type,
      aimDeg: this.aimFor(i),
      shape: 0,
      height: 0,
    };
    if (i.type === 'putt') this.plan.puttRange = this.sim.puttRange(this.toPin * 1.2);
    this.solve(4);
  }

  setClub(id: ClubId, type?: ShotType): void {
    this.touched = true;
    const c = club(id);
    const p = this.plan;
    p.club = id;
    p.type = type && c.types.includes(type) ? type : p.type;
    if (!this.types.includes(p.type)) p.type = this.types[0] ?? c.types[0]!;
    if (id === 'pt') p.puttRange = this.sim.puttRange(this.toPin * 1.2);
    else {
      // A full wedge is too much from close by, and a pitch will not carry far.
      const d = to(this.ball, this.target);
      if (!type && p.type === 'full' && c.types.includes('pitch') && d < this.sim.carry(id) * 0.5)
        p.type = 'pitch';
      else if (!type && p.type !== 'full' && d > this.sim.carry(id) * 0.75) p.type = 'full';
    }
    this.solve(5);
  }

  step(d: -1 | 1): void {
    const list = this.clubs;
    const i = list.findIndex((c) => c.id === this.plan.club);
    const c = list[clamp(i + d, 0, list.length - 1)]!;
    if (c.id !== this.plan.club) this.setClub(c.id);
  }

  setType(t: ShotType): void {
    this.touched = true;
    if (this.types.includes(t)) this.plan.type = t;
    this.solve(5);
  }

  shape(shape: ShotPlan['shape'], height: ShotPlan['height']): void {
    this.touched = true;
    this.plan.shape = shape;
    this.plan.height = height;
    this.solve(4);
  }

  /** Where the club goes into the sand: 1 close behind the ball, -1 well behind it. */
  dig(sand: -1 | 0 | 1): void {
    this.touched = true;
    this.plan.sand = sand;
    this.solve(5);
  }

  aimAt(p: XZ): void {
    if (to(this.ball, p) < 0.3) return;
    this.touched = true;
    this.plan.aimDeg = heading([this.ball[0], this.ball[2]], p);
    if (this.onGreen) {
      this.stale = true;
      return;
    }
    this.target = p;
    this.solve(3);
  }

  /** Turn the aim, and move the aim point nearer or farther. */
  nudge(deg: number, metres: number): void {
    this.touched = true;
    this.plan.aimDeg = (this.plan.aimDeg + deg + 360) % 360;
    this.stale = true;
    if (this.onGreen) return;
    // From the brow of a mountain a driver goes farther than 340 m.
    const d = clamp(to(this.ball, this.target) + metres, 3, Math.max(340, this.reach));
    const a = along(this.plan.aimDeg);
    this.target = [this.ball[0] + a[0] * d, this.ball[2] + a[1] * d];
    // Turning hardly changes the power; it is worked out when the hand rests.
    if (metres)
      this.plan.power = this.reach ? clamp(this.shareFor(d / this.reach), 0.02, 1) : this.plan.power;
    this.loose = true;
  }
  private loose = false;

  /** Power whose carry is this share of the full one: carry is close to linear in power (golf-physics 11.2). */
  private shareFor(share: number): number {
    return share >= 1 ? 1 : Math.max(0.02, (share - 0.06) / 0.94);
  }

  /** Powers worked out before, so that a club put back into the hand gets its mark back too. */
  private readonly powers = new Map<string, number>();
  private readonly solved = new Map<string, { power: number; reach: number }>();
  private get swing(): string {
    const p = this.plan;
    return `${p.club} ${p.type} ${p.shape} ${p.height} ${p.sand ?? 0}`;
  }

  private get asked(): string {
    return `${this.swing} ${this.plan.aimDeg} ${this.target.join()} ${this.lieAim}`;
  }

  private solve(rounds: number): void {
    const p = this.plan;
    this.stale = true;
    this.loose = false;
    if (p.type === 'putt') {
      p.power = clamp((this.toPin * 1.15 + 0.4) / p.puttRange!, 0.03, 1);
      this.reach = p.puttRange!;
      return;
    }
    // The same question again gets the same answer, however long it is thought about this time.
    const { asked } = this;
    const s =
      this.solved.get(asked) ??
      this.sim.solve(p, this.ball, this.lie, to(this.ball, this.target), rounds, this.powers.get(this.swing));
    p.power = s.power;
    this.reach = s.reach;
    this.powers.set(this.swing, s.power);
    this.solved.set(asked, s);
  }

  /**
   * Work out the preview if something changed and the phone can afford it now. Between two of them the
   * old arc is turned with the aim. `still`: the player's hand is off.
   */
  update(still: boolean): boolean {
    const t = now();
    if (still && Math.abs(((this.plan.aimDeg - this.lieAim + 540) % 360) - 180) > 4) {
      this.lieAim = this.plan.aimDeg;
      this.lie = this.lieFor(this.lieAim);
      this.stale = true;
      if (!this.putting) this.loose = true;
    }
    if (still && this.loose) this.solve(4);
    if (this.stale && (still || t - this.last > this.took * 5)) {
      this.preview = this.seen();
      this.last = now();
      this.took = this.last - t;
      this.aimed = this.plan.aimDeg;
      this.stale = false;
      return true;
    }
    if (this.preview && this.aimed !== this.plan.aimDeg) {
      this.turn(this.plan.aimDeg - this.aimed);
      this.aimed = this.plan.aimDeg;
      return true;
    }
    return false;
  }

  private turn(deg: number): void {
    const r = this.preview!;
    const c = Math.cos(deg * RAD);
    const s = Math.sin(deg * RAD);
    const [bx, , bz] = this.ball;
    const spin = (x: number, z: number): XZ => [
      bx + (x - bx) * c - (z - bz) * s,
      bz + (x - bx) * s + (z - bz) * c,
    ];
    const g = this.sim.hole.ground;
    const track = r.track.slice();
    for (let o = 0; o < track.length; o += 4) {
      const [x, z] = spin(track[o + 1]!, track[o + 3]!);
      track[o + 1] = x;
      track[o + 3] = z;
    }
    const move = (p: V3): V3 => {
      const [x, z] = spin(p[0], p[2]);
      return [x, g.height(x, z) + 0.02, z];
    };
    this.preview = { ...r, track, events: r.events.map((e) => ({ ...e, at: move(e.at) })), end: move(r.end) };
  }

  /** The wind or the obstacles changed. */
  touch(): void {
    this.stale = true;
    this.solved.clear();
  }

  /** The flight as the player is shown it. Null where nothing of it is drawn. */
  private seen(): ShotResult | null {
    const { arc, ring } = this.aids;
    if (this.putting || arc === 'full') return this.sim.preview(this.plan, this.ball, this.lie);
    if (arc !== 'still' && ring === 'none') return null;
    return this.sim.preview({ ...this.plan, power: this.marked }, this.ball, this.lie, true);
  }

  /** Where the preview first touches down, and how far a usual miss spreads. */
  landing(): { at: V3; along: number; across: number } | null {
    const r = this.preview;
    if (!r || this.putting) return null;
    const e = r.events.find((x) => x.kind !== 'canopy' && x.kind !== 'flagstick');
    const s = this.scatterOf();
    const k = this.aids.ring === 'likely' ? LOOSE : 1;
    return { at: e?.at ?? r.end, along: Math.hypot(s.along * k, s.chance), across: s.across * k };
  }

  /** The scatter of the stroke in hand: asked at every picture while the aim turns, and the same all that time. */
  private scatterOf(): ReturnType<Sim['spread']> {
    const key = `${this.swing} ${this.plan.power.toFixed(2)} ${this.lieAim}`;
    if (key !== this.scattered?.key) this.scattered = { key, s: this.sim.spread(this.plan, this.lie) };
    return this.scattered!.s;
  }
  private scattered: { key: string; s: ReturnType<Sim['spread']> } | null = null;

  /** The yardage book for the stroke in hand: level, still air, a clean lie, and the ball runs as it does where the target is. */
  private get book(): ReturnType<Sim['book']> {
    const [x, z] = this.target;
    const on = this.sim.hole.surfaceAt(x, z);
    return this.sim.book(this.plan, isWater(on) || isThermal(on) ? Surface.fairway : on);
  }

  /** The power the gauge would mark: what the stroke needs, or what it would need by the yardage book. */
  private get marked(): number {
    return this.aids.mark === 'exact' || this.putting
      ? this.plan.power
      : this.book.power(to(this.ball, this.target));
  }

  /** The power at which the mark stands. Null: there is none. */
  get mark(): number | null {
    return this.aids.mark === 'none' ? null : this.marked;
  }

  /** The power of a stroke without a pull. It plays the distance that the player is told, with what the lie takes on top. */
  get tapped(): number {
    if (this.aids.mark === 'exact' || this.aids.plays !== 'told') return this.marked;
    const { read, plan } = this;
    return this.putting && read
      ? clamp((read.power * read.puttRange) / plan.puttRange!, 0.03, 1)
      : plan.power;
  }

  /** The power to which a pull close by snaps: that of the figure the player pulls to. Null: there is none. */
  get wanted(): number | null {
    if (this.aids.mark !== 'level' || this.aids.plays !== 'told' || this.putting) return this.mark;
    return this.book.power(this.playsTo(this.target));
  }

  /** What a full swing is said to reach: here and now, or by the yardage book. */
  get full(): number {
    return this.aids.mark === 'exact' || this.putting ? this.reach : this.book.reach(1);
  }

  /** Metres that the lie takes off the stroke in hand. Null where it takes nothing worth a word. */
  get cost(): ReturnType<Sim['cost']> | null {
    if (this.putting) return null;
    const key = `${this.swing} ${this.plan.power.toFixed(1)} ${this.lieAim}`;
    if (key !== this.costs?.key) this.costs = { key, c: this.sim.cost(this.plan, this.lie) };
    const { c } = this.costs!;
    return Math.max(Math.abs(c.least), Math.abs(c.most)) < 2.5 && !c.jump ? null : c;
  }
  private costs: { key: string; c: ReturnType<Sim['cost']> } | null = null;

  /** Beside a mark that is made for level ground: what the target plays here and now. */
  private noted(d: number, u: Units): string {
    if (this.aids.mark !== 'level' || this.aids.plays !== 'told' || this.putting) return '';
    const plays = this.playsTo(this.target);
    return Math.abs(plays - d) < 3.6 ? '' : `Plays ${long(plays, u).n}`;
  }

  scale(u: Units): GaugeScale {
    const p = this.plan;
    const exact = this.aids.mark === 'exact';
    const d = to(this.ball, this.target);
    // Two honest points fix the scale: what the target needs, and what a full swing gives.
    const bend =
      p.power > 0.1 && p.power < 0.97 && this.reach > 1
        ? Math.log(clamp(d / this.reach, 0.02, 0.99)) / Math.log(p.power)
        : 1.1;
    const book = p.type === 'putt' || exact ? null : this.book;
    const worth = (at: number): { n: string; unit: string } =>
      p.type === 'putt'
        ? short(p.puttRange! * at, u)
        : long(book ? book.reach(at) : this.reach * at ** clamp(bend, 0.4, 2.5), u);
    const live = this.aids.gauge === 'live';
    const label = (at: number) => (p.type === 'putt' ? text(worth(at)) : worth(at).n);
    return {
      marks: QUARTERS.map(([at, name]) => ({ at, label: live ? label(at) : name })),
      target: this.mark,
      targetLabel:
        p.type !== 'putt'
          ? text(long(Math.min(d, this.full), u))
          : exact
            ? 'Hole'
            : text(short(this.toPin, u)),
      note: this.noted(d, u),
      live: live ? (at) => text(worth(at)) : null,
    };
  }
}

const QUARTERS = [
  [0.25, '1/4'],
  [0.5, '1/2'],
  [0.75, '3/4'],
  [1, 'Full'],
] as const;
