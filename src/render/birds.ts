/**
 * Birds: ospreys and ravens circling, swans and pelicans on the river, sandhill cranes stalking through the grass.
 * Drawn like the herds (wildlife-body.ts): one call per species and level of detail, posed here on the CPU.
 */
import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';
import { Surface } from '../course/surfaces.ts';
import type { XZ } from '../course/types.ts';
import { loadModel } from './models.ts';
import { COMMON_GLSL, shared } from './shared.ts';
import {
  animalDepth,
  animalMaterial,
  assemble,
  Pack,
  ROW,
  SKIN,
  SKIN_HEAD,
  type CoatUniforms,
} from './wildlife-body.ts';
import { coatTexture } from './wildlife-coat.ts';
import { AMBIENT, Underfoot } from './wildlife-ground.ts';
import { random, site, type Site } from './wildlife-herd.ts';
import { BONES, wrap, type RigData } from './wildlife-motion.ts';
import type { Actor, World } from './world.ts';

/** Bone slots, shared with the four-legged animals: wings in the front legs, legs in the hind legs. */
const NECK = 3;
const HEAD = 6;
const TAIL = 10;
const WING = 12;
const LEG = 20;
const PARENT: number[] = Array.from({ length: BONES }, (_, i) => {
  if (i === NECK || i === TAIL || i === 1 || i === 2) return 0;
  if (i >= WING) return (i - WING) % 4 === 0 ? 0 : i - 1;
  return i === 0 ? 0 : i - 1;
});

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (t: number) => t * t * (3 - 2 * t);
/** Move `v` toward `to` with time constant `tau`. */
const ease = (v: number, to: number, dt: number, tau: number) => to + (v - to) * Math.exp(-dt / tau);

/** Matrices of the bird being posed. One bird at a time, so all birds share them. */
const R = new Float64Array(BONES * 9);
const P = new Float64Array(BONES * 3);

function euler(yaw: number, pitch: number, roll: number, o: number): void {
  const [cy, sy, cp, sp, cr, sr] = [
    Math.cos(yaw),
    Math.sin(yaw),
    Math.cos(pitch),
    Math.sin(pitch),
    Math.cos(roll),
    Math.sin(roll),
  ];
  R[o] = cy * cp;
  R[o + 1] = -cy * sp * cr + sy * sr;
  R[o + 2] = cy * sp * sr + sy * cr;
  R[o + 3] = sp;
  R[o + 4] = cp * cr;
  R[o + 5] = -cp * sr;
  R[o + 6] = -sy * cp;
  R[o + 7] = sy * sp * cr + cy * sr;
  R[o + 8] = -sy * sp * sr + cy * cr;
}
const L = new Float64Array(9);

class Pose {
  private readonly J: number[][];
  size = 1;

  constructor(J: number[][]) {
    this.J = J;
  }

  root(x: number, y: number, z: number, yaw: number, pitch: number, roll: number): void {
    euler(yaw, pitch, roll, 0);
    P[0] = x;
    P[1] = y;
    P[2] = z;
  }

  /** Turn a bone against its parent: yaw to the left, pitch up, roll to the right. */
  bone(b: number, yaw: number, pitch: number, roll: number): void {
    const a = PARENT[b]! * 9;
    const o = b * 9;
    // The turn is built in this bone's own place, then the parent's comes in front of it.
    euler(yaw, pitch, roll, o);
    for (let i = 0; i < 9; i++) L[i] = R[o + i]!;
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++)
        R[o + i * 3 + j] =
          R[a + i * 3]! * L[j]! + R[a + i * 3 + 1]! * L[3 + j]! + R[a + i * 3 + 2]! * L[6 + j]!;
    this.hang(b);
  }

  private hang(b: number): void {
    const p = PARENT[b]!;
    const j = this.J[b]!;
    const q = this.J[p]!;
    const [x, y, z] = [(j[0]! - q[0]!) * this.size, (j[1]! - q[1]!) * this.size, (j[2]! - q[2]!) * this.size];
    for (let i = 0; i < 3; i++)
      P[b * 3 + i] =
        P[p * 3 + i]! + R[p * 9 + i * 3]! * x + R[p * 9 + i * 3 + 1]! * y + R[p * 9 + i * 3 + 2]! * z;
  }

  /** Leg with the joint bending backward, its foot at (x, y, z). `side` 0 = left, 1 = right. */
  leg(side: number, x: number, y: number, z: number, yaw: number, toe: number): void {
    const h = LEG + side * 4;
    const J = this.J;
    // Where the hip is, with the bone carried along unturned.
    this.bone(h, 0, 0, 0);
    const hx = P[h * 3]!;
    const hy = P[h * 3 + 1]!;
    const hz = P[h * 3 + 2]!;
    const len = (a: number, b: number) =>
      Math.hypot(J[a]![0]! - J[b]![0]!, J[a]![1]! - J[b]![1]!) * this.size;
    const a = len(h, h + 1);
    const b = len(h + 1, h + 2);
    // In the plane of travel; the sideways lean is small and goes into the roll.
    const fx = Math.cos(yaw);
    const fz = -Math.sin(yaw);
    const u = (x - hx) * fx + (z - hz) * fz;
    const w = -(x - hx) * fz + (z - hz) * fx;
    const v = Math.hypot(y - hy, w);
    const d = clamp(Math.hypot(u, v), Math.abs(a - b) + 0.01, (a + b) * 0.9995);
    const dir = Math.atan2(-v, u);
    // Joint behind the line from hip to foot.
    const open = Math.acos(clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1));
    const shin = dir - open;
    const kx = a * Math.cos(shin);
    const ky = a * Math.sin(shin);
    const foot = Math.atan2(-v - ky, u - kx);
    const rest = (p: number, q: number) => Math.atan2(J[q]![1]! - J[p]![1]!, J[q]![0]! - J[p]![0]!);
    const lean = Math.atan2(-w, hy - y);
    const turn = (n: number, pitch: number) => {
      euler(yaw, pitch, lean, n * 9);
      this.hang(n);
    };
    turn(h, shin - rest(h, h + 1));
    turn(h + 1, foot - rest(h + 1, h + 2));
    turn(h + 2, toe);
    turn(h + 3, toe);
  }

  /** Bone matrices to the pose texture: three rows each, rest position included. */
  write(out: Float32Array, o: number): void {
    const k = this.size;
    for (let b = 0; b < BONES; b++) {
      const j = this.J[b]!;
      for (let i = 0; i < 3; i++) {
        const r = b * 9 + i * 3;
        const q = o + b * 12 + i * 4;
        const [a, c, d] = [R[r]! * k, R[r + 1]! * k, R[r + 2]! * k];
        out[q] = a;
        out[q + 1] = c;
        out[q + 2] = d;
        out[q + 3] = P[b * 3 + i]! - a * j[0]! - c * j[1]! - d * j[2]!;
      }
    }
  }
}

