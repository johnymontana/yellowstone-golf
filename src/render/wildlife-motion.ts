/**
 * How a four-legged animal moves. No clips: every frame the pose follows from what the animal does and from
 * where its feet stand. A foot on the ground stays on its spot in the world until it is lifted, so nothing slides,
 * on any slope and at any speed. Plain numbers, no three.js, so tests can run it.
 *
 * Model frame: x forward, y up, z right. `psi` turns it into the world: forward = (cos psi, -sin psi) in x, z.
 */
export interface RigData {
  /** Rest position of every bone's joint. */
  joints: number[][];
  /** Ground contact of the feet at rest: front left, front right, hind left, hind right. */
  toes: number[][];
  nose: number[];
  height: number;
  /** Height of the underside at the chest and at the flank. */
  keel: [number, number];
}

export const BONES = 28;
const PARENT = [-1, 0, 1, 2, 3, 4, 5, 6, 6, 6, 0, 10];
const HIPS = 0;
const CHEST = 2;
const NECK = 3;
const HEAD = 6;
const JAW = 7;
const TAIL = 10;
const LEG = 12;
/** Shoulder blade and pelvis swing with the leg: share of its reach they take over. */
const GLIDE_FORE = 0.36;
const GLIDE_HIND = 0.2;
/** Lateral sequence walk: left hind, left fore, right hind, right fore. */
const BEAT = [0.75, 0.25, 0, 0.5];

export interface Style {
  /** Shoulder height of a grown animal; the young step in proportion. */
  tall: number;
  /** Its walking speed, m/s, and its stride at that speed in shoulder heights. */
  walk: number;
  stride: number;
  duty: number;
  /** Height a foot is lifted, and how far knee and hock fold, radians. */
  lift: number;
  knee: number;
  hock: number;
  /** Neck pitch that takes the mouth to the ground, before correction; and the head's own turn with it. */
  graze: number;
  grazeHead: number;
  /** Neck and head pitch when alert, relative to the rest pose. */
  alert: number;
  alertHead: number;
  /** Nodding of the head in step. */
  nod: number;
}

export interface Leg {
  /** Contact point, world. */
  x: number;
  z: number;
  /** Swing: start, landing, progress 0-1, or -1 while it stands. */
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  s: number;
  /** Seconds a single placed step takes; 0 = timed by the gait. */
  t: number;
}

/** What the animal wants to do now. The body eases toward it. */
export interface Intent {
  speed: number;
  /** World turn wanted. */
  psi: number;
  graze: number;
  alert: number;
  /** Side to look to, radians, positive = left. */
  look: number;
  lie: number;
  chew: number;
}

export type Ground = (x: number, z: number) => number;

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const ease = (t: number) => t * t * (3 - 2 * t);
export const wrap = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));
/** Move `v` toward `to` with time constant `tau`. */
const toward = (v: number, to: number, dt: number, tau: number) => v + (to - v) * (1 - Math.exp(-dt / tau));

const R = new Float64Array(BONES * 9);
const P = new Float64Array(BONES * 3);
const A = new Float64Array(9);
const SPARE = new Float32Array(BONES * 12);

/** out = a * b for 3x3 matrices stored by row. */
function mul(a: Float64Array, ao: number, b: Float64Array, out: Float64Array, o: number): void {
  for (let i = 0; i < 3; i++) {
    const x = a[ao + i * 3]!;
    const y = a[ao + i * 3 + 1]!;
    const z = a[ao + i * 3 + 2]!;
    for (let j = 0; j < 3; j++) out[o + i * 3 + j] = x * b[j]! + y * b[3 + j]! + z * b[6 + j]!;
  }
}

/** Turn about y (left positive), then pitch about z (nose up positive), then roll about x. */
function euler(yaw: number, pitch: number, roll: number, m: Float64Array): void {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  m[0] = cy * cp;
  m[1] = -cy * sp * cr + sy * sr;
  m[2] = cy * sp * sr + sy * cr;
  m[3] = sp;
  m[4] = cp * cr;
  m[5] = -cp * sr;
  m[6] = -sy * cp;
  m[7] = sy * sp * cr + cy * sr;
  m[8] = -sy * sp * sr + cy * cr;
}

