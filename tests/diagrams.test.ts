/** The diagrams in docs/diagrams: still editable, complete in themselves, and readable at the width of a README. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const DIR = 'docs/diagrams/';
/** What GitHub gives a picture in a README, and the smallest letters it may leave. */
const README = 830;
const LETTERS = 12;

const names = readdirSync(DIR).filter((f) => f.endsWith('.svg'));
const guide = readFileSync(`${DIR}README.md`, 'utf8');

describe.each(names)('%s', (name) => {
  const svg = readFileSync(DIR + name, 'utf8');
  const cut = svg.indexOf('</metadata>');
  const model = svg.slice(0, cut);
  const drawing = svg.slice(cut);

  it('holds its model and a drawing of it', () => {
    expect(name).toMatch(/^[a-z-]+\.nifdi\.svg$/);
    expect(model).toMatch(/<metadata>\s*<diagram xmlns="https:\/\/nifdi\.app\/namespace"/);
    expect(drawing).toMatch(/<text|<path|<rect/);
  });

  it('asks for nothing outside itself', () => {
    const asked = [...drawing.matchAll(/(?:href=|url\()\s*["']?([^"')]+)/g)]
      .map((m) => m[1]!)
      .filter((u) => !/^(#|data:)/.test(u));
    expect(asked).toEqual([]);
    expect(svg).not.toMatch(/<script|<foreignObject|\/(?:tmp|home|Users|root)\//);
    for (const family of new Set(
      [...drawing.matchAll(/font-family="([^",]+)/g)].map((m) => m[1]!.replace(/['"]/g, '')),
    ))
      expect(drawing).toContain(`font-family: ${family};`);
  });

  it('can be read in a README', () => {
    const width = Number(/<svg[^>]* width="([\d.]+)"/.exec(svg)![1]);
    const sizes = [...model.matchAll(/font-size: ([\d.]+)/g)].map((m) => Number(m[1]));
    expect(sizes.length).toBeGreaterThan(0);
    expect((Math.min(...sizes) * README) / Math.max(README, width)).toBeGreaterThanOrEqual(LETTERS);
  });

  it('is described in the guide, with words for those who cannot see it', () => {
    expect(guide).toContain(`](${name})`);
    expect(new RegExp(`!\\[([^\\]]{80,})\\]\\(${DIR}${name.replaceAll('.', '\\.')}\\)`).test(guide)).toBe(
      true,
    );
  });
});

it('the guide names no diagram that is not there', () => {
  for (const m of guide.matchAll(/([a-z-]+\.nifdi\.svg)/g))
    if (m[1] !== '.nifdi.svg') expect(existsSync(DIR + m[1]!), m[1]).toBe(true);
});