interface Bird {
  x: number;
  y: number;
  z: number;
  /** Heading: forward = (cos psi, -sin psi) in (x, z), as for the herds. */
  psi: number;
  size: number;
  update(dt: number): void;
  pose(p: Pose): void;
}

interface Flight {
  speed: number;
  /** Turning circle, metres. */
  circle: number;
  /** Metres above the treetops, at least, and how far up and down it wanders. */
  above: number;
  roam: number;
  /** Wingbeats per second, stroke in radians, seconds of gliding and of flapping. */
  beat: number;
  stroke: number;
  glide: [number, number];
  flap: [number, number];
  /** Angle of arm and hand when gliding: the osprey's bent wing, the raven's flat one. */
  arm: number;
  hand: number;
}
const FLIGHT: Record<string, Flight> = {
  osprey: {
    speed: 10.5,
    circle: 34,
    above: 26,
    roam: 14,
    beat: 2.7,
    stroke: 0.46,
    glide: [4, 11],
    flap: [1.4, 3.4],
    arm: 0.06,
    hand: -0.1,
  },
  raven: {
    speed: 9,
    circle: 24,
    above: 14,
    roam: 12,
    beat: 3.7,
    stroke: 0.5,
    glide: [2, 6],
    flap: [1.2, 4],
    arm: 0.05,
    hand: 0.06,
  },
};

/** Circles over a place, leaning into the turn, beating its wings now and then. */
class Flyer implements Bird {
  x: number;
  y: number;
  z: number;
  psi: number;
  readonly size: number;
  private readonly f: Flight;
  private readonly rnd: () => number;
  private readonly home: XZ;
  private readonly reach: number;
  private readonly floor: (x: number, z: number) => number;
  private readonly side: number;
  private readonly raven: boolean;
  private time: number;
  private roll = 0;
  private climb = 0;
  private beat = 0;
  /** 0 = gliding, 1 = full strokes. */
  private power = 0;
  private flapping = false;
  private left: number;
  /** Half roll onto the back and home again, a raven's joke. */
  private tumble = -1;
  private next: number;

  constructor(
    kind: string,
    home: XZ,
    reach: number,
    floor: (x: number, z: number) => number,
    rnd: () => number,
  ) {
    this.f = FLIGHT[kind]!;
    this.raven = kind === 'raven';
    this.rnd = rnd;
    this.home = home;
    this.reach = reach;
    this.floor = floor;
    this.size = 0.94 + rnd() * 0.12;
    this.side = rnd() < 0.5 ? -1 : 1;
    this.time = rnd() * 100;
    this.left = 1 + rnd() * 5;
    this.next = 12 + rnd() * 40;
    const a = rnd() * 6.283;
    this.x = home[0] + Math.cos(a) * reach * 0.5;
    this.z = home[1] + Math.sin(a) * reach * 0.5;
    this.psi = Math.atan2(-Math.cos(a), -Math.sin(a)) + (this.side > 0 ? Math.PI : 0);
    this.y = this.floor(this.x, this.z) + this.f.above + rnd() * this.f.roam;
  }