interface LegRig {
  /** Rest joints: pivot, elbow or stifle, knee or hock, fetlock, toe. */
  j: number[][];
  l1: number;
  l2: number;
  /** Rest pitch of the four bones, radians. */
  a: number[];
  /** +1: the first joint bends backward (elbow), -1: forward (stifle). */
  bend: number;
  /** Pitch of the four bones when lying. */
  lie: number[];
  reach: number;
}

export class Rig {
  readonly data: RigData;
  readonly J: number[][];
  readonly legs: LegRig[];
  /** How far chest and rump sink when it lies down. */
  readonly drop: number;
  readonly dropHind: number;
  readonly foreX: number;
  readonly hindX: number;

  constructor(d: RigData) {
    this.data = d;
    this.J = d.joints;
    this.foreX = (d.toes[0]![0]! + d.toes[1]![0]!) / 2;
    this.hindX = (d.toes[2]![0]! + d.toes[3]![0]!) / 2;
    const elbow = this.J[LEG + 1]!;
    // Chest and belly press into the grass, as far as the folded legs leave room.
    this.drop = Math.min(d.keel[0] + 0.012 * d.height, elbow[1]! - 0.055 * d.height);
    this.dropHind = Math.min(d.keel[1] + 0.012 * d.height, this.J[LEG + 9]![1]! - 0.075 * d.height);
    this.legs = [0, 1, 2, 3].map((i) => {
      const j = [0, 1, 2, 3].map((k) => this.J[LEG + i * 4 + k]!).concat([d.toes[i]!]);
      const len = (k: number) => Math.hypot(j[k + 1]![0]! - j[k]![0]!, j[k + 1]![1]! - j[k]![1]!);
      const ang = (k: number) => Math.atan2(j[k + 1]![1]! - j[k]![1]!, j[k + 1]![0]! - j[k]![0]!);
      const front = i < 2;
      const low = 0.05 * d.height;
      const y1 = j[1]![1]! - this.drop;
      const lie = [0, 0, 0, 0];
      if (front) {
        // Forearm forward along the ground, cannon folded back under it.
        lie[0] = ang(0);
        lie[1] = -Math.asin(clamp((y1 - low) / len(1), -0.9, 0.9));
        lie[2] = -Math.PI * 0.985;
        lie[3] = -Math.PI * 0.95;
      } else {
        const y0 = j[0]![1]! - this.dropHind;
        const s = clamp((y0 - 0.14 * d.height) / len(0), -0.95, 0.95);
        lie[0] = -Math.asin(s);
        lie[1] = -Math.PI + Math.asin(clamp((0.14 * d.height - low) / len(1), -0.9, 0.9));
        lie[2] = -0.02;
        lie[3] = 0.05;
      }
      return {
        j,
        l1: len(0),
        l2: len(1),
        a: [ang(0), ang(1), ang(2), ang(3)],
        bend: front ? 1 : -1,
        lie,
        reach: len(0) + len(1) + len(2) + (j[3]![1]! - j[4]![1]!),
      };
    });
  }
}

let seedState = 1;
const rnd = () => (seedState = (seedState * 1664525 + 1013904223) >>> 0) / 4294967296;
export const reseed = (s: number) => void (seedState = s >>> 0 || 1);

/** One animal's body: where it is, where its feet are, and the slow variables of its pose. */
export class Body {
  readonly rig: Rig;
  readonly style: Style;
  /** 0.93-1.07: no two are the same size. */
  readonly size: number;
  readonly legs: Leg[];
  x = 0;
  z = 0;
  psi = 0;
  speed = 0;
  phase = 0;
  graze = 0;
  alert = 0;
  look = 0;
  lie = 0;
  chew = 0;
  time: number;
  /** Seconds into a body shake, or -1. */
  shake = -1;
  tail = 0;
  private tailTo = 0;
  private tailNext = 0;
  private ear = [0, 0];
  private earNext = 0;
  private earSide = 0;
  private turn = 0;
  /** Correction that keeps the mouth on the ground while grazing. */
  private reach = 0;
  private yFore = 0;
  private yHind = 0;
  private roll = 0;
  private settled = false;
  /** Comfortable speed and stride of this one. */
  private readonly hip: number;
  private readonly easy: number;
  private readonly stride: number;

