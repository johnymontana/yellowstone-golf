/**
 * What the device has shown it cannot hold. After a crash, or when the picture was lost twice in a row, the next
 * lower tier is the most it gets, until the player chooses for themselves or a month has passed without trouble.
 */
import type { Tier } from '../render/quality.ts';
import { readJson, write } from './store.ts';

const RANK: Tier[] = ['low', 'medium', 'high'];
const MONTH = 30 * 86_400_000;
/** A second loss of the picture within this time is no accident. */
const SOON = 60_000;

interface Ceiling {
  tier: Tier;
  /** When there was trouble last. */
  at: number;
  /** The player has been told. */
  told: boolean;
}

export const lower = (t: Tier): Tier | null => RANK[RANK.indexOf(t) - 1] ?? null;

function ceiling(now: number): Ceiling | null {
  const c = readJson<Partial<Ceiling> | null>('ceiling', null);
  if (!c?.tier || !RANK.includes(c.tier) || !(now - (c.at ?? 0) < MONTH)) return null;
  return { tier: c.tier, at: c.at!, told: c.told ?? false };
}

/** The tier that was wanted, or less if more than that has gone wrong here. */
export function under(want: Tier, now = Date.now()): Tier {
  const c = ceiling(now);
  return c && RANK.indexOf(c.tier) < RANK.indexOf(want) ? c.tier : want;
}

/** `tier` was too much for this device. */
export function tooMuch(tier: Tier, now = Date.now()): void {
  const t = lower(tier);
  // With nothing lower to go to there is nothing to tell either.
  write(
    'ceiling',
    JSON.stringify({
      tier: t ?? tier,
      at: now,
      told: t ? false : (ceiling(now)?.told ?? true),
    } satisfies Ceiling),
  );
}

/** The player chose a quality: their word counts. */
export const liftCeiling = (): void => write('ceiling', null);

/** Whether the picture is lighter than the player would have got, and they have not heard so yet. */
export function untold(want: Tier, now = Date.now()): boolean {
  const c = ceiling(now);
  return !!c && !c.told && under(want, now) !== want;
}
export function told(now = Date.now()): void {
  const c = ceiling(now);
  if (c) write('ceiling', JSON.stringify({ ...c, told: true } satisfies Ceiling));
}

/** Counts a lost picture. The answer is how many there were within the last minute, this one included. */
export function countLoss(now = Date.now()): number {
  const all = [...readJson<number[]>('lost', []).filter((t) => now - t < SOON && t <= now), now];
  write('lost', JSON.stringify(all));
  return all.length;
}
