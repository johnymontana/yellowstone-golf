/**
 * One shot from strike to rest: flight, bounces, trees and other obstacles, slide and roll, the hole.
 * Method and constants: docs/research/golf-physics.md. Everything random comes from the seed.
 */
import { Surface, type SurfaceId } from '../course/surfaces.ts';
import type { Heightfield } from '../course/heightfield.ts';
import type { Hole } from '../course/hole.ts';
import { Ball, fly, G, KF, RADIUS, strike } from './flight.ts';
import { puttSpeed, STIMP } from './launch.ts';
import { type Logs, logsOf, meetLog } from './logs.ts';
import { gauss, seeded, type Rnd } from './rng.ts';
import { isHard, turfTable, type Turf } from './turf.ts';
import type { Env, Launch, Obstacle, ShotEvent, ShotEventKind, ShotResult, V3, WindField } from './types.ts';
import type { Wind } from './wind.ts';
import { foliage, trunkAt, woodsOf, type Woods } from './woods.ts';

export interface SimOptions {
  pin?: V3;
  /**
   * Leave it out for the typical shot, as a preview wants it: true bounces, and a crown stops the ball only where
   * a hit is more likely than not.
   */
  seed?: number;
  putt?: boolean;
  /** Seconds; the ball is stopped where it is. */
  maxTime?: number;
  /** Factor on the speed at which the hole still catches the ball. 1.15 on Casual. */
  mercy?: number;
  /** false: fly through trees. For working out clubs. */
  trees?: boolean;
}

/** The part of a hole the ball needs. */
export type Site = Pick<Hole, 'surfaceAt'> & { ground: Pick<Heightfield, 'sample' | 'max' | 'size'> };

/** Samples a second in ShotResult.track. */
export const RATE = 120;
const TICK = 1 / RATE;
const MAX_TIME = 90;
/** After this long the ground gets sticky, so that no slope keeps a ball rolling for ever. */
const PATIENCE = 28;
/** Rebounds slower than this do not leave the ground, m/s. */
const DEAD = 0.35;
const SLIDE = 0.35;
const BRISK = 6;
export const HOLE_R = 0.054;
const CUP_DEPTH = 0.1016;
/** Fastest a ball may cross the middle of the hole and still fall. */
const CATCH = 1.63;
/** Out of bounds: this close to the edge of the square. */
export const MARGIN = 8;
const RAD = Math.PI / 180;

/** Metres a ball goes before it looks again for what stands about it. */
const ABOUT = 12;

const MODE = { fly: 0, ground: 1, cup: 2, done: 3 } as const;

/** What stands in the way, as the ball asks for it. It is the same for every shot past it. */
interface Solid {
  o: Obstacle;
  x: number;
  z: number;
  r: number;
  low: number;
  high: number;
  /** Per wall: first corner x, z, outward normal x, z, length. */
  walls: Float64Array | null;
  /** Of one that is flat on top: elevation above (x, z), and its rise east and south. `high` is the highest there. */
  top: [number, number, number] | null;
}

const TRACK = new Float32Array((MAX_TIME * RATE + 4) * 4);

/** Fraction of the move (dx, dz) at which a point meets a circle of radius r at offset (ox, oz) from its centre; 2 = it does not. */
function meet(ox: number, oz: number, dx: number, dz: number, r: number): number {
  const b = ox * dx + oz * dz;
  if (b >= 0) return 2;
  const c = ox * ox + oz * oz - r * r;
  if (c <= 0) return 0;
  const a = dx * dx + dz * dz;
  const d = b * b - a * c;
  if (d < 0) return 2;
  const t = (-b - Math.sqrt(d)) / a;
  return t <= 1 ? t : 2;
}

export function inside(poly: readonly (readonly [number, number])[], x: number, z: number): boolean {
  let odd = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[i]!;
    const [bx, bz] = poly[j]!;
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) odd = !odd;
  }
  return odd;
}

const SOLIDS = new WeakMap<Obstacle, Solid>();
function solid(o: Obstacle): Solid {
  let s = SOLIDS.get(o);
  if (!s) SOLIDS.set(o, (s = shape(o)));
  return s;
}

function shape(o: Obstacle): Solid {
  const s: Solid = {
    o,
    x: o.at[0],
    z: o.at[2],
    r: o.radius,
    low: o.at[1],
    high: o.at[1] + o.height,
    walls: null,
    top: null,
  };
  const p = o.poly;
  if (o.kind !== 'building' || !p || p.length < 3) return s;
  let area = 0;
  for (let i = 0; i < p.length; i++) {
    const [ax, az] = p[i]!;
    const [bx, bz] = p[(i + 1) % p.length]!;
    area += ax * bz - bx * az;
  }
  const w: number[] = [];
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (let i = 0; i < p.length; i++) {
    const [ax, az] = p[i]!;
    const [bx, bz] = p[(i + 1) % p.length]!;
    const l = Math.hypot(bx - ax, bz - az);
    x0 = Math.min(x0, ax);
    x1 = Math.max(x1, ax);
    z0 = Math.min(z0, az);
    z1 = Math.max(z1, az);
    if (l < 0.01) continue;
    // Every wall runs the same way round, so that (-nz, nx) points along it from its first corner.
    if (area > 0) w.push(ax, az, (bz - az) / l, (ax - bx) / l, l);
    else w.push(bx, bz, (az - bz) / l, (bx - ax) / l, l);
  }
  s.walls = Float64Array.from(w);
  s.x = (x0 + x1) / 2;
  s.z = (z0 + z1) / 2;
  if (o.flat) {
    const [gx, gz] = o.flat;
    const above = (x: number, z: number) => o.at[1] + o.height + (x - o.at[0]) * gx + (z - o.at[2]) * gz;
    s.top = [above(s.x, s.z), gx, gz];
    s.high = Math.max(...p.map((c) => above(...c)));
  }
  s.r = Math.hypot(x1 - x0, z1 - z0) / 2;
  return s;
}

type Hit = 'none' | 'ground' | 'trunk' | 'log' | 'solid' | 'wall' | 'roof';

class Shot extends Ball {
  private readonly site: Site;
  private readonly env: Env;
  private readonly wind: WindField;
  private readonly turf: Turf[];
  private readonly woods: Woods | null;
  private readonly logs: Logs | null;
  private readonly solids: Solid[];
  /** Animals and jets that this ball has met. */
  private readonly met = new Set<Solid>();
  private readonly rnd: Rnd | null;
  private readonly mercy: number;
  private readonly putt: boolean;
  private readonly pin: V3 | null;
  /** The flagstick, when it stands in the hole. */
  private readonly stick: Obstacle | null;
  private readonly edge: number;
  private readonly ceiling: number;