  update(dt: number): void {
    const f = this.f;
    this.time += dt;
    const t = this.time;
    // The middle of the circle wanders over the whole ground.
    const far = Math.max(0, this.reach - f.circle);
    const cx = this.home[0] + Math.cos(t * 0.031) * far + Math.sin(t * 0.083) * 6;
    const cz = this.home[1] + Math.sin(t * 0.023 + 1) * far;
    const dx = cx - this.x;
    const dz = cz - this.z;
    const d = Math.hypot(dx, dz);
    const inward = Math.atan2(-dz, dx);
    const want = inward - this.side * (Math.PI / 2) * clamp(2 - d / f.circle, 0, 1.35);
    const turn = clamp(
      wrap(want - this.psi) * 0.8,
      -f.speed / (f.circle * 0.55),
      f.speed / (f.circle * 0.55),
    );
    this.psi = wrap(this.psi + turn * dt);
    this.roll = ease(this.roll, -Math.atan((turn * f.speed) / 9.81), dt, 0.55);

    this.left -= dt;
    if (this.left < 0) {
      this.flapping = !this.flapping;
      const [a, b] = this.flapping ? f.flap : f.glide;
      this.left = a + this.rnd() * (b - a);
    }
    const c = Math.cos(this.psi);
    const s = -Math.sin(this.psi);
    let floor = this.floor(this.x, this.z);
    for (let k = 1; k <= 4; k++)
      floor = Math.max(floor, this.floor(this.x + c * f.speed * k * 1.1, this.z + s * f.speed * k * 1.1));
    const high = floor + f.above + (0.5 + 0.5 * Math.sin(t * 0.11)) * f.roam;
    // Along a cliff the wind carries it up as fast as it needs.
    const lift = clamp((high - this.y) * 0.22, -1.6, 2.6 + clamp((floor + 12 - this.y) * 0.8, 0, 6));
    this.climb = ease(this.climb, lift, dt, 0.8);
    this.power = ease(this.power, this.flapping || this.climb > 1.2 ? 1 : 0, dt, 0.28);
    if (this.power > 0.02 || this.beat % 1 > 0.03) this.beat += dt * f.beat;
    this.x += c * f.speed * dt;
    this.z += s * f.speed * dt;
    this.y += this.climb * dt;

    if (this.raven) {
      this.next -= dt;
      if (this.next < 0 && this.power < 0.1) {
        this.tumble = 0;
        this.next = 25 + this.rnd() * 60;
      }
      if (this.tumble >= 0 && (this.tumble += dt / 1.3) > 1) this.tumble = -1;
    }
  }

  pose(p: Pose): void {
    const f = this.f;
    const ph = this.beat * Math.PI * 2;
    const k = this.power;
    const over = this.tumble >= 0 ? Math.sin(Math.PI * smooth(this.tumble)) * Math.PI * 0.92 : 0;
    const t = this.time;
    const sway = Math.sin(t * 1.3) * 0.03 + Math.sin(t * 2.9) * 0.015;
    // The body is pushed up on the downstroke.
    p.root(
      this.x,
      this.y - Math.sin(ph + 0.4) * 0.035 * k,
      this.z,
      this.psi,
      clamp(this.climb / f.speed, -0.2, 0.25) + 0.03 * k,
      this.roll + sway + over * this.side,
    );
    const up = (a: number) => f.stroke * k * Math.sin(ph - a);
    const arm = f.arm + 0.1 * k + up(0) + sway * 0.4;
    const fore = up(0.55) * 0.35;
    const hand = f.hand * (1 - k * 0.6) + up(1.15) * 0.75 + 0.03 * Math.sin(t * 2.1);
    const tip = 0.07 + up(1.5) * 0.35;
    // Drawn in on the way up, twisted into the air on the way down.
    const rise = Math.max(0, Math.cos(ph)) * k;
    const down = Math.max(0, -Math.cos(ph)) * k;
    const tuck = over ? 0.35 : 0;
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1;
      const w = WING + i * 4;
      p.bone(w, s * (0.12 * rise + tuck), 0.04 - 0.1 * down, -s * arm);
      p.bone(w + 1, -s * (0.1 * rise), -0.05 * down, -s * fore);
      p.bone(w + 2, -s * (0.34 * rise + tuck), -0.16 * down, -s * hand);
      p.bone(w + 3, 0, 0, -s * tip);
    }
    // The tail steers against the lean.
    p.bone(TAIL, 0, 0.04 + 0.05 * Math.sin(t * 0.9), -this.roll * 0.45 + 0.05 * Math.sin(t * 1.7));
    for (let b = NECK; b < HEAD; b++) p.bone(b, 0, 0, 0);
    // The head stays level and looks down now and then.
    p.bone(
      HEAD,
      0.3 * Math.sin(t * 0.47) * Math.sin(t * 0.21),
      -0.12 - 0.2 * Math.max(0, Math.sin(t * 0.33)),
      -this.roll * 0.8,
    );
  }
}

interface Water {
  y(x: number, z: number): number;
  open(x: number, z: number): boolean;
}