  constructor(rig: Rig, style: Style, size: number, seed: number) {
    this.rig = rig;
    this.style = style;
    this.size = size;
    const h = rig.data.height * size;
    this.easy = (style.walk * h) / style.tall;
    this.stride = style.stride * h;
    this.hip = (seed < 0.5 ? -1 : 1) * (0.1 + 0.12 * ((seed * 13) % 1));
    this.time = seed * 37.7;
    this.phase = seed % 1;
    this.legs = [0, 1, 2, 3].map(() => ({ x: 0, z: 0, x0: 0, z0: 0, x1: 0, z1: 0, s: -1, t: 0 }));
  }

  /** Stand here at once, feet a little apart as in a real stance. */
  place(x: number, z: number, psi: number, ground: Ground): void {
    this.x = x;
    this.z = z;
    this.psi = psi;
    this.speed = 0;
    this.legs.forEach((l, i) => {
      const [nx, nz] = this.neutral(
        i,
        (i & 1 ? 1 : -1) * (i < 2 ? 0.09 : -0.07) * this.rig.data.height * (0.4 + rnd()),
      );
      l.x = nx;
      l.z = nz;
      l.s = -1;
    });
    this.settled = false;
    this.stand(ground, 0);
  }

  /** Take up a pose at once instead of easing into it: grazing or lying from the first frame. */
  assume(graze: number, lie: number, ground: Ground): void {
    this.graze = graze;
    this.lie = lie;
    if (graze > 0) for (let i = 0; i < 70; i++) this.pose(SPARE, 0, ground);
  }

  /** Spot under the hip or shoulder of leg i, `ahead` metres further on. */
  private neutral(i: number, ahead: number, x = this.x, z = this.z, psi = this.psi): [number, number] {
    const t = this.rig.data.toes[i]!;
    const u = t[0]! * this.size + ahead;
    const v = t[2]! * this.size * (this.speed > 0.3 ? 0.8 : 1);
    const c = Math.cos(psi);
    const s = Math.sin(psi);
    return [x + u * c + v * s, z - u * s + v * c];
  }

  update(dt: number, want: Intent, ground: Ground): void {
    this.time += dt;
    const down = this.lie > 0.02;
    const speed = down || want.lie > 0.5 ? 0 : want.speed;
    this.speed = Math.abs(this.speed - speed) < 0.01 ? speed : toward(this.speed, speed, dt, 0.55);
    // Turning needs steps: slow when standing, quicker on the move.
    const err = down ? 0 : wrap(want.psi - this.psi);
    const rate = clamp(err * 1.2, -1, 1) * (this.speed > 0.3 ? 0.75 : 0.32);
    this.turn = toward(this.turn, rate, dt, 0.35);
    this.psi = wrap(this.psi + this.turn * dt);
    this.x += Math.cos(this.psi) * this.speed * dt;
    this.z -= Math.sin(this.psi) * this.speed * dt;
    // Nobody lies down on a lifted leg.
    const still = this.legs.every((l) => l.s < 0);
    const lieTo = want.lie > 0.5 && (still || down) && this.speed < 0.05 ? 1 : 0;
    this.lie = clamp(this.lie + (lieTo ? 1 / 3.4 : -1 / 2.8) * dt, 0, 1);
    this.graze = toward(this.graze, this.lie > 0.1 ? 0 : want.graze, dt, 0.75);
    this.alert = toward(this.alert, want.alert, dt, 0.45);
    this.look = toward(this.look, want.look, dt, 0.5);
    this.chew = toward(this.chew, want.chew, dt, 0.4);
    if (this.shake >= 0 && (this.shake += dt) > 1.5) this.shake = -1;
    this.fidget(dt);
    if (!down) this.step(dt);
    this.stand(ground, dt);
  }

