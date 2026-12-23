/**
 * Where a file of public/ is asked for. The build (tools/stamp.ts) keeps these files under data/ and writes a mark of
 * its contents into each name, so a browser may keep a file for good, and a program never gets a file of another
 * release: the host no longer has the name, which is an error and not other bytes. Without marks, in development, in
 * the tests and in the packed build, the plain name is asked for.
 */
declare const __MARKS__: Record<string, string> | undefined;
const marks: Record<string, string> = typeof __MARKS__ === 'undefined' ? {} : __MARKS__;

const marked = (path: string): boolean => path in marks;

/** Address of a file under public/, e.g. "holes/x/hole.json". */
export const fileUrl = (path: string): string => new URL(marked(path) ? `data/${path.replace(/(?=\.[^.]+$)/, `-${marks[path]}`)}` : path, document.baseURI).href;

/** A fault that asking again will not mend. */
class Refused extends Error {}
/** Answers of a host that is only slow or asked too often. */
const BUSY = [408, 429];
/** Pauses before asking again, milliseconds. */
const PAUSES = [500, 2000];

let replaced = false;
/** The host no longer has a file this build was published with: a newer release has taken its place. */
export const outdated = (): boolean => replaced;

/** Phones lose their connection for a moment all the time: what failed is asked for twice more. `turn` counts from 0. */
export async function again<T>(f: (turn: number) => Promise<T>, pauses: readonly number[] = PAUSES): Promise<T> {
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
  throw new (r.status < 500 && !BUSY.includes(r.status) && !gone ? Refused : Error)(`${path}: HTTP ${r.status}`);
}

/** A file under public/, read as `read` says; the connection may also break while reading. */
export const load = <T>(path: string, read: (r: Response) => Promise<T>): Promise<T> => again(async (turn) => read(await ask(path, turn)));

/** The same for what fetches by address itself, as three.js does with pictures. It does not say why it failed, so the second turn finds out. */
export const loadBy = <T>(path: string, f: (url: string) => Promise<T>): Promise<T> =>
  again(async (turn) => {
    if (turn) await (await ask(path, turn)).arrayBuffer();
    return f(fileUrl(path));
  });
