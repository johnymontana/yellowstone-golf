import { beforeEach, describe, expect, it, vi } from 'vitest';
import { countLoss, liftCeiling, told, tooMuch, under, untold } from '../src/game/ceiling.ts';
import { watchPicture } from '../src/game/picture.ts';
import { carried, read, restore, write } from '../src/game/store.ts';

const DAY = 86_400_000;
const NOW = 1_700_000_000_000;

describe('a picture that was too much', () => {
  beforeEach(() => {
    liftCeiling();
    write('lost', null);
  });

  it('stays lighter on every later visit, not only on the next', () => {
    expect(under('high', NOW)).toBe('high');
    tooMuch('high', NOW);
    for (const d of [0, 1, 7, 20]) expect(under('high', NOW + d * DAY)).toBe('medium');
    tooMuch('medium', NOW + 20 * DAY);
    expect(under('high', NOW + 40 * DAY)).toBe('low');
    // It is a limit, not a choice.
    expect(under('low', NOW + 21 * DAY)).toBe('low');
  });

  it('is tried again after a month without trouble, or when the player says so', () => {
    tooMuch('medium', NOW);
    expect(under('medium', NOW + 31 * DAY)).toBe('medium');
    tooMuch('medium', NOW);
    liftCeiling();
    expect(under('medium', NOW)).toBe('medium');
  });

  it('is told once, and only if it changed something', () => {
    tooMuch('medium', NOW);
    expect(untold('low', NOW)).toBe(false);
    expect(untold('medium', NOW)).toBe(true);
    told(NOW);
    expect(untold('medium', NOW + DAY)).toBe(false);
    // Nothing is lower than low.
    tooMuch('low', NOW + DAY);
    expect(under('medium', NOW + DAY)).toBe('low');
    expect(untold('medium', NOW + DAY)).toBe(false);
  });

  it('survives nonsense in the store', () => {
    write('ceiling', '{"tier":"ultra","at":1}');
    expect(under('high', NOW)).toBe('high');
    write('ceiling', '{"tier":"low"}');
    expect(under('high', NOW)).toBe('high');
  });

  it('counts losses of the last minute', () => {
    expect(countLoss(NOW)).toBe(1);
    expect(countLoss(NOW + 90_000)).toBe(1);
    expect(countLoss(NOW + 120_000)).toBe(2);
    expect(countLoss(NOW + 130_000)).toBe(3);
  });
});

describe('without storage', () => {
  it('carries what was written over a reload of the page', () => {
    let state: unknown = null;
    vi.stubGlobal('history', {
      get state() {
        return state;
      },
      replaceState: (s: unknown) => (state = structuredClone(s)),
    });
    write('settings', '{"quality":"low"}');
    write('gone', '1');
    write('gone', null);
    // A new page: nothing in memory, the history entry still there.
    write('settings', null);
    restore({ settings: '{"quality":"low"}' });
    expect(read('settings')).toBe('{"quality":"low"}');
    write('settings', '{"quality":"medium"}');
    const kept = carried() as Record<string, string>;
    expect(kept.settings).toBe('{"quality":"medium"}');
    expect(kept).not.toHaveProperty('gone');
    vi.unstubAllGlobals();
    expect(carried()).toBeUndefined();
  });

  it('does not take a page that was loaded again for one that crashed', () => {
    write('boot', null);
    restore({ boot: 'running', units: 'metres' });
    expect(read('boot')).toBeNull();
    expect(read('units')).toBe('metres');
  });
});

describe('a lost picture', () => {
  function stage(answer = true) {
    vi.useFakeTimers();
    const canvas = new EventTarget();
    const page = Object.assign(new EventTarget(), { hidden: false });
    const log: string[] = [];
    watchPicture(
      canvas,
      page,
      {
        lost: () => (log.push('lost'), answer),
        offer: () => log.push('offer'),
        reload: () => log.push('reload'),
      },
      4000,
    );
    const lose = () => {
      const e = new Event('webglcontextlost', { cancelable: true });
      canvas.dispatchEvent(e);
      return e;
    };
    const show = (hidden: boolean) => {
      page.hidden = hidden;
      page.dispatchEvent(new Event('visibilitychange'));
    };
    return { log, lose, back: () => canvas.dispatchEvent(new Event('webglcontextrestored')), show };
  }

  it('comes back by loading the page again, once', () => {
    const s = stage();
    // Without this the browser never gives the context back.
    expect(s.lose().defaultPrevented).toBe(true);
    vi.advanceTimersByTime(1000);
    s.back();
    vi.advanceTimersByTime(20_000);
    expect(s.log).toEqual(['lost', 'reload']);
  });

  it('offers to load it when it does not come back', () => {
    const s = stage();
    s.lose();
    vi.advanceTimersByTime(20_000);
    expect(s.log).toEqual(['lost', 'offer']);
    s.back();
    expect(s.log).toEqual(['lost', 'offer', 'reload']);
  });

  it('waits in the background', () => {
    const s = stage();
    s.show(true);
    s.lose();
    s.back();
    vi.advanceTimersByTime(60_000);
    expect(s.log).toEqual(['lost']);
    s.show(false);
    expect(s.log).toEqual(['lost', 'reload']);
  });

  it('asks first when it happens again and again', () => {
    const s = stage(false);
    s.lose();
    vi.advanceTimersByTime(1);
    s.back();
    vi.advanceTimersByTime(1);
    expect(s.log).not.toContain('reload');
    expect(s.log).toContain('offer');
  });

  it('does nothing while all is well', () => {
    const s = stage();
    s.show(true);
    s.show(false);
    vi.advanceTimersByTime(60_000);
    expect(s.log).toEqual([]);
  });
});
