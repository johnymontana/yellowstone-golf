/**
 * The camera. One goal per mode, reached by a critically damped spring; cuts when asked, or always
 * with reduced motion. Whatever a mode wants, `constrain` keeps the lens above the ground and out of
 * the trees.
 */
import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';
import { along, heading } from '../course/hole.ts';
import type { XZ } from '../course/types.ts';
import type { ShotResult, V3 } from '../physics/types.ts';
import { glideOver, isLong, type Glide } from './glide.ts';
import { clamp, lerp, smooth } from './random.ts';
import { Room } from './room.ts';
import {
  DEG,
  TURN,
  drawNear,
  fromRest,
  glance,
  lean,
  lookOver,
  offLine,
  opening,
  parting,
  sightOf,
  turnAway,
  wayIn,
  type Pose,
  type Sight,
  type Stance,
} from './sight.ts';

export type CameraMode =
  'vista' | 'sight' | 'flyover' | 'address' | 'putt' | 'flight' | 'cup' | 'parting' | 'free';

/** Lowest the lens may sit above the ground, metres. */
export const CLEAR = 0.5;
/** Most the lens rises over the player to look past the edge of a tee, and how far it moves back for each metre. */
const CRANE = 7;
const BACK = 0.5;
/** Metres that the way of the fly-over may hang through between two of its points. */
const SAG = 3;
/** Seconds the lens takes back to the ball when the player calls it, and at most and least for a turn of its own; degrees a second it turns. */
const CALLED = 0.5;
const TURNING = [1, 2.3] as const;
const PACE = 52;
/** Seconds the lens takes from the hole up to the view of green and sight. */
const PART = 6;

const goal = new THREE.Vector3();
const look = new THREE.Vector3();
const tmp = new THREE.Vector3();
const _v = new THREE.Vector3();

/** Critically damped follow with velocity, stable for any dt. */
class Spring3 {
  readonly x = new THREE.Vector3();
  private readonly v = new THREE.Vector3();

  snap(to: THREE.Vector3): void {
    this.x.copy(to);
    this.v.set(0, 0, 0);
  }

  step(to: THREE.Vector3, tau: number, dt: number): void {
    const w = 2 / tau;
    const k = 1 / (1 + w * dt + 0.48 * (w * dt) ** 2 + 0.235 * (w * dt) ** 3);
    for (const a of ['x', 'y', 'z'] as const) {
      const c = this.x[a] - to[a];
      const t = (this.v[a] + w * c) * dt;
      this.v[a] = (this.v[a] - w * t) * k;
      this.x[a] = to[a] + (c + t) * k;
    }
  }
}

/** What people come to see. */
const FAMOUS = /^(Grand Prismatic|Old Faithful|Morning Glory|Steamboat|Liberty Cap)/;

export class CameraRig {
  mode: CameraMode = 'vista';
  /** Reduced motion: cuts and still views instead of moves. */
  still = false;
  lefty = false;
  /** 0-1: how far back the club is; the lens leans in a little. */
  lean = 0;
  /** Free look around the ball. */
  readonly orbit = { yaw: 0, pitch: 0.32, dist: 9 };
  /** 0-1 share of the fly-over done. */
  progress = 1;
  readonly camera: THREE.PerspectiveCamera;
  private hole: Hole;
  private room: Room;
  private readonly pos = new Spring3();
  private readonly at = new Spring3();
  private fov = 46;
  private cutNext = true;
  private cutNow = true;
  private t = 0;
  private readonly ball = new THREE.Vector3();
  private readonly pin = new THREE.Vector3();
  private aim = 0;
  private shot: ShotResult | null = null;
  private shotT = 0;
  private landT = 0;
  /** Height of the flight above the straight way to its landing. */
  private apex = 0;
  /** Which side of the line the lens takes in flight, 1 right, and what share of the apex it climbs. */
  private side = 1;
  private tall = 0.85;
  private readonly from = new THREE.Vector3();
  private readonly fromLook = new THREE.Vector3();
  private readonly land = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private route: THREE.CatmullRomCurve3 | null = null;
  private routeLook: THREE.CatmullRomCurve3 | null = null;
  private routeTime = 8;
  /** The fly-over set out from the opening view, so it starts from rest. */
  private led = false;
  private lift = 0;
  /** How far trees and ground push the lens from where it would like to be. */
  private readonly aside = new THREE.Vector3();
  private wasLanded = false;
  /** Middle of the part of the screen no paper covers, 0 (top) to 1. The picture is composed around it. */
  middle = 0.5;
  /** The same from left to right. */
  across = 0.5;
  private sit = 0.5;
  private stand = 0.5;
  private scene: { h: number; dist: number; reach: number } | null = null;
  /** What people came to see here, and whether the ground lets the player see it from the ball. */
  private sight: Sight | null = null;
  private seen = false;
  /** Degrees the lens is turned from the line of play toward the sight. */
  private turn = 0;
  /** The view of `sight` or `parting`. */
  private pose: Pose | null = null;
  /** The view from which `parting` set out. */
  private left: Pose | null = null;
  /** The look over at the sight from the ball: where to, for how long, how far it has come, and whether it is on its way back. */
  private over: { pose: Pose; way: number; stay: number; u: number; back: number } | null = null;
  /** The way over a long drop, and the clock on it, which goes on when the ball is at rest. */
  private glide: Glide | null = null;
  private glideT = 0;

  constructor(camera: THREE.PerspectiveCamera, hole: Hole) {
    this.camera = camera;
    this.hole = hole;
    this.room = new Room(hole);
  }

  setHole(hole: Hole, pinIndex: number): void {
    this.hole = hole;
    this.room = new Room(hole);
    this.sight = sightOf(hole);
    const p = hole.json.pins[pinIndex] ?? hole.json.pins[0]!;
    this.pin.set(p[0], hole.ground.height(p[0], p[1]), p[1]);
    this.route = this.routeLook = null;
    this.scene = null;
    this.over = null;
    this.cut();
  }

  private get portrait(): boolean {
    return this.camera.aspect < 0.8;
  }

