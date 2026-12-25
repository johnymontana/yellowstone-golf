/**
 * Is public/graph/content.json fit to ship?
 *
 *   node tools/graph/validate.mjs
 *
 * Checks the file, then loads it into the real engine and asks there. Also says when the file is older than what it was built from.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { holeIds, inputs } from './build.mjs';
import { askEngine, check } from './check.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const file = `${ROOT}public/graph/content.json`;
if (!existsSync(file)) {
  console.error('public/graph/content.json is missing: run node tools/graph/build.mjs');
  process.exit(1);
}
const content = JSON.parse(readFileSync(file, 'utf8'));
const problems = check(content);

const ids = holeIds();
if (ids.join() !== content.holes.map((h) => h.id).join() || inputs(ids) !== content.inputs)
  problems.push('the content is older than the holes or content/park.json: run node tools/graph/build.mjs');

const asked = [];
problems.push(
  ...(await askEngine(
    content,
    readFileSync(`${ROOT}node_modules/@relate/relate-wasm/relate_bg.wasm`),
    (what, n) => asked.push(`${n} ${what}`),
  )),
);

for (const p of new Set(problems)) console.error(`problem: ${p}`);
console.log(`${problems.length ? 'failed' : 'fine'}: ${content.holes.length} holes, ${asked.join(', ')}`);
process.exit(problems.length ? 1 : 0);
