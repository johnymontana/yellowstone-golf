/** Which animals are heard on a hole, how often and from how far: by season, time of day and country. */
import type { Hole } from '../course/hole.ts';
import { Surface } from '../course/surfaces.ts';
import type { BANK } from './bank.ts';

export type Voice = keyof (typeof BANK)['calls'];

export interface Singer {
  voice: Voice;
  /** Mean seconds between calls. */
  every: number;
  near: number;
  far: number;
  /** Where its kind stands on this hole, when hole.json says. */
  at?: [x: number, z: number, radius: number];
}

/** Shares of open meadow and of trees on a hole, 0..1. */
export function country(hole: Hole): { grass: number; wood: number } {
  let grass = 0;
  let all = 0;
  const step = Math.max(1, Math.floor(hole.surface.length / 4096));
  for (let i = 0; i < hole.surface.length; i += step, all++)
    if (hole.surface[i] === Surface.meadow || hole.surface[i] === Surface.sage) grass++;
  return { grass: grass / all, wood: Math.min(1, hole.trees.count / (hole.json.size ** 2 * 0.02)) };
}

export function singers(hole: Hole): Singer[] {
  const { json } = hole;
  const [month, day] = json.light.date.split('-').map(Number) as [number, number];
  const [h, m] = json.light.time.split(':').map(Number) as [number, number];
  const hour = h + m / 60;
  const { grass, wood } = country(hole);
  const low = hour < 9 || hour > 17;
  const spring = month >= 4 && month <= 7;
  const rut = month === 9 || (month === 10 && day <= 20);
  const valley = /lamar|hayden|thunderer/i.test(`${json.id} ${json.place ?? ''}`);
  const stands = (s: string) => {
    const w = json.wildlife?.find((q) => q.species === s);
    return w ? ([w.at[0], w.at[1], w.radius] as Singer['at']) : undefined;
  };
  const out: Singer[] = [{ voice: 'raven', every: 80, near: 50, far: 320 }];
  if (rut) out.push({ voice: 'elk', every: low ? 48 : 170, near: 180, far: 620, at: stands('elk') });
  const bison = stands('bison');
  if (bison || (valley && (month === 7 || month === 8)))
    out.push({
      voice: 'bison',
      every: month === 7 || month === 8 ? 40 : 100,
      near: 120,
      far: 380,
      at: bison,
    });
  if (month >= 4 && month <= 10 && stands('crane'))
    out.push({ voice: 'crane', every: 85, near: 150, far: 500, at: stands('crane') });
  else if (month >= 4 && month <= 9 && grass > 0.45)
    out.push({ voice: 'crane', every: 260, near: 350, far: 800 });
  if (low) out.push({ voice: 'coyote', every: 300, near: 450, far: 1000 });
  if (valley && low) out.push({ voice: 'wolf', every: 420, near: 800, far: 1500 });
  if (spring && hour < 13 && grass > 0.25) out.push({ voice: 'meadowlark', every: 24, near: 25, far: 130 });
  if (spring && wood > 0.05) out.push({ voice: 'robin', every: 50, near: 25, far: 110 });
  if (!spring && wood > 0.03) out.push({ voice: 'solitaire', every: 45, near: 30, far: 120 });
  if (wood > 0.08 && hour > 7 && hour < 19) out.push({ voice: 'squirrel', every: 130, near: 25, far: 90 });
  return out;
}

/** How full the bird chorus is, 0..1: early summer mornings, thinning through the day and the season. */
export function chorus(hole: Hole): number {
  const month = Number(hole.json.light.date.slice(0, 2)) + Number(hole.json.light.date.slice(3)) / 31;
  const hour = Number(hole.json.light.time.slice(0, 2)) + Number(hole.json.light.time.slice(3)) / 60;
  const season = Math.max(0, Math.min(1, (month - 4) / 0.8, (8.2 - month) / 1.2));
  const time = hour < 12 ? Math.max(0.25, Math.min(1, (12 - hour) / 4)) : hour > 18 ? 0.5 : 0.2;
  const { grass, wood } = country(hole);
  return season * time * Math.min(1, 0.25 + grass + wood);
}