  /** Jump to the next goal instead of gliding there. */
  cut(): void {
    this.cutNext = true;
  }

  private ground(x: number, z: number): number {
    return this.room.ground(x, z);
  }

  /** A slow pass over the hole, for the title and the menus. */
  vista(): void {
    if (this.mode === 'vista') return;
    this.mode = 'vista';
    this.t = 0;
    this.cut();
  }

  /** The sight of the hole by itself, before the fly-over. False: this hole names none. */
  overture(): boolean {
    if (!this.sight) return false;
    this.pose = opening(this.hole, this.room, this.sight, this.portrait);
    this.mode = 'sight';
    this.t = 0;
    this.progress = 0;
    this.cut();
    return true;
  }

  /** The opening view goes over into the fly-over by itself. */
  get leads(): boolean {
    return this.mode === 'sight' && !this.still && !!this.hole.json.sight?.way;
  }

  /** The ball is in the hole: up and back, until the green has the sight of the hole behind it. */
  farewell(): void {
    const s = this.behindGreen();
    if (!s) return;
    const pin: V3 = [this.pin.x, this.pin.y, this.pin.z];
    this.pose = parting(this.room, pin, s, this.camera.aspect, this.lodge(pin, s));
    this.left = { eye: this.camera.position.toArray(), look: this.at.x.toArray(), fov: this.camera.fov };
    this.mode = 'parting';
    this.t = 0;
    // Whoever picked up far away is not carried across the hole, and a card opened again finds the lens there.
    if (!this.still && !this.cutNext && this.camera.position.distanceTo(this.pin) < 60) return;
    this.t = PART;
    this.cut();
  }

