import { describe, expect, it } from 'vitest';
import { rng } from '../src/game/random.ts';
import {
  ASSIST,
  Meter,
  PullFlick,
  RHYTHM,
  evaluatePutt,
  evaluateSwing,
  learnRhythm,
  lowest,
  meterSwing,
  oneTap,
  pullLength,
  strikeWords,
  type Finish,
  type Sample,
} from '../src/game/swing.ts';

const L = 219;
const d = ASSIST.standard;
/** A ball that ended `side` metres off its line after it set off for `start`. */
const ended = (side: number, start = 0, length = 250): Finish => ({ side, start, length });

/** [x, y, t] triples in the form a phone reports them: about 60 Hz back and 120 Hz down, uneven gaps. */
const rec = (s: string): Sample[] =>
  s
    .trim()
    .split(/\s+/)
    .map((p) => {
      const [x, y, t] = p.split(',').map(Number);
      return { x: x!, y: y!, t: t! };
    });

// Thumb traces on a 390 x 844 screen, full swing. The thumb arcs a little to the right on the way back.
const FAST =
  rec(`201,585,0 201,586,16 201,588,33 201.3,593,50 201.7,600,66 202,609,83 202.3,620,100 203,632,116 203.3,645,133 204,659,150 204.3,672,166
 205,686,183 205.3,699,200 205.7,711,216 206,723,233 206.3,734,250 206.7,744,266 207,753,283 207,761,300 207.3,769,316 207.3,775,333 207.7,781,350 207.7,786,366
 208,790,383 208,794,400 208,797,416 208,799,433 208,801,450 208,802,466 208,803,483 208,803.7,500 208,804,560 208,803,640 207.7,800,648 207.3,794,656 207,785,665
 206.7,773,673 206,759,681 205.3,743,690 204.7,725,698 204,705,706 203.7,685,715 203.3,664,723 203,643,731 202.7,622,740 202.3,602,748 202,583,756 202,565,765`);
const tail = (pts: Sample[], k: number) =>
  pts.map((p) => ({ ...p, t: p.t <= 640 ? p.t : 640 + (p.t - 640) * k }));
// This thumb came through in 100 ms. At 1.6 times that it keeps the starting rhythm.
const GOOD = tail(FAST, 1.6);
const QUICK = tail(FAST, 0.8);
const shift = (pts: Sample[], from: number, dx: number) =>
  pts.map((p) => (p.t < from ? p : { ...p, x: p.x + (dx * (p.t - from)) / 185 }));

