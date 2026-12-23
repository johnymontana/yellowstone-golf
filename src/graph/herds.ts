/**
 * Where the herds stand when a round begins. The round's seed decides, so that everybody who plays the same seed meets
 * the same animals; only a herd that your own ball has moved stands somewhere else. The build has marked the grounds
 * that are in the way of the usual line and made sure that a good one stays open around each of them.
 */
import type { Atlas, HerdRow, HoleContent } from './content.ts';
import { hash, rng } from './model.ts';

/** Holes with a herd in the way, as a share of the whole course. */
const IN_THE_WAY = 0.31;
/** How often a hole without a herd of its own has one come by. */
const VISIT = 0.75;
/** The most of all rounds in which a herd stands in the way where there is only one place for it: a hole must not always look the same. */
const ONE_PLACE = 0.57;

export interface Placement {
  herd: string;
  /** Hole and ground, as in Ground.id. */
  ground: string;
}

/** `held`: herds that stay where they are, with their ground. `rut`: elk stand near the line of play. */
export function placeHerds(
  atlas: Atlas,
  seed: number,
  held: ReadonlyMap<string, string> = new Map(),
  rut = false,
): Placement[] {
  // A generator for each question: an answer that a held herd changes must not shift all the others.
  const roll = (what: string) => rng(hash(`${seed}/${what}`));
  const out: Placement[] = [];
  const taken = new Set(held.values());
  const homeOf = (h: HerdRow): string => h.home.split('/')[0]!;
  const homes = new Set([...atlas.herds.values()].map(homeOf));
  const free = [...atlas.herds.values()].filter((h) => !held.has(h.id));
  const away = new Map<string, HerdRow>();
  // About half the holes have a place in the way. They make up for those that have none.
  const ways = (h: HoleContent): number => h.grounds.filter((g) => g[6] === 1).length;
  const can = atlas.content.holes.filter((h) => ways(h));
  const own = can.filter((h) => homes.has(h.id));
  const ones = own.filter((h) => ways(h) === 1).length;
  const left = IN_THE_WAY * atlas.content.holes.length - VISIT * (can.length - own.length);
  let often = left / Math.max(1, own.length);
  if (often > ONE_PLACE) often = (left - ones * ONE_PLACE) / Math.max(1, own.length - ones);
  often = Math.min(0.75, Math.max(0.4, often));

  for (const hole of atlas.content.holes) {
    if (!hole.grounds.length || homes.has(hole.id)) continue;
    const guests = free.filter(
      (h) => !away.has(h.id) && h.range.some((r) => r.hole === hole.id && r.seasons.includes(hole.season)),
    );
    const r = roll(`${hole.id}/visit`);
    const comes = r() < VISIT;
    // A herd that leaves others behind comes more often than one that leaves a hole empty.
    const weight = guests.map((h) => (free.some((o) => o !== h && homeOf(o) === homeOf(h)) ? 3 : 1));
    let at = r() * weight.reduce((s, w) => s + w, 0);
    const guest = guests.find((_, i) => (at -= weight[i]!) < 0);
    if (comes && guest) away.set(guest.id, guest);
    if (comes && guest) stand(hole.id, [guest], 1);
  }
  for (const hole of atlas.content.holes)
    stand(
      hole.id,
      free.filter((h) => homeOf(h) === hole.id && !away.has(h.id)),
      often,
    );
  return out;

  function stand(id: string, herds: HerdRow[], often: number): void {
    const hole = atlas.holes.get(id)!;
    if (!herds.length) return;
    const r = roll(id);
    const open = () =>
      hole.grounds
        .map((g) => ({ id: `${id}/${g[0]}`, shuts: g[6] === 1, off: g[7] }))
        .filter((g) => !taken.has(g.id));
    const put = (h: HerdRow, g: { id: string } | undefined): void => {
      if (!g) return;
      taken.add(g.id);
      out.push({ herd: h.id, ground: g.id });
    };
    const any = <T>(list: T[]): T | undefined => list[Math.floor(r() * list.length)];
    const shut = hole.grounds.some((g) => g[6] === 1 && taken.has(`${id}/${g[0]}`));
    const elk = rut ? herds.find((h) => h.model === 'elk') : undefined;
    const near = open().filter((g) => g.shuts);
    const closes = r() < (near.length > 1 ? often : Math.min(often, ONE_PLACE));
    const chosen = elk ?? any(herds)!;
    const first = shut
      ? undefined
      : elk || closes
        ? (any(near) ?? (elk ? open().sort((a, b) => a.off - b.off)[0] : undefined))
        : undefined;
    if (first) put(chosen, first);
    for (const h of herds)
      if (!first || h !== chosen) put(h, any(open().filter((g) => !g.shuts)) ?? any(open()));
  }
}