  private mode: number = MODE.fly;
  /** Seconds since the strike, inside the current tick too. */
  t = 0;
  readonly events: ShotEvent[] = [];
  holed = false;
  out = false;
  /** Set by the first landing: x, z, descent angle, time. */
  landX = NaN;
  landZ = NaN;
  landDeg = 0;
  apex = 0;
  surf: SurfaceId = Surface.meadow;

  /** Ground normal at the ball while it is on the ground. */
  private nx = 0;
  private ny = 1;
  private nz = 0;
  /** Foliage: contacts expected since the last one, and the number that makes one. */
  private leaves = 0;
  private enough = Math.LN2;
  private bodies = 0;
  private bump = Math.LN2;
  /** The hole has judged this pass. */
  private judged = false;
  private jet = 0;
  // Where the ball was some time ago, to notice when it no longer gets anywhere.
  private restX = 0;
  private restZ = 0;
  private restT = 0;

  // First obstacle met in the current step.
  private hit: Hit = 'none';
  private when = 2;
  private hx = 0;
  /** Only off a boulder: everything else stands upright. */
  private hy = 0;
  private hz = 0;
  private what: Solid | null = null;
  // The step under test.
  private ax = 0;
  private ay = 0;
  private az = 0;
  private dx = 0;
  private dy = 0;
  private dz = 0;
  private len = 0;

  constructor(site: Site, hole: Hole | null, env: Env, opts: SimOptions) {
    super();
    this.site = site;
    this.env = env;
    const w = env.wind as Partial<Wind> & WindField;
    this.wind = hole && w.over ? w.over(hole) : w;
    this.turf = turfTable(env.stimp, env.wet);
    this.woods = hole && opts.trees !== false && hole.trees.count ? woodsOf(hole) : null;
    this.logs = hole && opts.trees !== false ? logsOf(hole) : null;
    this.rnd = opts.seed === undefined ? null : seeded(opts.seed);
    this.mercy = opts.mercy ?? 1;
    this.putt = opts.putt ?? false;
    this.pin = opts.pin ?? null;
    let stick: Obstacle | null = null;
    this.solids = [];
    for (const o of env.obstacles) {
      // The stick in the hole is part of the hole for a rolling ball.
      if (
        o.kind === 'flagstick' &&
        this.pin &&
        Math.hypot(o.at[0] - this.pin[0], o.at[2] - this.pin[2]) < 0.1
      )
        stick = o;
      this.solids.push(solid(o));
    }
    this.stick = stick;
    this.edge = site.ground.size / 2 - MARGIN;
    this.ceiling = site.ground.max + RADIUS;
    if (this.rnd) {
      this.enough = -Math.log(1 - this.rnd());
      this.bump = -Math.log(1 - this.rnd());
    }
  }

  // ------------------------------------------------------------------ loop

  /** Returns the number of samples in TRACK. */
  run(maxTime: number): number {
    const y0 = this.y;
    let n = 0;
    this.put(n++);
    const last = Math.min(maxTime, MAX_TIME) * RATE;
    while (this.mode !== MODE.done && n <= last) {
      this.left = TICK;
      this.knocks = 0;
      for (let i = 0; this.left > 1e-7 && this.mode !== MODE.done; i++) {
        if (this.mode === MODE.cup) this.rattle();
        else if (this.mode === MODE.ground) this.contact();
        else if (i < 10) this.flight();
        // Wedged between two things and hitting both without moving: let friction have it.
        else this.touch();
      }
      this.t = n / RATE;
      this.put(n++);
      if (this.y - y0 > this.apex) this.apex = this.y - y0;
    }
    return n;
  }

  private put(n: number): void {
    const o = n * 4;
    TRACK[o] = n / RATE;
    TRACK[o + 1] = this.x;
    TRACK[o + 2] = this.y;
    TRACK[o + 3] = this.z;
    if (this.judged && this.pin && this.mode === MODE.ground) {
      // A ball that lips out dips into the hole on its way across.
      const d2 = ((this.x - this.pin[0]) ** 2 + (this.z - this.pin[2]) ** 2) / (HOLE_R * HOLE_R);
      if (d2 < 1) TRACK[o + 2]! -= 0.4 * RADIUS * Math.sqrt(1 - d2);
    }
  }

  private speed(): number {
    return Math.sqrt(this.vx * this.vx + this.vy * this.vy + this.vz * this.vz);
  }

  log(kind: ShotEventKind, ref?: string): void {
    const e: ShotEvent = {
      // The clock is set anew after every tick; rounding must not put an event before the one it follows.
      t: Math.max(this.t, this.events[this.events.length - 1]?.t ?? 0),
      kind,
      at: [this.x, this.y, this.z],
      speed: this.speed(),
      surface: this.surf,
    };
    if (ref !== undefined) e.ref = ref;
    this.events.push(e);
  }

  // ------------------------------------------------------------------ air

  /** The wind is asked for 30 times a second: it is the dearest part of a flight and changes slowly. */
  private windT = 0;
  private readonly gale = new Float64Array(3);

  // The time left in the tick and the length of the step are fields: as arguments they would go on the heap.
  private left = 0;
  private step = 0;
  /** Things a rolling ball has run into during this tick. */
  private knocks = 0;