  private fidget(dt: number): void {
    // Tail: hangs, then a few switches at the flies.
    if ((this.tailNext -= dt) < 0) {
      const busy = Math.abs(this.tailTo) > 0.1;
      this.tailTo = busy
        ? rnd() < 0.72
          ? -Math.sign(this.tailTo) * (0.35 + rnd() * 0.75)
          : 0
        : 0.5 + rnd() * 0.6;
      this.tailNext = this.tailTo === 0 ? 2.5 + rnd() * 11 : 0.3 + rnd() * 0.16;
    }
    this.tail = toward(this.tail, this.tailTo, dt, 0.13);
    if ((this.earNext -= dt) < 0) {
      this.earSide = rnd() < 0.5 ? 0 : 1;
      this.earNext = rnd() < 0.4 ? 0.22 : 1.5 + rnd() * 5;
      this.ear[this.earSide] = 0.7 + rnd() * 0.5;
    }
    for (let i = 0; i < 2; i++) this.ear[i] = toward(this.ear[i]!, 0, dt, 0.16);
  }

  private step(dt: number): void {
    const { duty } = this.style;
    const v = this.speed;
    const pace = v > 0.35 * this.easy;
    // Longer steps when faster, as in life: half the speed-up comes from length, half from rhythm.
    const len = this.stride * clamp(0.45 + (0.55 * v) / this.easy, 0.45, 1.15);
    const period = len / Math.max(v, 0.2);
    if (pace) this.phase = (this.phase + dt / period) % 1;
    for (let i = 0; i < 4; i++) {
      const l = this.legs[i]!;
      if (pace) {
        const f = (this.phase + BEAT[i]!) % 1;
        if (l.s < 0 && f >= duty && f < duty + 0.3 * (1 - duty)) this.lift(l, 0);
        if (l.s >= 0 && l.t === 0) {
          l.s = f >= duty ? Math.max(l.s, (f - duty) / (1 - duty)) : 1;
          const left = (1 - Math.min(l.s, 1)) * (1 - duty) * period;
          this.aim(l, i, v * (left + (duty * period) / 2), left);
        }
      } else if (l.s >= 0 && l.t === 0) l.t = 0.5; // the gait stopped under a lifted foot: put it down
      if (l.s >= 0 && l.t > 0) {
        l.s = Math.min(1, l.s + dt / l.t);
        if (pace || l.s < 0.6) this.aim(l, i, v * 0.7, 0);
      }
      // Setting off, a foot whose turn is a whole cycle away must not be dragged behind.
      if (pace && l.s < 0) {
        const [nx, nz] = this.neutral(i, 0);
        if ((l.x - nx) * Math.cos(this.psi) - (l.z - nz) * Math.sin(this.psi) < -0.62 * duty * len)
          this.lift(l, 0.4 * period);
      }
      if (l.s >= 1) {
        l.x = l.x1;
        l.z = l.z1;
        l.s = -1;
      }
    }
    // Standing or drifting while grazing: one foot at a time catches up with the body.
    if (!pace && this.legs.every((l) => l.s < 0)) {
      let worst = -1;
      let far = (v > 0.02 ? 0.2 : 0.24) * this.rig.data.height * this.size;
      for (let i = 0; i < 4; i++) {
        const l = this.legs[i]!;
        const [nx, nz] = this.neutral(i, 0);
        const d = Math.hypot(nx - l.x, nz - l.z);
        if (d > far) {
          far = d;
          worst = i;
        }
      }
      if (worst >= 0) this.lift(this.legs[worst]!, 0.62);
    }
  }

  private lift(l: Leg, t: number): void {
    l.s = 0;
    l.t = t;
    l.x0 = l.x;
    l.z0 = l.z;
    l.x1 = l.x;
    l.z1 = l.z;
  }

  private aim(l: Leg, i: number, ahead: number, left: number): void {
    const [x, z] = this.neutral(i, ahead, this.x, this.z, this.psi + this.turn * left);
    l.x1 = x;
    l.z1 = z;
  }

