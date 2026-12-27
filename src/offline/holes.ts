/** Which files a hole and a picture need. Plain rules over the names of public/, held to the game by tests/offline.test.ts. */
import { placeOf, published } from '../course/files.ts';
import type { Tier } from '../render/quality.ts';
import { onShelf } from './shelf.ts';

/**
 * What only a finer picture than this one asks for. The game goes down a level by itself when a device is slow, and never
 * up, so the files of the levels below always count as needed.
 */
const FINER: Record<Tier, RegExp | null> = {
  low: /^(textures\/(.+-1024-.+|flora-rock-normal)|models\/golfer-[ab]|holes\/[^/]+\/sector(light)?)\.\w+$/,
  medium: /^textures\/.+-1024-/,
  high: null,
};
export const wanted = (path: string, tier: Tier): boolean => !FINER[tier]?.test(path);

export const holeOf = (path: string): string | null => /^holes\/([^/]+)\/./.exec(path)?.[1] ?? null;
/** The plates of the hole map. A hole can be played without them. */
const PLATE = /^holes\/[^/]+\/map[-.]/;

/** The holes that can be opened with nothing but the files that `has` knows. */
export function whole(files: readonly string[], tier: Tier, has: (path: string) => boolean): Set<string> {
  const all = new Set<string>();
  const short = new Set<string>();
  for (const f of files) {
    const id = holeOf(f);
    if (!id || PLATE.test(f) || !wanted(f, tier)) continue;
    all.add(id);
    if (!has(f)) short.add(id);
  }
  return new Set([...all].filter((id) => !short.has(id)));
}

/** The holes on this device, for a start without a network. */
export async function keptHoles(tier: Tier): Promise<Set<string>> {
  const have = await onShelf();
  return have.size ? whole(published(), tier, (f) => have.has(placeOf(f))) : new Set();
}
