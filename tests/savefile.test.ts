import { beforeEach, describe, expect, it } from 'vitest';
import { noGraph } from '../src/game/graph-null.ts';
import { bestScore, forgetRecords, setBest } from '../src/game/records.ts';
import { loadCopy, makeCopy, shut, shutText } from '../src/game/savefile.ts';
import { keys, read, write } from '../src/game/store.ts';
import type { GraphApi } from '../src/graph/types.ts';

/** A graph that holds one text and takes only its own kind back. */
const graph = (
  text = '{"game":"grand-loop","format":1,"nodes":[],"rels":[]}',
): GraphApi & { held: string } => {
  const g = {
    ...noGraph,
    ready: true,
    held: text,
    exportSave: async () => g.held,
    importSave: async (s: string) => {
      if ((JSON.parse(s) as { game?: string }).game !== 'grand-loop') return false;
      g.held = s;
      return true;
    },
  };
  return g;
};

beforeEach(() => {
  for (const k of keys()) write(k, null);
});

describe('a saved copy', () => {
  it('carries best scores, the coloured map and the Expeditions, and brings them back', async () => {
    setBest('norris', 'blue', 'standard', 3);
    write('explored', '["norris"]');
    write('expeditions', '{"2026-12-22":"13, 1 over par"}');
    write('settings', '{"units":"metres"}');
    const copy = await makeCopy(graph());
    expect(copy).not.toContain('metres');
    forgetRecords();
    setBest('norris', 'blue', 'standard', 2);
    setBest('lamar', 'red', 'casual', 4);
    write('round/loop', '{"mine":true}');
    const g = graph();
    expect(await loadCopy(g, copy)).toBe(true);
    expect(bestScore('norris', 'blue', 'standard')).toBe(3);
    expect(bestScore('lamar', 'red', 'casual')).toBeNull();
    expect(read('explored')).toBe('["norris"]');
    expect(read('expeditions')).toContain('2026-12-22');
    // A round in progress is not part of a copy, and stays.
    expect(read('round/loop')).toBe('{"mine":true}');
    // The graph gets its own part, as it wrote it.
    expect(JSON.parse(g.held)).toEqual({ game: 'grand-loop', format: 1, nodes: [], rels: [] });
  });

  it('from before the records were in it still loads, and leaves them alone', async () => {
    setBest('norris', 'blue', 'standard', 3);
    expect(await loadCopy(graph(), '{"game":"grand-loop","format":1,"nodes":[],"rels":[]}')).toBe(true);
    expect(bestScore('norris', 'blue', 'standard')).toBe(3);
  });

  it('is refused as a whole when any part is wrong', async () => {
    setBest('norris', 'blue', 'standard', 3);
    const with_ = (records: unknown, game = 'grand-loop') =>
      JSON.stringify({ game, format: 1, nodes: [], rels: [], records });
    for (const bad of [
      '',
      'x',
      '[]',
      'null',
      '{}',
      with_({ 'best/norris': '2' }, 'other'),
      with_([]),
      with_('no'),
      with_({ 'best/norris': 2 }),
      with_({ 'best/norris': '"two"' }),
      with_({ explored: '5' }),
      with_({ expeditions: '["a"]' }),
      with_({ rhythm: '{}' }),
    ]) {
      const g = graph('kept');
      expect(await loadCopy(g, bad), bad).toBe(false);
      expect(g.held, bad).toBe('kept');
      expect(bestScore('norris', 'blue', 'standard')).toBe(3);
    }
  });

  it('is empty when the graph has nothing to give', async () => {
    expect(await makeCopy(noGraph)).toBe('');
  });
});

describe('a record out of reach', () => {
  const at = (g: Partial<GraphApi>, graphState: 'loading' | 'ready' | 'failed' = 'ready') =>
    shut({ graph: { ...noGraph, ...g } as GraphApi, graphState });
  it('is told apart: still loading, failed, or in another tab', () => {
    expect(at({ ready: true })).toBeNull();
    expect(at({ ready: true, tab: 'held' })).toBe('tab');
    expect(at({ ready: false, tab: 'paused' })).toBe('tab');
    expect(at({ ready: false }, 'loading')).toBe('loading');
    expect(at({ ready: false }, 'failed')).toBe('failed');
    const said = (['tab', 'loading', 'failed'] as const).map((s) => shutText(s, 'nothing was erased'));
    expect(new Set(said).size).toBe(3);
    for (const s of said) expect(s).toMatch(/^Your record .*, so nothing was erased\./);
  });
});