  /** Height of the body over the feet. */
  private stand(ground: Ground, dt: number): void {
    const g = (i: number) => {
      const l = this.legs[i]!;
      const k = l.s < 0 ? 0 : ease(l.s);
      return ground(l.s < 0 ? l.x : l.x0 + (l.x1 - l.x0) * k, l.s < 0 ? l.z : l.z0 + (l.z1 - l.z0) * k);
    };
    const a = g(0);
    const b = g(1);
    const c = g(2);
    const d = g(3);
    const w = Math.max(0.2, this.rig.data.toes[1]![2]! * 2 * this.size);
    // Hang the body nearer to its lower feet, so every leg can reach.
    const fore = Math.min(a, b) * 0.65 + Math.max(a, b) * 0.35;
    const hind = Math.min(c, d) * 0.65 + Math.max(c, d) * 0.35;
    const roll = clamp(Math.atan2((a - b + c - d) / 2, w) * 0.35, -0.2, 0.2);
    if (!this.settled || dt === 0) {
      this.yFore = fore;
      this.yHind = hind;
      this.roll = roll;
      this.settled = true;
    } else {
      this.yFore = toward(this.yFore, fore, dt, 0.18);
      this.yHind = toward(this.yHind, hind, dt, 0.18);
      this.roll = toward(this.roll, roll, dt, 0.25);
    }
  }

  /** Highest and lowest point of the pose are within this of (x, y, z). */
  get y(): number {
    return (this.yFore + this.yHind) / 2;
  }

