import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Game } from '../src/game/game.ts';
import { ClubWheel, FASTER, FURTHER, HIGHER, HOW, Input, missed, onPlayer } from '../src/game/input.ts';
import { ASSIST, RHYTHM, evaluateSwing, type Sample } from '../src/game/swing.ts';
import type { SwingView } from '../src/ui/swingview.ts';

const L = 219;

/** A thumb that goes through the given heights below the start: [ms, px down]. A step every 16 ms. */
function thumb(...way: [number, number][]): Sample[] {
  const pts: Sample[] = [{ x: 0, y: 0, t: 0 }];
  let [t0, y0] = [0, 0];
  for (const [t, y] of way) {
    for (let k = t0 + 16; k < t; k += 16) pts.push({ x: 0, y: y0 + ((y - y0) * (k - t0)) / (t - t0), t: k });
    pts.push({ x: 0, y, t });
    [t0, y0] = [t, y];
  }
  return pts;
}

describe('a gesture that is not a swing', () => {
  const swing = (p: Sample[]) => evaluateSwing(p, L, ASSIST.standard, 1, false, RHYTHM);

  it('is told to be faster when the thumb came up too slowly', () => {
    for (const p of [thumb([600, 200], [2200, -5]), thumb([600, 200], [2000, 20])]) {
      expect(swing(p)).toBeNull();
      expect(missed(p, L, false)).toBe(FASTER);
    }
    // A wait at the top is not part of the flick.
    expect(missed(thumb([600, 200], [3000, 200], [4400, -5]), L, false)).toBe(FASTER);
  });

  it('is shown the movement when the pull was too short', () => {
    for (const p of [thumb([200, 25]), thumb([200, 25], [300, -4])]) {
      expect(swing(p)).toBeNull();
      expect(missed(p, L, false)).toBe(HOW);
    }
  });

  it('is told to go on when the flick stopped short of the ball', () => {
    const p = thumb([600, 200], [690, 110]);
    expect(swing(p)).toBeNull();
    expect(missed(p, L, false)).toBe(FURTHER);
  });

  it('is left alone when the pull was let go on purpose', () => {
    expect(missed(thumb([600, 200]), L, false)).toBeNull();
    expect(missed(thumb([600, 200], [1400, 195]), L, false)).toBeNull();
    // Put back by hand, all the way or half of it.
    expect(missed(thumb([600, 200], [4000, -3]), L, false)).toBeNull();
    expect(missed(thumb([600, 200], [1100, 90], [1500, 90]), L, false)).toBeNull();
    // Somebody who has never swung may think that the ball flies when he lets go.
    expect(missed(thumb([600, 200]), L, true)).toBe(HOW);
  });
});

describe('the wheel', () => {
  const clubs = (dy: number, n: number, gap: number) => {
    const w = new ClubWheel();
    let got = 0;
    for (let i = 0; i < n; i++) got += w.turn(dy, 1000 + i * gap);
    return got;
  };

  it('takes one or two clubs for a swipe on a trackpad, however long', () => {
    expect(clubs(6, 10, 16)).toBe(1);
    expect(clubs(18, 20, 16)).toBe(2);
    expect(clubs(-18, 20, 16)).toBe(-2);
    expect(clubs(40, 80, 12)).toBe(2);
  });

  it('takes one club for each notch of a mouse', () => {
    expect(clubs(100, 5, 90)).toBe(5);
    expect(clubs(-120, 3, 300)).toBe(-3);
  });

  it('starts again after a pause or a turn', () => {
    const w = new ClubWheel();
    const swipe = (dy: number, t: number) =>
      [...Array(12).keys()].reduce((n, i) => n + w.turn(dy, t + i * 16), 0);
    expect([swipe(20, 0), swipe(20, 600), swipe(-20, 800)]).toEqual([1, 1, -1]);
  });
});