/** Swims about on open water; feeds with its head under. */
class Swimmer implements Bird {
  x: number;
  y: number;
  z: number;
  psi: number;
  readonly size: number;
  private readonly rnd: () => number;
  private readonly water: Water;
  private readonly home: XZ;
  private readonly reach: number;
  private readonly flock: Swimmer[];
  private readonly pelican: boolean;
  private to: XZ | null = null;
  private speed = 0;
  private wait: number;
  private time: number;
  /** 0 = head up, 1 = under water; which way it is going, and for how long. */
  private dip = 0;
  private feeding = false;
  private left: number;
  private look = 0;
  private turnTo = 0;

  constructor(
    kind: string,
    at: XZ,
    home: XZ,
    reach: number,
    water: Water,
    flock: Swimmer[],
    rnd: () => number,
  ) {
    this.pelican = kind === 'pelican';
    this.x = at[0];
    this.z = at[1];
    this.y = water.y(this.x, this.z);
    this.home = home;
    this.reach = reach;
    this.water = water;
    this.flock = flock;
    this.rnd = rnd;
    this.size = 0.93 + rnd() * 0.14;
    this.psi = (flock[0]?.psi ?? rnd() * 6.283) + (rnd() - 0.5) * 1.1;
    this.wait = rnd() * 14;
    this.time = rnd() * 100;
    this.left = 3 + rnd() * 16;
  }

  private aim(): void {
    for (let n = 0; n < 14; n++) {
      const a = this.psi + (this.rnd() - 0.5) * 3;
      const d = 2 + this.rnd() * 9;
      const x = this.x + Math.cos(a) * d;
      const z = this.z - Math.sin(a) * d;
      if (Math.hypot(x - this.home[0], z - this.home[1]) > this.reach) continue;
      if (
        this.flock.some(
          (o) =>
            o !== this &&
            (Math.hypot(o.x - x, o.z - z) < 1.7 || (o.to && Math.hypot(o.to[0] - x, o.to[1] - z) < 1.7)),
        )
      )
        continue;
      let clear = true;
      for (let k = 1; k <= 6 && clear; k++)
        clear = this.water.open(this.x + ((x - this.x) * k) / 6, this.z + ((z - this.z) * k) / 6);
      if (!clear) continue;
      this.to = [x, z];
      return;
    }
  }

  update(dt: number): void {
    this.time += dt;
    const lead = this.flock[0]!;
    this.left -= dt;
    if (this.left < 0) {
      this.feeding = !this.feeding;
      if (this.pelican) this.left = this.feeding ? 1.3 + this.rnd() * 0.8 : 12 + this.rnd() * 14;
      else this.left = this.feeding ? 4 + this.rnd() * 7 : 7 + this.rnd() * 20;
      // Pelicans fish together: one goes down, the rest follow within a second.
      if (this.pelican && this.feeding && this === lead)
        for (const o of this.flock) if (o !== this && !o.feeding) o.left = this.rnd() * 0.8;
      this.turnTo = (this.rnd() - 0.5) * 1.8;
    }
    this.dip = clamp(this.dip + (this.feeding ? dt : -dt) / (this.pelican ? 0.55 : 1.1), 0, 1);
    this.look = ease(this.look, this.dip > 0 ? 0 : this.turnTo, dt, 0.7);
    let want = 0;
    if (this.to) {
      const dx = this.to[0] - this.x;
      const dz = this.to[1] - this.z;
      const d = Math.hypot(dx, dz);
      const off = wrap(Math.atan2(-dz, dx) - this.psi);
      this.psi = wrap(this.psi + clamp(off * 0.6, -0.45, 0.45) * dt);
      want =
        d < 0.5 ? 0 : (this.pelican ? 0.34 : 0.28) * Math.max(0.15, Math.cos(off)) * (1 - this.dip * 0.7);
      if (d < 0.5) {
        this.to = null;
        this.wait = 2 + this.rnd() * 16;
      }
    } else if ((this.wait -= dt) < 0) {
      this.aim();
      if (!this.to) this.wait = 4;
    }
    this.speed = ease(this.speed, want, dt, 1.1);
    // Each stroke of the feet gives a small push.
    const v = this.speed * (1 + 0.3 * Math.sin(this.time * 5.2));
    const x = this.x + Math.cos(this.psi) * v * dt;
    const z = this.z - Math.sin(this.psi) * v * dt;
    if (this.water.open(x, z)) {
      this.x = x;
      this.z = z;
    } else this.to = null;
    this.y = this.water.y(this.x, this.z);
  }

