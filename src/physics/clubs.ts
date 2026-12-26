import type { Club, ClubId, ShotType } from './types.ts';

const MPH = 0.44704;

type Row = [
  id: ClubId,
  name: string,
  short: string,
  loft: number,
  mph: number,
  launch: number,
  spin: number,
  types: ShotType[],
];

/**
 * Tour averages (docs/research/golf-physics.md, 4.1). Driver to pitching wedge are measured; the three
 * shorter wedges are derived. Longest club first.
 */
const ROWS: Row[] = [
  ['dr', 'Driver', 'D', 10.5, 167, 10.9, 2686, ['full']],
  ['3w', '3-wood', '3W', 15, 158, 9.2, 3655, ['full', 'stinger']],
  ['5w', '5-wood', '5W', 18, 152, 9.4, 4350, ['full', 'stinger']],
  ['4h', '4-hybrid', '4H', 22, 146, 10.2, 4437, ['full', 'stinger']],
  ['4i', '4-iron', '4', 24, 137, 11.0, 4836, ['full', 'knockdown', 'stinger']],
  ['5i', '5-iron', '5', 27, 132, 12.1, 5361, ['full', 'knockdown']],
  ['6i', '6-iron', '6', 30, 127, 14.1, 6231, ['full', 'knockdown']],
  ['7i', '7-iron', '7', 34, 120, 16.3, 7097, ['full', 'knockdown', 'chip']],
  ['8i', '8-iron', '8', 38, 115, 18.1, 7998, ['full', 'knockdown', 'chip']],
  ['9i', '9-iron', '9', 42, 109, 20.4, 8647, ['full', 'knockdown', 'chip']],
  ['pw', 'Pitching wedge', 'PW', 46, 102, 24.2, 9304, ['full', 'knockdown', 'pitch', 'chip']],
  ['gw', 'Gap wedge', 'GW', 50, 95, 26.2, 9700, ['full', 'pitch', 'chip', 'splash']],
  ['sw', 'Sand wedge', 'SW', 55, 88, 28.8, 10200, ['full', 'pitch', 'chip', 'flop', 'splash']],
  ['lw', 'Lob wedge', 'LW', 60, 77, 32.0, 10400, ['full', 'pitch', 'chip', 'flop', 'splash']],
  ['pt', 'Putter', 'P', 3, 22, 2, 0, ['putt']],
];

export const CLUBS: Club[] = ROWS.map(([id, name, short, loft, mph, launch, spin, types]) => ({
  id,
  name,
  short,
  loft,
  speed: mph * MPH,
  launch,
  spin,
  types,
}));

const BY_ID = new Map(CLUBS.map((c) => [c.id, c]));
export const club = (id: ClubId): Club => BY_ID.get(id)!;

/** Multipliers on speed and spin, degrees on launch (research 9.4). For the short shots `speed` is the most the shot allows. */
export const SHOTS: Record<ShotType, { speed: number; launch: number; spin: number }> = {
  full: { speed: 1, launch: 0, spin: 1 },
  knockdown: { speed: 0.9, launch: -4, spin: 0.85 },
  stinger: { speed: 0.93, launch: -5, spin: 0.9 },
  pitch: { speed: 0.65, launch: 2, spin: 0.9 },
  chip: { speed: 0.35, launch: -10, spin: 0.5 },
  flop: { speed: 0.62, launch: 14, spin: 0.95 },
  splash: { speed: 0.55, launch: 8, spin: 0.6 },
  putt: { speed: 1, launch: 0, spin: 1 },
};

/**
 * A ball met beside the middle of the face. `gear`: degrees that each millimetre tilts the spin axis back toward the line,
 * which only the deep head of a wood does (research 8.5). `loss`: share of the ball speed gone at 25 mm.
 */
export const FACE: Record<ClubId, { gear: number; loss: number }> = {
  dr: { gear: 0.9, loss: 0.07 },
  '3w': { gear: 0.6, loss: 0.09 },
  '5w': { gear: 0.5, loss: 0.09 },
  '4h': { gear: 0.25, loss: 0.11 },
  '4i': { gear: 0, loss: 0.15 },
  '5i': { gear: 0, loss: 0.15 },
  '6i': { gear: 0, loss: 0.15 },
  '7i': { gear: 0, loss: 0.15 },
  '8i': { gear: 0, loss: 0.15 },
  '9i': { gear: 0, loss: 0.15 },
  pw: { gear: 0, loss: 0.15 },
  gw: { gear: 0, loss: 0.15 },
  sw: { gear: 0, loss: 0.15 },
  lw: { gear: 0, loss: 0.15 },
  pt: { gear: 0, loss: 0 },
};

/** How the face and the path share the start direction and the spin axis (research 8.1). `attack`: degrees, tour averages. */
export const STRIKE: Record<ClubId, { face: number; axis: number; attack: number }> = {
  dr: { face: 0.85, axis: 1.15, attack: -1.3 },
  '3w': { face: 0.85, axis: 1.15, attack: -2.9 },
  '5w': { face: 0.85, axis: 1.15, attack: -3.3 },
  '4h': { face: 0.8, axis: 1.05, attack: -3.5 },
  '4i': { face: 0.75, axis: 1, attack: -3.4 },
  '5i': { face: 0.75, axis: 1, attack: -3.7 },
  '6i': { face: 0.75, axis: 1, attack: -4.1 },
  '7i': { face: 0.75, axis: 1, attack: -4.3 },
  '8i': { face: 0.75, axis: 1, attack: -4.5 },
  '9i': { face: 0.75, axis: 1, attack: -4.7 },
  pw: { face: 0.75, axis: 1, attack: -5 },
  gw: { face: 0.75, axis: 1, attack: -5 },
  sw: { face: 0.75, axis: 1, attack: -5 },
  lw: { face: 0.75, axis: 1, attack: -5 },
  pt: { face: 1, axis: 1, attack: 0 },
};
