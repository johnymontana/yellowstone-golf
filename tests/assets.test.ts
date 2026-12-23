import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');

/** Everything that goes to the player as it lies in public/, without what the system puts there. */
const files = readdirSync(new URL('public/', root), { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && !f.name.startsWith('.'))
  .map((f) => `${f.parentPath}/${f.name}`.replaceAll('\\', '/').split('/public/').pop()!.replace(/^\/+/, ''));

/** First column of the tables in docs/assets.md that list files of public/. */
const patterns = read('docs/assets.md')
  .split(/^## /m)
  .filter((s) => s.includes('| Files |'))
  .flatMap((s) => s.split('\n').filter((l) => l.startsWith('| `')))
  .flatMap((l) => [...l.split('|')[1]!.matchAll(/`([^`]+)`/g)].map((m) => m[1]!));

const escape = (s: string) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
const matcher = (p: string) =>
  new RegExp(
    `^${p
      .split('<id>')
      .map((s) => s.split('*').map(escape).join('[^/]*'))
      .join('[^/]+')}$`,
  );

describe('assets', () => {
  it('have a row in docs/assets.md, each', () => {
    const known = patterns.map(matcher);
    expect(files.length).toBeGreaterThan(100);
    expect(files.filter((f) => !known.some((k) => k.test(f)))).toEqual([]);
  });

  it('have no row without a file', () => {
    expect(patterns.filter((p) => !files.some((f) => matcher(p).test(f)))).toEqual([]);
  });

  it('are credited with author, licence and link', () => {
    const dir = new URL('src/content/credits/', root);
    const credits = readdirSync(dir).flatMap((f) =>
      (JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as Record<string, string>[]).map(
        (c) => ({ f, ...c }) as Record<string, string>,
      ),
    );
    expect(credits.length).toBeGreaterThan(20);
    for (const c of credits) {
      for (const k of ['what', 'author', 'license'])
        expect(c[k]?.trim(), `${c.f}: ${k} of ${c.what}`).toBeTruthy();
      expect(c.url, `${c.f}: ${c.what}`).toMatch(/^https?:\/\/\S+$/);
      expect(c.license, `${c.f}: ${c.what}`).not.toMatch(/\bN[CD]\b|non-?commercial|no.?deriv/i);
    }
  });

  it('name OpenStreetMap, GeyserTimes and Copernicus as their terms ask', () => {
    const shown = readdirSync(new URL('src/content/credits/', root))
      .map((f) => read(`src/content/credits/${f}`))
      .join('\n');
    expect(shown).toContain('© OpenStreetMap contributors');
    expect(shown).toContain(
      'Contains information from GeyserTimes, which is made available here under the Open Database License (ODbL)',
    );
    expect(shown).toContain('ontains modified Copernicus Sentinel data');
    const terms = read('public/licenses.txt');
    for (const w of [
      '© OpenStreetMap contributors',
      'geysertimes.org',
      'opendatacommons.org/licenses/odbl',
      'Neo4j, Inc.',
      'Benjamin Wrensch',
      'David Hoskins',
    ])
      expect(terms).toContain(w);
  });
});