  /** Along the line of play from above the tee to the green, always looking well ahead. */
  flyover(tee: V3): number {
    const pts: XZ[] = [[tee[0], tee[2]], ...this.hole.json.path];
    const end = pts[pts.length - 1]!;
    // The path ends in the middle of the green. To go there first and to the flag then would turn the lens about.
    if (pts.length > 1 && Math.hypot(end[0] - this.pin.x, end[1] - this.pin.z) < 40) pts.pop();
    pts.push([this.pin.x, this.pin.z]);
    const legs = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i]![0], p[1] - pts[i]![1]));
    const len = legs.reduce((n, l) => n + l, 0);
    /** Point this far along the hole; straight on before the tee and past the flag. */
    const at = (s: number): XZ => {
      let i = 0;
      while (i < legs.length - 1 && s > legs[i]!) s -= legs[i++]!;
      const k = s / Math.max(1, legs[i]!);
      return [lerp(pts[i]![0], pts[i + 1]![0], k), lerp(pts[i]![1], pts[i + 1]![1], k)];
    };
    const high = clamp(len * 0.1, 16, 34);
    const cam: THREE.Vector3[] = [];
    const eye: THREE.Vector3[] = [];
    const stop = Math.max(20, len - 78);
    // A way that leads from the opening view into the hole joins the line of play beside its last point.
    const way = this.leads ? this.hole.json.sight!.way : undefined;
    const last = way?.at(-1);
    let start = -36;
    if (last) {
      const off = (s: number) => Math.hypot(at(s)[0] - last[0], at(s)[1] - last[1]);
      for (let s = start; s < stop - 80; s += 5) if (off(s) < off(start)) start = s;
      start += 50;
    }
    const n = Math.max(2, Math.round((stop - start) / 75));
    for (let k = 0; k <= n; k++) {
      const u = k / n;
      const s = lerp(start, stop, u);
      const c = at(s);
      const e = at(Math.min(len + 10, s + high * 4.2));
      // Off a bluff the lens glides down instead of dropping with the ground.
      const glide = lerp(this.ground(tee[0], tee[2]) + 9, this.pin.y + 15, u);
      cam.push(
        new THREE.Vector3(
          c[0],
          Math.max(this.ground(...c) + lerp(9, high, Math.sin(u * Math.PI)), glide),
          c[1],
        ),
      );
      eye.push(new THREE.Vector3(e[0], this.ground(...e) + 2, e[1]));
    }
    // Come round the green so that its shape reads, and end with the sight of the hole behind it.
    const h1 = heading(pts[pts.length - 2]!, pts[pts.length - 1]!);
    const falls = this.sight ? undefined : this.hole.json.falls?.[0]?.top;
    const sight: XZ | null = falls ? [falls[0], falls[1]] : this.subject();
    const to = sight ? ((heading([this.pin.x, this.pin.z], sight) - h1 + 540) % 360) - 180 : 180;
    const round = Math.abs(to) < 110 ? clamp(to, -80, 80) : -58;
    for (const [part, r, up] of [
      [0.45, 50, 14],
      [1, 40, 9],
    ] as const) {
      const d = along(h1 + round * part);
      const c: XZ = [this.pin.x - d[0] * r, this.pin.z - d[1] * r];
      cam.push(new THREE.Vector3(c[0], Math.max(this.ground(...c), this.pin.y - 2) + up, c[1]));
      // A tall sight is met half way: the flag stays in the lower part of the picture.
      const [y, half] = [cam[cam.length - 1]!.y, this.portrait ? 31 : 24];
      const s = this.sight && this.behindGreen();
      const high = s
        ? Math.atan2(s.top - y, Math.hypot(s.at[0] - c[0], s.at[2] - c[1])) / DEG + 2 - half * 0.85
        : -90;
      const low = Math.atan2(this.pin.y - y, r) / DEG;
      const to = Math.max(this.pin.y + 2.5, y + Math.tan(Math.min(high, low + half * 0.55) * DEG) * (r + 6));
      eye.push(new THREE.Vector3(this.pin.x + d[0] * 6, to, this.pin.z + d[1] * 6));
    }
    for (const p of cam) p.y = Math.max(p.y, this.canopyTop(p.x, p.z, 6) + 6);
    // Where a shoulder of the land hides the flag, the lens comes in higher. Between two points its way sags a little.
    const flag = { x: this.pin.x, y: this.pin.y + 1, z: this.pin.z };
    for (const p of cam.slice(Math.floor(cam.length / 2)))
      for (let up = 0; up < 24 && this.room.between({ ...p, y: p.y - SAG }, flag) === 3; up += 2) p.y += 2;
    let led = 0;
    this.led = !!way;
    if (way) {
      const on = wayIn(
        this.pose!,
        way,
        cam.map((p) => p.toArray()),
      );
      const vec = (p: V3) => new THREE.Vector3(...p);
      cam.unshift(...on.cam.map(vec));
      eye.unshift(...on.eye.map(vec));
      led = on.cam.reduce((m, p, i) => m + vec(p).distanceTo(cam[i + 1]!), 0) - start;
    }
    this.route = new THREE.CatmullRomCurve3(cam, false, 'centripetal');
    this.routeLook = new THREE.CatmullRomCurve3(eye, false, 'centripetal');
    this.routeTime = this.still ? 3.2 : clamp(5.5 + len / 110, 6.5, 10) + led / 60;
    this.mode = 'flyover';
    this.t = 0;
    this.progress = 0;
    if (!way) this.cut();
    return this.routeTime;
  }

  /** Behind the ball, looking down the line. */
  address(ball: V3, aimDeg: number, putt: boolean): void {
    const next: CameraMode = putt ? 'putt' : 'address';
    if (this.sight && (this.mode !== next || this.ball.distanceTo(tmp.set(...ball)) > 0.5)) {
      const eye = tmp.set(ball[0], ball[1] + 2.2, ball[2]);
      this.seen = this.room.between(eye, { x: this.sight.at[0], y: this.sight.top, z: this.sight.at[2] }) < 3;
    }
    this.ball.set(...ball);
    this.aim = aimDeg;
    if (this.mode !== next && this.still) this.cut();
    this.mode = next;
    this.shot = null;
  }

  /** The fall that is the sight of this hole. */
  private get fall(): Sight | null {
    const s = this.sight;
    return s && s.top > s.low && !s.vent ? s : null;
  }

  /** The geyser that is the sight of this hole. */
  get vent(): string | null {
    return this.sight?.vent ?? null;
  }

  /** Where the ball stands in the picture: 0 at the left edge and 1 at the right, 0 at the top and 1 at the bottom. */
  get ballAt(): XZ {
    this.camera.updateMatrixWorld();
    const { x, y } = _v.copy(this.ball).project(this.camera);
    return [(x + 1) / 2, (1 - y) / 2];
  }

  /** The lens looks over at the sight, or is on its way there or back. */
  get away(): boolean {
    return this.over !== null;
  }

  /** The whole sight stands in the picture of the player at the ball, and nothing before it. */
  get shown(): boolean {
    const s = this.sight;
    if (!s) return false;
    const [t, c] = [Math.tan((this.camera.fov * DEG) / 2), this.camera.position];
    const free = this.room.between(c, { x: s.at[0], y: (s.top + s.low) / 2, z: s.at[2] }) < 3;
    this.camera.updateMatrixWorld();
    return (
      free &&
      [s.top, s.low].every((y) => {
        const p = _v.set(s.at[0], y, s.at[2]).project(this.camera);
        // A tall jet is worth nothing at the very edge, and as wide as a fifth of its height.
        const wide = (s.top - s.low) / 5 / c.distanceTo(tmp.set(...s.at)) / t / this.camera.aspect;
        return p.z < 1 && Math.abs(p.x) + wide < 0.9 && p.y < 0.9 && p.y > -0.9;
      })
    );
  }

  /** A famous pool beside the green that is not the sight of the hole itself: what there is to look over at from the green. */
  get pool(): boolean {
    const [s, p] = [this.sight, this.behindGreen()];
    return !!s && !!p?.pool && Math.hypot(p.at[0] - s.at[0], p.at[2] - s.at[2]) > 20;
  }

  /**
   * Look over at the sight for `stay` seconds, and back to the ball. False: nothing of it is seen from here, or it is too
   * far round and too far off for a look that nobody asked for. An eruption is worth every turn.
   */
  lookOver(stay: number, eruption = false): boolean {
    const sight = this.mode === 'putt' && !eruption && this.pool ? this.behindGreen() : this.sight;
    if (!sight || (this.mode !== 'address' && this.mode !== 'putt')) return false;
    const from: Pose = { eye: this.pos.x.toArray(), look: this.at.x.toArray(), fov: this.camera.fov };
    const { x, y, z } = this.ball;
    const pose = lookOver(this.room, from, sight, this.camera.aspect, {
      ball: [x, y, z],
      aimDeg: this.aim,
      side: this.lefty ? 1 : -1,
    });
    if (!pose) return false;
    const yaw = (p: Pose) => Math.atan2(p.look[0] - p.eye[0], p.look[2] - p.eye[2]);
    const turn = Math.abs(Math.atan2(Math.sin(yaw(pose) - yaw(from)), Math.cos(yaw(pose) - yaw(from)))) / DEG;
    const far = Math.hypot(sight.at[0] - x, sight.at[2] - z);
    const up = Math.abs(pose.eye[1] - from.eye[1]);
    if (!eruption && (turn > 110 || (this.mode === 'putt' && far > 400))) return false;
    this.over = { pose, stay, way: clamp(Math.max(turn / PACE, up / 6), ...TURNING), u: 0, back: 0 };
    if (this.still) this.cut();
    return true;
  }

  /** Back to the ball at once: the player has touched something. */
  lookBack(): void {
    const o = this.over;
    if (!o || o.back) return;
    if (this.still) this.cut();
    o.back = CALLED;
  }

  /** The step of the look over, laid over the goal of the lens at the ball. */
  private lookAside(dt: number): void {
    const o = this.over!;
    if (o.back) o.u -= dt / o.back;
    else if (o.u < 1) o.u = Math.min(1, o.u + dt / o.way);
    else if ((o.stay -= dt) <= 0) {
      if (this.still) this.cut();
      o.back = o.way;
    }
    if (o.u <= 0 || (this.still && o.back)) {
      this.over = null;
      return;
    }
    const from: Pose = { eye: goal.toArray(), look: look.toArray(), fov: this.fov };
    this.take(turnAway(from, o.pose, this.still ? 1 : o.u));
  }

  /** Follow a shot that has just been struck. */
  follow(r: ShotResult, aimDeg: number, putt: boolean): void {
    this.over = null;
    this.shot = r;
    this.shotT = 0;
    this.aim = aimDeg;
    const first = r.events.find((e) => e.kind !== 'canopy' && e.kind !== 'trunk');
    this.landT = first ? first.t : r.duration;
    const far = Math.hypot(r.end[0] - r.start[0], r.end[2] - r.start[2]);
    this.dir.set(r.end[0] - r.start[0], 0, r.end[2] - r.start[2]);
    if (far < 0.5) this.dir.set(...along(aimDeg), 0).set(this.dir.x, 0, this.dir.y);
    this.dir.normalize();
    this.land.set(...(first?.at ?? r.end));
    this.apex = 0;
    for (let o = 0; o < r.track.length; o += 24) {
      const u = r.track[o]! / Math.max(this.landT, 0.1);
      if (u < 1) this.apex = Math.max(this.apex, r.track[o + 2]! - lerp(r.start[1], this.land.y, u));
    }
    this.glide = null;
    if (!putt && !this.still && isLong(r.start, first?.at ?? r.end, this.landT)) {
      const land: V3 = [this.land.x, this.land.y, this.land.z];
      this.glide = glideOver(r, land, this.landT, this.apex, this.lefty, this.room);
    } else if (!putt) this.stance(r.track);
    this.glideT = 0;
    this.from.copy(this.pos.x);
    this.fromLook.copy(this.at.x);
    this.mode = putt ? 'cup' : 'flight';
  }

  /** The playback clock of the shot, so slow motion slows the camera too. */
  setShotTime(t: number): void {
    this.shotT = t;
  }

  free(ball: V3, aimDeg: number): void {
    this.ball.set(...ball);
    this.orbit.yaw = aimDeg;
    this.orbit.pitch = 0.32;
    this.orbit.dist = 9;
    this.mode = 'free';
    if (this.still) this.cut();
  }

  private canopyTop(x: number, z: number, r: number): number {
    return this.room.canopyTop(x, z, r);
  }

  /** Keep the lens off the ground and out of trunks and crowns. */
  constrain(p: THREE.Vector3, clear = CLEAR): THREE.Vector3 {
    const h = this.hole.json.size / 2 - 4;
    p.x = clamp(p.x, -h, h);
    p.z = clamp(p.z, -h, h);
    const T = this.hole.trees;
    for (let pass = 0; pass < 3; pass++) {
      let hit = -1;
      let deep = 0;
      T.near(p.x, p.z, 5, (i) => {
        const g = this.ground(T.x[i]!, T.z[i]!);
        const up = (p.y - g) / T.height[i]!;
        if (up > 1.05) return;
        // Crowns taper to the top; under the first branches only the trunk is in the way. No step between the two, or a lens
        // that rises beside a tree would hop aside.
        const crown = lerp(0.45, T.radius[i]! * (1.15 - up * 0.8), smooth(0.1, 0.26, up));
        const d = crown + 0.35 - Math.hypot(T.x[i]! - p.x, T.z[i]! - p.z);
        if (d > deep) {
          deep = d;
          hit = i;
        }
      });
      if (hit < 0) break;
      const dx = p.x - T.x[hit]!;
      const dz = p.z - T.z[hit]!;
      const len = Math.hypot(dx, dz) || 1;
      p.x += ((dx || 1) / len) * (deep + 0.05);
      p.z += (dz / len) * (deep + 0.05);
    }
    const g = Math.max(
      this.ground(p.x, p.z),
      this.ground(p.x + 0.4, p.z),
      this.ground(p.x - 0.4, p.z),
      this.ground(p.x, p.z + 0.4),
      this.ground(p.x, p.z - 0.4),
    );
    p.y = Math.max(p.y, g + clear);
    return p;
  }

  /** Behind the ball: distance, height, and where on the screen the ball sits (share from the bottom). */
  private behind(dist: number, up: number, side: number, fov: number, sit: number): void {
    const d = along(this.aim);
    const s = (this.lefty ? -1 : 1) * side;
    dist *= 1 - 0.04 * this.lean;
    goal.set(this.ball.x - d[0] * dist - d[1] * s, this.ball.y + up, this.ball.z - d[1] * dist + d[0] * s);
    this.constrain(goal, Math.min(0.9, up * 0.7));
    this.fov = fov;
    // Pitch the lens so that the ball lands on its line of the screen.
    const flat = Math.hypot(goal.x - this.ball.x, goal.z - this.ball.z);
    const down = Math.atan2(goal.y - this.ball.y, flat);
    const pitch = Math.atan((1 - 2 * sit) * Math.tan((fov * DEG) / 2)) - down;
    look.set(goal.x + d[0] * 30, goal.y + Math.tan(pitch) * 30, goal.z + d[1] * 30);
  }

  /**
   * How much higher the eye must be, over a lens `dist` back and `up` above the ball, for a free line to a point `y` high,
   * past ground up to `reach` metres away. Rising moves the lens back too, and that is part of the sum. Infinity: never.
   */
  private rise(to: XZ, y: number, reach: number, dist: number, up: number, clear: number): number {
    const far = Math.hypot(to[0] - this.ball.x, to[1] - this.ball.z);
    const [dx, dz] = [(to[0] - this.ball.x) / far, (to[1] - this.ball.z) / far];
    const goalY = y - this.ball.y;
    let most = 0;
    for (let s = 1; s < Math.min(reach, far - 6); s++) {
      const g = this.ground(this.ball.x + dx * s, this.ball.z + dz * s) - this.ball.y + clear;
      const need = g * (dist + far) - up * (far - s) - goalY * (dist + s);
      if (need <= 0) continue;
      const gain = far - s - BACK * (g - goalY);
      if (gain <= 0) return Infinity;
      most = Math.max(most, need / gain);
    }
    return most;
  }

  /** The same for the ground ahead, past the edge of the tee, and for the flag if it is in the picture; 0 where both are in view, or never will be. */
  private crane(dist: number, up: number): number {
    const d = along(this.aim);
    const [px, pz] = [this.pin.x - this.ball.x, this.pin.z - this.ball.z];
    const flag = Math.hypot(px, pz);
    if (flag < 60) return 0;
    const far = Math.min(240, flag);
    const see = (to: XZ, y: number, reach: number) => {
      const least = this.rise(to, y, reach, dist, up, 0.2);
      if (least <= 0) return 0;
      // Well clear of the edge, but without a jump where the edge only just begins to matter.
      const c = Math.min(this.rise(to, y, reach, dist, up, 0.7), least * 4, CRANE);
      // From too high the player at the foot of the picture and the goal at the head of it no longer fit into one.
      const back = dist + c * BACK;
      const span =
        Math.atan2(up + c, back) -
        Math.atan2(up + c + this.ball.y - y, back + Math.hypot(to[0] - this.ball.x, to[1] - this.ball.z));
      return least > c || span > 27 * DEG ? 0 : c;
    };
    const ahead: XZ = [this.ball.x + d[0] * far, this.ball.z + d[1] * far];
    const wide = Math.atan(Math.tan((this.fov * DEG) / 2) * this.camera.aspect);
    const off = Math.abs(Math.atan2(px * -d[1] + pz * d[0], px * d[0] + pz * d[1]));
    return Math.max(
      see(ahead, this.ground(...ahead) + 0.5, Math.min(70, far * 0.6)),
      see([this.pin.x, this.pin.z], this.pin.y + 1.9, Infinity) * smooth(wide, wide * 0.8, off),
      this.deep ? see([this.deep.at[0], this.deep.at[2]], this.deep.at[1], 40) : 0,
    );
  }

  /**
   * A sight in the depth, for which the design asks a longer turn of the lens: from the height of the eyes the edge of the
   * tee would hide it on an upright phone.
   */
  private get deep(): Sight | null {
    const s = this.portrait && this.seen && (this.hole.json.sight?.turn ?? 0) > TURN ? this.sight : null;
    if (!s || s.top > this.ball.y || this.mode === 'putt') return null;
    const off = offLine([this.ball.x, this.ball.y, this.ball.z], s.at, this.aim);
    return Math.abs(off) < 26 ? s : null;
  }

  /** `behind`, with the sight of the hole in the picture where it can be. */
  private toward(dist: number, up: number, side: number, fov: number, sit: number): void {
    let s: Stance = { dist, up, fov, sit };
    this.turn = 0;
    if (this.sight && this.seen) {
      const { x, y, z } = this.ball;
      const most = this.hole.json.sight!.turn;
      const g = glance([x, y, z], this.aim, this.sight, this.camera.aspect, this.lefty ? 1 : -1, s, most);
      s = g;
      this.turn = g.turn;
    }
    this.behind(s.dist, s.up, side, s.fov, s.sit);
  }

  private aimAddress(): void {
    if (this.portrait) {
      // Beside the player's line of sight: his head is as high as the lens and must stand clear of the target.
      const c = this.crane(4.8, 1.8);
      this.toward(4.8 + c * BACK, 1.8 + c, 0, 56, 0.34 - c * 0.022);
      return;
    }
    const wide = this.camera.aspect > 1.9;
    const c = this.crane(wide ? 5 : 5.4, wide ? 1.8 : 1.9);
    if (wide) this.toward(5 + c * BACK, 1.8 + c, 0.1, 40 + c * 1.5, 0.22);
    else this.toward(5.4 + c * BACK, 1.9 + c, 0.1, 42 + c * 1.5, 0.2);
  }

  private aimPutt(): void {
    const d = Math.hypot(this.pin.x - this.ball.x, this.pin.z - this.ball.z);
    const up = clamp(0.95 + d * 0.05, 1, 1.9);
    // The hole must not stand behind the player's head or hands.
    // On a phone the cap stays below the numbers in the corner.
    if (this.portrait) this.toward(3.2 + d * 0.06, up, lerp(-0.02, 0.08, smooth(2, 6, d)), 56, 0.29);
    else this.toward(3 + d * 0.08, up, 0.1, 40, 0.24);
    this.lookUp(this.portrait ? -0.5 : -0.72);
  }

  /**
   * From a slope above the green the lens looks steeply down at the ball, and the hole stands at the upper rim or beyond it.
   * Tilt it up until the hole is in the upper third, with the flag and what lies behind; the ball goes down to `low` at most
   * (-1 is the lower rim), and what is still missing comes from a wider lens.
   */
  private lookUp(low: number): void {
    const HIGH = 0.5;
    const d = along(this.aim);
    const angle = (p: THREE.Vector3) =>
      Math.atan2(p.y - goal.y, (p.x - goal.x) * d[0] + (p.z - goal.z) * d[1]);
    const ball = angle(this.ball);
    const hole = angle(this.pin);
    const at = (y: number) => Math.atan(y * Math.tan((this.fov * DEG) / 2));
    const pitch = Math.atan2(look.y - goal.y, 30);
    if (hole <= pitch + at(HIGH) || hole > 0.5) return;
    while (this.fov < 60 && hole - at(HIGH) > ball - at(low)) this.fov += 1;
    look.y = goal.y + Math.tan(Math.max(pitch, Math.min(hole - at(HIGH), ball - at(low)))) * 30;
  }

  /** What the picture of the green has behind it: a famous pool right beside it, or else the sight of the hole. */
  private behindGreen(): Sight | null {
    const pool =
      this.sight &&
      this.hole.json.springs.find(
        (s) => s.name && FAMOUS.test(s.name) && Math.hypot(s.at[0] - this.pin.x, s.at[1] - this.pin.z) < 90,
      );
    return pool ? { at: [pool.at[0], pool.y, pool.at[1]], low: pool.y, top: pool.y, pool: true } : this.sight;
  }

  /** An inn that stands near the sight, seen from the green: the last picture of the hole has both. */
  private lodge(pin: V3, s: Sight): Sight | null {
    const inn = this.hole.json.buildings.find((b) => /\bInn$/.test(b.name ?? ''));
    if (!inn) return null;
    const mid = (i: 0 | 1) => inn.poly.reduce((n, p) => n + p[i], 0) / inn.poly.length;
    const at: V3 = [mid(0), 0, mid(1)];
    at[1] = this.ground(at[0], at[2]);
    const turn = Math.abs(offLine(pin, at, heading([pin[0], pin[2]], [s.at[0], s.at[2]])));
    const near = Math.hypot(at[0] - pin[0], at[2] - pin[2]) < 600;
    return near && turn < 40 ? { at, low: at[1], top: at[1] + (inn.height ?? 8) } : null;
  }

  /** What a picture of this hole should have behind the green: the falls, the largest spring, a geyser. */
  private subject(): XZ | null {
    const j = this.hole.json;
    const named = this.behindGreen();
    if (named) return [named.at[0], named.at[2]];
    const near = (p: XZ) => {
      const d = Math.hypot(p[0] - this.pin.x, p[1] - this.pin.z);
      return d > 25 && d < 420;
    };
    const falls = j.falls?.map((f): XZ => [f.top[0], f.top[1]]).find(near);
    if (falls) return falls;
    const known = [...j.springs, ...(j.geysers ?? [])].find(
      (s) => s.name && FAMOUS.test(s.name) && near(s.at),
    );
    if (known) return known.at;
    const area = (q: XZ[]) =>
      Math.abs(
        q.reduce((n, p, i) => n + p[0] * q[(i + 1) % q.length]![1] - p[1] * q[(i + 1) % q.length]![0], 0),
      ) / 2;
    const pools = j.springs.filter((s) => s.poly && near(s.at)).sort((a, b) => area(b.poly!) - area(a.poly!));
    if (pools[0] && area(pools[0].poly!) > 250) return pools[0].at;
    return j.geysers?.find((g) => near(g.at))?.at ?? pools[0]?.at ?? null;
  }

  private aimVista(): void {
    if (!this.scene) {
      const tee = Object.values(this.hole.json.tees)[0]!.at;
      const to = this.subject();
      const play = heading(tee, [this.pin.x, this.pin.z]);
      const h = to ? heading([this.pin.x, this.pin.z], to) : play;
      const dist = to ? 78 : Math.min(120, Math.hypot(this.pin.x - tee[0], this.pin.z - tee[1]) * 0.42);
      // Past the green, but no farther than the eye can hold both.
      const reach = to ? Math.min(70, Math.hypot(to[0] - this.pin.x, to[1] - this.pin.z) * 0.6) : 30;
      this.scene = { h, dist, reach };
    }
    const { h, dist, reach } = this.scene;
    const d = along(h + (this.still ? 0 : Math.sin(this.t * 0.021) * 17));
    goal.set(this.pin.x - d[0] * dist, 0, this.pin.z - d[1] * dist);
    goal.y = Math.max(
      this.ground(goal.x, goal.z) + 13,
      this.pin.y + 19,
      this.canopyTop(goal.x, goal.z, 5) + 4,
    );
    const a = along(h);
    look.set(this.pin.x + a[0] * reach, this.pin.y + (this.portrait ? 4 : 1), this.pin.z + a[1] * reach);
    this.fov = this.portrait ? 74 : 46;
  }

  /**
   * Where the lens stands while the ball is in the air. It hangs back while the ball draws its arc, then catches up; and it
   * keeps beside the line and above it, because from straight behind the path is a pole.
   */
  private beside(t: number, out: THREE.Vector3): THREE.Vector3 {
    const from = this.shot!.start;
    const far = Math.hypot(this.land.x - from[0], this.land.z - from[2]);
    const near = clamp(far * 0.09, 5, 13);
    const u = t / Math.max(this.landT, 0.1);
    const q = smooth(0.1, 1.12, u);
    const s = lerp(-5, far - near, q);
    const off = this.side * near * lerp(0.28, 1.6, smooth(0, 0.45, u) * smooth(1, 0.6, q));
    const up = this.apex * this.tall * smooth(0, 0.5, u) * smooth(1.05, 0.55, q);
    const x = from[0] + this.dir.x * s - this.dir.z * off;
    const z = from[2] + this.dir.z * s + this.dir.x * off;
    return out.set(
      x,
      Math.max(
        lerp(from[1] + 1.8, this.land.y + clamp(near * 0.42, 2.2, 5.5), q) + up,
        this.ground(x, z) + 1.5,
      ),
      z,
    );
  }

  /** The side and the height from which the ball is hidden least on its way. */
  private stance(track: Float32Array): void {
    let least = Infinity;
    for (const [side, tall] of [
      [1, 0.85],
      [-1, 0.85],
      [1, 1.6],
      [-1, 1.6],
    ] as const) {
      const was = [this.side, this.tall] as const;
      this.side = this.lefty ? -side : side;
      this.tall = tall;
      let hidden = 0;
      for (let k = 1; k <= 10; k++) {
        const t = (this.landT * k) / 10;
        const o = Math.min(track.length / 4 - 1, Math.round(t * 120)) * 4;
        hidden += this.room.between(
          this.constrain(this.beside(t, goal)),
          tmp.set(track[o + 1]!, track[o + 2]!, track[o + 3]!),
        );
      }
      if (hidden < least) least = hidden;
      else [this.side, this.tall] = was;
      if (!least) return;
    }
  }

  /** The ball is about to come down. */
  private get landed(): boolean {
    return this.shotT > this.landT - 0.6;
  }

  private aimFlight(): void {
    const r = this.shot!;
    const n = r.track.length / 4;
    const i = Math.min(n - 1, Math.max(0, Math.round(this.shotT * 120)));
    const b = tmp.set(r.track[i * 4 + 1]!, r.track[i * 4 + 2]!, r.track[i * 4 + 3]!);
    if (this.glide) {
      this.take(this.glide.view(this.glideT, [b.x, b.y, b.z], this.portrait));
      this.leave(b);
      return;
    }
    const far = Math.hypot(this.land.x - r.start[0], this.land.z - r.start[2]);
    const lead = Math.min(0.9, this.landT * 0.35);
    // With reduced motion there are two places and nothing between them.
    const down = this.still ? +this.landed : smooth(this.landT - lead - 0.5, this.landT + 0.15, this.shotT);
    const [ex, ez] = this.still ? [r.end[0], r.end[2]] : [b.x, b.z];
    this.beside(this.shotT, goal);
    const near = clamp(far * 0.09, 5, 13);
    const side = this.side;
    look.copy(b).lerp(this.land, 0.3);
    if (down > 0) {
      // Near the landing: beside the line, high enough to see the roll and the flag.
      const px = ex * down + this.land.x * (1 - down);
      const pz = ez * down + this.land.z * (1 - down);
      const lx = px - this.dir.x * near - this.dir.z * near * 0.28 * side;
      const lz = pz - this.dir.z * near + this.dir.x * near * 0.28 * side;
      goal.lerp(
        _v.set(lx, Math.max(this.ground(lx, lz), this.ground(px, pz)) + clamp(near * 0.42, 2.2, 5.5), lz),
        down,
      );
      look.lerp(b, down);
    }
    this.fov = lerp(this.portrait ? 60 : 46, this.portrait ? 54 : 40, down);
    // `hold` sees to it that the ball stays in the picture all the same.
    if (this.fall)
      look.fromArray(lean(goal.toArray(), look.toArray(), this.fov, this.camera.aspect, this.fall));
    const k = this.leave(b);
    const top = this.canopyTop(goal.x, goal.z, 2.5);
    this.lift += ((top > goal.y ? top + 2 - goal.y : 0) - this.lift) * (this.still ? 1 : 0.08);
    goal.y += this.lift * k;
  }

  /** Leave the player's eye at the ball for a moment after the strike. Answers how far the lens has gone. */
  private leave(b: THREE.Vector3): number {
    const k = smooth(0.28, this.glide ? 1.8 : 1.1, this.shotT);
    goal.lerpVectors(this.from, goal, k);
    look.lerpVectors(_v.copy(b).lerp(this.fromLook, 0.35), look, smooth(0.1, 0.8, this.shotT));
    return k;
  }

  /** Turn and tilt `at` as much as it takes to keep the flying ball well inside the picture. */
  private hold(at: THREE.Vector3): void {
    const t = this.shot!.track;
    const o = Math.min(t.length / 4 - 1, Math.max(0, Math.round(this.shotT * 120))) * 4;
    const p = this.camera.position;
    const [bx, bz] = [t[o + 1]! - p.x, t[o + 3]! - p.z];
    const flat = Math.hypot(at.x - p.x, at.z - p.z) || 1;
    const half = Math.tan((this.camera.fov * DEG) / 2);
    const yaw = Math.atan2(at.x - p.x, at.z - p.z);
    const off = Math.atan2(bx * Math.cos(yaw) - bz * Math.sin(yaw), bx * Math.sin(yaw) + bz * Math.cos(yaw));
    const wide = Math.atan(half * this.camera.aspect) * 0.55;
    const to = yaw + off - clamp(off, -wide, wide);
    const pitch = Math.atan2(at.y - p.y, flat);
    const ball = Math.atan2(t[o + 2]! - p.y, Math.hypot(bx, bz) || 1);
    const room = this.camera.fov * DEG * (this.glide ? 0.36 : 0.24);
    const want = clamp(clamp(pitch, ball - room, ball + room), -1.45, 1.45);
    if (to !== yaw || want !== pitch)
      at.set(p.x + Math.sin(to) * flat, p.y + Math.tan(want) * flat, p.z + Math.cos(to) * flat);
  }

  /** Behind a putt; closes in on the hole when the ball gets there. */
  private aimCup(): void {
    const r = this.shot!;
    const n = r.track.length / 4;
    const i = Math.min(n - 1, Math.max(0, Math.round(this.shotT * 120)));
    const b = tmp.set(r.track[i * 4 + 1]!, r.track[i * 4 + 2]!, r.track[i * 4 + 3]!);
    const total = Math.hypot(this.pin.x - r.start[0], this.pin.z - r.start[2]);
    const gone = Math.hypot(b.x - r.start[0], b.z - r.start[2]);
    const k = smooth(0.15, 0.95, gone / Math.max(total, 0.1));
    // From the player's eye to a low view beside the hole.
    const s = this.lefty ? -1 : 1;
    // After a short putt the player stands beside the hole, and from close by is a pair of legs: back off to the whole figure.
    const near = total < 1.8;
    const back = near ? 4.2 + total : 1.9;
    const side = (near ? 3 : 1.1) * s;
    const c = _v.set(
      this.pin.x - this.dir.x * back - this.dir.z * side,
      0,
      this.pin.z - this.dir.z * back + this.dir.x * side,
    );
    c.y = this.ground(c.x, c.z) + (near ? 1.2 : 0.95);
    goal.lerpVectors(this.from, c, k);
    look.copy(b).lerp(this.pin, 0.35 + 0.35 * k);
    look.y += near ? 0.08 + 0.5 * k : 0.08;
    // An upright phone is narrow: between the hole and the player.
    if (near && this.portrait) look.add(_v.set(this.dir.z, 0, -this.dir.x).multiplyScalar(0.8 * s * k));
    this.fov = this.portrait ? 52 : 38;
  }

  private aimFree(): void {
    const o = this.orbit;
    const d = along(o.yaw);
    const c = Math.cos(o.pitch) * o.dist;
    goal.set(this.ball.x - d[0] * c, this.ball.y + Math.sin(o.pitch) * o.dist + 0.6, this.ball.z - d[1] * c);
    look.copy(this.ball);
    look.y += 0.6;
    this.fov = this.portrait ? 58 : 46;
  }

  private take(p: Pose): void {
    goal.set(...p.eye);
    look.set(...p.look);
    this.fov = p.fov;
  }

  update(dt: number): void {
    this.t += dt;
    let tau = 0.35;
    this.turn = 0;
    if (this.mode === 'vista') this.aimVista();
    else if (this.mode === 'sight') {
      const hold = this.hole.json.sight!.hold ?? 3;
      this.progress = Math.min(1, this.t / hold);
      this.take(this.still ? this.pose! : drawNear(this.pose!, this.t / (hold + 0.6)));
      tau = 0.05;
    } else if (this.mode === 'parting') {
      this.take(turnAway(this.left!, this.pose!, this.t / PART));
      tau = 0.5;
    } else if (this.mode === 'flyover' && this.route) {
      this.progress = Math.min(1, this.t / this.routeTime);
      const u = this.still ? 0.18 : this.led ? fromRest(this.progress) : smooth(-0.1, 1.05, this.progress);
      // The same speed all the way, though the points of the route are not evenly spaced.
      const k = this.route.getUtoTmapping(clamp(u, 0, 1), 0);
      this.route.getPoint(k, goal);
      this.routeLook!.getPoint(k, look);
      this.fov = this.portrait ? 62 : 48;
      tau = 0.25;
    } else if (this.mode === 'address') this.aimAddress();
    else if (this.mode === 'putt') this.aimPutt();
    else if (this.mode === 'flight') {
      this.glideT = this.shotT < this.shot!.duration ? this.shotT : this.glideT + dt;
      this.aimFlight();
      tau = 0.3;
    } else if (this.mode === 'cup') {
      this.aimCup();
      tau = 0.4;
    } else if (this.mode === 'free') {
      this.aimFree();
      tau = 0.16;
    }
    if (this.still && this.mode === 'flight') {
      // A fixed tower at the tee, then one at the landing: two cuts and no travel.
      if (this.landed !== this.wasLanded) this.cut();
      this.wasLanded = this.landed;
      if (!this.landed) goal.copy(this.from);
    } else this.wasLanded = false;
    if (this.over && (this.mode === 'address' || this.mode === 'putt')) this.lookAside(dt);
    else this.over = null;

    // Aiming turns the lens at once; only its height and distance settle.
    this.constrain(goal, this.mode === 'putt' || this.mode === 'cup' ? 0.3 : CLEAR);
    if (this.cutNext) {
      this.pos.snap(goal);
      this.at.snap(look);
      this.camera.fov = this.fov;
      this.lift = 0;
      this.cutNext = false;
      this.cutNow = true;
    } else {
      this.pos.step(goal, tau, dt);
      this.at.step(look, tau * 0.8, dt);
      this.camera.fov += (this.fov - this.camera.fov) * (1 - Math.exp(-dt / 0.4));
    }
    // In flight the way past crowns is eased: from one tree to the next it would jerk.
    const ease = this.mode === 'flight' && !this.cutNow && !this.still ? 1 - Math.exp(-dt / 0.15) : 1;
    this.aside.lerp(this.constrain(tmp.copy(this.pos.x), 0.3).sub(this.pos.x), ease);
    const eye = this.camera.position.copy(this.pos.x).add(this.aside);
    eye.y = Math.max(eye.y, this.ground(eye.x, eye.z) + 0.3);
    const open =
      this.mode === 'vista' || this.mode === 'sight' || this.mode === 'cup' || this.mode === 'parting';
    // On a phone held sideways the controls lie along one side of the player.
    const line =
      this.camera.aspect > 1.9 && (this.mode === 'address' || this.mode === 'putt')
        ? this.lefty
          ? 0.36
          : 0.64
        : 0.5;
    const aside =
      (0.5 * Math.tan(this.turn * DEG)) / (Math.tan((this.camera.fov * DEG) / 2) * this.camera.aspect);
    const beside = this.over ? 0.5 : line - aside;
    const k = this.cutNow ? 1 : 1 - Math.exp(-dt / 0.35);
    this.sit += ((open ? this.middle : 0.5) - this.sit) * k;
    this.stand += ((open ? this.across : beside) - this.stand) * k;
    this.cutNow = false;
    if (Math.abs(this.sit - 0.5) > 0.002 || Math.abs(this.stand - 0.5) > 0.002) {
      // Turn the lens so that what it looks at stands in the middle of the free part.
      const p = this.camera.position;
      const t = Math.tan((this.camera.fov * DEG) / 2);
      const [dx, dz] = [this.at.x.x - p.x, this.at.x.z - p.z];
      const flat = Math.hypot(dx, dz) || 1;
      const pitch = Math.atan2(this.at.x.y - p.y, flat) - Math.atan((1 - 2 * this.sit) * t);
      const turn = Math.atan((1 - 2 * this.stand) * t * this.camera.aspect);
      const [c, s] = [Math.cos(turn), Math.sin(turn)];
      tmp.set(p.x + dx * c - dz * s, p.y + Math.tan(clamp(pitch, -1.4, 1.4)) * flat, p.z + dz * c + dx * s);
      if (this.mode === 'flight' && this.shot) this.hold(tmp);
      this.camera.lookAt(tmp);
    } else {
      tmp.copy(this.at.x);
      if (this.mode === 'flight' && this.shot) this.hold(tmp);
      this.camera.lookAt(tmp);
    }
    this.camera.updateProjectionMatrix();
  }

  /** Point on the ground under a screen position (normalised device coordinates), or null for the sky. */
  pick(nx: number, ny: number): XZ | null {
    tmp.set(nx, ny, 0.5).unproject(this.camera).sub(this.camera.position).normalize();
    const c = this.camera.position;
    const far = 900;
    const k = this.hole.ground.raycast(
      c.x,
      c.y,
      c.z,
      c.x + tmp.x * far,
      c.y + tmp.y * far,
      c.z + tmp.z * far,
      2,
    );
    return k < 0 ? null : [c.x + tmp.x * far * k, c.z + tmp.z * far * k];
  }
}
