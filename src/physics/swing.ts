/** How forgiving each difficulty is (docs/research/golf-physics.md, 9). The gesture itself is read in src/game/swing.ts. */
import type { Difficulty } from './types.ts';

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
}

export const WINDOWS: Record<Difficulty, SwingWindow> = {
  casual: { err: 0.3, tempoPerfect: 0.25, tempoGood: 0.5, powerSnap: 0.05, putt: 15 },
  standard: { err: 0.55, tempoPerfect: 0.18, tempoGood: 0.38, powerSnap: 0.025, putt: 25 },
  pro: { err: 0.8, tempoPerfect: 0.12, tempoGood: 0.28, powerSnap: 0, putt: 35 },
  sim: { err: 1, tempoPerfect: 0.08, tempoGood: 0.2, powerSnap: 0, putt: 45 },
};
