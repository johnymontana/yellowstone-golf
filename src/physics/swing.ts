/**
 * What a movement of the hands does to the club, and how forgiving each difficulty is about it (docs/research/golf-physics.md,
 * 8.5 and 9). The gesture itself is read in src/game/swing.ts.
 */
import type { Difficulty, Swing } from './types.ts';

export interface SwingWindow {
  /** Share of the player's error that reaches the ball. */
  err: number;
  /** Tempo error ln(down / reference) that is still perfect, and still good. */
  tempoPerfect: number;
  tempoGood: number;
  /** Within this much of the target, power snaps to it. */
  powerSnap: number;
  /** Putts: degrees of direction for a crossing one pull length off the ball. */
  putt: number;
  /** Share of the chance in a bad lie that is played with (lie.ts). */
  luck: number;
}

export const WINDOWS: Record<Difficulty, SwingWindow> = {
  casual: { err: 0.3, tempoPerfect: 0.25, tempoGood: 0.5, powerSnap: 0.05, putt: 15, luck: 0 },
  standard: { err: 0.6, tempoPerfect: 0.15, tempoGood: 0.32, powerSnap: 0.01, putt: 30, luck: 0.7 },
  pro: { err: 0.8, tempoPerfect: 0.12, tempoGood: 0.28, powerSnap: 0, putt: 35, luck: 1 },
  sim: { err: 1, tempoPerfect: 0.08, tempoGood: 0.2, powerSnap: 0, putt: 45, luck: 1 },
};

/** A movement before the difficulty has its say, right-handed or left-handed. Right is positive. */
export interface Hands {
  /** Share of a full swing. */
  power: number;
  /** Direction of the flick, degrees from straight ahead. */
  flick: number;
  /** Sideways distance from the ball where the flick crossed it, in pull lengths. */
  cross: number;
  /** ln(downswing / the player's usual one): negative quick, positive slow. */
  tempo: number;
  /** 1: the hand died on its way into the ball. -1: it snatched from the top. 0: neither. */
  slows: number;
}

/**
 * Assumed scatter of a practised hand (research 9.2), standard deviations: degrees of the flick, crossing and power in pull
 * lengths, tempo, and how much of its speed the hand has lost at the ball.
 */
export const THUMB = { flick: 4, cross: 0.03, power: 0.015, tempo: 0.14, slows: 0.08 };
/** The hands of most players scatter this much more than practised ones. */
export const LOOSE = 1.8;

/** Power beyond the full swing that the gauge leaves room for. */
export const OVER = 0.08;
/** A crossing this far off the ball still meets it with the middle of the face, in pull lengths. */
const MIDDLE = 0.05;
/** Millimetres on the face for each pull length beyond that. */
const FACE_MM = 250;
/** Tempo beyond the good window at which the strike is as fat or as thin as it gets. */
const WORST = 0.5;
/** What the fattest and the thinnest strike cost in ball speed. */
export const FAT = 0.35;
const THIN = 0.08;
/** The least of the ball speed that a strike leaves. */
const LEAST = 0.6;

const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
/** What of `x` lies outside a window, with its sign. */
const beyond = (x: number, w: number): number => Math.sign(x) * Math.max(0, Math.abs(x) - w);

/** The windows of an overswing are up to a third narrower, and its face errs up to half as much again. */
export const strain = (power: number): number => clamp((power - 1) / OVER, 0, 1);

/** Speed that is left of a strike that comes down before the ball (low > 0) or barely gets to it (low < 0). */
export const quality = (low: number): number => Math.max(LEAST, 1 - (low > 0 ? FAT * low : -THIN * low));

/**
 * From the hands to the club. A slanted flick turns the path, a crossing beside the ball and a poor tempo turn the face.
 * Slow hands, or hands that slow down, reach the ground before the ball; quick ones, or ones that snatch, do not get down to
 * it. A crossing well beside the ball meets it off the middle of the face.
 */
export function strikeOf(h: Hands, w: SwingWindow, lefty = false): Swing {
  const over = strain(h.power);
  const off = beyond(h.tempo, w.tempoPerfect * (1 - over / 3));
  const bad = beyond(h.tempo, w.tempoGood * (1 - over / 3));
  const pathDeg = clamp(0.4 * h.flick, -7, 7) * w.err;
  const faceDeg =
    0.45 * pathDeg + w.err * (1 + over / 2) * clamp(38 * h.cross + (lefty ? -4 : 4) * off, -8, 8);
  const low = clamp(bad / WORST + w.err * h.slows, -1, 1);
  return {
    power: h.power,
    pathDeg,
    faceDeg,
    strikeQ: Math.max(LEAST, quality(low) - 0.1 * Math.abs(off)),
    tempo: h.tempo,
    low,
    off: w.err * FACE_MM * beyond(h.cross, MIDDLE),
  };
}
