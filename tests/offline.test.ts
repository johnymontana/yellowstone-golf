/** Play without a network: which files a hole needs, what the page puts away, and what the worker answers. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { placeOf, RELEASE } from '../src/course/files.ts';
import { holeOf, wanted, whole } from '../src/offline/holes.ts';
import { Keeper, type Needs } from '../src/offline/keeper.ts';
import { nameIn, shelfName, type Answer, type Ask } from '../src/offline/shelf.ts';
import { attend, type Release, type Scope } from '../src/offline/worker.ts';
import { QUALITY, type Tier } from '../src/render/quality.ts';
import { sheetsFor } from '../src/render/rock.ts';
import type { HoleJson } from '../src/course/types.ts';

const TIERS: Tier[] = ['low', 'medium', 'high'];
const files = readdirSync('public', { recursive: true, encoding: 'utf8' })
  .map((f) => f.replaceAll('\\', '/'))
  .filter((f) => /^(audio|fonts|graph|holes|maps|models|textures)\/.+\.(?!txt)\w+$/.test(f))
  .sort();

describe('the files a picture needs', () => {
  /** What the program asks for by quality: src/render/assets.ts, rock-sheets.ts, golfer.ts, grass-items.ts, sector.ts. */
  const asked = (t: Tier): string[] => {
    const s = QUALITY[t].detailSize;
    const holes = readdirSync('public/holes').filter((id) => existsSync(`public/holes/${id}/hole.json`));
    return [
      'textures/ground-512-color.webp',
      ...['color', 'surface', 'relief'].map((f) => `textures/ground-${s}-${f}.webp`),
      ...['a', 'b'].map((who) => `models/golfer-${who}${t === 'low' ? '-lo' : ''}.glb`),
      ...(t === 'low' ? [] : ['textures/flora-rock-normal.webp']),
      ...holes.flatMap((id) => {
        const j = JSON.parse(readFileSync(`public/holes/${id}/hole.json`, 'utf8')) as HoleJson;
        return [
          ...(j.rock?.length ? sheetsFor(j.rock) : []).flatMap((n) =>
            ['tone', 'form'].map((p) => `textures/rock-${s}-${n}-${p}.webp`),
          ),
          ...(j.sector && t !== 'low'
            ? ['sector.bin', 'sectorlight.bin', 'sector.webp'].map((f) => `holes/${id}/${f}`)
            : []),
        ];
      }),
    ];
  };
  it('are all kept, those of the levels below too', () => {
    for (const [i, t] of TIERS.entries())
      for (const lower of TIERS.slice(0, i + 1))
        for (const f of asked(lower)) {
          expect(files, f).toContain(f);
          expect(wanted(f, t), `${f} at ${t}`).toBe(true);
        }
  });
  it('and nothing that only a finer one asks for', () => {
    expect(files.filter((f) => !wanted(f, 'high'))).toEqual([]);
    const not = (t: Tier) => new Set(files.filter((f) => !wanted(f, t)).map((f) => f.replace(/\w+$/, '')));
    const own = new Set(asked('low').map((f) => f.replace(/\w+$/, '')));
    for (const f of not('low')) expect(own, f).not.toContain(f);
    expect([...not('medium')].every((f) => f.includes('-1024-'))).toBe(true);
    // 17 MB of finer textures alone.
    expect(not('low').size).toBeGreaterThan(not('medium').size);
  });
});

describe('a whole hole', () => {
  const list = ['a', 'b']
    .flatMap((id) => ['hole.json', 'height.bin', 'map.json', 'map-wide.webp'].map((f) => `holes/${id}/${f}`))
    .concat('holes/b/sector.webp', 'holes/index.json', 'audio/elk.mp3');
  it('has every file but its map, and at low quality needs no mountain of its own', () => {
    expect(holeOf('holes/index.json')).toBeNull();
    const but =
      (...gone: string[]) =>
      (f: string) =>
        !gone.some((g) => f.includes(g));
    expect([...whole(list, 'low', but('map', 'sector', 'audio'))]).toEqual(['a', 'b']);
    expect([...whole(list, 'medium', but('map', 'sector'))]).toEqual(['a']);
    expect([...whole(list, 'low', but('a/height'))]).toEqual(['b']);
    expect([...whole(list, 'low', () => false)]).toEqual([]);
  });
});

