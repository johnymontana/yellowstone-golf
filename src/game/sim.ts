/** The ball simulation as the game asks for it: one hole, one set of conditions, plans in, shots out. */
import { heading, type Hole } from '../course/hole.ts';
import type { GeyserDef, XZ } from '../course/types.ts';
import type { HerdState } from '../graph/types.ts';
import { isThermal, isWater, Surface } from '../course/surfaces.ts';
import * as P from '../physics/index.ts';
import { play } from '../physics/sim.ts';
import { RUN } from '../physics/solve.ts';
import type {
  ClubId,
  Difficulty,
  Env,
  Lie,
  Obstacle,
  ShotPlan,
  ShotResult,
  Swing,
  V3,
} from '../physics/types.ts';
import { clamp } from './random.ts';
import { herdGap, type Found } from './rules.ts';

/** Metres below both the player and the green from which a ball is not fetched, where the hole does not say itself how far down. */
const EDGE = 30;
const BALL = 0.02135;
const DEG = Math.PI / 180;

export interface Conditions {
  wind: { from: number; speed: number; gust: number; seed: number };
  tempC: number;
  stimp: number;
  wet: number;
}

export interface Living {
  herds: HerdState[];
  /** Vents throwing water now. */
  geysers: { def: GeyserDef; radius: number }[];
  flag: boolean;
}

export class Sim {
  readonly hole: Hole;
  readonly pin: V3;
  readonly difficulty: Difficulty;
  private env!: Env;
  private calm!: Env;
  /** The same without the flagstick: how far a club goes does not depend on what it happens to hit. */
  private bare!: Env;
  private herds: readonly HerdState[] = [];
  private readonly walls: Obstacle[];

  constructor(hole: Hole, pin: V3, difficulty: Difficulty) {
    this.hole = hole;
    this.pin = pin;
    this.difficulty = difficulty;
    this.walls = P.fixtures(hole, null);
  }

  /** Call when the wind, the herds, the flag or the geysers change. */
  set(c: Conditions, l: Living): void {
    const h = this.hole;
    this.herds = l.herds;
    const y = (p: XZ) => h.ground.height(p[0], p[1]);
    const obstacles: Obstacle[] = [
      ...this.walls,
      ...l.herds.map((x): Obstacle => ({
        id: x.id,
        kind: 'herd',
        at: [x.at[0], y(x.at), x.at[1]],
        radius: x.radius,
        height: 1.7,
        keep: x.keep,
      })),
      ...l.geysers.map((g): Obstacle => ({
        id: g.def.id,
        kind: 'geyser',
        at: [g.def.at[0], y(g.def.at), g.def.at[1]],
        radius: g.radius,
        height: g.def.height,
      })),
    ];
    if (l.flag) obstacles.push(...P.fixtures(h, this.pin).filter((o) => o.kind === 'flagstick'));
    this.env = {
      air: P.airFor(this.pin[1], c.tempC),
      wind: P.makeWind(c.wind),
      obstacles,
      stimp: c.stimp,
      wet: c.wet,
    };
    this.calm = P.steady(this.env);
    this.bare = { ...this.calm, obstacles: obstacles.filter((o) => o.kind !== 'flagstick') };
  }

  lie(at: V3, aimDeg: number, seed: number, last: ShotResult | null, lefty: boolean): Lie {
    const l = P.lieAt(this.hole, at[0], at[2], aimDeg, P.seeded(seed), last ?? undefined, lefty);
    // A steep stance costs accuracy, which the lie already says. Only a trunk or ground nobody may stand on forbids the swing.
    const barred = isThermal(l.surface) || isWater(l.surface) || Math.abs(l.up) > 40 || Math.abs(l.side) > 34;
    return { ...l, blocked: l.blocked && (barred || /trunk/.test(l.label)) };
  }

