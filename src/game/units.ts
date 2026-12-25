/** Numbers as the player reads them. */
import { FOOT, YARD } from '../course/hole.ts';

export type Units = 'yards' | 'metres';

export const long = (m: number, u: Units): { n: string; unit: string } => ({
  n: String(Math.round(u === 'yards' ? m / YARD : m)),
  unit: u === 'yards' ? 'yd' : 'm',
});
/** Putting distances: feet, or metres with one decimal. */
export const short = (m: number, u: Units): { n: string; unit: string } =>
  u === 'yards'
    ? { n: String(Math.max(1, Math.round(m / FOOT))), unit: 'ft' }
    : { n: m < 10 ? m.toFixed(1) : String(Math.round(m)), unit: 'm' };
export const text = (d: { n: string; unit: string }): string => `${d.n} ${d.unit}`;
/** A length on the course: "437 yd", or "437 yards" where a sentence has room for the word. */
export const length = (m: number, u: Units, word = false): string =>
  text({ ...long(m, u), ...(word ? { unit: u } : {}) });
/** The same from the yards that a hole's card holds. */
export const holeLength = (yards: number, u: Units, word = false): string => length(yards * YARD, u, word);
/** A way by road, from miles. */
export function byRoad(miles: number, u: Units): string {
  const far = u === 'yards' ? miles : miles * 1.609344;
  const n = far < 0.95 ? far.toFixed(1) : String(Math.round(far));
  return `${n} ${u === 'metres' ? 'km' : n === '1' ? 'mile' : 'miles'}`;
}
/** Nobody can drive any of it. */
export const onFoot = (feet: readonly boolean[]): boolean => feet.length > 0 && feet.every(Boolean);
/** How to get there: "By Tower Junction and Mammoth", "On foot". Empty when there is nothing to say. */
export function wayWords(via: readonly string[], feet: readonly boolean[]): string {
  if (onFoot(feet)) return 'On foot';
  const by = via.length ? `by ${via.slice(0, 2).join(' and ')}` : '';
  const all = feet.at(-1)
    ? `${by || 'by road'}, then on foot`
    : feet[0]
      ? `on foot, then ${by || 'by road'}`
      : by;
  return all.charAt(0).toUpperCase() + all.slice(1);
}
const ONES = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
/** Feet and yards inside a written sentence. What is said in words, "five hundred feet", is meant loosely and stays round. */
export const prose = (s: string, u: Units): string =>
  u === 'yards'
    ? s
    : s
        .replace(
          /(\d[\d,]*) (feet|yards)\b/g,
          (_, n: string, unit: string) =>
            `${Math.round(Number(n.replace(/,/g, '')) * (unit === 'feet' ? FOOT : YARD))} metres`,
        )
        .replace(
          new RegExp(`\\b(${ONES.join('|')}) (hundred|thousand) (feet|yards)\\b`, 'g'),
          (_, n: string, times: string, unit: string) => {
            const [each, round] = times === 'hundred' ? [100, 10] : [1000, 100];
            const m = (ONES.indexOf(n) + 1) * each * (unit === 'feet' ? FOOT : YARD);
            return `${(Math.round(m / round) * round).toLocaleString('en-US')} metres`;
          },
        );

export const windSpeed = (ms: number, u: Units): { n: string; unit: string } =>
  u === 'yards'
    ? { n: String(Math.round(ms / 0.44704)), unit: 'mph' }
    : { n: ms.toFixed(ms < 10 ? 1 : 0), unit: 'm/s' };

const POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export const compass = (deg: number): string => POINTS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]!;

/** Wind as it meets the shot: "helping, from the left". */
export function windWords(from: number, aim: number, ms: number): string {
  if (ms < 0.7) return 'Calm';
  const a = ((((from - aim) % 360) + 540) % 360) - 180;
  const along = Math.abs(a) < 35 ? 'in your face' : Math.abs(a) > 145 ? 'behind you' : null;
  if (along) return along;
  const side = a < 0 ? 'from the left' : 'from the right';
  return Math.abs(a) < 65 ? `hurting, ${side}` : Math.abs(a) > 115 ? `helping, ${side}` : side;
}

/** Trail clock as a duration: "1 h 12 min". */
export function duration(s: number): string {
  const m = Math.max(0, Math.round(s / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** Time of day on the hole: its fixed light plus the minutes spent there. */
export function clockTime(start: string, plus: number): string {
  const [h, m] = start.split(':').map(Number) as [number, number];
  const t = (((h * 60 + m + Math.floor(plus / 60)) % 1440) + 1440) % 1440;
  const hh = Math.floor(t / 60);
  return `${hh % 12 || 12}:${String(t % 60).padStart(2, '0')} ${hh < 12 ? 'am' : 'pm'}`;
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
/** "09-18" as "18 September" */
export const dayText = (mmdd: string): string => {
  const [m, d] = mmdd.split('-').map(Number) as [number, number];
  return `${d} ${MONTHS[m - 1] ?? ''}`.trim();
};