describe('the hands on the game', () => {
  let on: Record<string, (e: unknown) => void>;
  let wide: Record<string, (e: unknown) => void>;
  let said: (string | null)[];
  let focus: { blur(): void } | null;
  let calls: string[];
  let ticks: string[];
  let down: number[];
  let game: { stage: string; hud: { putting: boolean; teach: boolean } } & Record<string, unknown>;
  let input: Input;

  class Button {
    closest = (s: string) => (s.includes('button') ? this : null);
    blur = () => (focus = null);
  }

  beforeEach(() => {
    on = {};
    wide = {};
    said = [];
    calls = [];
    ticks = [];
    down = [];
    focus = null;
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => kept.set(k, v),
      removeItem: (k: string) => kept.delete(k),
    });
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('HTMLElement', class {});
    vi.stubGlobal('Element', Button);
    vi.stubGlobal('HTMLButtonElement', Button);
    vi.stubGlobal('document', {
      get activeElement() {
        return focus;
      },
    });
    vi.stubGlobal('addEventListener', (k: string, f: (e: unknown) => void) => (wide[k] = f));
    const log =
      (name: string) =>
      (...a: unknown[]) => (
        calls.push(
          [name, ...a.map((v) => (typeof v === 'number' ? Math.sign(v) : typeof v === 'object' ? '' : v))]
            .join(' ')
            .trim(),
        ),
        true
      );
    game = {
      stage: 'aim',
      free: false,
      tempo: RHYTHM,
      assist: ASSIST.standard,
      hud: { putting: false, teach: false },
      settings: {
        swing: 'flick',
        units: 'yards',
        difficulty: 'standard',
        large: false,
        lefty: false,
        meterPace: 1,
      },
      planner: {
        plan: { power: 1 },
        mark: 0.9,
        wanted: null,
        tapped: 1,
        scale: () => ({ marks: [], target: 0.9, targetLabel: '', note: '', live: null }),
        types: [],
      },
      touched: () => {},
      attend: () => {},
      learn: () => {},
      backswing: () => {
        game.stage = 'swing';
      },
      downswing: (x: number) => down.push(x),
      tick: (m: string) => ticks.push(m),
      cancelSwing: () => {
        game.stage = 'aim';
      },
      chance: () => 1,
      hit: () => ((game.stage = 'aim'), calls.push('hit'), true),
      nudge: log('nudge'),
      stepClub: log('club'),
      aimAtScreen: log('target'),
      skip: log('skip'),
    };
    const view = {
      begin: () => {},
      pull: () => {},
      meter: () => {},
      needle: () => {},
      hint: () => said.push('hint'),
      higher: (_x: number, y: number, words: string) => said.push(`${words} ${Math.round(y)}`),
      end: (w: string | null) => said.push(w),
    };
    const el = { style: {}, addEventListener: (k: string, f: (e: unknown) => void) => (on[k] = f) };
    input = new Input(el as unknown as HTMLElement, game as unknown as Game, view as unknown as SwingView);
  });
  afterEach(() => vi.unstubAllGlobals());

  const press = (x: number, y: number, way: Sample[]) => {
    const e = (s: Sample) => ({
      pointerId: 1,
      pointerType: 'touch',
      button: 0,
      clientX: x + s.x,
      clientY: y + s.y,
      timeStamp: s.t,
    });
    on['pointerdown']!(e(way[0]!));
    for (const s of way.slice(1)) on['pointermove']!(e(s));
    on['pointerup']!(e(way[way.length - 1]!));
  };

  it('swings on a pull that begins on the player, above the usual place', () => {
    press(170, 395, thumb([600, 200], [780, -6]));
    expect(calls).toEqual(['hit']);
  });

  it('still aims with a drag beside him, above him or to the side', () => {
    press(370, 395, thumb([300, 120]));
    press(170, 200, thumb([300, 120]));
    press(
      170,
      395,
      thumb([300, 60]).map((s) => ({ ...s, x: s.y })),
    );
    expect(new Set(calls.map((c) => c.split(' ')[0]))).toEqual(new Set(['nudge']));
  });

  it('marks the power, the full swing and the top, each once', () => {
    press(200, 500, thumb([600, 225], [780, -6]));
    expect(ticks).toEqual(['mark', 'full', 'top']);
    // Back over the mark and out again: it is not told twice.
    ticks.length = 0;
    press(200, 500, thumb([400, 206], [500, 190], [700, 210], [880, -6]));
    expect(ticks.filter((t) => t === 'mark')).toHaveLength(1);
  });

  it('brings the club down with the thumb', () => {
    press(200, 500, thumb([600, 200], [780, -6]));
    expect(down.length).toBeGreaterThan(5);
    for (let i = 1; i < down.length; i++) expect(down[i]!).toBeGreaterThan(down[i - 1]!);
    expect(down.at(-1)!).toBeGreaterThan(0.85);
  });

  it('asks for a higher start where a full pull has no room, and is one length everywhere else', () => {
    press(200, 640, thumb([600, 180], [780, -6]));
    expect(calls).toEqual([]);
    expect(said).toEqual([`${HIGHER} 591`]);
    const powers: number[] = [];
    game.hit = (s: { power: number }) => ((game.stage = 'aim'), powers.push(s.power));
    for (const y of [420, 500, 590]) press(200, y, thumb([600, 120], [780, -6]));
    expect(powers).toHaveLength(3);
    expect(new Set(powers).size).toBe(1);
  });

  it('knows where the player stands for either hand and on the green', () => {
    expect(onPlayer(330, 395, 390, 844, false, false)).toBe(false);
    expect(onPlayer(330, 395, 390, 844, false, true)).toBe(true);
    expect(onPlayer(170, 200, 390, 844, true, false)).toBe(true);
    expect(onPlayer(170, 200, 844, 390, true, false)).toBe(false);
  });

  it('says something when nothing was struck', () => {
    press(200, 520, thumb([600, 200], [2200, -5]));
    press(200, 520, thumb([200, 25]));
    press(200, 520, thumb([600, 200]));
    press(200, 520, [
      { x: 0, y: 0, t: 0 },
      { x: 0, y: 0, t: 90 },
    ]);
    // Only a touch to look.
    press(200, 520, [
      { x: 0, y: 0, t: 0 },
      { x: 0, y: 0, t: 900 },
    ]);
    expect(said).toEqual([FASTER, HOW, null, 'hint']);
    expect(calls).toEqual([]);
  });

  it('tells a learner who only swipes up how to swing, and lets everyone else aim with it', () => {
    game.hud.teach = true;
    press(200, 560, thumb([160, -150]));
    expect(said).toEqual([HOW]);
    expect(calls).toEqual([]);
    game.hud.teach = false;
    press(200, 560, thumb([160, -150]));
    expect(calls).toContain('nudge 0 1');
  });

  it('ends the lesson only after a good swing', () => {
    const slow = thumb([600, 200], [1480, -6]);
    expect(evaluateSwing(slow, L, ASSIST.standard, 1, false, RHYTHM)!.strikeQ).toBeLessThan(0.85);
    press(200, 520, slow);
    expect(calls).toEqual(['hit']);
    expect(localStorage.getItem('grand-loop/swung')).toBeNull();
    press(200, 520, thumb([600, 200], [780, -6]));
    expect(localStorage.getItem('grand-loop/swung')).toBe('1');
  });

  it('stops a swing in three presses on Escape or when the menu opens, before the power is set and after', () => {
    const press = (key: string, timeStamp: number) =>
      wide['keydown']!({ key, timeStamp, preventDefault: () => {} });
    const menu = vi.fn(() => true);
    input.onKey = menu;
    for (const stop of [() => press('Escape', 730), () => (input.enabled = false)])
      for (const presses of [[0], [0, 700]]) {
        input.enabled = true;
        for (const t of presses) press(' ', t);
        input.frame(720, 0.02);
        expect(game.stage).toBe('swing');
        stop();
        for (let t = 740; t < 4000; t += 20) input.frame(t, 0.02);
        expect(game.stage).toBe('aim');
      }
    expect(calls).toEqual([]);
    expect(menu).not.toHaveBeenCalled();
    press('Escape', 5000);
    input.enabled = true;
    press('Escape', 5100);
    expect(menu).toHaveBeenCalledOnce();
  });

  it('gives Space back to the swing after a click on a button, but not after a key', () => {
    const b = new Button();
    const space = { key: ' ', timeStamp: 0, preventDefault: () => {} };
    game.settings = { ...(game.settings as object), swing: 'tap' };
    focus = b;
    wide['click']!({ detail: 0, target: b });
    wide['keydown']!(space);
    expect(calls).toEqual([]);
    wide['click']!({ detail: 1, target: b });
    wide['keydown']!(space);
    expect(calls).toEqual(['hit']);
    expect(input.enabled).toBe(true);
  });
});