describe('the keeper', () => {
  const big = 1e6;
  const table: [string, number][] = [
    ['audio/elk.mp3', 1e5],
    ['textures/ground-1024-color.webp', 4 * big],
    ['textures/ground-512-color.webp', big],
    ['maps/park.json', 1e5],
    ['models/animal-elk.glb', 1e5],
    ['maps/survey-4096-00.webp', 1e5],
    ...['a', 'b', 'c'].flatMap((id): [string, number][] => [
      [`holes/${id}/hole.json`, 1e4],
      [`holes/${id}/light.bin`, 3 * big],
      [`holes/${id}/map.webp`, 5e5],
    ]),
  ];
  let shelf: Set<string>;
  let asked: string[];
  let loads: (readonly string[])[];
  let tidied: number;
  let answer: (files: readonly string[]) => Answer;
  const keeperWith = (o: Partial<Needs> = {}) =>
    new Keeper({
      tier: 'low',
      files: table.map(([f]) => f),
      sizes: table.map(([, n]) => n),
      asked: () => asked.splice(0),
      busy: () => false,
      playing: () => false,
      frugal: () => false,
      shelf: () => Promise.resolve(new Set(shelf)),
      ask: (a: Ask) => {
        if (a.do === 'tidy') tidied++;
        if (a.do !== 'keep') return Promise.resolve({ kept: [], trouble: null });
        loads.push(a.files);
        const r = answer(a.files);
        for (const f of r.kept) shelf.add(f);
        return Promise.resolve(r);
      },
      later: () => Promise.resolve(),
      changed: () => {},
      ...o,
    });
  const a = ['holes/a/hole.json', 'holes/a/light.bin'];
  beforeEach(() => {
    vi.stubGlobal('document', { baseURI: 'https://host/golf/' });
    shelf = new Set();
    asked = [];
    loads = [];
    tidied = 0;
    answer = (files) => ({ kept: [...files], trouble: null });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('puts away what was asked for and nothing else while only the title was seen', async () => {
    const k = keeperWith();
    asked = [...a, 'audio/elk.mp3'];
    await k.tend();
    expect([...shelf].sort()).toEqual(['audio/elk.mp3', ...a]);
    expect([...k.holes]).toEqual(['a']);
    expect(k.bytes.kept).toBe(3.11e6);
    expect(tidied).toBe(1);
  });

  it('adds the maps, every animal and every sound in a round, but not on a line that costs', async () => {
    asked = [...a];
    await keeperWith({ playing: () => true, frugal: () => true }).tend();
    expect([...shelf].sort()).toEqual(a);
    await keeperWith({ playing: () => true }).tend();
    expect(shelf).toContain('holes/a/map.webp');
    // Of the park map all but the closest sheets, what comes by chance, and nothing of another hole.
    expect([...shelf].filter((f) => !f.startsWith('holes/a/')).sort()).toEqual([
      'audio/elk.mp3',
      'maps/park.json',
      'models/animal-elk.glb',
    ]);
  });

  it('fetches all on a wish, shared files first, hole by hole, without what only a finer picture needs', async () => {
    const k = keeperWith();
    k.keepAll(true);
    await vi.waitFor(() => expect(k.holes.size).toBe(3));
    await vi.waitFor(() => expect(tidied).toBe(1));
    expect(loads.flat().slice(0, 2)).toEqual(['audio/elk.mp3', 'textures/ground-512-color.webp']);
    expect(loads.flat().filter(holeOf).map(holeOf).join('')).toBe('aaabbbccc');
    expect(shelf).not.toContain('textures/ground-1024-color.webp');
    // One message is two megabytes, or one file.
    for (const l of loads)
      expect(l.length === 1 || l.reduce((n, f) => n + new Map(table).get(f)!, 0) <= 2e6).toBe(true);
    expect(k.bytes.left).toBe(0);
    expect(k.busy).toBe(false);
    // The wish is for good: another visit goes on with it.
    shelf.delete('holes/b/light.bin');
    const next = keeperWith();
    expect(next.all).toBe(true);
    await next.tend();
    expect(next.holes.size).toBe(3);
    next.keepAll(false);
  });

  it('leaves the line to a hole that is loading', async () => {
    vi.useFakeTimers();
    let busy = true;
    asked = [...a];
    const done = keeperWith({ busy: () => busy }).tend();
    await vi.advanceTimersByTimeAsync(5000);
    expect(loads).toEqual([]);
    busy = false;
    await vi.advanceTimersByTimeAsync(1000);
    await done;
    expect(loads.length).toBeGreaterThan(0);
    vi.useRealTimers();
  });

  it('gives the wish up when the device is full, and says so', async () => {
    answer = (files) => ({ kept: files.filter((f) => !f.includes('/b/')), trouble: files.some((f) => f.includes('/b/')) ? 'full' : null }); // prettier-ignore
    const k = keeperWith();
    k.keepAll(true);
    await vi.waitFor(() => expect(k.trouble).toBe('full'));
    expect(k.all).toBe(false);
    expect([...k.holes]).toEqual(['a']);
    expect(tidied).toBe(0);
  });

  it('waits for the network a few times, then until it is called again', async () => {
    answer = () => ({ kept: [], trouble: 'away' });
    asked = [...a];
    const k = keeperWith();
    await k.tend();
    expect(loads.length).toBe(5);
    expect(k.trouble).toBe('away');
    answer = (files) => ({ kept: [...files], trouble: null });
    await k.tend();
    expect([...k.holes]).toEqual(['a']);
    expect(k.trouble).toBeNull();
  });

  it('stops at once when the host has a newer release', async () => {
    answer = () => ({ kept: [], trouble: 'gone' });
    asked = [...a];
    const k = keeperWith();
    await k.tend();
    expect(loads.length).toBe(1);
    expect(k.trouble).toBe('gone');
  });

  it('takes the holes off, but not the one on the screen, and does not fetch them again', async () => {
    const drop = vi.fn((url: string) => Promise.resolve(shelf.delete(nameIn('https://host/golf/', url)!)));
    vi.stubGlobal('caches', { open: () => Promise.resolve({ delete: drop }) });
    const k = keeperWith({ playing: () => true });
    k.keepAll(true);
    await vi.waitFor(() => expect(tidied).toBe(1));
    await k.clear('b');
    expect([...k.holes]).toEqual(['b']);
    await k.tend();
    expect([...shelf].filter(holeOf).every((f) => holeOf(f) === 'b')).toBe(true);
    expect(shelf).toContain('audio/elk.mp3');
    expect(k.all).toBe(false);
  });

  it('fetches anew what a release changed of the shared files, and of a hole when it is little', async () => {
    vi.resetModules();
    vi.stubGlobal('__MARKS__', Object.fromEntries(table.map(([f]) => [f, '22222222'])));
    const now = await import('../src/offline/keeper.ts');
    const { placeOf } = await import('../src/course/files.ts');
    const old = (f: string) => placeOf(f).replace('22222222', '11111111');
    const had = [
      'textures/ground-512-color.webp',
      'holes/a/hole.json',
      'holes/b/hole.json',
      'holes/b/light.bin',
    ];
    shelf = new Set([...had.map(old), placeOf('holes/a/light.bin')]);
    const need = (keeperWith({ playing: () => true }) as unknown as { need: Needs }).need;
    const k = new now.Keeper(need);
    await k.tend();
    // Hole a lacked its card and its map. Hole b would be three megabytes: it is kept again when it is played.
    expect(loads.flat().sort()).toEqual(
      [
        'audio/elk.mp3',
        'holes/a/hole.json',
        'holes/a/map.webp',
        'maps/park.json',
        'models/animal-elk.glb',
        'textures/ground-512-color.webp',
      ].map(placeOf),
    );
    expect([...k.holes]).toEqual(['a']);
  });

  it('knows its own release by an address inside the game', () => {
    expect(RELEASE).toMatch(/course\/files\.ts/);
    expect(placeOf('audio/elk.mp3')).toBe('audio/elk.mp3');
  });
});

/* The worker, on a host and a shelf made of maps. */
describe('the worker', () => {
  const root = 'https://host/golf/';
  const HTML = (js: string) =>
    `<link rel="stylesheet" href="./data/fonts/fonts-00000001.css"><script type="module" src="./assets/${js}"></script>`;
  const release: Release = {
    code: ['assets/main-1.js', 'assets/engine-1.wasm', 'data/fonts/fonts-00000001.css'],
    fixed: ['licenses.txt'],
  };
  /** What the host has. A number is a status without contents. */
  let host: Map<string, string | number>;
  let online: boolean;
  let fetched: { name: string; cache: string }[];
  let quota: { quota: number; usage: number };
  let shelves: Map<string, Map<string, Response>>;
  /** Fails when it is written to. */
  let full: boolean;

  const typeOf = (name: string, body: string) =>
    name === '' || body.startsWith('<') ? 'text/html; charset=utf-8' : 'application/octet-stream';

  beforeEach(() => {
    host = new Map<string, string | number>([
      ['', HTML('main-1.js')],
      ['assets/main-1.js', 'main'],
      ['assets/engine-1.wasm', 'engine'],
      ['data/fonts/fonts-00000001.css', 'type'],
      ['data/holes/a/hole-0000000a.json', 'hole a'],
      ['licenses.txt', 'licences'],
    ]);
    online = true;
    full = false;
    fetched = [];
    quota = { quota: 1e9, usage: 0 };
    shelves = new Map();
    vi.stubGlobal('fetch', async (what: string | { url: string; cache?: string }, o?: RequestInit) => {
      const name = nameIn(root, typeof what === 'string' ? what : what.url)!;
      fetched.push({ name, cache: o?.cache ?? (typeof what === 'string' ? 'default' : what.cache!) });
      if (!online) throw new TypeError('Failed to fetch');
      const body = host.get(name) ?? 404;
      return typeof body === 'number'
        ? new Response('no', { status: body, headers: { 'content-type': 'text/plain' } })
        : new Response(body, { headers: { 'content-type': typeOf(name, body) } });
    });
    vi.stubGlobal('caches', {
      open: async (n: string) => {
        const m = shelves.get(n) ?? new Map<string, Response>();
        shelves.set(n, m);
        return {
          match: async (url: string) => m.get(url)?.clone(),
          put: async (url: string, r: Response) => {
            if (full) throw new DOMException('no room', 'QuotaExceededError');
            m.set(url, r);
          },
          keys: async () => [...m.keys()].map((url) => ({ url })),
          delete: async (r: { url: string } | string) => m.delete(typeof r === 'string' ? r : r.url),
        };
      },
    });
    vi.stubGlobal('navigator', { storage: { estimate: async () => quota } });
  });
  afterEach(() => vi.unstubAllGlobals());

  const shelf = () => [...(shelves.get(shelfName(root))?.keys() ?? [])].map((u) => nameIn(root, u)).sort();

  /** A worker of a release, and ways to send it what a browser would. */
  function worker(r = release, o: { active?: boolean; pages?: number; installing?: boolean } = {}) {
    const on = new Map<string, (e: never) => void>();
    let skipped = false;
    const scope = {
      registration: {
        scope: root,
        active: o.active ? {} : null,
        installing: o.installing ? {} : null,
        waiting: null,
      },
      clients: { claim: async () => {}, matchAll: async () => Array.from({ length: o.pages ?? 1 }) },
      skipWaiting: async () => void (skipped = true),
      addEventListener: (type: string, f: (e: never) => void) => void on.set(type, f),
    } as unknown as Scope;
    attend(scope, r, { settle: 0, patience: 30 });
    const send = async (type: string, e: object = {}) => {
      const waits: Promise<unknown>[] = [];
      on.get(type)!({ ...e, waitUntil: (p: Promise<unknown>) => waits.push(p) } as never);
      await Promise.all(waits);
    };
    return {
      skipped: () => skipped,
      install: () => send('install'),
      /** Undefined when the worker leaves the request to the browser. */
      get: async (name: string, o: { cache?: string; mode?: string; method?: string } = {}) => {
        let answer: Promise<Response> | undefined;
        const request = { url: root + name, method: 'GET', mode: 'cors', cache: 'default', headers: new Headers(), ...o }; // prettier-ignore
        const sent = send('fetch', { request, respondWith: (r: Promise<Response>) => (answer = r) });
        const r = await answer;
        await sent;
        return r;
      },
      ask: async (m: Ask) => {
        let a: Answer | undefined;
        await send('message', { data: m, ports: [{ postMessage: (x: Answer) => (a = x) }] });
        return a!;
      },
    };
  }
  const page = { mode: 'navigate' };

  it('puts the program away and then the page, and opens without a host', async () => {
    const w = worker();
    await w.install();
    expect(w.skipped()).toBe(true);
    expect(shelf()).toEqual(['', ...release.code, ...release.fixed].sort());
    online = false;
    expect(await (await w.get('', page))!.text()).toBe(HTML('main-1.js'));
    expect(await (await w.get('?from=home', page))!.text()).toBe(HTML('main-1.js'));
    expect(await (await w.get('assets/main-1.js'))!.text()).toBe('main');
    expect(await (await w.get('licenses.txt'))!.text()).toBe('licences');
  });

  it('puts no page away beside half a program, or one of another release', async () => {
    host.delete('assets/engine-1.wasm');
    const w = worker();
    await expect(w.install()).rejects.toThrow('engine');
    expect(shelf()).not.toContain('');
    host.set('assets/engine-1.wasm', 'engine');
    host.set('', HTML('main-2.js'));
    await expect(worker().install()).rejects.toThrow('another release');
    expect(shelf()).not.toContain('');
    expect(w.skipped()).toBe(false);
  });

  it('gives the newest page while there is a network, and its own when the host is slow, broken or closed', async () => {
    const w = worker();
    await w.install();
    host.set('', 'new');
    expect(await (await w.get('', page))!.text()).toBe('new');
    for (const s of [500, 503, 402, 429]) {
      host.set('', s);
      expect(await (await w.get('', page))!.text(), String(s)).toBe(HTML('main-1.js'));
    }
    // A login or a "not found" is for the player to see.
    for (const s of [401, 404]) {
      host.set('', s);
      expect((await w.get('', page))!.status).toBe(s);
    }
    const quick = globalThis.fetch;
    vi.stubGlobal('fetch', async (...a: Parameters<typeof fetch>) => {
      await new Promise((r) => setTimeout(r, 200));
      return quick(...a);
    });
    host.set('', 'late');
    expect(await (await w.get('', page))!.text()).toBe(HTML('main-1.js'));
  });

  it('keeps what passes through, and asks for it no more', async () => {
    const w = worker();
    const name = 'data/holes/a/hole-0000000a.json';
    expect(await (await w.get(name))!.text()).toBe('hole a');
    expect(shelf()).toEqual([name]);
    fetched = [];
    expect(await (await w.get(name))!.text()).toBe('hole a');
    expect(fetched).toEqual([]);
  });

  it('keeps no error, and no page in place of a file', async () => {
    const w = worker();
    expect((await w.get('data/holes/b/hole-0000000b.json'))!.status).toBe(404);
    host.set('data/holes/b/hole-0000000b.json', '<!doctype html>');
    expect((await w.get('data/holes/b/hole-0000000b.json'))!.status).toBe(200);
    expect(shelf()).toEqual([]);
  });

  it('asks the host when the page wants to know better, and lets a broken line look like one', async () => {
    const w = worker();
    const name = 'data/holes/a/hole-0000000a.json';
    await w.get(name);
    host.set(name, 'mended');
    expect(await (await w.get(name, { cache: 'reload' }))!.text()).toBe('mended');
    expect(await (await w.get(name))!.text()).toBe('mended');
    expect(await w.get('assets/main-1.js', { cache: 'no-store' })).toBeUndefined();
    online = false;
    expect(await (await w.get(name, { cache: 'reload' }))!.text()).toBe('mended');
    await expect(w.get('data/holes/b/hole-0000000b.json')).rejects.toThrow('Failed to fetch');
  });

  it('leaves alone what is not its own', async () => {
    const w = worker();
    expect(await w.get('robots.txt')).toBeUndefined();
    expect(await w.get('assets/main-1.js', { method: 'HEAD' })).toBeUndefined();
    expect(await w.get('sub/', page)).toBeUndefined();
  });

  it('fetches what the page asks for, and says why it could not', async () => {
    const w = worker();
    const a = 'data/holes/a/hole-0000000a.json';
    expect(await w.ask({ do: 'keep', files: [a] })).toEqual({ kept: [a], trouble: null });
    fetched = [];
    expect(await w.ask({ do: 'keep', files: [a] })).toEqual({ kept: [a], trouble: null });
    expect(fetched).toEqual([]);
    const b = 'data/holes/b/hole-0000000b.json';
    expect(await w.ask({ do: 'keep', files: [a, b] })).toEqual({ kept: [a], trouble: 'gone' });
    // The browser may have kept the "not found" itself.
    expect(fetched.map((f) => f.cache)).toEqual(['default', 'reload']);
    host.set(b, 'hole b');
    online = false;
    expect(await w.ask({ do: 'keep', files: [b] })).toEqual({ kept: [], trouble: 'away' });
    online = true;
    full = true;
    expect(await w.ask({ do: 'keep', files: [b] })).toEqual({ kept: [], trouble: 'full' });
  });

  it('leaves room for the record', async () => {
    quota = { quota: 1e8, usage: 5e7 };
    const w = worker();
    const a = 'data/holes/a/hole-0000000a.json';
    expect(await w.ask({ do: 'keep', files: [a] })).toEqual({ kept: [], trouble: 'full' });
    expect(await (await w.get(a))!.text()).toBe('hole a');
    expect(shelf()).toEqual([]);
    await expect(worker().install()).rejects.toThrow('room');
  });

  describe('when a new release is out', () => {
    const next: Release = {
      code: ['assets/main-2.js', 'assets/engine-1.wasm', 'data/fonts/fonts-00000001.css'],
      fixed: ['licenses.txt'],
    };
    beforeEach(async () => {
      const w = worker();
      await w.install();
      await w.get('data/holes/a/hole-0000000a.json');
      host.delete('assets/main-1.js');
      host.set('assets/main-2.js', 'main 2');
      host.set('', HTML('main-2.js'));
      fetched = [];
    });
    const tidy = { do: 'tidy', data: ['data/holes/a/hole-0000000a.json'] } as const;

    it('fetches only what is new, and the page of the old one goes on', async () => {
      const w = worker(next, { active: true });
      await w.install();
      expect(fetched.map((f) => f.name)).toEqual(['assets/main-2.js', 'licenses.txt', '']);
      expect(await (await w.get('assets/main-1.js'))!.text()).toBe('main');
      online = false;
      expect(await (await w.get('', page))!.text()).toBe(HTML('main-2.js'));
    });

    it('clears the old one away when a page of the new one is the only one open', async () => {
      const w = worker(next, { active: true });
      await w.install();
      // A page of the old release asks, or another page is open, or a third release is on its way.
      await w.ask({ ...tidy, from: 'assets/main-1.js' });
      await worker(next, { pages: 2 }).ask({ ...tidy, from: 'assets/main-2.js' });
      await worker(next, { installing: true }).ask({ ...tidy, from: 'assets/main-2.js' });
      expect(shelf()).toContain('assets/main-1.js');
      await w.ask({ ...tidy, from: 'assets/main-2.js' });
      expect(shelf()).toEqual(['', ...next.code, ...next.fixed, ...tidy.data].sort());
    });

    it('stays with the old one when the new one does not come through', async () => {
      host.set('assets/main-2.js', 503);
      await expect(worker(next, { active: true }).install()).rejects.toThrow('main-2');
      online = false;
      const w = worker();
      expect(await (await w.get('', page))!.text()).toBe(HTML('main-1.js'));
      expect(await (await w.get('assets/main-1.js'))!.text()).toBe('main');
    });
  });
});