  /** Fly for the rest of the tick; stops at the first contact. */
  private flight(): void {
    const h = this.left;
    this.step = h;
    this.left = 0;
    if (this.t >= this.windT) {
      const w = this.wind(this.x, this.y, this.z, this.t);
      this.gale[0] = w[0];
      this.gale[1] = w[1];
      this.gale[2] = w[2];
      this.windT = this.t + 4 * TICK - 1e-6;
    }
    const vx = this.vx;
    const vy = this.vy;
    const vz = this.vz;
    this.begin();
    fly(this, h, this.env.air, this.gale);
    this.end();
    this.scan(false);

    const g = this.site.ground;
    let f = this.when > 1 ? 1 : this.when;
    if (Math.min(this.ay, this.y) < this.ceiling) {
      const low = this.gap(f);
      let hi = low < 0 ? f : 0;
      // A low, fast ball may clip a crest between the ends of the step.
      if (!hi && low < 0.4 && this.len > 0.15 && this.gap(f / 2) < 0) hi = f / 2;
      if (hi) {
        let lo = 0;
        for (let i = 0; i < 18; i++) {
          const m = (lo + hi) / 2;
          if (this.gap(m) < 0) hi = m;
          else lo = m;
        }
        f = lo;
        this.hit = 'ground';
      }
    }
    if (this.hit === 'none') {
      const e = this.edge + MARGIN - 0.5;
      this.t += h;
      if (Math.abs(this.x) > e || Math.abs(this.z) > e) this.lost();
      return;
    }
    this.x = this.ax + this.dx * f;
    this.y = this.ay + this.dy * f;
    this.z = this.az + this.dz * f;
    this.vx = vx + (this.vx - vx) * f;
    this.vy = vy + (this.vy - vy) * f;
    this.vz = vz + (this.vz - vz) * f;
    this.t += h * f;
    if (this.hit === 'ground') {
      this.deck = null;
      const s = g.sample(this.x, this.z);
      this.land(s[0], s[1], s[2]);
    } else if (this.hit === 'roof' && this.what!.top) {
      this.deck = this.what;
      this.land(this.topOf(this.what!, this.x, this.z), this.what!.top[1], this.what!.top[2]);
    } else this.knock();
    this.left = h * (1 - f);
  }

  private begin(): void {
    this.ax = this.x;
    this.ay = this.y;
    this.az = this.z;
  }

  private end(): void {
    this.dx = this.x - this.ax;
    this.dy = this.y - this.ay;
    this.dz = this.z - this.az;
    this.len = Math.sqrt(this.dx * this.dx + this.dy * this.dy + this.dz * this.dz);
    this.hit = 'none';
    this.when = 2;
  }

  /** Height of the ball above the ground at fraction f of the step. */
  private gap(f: number): number {
    return (
      this.ay +
      this.dy * f -
      RADIUS -
      this.site.ground.sample(this.ax + this.dx * f, this.az + this.dz * f)[0]
    );
  }

  /** The ball meets the ground at height gy with slope (gx, gz). */
  private land(gy: number, gx: number, gz: number): void {
    const { x, z } = this;
    this.y = gy + RADIUS;
    this.surf = this.deck ? Surface.paved : this.site.surfaceAt(x, z);
    const turf = this.turf[this.surf]!;
    const v = this.speed();
    let k = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
    let nx = -gx * k;
    let ny = k;
    let nz = -gz * k;
    let vn = -(this.vx * nx + this.vy * ny + this.vz * nz);
    const first = this.landX !== this.landX;
    if (first) {
      this.landX = x;
      this.landZ = z;
      this.landDeg = Math.atan2(-this.vy, Math.hypot(this.vx, this.vz)) / RAD;
    }
    if (this.wetOrOut()) return;
    if (this.slam()) return;
    if (this.rnd && !(this.putt && vn < 1)) {
      // The turf is not the smooth sheet the map shows. Small hops feel less of it.
      const s = Math.tan(turf.bumpy * RAD) * Math.min(1, vn / 3);
      const px = gx + s * gauss(this.rnd);
      const pz = gz + s * gauss(this.rnd);
      k = 1 / Math.sqrt(px * px + 1 + pz * pz);
      const tilted = -(this.vx * -px * k + this.vy * k + this.vz * -pz * k);
      if (tilted > 0) {
        nx = -px * k;
        ny = k;
        nz = -pz * k;
        vn = tilted;
      }
    }
    // A putt's hop off the putter is not a landing.
    if ((first && !this.putt) || vn > 0.6) {
      this.log(this.surf === Surface.sand ? 'sand' : isHard(this.surf) ? 'hard' : 'bounce');
      for (const s of this.solids) {
        if (s.o.kind === 'herd' && Math.hypot(x - s.x, z - s.z) < s.r && !this.met.has(s)) {
          this.met.add(s);
          this.log('herd', s.o.id);
        }
      }
    }
    if (this.plugs(vn, v)) {
      this.halt();
      return;
    }
    this.bounce(nx, ny, nz, Math.max(0, vn), turf);
  }

  /** Steep, hard landings bury the ball in sand; wet ground swallows it. */
  private plugs(vn: number, v: number): boolean {
    if (this.surf === Surface.mat) return vn > 8;
    if (this.surf !== Surface.sand || vn < 14 || vn < v * Math.SQRT1_2) return false;
    return this.rnd !== null && this.rnd() < 0.25;
  }

  /** Plough and friction (research 5.1), then either a rebound or contact with the ground. */
  private bounce(nx: number, ny: number, nz: number, vn: number, s: Turf): void {
    const e = s.ei + (s.e0 - s.ei) * Math.exp(-vn / s.vs);
    const loss = Math.min(0.92, s.plough * vn);
    const kv = 1 - loss;
    const kw = 1 - s.q * loss;
    let vx = (this.vx + nx * vn) * kv;
    let vy = (this.vy + ny * vn) * kv;
    let vz = (this.vz + nz * vn) * kv;
    this.wx *= kw;
    this.wy *= kw;
    this.wz *= kw;
    const sx = vx - RADIUS * (this.wy * nz - this.wz * ny);
    const sy = vy - RADIUS * (this.wz * nx - this.wx * nz);
    const sz = vz - RADIUS * (this.wx * ny - this.wy * nx);
    const sl = Math.sqrt(sx * sx + sy * sy + sz * sz);
    const j = (1 + e) * vn;
    const k = sl <= 3.5 * s.mu * j ? -2 / 7 : (-s.mu * j) / sl;
    vx += k * sx;
    vy += k * sy;
    vz += k * sz;
    const c = (-2.5 / RADIUS) * k;
    this.wx += c * (ny * sz - nz * sy);
    this.wy += c * (nz * sx - nx * sz);
    this.wz += c * (nx * sy - ny * sx);
    const up = e * vn;
    if (up < DEAD) {
      this.vx = vx;
      this.vy = vy;
      this.vz = vz;
      this.touch();
    } else {
      this.vx = vx + nx * up;
      this.vy = vy + ny * up;
      this.vz = vz + nz * up;
      this.mode = MODE.fly;
    }
  }

  // ------------------------------------------------------------------ ground

  /** The surface changes slowly along the ground: look it up again after a few centimetres. */
  private askX = Infinity;
  private askZ = 0;
  private ask(): void {
    this.askX = this.x;
    this.askZ = this.z;
    this.surf = this.deck ? Surface.paved : this.site.surfaceAt(this.x, this.z);
  }