  /** What the player's hands did to the plan. */
  shoot(plan: ShotPlan, swing: Swing, from: V3, lie: Lie, seed: number): ShotResult {
    const r = P.simulate(this.hole, this.env, from, P.launchFor(plan, lie, swing), {
      pin: this.pin,
      seed,
      putt: plan.type === 'putt',
      mercy: this.difficulty === 'casual' ? 1.15 : 1,
    });
    return r.holed ? this.falling(r) : r;
  }

  /** The simulation stops at the rim; the picture needs the last ten centimetres. */
  private falling(r: ShotResult): ShotResult {
    const n = 26;
    const at = r.track.length;
    const track = new Float32Array(at + n * 4);
    track.set(r.track);
    const [x, y, z] = [track[at - 3]!, track[at - 2]!, track[at - 1]!];
    const floor = this.pin[1] - 0.1 + BALL;
    for (let i = 1; i <= n; i++) {
      const t = i / 120;
      const k = Math.min(1, t / 0.12) * 0.7;
      track.set(
        [
          track[at - 4]! + t,
          x + (this.pin[0] - x) * k,
          Math.max(floor, y - 4.9 * t * t),
          z + (this.pin[2] - z) * k,
        ],
        at + (i - 1) * 4,
      );
    }
    return { ...r, track, duration: r.duration + n / 120 };
  }

  /** The same shot struck perfectly, without gusts or luck. */
  preview(plan: ShotPlan, from: V3, lie: Lie): ShotResult {
    const f = play(this.hole, this.hole, this.calm, from, P.launchFor(plan, lie, P.perfect(plan)), {
      pin: this.pin,
      putt: plan.type === 'putt',
    });
    return { ...f, penalty: null, next: f.end };
  }

  /**
   * Where the shot ends, water or not. A ball that runs away down a slope counts to where it landed, as in
   * physics/solve.ts: otherwise a tap over the edge of a canyon goes farther than a full swing.
   */
  private endOf(plan: ShotPlan, from: V3, lie: Lie): V3 {
    const f = play(this.hole, this.hole, this.bare, from, P.launchFor(plan, lie, P.perfect(plan)), {
      trees: false,
    });
    return this.ranAway(plan, f) ? f.events[0]!.at : f.end;
  }

  private ranAway(plan: ShotPlan, f: Pick<ShotResult, 'end' | 'events' | 'carry'>): boolean {
    const land = f.events[0]!.at;
    const run = RUN[plan.type] * (P.club(plan.club).loft < 20 ? 1.6 : 1);
    return Math.hypot(f.end[0] - land[0], f.end[2] - land[2]) > 8 + run * f.carry;
  }

  /**
   * Metres right (+) or left of where the same swing goes when it is struck straight, in the mean wind: the player's own
   * miss, without what slope and wind do. A ball that runs away counts to where it landed.
   */
  miss(plan: ShotPlan, r: ShotResult, straight: ShotResult): number {
    if (!this.ranAway(plan, r) && !this.ranAway(plan, straight)) return r.side - straight.side;
    const [a, b] = [r.events[0]!.at, straight.events[0]!.at];
    const deg = (plan.aimDeg * Math.PI) / 180;
    return (a[0] - b[0]) * Math.cos(deg) + (a[2] - b[2]) * Math.sin(deg);
  }

  /** Metres the shot travels along the ground. */
  reachOf(plan: ShotPlan, from: V3, lie: Lie): number {
    const end = this.endOf(plan, from, lie);
    return Math.hypot(end[0] - from[0], end[2] - from[2]);
  }

  /** Degrees right (+) or left of its aim at which the shot ends: what slope and wind do to it. */
  stray(plan: ShotPlan, from: V3, lie: Lie): number {
    const end = this.endOf(plan, from, lie);
    return ((heading([from[0], from[2]], [end[0], end[2]]) - plan.aimDeg + 900) % 360) - 180;
  }

  /** Inside the room that the animals of today are given. */
  crowded(at: XZ): boolean {
    return this.herds.some((h) => herdGap(h, at[0], at[1]) < h.keep);
  }

  /** A house stands there. */
  built(at: XZ): boolean {
    return this.walls.some(
      (o) => o.kind === 'building' && Math.hypot(at[0] - o.at[0], at[1] - o.at[2]) < o.radius,
    );
  }

