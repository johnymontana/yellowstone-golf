/**
 * Where a file of public/ is asked for. The build (tools/stamp.ts) keeps these files under data/ and writes a mark of
 * its contents into each name, so a browser may keep a file for good, and a program never gets a file of another
 * release: the host no longer has the name, which is an error and not other bytes. Without marks, in development, in
 * the tests and in the packed build, the plain name is asked for.
 */
declare const __MARKS__: Record<string, string> | undefined;
const marks: Record<string, string> = typeof __MARKS__ === 'undefined' ? {} : __MARKS__;

const marked = (path: string): boolean => path in marks;

/** Where a file under public/ lies in this build, relative to the page. */
export const placeOf = (path: string): string =>
  marked(path) ? `data/${path.replace(/(?=\.[^.]+$)/, `-${marks[path]}`)}` : path;

/** Every file under public/ that has a mark, by its plain name; none in development, in tests and in the packed build. */
export const published = (): string[] => Object.keys(marks);
/** Address of the part of the program that holds the marks. It tells one release from another. */
export const RELEASE = import.meta.url;

const wanted = new Set<string>();
/** What has been asked for since the last call, for the copy that is played without a network (src/offline/). */
export function takeAsked(): string[] {
  const all = [...wanted];
  wanted.clear();
  return all;
}

/** Address of a file under public/, e.g. "holes/x/hole.json", for whoever is about to fetch it. */
export function fileUrl(path: string): URL {
  if (marked(path)) wanted.add(path);
  return new URL(placeOf(path), document.baseURI);
}

/** A fault that asking again will not mend. */
class Refused extends Error {}
/** Answers of a host that is only slow or asked too often. */
const BUSY = [408, 429];
/** Pauses before asking again, milliseconds. */
const PAUSES = [500, 2000];

let replaced = false;
/** The host no longer has a file or a part of the program this build was published with: a newer release has taken its place. */
export const outdated = (): boolean => replaced;

/** Phones lose their connection for a moment all the time: what failed is asked for twice more. `turn` counts from 0. */
export async function again<T>(
  f: (turn: number) => Promise<T>,
  pauses: readonly number[] = PAUSES,
): Promise<T> {
  for (const [turn, pause] of pauses.entries()) {
    try {
      return await f(turn);
    } catch (e) {
      if (e instanceof Refused) throw e;
      await new Promise((r) => setTimeout(r, pause));
    }
  }
  return f(pauses.length);
}

/**
 * From the second turn on the browser's own store is passed over: a host may allow keeping a "not found" as long as
 * the file itself, and the name can come back with an older release.
 */
async function ask(path: string, turn: number): Promise<Response> {
  const r = await fetch(fileUrl(path), turn ? { cache: 'reload' } : undefined);
  if (r.ok) return r;
  const gone = r.status === 404 && marked(path);
  if (gone && turn === PAUSES.length) replaced = true;
  throw new (r.status < 500 && !BUSY.includes(r.status) && !gone ? Refused : Error)(
    `${path}: HTTP ${r.status}`,
  );
}

/** A file under public/, read as `read` says; the connection may also break while reading. */
export const load = <T>(path: string, read: (r: Response) => Promise<T>): Promise<T> =>
  again(async (turn) => read(await ask(path, turn)));

/** The same for what fetches by address itself, as three.js does with pictures. It does not say why it failed, so the second turn finds out. */
export const loadBy = <T>(path: string, f: (url: string) => Promise<T>): Promise<T> =>
  again(async (turn) => {
    if (turn) await (await ask(path, turn)).arrayBuffer();
    return f(fileUrl(path).href);
  });

/**
 * A part of the program, imported when it is first wanted. The browser keeps a "not found" for it just as long, so
 * after a failure its address is asked for past the store, and the answer takes the old one's place. Where the browser
 * does not name the address, this file's own tells whether there is a newer release; that answer is not kept.
 */
export async function part<T>(f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    const at = /https?:\S+\.js/.exec(String(e))?.[0];
    const r = await fetch(at ?? import.meta.url, { cache: at ? 'reload' : 'no-store' }).catch(() => null);
    if (r?.status === 404) replaced = true;
    if (r?.ok) return f();
    throw e;
  }
}