  /** What the ball stands on, if that is not the ground: a viaduct or a wall. */
  private deck: Solid | null = null;
  private readonly plane = new Float64Array(3);

  private topOf(s: Solid, x: number, z: number): number {
    const t = s.top!;
    return t[0] + (x - s.x) * t[1] + (z - s.z) * t[2];
  }

  /** Height and slope of what is under a ball that rolls. From a block of a viaduct it goes on to the next one, or over the side. */
  private under(): ArrayLike<number> {
    if (this.deck && !inside(this.deck.o.poly!, this.x, this.z)) {
      const low = this.y - RADIUS;
      this.deck =
        this.about.find(
          (s) =>
            s.top && inside(s.o.poly!, this.x, this.z) && Math.abs(this.topOf(s, this.x, this.z) - low) < 0.2,
        ) ?? null;
      this.ask();
    }
    if (!this.deck) return this.site.ground.sample(this.x, this.z);
    this.plane[0] = this.topOf(this.deck, this.x, this.z);
    this.plane[1] = this.deck.top![1];
    this.plane[2] = this.deck.top![2];
    return this.plane;
  }

  /** Go from flight to contact. */
  private touch(): void {
    this.mode = MODE.ground;
    this.ask();
    this.restX = this.x;
    this.restZ = this.z;
    this.restT = this.t;
    this.settle();
  }

  /** Sit on the ground at (x, z) and drop the velocity across it. */
  private settle(): void {
    const s = this.under();
    const k = 1 / Math.sqrt(s[1] * s[1] + 1 + s[2] * s[2]);
    this.y = s[0] + RADIUS;
    this.nx = -s[1] * k;
    this.ny = k;
    this.nz = -s[2] * k;
    const vn = this.vx * this.nx + this.vy * this.ny + this.vz * this.nz;
    this.vx -= this.nx * vn;
    this.vy -= this.ny * vn;
    this.vz -= this.nz * vn;
  }

  /** Slide or roll for half a tick at most. */
  private contact(): void {
    const h = Math.min(this.left, TICK / 2);
    this.step = h;
    this.left -= h;
    const { nx, ny, nz } = this;
    if (Math.abs(this.x - this.askX) + Math.abs(this.z - this.askZ) > 0.04) this.ask();
    if (this.wetOrOut()) return;
    const turf = this.turf[this.surf]!;
    const gn = G * ny;
    // Gravity along the slope.
    const tx = nx * gn;
    const ty = ny * gn - G;
    const tz = nz * gn;
    const sx = this.vx - RADIUS * (this.wy * nz - this.wz * ny);
    const sy = this.vy - RADIUS * (this.wz * nx - this.wx * nz);
    const sz = this.vz - RADIUS * (this.wx * ny - this.wy * nx);
    const sl = Math.sqrt(sx * sx + sy * sy + sz * sz);
    const sp = this.speed();
    const slow = this.t > PATIENCE ? 1 + (this.t - PATIENCE) * 0.25 : 1;
    if (sp > BRISK && !this.putt) {
      // Air and grass blades hold back a fast ball. Below this speed the measured rolling resistance has them in it.
      // Putts are struck for the plain resistance.
      const k = 1 - Math.min(0.5, (0.5 * KF * this.env.air.rho * (sp * sp - BRISK * BRISK) * h) / sp);
      this.vx *= k;
      this.vy *= k;
      this.vz *= k;
    }
    if (sl > 0.05) {
      const k = (Math.min(Math.max(SLIDE, turf.roll) * gn, sl / (3.5 * h)) / sl) * h;
      this.vx += tx * h - k * sx;
      this.vy += ty * h - k * sy;
      this.vz += tz * h - k * sz;
      const c = (2.5 / RADIUS) * k;
      this.wx += c * (ny * sz - nz * sy);
      this.wy += c * (nz * sx - nx * sz);
      this.wz += c * (nx * sy - ny * sx);
    } else {
      const hold = turf.roll * slow * gn;
      const pull = (5 / 7) * Math.sqrt(tx * tx + ty * ty + tz * tz);
      if (sp < 0.03 && pull <= hold) {
        this.halt();
        return;
      }
      const d = sp > 1e-6 ? 1 - Math.min(hold * h, sp) / sp : 0;
      this.vx = this.vx * d + (5 / 7) * tx * h;
      this.vy = this.vy * d + (5 / 7) * ty * h;
      this.vz = this.vz * d + (5 / 7) * tz * h;
      this.wx = (ny * this.vz - nz * this.vy) / RADIUS;
      this.wy = (nz * this.vx - nx * this.vz) / RADIUS;
      this.wz = (nx * this.vy - ny * this.vx) / RADIUS;
    }

    this.begin();
    this.x += this.vx * h;
    this.y += this.vy * h;
    this.z += this.vz * h;
    this.end();
    this.scan(true);
    if (this.hit !== 'none') {
      this.x = this.ax + this.dx * this.when;
      this.z = this.az + this.dz * this.when;
      // The rest of the step is still to come, or a ball that rolls along a trunk or a wall would stop and start.
      const f = this.knocks++ < 6 ? this.when : 1;
      this.left += h * (1 - f);
      this.t += h * f;
      this.knock();
      this.settle();
      if (this.hit === 'log' && this.speed() < 0.06) {
        // It leans on the wood.
        this.halt();
        return;
      }
    } else {
      this.t += h;
      if (this.pin && this.cup(this.pin)) return;
      const up = this.deck !== null;
      const s = this.under();
      if (up && !this.deck && this.y > s[0]! + RADIUS + 0.05) {
        // Over the side.
        this.mode = MODE.fly;
        return;
      }
      const k = 1 / Math.sqrt(s[1] * s[1] + 1 + s[2] * s[2]);
      const mx = -s[1] * k;
      const mz = -s[2] * k;
      const vn = this.vx * mx + this.vy * k + this.vz * mz;
      if (vn > G * k * h + 0.01) {
        // The ground falls away faster than the ball does.
        this.y = Math.max(this.y, s[0] + RADIUS);
        this.vx -= mx * G * k * h;
        this.vy -= k * G * k * h;
        this.vz -= mz * G * k * h;
        this.mode = MODE.fly;
        return;
      }
      if (vn < -1) {
        this.y = s[0] + RADIUS;
        this.log(this.surf === Surface.sand ? 'sand' : isHard(this.surf) ? 'hard' : 'bounce');
        this.bounce(mx, k, mz, -vn, turf);
        return;
      }
      this.y = s[0] + RADIUS;
      this.nx = mx;
      this.ny = k;
      this.nz = mz;
      this.vx -= mx * vn;
      this.vy -= k * vn;
      this.vz -= mz * vn;
    }
    if (this.t - this.restT > 0.5) {
      if (Math.hypot(this.x - this.restX, this.z - this.restZ) < 0.012) {
        this.halt();
        return;
      }
      this.restX = this.x;
      this.restZ = this.z;
      this.restT = this.t;
    }
  }

