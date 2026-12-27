/**
 * Is dist/ fit to be published? Runs at the end of `npm run build`.
 *
 * vercel.json lets browsers keep everything under assets/ and data/ for a year, so each name there has to carry a hash
 * of its contents. Every hole on the list has to have all its files, what the page and its styles name has to be there,
 * and nothing may lie about that nobody asks for. Prints what the site weighs and what a visit costs.
 *
 *     node tools/check-dist.mjs [DIRECTORY]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';

/** What the game asks for of each hole: src/course/hole.ts, src/render/assets.ts, src/render/forest.ts. */
const HOLE = [
  'hole.json',
  'height.bin',
  'trees.bin',
  'masks.bin',
  'cover.bin',
  'light.bin',
  'surface.bin',
  'albedo.webp',
  'canopy4.bin',
  'ringlight.bin',
];
const RINGS = ['ring4', 'ring32', 'ring128'];
/** And of the maps: src/ui/map/hole.ts. */
const PLATE = ['map.json', 'map.webp', 'map-wide.webp'];

/** With a fixed address, asked for anew on each visit. */
const FIXED = [
  'index.html',
  'sw.js',
  'licenses.txt',
  'robots.txt',
  'manifest.webmanifest',
  'card.jpg',
  'icons/icon.svg',
  'icons/180.png',
  'icons/192.png',
  'icons/512.png',
];
/** Vite's own hash, and the mark tools/stamp.ts writes. */
const HASH = /-[\w-]{8}(?=\.[a-z0-9]+$)/i;
const MARK = /-([0-9a-f]{8})(?=\.[a-z0-9]+$)/;

/** Source maps, sources, Blender files, hidden files. */
const STRAY = /\.(map|ts|blend\d?)$|(^|\/)\./;

const list = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name).slice(join(dir, '/').length).replaceAll('\\', '/'))
    .sort();

