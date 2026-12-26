/**
 * Contracts of the things that live in the scene. Each module exports `create(world): Promise<...>` returning
 * one of these; the game holds them and never touches three.js itself. All motion is driven by `update(dt)`,
 * never by wall-clock timers, so tests can step the world.
 */
import type { Actor, World } from './world.ts';
import type { HerdState } from '../graph/types.ts';
import type { ClubId, ShotResult, ShotType, V3 } from '../physics/types.ts';
import type { XZ } from '../course/types.ts';

export type { Actor, World };

export interface GolferActor extends Actor {
  /** Stand at the ball so that the shot starts toward `aimDeg`. Right-handed unless `lefty`. */
  address(ball: V3, aimDeg: number, club: ClubId, type: ShotType): void;
  lefty: boolean;
  /** 0 = address, 1 = top. Follows the player's thumb; may go back down. */
  backswing(k: number): void;
  /**
   * The thumb is on its way up: this share of the way from the top of its pull to the ball, 0-1. The club comes down with
   * it, and may go back up.
   */
  downswing(x: number): void;
  /**
   * Swing down and through. `onImpact` runs in the update where the club meets the ball: the next one, if the club has come
   * down with the thumb.
   */
  strike(power: number, onImpact: () => void): void;
  /** Back to address without hitting. */
  cancel(): void;
  react(mood: 'watch' | 'good' | 'bad' | 'holed'): void;
  setVisible(v: boolean): void;
}

export interface BallActor extends Actor {
  place(at: V3): void;
  /** Play a simulated shot from the start; `t` seconds into it. */
  show(r: ShotResult, t: number): void;
  readonly position: V3;
  /** Tracer behind the ball in flight. */
  tracer: boolean;
}

export interface CourseActor extends Actor {
  /** Move flag and cup to this hole position. */
  setPin(index: number): void;
  /** Lift the flag out when a putt is near. */
  flagOut(out: boolean): void;
  /** What the sign at the tee counts in. */
  units(u: 'yards' | 'metres'): void;
}

export interface GuidesActor extends Actor {
  /** What is drawn of the stroke before it is made; null hides it all. */
  preview(
    p: {
      aimDeg: number;
      /** The flight as a dashed arc and its shadow on the ground. */
      track: Float32Array | null;
      /** Where it lands, and the ellipse of a usual miss round that. */
      land: { at: V3; along: number; across: number } | null;
      /** Without a flight: chalk on the ground from here, along the aim. */
      start: V3 | null;
    } | null,
  ): void;
  /** Putting grid with beads running downhill, and the read line if given. `open`: the line only shows the way the putt starts. */
  grid(p: { from: V3; to: V3; line: V3[] | null; open?: boolean } | null): void;
  /** `from`: the ball, when this is the aim of a putt; the mark then lies flat on the green. */
  target(at: XZ | null, from?: V3): void;
}

export interface GeyserActor extends Actor {
  /** 0 = quiet, up to 1 = full height. The game's geyser clock calls this every tick. */
  setPower(id: string, power: number): void;
  /** Preplay splashing or a running indicator. */
  setPreplay(id: string, on: boolean): void;
}

export interface WildlifeActor extends Actor {
  setHerds(h: HerdState[]): void;
  /** A ball landed near: heads up, then walk away toward `to`. */
  startle(id: string, from: XZ, to: XZ): void;
}

export interface EffectsActor extends Actor {
  /** Turf, sand, splash, dust, leaves at an event of a shot. */
  burst(
    kind: 'turf' | 'sand' | 'splash' | 'scald' | 'dust' | 'needles' | 'wood',
    at: V3,
    speed: number,
    dirDeg: number,
  ): void;
}
