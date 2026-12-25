/**
 * Contract of the ball simulation. SI units, world frame of course/types.ts (x east, y up, z south),
 * compass degrees for directions. A shot is simulated in full when it is struck, then played back.
 */
import type { SurfaceId } from '../course/surfaces.ts';

export type V3 = [x: number, y: number, z: number];

export type ClubId =
  'dr' | '3w' | '5w' | '4h' | '4i' | '5i' | '6i' | '7i' | '8i' | '9i' | 'pw' | 'gw' | 'sw' | 'lw' | 'pt';
export type ShotType = 'full' | 'knockdown' | 'stinger' | 'pitch' | 'chip' | 'flop' | 'splash' | 'putt';
export type Difficulty = 'casual' | 'standard' | 'pro' | 'sim';

export interface Club {
  id: ClubId;
  /** "7-iron", "Driver", "Sand wedge" */
  name: string;
  /** "7", "D", "SW" */
  short: string;
  loft: number;
  /** Full swing from a clean lie: ball speed m/s, launch degrees, spin rpm. */
  speed: number;
  launch: number;
  spin: number;
  types: ShotType[];
}

/** The ball leaving the club. */
export interface Launch {
  /** m/s. For putts: right for a green of stimp 10; simulate() converts it to the green at hand. */
  speed: number;
  /** Degrees above horizontal; for putts above the ground at the ball. */
  launchDeg: number;
  /** Compass heading of the start direction. */
  azDeg: number;
  spinRpm: number;
  /** Tilt of the spin axis; positive curves right. */
  axisDeg: number;
  /** Where the player aimed. ShotResult.side is measured from it; azDeg if missing. */
  aimDeg?: number;
}

/** What the player intends. The preview and the shot share it. */
export interface ShotPlan {
  club: ClubId;
  type: ShotType;
  aimDeg: number;
  /** 0-1.08; 1 = full. For putts: fraction of `puttRange`. */
  power: number;
  /** -2 full draw ... 2 full fade */
  shape: -2 | -1 | 0 | 1 | 2;
  /** Trajectory: -1 low, 1 high */
  height: -1 | 0 | 1;
  /** Putts only: metres on flat ground at power 1. */
  puttRange?: number;
}

/** What the player's hands did. A perfect swing is { power: plan.power, pathDeg: 0, faceDeg: 0, strikeQ: 1, tempo: 0 }. */
export interface Swing {
  power: number;
  /** Degrees, positive = right. */
  pathDeg: number;
  faceDeg: number;
  /** Ball speed multiplier, 0.7-1 */
  strikeQ: number;
  /** ln(downswing / reference): negative quick, positive slow. */
  tempo: number;
}

export interface Lie {
  surface: SurfaceId;
  quality: 'tee' | 'clean' | 'sitting' | 'flier' | 'down' | 'plugged' | 'bare';
  /** Ground slope in degrees along the aim (positive uphill) and across it (positive: ball above the feet, right-handed). */
  up: number;
  side: number;
  /** Multipliers and offsets on the launch, see research/golf-physics.md section 7. */
  speed: number;
  launch: number;
  spin: number;
  error: number;
  /** Too steep or impossible: offer a drop. */
  blocked: boolean;
  /** "First cut, ball below your feet" */
  label: string;
}

export interface Air {
  rho: number;
  mu: number;
  /** Ball speed factor: cold balls are slower. 1 if missing. */
  ball?: number;
}

/** Wind velocity in m/s at a point and time after the strike. The tuple is reused: read it at once. */
export type WindField = (x: number, y: number, z: number, t: number) => V3;

/** Something solid or living that is not terrain or a lidar tree. */
export interface Obstacle {
  id: string;
  kind: 'flagstick' | 'herd' | 'building' | 'geyser' | 'post' | 'boulder';
  /** Upright cylinder standing at `at`. Buildings may give `poly` instead of a radius. A boulder is a ball about `at`. */
  at: V3;
  radius: number;
  height: number;
  poly?: [number, number][];
  /** A road or a wall that is flat on top, and how much its top rises for each metre east and south. */
  flat?: [number, number];
  /** Herds: the distance the rules ask for, metres. 23 if missing. */
  keep?: number;
}

export interface Env {
  air: Air;
  wind: WindField;
  obstacles: Obstacle[];
  /** Green speed, feet on the stimpmeter. */
  stimp: number;
  /** 0 bone dry - 1 soaked: softens bounce and shortens roll. */
  wet: number;
}

export type ShotEventKind =
  | 'bounce'
  | 'trunk'
  | 'canopy'
  | 'splash'
  | 'scald'
  | 'sand'
  | 'hard'
  | 'flagstick'
  | 'lip'
  | 'herd'
  | 'geyser'
  | 'building'
  | 'holed'
  | 'rest'
  | 'out';

export interface ShotEvent {
  t: number;
  kind: ShotEventKind;
  at: V3;
  /** Speed at the moment of contact, m/s: drives sound and particles. */
  speed: number;
  surface: SurfaceId;
  /** Obstacle id. */
  ref?: string;
}

export type Penalty = 'water' | 'thermal' | 'out' | 'unplayable' | 'wildlife';

export interface ShotResult {
  /** Ball centre: t, x, y, z per sample, 120 samples a second, first sample = start. */
  track: Float32Array;
  duration: number;
  events: ShotEvent[];
  start: V3;
  end: V3;
  endSurface: SurfaceId;
  /** First landing, metres along the ground from the start; NaN for putts. */
  carry: number;
  total: number;
  /** Metres right (+) or left (-) of the aim line at the end. */
  side: number;
  apex: number;
  landDeg: number;
  holed: boolean;
  penalty: Penalty | null;
  /** Where to play from next: the end of the shot, or the relief point the rules give. */
  next: V3;
}
