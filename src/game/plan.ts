/** What the player means to do next: club, shot, aim point and power, with the preview that follows from them. */
import { along, heading } from '../course/hole.ts';
import { Surface, isThermal, isWater } from '../course/surfaces.ts';
import type { XZ } from '../course/types.ts';
import type { Club, ClubId, Difficulty, Lie, ShotPlan, ShotResult, ShotType, V3 } from '../physics/types.ts';
import { clamp } from './random.ts';
import { club, clubs, strokesFrom, type Sim } from './sim.ts';
import { long, short, text, type Units } from './units.ts';
import type { GaugeScale } from './view.ts';

export const SHOT_LABEL: Record<ShotType, string> = { full: 'Full', knockdown: 'Knock-down', stinger: 'Stinger', pitch: 'Pitch', chip: 'Chip', flop: 'Flop', splash: 'Splash', putt: 'Putt' };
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
  /** Degrees right (+) or left of the target on which the suggested shot should start: slope and wind bring it back. */
  readonly lead: number = 0;
  readonly ball: V3;
  readonly pin: V3;
  private readonly sim: Sim;
  private readonly helped: boolean;
  private readonly lieFor: (aimDeg: number) => Lie;
  /** Aim the lie was worked out for: a tree or a slope is in the way of some lines and not of others. */
  private lieAim: number;
  private stale = true;
  /** Aim of the shot the preview was worked out for. */
  private aimed = 0;
  private cost = 0;
  private last = -1e9;

  constructor(sim: Sim, ball: V3, difficulty: Difficulty, lie: (aimDeg: number) => Lie) {
    this.sim = sim;
    this.ball = ball;
    this.pin = sim.pin;
    this.helped = difficulty === 'casual' || difficulty === 'standard';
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
      // Casual starts on the right line; everyone else has to find it.
      if (difficulty === 'casual' && this.read) this.plan.aimDeg = this.read.aimDeg;
      this.plan.power = clamp((this.helped ? plays : this.toPin + 0.45) / this.plan.puttRange!, 0.03, 1);
      return;
    }
    this.plays = sim.playsLike(ball, this.pin);
    this.target = this.suggest();
    const best = sim.best(ball, this.target, this.lie);
    const straight = heading([ball[0], ball[2]], this.target);
    this.lead = ((best.aimDeg - straight + 540) % 360) - 180;
    this.plan = { ...best, aimDeg: difficulty === 'casual' ? best.aimDeg : straight };
    // The power that reaches it on the right line; on the straight one it may take a little more or less.
    this.powers.set(this.swing, best.power);
    this.solve(4);
  }

  get putting(): boolean {
    return this.plan.type === 'putt';
  }

  /** Clubs this lie allows, longest first. */
  get clubs(): Club[] {
    if (this.onGreen) return clubs.filter((c) => c.id === 'pt');
    const list = clubs.filter((c) => this.sim.usable(c.id, this.lie) && (c.id !== 'pt' || (this.toPin < 40 && this.lie.surface !== Surface.tee)));
    return list.length ? list : clubs.filter((c) => c.id === 'sw');
  }

  /** Room under the ball for an open face. */
  private get good(): boolean {
    return this.lie.quality === 'clean' || this.lie.quality === 'tee' || this.lie.quality === 'sitting';
  }

  get types(): ShotType[] {
    return club(this.plan.club).types.filter((t) => (t !== 'flop' || this.good) && (t !== 'splash' || this.lie.surface === Surface.sand));
  }

  /**
   * Where a sensible player would aim: at the flag if it can be reached, else at the spot in range from
   * which the hole takes the fewest strokes. The few best guesses are played out, struck well and struck
   * a little short, so that slopes, water and thin air have their say.
   */
  private suggest(): XZ {
    const pin: XZ = [this.pin[0], this.pin[2]];
    const here: XZ = [this.ball[0], this.ball[2]];
    const hole = this.sim.hole;
    const range = this.sim.carry(this.clubs[0]!.id) * this.lie.speed * 1.04;
    const bearing = heading(here, pin);
    if (this.toPin < 40) {
      if (this.toPin < 6) return pin;
      let best = pin;
      let value = this.over(pin);
      if (value < 3.1) return pin;
      // A green on an edge: look for a side to miss on, or a way back to level ground first.
      const a = along(bearing);
      const tries: XZ[] = [[-6, 0], [-3, 5], [-3, -5], [0, 8], [0, -8], [4, 0]].map(([f, r]) => [pin[0] + a[0] * f! - a[1] * r!, pin[1] + a[1] * f! + a[0] * r!]);
      for (let k = 0; k < 8; k++) {
        const o = along(k * 45);
        tries.push([here[0] + o[0] * 22, here[1] + o[1] * 22]);
      }
      for (const t of tries) {
        const s = hole.surfaceAt(t[0], t[1]);
        if (s !== Surface.green && s !== Surface.fringe && s !== Surface.fairway && s !== Surface.firstCut && s !== Surface.rough) continue;
        const v = this.over(t) + 0.05;
        if (v < value) [best, value] = [t, v];
      }
      return best;
    }
    const spots: { at: XZ; v: number }[] = [];
    if (this.plays <= range) {
      const a = along(bearing);
      spots.push({ at: pin, v: 0 }, { at: [pin[0] + a[0] * 6, pin[1] + a[1] * 6], v: 0.1 });
    }
    const bad = (x: number, z: number) => {
      const s = hole.surfaceAt(x, z);
      return isThermal(s) || isWater(s);
    };
    const weigh = (p: XZ) => {
      const d = Math.hypot(p[0] - here[0], p[1] - here[1]);
      // Downhill the ball flies on, uphill it stops short.
      const drop = this.ball[1] - hole.ground.height(p[0], p[1]);
      if (d > range + drop * 0.6 || d < Math.min(40, range * 0.4) || !hole.ground.contains(p[0], p[1], 20) || bad(p[0], p[1])) return;
      // What an ordinary miss would find.
      let risk = 0;
      for (const [x, z] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const [qx, qz] = [p[0] + x * d * 0.055, p[1] + z * d * 0.055];
        risk += bad(qx, qz) ? 0.22 : hole.surfaceAt(qx, qz) === Surface.sand ? 0.09 : 0;
      }
      const left = Math.hypot(p[0] - pin[0], p[1] - pin[1]);
      const v = strokesFrom(left, hole.surfaceAt(p[0], p[1])) + risk - Math.min(0.15, Math.max(0, hole.distance('fairway', p[0], p[1])) * 0.02);
      // One of each neighbourhood is enough.
      const near = spots.findIndex((q) => Math.hypot(q.at[0] - p[0], q.at[1] - p[1]) < 26);
      if (near < 0) spots.push({ at: p, v });
      else if (v < spots[near]!.v) spots[near] = { at: p, v };
    };
    if (!spots.length) {
      let from: XZ = here;
      for (const p of [...hole.json.path, pin]) {
        const n = Math.max(1, Math.ceil(Math.hypot(p[0] - from[0], p[1] - from[1]) / 10));
        for (let k = 1; k <= n; k++) weigh([from[0] + ((p[0] - from[0]) * k) / n, from[1] + ((p[1] - from[1]) * k) / n]);
        from = p;
      }
      for (let turn = -50; turn <= 50; turn += 5) {
        const a = along(bearing + turn);
        for (let d = 0.45; d <= 1.01; d += 0.11) weigh([here[0] + a[0] * range * d, here[1] + a[1] * range * d]);
      }
    }
    if (!spots.length) return pin;
    let best = pin;
    let value = Infinity;
    for (const { at } of spots.sort((a, b) => a.v - b.v).slice(0, 4)) {
      const plan = this.sim.best(this.ball, at, this.lie);
      const w = this.worth(plan) * 0.6 + this.worth({ ...plan, power: plan.power * 0.94 }) * 0.4;
      if (w < value - 0.02) {
        value = w;
        best = at;
      }
    }
    return best;
  }

  /** What a short shot at a spot is worth, clean or a little hot. */
  private over(at: XZ): number {
    const plan = this.sim.best(this.ball, at, this.lie);
    return (this.worth(plan) + this.worth({ ...plan, power: Math.min(1, plan.power * 1.1) })) / 2;
  }

  /** Strokes still to come after this shot, struck cleanly. */
  private worth(plan: ShotPlan): number {
    const r = this.sim.preview(plan, this.ball, this.lie);
    if (isThermal(r.endSurface) || isWater(r.endSurface) || this.sim.relief(r).edge) return strokesFrom(this.toPin, this.lie.surface) + 1.4;
    return strokesFrom(Math.hypot(r.end[0] - this.pin[0], r.end[2] - this.pin[2]), r.endSurface);
  }

  setClub(id: ClubId, type?: ShotType): void {
    const c = club(id);
    const p = this.plan;
    p.club = id;
    p.type = type && c.types.includes(type) ? type : p.type;
    if (!this.types.includes(p.type)) p.type = this.types[0] ?? c.types[0]!;
    if (id === 'pt') p.puttRange = this.sim.puttRange(this.toPin * 1.2);
    else {
      // A full wedge is too much from close by, and a pitch will not carry far.
      const d = to(this.ball, this.target);
      if (!type && p.type === 'full' && c.types.includes('pitch') && d < this.sim.carry(id) * 0.5) p.type = 'pitch';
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
    if (this.types.includes(t)) this.plan.type = t;
    this.solve(5);
  }

  shape(shape: ShotPlan['shape'], height: ShotPlan['height']): void {
    this.plan.shape = shape;
    this.plan.height = height;
    this.solve(4);
  }

  aimAt(p: XZ): void {
    if (to(this.ball, p) < 0.3) return;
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
    this.plan.aimDeg = (this.plan.aimDeg + deg + 360) % 360;
    this.stale = true;
    if (this.onGreen) return;
    const d = clamp(to(this.ball, this.target) + metres, 3, 340);
    const a = along(this.plan.aimDeg);
    this.target = [this.ball[0] + a[0] * d, this.ball[2] + a[1] * d];
    // Turning hardly changes the power; it is worked out when the hand rests.
    if (metres) this.plan.power = this.reach ? clamp(this.shareFor(d / this.reach), 0.02, 1) : this.plan.power;
    this.loose = true;
  }
  private loose = false;

  /** Power whose carry is this share of the full one: carry is close to linear in power (golf-physics 11.2). */
  private shareFor(share: number): number {
    return share >= 1 ? 1 : Math.max(0.02, (share - 0.06) / 0.94);
  }

  /** Powers worked out before, so that a club put back into the hand gets its mark back too. */
  private readonly powers = new Map<string, number>();
  private get swing(): string {
    const p = this.plan;
    return `${p.club} ${p.type} ${p.shape} ${p.height}`;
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
    const s = this.sim.solve(p, this.ball, this.lie, to(this.ball, this.target), rounds, this.powers.get(this.swing));
    p.power = s.power;
    this.reach = s.reach;
    this.powers.set(this.swing, s.power);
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
    if (this.stale && (still || t - this.last > this.cost * 5)) {
      this.preview = this.sim.preview(this.plan, this.ball, this.lie);
      this.last = now();
      this.cost = this.last - t;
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
    const spin = (x: number, z: number): XZ => [bx + (x - bx) * c - (z - bz) * s, bz + (x - bx) * s + (z - bz) * c];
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
  }

  /** Where the preview first touches down, and how far a usual miss spreads. */
  landing(): { at: V3; along: number; across: number } | null {
    const r = this.preview;
    if (!r || this.putting) return null;
    const e = r.events.find((x) => x.kind !== 'canopy' && x.kind !== 'flagstick');
    return { at: e?.at ?? r.end, ...this.sim.spread(this.plan, this.lie) };
  }

  scale(u: Units, difficulty: Difficulty): GaugeScale {
    const p = this.plan;
    const quarters = [0.25, 0.5, 0.75, 1];
    if (p.type === 'putt') {
      const marks = quarters.map((at) => ({ at, label: text(short(p.puttRange! * at, u)) }));
      return { marks, target: difficulty === 'sim' ? null : p.power, targetLabel: this.helped ? 'Hole' : text(short(this.toPin, u)) };
    }
    const d = to(this.ball, this.target);
    // Two honest points fix the scale: what the target needs, and what a full swing gives.
    const bend = p.power > 0.1 && p.power < 0.97 && this.reach > 1 ? Math.log(clamp(d / this.reach, 0.02, 0.99)) / Math.log(p.power) : 1.1;
    const marks = quarters.map((at) => ({ at, label: long(this.reach * at ** clamp(bend, 0.4, 2.5), u).n }));
    return { marks, target: p.power, targetLabel: text(long(Math.min(d, this.reach), u)) };
  }
}
