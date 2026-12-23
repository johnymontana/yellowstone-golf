/**
 * The way of the lens over a long drop. It keeps the height of the tee and the horizon while the ball falls away below,
 * lets the land come up, and settles beside the ball when that has come down. Worked out whole at the strike, so that it
 * can rise in good time over whatever stands in its way.
 */
import type { ShotResult, V3 } from '../physics/types.ts';
import { clamp, lerp, smooth } from './random.ts';
import type { Room } from './room.ts';
import { DEG, type Pose } from './sight.ts';

/** Metres a ball must fall, and seconds it must fly, before the lens stays up. */
const DROP = 30;
const TIME = 6;
/** Seconds between two points of the way. */
const STEP = 0.1;
/** Seconds after the landing until the lens has come down, too. */
const LATE = 1.5;
/** Metres the lens stays above ground and crowns, and seconds before and after them in which it gives way. */
const OVER = 4;
const EASE = 1.4;

export const isLong = (from: V3, land: V3, landT: number): boolean =>
  from[1] - land[1] > DROP && landT > TIME;

export class Glide {
  private readonly x: number[] = [];
  private readonly y: number[] = [];
  private readonly z: number[] = [];
  private readonly land: V3;
  private readonly landT: number;

  /** `side`: 1 right of the line, -1 left. `wide`: how far out, 1 as a rule. */
  constructor(r: ShotResult, land: V3, landT: number, apex: number, side: number, wide: number, room: Room) {
    this.land = land;
    this.landT = landT;
    const [sx, sy, sz] = r.start;
    const far = Math.hypot(land[0] - sx, land[2] - sz) || 1;
    const [dx, dz] = [(land[0] - sx) / far, (land[2] - sz) / far];
    // Where it settles: far enough back to show the ground the ball lies on.
    const near = clamp(far * 0.08, 10, 24);
    const last = r.track.length / 4 - 1;
    // The ball loses most of its speed in the moment it lands. The lens takes a second for that.
    const ball = (t: number, k: 1 | 3) => {
      let sum = 0;
      for (const d of [-0.6, -0.3, 0, 0.3, 0.6])
        sum += r.track[clamp(Math.round((t + d) * 120), 0, last) * 4 + k]!;
      return sum / 5;
    };
    const end = 1 + LATE / landT;
    const lift: number[] = [];
    for (let t = 0; t < r.duration + LATE + STEP; t += STEP) {
      const u = t / landT;
      const [bx, bz] = [ball(t, 1), ball(t, 3)];
      const go = smooth(0.08, end, u);
      const s = lerp(-5, far - near, go);
      const off = side * wide * far * 0.075 * smooth(0, 0.5, u) * lerp(1, 0.35, go);
      // From the line of the flight to the ball as it rolls.
      const k = smooth(0.8, end, u);
      const x = lerp(sx + dx * s, bx - dx * near, k) - dz * off;
      const z = lerp(sz + dz * s, bz - dz * near, k) + dx * off;
      const high = sy + 1.8 + apex * 0.8 * smooth(0, 0.42, u);
      const y = lerp(high, land[1] + near * 0.5, smooth(0.5, end, u));
      this.x.push(x);
      this.y.push(y);
      this.z.push(z);
      // Over the tee it has trees beside it as the player has.
      lift.push(u < 0.12 ? 0 : Math.max(0, room.top(x, z) + OVER - y));
    }
    const n = Math.round(EASE / STEP);
    this.y = this.y.map((y, i) => {
      let up = 0;
      for (let j = -n; j <= n; j++)
        up = Math.max(up, (lift[i + j] ?? 0) * (0.5 + 0.5 * Math.cos((j / n) * Math.PI)));
      return y + up;
    });
  }

  /** Where the lens is `t` seconds after the strike. */
  at(t: number): V3 {
    const k = clamp(t / STEP, 0, this.x.length - 1.001);
    const i = Math.floor(k);
    const mix = (a: number[]) => lerp(a[i]!, a[i + 1]!, k - i);
    return [mix(this.x), mix(this.y), mix(this.z)];
  }

  /** It looks out as long as it can: to the horizon first, then to the ball and what lies beyond it. */
  view(t: number, ball: V3, portrait: boolean): Pose {
    const eye = this.at(t);
    const down = smooth(0.72, 1.02, t / this.landT);
    const fov = portrait ? lerp(62, 54, down) : lerp(48, 40, down);
    const half = Math.tan((fov * DEG) / 2);
    const to = Math.atan2(ball[1] - eye[1], Math.hypot(ball[0] - eye[0], ball[2] - eye[2]) || 1);
    // The horizon a fifth of the picture below its head, unless the ball would leave it above or below.
    const level = clamp(-Math.atan(0.6 * half), to - Math.atan(0.62 * half), to + Math.atan(0.7 * half));
    const pitch = clamp(lerp(level, to + Math.atan(0.4 * half), down), -1.4, 1.4);
    const ahead = 0.35 * (1 - down);
    const [dx, dz] = [
      lerp(ball[0], this.land[0], ahead) - eye[0],
      lerp(ball[2], this.land[2], ahead) - eye[2],
    ];
    const k = 60 / (Math.hypot(dx, dz) || 1);
    return { eye, look: [eye[0] + dx * k, eye[1] + Math.tan(pitch) * 60, eye[2] + dz * k], fov };
  }
}

/** The way from which the ball is hidden least, on the right of a right-handed player if both sides are free. */
export function glideOver(
  r: ShotResult,
  land: V3,
  landT: number,
  apex: number,
  lefty: boolean,
  room: Room,
): Glide {
  let best: Glide | null = null;
  let least = Infinity;
  for (const [side, wide] of [
    [1, 1],
    [-1, 1],
    [1, 1.8],
    [-1, 1.8],
  ] as const) {
    const g = new Glide(r, land, landT, apex, lefty ? -side : side, wide, room);
    let hidden = 0;
    for (let k = 1; k <= 14; k++) {
      const t = (landT * k) / 12;
      const o = Math.min(r.track.length / 4 - 1, Math.round(t * 120)) * 4;
      const [x, y, z] = g.at(t);
      const ball = { x: r.track[o + 1]!, y: r.track[o + 2]! + 0.05, z: r.track[o + 3]! };
      hidden += room.between({ x, y, z }, ball);
    }
    if (hidden < least) [least, best] = [hidden, g];
    if (!hidden) break;
  }
  return best!;
}
