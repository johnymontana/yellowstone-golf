/** The rules a public build is held to: vercel.json, tools/check-dist.mjs, src/course/files.ts. */
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { faults } from '../tools/check-dist.mjs';
import { headersFor } from '../tools/preview-vercel.mjs';

const config = JSON.parse(readFileSync('vercel.json', 'utf8')) as unknown;
const markOf = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 8);

describe('vercel.json', () => {
  it('lets browsers keep only what has a hash in its name', () => {
    const keep = 'public, max-age=31536000, immutable';
    expect(headersFor(config, '/assets/main-AbCd1234.js')['Cache-Control']).toBe(keep);
    expect(headersFor(config, '/data/holes/midway/height-0a1b2c3d.bin')['Cache-Control']).toBe(keep);
    for (const p of [
      '/',
      '/index.html',
      '/licenses.txt',
      '/manifest.webmanifest',
      '/icons/192.png',
      '/fonts/notosans-OFL.txt',
    ])
      expect(headersFor(config, p)['Cache-Control']).toBeUndefined();
  });

  it('sends the policy with every answer, the worker included', () => {
    for (const p of ['/', '/assets/worker-AbCd1234.js', '/nothing/here']) {
      const csp = headersFor(config, p)['Content-Security-Policy']!;
      expect(csp).toContain("default-src 'none'");
      expect(csp).toContain("'wasm-unsafe-eval'");
      expect(csp).not.toMatch(/unsafe-inline|'unsafe-eval'|https?:|\*/);
    }
  });
});

describe('check-dist', () => {
  let dir = '';
  const put = (f: string, s: string) => {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), s);
  };
  /** A file under data/, on the program's list. */
  const listed: string[] = [];
  const data = (f: string, s: string) => {
    put(`data/${f.replace(/(?=\.[^.]+$)/, `-${markOf(s)}`)}`, s);
    listed.push(`"${f}":"${markOf(s)}"`);
  };
  const program = () => put('assets/main-AbCd1234.js', `const m={${listed.join()}}`);
  const worker = (...names: string[]) => put('sw.js', `attend("${names.join()}".split(","))`);
  const at = (f: string, s: string) => join(dir, `data/${f.replace(/(?=\.[^.]+$)/, `-${markOf(s)}`)}`);

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dist-'));
    listed.length = 0;
    data('holes/index.json', '[{"id":"a"}]');
    data('holes/a/hole.json', '{"rings":{"ring4":{},"ring32":{}}}');
    for (const f of [
      'height.bin',
      'trees.bin',
      'masks.bin',
      'cover.bin',
      'light.bin',
      'surface.bin',
      'albedo.webp',
      'canopy4.bin',
      'ringlight.bin',
      'ring4.bin',
      'ring4.webp',
      'ring32.bin',
      'ring32.webp',
      'map.json',
      'map.webp',
      'map-wide.webp',
    ])
      data(`holes/a/${f}`, f);
    data('fonts/x.woff2', 'type');
    put('fonts/x-OFL.txt', 'licence');
    put('licenses.txt', 'See fonts/x-OFL.txt.');
    put(
      'index.html',
      '<link rel="manifest" href="./manifest.webmanifest"><script type="module" crossorigin src="./assets/main-AbCd1234.js"></script>',
    );
    put('manifest.webmanifest', '{"icons":[{"src":"icons/192.png"}]}');
    for (const f of [
      'robots.txt',
      'card.jpg',
      'icons/icon.svg',
      'icons/180.png',
      'icons/192.png',
      'icons/512.png',
    ])
      put(f, f);
    program();
    worker('assets/main-AbCd1234.js');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('passes a whole build', () => {
    expect(faults(dir)).toEqual([]);
  });

  it('names what a hole lacks', () => {
    rmSync(at('holes/a/ring4.bin', 'ring4.bin'));
    rmSync(at('holes/a/map.webp', 'map.webp'));
    expect(faults(dir)).toEqual(['holes/a/ lacks map.webp, ring4.bin']);
  });

  it('asks for the farthest ring only of a hole that has one', () => {
    rmSync(at('holes/a/hole.json', '{"rings":{"ring4":{},"ring32":{}}}'));
    data('holes/a/hole.json', '{"rings":{"ring4":{},"ring32":{},"ring128":{}}}');
    program();
    expect(faults(dir)).toEqual(['holes/a/ lacks ring128.bin, ring128.webp, ringwater.bin']);
  });

  it('finds a hole that is not on the list, and one that is only there', () => {
    data('holes/b/hole.json', '{}');
    rmSync(at('holes/index.json', '[{"id":"a"}]'));
    data('holes/index.json', '[{"id":"a"},{"id":"c"}]');
    program();
    expect(faults(dir)).toEqual([
      'holes/c/ is on the list and has no hole.json',
      `data/holes/b/hole-${markOf('{}')}.json is of a hole that is not on the list`,
    ]);
  });

  it('finds a name without a hash, a changed file and one the program does not know', () => {
    renameSync(join(dir, 'assets/main-AbCd1234.js'), join(dir, 'assets/main.js'));
    put('index.html', '<script type="module" src="./assets/main.js"></script>');
    writeFileSync(at('holes/a/height.bin', 'height.bin'), 'other');
    put(`data/models/new-${markOf('m')}.glb`, 'm');
    worker('assets/main.js');
    expect(faults(dir)).toEqual([
      'assets/main.js has no hash in its name, and browsers keep it for a year',
      `data/holes/a/height-${markOf('height.bin')}.bin was changed after it got its name`,
      `data/models/new-${markOf('m')}.glb is not on the program's list`,
    ]);
  });

  it('finds a part of the program that the worker does not know, and one that is gone', () => {
    put('assets/map-AbCd1234.js', '');
    worker('assets/main-AbCd1234.js', 'assets/old-AbCd1234.js');
    expect(faults(dir)).toEqual([
      'assets/old-AbCd1234.js is missing: sw.js puts it away',
      'assets/map-AbCd1234.js is not on the list of sw.js, so the game would not open without a network',
    ]);
  });

  it('finds what the page asks for in vain, source maps and strays', () => {
    put(
      'index.html',
      '<img src="/maps/first.webp"><link rel="stylesheet" href="./fonts/f.css"><script type="module" src="./assets/main-AbCd1234.js"></script>',
    );
    put('assets/main-AbCd1234.js.map', '{}');
    put('notes.md', '');
    expect(faults(dir)).toEqual([
      'index.html asks for /maps/first.webp: only relative addresses work from every path',
      'fonts/f.css is missing: index.html asks for it',
      'assets/main-AbCd1234.js.map does not belong in a build',
      'notes.md is unknown here: put it under a folder that tools/stamp.ts knows, or on the list in tools/check-dist.mjs',
    ]);
  });

  it('finds what public/ has and the build has not', () => {
    const source = mkdtempSync(join(tmpdir(), 'public-'));
    cpSync(join(dir, 'fonts'), join(source, 'fonts'), { recursive: true });
    mkdirSync(join(source, 'audio'));
    writeFileSync(join(source, 'audio/owl.mp3'), 'hoo');
    expect(faults(dir, source)).toEqual(['audio/owl.mp3 is in public/ and did not arrive']);
    rmSync(source, { recursive: true });
  });
});

