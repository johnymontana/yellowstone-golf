/**
 * Timber tee decks: level platforms on posts, where the ground is too steep or too wet for a tee of earth.
 * The survey stays as it is below them; `Heightfield` answers with the deck to everyone who stands or plays on it.
 */
import type { HoleJson, TeeId, XZ } from './types.ts';

/** Width of the boards round the turf, metres. */
export const BOARDS = 0.5;

export interface Deck {
  id: TeeId;
  at: XZ;
  /** Unit steps forward along the line of play, and to its right. */
  fore: XZ;
  right: XZ;
  /** Half the length of the turf along the line of play, and half its width. */
  long: number;
  half: number;
  /** Elevation of turf and boards. */
  y: number;
}

export function decksOf(json: Pick<HoleJson, 'tees'>): Deck[] {
  return (Object.keys(json.tees) as TeeId[]).flatMap((id) => {
    const t = json.tees[id]!;
    if (!t.deck) return [];
    const a = (t.yaw * Math.PI) / 180;
    const fore: XZ = [Math.sin(a), -Math.cos(a)];
    const right: XZ = [-fore[1], fore[0]];
    return [{ id, at: t.at, fore, right, half: t.deck[0] / 2, long: t.deck[1] / 2, y: t.y }];
  });
}

/** The point `u` metres forward and `v` to the right of the middle of a deck. */
export const onDeck = (d: Deck, u: number, v: number): XZ => [
  d.at[0] + d.fore[0] * u + d.right[0] * v,
  d.at[1] + d.fore[1] * u + d.right[1] * v,
];

/** How far (x, z) lies outside a deck's turf along and across the line of play; both negative on the turf. */
function past(d: Deck, x: number, z: number): XZ {
  const a = x - d.at[0];
  const b = z - d.at[1];
  return [
    Math.abs(a * d.fore[0] + b * d.fore[1]) - d.long,
    Math.abs(a * d.right[0] + b * d.right[1]) - d.half,
  ];
}

/** Metres to the edge of the turf on a deck, positive inside: the sign of the masks of a hole. */
export function turfOf(d: Deck, x: number, z: number): number {
  const [u, v] = past(d, x, z);
  return u > 0 && v > 0 ? -Math.hypot(u, v) : -Math.max(u, v);
}

/** The highest deck at (x, z), its boards included. */
export function deckAt(decks: readonly Deck[], x: number, z: number): Deck | null {
  let hit: Deck | null = null;
  for (const d of decks) {
    const [u, v] = past(d, x, z);
    if (u <= BOARDS && v <= BOARDS && (!hit || d.y > hit.y)) hit = d;
  }
  return hit;
}
