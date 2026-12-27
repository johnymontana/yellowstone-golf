/**
 * What the page and the service worker both know. The files kept for play without a network lie in one cache of the
 * browser, called the shelf here. Every name on it carries a mark of its contents (tools/stamp.ts), so files of two
 * releases can lie side by side and none is ever out of date.
 */

/** One shelf for each folder the game is served from: two copies on one host must not clear each other's. */
export const shelfName = (scope: string): string => `grand-loop ${new URL(scope).pathname}`;

/** Why a file could not be kept: no room on the device, no network, or the host no longer has it. */
export type Trouble = 'full' | 'away' | 'gone';

/** What the page asks of the worker. Files are named as they lie in the build, relative to the page. */
export type Ask =
  | { do: 'keep'; files: readonly string[] }
  /** `from`: a part of the program that asks, `data`: every data file it knows. All else may go. */
  | { do: 'tidy'; from: string; data: readonly string[] };

export interface Answer {
  /** Those of the files that are on the shelf now. */
  kept: string[];
  trouble: Trouble | null;
}

/** The browser is sure that there is no network. It says so late or never, so the opposite means nothing. */
export const noNetwork = (): boolean => navigator.onLine === false;

const here = (): string => new URL('./', document.baseURI).href;

/** Name of an address inside the game's folder, relative to it, without query; null outside. */
export const nameIn = (scope: string, url: string): string | null =>
  url.startsWith(scope) ? url.slice(scope.length).replace(/[?#].*$/, '') : null;

/** Everything on the shelf, for the page. Empty where the browser keeps nothing for it. */
export async function onShelf(): Promise<Set<string>> {
  const out = new Set<string>();
  if (typeof caches === 'undefined') return out;
  try {
    const scope = here();
    const name = shelfName(scope);
    // Opening would make one.
    if (!(await caches.has(name))) return out;
    for (const r of await (await caches.open(name)).keys()) out.add(nameIn(scope, r.url) ?? r.url);
  } catch {
    // Not allowed here.
  }
  return out;
}

export async function takeOff(files: readonly string[]): Promise<void> {
  const scope = here();
  const c = await caches.open(shelfName(scope));
  await Promise.all(files.map((f) => c.delete(scope + f)));
}