  /** Write bone matrices (three rows of four each, world space) to `out` at `o`. */
  pose(out: Float32Array, o: number, ground: Ground): void {
    const { rig, style, size: k } = this;
    const J = rig.J;
    const H = rig.data.height;
    const t = this.time;
    const step = clamp(this.speed / this.easy, 0, 1.3);
    const beat = this.phase * Math.PI * 2;
    // Down with the front first, knees, then the rump; up with the rump first.
    const dF = ease(clamp(this.lie * 1.7, 0, 1));
    const dH = ease(clamp(this.lie * 1.7 - 0.7, 0, 1));
    const breath = Math.sin(t * (1.3 + (k % 0.01) * 20)) * 0.004;
    let yF = this.yFore - rig.drop * k * dF;
    let yH = this.yHind - rig.dropHind * k * dH;
    // The body rises over a straight leg and sinks between steps.
    const bob = 0.012 * H * k * step;
    yF -= bob * (1 - Math.cos(beat * 2 + 0.6));
    yH -= bob * (1 - Math.cos(beat * 2 + 2.2));
    // Never ask more of a leg than it has.
    for (let i = 0; i < 4; i++) {
      const l = this.legs[i]!;
      if (l.s >= 0) continue;
      const d = i < 2 ? dF : dH;
      if (d > 0.3) continue;
      const pv = rig.legs[i]!.j[0]!;
      const [nx, nz] = this.neutral(i, (pv[0]! - rig.data.toes[i]![0]!) * k);
      const far = Math.hypot(l.x - nx, l.z - nz) * (1 - (i < 2 ? GLIDE_FORE : GLIDE_HIND));
      const most =
        Math.sqrt(Math.max(0, (rig.legs[i]!.reach * k * 0.992) ** 2 - far * far)) +
        ground(l.x, l.z) -
        pv[1]! * k;
      if (i < 2) yF = Math.min(yF, most);
      else yH = Math.min(yH, most);
    }
    const span = (rig.foreX - rig.hindX) * k;
    let shakeRoll = 0;
    let shakeHead = 0;
    if (this.shake >= 0) {
      const a = Math.sin(Math.min(this.shake / 1.5, 1) * Math.PI);
      shakeRoll = Math.sin(this.shake * 31) * 0.05 * a;
      shakeHead = Math.sin(this.shake * 31 + 1) * 0.42 * a;
    }
    const pitch = Math.atan2(yF - yH, span);
    const sway = Math.sin(beat) * 0.022 * step;
    // Lying animals rest on one hip.
    euler(this.psi, pitch, this.roll + sway + shakeRoll + dH * this.hip, A);
    // Hips: on the line through both ends of the body.
    const hx = J[HIPS]![0]! * k;
    const hy = J[HIPS]![1]! * k;
    const c = Math.cos(this.psi);
    const s = Math.sin(this.psi);
    const base = yH + (yF - yH) * ((hx - rig.hindX * k) / span);
    R.set(A, 0);
    // Lean the column of the body with its pitch, so it turns about the feet and not the spine.
    const px = hx * Math.cos(pitch) - hy * Math.sin(pitch) * 0.35;
    P[0] = this.x + px * c;
    P[1] = base + hy;
    P[2] = this.z - px * s;
    const bend = clamp(this.turn * 0.22, -0.16, 0.16);
    this.bone(1, bend * 0.6, Math.sin(beat * 2) * 0.006 * step + breath, 0, k);
    this.bone(CHEST, bend * 0.6, -breath, -sway * 1.4, k);

    // Neck and head.
    const gz = this.graze;
    const al = this.alert * (1 - gz);
    const nod = Math.sin(beat * 2 + 0.9) * style.nod * step + Math.sin(t * 0.7) * 0.012;
    const tear = gz * this.chew * Math.sin(t * 5.4) * 0.035;
    const sweep = gz * (Math.sin(t * 0.43 + k * 90) * 0.16 + Math.sin(t * 1.1) * 0.05);
    const resting = this.lie * (1 - al);
    const n = style.graze * gz + this.reach * gz + style.alert * al + nod * (1 - gz * 0.7) - resting * 0.1;
    const yaw = this.look * (1 - gz) + sweep + bend * 0.8;
    const long = 1 + 0.28 * gz;
    this.bone(NECK, yaw * 0.25, n * 0.44, 0, k);
    this.bone(NECK + 1, yaw * 0.25, n * 0.31, 0, k, long);
    this.bone(NECK + 2, yaw * 0.25, n * 0.25, 0, k, long);
    this.bone(
      HEAD,
      yaw * 0.25,
      style.grazeHead * gz + style.alertHead * al + tear * 2 - nod * 0.5,
      shakeHead + yaw * 0.12,
      k,
      long,
    );
    const grind =
      this.chew * (gz > 0.5 ? 0.5 + 0.5 * Math.sin(t * 10.8) : 0.5 + 0.5 * Math.sin(t * 7.5)) * 0.13;
    this.bone(JAW, this.chew * Math.sin(t * 7.5 + 1.2) * 0.07 * (1 - gz), -grind, 0, k);
    this.bone(JAW + 1, 0.1 * al + this.ear[0]! * 0.7, this.ear[0]! * 0.3 + al * 0.2, -al * 0.15, k);
    this.bone(JAW + 2, -0.1 * al - this.ear[1]! * 0.7, this.ear[1]! * 0.3 + al * 0.2, al * 0.15, k);
    // Mouth to the grass, wherever the ground is. One small correction a frame is enough.
    if (gz > 0.4) {
      const e = this.tip(HEAD, rig.data.nose, k);
      const want = ground(e[0], e[2]) + 0.012 * H;
      this.reach = clamp(this.reach + clamp((want - e[1]) * 0.12, -0.02, 0.02), -0.7, 0.7);
    }

    // Tail: a pendulum that also swings with the walk.
    const tl = this.tail + Math.sin(beat) * 0.12 * step;
    const up = Math.abs(this.tail) * 0.35 + this.lie * 0.1;
    this.bone(TAIL, 0, -up, tl * 0.75, k);
    // The end hangs and drags behind the swing.
    this.bone(TAIL + 1, 0, up * 0.5, -tl * 0.35 - (this.tailTo - this.tail) * 0.5, k);

    for (let i = 0; i < 4; i++) this.leg(i, ground, i < 2 ? dF : dH);

    for (let b = 0; b < BONES; b++) {
      const r = b * 9;
      const p = b * 3;
      const q = o + b * 12;
      const j = J[b]!;
      for (let i = 0; i < 3; i++) {
        const a0 = R[r + i * 3]! * k;
        const a1 = R[r + i * 3 + 1]! * k;
        const a2 = R[r + i * 3 + 2]! * k;
        out[q + i * 4] = a0;
        out[q + i * 4 + 1] = a1;
        out[q + i * 4 + 2] = a2;
        out[q + i * 4 + 3] = P[p + i]! - a0 * j[0]! - a1 * j[1]! - a2 * j[2]!;
      }
    }
  }

  private bone(b: number, yaw: number, pitch: number, roll: number, k: number, long = 1): void {
    const a = PARENT[b]!;
    euler(yaw, pitch, roll, A);
    mul(R, a * 9, A, R, b * 9);
    this.hang(b, a, k * long);
  }