  private halt(): void {
    this.vx = this.vy = this.vz = this.wx = this.wy = this.wz = 0;
    if (this.pin && Math.hypot(this.x - this.pin[0], this.z - this.pin[2]) < HOLE_R) {
      this.drop();
      return;
    }
    this.free();
    this.ask();
    if (!this.wetOrOut()) this.mode = MODE.done;
  }

  /** Whether it came to rest on something that was built. */
  get aloft(): boolean {
    return this.deck !== null;
  }

  /** Never rest inside a trunk, a post or a house. */
  private free(): void {
    const w = this.woods;
    for (let k = 0; k < 8; k++) {
      this.moved = false;
      if (w) w.trees.near(this.x, this.z, 0.6, this.push);
      for (const s of this.solids) {
        if (s.walls) this.evict(s);
        else if (s.o.kind === 'boulder' || (s.o.kind === 'post' && this.y < s.high))
          this.shove(s.x, s.z, s.r);
      }
      if (!this.moved) break;
    }
    this.y = this.under()[0]! + RADIUS;
  }

  private moved = false;
  private readonly push = (i: number): void =>
    this.shove(this.woods!.trees.x[i]!, this.woods!.trees.z[i]!, this.woods!.trunk[i]!);

  private shove(cx: number, cz: number, r: number): void {
    const ox = this.x - cx;
    const oz = this.z - cz;
    const d = Math.sqrt(ox * ox + oz * oz);
    if (d >= r + RADIUS) return;
    const k = (r + RADIUS + 1e-3) / Math.max(d, 1e-6);
    this.x = cx + (d < 1e-6 ? r + RADIUS + 1e-3 : ox * k);
    this.z = cz + oz * k;
    this.moved = true;
  }

  private evict(s: Solid): void {
    if (this.y > s.high || !inside(s.o.poly!, this.x, this.z)) return;
    const w = s.walls!;
    let best = Infinity;
    let nx = 0;
    let nz = 0;
    for (let i = 0; i < w.length; i += 5) {
      const d = (this.x - w[i]!) * w[i + 2]! + (this.z - w[i + 1]!) * w[i + 3]!;
      if (-d < best && d <= 0) {
        best = -d;
        nx = w[i + 2]!;
        nz = w[i + 3]!;
      }
    }
    this.x += nx * (best + RADIUS + 1e-3);
    this.z += nz * (best + RADIUS + 1e-3);
    this.moved = true;
  }

  /** Water ends the shot at its surface; so does the edge of the course. */
  private wetOrOut(): boolean {
    if (this.surf === Surface.water || this.surf === Surface.hotwater) {
      this.log(this.surf === Surface.water ? 'splash' : 'scald');
      this.mode = MODE.done;
      return true;
    }
    if (Math.abs(this.x) > this.edge || Math.abs(this.z) > this.edge) {
      this.lost();
      return true;
    }
    return false;
  }

  private lost(): void {
    this.out = true;
    this.log('out');
    this.mode = MODE.done;
  }

  // ------------------------------------------------------------------ hole

  private drop(): void {
    this.holed = true;
    this.surf = Surface.green;
    this.log('holed');
    this.mode = MODE.cup;
    this.restT = this.t;
  }

  /** A rolling ball at the hole. Returns true when it falls. */
  private cup(pin: V3): boolean {
    const px = pin[0] - this.x;
    const pz = pin[2] - this.z;
    const d = Math.sqrt(px * px + pz * pz);
    if (d > HOLE_R) {
      if (d > HOLE_R + 0.03) this.judged = false;
      return false;
    }
    let v = Math.sqrt(this.vx * this.vx + this.vz * this.vz);
    if (v < 0.12) {
      this.drop();
      return true;
    }
    if (this.judged) return false;
    this.judged = true;
    let ux = this.vx / v;
    let uz = this.vz / v;
    /** Hole centre to the right (+) of the line of travel. */
    const off = ux * pz - uz * px;
    const o = Math.abs(off);
    const touch = (this.stick?.radius ?? 0) + RADIUS;
    if (this.stick && o < touch) {
      // Into the flagstick: most of the head-on speed goes, the rest passes by.
      const along = v * Math.sqrt(1 - (o / touch) ** 2);
      const by = 0.9 * v * (o / touch);
      const after = Math.hypot(0.3 * along, by);
      this.log('flagstick', this.stick!.id);
      if (after < 1.5 * this.mercy) {
        this.vx *= 0.3;
        this.vz *= 0.3;
        this.drop();
        return true;
      }
      const side = off > 0 ? -1 : 1;
      const nx = -uz * side;
      const nz = ux * side;
      const s = o / touch;
      const c = Math.sqrt(1 - s * s);
      // Normal of the stick at the contact, then what is left along and across it.
      const mx = -ux * c + nx * s;
      const mz = -uz * c + nz * s;
      const qx = ux * s + nx * c;
      const qz = uz * s + nz * c;
      this.kick((mx * 0.3 * along + qx * by) / v, (mz * 0.3 * along + qz * by) / v, v);
      return false;
    }
    const most = CATCH * this.mercy * (1 - (o / HOLE_R) ** 2);
    if (v < most) {
      this.drop();
      return true;
    }
    this.log('lip');
    if (v < 1.35 * most) {
      const a = (60 * RAD * off) / HOLE_R;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const rx = ux * c - uz * s;
      uz = ux * s + uz * c;
      ux = rx;
      this.kick(ux * 0.7, uz * 0.7, v);
    } else {
      v *= 0.9;
      this.kick(ux, uz, v);
    }
    return false;
  }

  /** New horizontal velocity (ux, uz) * v along the ground, rolling. */
  private kick(ux: number, uz: number, v: number): void {
    this.vx = ux * v;
    this.vz = uz * v;
    this.vy = -(this.nx * this.vx + this.nz * this.vz) / this.ny;
    this.wx = (this.ny * this.vz - this.nz * this.vy) / RADIUS;
    this.wy = (this.nz * this.vx - this.nx * this.vz) / RADIUS;
    this.wz = (this.nx * this.vy - this.ny * this.vx) / RADIUS;
  }