  /** A house stands close in front of who plays from here to there. */
  shut(at: XZ, to: XZ): boolean {
    const d = Math.hypot(to[0] - at[0], to[1] - at[1]) || 1;
    const [x, z] = [(to[0] - at[0]) / d, (to[1] - at[1]) / d];
    return this.walls.some((o) => {
      const [a, b] = [o.at[0] - at[0], o.at[2] - at[1]];
      const on = a * x + b * z;
      return o.kind === 'building' && on > 0 && on < Math.min(d, 30) && Math.abs(a * z - b * x) < o.radius;
    });
  }

  /**
   * Power that brings this shot to rest `want` metres away, and what a full swing would reach. On broken ground several
   * powers may do; `near` is one that did before, and is kept if it still does, so that the mark does not jump about.
   */
  solve(
    plan: ShotPlan,
    from: V3,
    lie: Lie,
    want: number,
    rounds: number,
    near?: number,
  ): { power: number; reach: number } {
    return P.finish(this.solving(plan, from, lie, want, rounds, near));
  }

  /** The same with a stop after every flight, for work that must not hold up a frame. */
  *solving(
    plan: ShotPlan,
    from: V3,
    lie: Lie,
    want: number,
    rounds: number,
    near?: number,
  ): Generator<void, { power: number; reach: number }> {
    const at = (power: number) => this.reachOf({ ...plan, power }, from, lie);
    const reach = at(1);
    yield;
    if (reach <= want * 1.004) return { power: 1, reach };
    const close = Math.max(0.3, want * 0.006);
    let lo = 0;
    let hi = 1;
    let dlo = -want;
    let dhi = reach - want;
    const cost = (p: number, miss: number) =>
      Math.abs(miss) + (near === undefined ? 0 : Math.abs(p - near) * want * 0.15);
    let best = { power: 1, miss: dhi };
    const known = near !== undefined && near < 1 ? 1 : 0;
    if (near === 1 && dhi < close * 2) return { power: 1, reach };
    for (let i = 0; i < rounds + known; i++) {
      const p =
        i < known
          ? near!
          : (i - known) % 3 === 2
            ? (lo + hi) / 2
            : lo + (hi - lo) * clamp(-dlo / (dhi - dlo), 0.06, 0.94);
      const e = at(p) - want;
      yield;
      if (cost(p, e) < cost(best.power, best.miss)) best = { power: p, miss: e };
      if (Math.abs(e) < (i < known ? close * 2 : close)) break;
      if (e < 0) {
        lo = p;
        dlo = e;
      } else {
        hi = p;
        dhi = e;
      }
    }
    return { power: clamp(best.power, 0.02, 1), reach };
  }

  /** The club, shot and power a good player would take to a target. */
  best(from: V3, target: XZ, lie: Lie, club?: ClubId): ShotPlan {
    return P.finish(this.planning(from, target, lie, club));
  }
  /** The same with a stop after every flight. */
  planning(from: V3, target: XZ, lie: Lie, club?: ClubId): Generator<void, ShotPlan> {
    return P.planning(this.hole, this.calm, from, target, lie, club);
  }

  playsLike(from: V3, to: V3): number {
    return P.playsLike(this.hole, this.calm, from, to);
  }

  read(from: V3): ReturnType<typeof P.puttLine> {
    return P.puttLine(this.hole, this.calm, from, this.pin);
  }

  puttRange(metres: number): number {
    return P.puttRangeFor(metres);
  }

  /** Carry on level ground in this air: the number beside a club. */
  carry(id: ClubId): number {
    return P.carryOf(id, this.env.air);
  }

  spread(plan: ShotPlan, lie: Lie): P.Scatter {
    return P.spread(plan.club, lie, this.difficulty, plan);
  }

  usable(id: ClubId, lie: Lie): boolean {
    return P.usable(id, lie);
  }