describe('pull and flick', () => {
  it('reads a clean full swing as full power, straight, well struck', () => {
    const s = evaluateSwing(GOOD, L, d)!;
    expect(s.power).toBe(1);
    expect(s.backMs).toBeGreaterThan(450);
    expect(s.downMs).toBeGreaterThan(145);
    expect(s.downMs).toBeLessThan(175);
    expect(Math.abs(s.pathDeg)).toBeLessThan(0.8);
    expect(Math.abs(s.faceDeg)).toBeLessThan(2);
    expect(s.strikeQ).toBeGreaterThan(0.98);
  });

  it('does not charge for waiting at the top, even when the screen sent nothing meanwhile', () => {
    const wait = GOOD.map((p) => (p.t > 560 ? { ...p, t: p.t + 900 } : p)).filter(
      (p) => p.y !== 803 || p.t < 560,
    );
    expect(evaluateSwing(wait, L, d)!.downMs).toBeLessThan(185);
  });

  it('opens the face when the thumb misses to the right, closes it to the left', () => {
    const right = evaluateSwing(shift(GOOD, 640, 24), L, d)!;
    const left = evaluateSwing(shift(GOOD, 640, -24), L, d)!;
    const mid = evaluateSwing(GOOD, L, d)!;
    expect(right.faceDeg).toBeGreaterThan(mid.faceDeg + 1.5);
    expect(left.faceDeg).toBeLessThan(mid.faceDeg - 1.5);
    expect(right.pathDeg).toBeGreaterThan(mid.pathDeg);
  });

  it('names a flight by its curve and its finish, as the hand sees it', () => {
    const s = evaluateSwing(GOOD, L, d)!;
    const say = (f: Finish, lefty = false) => strikeWords(s, false, d, f, lefty);
    expect(say(ended(0))).toBe('Pure');
    // Nobody calls a ball crooked that ends within three yards of its line, however it got there.
    for (const start of [0, 2, -2, 12, -12])
      for (const side of [2.7, -2.7, 1, 0])
        expect(say(ended(side, start))).toMatch(/^Pure(: a touch of (draw|fade))?$/);
    expect(say(ended(-2, 10))).toBe('Pure: a touch of draw');
    expect(say(ended(-9, 3))).toBe('Pure: draw');
    expect(say(ended(-24, 3))).toBe('Pure: hook');
    expect(say(ended(24, -3))).toBe('Pure: slice');
    expect(say(ended(12, 12))).toBe('Pure: push');
    expect(say(ended(30, 14))).toBe('Pure: push slice');
    // The same picture seen from the other side of the ball.
    for (const [side, start] of [
      [-24, 3],
      [12, 12],
      [30, 14],
      [-2, 10],
    ] as const)
      expect(say(ended(-side, -start), true)).toBe(say(ended(side, start)));
  });

  it('names the tempo only outside the good window of the level', () => {
    const at = (tempo: number, a = d) =>
      strikeWords({ power: 1, pathDeg: 0, faceDeg: 0, strikeQ: 0.9, tempo }, false, a, ended(0));
    for (const a of Object.values(ASSIST)) {
      expect(at(a.tempoGood * 0.99, a)).toBe('Solid');
      expect(at(a.tempoGood * 1.01, a)).toBe('Solid: slow');
      expect(at(-a.tempoGood * 1.01, a)).toBe('Solid: quick');
    }
  });

  it('says how the ball was struck', () => {
    const hit = (o: object, lefty = false, f = ended(0)) =>
      strikeWords({ power: 1, pathDeg: 0, faceDeg: 0, strikeQ: 0.9, tempo: 0, ...o }, false, d, f, lefty);
    expect(hit({ low: 0.6 })).toBe('Fat');
    expect(hit({ low: 0.1 })).toBe('A little heavy');
    expect(hit({ low: -0.1 })).toBe('A little thin');
    expect(hit({ low: -0.5 })).toBe('Thin');
    expect(hit({ off: 12 })).toBe('Off the toe');
    expect(hit({ off: 12 }, true)).toBe('Off the heel');
    expect(hit({ low: -0.1 }, false, { ...ended(0), bladed: true })).toBe('Bladed');
  });

  it('punishes hurry, more on Sim than on Casual, and mirrors it for left-handers', () => {
    const sim = evaluateSwing(QUICK, L, ASSIST.sim)!;
    const easy = evaluateSwing(QUICK, L, ASSIST.casual)!;
    expect(sim.tempo).toBeLessThan(evaluateSwing(GOOD, L, d)!.tempo);
    expect(sim.strikeQ).toBeLessThan(easy.strikeQ);
    const lefty = evaluateSwing(QUICK, L, ASSIST.sim, 1, true)!;
    expect(lefty.faceDeg).toBeGreaterThan(sim.faceDeg);
  });

  it('names a miss from the side the golfer stands on', () => {
    // Late through the ball: the face is still open, to the right for one hand and to the left for the other.
    const late = tail(FAST, 3);
    const right = evaluateSwing(late, L, d)!;
    const left = evaluateSwing(late, L, d, 1, true)!;
    expect(right.faceDeg).toBeGreaterThan(0.6);
    expect(left.faceDeg).toBeLessThan(-0.6);
    // And the club comes to the ground before the ball for either.
    expect(right.low).toBeGreaterThan(0.3);
    expect(left.low).toBe(right.low);
    const putt = { power: 1, pathDeg: 2, faceDeg: 2, strikeQ: 1, tempo: 0 };
    const off = ended(0.15, 0.15, 5);
    expect(strikeWords(putt, true, d, off)).toBe('Pushed a little');
    expect(strikeWords(putt, true, d, off, true)).toBe('Pulled a little');
    expect(strikeWords(putt, true, d, ended(0.4, 0.4, 5))).toBe('Pushed');
    expect(strikeWords(putt, true, d, ended(0.4, 0.05, 5))).toBe('Rolled true');
  });

  it('meets the ball off the middle of the face when the thumb crosses far beside it', () => {
    expect(evaluateSwing(GOOD, L, d)!.off).toBe(0);
    const toe = evaluateSwing(shift(GOOD, 640, 40), L, d)!;
    const heel = evaluateSwing(shift(GOOD, 640, -40), L, d)!;
    expect(toe.off).toBeGreaterThan(7);
    expect(heel.off).toBeLessThan(-7);
  });

  it('is harder to hold past full: a narrower window, and a face that errs more', () => {
    const stretch = (pts: Sample[], k: number) => pts.map((p) => ({ ...p, y: 585 + (p.y - 585) * k }));
    const full = evaluateSwing(shift(GOOD, 640, 24), L, d)!;
    const over = evaluateSwing(stretch(shift(GOOD, 640, 24), 1.1), L, d)!;
    expect(over.power).toBe(1.08);
    expect(over.faceDeg).toBeGreaterThan(full.faceDeg * 1.25);
    // Struck in time it costs nothing.
    expect(evaluateSwing(stretch(GOOD, 1.1), L, d)!.strikeQ).toBeGreaterThan(0.98);
    // A tempo that is just good enough for a full swing is not good enough past it.
    const slow = tail(FAST, 1.77);
    expect(evaluateSwing(slow, L, d)!.low).toBeLessThan(0.05);
    expect(evaluateSwing(stretch(slow, 1.1), L, d)!.low).toBeGreaterThan(0.05);
  });

  it('is fat when the thumb slows into the ring, and thin when it snatches from the top', () => {
    /** Back in 600 ms and up again in 170, by a share of the way for each share of the time. */
    const flick = (way: (k: number) => number): Sample[] => {
      const pts: Sample[] = [];
      for (let t = 0; t <= 600; t += 10)
        pts.push({ x: 200, y: 560 + L * Math.sin((Math.PI / 2) * (t / 600)), t });
      for (let t = 0; t <= 190; t += 5) pts.push({ x: 200, y: 560 + L * (1 - way(t / 170)), t: 660 + t });
      return pts;
    };
    const low = (way: (k: number) => number) => evaluateSwing(flick(way), L, ASSIST.sim, null)!.low!;
    expect(low((k) => k)).toBeCloseTo(0);
    expect(low((k) => k ** 1.7)).toBeCloseTo(0);
    expect(low((k) => (k < 0.7 ? k * 1.25 : 0.875 + (k - 0.7) * 0.42))).toBeGreaterThan(0.25);
    expect(low((k) => (k < 0.2 ? k * 2 : 0.4 + (k - 0.2) * 0.75))).toBeLessThan(-0.25);
  });

  it('snaps to the target on Standard and not on Pro', () => {
    const p76 = GOOD.map((p) => ({ ...p, y: 585 + (p.y - 585) * 0.767 }));
    expect(evaluateSwing(p76, L, d, 0.76)!.power).toBe(0.76);
    expect(evaluateSwing(p76, L, ASSIST.pro, 0.76)!.power).not.toBe(0.76);
  });

  it('calls it off for a short pull, a lift without a flick, and a slow return', () => {
    expect(
      evaluateSwing(
        GOOD.map((p) => ({ ...p, y: 585 + (p.y - 585) * 0.1 })),
        L,
        d,
      ),
    ).toBeNull();
    expect(
      evaluateSwing(
        GOOD.filter((p) => p.t <= 560),
        L,
        d,
      ),
    ).toBeNull();
    expect(
      evaluateSwing(
        GOOD.map((p) => (p.t > 640 ? { ...p, t: 640 + (p.t - 640) * 8 } : p)),
        L,
        d,
      ),
    ).toBeNull();
    expect(evaluateSwing([], L, d)).toBeNull();
  });

  it('accepts a flick that leaves the glass just before the ball', () => {
    const s = evaluateSwing(
      GOOD.filter((p) => p.t <= 786),
      L,
      d,
    )!;
    expect(s.power).toBe(1);
    expect(s.downMs).toBeLessThan(180);
  });

  it('learns the rhythm of a quick thumb, so the same swing stops costing distance', () => {
    let rhythm = RHYTHM;
    const first = evaluateSwing(QUICK, L, d, 1, false, rhythm)!;
    for (let i = 0; i < 12; i++)
      rhythm = learnRhythm(rhythm, evaluateSwing(QUICK, L, d, 1, false, rhythm)!.rawTempo, i);
    const last = evaluateSwing(QUICK, L, d, 1, false, rhythm)!;
    expect(first.strikeQ).toBeLessThan(0.98);
    expect(last.strikeQ).toBeGreaterThan(0.99);
    expect(evaluateSwing(GOOD, L, d, 1, false, rhythm)!.tempo).toBeGreaterThan(0.3);
  });

  it('does not let one odd swing spoil the next', () => {
    const slow = Math.log(600 / 220);
    const next = (n: number, start: number, raw: number) => Math.abs(learnRhythm(start, raw, n) - start);
    // Half a second and more on the way down, or a twitch: no thumb swings like that twice.
    for (const n of [0, 1, 5])
      for (const raw of [slow, 1.4, -2]) expect(next(n, RHYTHM, raw)).toBeLessThan(0.02);
    // The first swing of all moves the mark by less than what still counts as perfect.
    expect(next(0, RHYTHM, 0.4)).toBeLessThan(ASSIST.casual.tempoPerfect);
    const after = learnRhythm(RHYTHM, slow, 0);
    expect(evaluateSwing(GOOD, L, d, 1, false, after)!.strikeQ).toBeGreaterThan(0.98);
  });

  it('leaves the whole pull room above the edge of the screen', () => {
    for (const [w, h] of [
      [390, 844],
      [360, 640],
      [844, 390],
      [768, 1024],
    ] as const) {
      const pull = pullLength(w, h, false);
      expect(lowest(h, pull) + 1.08 * pull).toBeLessThan(h - 10);
      // And there is a good part of the screen to begin on.
      expect(lowest(h, pull)).toBeGreaterThan(h * 0.6);
    }
  });

  it('reports back, down and through as it happens', () => {
    const f = new PullFlick();
    f.begin(GOOD[0]!, L);
    const seen = GOOD.slice(1).map((p) => (f.active ? f.add(p) : null));
    expect(seen.indexOf('down')).toBeGreaterThan(30);
    expect(seen.filter((s) => s === 'through')).toHaveLength(1);
    expect(f.peak).toBeCloseTo(1, 1);
  });

  it('fits the pull to the screen', () => {
    expect(Math.round(pullLength(390, 844, false))).toBe(219);
    expect(pullLength(844, 390, false)).toBeCloseTo(124.8);
    expect(pullLength(1280, 800, true)).toBe(220);
  });
});