/** Everything that is wrong with a build, in plain words. `source` is the public/ it was made from. */
export function faults(dir, source) {
  const bad = [];
  const files = list(dir);
  const there = new Set(files);
  const read = (f) => readFileSync(join(dir, f), 'utf8');
  const need = (f, why) => there.has(f) || bad.push(`${f} is missing: ${why}`);

  // Names under assets/ and data/.
  /** Plain name to name in the build. */
  const data = new Map();
  for (const f of files) {
    if (f.startsWith('assets/') && !HASH.test(f) && !STRAY.test(f))
      bad.push(`${f} has no hash in its name, and browsers keep it for a year`);
    if (!f.startsWith('data/')) continue;
    const mark = MARK.exec(f)?.[1];
    const plain = f.slice(5).replace(MARK, '');
    if (!mark) bad.push(`${f} has no hash in its name, and browsers keep it for a year`);
    else if (
      createHash('sha256')
        .update(readFileSync(join(dir, f)))
        .digest('hex')
        .slice(0, 8) !== mark
    )
      bad.push(`${f} was changed after it got its name`);
    if (data.has(plain)) bad.push(`${plain} is there twice: ${data.get(plain)} and ${f}`);
    data.set(plain, f);
  }

  if (source)
    for (const f of list(source))
      if (!there.has(f) && !data.has(f)) bad.push(`${f} is in public/ and did not arrive`);

  // The program knows each file by its mark.
  const code = files.filter((f) => f.startsWith('assets/') && f.endsWith('.js')).map(read);
  for (const [plain, f] of data) {
    const mark = MARK.exec(f)?.[1];
    if (mark && !code.some((c) => c.includes(plain) && c.includes(mark)))
      bad.push(`${f} is not on the program's list`);
  }

  // The page.
  for (const f of FIXED)
    need(f, 'the page, a home screen, a link sent to somebody or play without a network needs it');
  if (there.has('index.html')) {
    const html = read('index.html');
    if (!/<script type="module"[^>]* src="\.\/assets\//.test(html))
      bad.push('index.html starts no script from assets/');
    if (/\{\{/.test(html)) bad.push('index.html has a placeholder left in it');
    for (const [, url] of html.matchAll(/<(?:script|link|img)\b[^>]*?\b(?:href|src)="([^"]+)"/g))
      if (!url.startsWith('./'))
        bad.push(`index.html asks for ${url}: only relative addresses work from every path`);
      else need(url.slice(2), 'index.html asks for it');
  }
  if (there.has('manifest.webmanifest'))
    for (const i of JSON.parse(read('manifest.webmanifest')).icons)
      need(posix.normalize(i.src), 'manifest.webmanifest names it');
  for (const f of files.filter((f) => f.endsWith('.css')))
    for (const [, url] of read(f).matchAll(/url\(["']?(?!data:|#)([^"')]+)/g))
      need(posix.join(posix.dirname(f), url), `${f} asks for it`);

  // The worker for play without a network puts the whole program away. One name too many and it never starts to work.
  if (there.has('sw.js')) {
    const names = new Set(read('sw.js').match(/\b(?:assets|data)\/[\w./-]+\.[a-z0-9]+/gi));
    for (const f of names) need(f, 'sw.js puts it away');
    for (const f of files)
      if (f.startsWith('assets/') && !STRAY.test(f) && !names.has(f))
        bad.push(`${f} is not on the list of sw.js, so the game would not open without a network`);
  }

  // The holes.
  const index = data.get('holes/index.json');
  const holes = index ? JSON.parse(read(index)) : [];
  if (!holes.length) bad.push('holes/index.json lists no hole');
  for (const { id } of holes) {
    const has = (n) => data.has(`holes/${id}/${n}`);
    if (!has('hole.json')) {
      bad.push(`holes/${id}/ is on the list and has no hole.json`);
      continue;
    }
    const { rings, sector } = JSON.parse(read(data.get(`holes/${id}/hole.json`)));
    const want = [
      ...HOLE,
      ...PLATE,
      ...RINGS.filter((r) => rings?.[r]).flatMap((r) => [`${r}.bin`, `${r}.webp`]),
      ...(rings?.ring128 ? ['ringwater.bin'] : []),
      ...(sector ? ['sector.bin', 'sectorlight.bin', 'sector.webp'] : []),
    ];
    const gaps = want.filter((n) => !has(n));
    if (gaps.length) bad.push(`holes/${id}/ lacks ${gaps.join(', ')}`);
  }

  // Licences: the typefaces', and those the notes in public/licenses.txt speak of.
  for (const f of files.filter((f) => /^fonts\//.test(f)))
    if (!f.endsWith('-OFL.txt')) bad.push(`${f} is neither a typeface under data/ nor its licence`);
  if (there.has('licenses.txt'))
    for (const [f] of read('licenses.txt').matchAll(/fonts\/[\w-]+\.txt/g))
      need(f, 'licenses.txt speaks of it');

  // Nothing else.
  const ids = new Set(holes.map((h) => h.id));
  for (const f of files) {
    const hole = /^data\/holes\/([^/]+)\//.exec(f)?.[1];
    if (STRAY.test(f)) bad.push(`${f} does not belong in a build`);
    else if (hole && !ids.has(hole)) bad.push(`${f} is of a hole that is not on the list`);
    else if (!/^(assets|data|fonts)\//.test(f) && !FIXED.includes(f))
      bad.push(
        `${f} is unknown here: put it under a folder that tools/stamp.ts knows, or on the list in tools/check-dist.mjs`,
      );
  }
  return bad;
}

/** Types Vercel compresses on the way: https://vercel.com/docs/how-vercel-cdn-works/compression */
const PACKED = new Set(['.html', '.js', '.css', '.json', '.webmanifest', '.svg', '.txt', '.wasm']);
/** Bytes on the wire. The strength of Vercel's compression is not documented; a middling one is assumed. */
export const wire = (dir, f) =>
  PACKED.has(extname(f))
    ? brotliCompressSync(readFileSync(join(dir, f)), { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } })
        .length
    : statSync(join(dir, f)).size;

/** Megabytes of the whole site by folder, and of what a visitor fetches. */
export function weigh(dir) {
  const files = list(dir);
  const sum = (f) => files.filter(f).reduce((n, x) => n + wire(dir, x), 0) / 1e6;
  const part = (name) => sum((f) => f.startsWith(`data/${name}/`));
  const holes = {};
  for (const f of files) {
    const id = /^data\/holes\/([^/]+)\//.exec(f)?.[1];
    if (id) holes[id] = (holes[id] ?? 0) + wire(dir, f) / 1e6;
  }
  return {
    files: files.length,
    disk: files.reduce((n, f) => n + statSync(join(dir, f)).size, 0) / 1e6,
    largest: files
      .map((f) => ({ f, size: statSync(join(dir, f)).size / 1e6 }))
      .sort((a, b) => b.size - a.size)[0],
    code: sum((f) => /^assets\/.*\.(js|css)$/.test(f) || f === 'index.html'),
    engine: sum((f) => f.endsWith('.wasm')),
    parts: Object.fromEntries(
      ['graph', 'fonts', 'textures', 'models', 'audio', 'maps'].map((p) => [p, part(p)]),
    ),
    holes,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ?? 'dist';
  if (!existsSync(dir)) {
    console.error(`${dir}/ is not there. Run npm run build first.`);
    process.exit(1);
  }
  const bad = faults(dir, 'public');
  if (bad.length) {
    console.error(
      `${basename(dir)}/ is not fit to be published:\n${bad
        .slice(0, 40)
        .map((b) => `  - ${b}`)
        .join('\n')}${bad.length > 40 ? `\n  and ${bad.length - 40} more` : ''}`,
    );
    process.exit(1);
  }
  const w = weigh(dir);
  const mb = (n) => n.toFixed(1);
  const each = Object.values(w.holes);
  console.log(
    `${basename(dir)}/ is complete: ${w.files} files, ${mb(w.disk)} MB, ${each.length} holes; the largest file is ${w.largest.f}, ${mb(w.largest.size)} MB.`,
  );
  console.log(
    `On the wire, in MB: code ${mb(w.code)}, graph engine ${mb(w.engine)}, ${Object.entries(w.parts)
      .map(([k, v]) => `${k} ${mb(v)}`)
      .join(
        ', ',
      )}; a hole ${mb(Math.min(...each))} to ${mb(Math.max(...each))}, all ${mb(each.reduce((a, b) => a + b, 0))}.`,
  );
}
