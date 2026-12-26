/** What the interface needs from the game: plain data out, a few calls in. */
import type { TeeId, XZ } from '../course/types.ts';
import type { Advice, GraphApi, JournalEntry, Recap, Ref } from '../graph/types.ts';
import type { ClubId, ShotType, Swing } from '../physics/types.ts';
import type { Tier } from '../render/quality.ts';
import type { Ruling } from './rules.ts';
import type { HoleCard, HoleScore, Round } from './state.ts';

/** Finer than Round.phase: what the player is looking at. */
export type Stage = 'title' | 'loading' | 'intro' | 'aim' | 'swing' | 'flight' | 'rest' | 'holed';

export interface Quantity {
  n: string;
  unit: string;
}

export interface HudState {
  stage: Stage;
  hole: HoleCard | null;
  /** The lens looks over at the sight of the hole: nothing that is about the stroke stands before it. */
  away: boolean;
  /** Where the ball stands across and down the picture, 0 to 1. */
  ballAt: [number, number];
  /** Name of what the opening view shows, while it shows it. */
  sight: string | null;
  yards: number;
  tee: TeeId;
  stroke: number;
  /** Relative to par over the holes finished; null on the first. */
  toPar: number | null;
  putting: boolean;
  toPin: Quantity;
  playsLike: Quantity | null;
  /** "12 ft up" */
  rise: string;
  lie: string;
  /** What the lie does to the distance: "12 to 30 yd short". Empty where it does nothing, or the level leaves it to the player. */
  lieCost: string;
  blocked: boolean;
  wind: Quantity & {
    /** Where it blows to, degrees clockwise from the line of play. */ turn: number;
    words: string;
    calm: boolean;
  };
  club: { id: ClubId; name: string; short: string; reach: string };
  type: { id: ShotType; label: string };
  types: { id: ShotType; label: string }[];
  shape: number;
  height: number;
  advice: (Pick<Advice, 'line'> & { ref: Ref | null; club: ClubId; type: ShotType; target: XZ }) | null;
  geyser: { text: string; state: 'quiet' | 'preplay' | 'erupting'; ref: Ref; wait: string | null } | null;
  /** Carry of the shot in the air or just played. */
  result: { big: string; small: string } | null;
  free: boolean;
  canReplay: boolean;
  /** There is a stroke to look back at. */
  card: boolean;
  /** First swing of a new player: show how. */
  teach: boolean;
}

export type GameEvent =
  | { type: 'hud' }
  /** The lines of play from here are worked out. */
  | { type: 'lines' }
  | { type: 'stage'; stage: Stage }
  | { type: 'load'; note: string; fraction: number }
  | { type: 'fail'; message: string }
  | { type: 'strike'; words: string; swing: Swing; putt: boolean }
  | { type: 'ruling'; ruling: Ruling }
  | { type: 'found'; entries: JournalEntry[] }
  | { type: 'say'; text: string; ref?: Ref | null }
  | { type: 'holed'; score: HoleScore; card: HoleCard; last: boolean; best: number | null }
  | { type: 'finished'; round: Round; recap: Recap | null }
  | { type: 'graph'; ready: boolean }
  | { type: 'tab'; /** Another tab holds the save. */ away: boolean }
  | { type: 'slow'; tier: Tier };

/** Gauge of the swing, drawn beside the thumb. */
export interface GaugeScale {
  /** What a full pull is worth, and marks along it. */
  marks: { at: number; label: string }[];
  /** The power at which the mark stands; null: there is none. */
  target: number | null;
  targetLabel: string;
  /** Under the label: what the target plays, where the mark leaves that out. */
  note: string;
  /** What a pull of this share is worth, to run beside the thumb; null: the player has to know. */
  live: ((power: number) => string) | null;
}

export type { GraphApi };
