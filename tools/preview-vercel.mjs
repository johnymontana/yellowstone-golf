/**
 * Serves dist/ the way Vercel does, as far as its documentation and its answers tell: the headers of vercel.json to the
 * letter, on a "not found" too, compression of the same types, and no page in place of a missing file.
 *
 *     npm run preview:vercel [-- --port 4173 --dir dist]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.mp3': 'audio/mpeg',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
};
/** https://vercel.com/docs/how-vercel-cdn-works/compression */
const SMALLER = /^(text\/|application\/(json|javascript|manifest\+json|wasm)|image\/svg)/;

/** The rules of vercel.json as [pattern, headers]. Groups, * and | mean there what they mean in a regular expression; named parts and dots do not, so they are refused. */
export function rules(config) {
  return (config.headers ?? []).map(({ source, headers, has, missing }) => {
    if (/:\w|\.(?!\*)/.test(source) || has || missing)
      throw new Error(`vercel.json: ${source} is more than this preview understands`);
    return [new RegExp(`^${source}$`), headers];
  });
}

export const headersFor = (config, path) =>
  Object.fromEntries(
    rules(config).flatMap(([re, headers]) => (re.test(path) ? headers.map((h) => [h.key, h.value]) : [])),
  );

/** Resolves with the server once it listens; `log` hears of every request. */
export async function serve({
  dir = 'dist',
  port = 0,
  config = JSON.parse(readFileSync('vercel.json', 'utf8')),
  log = () => {},
} = {}) {
  /** Compressed once, until the file changes. */
  const kept = new Map();
  const body = (file, type, accept) => {
    const how = SMALLER.test(type)
      ? /\bbr\b/.test(accept)
        ? 'br'
        : /\bgzip\b/.test(accept)
          ? 'gzip'
          : ''
      : '';
    const key = `${file} ${how} ${statSync(file).mtimeMs}`;
    if (!kept.has(key)) {
      const raw = readFileSync(file);
      kept.set(key, {
        how,
        tag: `"${createHash('md5').update(raw).digest('hex')}"`,
        bytes:
          how === 'br'
            ? brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } })
            : how
              ? gzipSync(raw)
              : raw,
      });
    }
    return kept.get(key);
  };
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = join(dir, normalize(path));
    if (path.endsWith('/')) file = join(file, 'index.html');
    const found = existsSync(file) && statSync(file).isFile();
    const headers = { 'Cache-Control': 'public, max-age=0, must-revalidate', ...headersFor(config, path) };
    const send = (status, bytes = Buffer.alloc(0)) => {
      log({ path, status, bytes: bytes.length });
      res.writeHead(status, headers).end(req.method === 'HEAD' ? undefined : bytes);
    };
    if (!/^(GET|HEAD)$/.test(req.method)) return send(405);
    if (!found) {
      headers['Content-Type'] = 'text/plain; charset=utf-8';
      return send(404, Buffer.from('The page could not be found\n\nNOT_FOUND\n'));
    }
    const type = TYPES[extname(file)] ?? 'application/octet-stream';
    const { how, tag, bytes } = body(file, type, req.headers['accept-encoding'] ?? '');
    headers['Content-Type'] = type;
    headers.ETag = tag;
    if (how) Object.assign(headers, { 'Content-Encoding': how, Vary: 'Accept-Encoding' });
    if (req.headers['if-none-match'] === tag) return send(304);
    headers['Content-Length'] = bytes.length;
    send(200, bytes);
  });
  await new Promise((ok, no) => server.once('error', no).listen(port, ok));
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const opt = (k, d) => process.argv[process.argv.indexOf(`--${k}`) + 1 || Infinity] ?? d;
  const server = await serve({
    dir: opt('dir', 'dist'),
    port: Number(opt('port', 4173)),
    log: ({ path, status, bytes }) => console.log(status, path, bytes),
  });
  console.log(`http://localhost:${server.address().port}/`);
}