  pose(p: Pose): void {
    const t = this.time;
    const d = smooth(this.dip);
    const bob = Math.sin(t * 1.7) * 0.006 + Math.sin(t * 2.6 + 1) * 0.004;
    p.root(
      this.x,
      this.y + bob,
      this.z,
      this.psi,
      Math.sin(t * 1.3) * 0.012 - 0.1 * d,
      Math.sin(t * 1.1 + 2) * 0.018,
    );
    const work = d * Math.sin(t * 3.1) * 0.05;
    const nod = Math.sin(t * 5.2) * 0.02 * Math.min(1, this.speed * 4) * (1 - d);
    const y = this.look;
    if (this.pelican) {
      p.bone(NECK, y * 0.2, nod - 0.62 * d, 0);
      p.bone(NECK + 1, y * 0.25, 0.04 * Math.sin(t * 0.4) - 0.85 * d + work, 0);
      p.bone(NECK + 2, y * 0.25, -0.62 * d, 0);
      p.bone(HEAD, y * 0.35, 0.05 * Math.sin(t * 0.6) + 0.95 * d, 0);
    } else {
      // Down in an arc, the bill straight below.
      p.bone(NECK, y * 0.15, nod - 0.78 * d, 0);
      p.bone(NECK + 1, y * 0.2, 0.05 * Math.sin(t * 0.37) - 1.0 * d + work, 0);
      p.bone(NECK + 2, y * 0.25, -0.05 * Math.sin(t * 0.37) - 0.78 * d + work, 0);
      p.bone(HEAD, y * 0.5, 0.06 * Math.sin(t * 0.5) + 0.7 * d, 0);
    }
    p.bone(TAIL, 0.2 * Math.sin(t * 6) * Math.max(0, Math.sin(t * 0.23) - 0.9) * 10, 0, 0);
  }
}

/** A crane: walks slowly on planted feet, probes the ground, stands and looks. */
class Wader implements Bird {
  x: number;
  y: number;
  z: number;
  psi: number;
  readonly size: number;
  private readonly land: Site;
  private readonly home: XZ;
  private readonly reach: number;
  private readonly rnd: () => number;
  private readonly mate: Wader | null;
  private to: XZ | null = null;
  private speed = 0;
  private wait: number;
  private time: number;
  private down = 0;
  private feeding = false;
  private left: number;
  private look = 0;
  private lookTo = 0;
  /** Per foot: where it stands or comes from, where it goes, how far the step is (1 = standing). */
  private readonly feet: {
    x: number;
    z: number;
    tx: number;
    tz: number;
    k: number;
    yaw: number;
    tyaw: number;
  }[];
  /** Half the distance between the feet; foot height of the model. */
  private readonly wide = 0.05;

  constructor(at: XZ, home: XZ, reach: number, land: Site, mate: Wader | null, rnd: () => number) {
    this.x = at[0];
    this.z = at[1];
    this.land = land;
    this.y = land.y(this.x, this.z);
    this.home = home;
    this.reach = reach;
    this.mate = mate;
    this.rnd = rnd;
    this.size = 0.95 + rnd() * 0.1;
    this.psi = (mate?.psi ?? rnd() * 6.283) + (rnd() - 0.5);
    this.wait = 2 + rnd() * 8;
    this.time = rnd() * 100;
    this.left = 2 + rnd() * 6;
    this.feet = [-1, 1].map((s) => {
      const [x, z] = this.under(s, 0);
      return { x, z, tx: x, tz: z, k: 1, yaw: this.psi, tyaw: this.psi };
    });
  }

  private under(side: number, ahead: number): XZ {
    const c = Math.cos(this.psi);
    const s = Math.sin(this.psi);
    const w = side * this.wide * this.size;
    return [this.x + c * ahead + s * w, this.z - s * ahead + c * w];
  }

  update(dt: number): void {
    this.time += dt;
    this.left -= dt;
    if (this.left < 0) {
      this.feeding = !this.feeding;
      this.left = this.feeding ? 4 + this.rnd() * 9 : 2.5 + this.rnd() * 7;
      this.lookTo = (this.rnd() - 0.5) * 2.2;
    }
    this.down = clamp(this.down + (this.feeding ? dt : -dt) / 0.9, 0, 1);
    this.look = ease(this.look, this.feeding ? 0 : this.lookTo, dt, 0.35);
    let want = 0;
    if (this.to) {
      const dx = this.to[0] - this.x;
      const dz = this.to[1] - this.z;
      const d = Math.hypot(dx, dz);
      const off = wrap(Math.atan2(-dz, dx) - this.psi);
      this.psi = wrap(this.psi + clamp(off * 1.2, -0.7, 0.7) * dt);
      want = (this.feeding ? 0.22 : 0.42) * Math.max(0, Math.cos(off));
      if (d < 0.35) {
        this.to = null;
        this.wait = 3 + this.rnd() * 12;
        want = 0;
      }
    } else if ((this.wait -= dt) < 0) {
      for (let n = 0; n < 12 && !this.to; n++) {
        const a = this.psi + (this.rnd() - 0.5) * 4;
        const d = 1.5 + this.rnd() * 5;
        const x = this.x + Math.cos(a) * d;
        const z = this.z - Math.sin(a) * d;
        if (
          Math.hypot(x - this.home[0], z - this.home[1]) < this.reach &&
          this.land.worth(x, z, 0.35) > 0 &&
          !(this.mate && Math.hypot(this.mate.x - x, this.mate.z - z) < 1.6)
        )
          this.to = [x, z];
      }
      if (!this.to) this.wait = 4;
    }
    this.speed = ease(this.speed, want, dt, 0.35);
    this.x += Math.cos(this.psi) * this.speed * dt;
    this.z -= Math.sin(this.psi) * this.speed * dt;

    // A foot steps when it is left behind, or when the body has turned over it; never both at once.
    const step = 0.17 + this.speed * 0.28;
    const busy = this.feet.some((f) => f.k < 1);
    let worst = -1;
    let most = 1;
    this.feet.forEach((f, i) => {
      if (f.k < 1) return;
      const [ux, uz] = this.under(i ? 1 : -1, 0);
      const lag = Math.hypot(ux - f.x, uz - f.z) / (step * 0.5) + Math.abs(wrap(this.psi - f.yaw)) / 0.6;
      if (lag > most) {
        most = lag;
        worst = i;
      }
    });
    if (!busy && worst >= 0) {
      const f = this.feet[worst]!;
      [f.tx, f.tz] = this.under(worst ? 1 : -1, this.speed > 0.03 ? step * 0.5 + this.speed * 0.45 : 0);
      f.tyaw = this.psi;
      f.k = 0;
    }
    for (const f of this.feet) {
      if (f.k >= 1) continue;
      f.k = Math.min(1, f.k + dt / (0.5 - Math.min(0.12, this.speed * 0.25)));
      if (f.k === 1) {
        f.x = f.tx;
        f.z = f.tz;
        f.yaw = f.tyaw;
      }
    }
    this.y = ease(
      this.y,
      (this.land.y(this.feet[0]!.x, this.feet[0]!.z) + this.land.y(this.feet[1]!.x, this.feet[1]!.z)) / 2,
      dt,
      0.25,
    );
  }

