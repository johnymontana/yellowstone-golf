import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NOTICE } from '../src/ui/credits.ts';
import { keyList } from '../src/ui/keys.ts';

const file = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('the list of keys', () => {
  const listed = new Set(keyList({ swing: 'flick' }).flatMap(([k]) => k.map((x) => x.toLowerCase())));
  it('names every key the game listens to, and no other letter', () => {
    const NAME: Record<string, string> = { ' ': 'space', escape: 'esc' };
    const heard = new Set<string>();
    for (const p of ['src/game/input.ts', 'src/ui/app.ts'])
      for (const m of file(p).matchAll(/\bk === '([^']+)'/g)) heard.add(NAME[m[1]!] ?? m[1]!);
    for (const k of 'adws') heard.add(k);
    expect(heard.size).toBeGreaterThan(14);
    for (const k of heard) expect(listed, k).toContain(k);
    for (const k of listed) if (/^[a-z]$/.test(k)) expect(heard, k).toContain(k);
  });
  it('says what Space does with the swing that was chosen', () => {
    expect(keyList({ swing: 'tap' })[0]![1]).not.toBe(keyList({ swing: 'meter' })[0]![1]);
  });
});

describe('what the game says about the park', () => {
  it('the notice forbids golf, leaving the boardwalk, and throwing or hitting things into springs and canyons', () => {
    for (const t of [NOTICE, file('README.md'), file('docs/design.md')]) {
      expect(t).toMatch(/golf is not allowed in Yellowstone/i);
      expect(t).toMatch(/throwing or hitting anything into a hot spring or a canyon/);
      expect(t).toMatch(/lasting harm/);
    }
  });
  it('the page describes itself without the games of others', () => {
    expect(file('index.html')).not.toMatch(/Everybody|PGA/i);
  });
  it('the words about a hole hold from every tee', () => {
    for (const c of JSON.parse(file('public/holes/index.json')) as { id: string; blurb: string }[]) {
      expect(c.blurb, c.id).toBe(
        (JSON.parse(file(`tools/geo/holes/${c.id}.json`)) as { blurb: string }).blurb,
      );
      if (c.id === 'midway') expect(c.blurb).not.toMatch(/\d/);
    }
  });
  it('licence texts go out with the game, and the Credits lead to them', () => {
    // Read out on the spot: a frame may not be allowed to open a page.
    expect(file('src/ui/credits.ts')).toContain("fetch('./licenses.txt')");
    const t = file('public/licenses.txt');
    for (const w of [
      'three.js authors',
      'Arseny Kapoulkine',
      'Apache License',
      'END OF TERMS AND CONDITIONS',
    ])
      expect(t).toContain(w);
    for (const [, p] of t.matchAll(/\b(fonts\/\S+\.txt)/g))
      expect(existsSync(new URL(`../public/${p}`, import.meta.url)), p).toBe(true);
  });
});