  /** A ball that comes down over the hole goes in if it falls a radius before it reaches the far lip. */
  private slam(): boolean {
    if (!this.pin) return false;
    const px = this.pin[0] - this.x;
    const pz = this.pin[2] - this.z;
    const d2 = px * px + pz * pz;
    if (d2 > HOLE_R * HOLE_R) return false;
    const v = Math.max(0.01, Math.hypot(this.vx, this.vz));
    const on = (px * this.vx + pz * this.vz) / v;
    const run = on + Math.sqrt(Math.max(0, on * on + HOLE_R * HOLE_R - d2));
    const t = run / v;
    if (-this.vy * t + 0.5 * G * t * t < RADIUS) {
      if (-this.vy > DEAD) this.log('lip');
      return false;
    }
    this.drop();
    return true;
  }

  /** The last half second: into the cup, against its wall, onto its floor. */
  private rattle(): void {
    const h = this.left;
    this.left = 0;
    const pin = this.pin!;
    this.vy -= G * h;
    this.x += this.vx * h;
    this.y += this.vy * h;
    this.z += this.vz * h;
    const lip = this.site.ground.sample(pin[0], pin[2])[0];
    const ox = this.x - pin[0];
    const oz = this.z - pin[2];
    const d = Math.sqrt(ox * ox + oz * oz);
    const room = HOLE_R - RADIUS;
    if (d > room && this.y < lip + RADIUS * 0.7) {
      const nx = ox / d;
      const nz = oz / d;
      const vn = this.vx * nx + this.vz * nz;
      const k = Math.min(d, Math.max(room, d - h * 2));
      this.x = pin[0] + nx * k;
      this.z = pin[2] + nz * k;
      if (vn > 0) {
        this.vx -= 1.4 * vn * nx;
        this.vz -= 1.4 * vn * nz;
      }
    } else if (d > HOLE_R) {
      this.vx = (-ox / d) * 0.6;
      this.vz = (-oz / d) * 0.6;
    }
    const floor = lip - CUP_DEPTH + RADIUS;
    if (this.y <= floor) {
      this.y = floor;
      this.vy = this.vy < -0.25 ? -0.3 * this.vy : 0;
      this.vx *= 0.7;
      this.vz *= 0.7;
    }
    this.t += h;
    if (this.t - this.restT > 0.6) {
      this.y = floor;
      this.mode = MODE.done;
    }
  }

  // ------------------------------------------------------------------ obstacles

  /** Look for the first obstacle on the step, and for foliage along it. */
  private scan(rolling: boolean): void {
    const w = this.woods;
    if (w && rolling) {
      // Trunks within reach, gathered anew after half a metre.
      if (Math.abs(this.ax - this.nearX) + Math.abs(this.az - this.nearZ) > 0.5) {
        this.nearX = this.ax;
        this.nearZ = this.az;
        this.trunks.length = 0;
        w.trees.near(this.ax, this.az, 1.5, this.gather);
      }
      this.rolling = true;
      for (let i = 0; i < this.trunks.length; i++) this.tree(this.trunks[i]!);
    } else if (w && this.ay < w.top) {
      this.rolling = false;
      this.leafy = 0;
      w.trees.near(
        this.ax + this.dx / 2,
        this.az + this.dz / 2,
        Math.max(0.6, w.reach) + this.len / 2,
        this.tree,
      );
      if (this.leafy > 0 && this.hit === 'none') {
        this.leaves += this.leafy * this.len;
        if (this.leaves >= this.enough) this.rustle();
      }
    }
    // A swing lifts the ball over a trunk that it lies against.
    if (this.logs && (rolling || this.t > 0.06)) {
      const c = this.bark;
      for (const r of this.logs.at(this.ax, this.az)) {
        meetLog(r, this.ax, this.ay, this.az, this.dx, this.dy, this.dz, c);
        if (c.when >= this.when) continue;
        this.when = c.when;
        this.hit = 'log';
        this.hx = c.x;
        this.hz = c.z;
        this.what = null;
      }
    }
    // A village has a hundred houses, and the ball is near two or three of them.
    if (Math.abs(this.ax - this.aboutX) + Math.abs(this.az - this.aboutZ) > ABOUT) this.lookAbout();
    const list = this.about;
    for (let i = 0; i < list.length; i++) {
      const s = list[i]!;
      const ox = this.ax - s.x;
      const oz = this.az - s.z;
      const reach = s.r + this.len + RADIUS;
      if (ox * ox + oz * oz < reach * reach) this.near(s, rolling);
    }
  }

  /** The solids that the ball can meet before it has gone on by `ABOUT`. */
  private readonly about: Solid[] = [];
  private aboutX = Infinity;
  private aboutZ = 0;
  private lookAbout(): void {
    this.aboutX = this.ax;
    this.aboutZ = this.az;
    this.about.length = 0;
    for (const s of this.solids)
      // A step is under a metre long.
      if (Math.hypot(this.ax - s.x, this.az - s.z) < s.r + ABOUT + 2) this.about.push(s);
  }

  private readonly bark = { when: 2, x: 0, z: 0 };
  private readonly trunks: number[] = [];
  private nearX = Infinity;
  private nearZ = 0;
  private readonly gather = (i: number): void => {
    this.trunks.push(i);
  };
  private rolling = false;
  private leafy = 0;

  /** One tree near the step. Kept as a field so that asking for trees allocates nothing. */
  private readonly tree = (i: number): void => {
    const w = this.woods!;
    const ox = this.ax - w.trees.x[i]!;
    const oz = this.az - w.trees.z[i]!;
    const up = this.ay - w.foot[i]!;
    if (up > w.trees.height[i]!) return;
    const f = meet(ox, oz, this.dx, this.dz, trunkAt(w, i, Math.max(0, up)) + RADIUS);
    if (f < this.when) {
      this.when = f;
      this.hit = 'trunk';
      this.hx = ox + this.dx * f;
      this.hz = oz + this.dz * f;
      this.what = null;
    }
    if (this.rolling) return;
    const mx = ox + this.dx / 2;
    const mz = oz + this.dz / 2;
    const k = foliage(w, i, Math.sqrt(mx * mx + mz * mz), up + this.dy / 2);
    if (k > this.leafy) this.leafy = k;
  };