  /** The building, the pillar of rock or the aiming post next to a spot. */
  private beside(x: number, z: number): string | undefined {
    const near = this.walls
      .filter((o) => o.kind !== 'boulder')
      .map((o) => ({ o, d: Math.hypot(x - o.at[0], z - o.at[2]) - o.radius }))
      .sort((a, b) => a.d - b.d)[0];
    if (!near || near.d > 3) return undefined;
    if (near.o.kind === 'post') return 'the aiming post';
    if (near.o.id === P.TEE_DECK) return P.TEE_DECK;
    return this.hole.json.landmarks?.find((k) => k.name === near.o.id)?.name ?? 'a building';
  }

  /** The rules, asked after the fact. */
  relief(r: ShotResult): Found {
    const [x, y, z] = r.end;
    const { canyon } = this.hole.json;
    const level = Math.min(r.start[1], this.pin[1]);
    if (r.holed || y > (canyon?.below ?? level - EDGE) || r.events.some((e) => e.kind === 'out'))
      return { ...P.relief(this.hole, this.env, r), herds: this.herds, beside: this.beside(x, z) };
    // Down the canyon wall or off the mountain: nobody climbs after it. Dropped on the fairway beside its way, or else on
    // the last level ground it passed over.
    if (canyon?.drop) {
      const [dx, dz] = canyon.drop;
      const next: V3 = [dx, this.hole.ground.height(dx, dz) + BALL, dz];
      return { penalty: 'unplayable', strokes: 1, free: false, next, edge: true };
    }
    const over = (next: V3): Found => ({ penalty: 'unplayable', strokes: 1, free: false, next, edge: true });
    const brink = canyon ? canyon.below + 2 : level - EDGE / 3;
    const teed = this.hole.surfaceAt(r.start[0], r.start[2]) === Surface.tee;
    const t = r.track;
    let asked = false;
    for (let o = t.length - 4; o >= 0; o -= 12) {
      const [px, pz] = [t[o + 1]!, t[o + 3]!];
      const g = this.hole.ground.contains(px, pz, 8) ? this.hole.ground.height(px, pz) : -Infinity;
      if (g <= brink) continue;
      // Still beside the tee: from there it is teed up again.
      if (teed && Math.hypot(px - r.start[0], pz - r.start[2]) < 40) break;
      const turf = asked ? null : this.turfNear(px, pz);
      asked = true;
      if (turf) return over(turf);
      if (
        Math.hypot(px - x, pz - z) > 3 &&
        Math.hypot(px - this.pin[0], pz - this.pin[2]) > 4 &&
        this.hole.surfaceAt(px, pz) !== Surface.green &&
        P.playable(this.hole, this.env, px, pz)
      )
        return over([px, g + BALL, pz]);
    }
    return { ...over(r.start), again: teed };
  }

  /** Fairway nearest to a point: half a metre inside its edge, where the ground is level enough to stand on. */
  private turfNear(x: number, z: number): V3 | null {
    for (let r = 0; r <= 90; r += 2) {
      let best: V3 | null = null;
      let flattest = 0.14;
      for (let a = 0; a < 360; a += r < 20 ? 15 : 5) {
        const p: XZ = [x + r * Math.cos(a * DEG), z + r * Math.sin(a * DEG)];
        if (this.hole.surfaceAt(...p) !== Surface.fairway || !P.playable(this.hole, this.env, ...p)) continue;
        const g = this.hole.ground;
        const slope =
          Math.hypot(
            g.height(p[0] + 1, p[1]) - g.height(p[0] - 1, p[1]),
            g.height(p[0], p[1] + 1) - g.height(p[0], p[1] - 1),
          ) / 2;
        if (slope < flattest) [flattest, best] = [slope, [p[0], g.height(...p) + BALL, p[1]]];
      }
      if (best) return best;
    }
    return null;
  }

  unplayable(ball: V3, lastFrom: V3): P.Relief {
    return P.unplayable(this.hole, this.env, ball, lastFrom);
  }
}

export const clubs = P.CLUBS;
export const club = P.club;
export const strokesFrom = P.expectedStrokes;
