/**
 * The service worker: it answers the page's requests from the shelf, and from the network what is not there yet.
 *
 * - What has a mark of its contents in the name (assets/, data/) comes from the shelf first and is put there on its way
 *   through. No answer can be out of date.
 * - The page itself comes from the network first, so a new release shows as soon as it did without a worker. Only when
 *   the host cannot be reached, or lets the player wait, the page on the shelf opens. It is put there by `install`, and
 *   only once the whole program it names lies beside it.
 * - Nothing here changes a page that is open. Files of an older release stay until no page of it is left.
 *
 * It is built apart from the game and written to sw.js by tools/stamp.ts, with the list of files of its release.
 */
import { nameIn, shelfName, type Answer, type Ask, type Trouble } from './shelf.ts';

export interface Release {
  /** The program and what every visit asks for: without these no page may open from the shelf. */
  code: string[];
  /** Files with a fixed name, asked for anew while there is a network. */
  fixed: string[];
}

/* The types of a service worker cannot stand beside those of a page, so what is used here is written down. */
interface Event {
  waitUntil(p: Promise<unknown>): void;
}
interface FetchEvent extends Event {
  readonly request: Request;
  readonly preloadResponse?: Promise<Response | undefined>;
  respondWith(r: Promise<Response>): void;
}
interface MessageEvent extends Event {
  readonly data: Ask;
  readonly ports: readonly { postMessage(a: Answer): void }[];
}
export interface Scope {
  readonly registration: {
    readonly scope: string;
    readonly active: unknown;
    readonly installing: unknown;
    readonly waiting: unknown;
    readonly navigationPreload?: { enable(): Promise<void> };
  };
  readonly clients: {
    claim(): Promise<void>;
    matchAll(o: { type: 'window'; includeUncontrolled: boolean }): Promise<readonly unknown[]>;
  };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', f: (e: Event) => void): void;
  addEventListener(type: 'fetch', f: (e: FetchEvent) => void): void;
  addEventListener(type: 'message', f: (e: MessageEvent) => void): void;
}

/** Bytes left free for the player's record, which comes before any hole. */
const SPARE = 60e6;
const LASTING = /^(assets|data)\//;
/** What a host answers that is broken, overrun or out of its allowance. A login or a "not found" is for the player to see. */
const down = (status: number): boolean => status >= 500 || status === 402 || status === 429;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Milliseconds. `settle`: a new release leaves the line to the page that is just starting. `patience`: how long the page may be on its way. */
export const WAITS = { settle: 10_000, patience: 3000 };