  pose(p: Pose): void {
    const t = this.time;
    const d = smooth(this.down);
    const k = this.size;
    const bodyY = 0.68 * k;
    const lean = -0.16 * d;
    p.root(this.x, this.y + bodyY - 0.03 * d * k + Math.sin(t * 1.4) * 0.003, this.z, this.psi, lean, 0);
    const probe = d * (Math.sin(t * 4.1) > 0.3 ? 0.09 * Math.sin(t * 12) : 0);
    const y = this.look;
    // Head held still while the body moves up under it, then thrown forward.
    const nod = Math.sin(t * 6.5) * 0.05 * Math.min(1, this.speed * 3) * (1 - d);
    p.bone(NECK, y * 0.1, nod - 0.95 * d, 0);
    p.bone(NECK + 1, y * 0.2, -nod - 1.0 * d + probe * 0.4, 0);
    p.bone(NECK + 2, y * 0.3, -0.42 * d + probe, 0);
    p.bone(HEAD, y * 0.4, 0.95 * d + nod, 0);
    p.bone(TAIL, 0, 0, 0);
    this.feet.forEach((f, i) => {
      const s = smooth(f.k);
      const x = f.x + (f.tx - f.x) * s;
      const z = f.z + (f.tz - f.z) * s;
      const lift = f.k < 1 ? Math.sin(Math.PI * f.k) * (0.07 + this.speed * 0.12) * k : 0;
      p.leg(i, x, this.land.y(x, z) + 0.016 * k + lift, z, f.yaw + wrap(f.tyaw - f.yaw) * s, -4 * lift);
    });
  }
}

