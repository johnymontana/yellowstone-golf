import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackGesture } from '../src/ui/back.ts';

/** A tab: its history and what the page in it hears. `before`: pages visited earlier. */
class Tab {
  entries: { state: unknown; ours: boolean }[];
  at: number;
  left = false;
  refuses = false;
  private readonly ears = new Map<string, (() => void)[]>();
  readonly history: History;

  constructor(before = 1) {
    this.entries = [
      ...Array.from({ length: before }, () => ({ state: null, ours: false })),
      { state: null, ours: true },
    ];
    this.at = before;
    const tab = this;
    this.history = {
      get length() {
        return tab.entries.length;
      },
      get state() {
        return tab.entries[tab.at]!.state;
      },
      pushState(state: unknown) {
        if (tab.refuses) throw new Error('SecurityError');
        tab.entries.splice(tab.at + 1, Infinity, { state: structuredClone(state), ours: true });
        tab.at++;
      },
      go: (n: number) => void setTimeout(() => this.move(n), 5),
    } as unknown as History;
  }
  addEventListener(type: string, f: () => void): void {
    this.ears.set(type, [...(this.ears.get(type) ?? []), f]);
  }
  emit(type: string): void {
    for (const f of this.ears.get(type) ?? []) f();
  }
  move(n: number): void {
    const to = this.at + n;
    if (to < 0 || to >= this.entries.length) return;
    this.at = to;
    if (!this.entries[to]!.ours) this.left = true;
    else this.emit('popstate');
  }
}

describe('the Back gesture', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  function page(tab: Tab) {
    const open: string[] = [];
    const g = new BackGesture(
      {
        can: () => open.length > 0,
        back: () => (open.at(-1) === 'hole' ? open.push('menu') : open.at(-1) === 'card' ? 0 : open.pop()),
      },
      tab as unknown as Window,
    );
    return {
      open,
      show: (s: string) => (open.push(s), g.sync()),
      touch: () => tab.emit('pointerup'),
      back: () => (tab.move(-1), vi.advanceTimersByTime(400)),
      leave: () => ((open.length = 0), g.sync(), vi.advanceTimersByTime(400)),
    };
  }

  it('leaves the page from the title, as it always did', () => {
    const tab = new Tab();
    const p = page(tab);
    p.touch();
    expect(tab.entries).toHaveLength(2);
    p.back();
    expect(tab.left).toBe(true);
  });

  it('closes what is open, one after the other, and opens the menu on a hole', () => {
    const tab = new Tab();
    const p = page(tab);
    p.show('hole');
    p.show('help');
    p.show('rules');
    p.back();
    expect(p.open).toEqual(['hole', 'help']);
    // At once again, without a touch in between.
    p.back();
    expect(p.open).toEqual(['hole']);
    p.touch();
    p.back();
    expect(p.open).toEqual(['hole', 'menu']);
    expect(tab.left).toBe(false);
  });

  it('leaves a sheet alone that waits for an answer', () => {
    const tab = new Tab();
    const p = page(tab);
    p.show('card');
    for (let i = 0; i < 5; i++) {
      p.back();
      p.touch();
    }
    expect(p.open).toEqual(['card']);
    expect(tab.left).toBe(false);
  });

  it('does not pile up entries, and takes its own off on the title', () => {
    const tab = new Tab();
    const p = page(tab);
    for (let i = 0; i < 20; i++) {
      p.show('hole');
      p.show('help');
      p.back();
      p.touch();
      p.leave();
    }
    expect(tab.entries.length).toBeLessThanOrEqual(4);
    expect(tab.at).toBe(1);
    p.back();
    expect(tab.left).toBe(true);
  });

  it('goes back once more when Forward leads onto one of its entries on the title', () => {
    const tab = new Tab();
    const p = page(tab);
    p.show('hole');
    p.leave();
    tab.move(1);
    vi.advanceTimersByTime(400);
    expect(tab.at).toBe(1);
    expect(p.open).toEqual([]);
  });

  it('finds its entries again after a reload', () => {
    const tab = new Tab();
    page(tab).show('hole');
    expect(tab.at).toBe(3);
    const again = page(tab);
    again.show('hole');
    expect(tab.entries).toHaveLength(4);
    again.leave();
    expect(tab.at).toBe(1);
  });

  it('never steps back over an entry of the page around it', () => {
    const tab = new Tab();
    const p = page(tab);
    p.show('hole');
    tab.entries.push({ state: null, ours: true });
    tab.at++;
    p.leave();
    expect(tab.at).toBe(4);
  });

  it('gives up quietly where the history may not be touched', () => {
    const tab = new Tab();
    tab.refuses = true;
    const p = page(tab);
    p.show('hole');
    p.show('help');
    p.touch();
    p.leave();
    expect(tab.entries).toHaveLength(2);
  });
});
