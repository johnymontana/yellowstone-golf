import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../', import.meta.url));
const under = (dir: string) =>
  readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' }).map((f) => join(dir, f));
const pages = [...readdirSync(root), ...under('docs'), ...under('.github')]
  .filter((f) => f.endsWith('.md') && !/(^|[/\\])\.(relate|obsidian)/.test(f))
  .map((f) => f.replaceAll('\\', '/'));

const HOME = /^https:\/\/github\.com\/johnymontana\/yellowstone-golf\/(?:blob|tree)\/main\//;
const blocks = /^ {0,3}(```|~~~)[\s\S]*?^ {0,3}\1[^\n]*$/gm;
const text = (page: string) => readFileSync(join(root, page), 'utf8').replace(blocks, '');

/** Where a page points to: links, pictures, reference links, and the HTML that GitHub allows. Code is not read. */
function links(page: string): string[] {
  const t = text(page).replace(/(`+)[^`][\s\S]*?\1/g, '');
  const out = [
    ...t.matchAll(/\]\(<?([^)\s>]+)>?(?:\s+["'][^)]*)?\)/g),
    ...t.matchAll(/^\s*\[[^\]]+\]:\s+(\S+)/gm),
    ...t.matchAll(/\b(?:src|href|srcset)="([^"\s]+)/g),
  ].map((m) => m[1]!);
  return out.map((l) => l.replace(HOME, '/')).filter((l) => !/^[a-z][a-z+.-]*:/i.test(l));
}

/** The anchors that GitHub makes of the headings, and those written by hand. */
function anchors(page: string): Set<string> {
  const seen = new Map<string, number>();
  const out = new Set([...text(page).matchAll(/\b(?:id|name)="([^"]+)"/g)].map((m) => m[1]!));
  for (const [, title] of text(page).matchAll(/^ {0,3}#{1,6}\s+(.+?)\s*#*$/gm)) {
    const slug = title!
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replace(/\s/g, '-');
    const n = seen.get(slug) ?? 0;
    seen.set(slug, n + 1);
    out.add(n ? `${slug}-${n}` : slug);
  }
  return out;
}

describe('documents', () => {
  it.each(pages)('%s leads somewhere with every link', (page) => {
    const lost: string[] = [];
    for (const link of links(page)) {
      const [path = '', anchor] = link.split('#') as [string, string?];
      const at = !path
        ? page
        : relative(
            root,
            path.startsWith('/') ? join(root, path) : join(root, dirname(page), decodeURIComponent(path)),
          ).replaceAll('\\', '/');
      if (at.startsWith('..') || !existsSync(join(root, at))) lost.push(link);
      else if (anchor && at.endsWith('.md') && !anchors(at).has(decodeURIComponent(anchor))) lost.push(link);
    }
    expect(lost).toEqual([]);
  });

  it.each(['README.md', 'AGENTS.md', 'CONTRIBUTING.md', 'SECURITY.md'])(
    '%s names files that are there, also in commands',
    (page) => {
      const named = [
        ...readFileSync(join(root, page), 'utf8').matchAll(
          /(?<![\w/.-])(?:content|docs|e2e|public|src|tests|tools)\/[\w./-]+\.\w+/g,
        ),
      ].map((m) => m[0]);
      expect(
        [...new Set(named)].filter((f) => !/\/(?:out\.glb|NNNN\.md)$/.test(f) && !existsSync(join(root, f))),
      ).toEqual([]);
    },
  );

  it('are all in the index, docs/README.md', () => {
    const listed = new Set(links('docs/README.md').map((l) => join('docs', l).replaceAll('\\', '/')));
    expect(
      pages.filter(
        (p) =>
          p.startsWith('docs/') && !p.startsWith('docs/adr/') && p !== 'docs/README.md' && !listed.has(p),
      ),
    ).toEqual([]);
  });
});