  /** A branch or a brush of needles (research 8.4). */
  private rustle(): void {
    this.leaves = 0;
    this.log('canopy');
    const r = this.rnd;
    let v = 0.72;
    let turn = 0;
    let spin = 0.7;
    if (r) {
      this.enough = -Math.log(1 - r());
      const branch = r() < 0.25;
      v = branch ? 0.15 + 0.35 * r() : 0.6 + 0.3 * r();
      turn = (branch ? 60 : 12) * RAD * r();
      spin = branch ? 0.3 : 0.7;
      this.deflect(turn, 2 * Math.PI * r());
    }
    this.vx *= v;
    this.vy *= v;
    this.vz *= v;
    this.wx *= spin;
    this.wy *= spin;
    this.wz *= spin;
  }

  /** Turn the velocity by `turn` radians in the direction `roll` around it. */
  private deflect(turn: number, roll: number): void {
    const v = this.speed();
    if (v < 0.01) return;
    const ux = this.vx / v;
    const uy = this.vy / v;
    const uz = this.vz / v;
    const l = Math.max(1e-6, Math.sqrt(ux * ux + uz * uz));
    const rx = -uz / l;
    const rz = ux / l;
    // right (rx, 0, rz) and u x right complete the frame
    const qx = uy * rz;
    const qy = uz * rx - ux * rz;
    const qz = -uy * rx;
    const c = Math.cos(turn);
    const a = Math.sin(turn) * Math.cos(roll);
    const b = Math.sin(turn) * Math.sin(roll);
    this.vx = v * (ux * c + rx * a + qx * b);
    this.vy = v * (uy * c + qy * b);
    this.vz = v * (uz * c + rz * a + qz * b);
  }

  private near(s: Solid, rolling: boolean): void {
    const o = s.o;
    const ox = this.ax - s.x;
    const oz = this.az - s.z;
    if (o.kind === 'herd' && s.r >= 3) {
      // Animals stand on the slope of the land, so measure from the ground here.
      if (ox * ox + oz * oz > s.r * s.r || this.gap(0) > o.height) return;
      this.bodies += 0.05 * this.len;
      if (this.bodies < this.bump) return;
      this.bodies = 0;
      this.bump = this.rnd ? -Math.log(1 - this.rnd()) : Math.LN2;
      this.met.add(s);
      this.log('herd', o.id);
      // Off a flank: little speed left, any direction.
      if (this.rnd) this.deflect(Math.PI * this.rnd(), 2 * Math.PI * this.rnd());
      this.vx *= 0.15;
      this.vy = rolling ? 0 : Math.min(0, this.vy * 0.15);
      this.vz *= 0.15;
      this.wx = this.wy = this.wz = 0;
      if (rolling) this.settle();
      return;
    }
    if (o.kind === 'boulder') {
      this.stone(s, ox, oz);
      return;
    }
    if (this.ay > s.high + (s.walls ? this.len + 0.1 : 0) || this.y < s.low - 3) return;
    if (o.kind === 'geyser') {
      if (ox * ox + oz * oz < s.r * s.r) this.erupt(s, ox, oz);
      return;
    }
    if (s.walls) {
      this.wall(s);
      return;
    }
    if (o.kind === 'flagstick' && rolling && this.stick) return;
    const f = meet(ox, oz, this.dx, this.dz, s.r + RADIUS);
    if (f >= this.when) return;
    const y = this.ay + this.dy * f;
    if (y > s.high || y < s.low - 1) return;
    this.when = f;
    this.hit = 'solid';
    this.what = s;
    this.hx = ox + this.dx * f;
    this.hz = oz + this.dz * f;
  }

  /** A boulder is round: the ball leaves it to the side, or up. */
  private stone(s: Solid, ox: number, oz: number): void {
    const oy = this.ay - s.low;
    const { dx, dy, dz } = this;
    const b = ox * dx + oy * dy + oz * dz;
    if (b >= 0) return;
    const c = ox * ox + oy * oy + oz * oz - (s.r + RADIUS) ** 2;
    const a = dx * dx + dy * dy + dz * dz;
    const d = b * b - a * c;
    if (d < 0) return;
    const f = c <= 0 ? 0 : (-b - Math.sqrt(d)) / a;
    if (f > 1 || f >= this.when) return;
    this.when = f;
    this.hit = 'solid';
    this.what = s;
    this.hx = ox + dx * f;
    this.hy = oy + dy * f;
    this.hz = oz + dz * f;
  }

  private wall(s: Solid): void {
    const w = s.walls!;
    // Over a flat top it is the lower side of the ball that counts.
    const from = this.ay - (s.top ? this.topOf(s, this.ax, this.az) + RADIUS : s.high);
    const to = this.y - (s.top ? this.topOf(s, this.x, this.z) + RADIUS : s.high);
    if (from >= -1e-6 && to < 0) {
      // Rolling there it stays on it.
      if (s.top && this.mode === MODE.ground) return;
      const f = Math.max(0, from / (from - to));
      if (f < this.when && inside(s.o.poly!, this.ax + this.dx * f, this.az + this.dz * f)) {
        this.when = f;
        this.hit = 'roof';
        this.what = s;
      }
      return;
    }
    for (let i = 0; i < w.length; i += 5) {
      const nx = w[i + 2]!;
      const nz = w[i + 3]!;
      const qx = this.ax - w[i]!;
      const qz = this.az - w[i + 1]!;
      const d = qx * nx + qz * nz - RADIUS;
      const v = this.dx * nx + this.dz * nz;
      if (d < -0.01 || v >= 0 || d + v >= 0) continue;
      const f = Math.max(0, d / -v);
      const along = -(qx + this.dx * f) * nz + (qz + this.dz * f) * nx;
      if (f >= this.when || along < -RADIUS || along > w[i + 4]! + RADIUS) continue;
      // In a bend the blocks of a road do not meet quite level.
      if (s.top ? from + (to - from) * f > (this.deck ? -0.2 : -0.01) : this.ay + this.dy * f > s.high)
        continue;
      this.when = f;
      this.hit = 'wall';
      this.what = s;
      this.hx = nx;
      this.hz = nz;
    }
  }

