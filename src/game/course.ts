/** The list of holes, from public/holes/index.json. Fields the index lacks are read from the hole itself. */
import { httpFetcher, type Fetcher } from '../course/hole.ts';
import type { HoleJson, TeeId } from '../course/types.ts';
import type { HoleCard } from './state.ts';

type Entry = { id: string } & Partial<Omit<HoleJson, 'id'>> & { yards?: Partial<Record<TeeId, number>> };

const json = (b: ArrayBuffer): unknown => JSON.parse(new TextDecoder().decode(b));

export function card(e: Entry): HoleCard {
  const yards =
    e.yards ??
    (Object.fromEntries(
      Object.entries(e.tees ?? {}).map(([k, t]) => [k, Math.round(t.yards)]),
    ) as HoleCard['yards']);
  return {
    id: e.id,
    number: e.number ?? 1,
    name: e.name ?? e.id,
    place: e.place ?? '',
    par: e.par ?? 4,
    blurb: e.blurb ?? '',
    lonlat: [e.lon ?? 0, e.lat ?? 0],
    yards,
  };
}

export async function loadCards(get: Fetcher = httpFetcher): Promise<HoleCard[]> {
  const list = json(await get('holes/index.json')) as Entry[];
  const full = await Promise.all(
    list.map(async (e) => {
      if (e.name && e.par && (e.yards || e.tees) && e.lon !== undefined && e.blurb !== undefined)
        return card(e);
      try {
        return card({ ...(json(await get(`holes/${e.id}/hole.json`)) as HoleJson), ...e });
      } catch {
        return null;
      }
    }),
  );
  return full
    .filter((c): c is HoleCard => c !== null)
    .sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));
}