/** Mirror image of the swimmers, broken up by the ripples, where there is water. */
function mirror(u: CoatUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, ...(u as unknown as Record<string, THREE.IUniform>) },
    // Turned upside down the faces wind the other way.
    side: THREE.BackSide,
    transparent: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: /* glsl */ `
      ${SKIN_HEAD}
      attribute vec4 aCol;
      varying vec3 vWorld; varying vec3 vN; varying vec4 vC; varying float vDeep;
      uniform float uTime;
      void main() {
        ${SKIN}
        float level = texelFetch(uPose, ivec2(3, slot), 0).x;
        vN = normalize(vec3(dot(ax.xyz, normal), dot(ay.xyz, normal), dot(az.xyz, normal)));
        vC = aCol;
        vDeep = max(animalP.y - level, 0.0);
        vec3 q = vec3(animalP.x, 2.0 * level - animalP.y, animalP.z);
        // Ripples push the image about, more the further it is from the bird.
        vec3 side = normalize(vec3(cameraPosition.z - q.z, 0.0, q.x - cameraPosition.x));
        q += side * vDeep * 0.055 * (sin(vDeep * 17.0 - uTime * 2.3 + animalP.x) + 0.6 * sin(vDeep * 41.0 + uTime * 3.7));
        // Same place on screen, but at the depth of the water's surface.
        float k = q.y < level ? (level + 0.012 - cameraPosition.y) / (q.y - cameraPosition.y) : 1.0;
        vWorld = cameraPosition + (q - cameraPosition) * clamp(k, 0.0, 1.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(mix(cameraPosition, vWorld, 0.997), 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vWorld; varying vec3 vN; varying vec4 vC; varying float vDeep;
      ${COMMON_GLSL}
      ${AMBIENT}
      void main() {
        vec3 baked = bakedLight(vWorld.xz);
        vec3 ray = vWorld - cameraPosition;
        float graze = 1.0 - clamp(-normalize(ray).y, 0.0, 1.0);
        float a = (0.05 + 0.6 * pow(graze, 5.0)) * smoothstep(0.35, 0.65, baked.b) * exp(-vDeep * 2.0);
        if (a < 0.01) discard;
        vec3 c = vC.rgb * vC.rgb * vC.a * (uSunColor * 0.3183 * max(dot(normalize(vN), uSunDir), 0.0) * baked.r * cloudShade(vWorld.xz) + skyMean() * (0.65 + 0.35 * vN.y) * baked.g);
        gl_FragColor = vec4(aerial(c, ray), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** Height from which on nothing is in a bird's way: ground, and trees where there are any. */
function floors(hole: Hole): (x: number, z: number) => number {
  const g = hole.ground;
  return (x, z) => {
    let top = g.height(x, z);
    hole.trees.near(x, z, 7, () => (top = Math.max(top, g.height(x, z) + 16)));
    return top;
  };
}

/** Places on open water around `at`, further out if there is none within `reach`. */
function onWater(
  at: XZ,
  reach: number,
  count: number,
  water: Water,
  rnd: () => number,
): { home: XZ; spots: XZ[] } | null {
  let home: XZ = at;
  if (!water.open(at[0], at[1])) {
    let best: XZ | null = null;
    for (let r = 3; r < reach + 60 && !best; r += 3)
      for (let a = 0; a < 6.28 && !best; a += 0.4)
        if (water.open(at[0] + Math.cos(a) * r, at[1] + Math.sin(a) * r))
          best = [at[0] + Math.cos(a) * r, at[1] + Math.sin(a) * r];
    if (!best) return null;
    home = best;
  }
  const spots: XZ[] = [];
  for (let n = 0; n < 500 && spots.length < count; n++) {
    const r = Math.sqrt(rnd()) * reach * Math.min(1, 0.35 + n / 250);
    const a = rnd() * 6.283;
    const p: XZ = [home[0] + Math.cos(a) * r, home[1] + Math.sin(a) * r];
    if (water.open(p[0], p[1]) && spots.every((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) > 2)) spots.push(p);
  }
  return spots.length ? { home, spots } : null;
}

interface Flock {
  kind: string;
  birds: Bird[];
}

/** The birds of a hole, from its list of wildlife; ravens go wherever there are people. */
export function flocks(hole: Hole): Flock[] {
  const g = hole.ground;
  const land = site(hole);
  const wet = (x: number, z: number) => g.contains(x, z, 4) && hole.surfaceAt(x, z) === Surface.water;
  const water: Water = {
    y: (x, z) => g.height(x, z),
    open: (x, z) => wet(x, z) && wet(x + 1.7, z) && wet(x - 1.7, z) && wet(x, z + 1.7) && wet(x, z - 1.7),
  };
  const list = (hole.json.wildlife ?? []).map((h) => ({
    species: h.species as string,
    at: h.at,
    radius: h.radius,
    count: h.count,
  }));
  if (!list.some((h) => FLIGHT[h.species])) {
    const path = hole.json.path;
    const mid = path?.[Math.floor(path.length / 2)] ?? [0, 0];
    list.push({ species: 'raven', at: [mid[0], mid[1]], radius: 70, count: 2 });
  }
  const out: Flock[] = [];
  // Not down in a canyon where nobody would see them: about level with the golfers, or higher.
  const ends = [hole.json.path?.[0], hole.json.path?.at(-1)].map((p) =>
    p ? g.height(p[0], p[1]) : -Infinity,
  );
  const eye = Math.max(...ends) - 24;
  const top = floors(hole);
  const floor = (x: number, z: number) => Math.max(top(x, z), eye);
  list.forEach((h, i) => {
    const rnd = random(`${hole.json.id}/${h.species}-${i}`);
    const birds: Bird[] = [];
    if (FLIGHT[h.species])
      for (let k = 0; k < h.count; k++) birds.push(new Flyer(h.species, h.at, h.radius, floor, rnd));
    else if (h.species === 'swan' || h.species === 'pelican') {
      const w = onWater(h.at, h.radius, h.count, water, rnd);
      const flock: Swimmer[] = [];
      for (const s of w?.spots ?? [])
        flock.push(new Swimmer(h.species, s, w!.home, h.radius, water, flock, rnd));
      birds.push(...flock);
    } else if (h.species === 'crane') {
      let last: Wader | null = null;
      for (let n = 0; n < 400 && birds.length < h.count; n++) {
        const r = Math.sqrt(rnd()) * h.radius * (n > 200 ? 2 : 1);
        const a = rnd() * 6.283;
        const p: XZ = [h.at[0] + Math.cos(a) * r, h.at[1] + Math.sin(a) * r];
        const near = last ? Math.hypot(last.x - p[0], last.z - p[1]) : 3;
        if (near < 1.8 || near > 7 || !land.worth(p[0], p[1], 0.35)) continue;
        birds.push((last = new Wader(p, h.at, h.radius * 1.5, land, last, rnd)));
      }
    }
    if (birds.length) out.push({ kind: h.species, birds });
  });
  return out;
}

interface Drawn {
  bird: Bird;
  pose: Pose;
  packs: Pack[];
  image: Pack | null;
  wader: boolean;
  reach: number;
}

export interface Birds extends Actor {
  readonly flocks: readonly Flock[];
}

export async function create(w: World): Promise<Birds> {
  const hole = w.hole!;
  const group = new THREE.Group();
  group.name = 'birds';
  const all = flocks(hole);
  const total = Math.max(
    1,
    all.reduce((n, f) => n + f.birds.length, 0),
  );
  const px = new Float32Array(ROW * 4 * total);
  const pose = new THREE.DataTexture(px, ROW, total, THREE.RGBAFormat, THREE.FloatType);
  pose.minFilter = pose.magFilter = THREE.NearestFilter;
  const u: CoatUniforms = { uPose: { value: pose }, uCoat: { value: coatTexture(128, 1) } };
  const sky = animalMaterial(u, true);
  const land = animalMaterial(u);
  const depth = animalDepth(u);
  const wet = mirror(u);
  const packs: Pack[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const drawn: Drawn[] = [];
  const live: Flock[] = [];
  const models = new Map<string, Promise<{ lod: THREE.BufferGeometry[]; rig: RigData } | null>>();
  for (const f of all) {
    if (models.has(f.kind)) continue;
    models.set(
      f.kind,
      loadModel(`animal-${f.kind}`).then(
        ({ scene }) => {
          const near = scene.getObjectByName(`${f.kind}_0`) as THREE.Mesh;
          return {
            lod: [near, scene.getObjectByName(`${f.kind}_1`) as THREE.Mesh].map((m) =>
              assemble(m, undefined, 0, 1),
            ),
            rig: near.userData.rig as RigData,
          };
        },
        // A bird less in the sky is no reason to stop.
        (e: unknown) => (console.warn(`No ${f.kind}:`, e), null),
      ),
    );
  }
  const made = new Map<string, { packs: Pack[]; image: Pack | null; rig: RigData }>();
  for (const f of all) {
    const m = await models.get(f.kind)!;
    if (!m) continue;
    live.push(f);
    let p = made.get(f.kind);
    if (!p) {
      geometries.push(...m.lod);
      const most = all.filter((x) => x.kind === f.kind).reduce((n, x) => n + x.birds.length, 0);
      const swims = f.birds[0] instanceof Swimmer;
      const add = (g: THREE.BufferGeometry, mat: THREE.Material, order: number) => {
        const k = new Pack(g, mat, most);
        k.mesh.renderOrder = order;
        group.add(k.mesh);
        packs.push(k);
        return k;
      };
      const own = m.lod.map((g) => {
        const k = add(g, FLIGHT[f.kind] ? sky : land, 6);
        k.mesh.castShadow = !FLIGHT[f.kind];
        k.mesh.receiveShadow = k.mesh.castShadow;
        k.mesh.customDepthMaterial = depth;
        return k;
      });
      p = { packs: own, image: swims ? add(m.lod[0]!, wet, 5) : null, rig: m.rig };
      made.set(f.kind, p);
    }
    for (const b of f.birds) {
      const q = new Pose(p.rig.joints);
      q.size = b.size;
      drawn.push({ bird: b, pose: q, packs: p.packs, image: p.image, wader: b instanceof Wader, reach: 1.1 });
    }
  }
  const feet = new Underfoot(Math.max(1, drawn.filter((d) => d.wader).length));
  group.add(feet.mesh);
  drawn.forEach((_, i) => px.fill(1, i * ROW * 4 + (ROW - 1) * 4, i * ROW * 4 + ROW * 4));

  const frustum = new THREE.Frustum();
  const view = new THREE.Matrix4();
  const ball = new THREE.Sphere();
  return {
    object: group,
    flocks: live,
    update(dt: number) {
      if (!drawn.length) return;
      const step = Math.min(dt, 0.1);
      const cam = w.camera;
      frustum.setFromProjectionMatrix(view.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      const scale = w.renderer.domElement.height / (2 * Math.tan((cam.fov * Math.PI) / 360));
      for (const p of packs) p.clear();
      feet.clear();
      let any = false;
      drawn.forEach((d, i) => {
        const b = d.bird;
        b.update(step);
        ball.center.set(b.x, b.y + 0.4, b.z);
        ball.radius = d.reach + 1.5;
        const far = ball.center.distanceTo(cam.position);
        if (!frustum.intersectsSphere(ball) || scale / far < 1.2) return;
        any = true;
        const o = i * ROW * 4;
        b.pose(d.pose);
        d.pose.write(px, o);
        d.packs[scale / far > 34 ? 0 : 1]!.push(i);
        if (d.image) {
          // No bird uses the second bone, so its first number carries the water level.
          px[o + 12] = b.y;
          if (scale / far > 8) d.image.push(i);
        }
        if (d.wader) {
          const [, gx, gz] = hole.ground.sample(b.x, b.z);
          feet.push(b.x, b.y, b.z, b.psi, 0.34, 0.2, gx, gz);
        }
      });
      for (const p of packs) p.flush();
      feet.flush();
      if (any) pose.needsUpdate = true;
    },
    dispose() {
      for (const p of packs) p.mesh.geometry.dispose();
      for (const g of geometries) g.dispose();
      feet.dispose();
      for (const m of [sky, land, depth, wet]) m.dispose();
      pose.dispose();
      u.uCoat.value.dispose();
    },
  };
}
