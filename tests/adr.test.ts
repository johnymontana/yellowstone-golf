import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const root = new URL('../', import.meta.url);
const read = (file: string): string => readFileSync(new URL(file, root), 'utf8');
const names = (dir: string): string[] => readdirSync(new URL(dir, root)).filter((f) => f.endsWith('.md'));
const vault = 'docs/adr/';
/** Relate writes an index.md of its own when the vault is opened for writing. */
const records = names(`${vault}ADR/`)
  .filter((f) => f !== 'index.md')
  .sort();
const index = read(`${vault}README.md`);

interface Ontology {
  nodes: { decision: { label: string; properties: Record<string, { type: string; key?: boolean }> } };
  relationships: Record<string, { type: string }>;
}
const ontology = parse(read(`${vault}ontology.yaml`)) as Ontology;
const properties = Object.keys(ontology.nodes.decision.properties);
const links = Object.values(ontology.relationships).map((r) => r.type);
/** The areas that the README defines: `name` in the first column. */
const areas = [...index.matchAll(/^\| `([a-z]+)`\s+\|/gm)].map((m) => m[1]!);

/** Frontmatter and body of a record. */
function open(file: string): { meta: Record<string, unknown>; body: string } {
  const [, head, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(read(`${vault}ADR/${file}`)) ?? [];
  if (head === undefined) throw new Error(`${file} needs YAML frontmatter`);
  return { meta: parse(head) as Record<string, unknown>, body: body!.trim() };
}

describe('the decision records', () => {
  it('have an ontology with one key and three kinds of link', () => {
    expect(ontology.nodes.decision.label).toBe('ADR');
    expect(ontology.nodes.decision.properties.name!.key).toBe(true);
    expect(links.toSorted()).toEqual(['DEPENDS_ON', 'REFINES', 'SUPERSEDES']);
    expect(records.length).toBeGreaterThan(0);
    expect(areas.length).toBeGreaterThan(0);
  });

  it.each(records)('%s follows the format', (file) => {
    expect(file).toMatch(/^\d{4}\.md$/);
    const id = file.slice(0, 4);
    const { meta, body } = open(file);
    expect(meta.type).toBe('ADR');
    expect(meta.name, 'name is the ID of the file, in quotes').toBe(id);
    expect(meta.title).toMatch(/\S/);
    expect(areas, 'an area that the README defines').toContain(meta.area);
    expect(['proposed', 'accepted', 'rejected', 'superseded']).toContain(meta.status);
    expect(['planned', 'implemented', 'historical']).toContain(meta.availability);
    expect(body.split('\n')[0]).toBe(`# ADR ${id} — ${meta.title as string}`);
    expect(body).toMatch(/^## Decision\s+[^#\s]/m);

    const row = index.split('\n').find((l) => l.startsWith(`| [${id}](ADR/${file})`));
    expect(row, 'a row in the index of the README').toBeDefined();
    expect(row!.split('|')[2]!.trim().toLowerCase(), 'the area in the index').toBe(meta.area);

    expect(meta.governs, 'a list of paths').toSatisfy((g) => Array.isArray(g) && g.length > 0);
    for (const path of meta.governs as string[])
      expect(existsSync(new URL(path, root)), `governs ${path}, which is missing`).toBe(true);

    // Proposals carry no decision. Whatever was decided says when and by whom.
    if (meta.status === 'proposed') {
      expect(Object.keys(meta)).not.toContain('decided');
      expect(Object.keys(meta)).not.toContain('decided_by');
    } else {
      expect(meta.decided).toMatch(/^(?:\d{4}-\d{2}-\d{2}|not recorded)$/);
      expect(['maintainer', 'not recorded']).toContain(meta.decided_by);
    }
    // Only a plan may still look for its reason.
    if (meta.status !== 'proposed' || meta.availability !== 'planned')
      expect(body).toMatch(/^## Reason\s+[^#\s]/m);

    for (const [key, value] of Object.entries(meta)) {
      if (key === 'type') continue;
      if (!links.includes(key)) {
        expect(
          properties.filter((p) => p !== 'body'),
          'a property of the ontology',
        ).toContain(key);
        continue;
      }
      expect(value, `a list under ${key}`).toSatisfy((v) => Array.isArray(v) && v.length > 0);
      for (const link of value as string[]) {
        const target = /^\[\[ADR\/(\d{4})\]\]$/.exec(link)?.[1];
        expect(target, `${key} ${link}`).toBeDefined();
        expect(target).not.toBe(id);
        expect(records, `${key} ${link}, which is missing`).toContain(`${target}.md`);
        expect(body, `a Markdown link to ${link}`).toContain(`](${target}.md)`);
      }
    }
  });
});

describe('the documentation', () => {
  const files = [
    ...names('./'),
    ...names('docs/').map((f) => `docs/${f}`),
    ...names('docs/research/').map((f) => `docs/research/${f}`),
    `${vault}README.md`,
    ...records.map((f) => `${vault}ADR/${f}`),
  ];

  it.each(files)('%s has no broken local link', (file) => {
    const text = read(file).replace(/```[\s\S]*?```/g, '');
    const local = [...text.matchAll(/\]\(([^)\s]+)\)/g)]
      .map((m) => m[1]!)
      .filter((l) => !/^(?:https?:|mailto:|#)/.test(l));
    expect(local.filter((l) => !existsSync(new URL(l.split('#')[0]!, new URL(file, root))))).toEqual([]);
  });
});
