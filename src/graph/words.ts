/** Plain-English pieces used by the caddie, the journal and the recap. */
import { type SurfaceId, type SurfaceName, surfaceName } from '../course/surfaces.ts';
import { club } from '../physics/clubs.ts';
import type { ClubId } from '../physics/types.ts';

export type Units = 'yards' | 'metres';
let units: Units = 'yards';
/** The player's choice, for every sentence written from now on. */
export const speak = (u: Units): void => void (units = u);
/** Whether a text about the park that has a metric twin is to be read in that one. */
export const inMetres = (): boolean => units === 'metres';
/** A distance along the ground as a bare number: "141". */
export const far = (m: number): number => Math.round(units === 'yards' ? m / 0.9144 : m);
/** The same with its unit: "141 yards". */
export const farWords = (m: number): string => `${far(m)} ${far(m) === 1 ? units.slice(0, -1) : units}`;
export const puttWords = (m: number): string => {
  if (units === 'metres') return `${m < 10 ? m.toFixed(1) : Math.round(m)} metres`;
  const feet = Math.max(1, Math.round(m / 0.3048));
  return feet === 1 ? 'one foot' : `${feet} feet`;
};

const SMALL = [
  'no',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
  'twenty',
];
export const count = (n: number): string => SMALL[n] ?? String(n);
export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export const clubTitle = (id: ClubId): string => club(id).name;
/** Inside a sentence: "driver", "7-iron", "sand wedge". */
export const clubName = (id: ClubId): string => club(id).name.toLowerCase();

/** Kinds of ground that play alike, so a handful of shots is enough to say something. */
export type GroundKind =
  'tee' | 'fairway' | 'firstCut' | 'rough' | 'sage' | 'trees' | 'sand' | 'green' | 'hard';
const GROUND: Record<SurfaceName, GroundKind> = {
  tee: 'tee',
  fairway: 'fairway',
  fringe: 'fairway',
  green: 'green',
  firstCut: 'firstCut',
  rough: 'rough',
  meadow: 'rough',
  sage: 'sage',
  forest: 'trees',
  sand: 'sand',
  gravel: 'hard',
  paved: 'hard',
  boardwalk: 'hard',
  rock: 'hard',
  scree: 'hard',
  sinter: 'hard',
  mat: 'hard',
  water: 'hard',
  hotwater: 'hard',
};
export const groundKind = (s: SurfaceId): GroundKind => GROUND[surfaceName(s)];
export const FROM_GROUND: Record<GroundKind, string> = {
  tee: 'from the tee',
  fairway: 'from the fairway',
  firstCut: 'from the first cut',
  rough: 'from the long grass',
  sage: 'from the sagebrush',
  trees: 'from the trees',
  sand: 'from sand',
  green: 'on the green',
  hard: 'from bare ground',
};
const ENDED: Record<SurfaceName, string> = {
  tee: 'on a tee',
  fairway: 'on the fairway',
  fringe: 'on the fringe',
  green: 'on the green',
  firstCut: 'in the first cut',
  rough: 'in the rough',
  meadow: 'in the meadow',
  sage: 'in the sagebrush',
  forest: 'in the trees',
  sand: 'in the sand',
  gravel: 'on gravel',
  paved: 'on the road',
  boardwalk: 'on the boardwalk',
  rock: 'on bare rock',
  scree: 'on the scree',
  sinter: 'on thermal ground',
  mat: 'on a bacterial mat',
  water: 'in the water',
  hotwater: 'in a hot spring',
};
/** What a ball that nobody goes after is told by, and not by the ground it came to lie on. */
const LOST: Record<string, string> = {
  edge: 'over the edge',
  out: 'out of bounds',
  wildlife: 'among the animals',
};
/** `penalty`: what took the ball, if something did. */
export const ended = (s: SurfaceId, penalty?: unknown): string =>
  LOST[String(penalty)] ?? ENDED[surfaceName(s)];

/** Where a stroke is headed: "the fairway", or "a spot short of the green", since not every place on the map has a name of its own. */
export const goal = (place: string): string => (/^(the|a) /.test(place) ? place : `a spot ${place}`);

/** How much something was worth: "0.4 of a stroke", "one stroke", "1.3 strokes". */
export const strokeWords = (n: number): string =>
  n.toFixed(1) === '1.0' ? 'one stroke' : n < 1 ? `${n.toFixed(1)} of a stroke` : `${n.toFixed(1)} strokes`;

/** A herd on one of its grounds: "on the left side of the fairway", "in the meadow on the right". */
export const standing = (ground: string): string =>
  `${/ side of the fairway$|^the (fairway|warm ground) /.test(ground) ? 'on ' : /^the edge/.test(ground) ? 'at ' : /^(the|a) /.test(ground) ? 'in ' : ''}${ground}`;

/** Shown once, when `full` turns true. */
export const FULL =
  'There is no room left on this device. The game remembers what you do until you close it. To keep it, save a copy in Settings.';

const DAY = 86_400_000;
/** "today", "yesterday", "on Tuesday", "on 3 May" */
export function when(iso: string, now: Date): string {
  const d = new Date(iso);
  const midnight = (t: Date) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(d)) / DAY);
  if (!Number.isFinite(days)) return 'some time ago';
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `on ${d.toLocaleDateString('en-GB', { weekday: 'long' })}`;
  const year = d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' as const };
  return `on ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...year })}`;
}

/** Mean miss to one side in words, or null when it is about straight. `m` metres right of the line, `over` metres of flight. */
export function leaning(m: number, over: number): string | null {
  const k = Math.abs(m) / Math.max(over, 20);
  if (Math.abs(m) < 2.5 || k < 0.018) return null;
  return `${k > 0.055 ? 'well' : 'a little'} ${m > 0 ? 'right' : 'left'}`;
}

export function toParWords(n: number): string {
  return n === 0 ? 'level par' : `${count(Math.abs(n))} ${n < 0 ? 'under' : 'over'}`;
}
export function scoreName(strokes: number, par: number): string {
  if (strokes === 1) return 'a hole in one';
  return (
    (
      {
        [-3]: 'an albatross',
        [-2]: 'an eagle',
        [-1]: 'a birdie',
        0: 'par',
        1: 'a bogey',
        2: 'a double bogey',
      } as Record<number, string>
    )[strokes - par] ?? `a ${count(strokes)}`
  );
}
export const minutes = (seconds: number): string => {
  const m = Math.round(seconds / 60);
  return m < 1 ? 'under a minute' : m === 1 ? 'a minute' : `${m} minutes`;
};