export function attend(scope: Scope, release: Release, waits = WAITS): void {
  const root = scope.registration.scope;
  const shelf = () => caches.open(shelfName(root));
  const code = new Set(release.code);
  const fixed = new Set(release.fixed);

  let asked = -Infinity;
  let roomy = true;
  /** Is there room beside the record? Asked every ten seconds at most, since a hole is two dozen files. */
  const room = async (): Promise<boolean> => {
    if (Date.now() - asked > 10_000) {
      asked = Date.now();
      const { quota, usage } = await navigator.storage.estimate().catch(() => ({}) as StorageEstimate);
      roomy = quota === undefined || quota - (usage ?? 0) > SPARE;
    }
    return roomy;
  };

  /** Some hosts send the page in place of a file they do not have. */
  const fit = (r: Response, name: string): boolean =>
    r.status === 200 && !(LASTING.test(name) && /^text\/html/.test(r.headers.get('content-type') ?? ''));

  /** Fetch a file and put it on the shelf. The browser may still have it from the visit, and then it costs nothing. */
  const store = async (c: Cache, name: string, cache: RequestCache = 'default'): Promise<void> => {
    const get = (cache: RequestCache) => fetch(root + name, { cache, priority: 'low' });
    let r = await get(cache);
    // A "not found" may have been kept as long as the file itself.
    if (!fit(r, name)) r = await get('reload');
    if (!fit(r, name))
      throw new Error(`${name}: HTTP ${r.status}`, { cause: r.status === 404 ? 'gone' : 'away' });
    await c.put(root + name, r);
  };
  const troubleOf = (e: unknown): Trouble => {
    const { name, cause } = e as Error;
    return name === 'QuotaExceededError' ? 'full' : cause === 'gone' ? 'gone' : 'away';
  };
  const lacking = async (c: Cache, names: readonly string[]): Promise<string[]> => {
    const there = new Set((await c.keys()).map((r) => nameIn(root, r.url)));
    return names.filter((f) => !there.has(f));
  };
  /** Three at a time. */
  const each = async (names: readonly string[], f: (name: string) => Promise<void>): Promise<void> => {
    const rest = [...names];
    const one = async () => {
      for (let n = rest.shift(); n !== undefined; n = rest.shift()) await f(n);
    };
    await Promise.all([one(), one(), one()]);
  };

  /** All of the program, then the page. When anything is missing the release before stays as it is, and the next visit tries again. */
  const install = async (): Promise<void> => {
    if (scope.registration.active) await wait(waits.settle);
    if (!(await room())) throw new Error('No room beside the record');
    const c = await shelf();
    await each(await lacking(c, release.code), (f) => store(c, f));
    await each(release.fixed, (f) => store(c, f, 'no-cache'));
    const r = await fetch(root, { cache: 'no-cache' });
    const text = await r.clone().text();
    // Yet another release may have come out since this worker was fetched. Its own worker follows.
    const names = [...text.matchAll(/(?:src|href)="\.\/((?:assets|data)\/[^"]+)"/g)].map((m) => m[1]!);
    if (r.status !== 200 || !names.length || !names.every((f) => code.has(f)))
      throw new Error('The page is of another release');
    if ((await lacking(c, release.code)).length) throw new Error('The program is not whole');
    // An answer that was sent on from another address may not be given for a page.
    await c.put(root, r.redirected ? new Response(text, { headers: r.headers }) : r);
    await scope.skipWaiting();
  };

  const page = async (e: FetchEvent): Promise<Response> => {
    const kept = shelf()
      .then((c) => c.match(root, { ignoreVary: true }))
      .catch(() => undefined);
    const net = (async () => (await e.preloadResponse) ?? (await fetch(e.request)))();
    e.waitUntil(net.catch(() => {}));
    try {
      const r = await Promise.race([net, wait(waits.patience).then(async () => (await kept) ?? net)]);
      return down(r.status) ? ((await kept) ?? r) : r;
    } catch (why) {
      const own = await kept;
      if (own) return own;
      throw why;
    }
  };

  const lasting = async (e: FetchEvent, name: string): Promise<Response> => {
    const c = await shelf().catch(() => null);
    const kept = () => c?.match(root + name, { ignoreVary: true }).catch(() => undefined);
    // The page asks past every store when what it got was of no use.
    const again = e.request.cache === 'reload';
    const own = again ? undefined : await kept();
    if (own) return own;
    let r: Response;
    try {
      r = await fetch(e.request);
    } catch (why) {
      const own = again ? await kept() : undefined;
      if (own) return own;
      throw why;
    }
    if (c && fit(r, name)) {
      const copy = r.clone();
      e.waitUntil(
        room()
          .then((yes) => (yes ? c.put(root + name, copy) : copy.body?.cancel()))
          .catch(() => {}),
      );
    }
    return r;
  };

  const latest = async (e: FetchEvent, name: string): Promise<Response> => {
    const kept = async () => (await shelf()).match(root + name, { ignoreVary: true });
    try {
      const r = await fetch(e.request);
      return down(r.status) ? ((await kept()) ?? r) : r;
    } catch (why) {
      const own = await kept();
      if (own) return own;
      throw why;
    }
  };

  const keep = async (files: readonly string[]): Promise<Answer> => {
    const c = await shelf();
    const lack = await lacking(c, files);
    const kept = files.filter((f) => !lack.includes(f));
    if (lack.length && !(await room())) return { kept, trouble: 'full' };
    let trouble: Trouble | null = null;
    await each(lack, async (f) => {
      if (trouble) return;
      try {
        await store(c, f);
        kept.push(f);
      } catch (e) {
        trouble = troubleOf(e);
      }
    });
    return { kept, trouble };
  };

  /** Clear away what no release needs that a page may still be open of. */
  const tidy = async (from: string, data: readonly string[]): Promise<void> => {
    const { installing, waiting } = scope.registration;
    // The page is of another release than this worker, or the next one is being put up.
    if (!code.has(from) || installing || waiting) return;
    if ((await scope.clients.matchAll({ type: 'window', includeUncontrolled: true })).length > 1) return;
    const c = await shelf();
    const stay = new Set([...code, ...fixed, ...data, '']);
    for (const r of await c.keys()) if (!stay.has(nameIn(root, r.url) ?? '-')) await c.delete(r);
  };

  scope.addEventListener('install', (e) => e.waitUntil(install()));
  scope.addEventListener('activate', (e) =>
    e.waitUntil(
      Promise.all([
        // The page is asked for while the worker is still waking up.
        scope.registration.navigationPreload?.enable().catch(() => {}),
        // The first visit goes on under this worker, so the next hole is kept as well.
        scope.clients.claim(),
      ]),
    ),
  );
  scope.addEventListener('fetch', (e) => {
    const { method, url, mode, cache, headers } = e.request;
    const name = nameIn(root, url);
    // `no-store` asks what the host has now (src/course/files.ts).
    if (method !== 'GET' || name === null || cache === 'no-store' || headers.has('range')) return;
    if (mode === 'navigate' && (name === '' || name === 'index.html')) e.respondWith(page(e));
    else if (LASTING.test(name)) e.respondWith(lasting(e, name));
    else if (fixed.has(name)) e.respondWith(latest(e, name));
  });
  scope.addEventListener('message', (e) => {
    const m = e.data;
    const answer = (a: Answer) => e.ports[0]?.postMessage(a);
    const work =
      m.do === 'keep'
        ? keep(m.files)
        : tidy(m.from, m.data).then((): Answer => ({ kept: [], trouble: null }));
    e.waitUntil(work.catch((why): Answer => ({ kept: [], trouble: troubleOf(why) })).then(answer));
  });
}