describe('a marked file', () => {
  const asked: [string, RequestInit | undefined][] = [];
  const answer = (...status: number[]) => {
    asked.length = 0;
    vi.stubGlobal('fetch', (url: URL | string, o?: RequestInit) => {
      asked.push([String(url), o]);
      return Promise.resolve(
        new Response('bytes', { status: status.length > 1 ? status.shift()! : status[0]! }),
      );
    });
  };
  const fresh = async () => {
    vi.resetModules();
    return import('../src/course/files.ts');
  };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('document', { baseURI: 'https://host/' });
    vi.stubGlobal('__MARKS__', { 'holes/a/height.bin': '0a1b2c3d' });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('is asked for by its mark, others by their plain name', async () => {
    const { fileUrl } = await fresh();
    expect(fileUrl('holes/a/height.bin').href).toBe('https://host/data/holes/a/height-0a1b2c3d.bin');
    expect(fileUrl('holes/b/height.bin').href).toBe('https://host/holes/b/height.bin');
  });

  it('that is not found is asked for past what the browser keeps, and then the page is out of date', async () => {
    const { load, outdated } = await fresh();
    answer(404);
    const p = load('holes/a/height.bin', (r) => r.text()).catch((e: Error) => e.message);
    await vi.runAllTimersAsync();
    expect(await p).toBe('holes/a/height.bin: HTTP 404');
    expect(asked.map(([, o]) => o?.cache)).toEqual([undefined, 'reload', 'reload']);
    expect(outdated()).toBe(true);
  });

  it('that comes back with an older release heals by itself', async () => {
    const { load, outdated } = await fresh();
    answer(404, 200);
    const p = load('holes/a/height.bin', (r) => r.text());
    await vi.runAllTimersAsync();
    expect(await p).toBe('bytes');
    expect(outdated()).toBe(false);
  });

  it('that somebody else fetches, a picture for the renderer, is fetched afresh before the next try', async () => {
    const { loadBy } = await fresh();
    answer(200);
    const f = vi.fn().mockRejectedValueOnce(new Event('error')).mockResolvedValueOnce('picture');
    const p = loadBy('holes/a/height.bin', f);
    await vi.runAllTimersAsync();
    expect(await p).toBe('picture');
    expect(asked).toEqual([['https://host/data/holes/a/height-0a1b2c3d.bin', { cache: 'reload' }]]);
  });

  it('that is a part of the program is asked for past the store and gets another try, or the page is out of date', async () => {
    const { outdated, part } = await fresh();
    const gone = new TypeError(
      'Failed to fetch dynamically imported module: https://host/assets/map-AbCd1234.js',
    );
    answer(200);
    expect(await part(vi.fn().mockRejectedValueOnce(gone).mockResolvedValueOnce('maps'))).toBe('maps');
    expect(asked).toEqual([['https://host/assets/map-AbCd1234.js', { cache: 'reload' }]]);
    expect(outdated()).toBe(false);
    answer(404);
    await expect(part(vi.fn().mockRejectedValue(gone))).rejects.toBe(gone);
    expect(outdated()).toBe(true);
  });

  it('that the browser does not name is judged by the program itself, whose kept copy stays', async () => {
    const { outdated, part } = await fresh();
    answer(404);
    await expect(
      part(vi.fn().mockRejectedValue(new TypeError('Importing a module script failed.'))),
    ).rejects.toThrow();
    expect(asked).toEqual([[expect.stringMatching(/course\/files\.ts/), { cache: 'no-store' }]]);
    expect(outdated()).toBe(true);
  });
});