  private hang(b: number, a: number, k: number): void {
    const j = this.rig.J[b]!;
    const q = this.rig.J[a]!;
    const x = (j[0]! - q[0]!) * k;
    const y = (j[1]! - q[1]!) * k;
    const z = (j[2]! - q[2]!) * k;
    for (let i = 0; i < 3; i++)
      P[b * 3 + i] =
        P[a * 3 + i]! + R[a * 9 + i * 3]! * x + R[a * 9 + i * 3 + 1]! * y + R[a * 9 + i * 3 + 2]! * z;
  }

  private tip(b: number, at: number[], k: number): [number, number, number] {
    const j = this.rig.J[b]!;
    const x = (at[0]! - j[0]!) * k;
    const y = (at[1]! - j[1]!) * k;
    const z = (at[2]! - j[2]!) * k;
    const v = (i: number) =>
      P[b * 3 + i]! + R[b * 9 + i * 3]! * x + R[b * 9 + i * 3 + 1]! * y + R[b * 9 + i * 3 + 2]! * z;
    return [v(0), v(1), v(2)];
  }

  /** Two-bone solve from shoulder or hip to the knee or hock, which stands over the foot. */
  private leg(i: number, ground: Ground, down: number): void {
    const { rig, style, size: k } = this;
    const L = rig.legs[i]!;
    const l = this.legs[i]!;
    const front = i < 2;
    const b0 = LEG + i * 4;
    this.hang(b0, front ? CHEST : HIPS, k);
    const c = Math.cos(this.psi);
    const s = Math.sin(this.psi);
    let tx = l.x;
    let tz = l.z;
    let ty: number;
    let fold = 0;
    let toe = 0;
    const lift = style.lift * rig.data.height * k;
    if (l.s >= 0) {
      const e = ease(l.s);
      tx = l.x0 + (l.x1 - l.x0) * e;
      tz = l.z0 + (l.z1 - l.z0) * e;
      const far = clamp(Math.hypot(l.x1 - l.x0, l.z1 - l.z0) / (0.5 * this.stride), 0.25, 1);
      const arc = Math.sin(Math.PI * Math.min(1, l.s ** 0.85));
      ty = ground(l.x0, l.z0) * (1 - e) + ground(l.x1, l.z1) * e + lift * arc * far;
      fold = Math.sin(Math.PI * l.s ** 0.7) * (front ? style.knee : style.hock) * far;
      toe = -fold * 0.75;
    } else ty = ground(l.x, l.z);
    // Into the animal's upright frame, seen from the pivot.
    const dx = tx - P[b0 * 3]!;
    const dz = tz - P[b0 * 3 + 2]!;
    const rest = L.j;
    let u = dx * c - dz * s;
    const w = dx * s + dz * c;
    const slide = (u - (rest[4]![0]! - rest[0]![0]!) * k) * (front ? GLIDE_FORE : GLIDE_HIND) * (1 - down);
    P[b0 * 3] = P[b0 * 3]! + slide * c;
    P[b0 * 3 + 2] = P[b0 * 3 + 2]! - slide * s;
    u -= slide;
    const v = ty - P[b0 * 3 + 1]!;
    // Sideways lean of the whole leg, then a flat problem in its own plane.
    const lean0 = Math.atan2((rest[4]![2]! - rest[0]![2]!) * k, (rest[0]![1]! - rest[4]![1]!) * k);
    const lean = (Math.atan2(w, -v) - lean0) * (1 - down);
    const fy = -Math.hypot(v, w);
    const over = Math.atan2(-u + (rest[4]![0]! - rest[0]![0]!) * k * 0.6, -fy);
    // Cannon bone: stands with the leg, folds in the air.
    const cannon = L.a[2]! - over * (front ? 0.95 : 0.7) - fold;
    // The heel comes up as the body passes over the foot.
    const hoof = L.a[3]! + toe - Math.max(0, over) * 0.8 * (1 - down);
    const l3 = Math.hypot(rest[3]![0]! - rest[2]![0]!, rest[3]![1]! - rest[2]![1]!) * k;
    const l4 = Math.hypot(rest[4]![0]! - rest[3]![0]!, rest[4]![1]! - rest[3]![1]!) * k;
    const kx = u - Math.cos(hoof) * l4 - Math.cos(cannon) * l3;
    const ky = fy - Math.sin(hoof) * l4 - Math.sin(cannon) * l3;
    const l1 = L.l1 * k;
    const l2 = L.l2 * k;
    const d = clamp(Math.hypot(kx, ky), Math.abs(l1 - l2) * 1.05, (l1 + l2) * 0.9995);
    const dir = Math.atan2(ky, kx);
    const a1 = Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
    const a2 = Math.acos(clamp((l2 * l2 + d * d - l1 * l1) / (2 * l2 * d), -1, 1));
    const ang = [dir - a1 * L.bend, dir + a2 * L.bend, cannon, hoof];
    const cl = Math.cos(lean);
    const sl = Math.sin(lean);
    const splay = down * (front ? 0.05 : 0.22) * (i & 1 ? 1 : -1);
    const cs = Math.cos(splay);
    const ss = Math.sin(splay);
    for (let q = 0; q < 4; q++) {
      const b = b0 + q;
      if (q) this.hang(b, b - 1, k);
      let a = ang[q]!;
      if (down > 0) a += wrap(L.lie[q]! - a) * down;
      const t = a - L.a[q]!;
      const ct = Math.cos(t);
      const st = Math.sin(t);
      // World = turn(psi) * lean about x * pitch about z; splay opens the hind legs of a lying animal.
      const m1 = cl * cs - sl * ss;
      const m2 = sl * cs + cl * ss;
      const r = b * 9;
      // Rows of Rx(-lean) * Rz(t): a leg that leans right carries its foot to +z.
      const x0 = ct;
      const x1 = -st;
      const y0 = st * m1;
      const y1 = ct * m1;
      const y2 = m2;
      const z0 = -st * m2;
      const z1 = -ct * m2;
      const z2 = m1;
      R[r] = c * x0 + s * z0;
      R[r + 1] = c * x1 + s * z1;
      R[r + 2] = s * z2;
      R[r + 3] = y0;
      R[r + 4] = y1;
      R[r + 5] = y2;
      R[r + 6] = -s * x0 + c * z0;
      R[r + 7] = -s * x1 + c * z1;
      R[r + 8] = c * z2;
    }
  }