  /** The ball stands at the contact found by scan(): bounce it off. */
  private knock(): void {
    const s = this.what;
    if (this.hit === 'roof') {
      // Park roofs are steep: send the ball toward the eaves.
      const ox = this.x - s!.x;
      const oz = this.z - s!.z;
      const l = Math.max(0.01, Math.hypot(ox, oz));
      this.log('building', s!.o.id);
      const out = Math.max(1.5, 0.35 * Math.abs(this.vy), (this.vx * ox + this.vz * oz) / l);
      this.vx = (ox / l) * out;
      this.vz = (oz / l) * out;
      this.vy = Math.max(1, -0.45 * this.vy);
      this.y = s!.high + 1e-3;
      return;
    }
    const kind = s ? s.o.kind : 'trunk';
    const hy = kind === 'boulder' ? this.hy : 0;
    const l = Math.sqrt(this.hx * this.hx + hy * hy + this.hz * this.hz);
    let nx = l > 1e-6 ? this.hx / l : 1;
    let nz = l > 1e-6 ? this.hz / l : 0;
    let ny = l > 1e-6 ? hy / l : 0;
    const vn = this.vx * nx + this.vy * ny + this.vz * nz;
    if (vn < -0.4)
      this.log(kind === 'post' || kind === 'boulder' ? 'hard' : (kind as ShotEventKind), s?.o.id);
    if (s?.o.kind === 'herd') this.met.add(s);
    if (this.rnd && kind !== 'building' && vn < -1) {
      // Bark is rough: 10 degrees of scatter, less for smooth things.
      const q = (kind === 'trunk' ? 10 : 4) * RAD;
      const a = q * gauss(this.rnd);
      const c = Math.cos(a);
      const d = Math.sin(a);
      const x = nx * c - nz * d;
      nz = nx * d + nz * c;
      nx = x;
      ny += q * gauss(this.rnd);
      const m = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= m;
      ny *= m;
      nz *= m;
    }
    const into = this.vx * nx + this.vy * ny + this.vz * nz;
    if (into < 0) {
      const e = kind === 'herd' ? 0.1 : kind === 'flagstick' ? 0.3 : this.hit === 'log' ? 0.25 : 0.4;
      const back = into > -0.15 ? 0 : -e * into;
      const k = into > -0.15 ? 1 : kind === 'herd' ? 0.3 : 0.7;
      this.vx = (this.vx - nx * into) * k + nx * back;
      this.vy = (this.vy - ny * into) * k + ny * back;
      this.vz = (this.vz - nz * into) * k + nz * back;
      if (this.hit === 'log' && !back) {
        // Leaning on rough wood: friction holds it unless the trunk lies well down the slope.
        const f = Math.max(0, 1 + (0.6 * into) / Math.max(this.speed(), 1e-6));
        this.vx *= f;
        this.vy *= f;
        this.vz *= f;
      }
      this.wx *= 0.5;
      this.wy *= 0.5;
      this.wz *= 0.5;
    }
    // A ball that rolled up against something and leans on it stays there.
    if (this.mode === MODE.ground && into > -0.15 && this.speed() < 0.03) return;
    // A hair off the surface, along the true normal.
    if (l > 1e-6) {
      this.x += (this.hx / l) * 1e-4;
      this.y += (hy / l) * 1e-4;
      this.z += (this.hz / l) * 1e-4;
    }
  }

  /** Inside an erupting column: water going up carries the ball with it and throws it aside. */
  private erupt(s: Solid, ox: number, oz: number): void {
    const h = this.step;
    if (!this.met.has(s)) {
      this.met.add(s);
      this.log('geyser', s.o.id);
    }
    this.jet += h;
    if (this.jet > 3) return;
    const top = Math.sqrt(2 * G * Math.max(0, s.high - this.y));
    const dv = top - this.vy;
    // Spray of about 8 kg/m3.
    this.vy += Math.min(60, 0.125 * dv * Math.abs(dv)) * h;
    const l = Math.max(0.05, Math.hypot(ox, oz));
    const a = this.rnd ? 5 + 25 * this.rnd() : 12;
    const q = this.rnd ? 20 * (this.rnd() - 0.5) : 0;
    this.vx += ((ox * a - oz * q) / l) * h;
    this.vz += ((oz * a + ox * q) / l) * h;
    if (this.mode === MODE.ground && this.vy > 0.5) this.mode = MODE.fly;
  }
}

/** Unfinished result: relief.ts adds the rules. */
export type Flown = Omit<ShotResult, 'penalty' | 'next'>;

/** Play a shot on any site. `hole` brings the trees and the wind's profile. */
export function play(
  site: Site,
  hole: Hole | null,
  env: Env,
  from: V3,
  launch: Launch,
  opts: SimOptions = {},
): Flown {
  const b = new Shot(site, hole, env, opts);
  const speed = opts.putt
    ? (launch.speed * puttSpeed(1, env.stimp)) / puttSpeed(1, STIMP)
    : launch.speed * (env.air.ball ?? 1);
  const [gy, gx, gz] = site.ground.sample(from[0], from[2]);
  const slope = opts.putt
    ? Math.atan(gx * Math.sin(launch.azDeg * RAD) - gz * Math.cos(launch.azDeg * RAD)) / RAD
    : 0;
  strike(b, from, speed, launch.launchDeg + slope, launch.azDeg, launch.spinRpm, launch.axisDeg);
  b.y = opts.putt ? gy + RADIUS : Math.max(b.y, gy + RADIUS);
  const start: V3 = [b.x, b.y, b.z];
  const n = b.run(opts.maxTime ?? MAX_TIME);
  const end: V3 = [b.x, b.y, b.z];
  if (!b.holed && !b.out && !b.events.some((e) => e.kind === 'splash' || e.kind === 'scald')) {
    b.vx = b.vy = b.vz = 0;
    b.surf = b.aloft ? Surface.paved : site.surfaceAt(b.x, b.z);
    b.log('rest');
  }
  const a = (launch.aimDeg ?? launch.azDeg) * RAD;
  const dx = end[0] - start[0];
  const dz = end[2] - start[2];
  return {
    track: TRACK.slice(0, n * 4),
    duration: (n - 1) / RATE,
    events: b.events,
    start,
    end,
    endSurface: b.surf,
    carry: opts.putt
      ? NaN
      : Math.hypot(
          (Number.isNaN(b.landX) ? end[0] : b.landX) - start[0],
          (Number.isNaN(b.landZ) ? end[2] : b.landZ) - start[2],
        ),
    total: Math.hypot(dx, dz),
    side: dx * Math.cos(a) + dz * Math.sin(a),
    apex: b.apex,
    landDeg: b.landDeg,
    holed: b.holed,
  };
}
