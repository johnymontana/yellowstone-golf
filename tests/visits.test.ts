/** Counting visits: only on Vercel's own builds, only from the site's own host (src/visits.ts, ADR 0088). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { headersFor } from '../tools/preview-vercel.mjs';
import { count, counted, SCRIPT } from '../src/visits.ts';

const page = (onLine = true) => {
  const added: { src: string; defer: boolean }[] = [];
  return {
    added,
    navigator: { onLine },
    document: {
      querySelector: () => added[0] ?? null,
      createElement: () => ({ src: '', defer: false }),
      head: { append: (s: never) => void added.push(s) },
    },
  } as Parameters<typeof count>[0] & { added: typeof added; vaq?: unknown[][] };
};

describe('counting visits', () => {
  it('is off in every build that Vercel did not make', () => {
    expect(counted).toBe(false);
    expect(readFileSync('vite.config.ts', 'utf8')).toContain("process.env.VERCEL === '1' && !packed");
  });

  it('asks the own host for the script, once, and keeps what is reported until it is there', () => {
    const p = page();
    expect(count(p)).toBe(true);
    expect(count(p)).toBe(false);
    expect(p.added).toEqual([{ src: SCRIPT, defer: true }]);
    p.va!('event', { name: 'x' });
    expect(p.vaq).toEqual([['event', { name: 'x' }]]);
  });

  it('asks for nothing without a network', () => {
    const p = page(false);
    expect(count(p)).toBe(false);
    expect(p.added).toEqual([]);
  });

  it('needs no exception in the policy', () => {
    expect(SCRIPT).toMatch(/^\/_vercel\/insights\//);
    const csp = headersFor(JSON.parse(readFileSync('vercel.json', 'utf8')), SCRIPT)[
      'Content-Security-Policy'
    ]!;
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).not.toMatch(/https?:/);
  });
});
