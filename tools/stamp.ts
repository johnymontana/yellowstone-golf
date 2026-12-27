/**
 * Vite plugin: what goes into the page's head, and where the files of public/ end up in a build.
 *
 * Vite copies public/ as it is. A browser would then have to ask for every file again on each visit, or could keep a
 * file of one release beside those of the next. So the files the program asks for by name go to dist/data/ with a mark
 * of their contents in the name, holes/x/height.bin to data/holes/x/height-3fa9c1d2.bin, and the program gets the list
 * of marks (src/course/files.ts). Licence texts, icons and what else has a fixed address keep their names.
 *
 * Last comes sw.js, the worker for play without a network (src/offline/worker.ts), which has to know every file of the
 * program by name. So it is built once all others are there.
 */
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { build, type HtmlTagDescriptor, type Plugin } from 'vite';

/** Folders of public/ that the program reads. */
const DATA = /^(audio|fonts|graph|holes|maps|models|textures)\/.+(?<!\.txt)$/;
/** Only of use where the game has an address of its own. */
const SITE = /^(icons\/\d+\.png|card\.jpg|manifest\.webmanifest|robots\.txt)$/;
/** What the worker puts away before the page may open without a network: the program, and what every visit asks for. */
const CORE = /^(assets\/|data\/(fonts\/|graph\/|holes\/index-|maps\/first-))/;
/** Files with a fixed name that the game shows or reads out. */
const FIXED = /^(licenses\.txt|icons\/icon\.svg|fonts\/[^/]+\.txt)$/;

export const files = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name).slice(join(dir, '/').length).replaceAll('\\', '/'))
    .sort();

const markOf = (b: Buffer): string => createHash('sha256').update(b).digest('hex').slice(0, 8);
const placed = (path: string, mark: string | undefined): string =>
  mark ? `data/${path.replace(/(?=\.[^.]+$)/, `-${mark}`)}` : path;

const WORDS = [
  'No',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
];

/** The worker as one plain script: not every browser takes a worker made of modules. */
async function worker(all: readonly string[]): Promise<string> {
  const release = { code: all.filter((f) => CORE.test(f)), fixed: all.filter((f) => FIXED.test(f)) };
  const made = await build({
    configFile: false,
    publicDir: false,
    logLevel: 'error',
    define: { __RELEASE__: JSON.stringify(release) },
    build: {
      write: false,
      target: 'es2022',
      lib: { entry: 'src/offline/sw.ts', formats: ['iife'], name: 'sw' },
    },
  });
  const [out] = Array.isArray(made) ? made : [made];
  if (!out || !('output' in out)) throw new Error('src/offline/sw.ts gave no script');
  return out.output[0].code;
}

/** `packed`: for a host that shows the page in a frame of its own and keeps versions apart itself (tools/pack.mjs). */
export function stamp(packed: boolean): Plugin {
  const dir = 'public';
  const marks: Record<string, string> = {};
  /** The style sheet of the typefaces names files beside it. */
  const read = (path: string): Buffer => {
    const b = readFileSync(join(dir, path));
    if (!path.endsWith('.css')) return b;
    return Buffer.from(
      b
        .toString()
        .replace(
          /url\("([^"/]+)"\)/g,
          (_, f: string) => `url("${placed(f, marks[join(dirname(path), f)]).replace('data/', '')}")`,
        ),
    );
  };
  return {
    name: 'stamp',
    config(_, { command, isPreview }) {
      if (command !== 'build' || isPreview) return {};
      const data = packed ? [] : files(dir).filter((f) => DATA.test(f));
      for (const f of [...data.filter((f) => !f.endsWith('.css')), ...data.filter((f) => f.endsWith('.css'))])
        marks[f] = markOf(read(f));
      const sizes = Object.keys(marks).map((f) => statSync(join(dir, f)).size);
      return {
        define: { __MARKS__: JSON.stringify(marks), __SIZES__: JSON.stringify(sizes) },
        build: { copyPublicDir: false },
      };
    },
    async writeBundle(o) {
      const out = o.dir!;
      for (const f of files(dir)) {
        if (packed && SITE.test(f)) continue;
        const to = join(out, placed(f, marks[f]));
        mkdirSync(dirname(to), { recursive: true });
        if (f.endsWith('.css')) writeFileSync(to, read(f));
        else cpSync(join(dir, f), to);
      }
      // A page in the frame of another host has no place to keep files.
      if (!packed) writeFileSync(join(out, 'sw.js'), await worker(files(out)));
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const holes =
          WORDS[(JSON.parse(readFileSync(join(dir, 'holes/index.json'), 'utf8')) as unknown[]).length] ??
          'Many';
        const text = html
          .replaceAll('{{Holes}}', holes)
          .replace(/(?<=(?:src|href)=")(\.?\/)([^"]+)(?=")/g, (all, root: string, path: string) =>
            marks[path] ? root + placed(path, marks[path]) : all,
          );
        return {
          html: text,
          tags: (packed ? search(holes) : links(text)).map((t) => ({ ...t, injectTo: 'head' as const })),
        };
      },
    },
  };
}

const meta = (key: 'name' | 'property', name: string, content: string): HtmlTagDescriptor => ({
  tag: 'meta',
  attrs: { [key]: name, content },
});

/** Found by in the gallery of the packed build's host. */
const search = (holes: string): HtmlTagDescriptor[] => [
  meta(
    'name',
    'claude:search',
    `Grand Loop is a realistic 3D golf game on ${holes.toLowerCase()} holes around Yellowstone's Grand Loop Road, on real lidar terrain with real trees, geysers, wildlife and skyline. Pull back and flick to swing, on a phone or a desktop. It has painted park maps, a field journal, a daily expedition, and an embedded graph database that remembers every shot.`,
  ),
];

/** What an icon on a home screen and a link sent to somebody show. */
function links(html: string): HtmlTagDescriptor[] {
  const title = /<title>([^<]*)/.exec(html)?.[1] ?? '';
  const description = /<meta name="description" content="([^"]*)/.exec(html)?.[1] ?? '';
  // Whoever shows the link needs the picture's whole address. Vercel tells the build where the site will be.
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const card = `${host ? `https://${host}/` : './'}card.jpg`;
  return [
    { tag: 'link', attrs: { rel: 'apple-touch-icon', href: './icons/180.png' } },
    { tag: 'link', attrs: { rel: 'manifest', href: './manifest.webmanifest' } },
    meta('property', 'og:type', 'website'),
    meta('property', 'og:site_name', title),
    meta('property', 'og:title', title),
    meta('property', 'og:description', description),
    meta('property', 'og:image', card),
    meta('property', 'og:image:width', '1200'),
    meta('property', 'og:image:height', '630'),
    meta(
      'property',
      'og:image:alt',
      'A golfer on a tee above the Grand Canyon of the Yellowstone, the green far below, Lower Falls behind it',
    ),
    meta('name', 'twitter:card', 'summary_large_image'),
  ];
}