  /** World position of a foot's contact point as posed last, for tests. */
  foot(i: number): [number, number, number] {
    return this.tip(LEG + i * 4 + 3, this.rig.data.toes[i]!, this.size);
  }

  noseAt(): [number, number, number] {
    return this.tip(HEAD, this.rig.data.nose, this.size);
  }
}

/** Per species: speeds in m/s, lengths in metres for an adult of rest size. */
export const STYLES: Record<string, Style> = {
  bison: {
    tall: 1.8,
    walk: 1.15,
    stride: 0.84,
    duty: 0.64,
    lift: 0.062,
    knee: 0.95,
    hock: 0.62,
    graze: -1.2,
    grazeHead: 0.62,
    alert: 0.22,
    alertHead: 0.12,
    nod: 0.05,
  },
  elk: {
    tall: 1.475,
    walk: 1.3,
    stride: 0.89,
    duty: 0.63,
    lift: 0.075,
    knee: 1.1,
    hock: 0.7,
    graze: -1.3,
    grazeHead: 0.5,
    alert: 0.52,
    alertHead: -0.3,
    nod: 0.035,
  },
  pronghorn: {
    tall: 0.89,
    walk: 1.05,
    stride: 0.95,
    duty: 0.63,
    lift: 0.08,
    knee: 1.1,
    hock: 0.7,
    graze: -1.3,
    grazeHead: 0.5,
    alert: 0.55,
    alertHead: -0.32,
    nod: 0.03,
  },
  bighorn: {
    tall: 1.0,
    walk: 0.95,
    stride: 0.9,
    duty: 0.65,
    lift: 0.07,
    knee: 1.0,
    hock: 0.65,
    graze: -1.3,
    grazeHead: 0.5,
    alert: 0.42,
    alertHead: -0.22,
    nod: 0.03,
  },
};
