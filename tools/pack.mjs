/**
 * Rewrites the .bin and .glb files of a build as base64 in JSON, for hosts that serve only web formats
 * (claude.ai artifacts do). A hole's .bin files go into one holes/<id>/data.json. The build has to be made
 * with PACKED=1, so that the game asks for them there.
 *
 *     PACKED=1 npx vite build --outDir dist-packed && node tools/pack.mjs dist-packed
 */
import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const dir = process.argv[2];
if (!dir) throw new Error('usage: node tools/pack.mjs BUILD_DIRECTORY');

const holes = new Map();
let files = 0;
for (const f of readdirSync(dir, { recursive: true }).sort()) {
  if (!/\.(bin|glb)$/.test(f)) continue;
  const p = join(dir, f);
  const base64 = readFileSync(p).toString('base64');
  if (/^holes[\\/]/.test(f)) holes.set(dirname(p), { ...holes.get(dirname(p)), [basename(p)]: base64 });
  else writeFileSync(`${p}.json`, JSON.stringify({ base64 }));
  rmSync(p);
  files++;
}
for (const [d, data] of holes) writeFileSync(join(d, 'data.json'), JSON.stringify(data));
const all = readdirSync(dir, { recursive: true })
  .map((f) => statSync(join(dir, f)))
  .filter((s) => s.isFile());
console.log(
  `${files} files rewritten; ${all.length} files, ${(all.reduce((n, s) => n + s.size, 0) / 1e6).toFixed(1)} MB in ${dir}`,
);