describe('putting', () => {
  it('is linear in the pull and ignores tempo', () => {
    const half = GOOD.map((p) => ({ ...p, y: 585 + (p.y - 585) * 0.5 }));
    const s = evaluatePutt(half, L, ASSIST.pro)!;
    expect(s.power).toBeCloseTo(0.5, 2);
    expect(s.tempo).toBe(0);
    expect(
      evaluatePutt(
        half.map((p) => ({ ...p, t: p.t * 1.6 })),
        L,
        ASSIST.pro,
      )!.power,
    ).toBeCloseTo(0.5, 2);
  });
  it('turns a sideways miss into direction', () => {
    expect(evaluatePutt(shift(GOOD, 640, 10), L, ASSIST.sim)!.faceDeg).toBeGreaterThan(1.8);
    expect(evaluatePutt(shift(GOOD, 640, 10), L, ASSIST.casual)!.faceDeg).toBeLessThan(1.1);
  });
});

describe('meter', () => {
  it('runs tap, power, strike on the clock', () => {
    const m = new Meter();
    m.start(1000);
    expect(m.needle(1500)).toBeCloseTo(0.5);
    expect(m.needle(2200)).toBeCloseTo(1.08);
    expect(m.tap(1800)).toBeNull();
    expect(m.power).toBeCloseTo(0.8);
    expect(m.needle(2150)).toBeCloseTo(0.4);
    expect(m.tap(2520)).toBeCloseTo(20);
    expect(m.phase).toBe('idle');
  });
  it('gives up when nobody taps', () => {
    const m = new Meter();
    m.start(0);
    expect(m.expired(1500)).toBeNull();
    expect(m.expired(2300)).toBe('cancel');
    m.tap(900);
    expect(m.expired(2000)).toBe('late');
  });
  it('is kind inside the window and hard outside it', () => {
    expect(meterSwing(0.9, 20, d, 0.9)).toMatchObject({ faceDeg: 0, strikeQ: 1, power: 0.9 });
    const late = meterSwing(0.9, 160, d, 0.9);
    expect(late.faceDeg).toBeGreaterThan(3);
    expect(late.strikeQ).toBeLessThan(0.9);
    expect(meterSwing(0.9, 160, d, 0.9, true).faceDeg).toBe(-late.faceDeg);
  });
  it('strikes early thin and late fat', () => {
    expect(meterSwing(0.9, 0, d, null).low).toBe(0);
    expect(meterSwing(0.9, 250, d, null).low).toBeGreaterThan(0.3);
    expect(meterSwing(0.9, -250, d, null).low).toBeLessThan(-0.3);
  });
  it('one tap scatters around the plan', () => {
    const r = rng(3);
    const all = Array.from({ length: 400 }, () => oneTap(0.8, false, r));
    const mean = all.reduce((s, x) => s + x.power, 0) / 400;
    expect(mean).toBeCloseTo(0.8, 2);
    expect(all.every((x) => x.strikeQ <= 1 && x.strikeQ >= 0.6 && Math.abs(x.faceDeg) < 6)).toBe(true);
    expect(oneTap(0.8, true, rng(1))).toMatchObject({ strikeQ: 1, tempo: 0 });
  });
});
