/**
 * Hands to game. One pointer path for touch, pen and mouse. A press low on the screen that goes down
 * is a swing, and so is one that goes straight down from the player; a press that goes sideways, or starts
 * higher up, aims; a tap sets the target.
 */
import type { Swing } from '../physics/types.ts';
import type { SwingView } from '../ui/swingview.ts';
import { traced } from './card.ts';
import type { Game } from './game.ts';
import { rng } from './random.ts';
import { write } from './store.ts';
import {
  CANCEL,
  METER,
  Meter,
  PullFlick,
  evaluatePutt,
  evaluateSwing,
  lowest,
  meterPutt,
  meterSwing,
  oneTap,
  pullLength,
  samples,
  type Sample,
} from './swing.ts';

/** Share of the screen, from the bottom, where a press can start a swing. A phone on its side has less room to pull. */
const zone = (): number => (innerHeight > innerWidth ? 0.52 : 0.66);
/** Presses this close to the side edges belong to the phone's own gestures. */
const EDGE = 20;
const TAP_MS = 320;
const TAP_PX = 9;
/** A thumb that takes longer than this on the way up is putting the club back. */
const IDLE = 2600;
export const FASTER = 'Flick up faster';
export const FURTHER = 'Flick up past the ring';
export const HOW = 'Pull down, then flick up';
export const HIGHER = 'Start higher: put your thumb on the ring';
/** Milliseconds before the strike at which the club starts down for whoever strikes by taps. */
const DOWN = 280;

/**
 * What to tell somebody whose gesture was not a swing, judged by what the thumb did. Null where the swing was called off
 * on purpose. A `learner` who pulls and lets go is taken for one who expects the ball to fly.
 */
export function missed(pts: readonly Sample[], L: number, learner: boolean): string | null {
  const a = pts[0]!;
  const end = pts[pts.length - 1]!;
  let top = a;
  for (const p of pts) if (p.y > top.y) top = p;
  const pull = top.y - a.y;
  if (pull < CANCEL * L) return HOW;
  if (top.y - end.y < 0.15 * pull) return learner ? HOW : null;
  // Waiting at the top is no part of the flick.
  for (const p of pts) if (p.y > a.y + 0.95 * pull) top = p;
  const late = pts.find((p) => p.t >= end.t - 90) ?? a;
  const rising = (late.y - end.y) / Math.max(1, end.t - late.t);
  if (end.t - top.t > IDLE || (end.y > a.y && rising < 0.03)) return null;
  return end.y > a.y && rising >= 0.4 ? FURTHER : FASTER;
}

/** Whether a press at (x, y) is on the player or close to him, on a screen held upright. */
export const onPlayer = (
  x: number,
  y: number,
  w: number,
  h: number,
  putt: boolean,
  lefty: boolean,
): boolean => h > w && y > h * (putt ? 0.16 : 0.36) && Math.abs(x / w - (lefty ? 0.62 : 0.38)) < 0.34;

/** Clubs from a wheel: one for each notch of a mouse, one or two for a whole swipe on a trackpad, which sends events for a second or more. */
export class ClubWheel {
  private sum = 0;
  private taken = 0;
  private last = -Infinity;

  turn(dy: number, t: number): number {
    const gap = t - this.last;
    this.last = t;
    const notch = Math.abs(dy) >= 60 && gap > 45;
    if (gap > 180 || notch || dy * this.sum < 0) this.sum = this.taken = 0;
    this.sum += dy;
    if (this.taken > 1 || Math.abs(this.sum) < (this.taken ? 300 : 40)) return 0;
    this.taken++;
    return Math.sign(dy);
  }
}

type Grip = 'undecided' | 'swing' | 'aim' | 'look';

export class Input {
  private readonly game: Game;
  private readonly view: SwingView;
  private readonly el: HTMLElement;
  private readonly pull = new PullFlick();
  private grip: Grip | null = null;
  private id = -1;
  private start: Sample = { x: 0, y: 0, t: 0 };
  private at: Sample = { x: 0, y: 0, t: 0 };
  private readonly fingers = new Map<number, { x: number; y: number }>();
  private spread = 0;
  private meter: Meter | null = null;
  private readonly keys = new Set<string>();
  /** False while a sheet is open. */
  enabled = true;

  constructor(el: HTMLElement, game: Game, view: SwingView) {
    this.el = el;
    this.game = game;
    this.view = view;
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', (e) => this.down(e));
    el.addEventListener('pointermove', (e) => this.move(e));
    el.addEventListener('pointerup', (e) => this.up(e));
    el.addEventListener('pointercancel', (e) => this.drop(e));
    el.addEventListener('lostpointercapture', (e) => {
      if (e.pointerId === this.id && this.grip) this.drop(e);
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    addEventListener('keydown', (e) => this.key(e));
    addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => this.keys.clear());
    // A button that was clicked gives the keys back to the game; one that was reached with the keys keeps them.
    addEventListener(
      'click',
      (e) => {
        const b = e.detail > 0 && e.target instanceof Element ? e.target.closest('.layers button') : null;
        if (b && b === document.activeElement) (b as HTMLElement).blur();
      },
      { capture: true },
    );
  }

  private get canSwing(): boolean {
    return this.game.stage === 'aim' && !this.game.free;
  }

  private down(e: PointerEvent): void {
    if (!this.enabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
    this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.game.touched();
    if (this.fingers.size > 1) {
      // A second finger calls a swing off, and pinches in free look.
      if (this.grip === 'swing') this.callOff();
      this.grip = this.game.free ? 'look' : null;
      this.spread = this.gap();
      return;
    }
    const s = { x: e.clientX, y: e.clientY, t: e.timeStamp };
    if (this.meter) {
      this.meterTap(s.t);
      return;
    }
    if (this.game.stage === 'intro' || this.game.stage === 'flight') {
      this.game.skip();
      return;
    }
    if (this.game.stage !== 'aim') return;
    if (s.x < EDGE || s.x > innerWidth - EDGE) {
      if (e.pointerType !== 'mouse') return;
    }
    this.id = e.pointerId;
    this.start = this.at = s;
    this.el.setPointerCapture?.(e.pointerId);
    this.grip = this.game.free ? 'look' : 'undecided';
  }

  private move(e: PointerEvent): void {
    const f = this.fingers.get(e.pointerId);
    if (f) {
      f.x = e.clientX;
      f.y = e.clientY;
    }
    if (this.fingers.size > 1) {
      const g = this.gap();
      if (this.game.free && this.spread > 0 && g > 0) this.game.orbit(0, 0, this.spread / g);
      this.spread = g;
      return;
    }
    if (e.pointerId !== this.id || !this.grip) return;
    for (const s of samples(e)) {
      if (this.grip === 'undecided') this.decide(s, e.pointerType === 'mouse');
      if (this.grip === 'swing' && !this.swinging(s)) return;
      if (this.grip === 'aim') this.aiming(s);
      else if (this.grip === 'look')
        this.game.orbit(((s.x - this.at.x) / innerWidth) * 220, ((s.y - this.at.y) / innerHeight) * 1.8, 1);
      this.at = s;
    }
  }

  private decide(s: Sample, mouse: boolean): void {
    const dx = s.x - this.start.x;
    const dy = s.y - this.start.y;
    if (Math.hypot(dx, dy) < TAP_PX) return;
    const low = this.start.y > innerHeight * (1 - zone());
    const down = low
      ? dy > Math.abs(dx) * 0.8
      : dy > Math.abs(dx) * 1.7 &&
        onPlayer(
          this.start.x,
          this.start.y,
          innerWidth,
          innerHeight,
          this.game.hud.putting,
          this.game.settings.lefty,
        );
    // Whoever has not learnt the swing yet and only swipes up wants to strike: it is to say how, not to move the target.
    const swipe = low && this.game.hud.teach && -dy > Math.abs(dx) * 1.7;
    if (((dy > 0 && down) || swipe) && this.game.settings.swing === 'flick' && this.canSwing) {
      const L = pullLength(innerWidth, innerHeight, mouse) * (this.game.settings.large ? 1.12 : 1);
      // One length for the whole screen: a pull that got shorter near the bottom would hit the ball harder for the same way.
      const low = lowest(innerHeight, L);
      if (this.start.y > low) {
        this.grip = null;
        this.view.higher(this.start.x, low, HIGHER);
        return;
      }
      this.grip = 'swing';
      const scale = this.game.planner!.scale(this.game.settings.units);
      this.pull.begin(this.start, L);
      this.view.begin(this.start.x, this.start.y, L, scale, this.game.settings.lefty ? 1 : -1);
      this.ticks = { mark: scale.target, last: 0, top: false };
      this.game.backswing(0.01);
    } else this.grip = 'aim';
  }

  private aiming(s: Sample): void {
    // A thumb's width of travel turns a few degrees; the green asks for a finer hand.
    const fine = this.game.hud.putting ? 0.2 : 1;
    const deg = ((s.x - this.at.x) / Math.min(innerWidth, 900)) * 46 * fine;
    const up = -(s.y - this.at.y) / innerHeight;
    const far = Math.abs(s.y - this.start.y) > 26 ? up * 260 : 0;
    this.game.nudge(deg, this.game.hud.putting ? 0 : far);
  }

  /** Returns false once the swing is over. */
  private swinging(s: Sample): boolean {
    const now = this.pull.add(s);
    const { power, peak } = this.pull;
    this.view.pull(power, this.pull.dx);
    if (now === 'back') {
      this.passed(power);
      this.game.backswing(power);
    } else if (now === 'down') {
      if (!this.ticks.top) this.game.tick('top');
      this.ticks.top = true;
      this.game.downswing(1 - power / peak);
    }
    if (now !== 'through') return true;
    this.finish();
    return false;
  }

  /** Marks that the pull has gone by are told once, on the way back. */
  private passed(power: number): void {
    const { mark, last } = this.ticks;
    if (power <= last) return;
    this.ticks.last = power;
    const over = (at: number) => last < at && power >= at;
    if (mark !== null && over(mark)) this.game.tick('mark');
    else if (over(1)) this.game.tick('full');
  }
  private ticks: { mark: number | null; last: number; top: boolean } = { mark: null, last: 0, top: false };

  private finish(): void {
    const g = this.game;
    const target = g.planner!.wanted;
    const putt = g.hud.putting;
    const r = putt
      ? evaluatePutt(this.pull.pts, this.pull.L, g.assist, target)
      : evaluateSwing(this.pull.pts, this.pull.L, g.assist, target, g.settings.lefty, g.tempo);
    this.grip = null;
    this.pull.end();
    if (!r) {
      const word = missed(this.pull.pts, this.pull.L, g.hud.teach);
      g.cancelSwing();
      this.view.end(word);
      return;
    }
    if (!putt) g.learn(r.rawTempo);
    if (!this.hit(r, traced(this.pull.pts, this.pull.L))) this.view.end(null);
  }

  /** The lesson has done its work after the first good swing. */
  private hit(s: Swing, trace: ReturnType<typeof traced> | null = null): boolean {
    if (!this.game.hit(s, trace)) return false;
    if (s.strikeQ > 0.85 && Math.abs(s.low ?? 0) < 0.4) write('swung', '1');
    return true;
  }

  private up(e: PointerEvent): void {
    this.fingers.delete(e.pointerId);
    if (e.pointerId !== this.id) return;
    const grip = this.grip;
    const quick = e.timeStamp - this.start.t < TAP_MS;
    if (grip === 'swing') {
      for (const s of samples(e))
        if (this.grip === 'swing' && s.t > this.pull.pts[this.pull.pts.length - 1]!.t) this.swinging(s);
      if (this.grip === 'swing') this.finish();
    } else if (grip === 'undecided' && quick) this.tap(e);
    this.grip = null;
    this.id = -1;
  }

  private tap(e: PointerEvent): void {
    const g = this.game;
    const low = this.start.y > innerHeight * (1 - zone());
    if (low && this.canSwing && g.settings.swing !== 'flick') {
      this.swingByTap(e.timeStamp);
      return;
    }
    if (!g.hud.putting && !low)
      g.aimAtScreen((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2);
    else if (low) this.view.hint();
  }

  private drop(e: PointerEvent): void {
    this.fingers.delete(e.pointerId);
    if (e.pointerId !== this.id) return;
    if (this.grip === 'swing') this.callOff();
    this.grip = null;
    this.id = -1;
  }

  private callOff(): void {
    this.pull.end();
    this.view.end(null);
    this.game.cancelSwing();
    this.grip = null;
  }

  private gap(): number {
    const [a, b] = [...this.fingers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  private wheel(e: WheelEvent): void {
    if (!this.enabled || this.game.stage !== 'aim') return;
    e.preventDefault();
    if (this.game.free) {
      this.game.orbit(0, 0, Math.exp(e.deltaY * 0.0012));
      return;
    }
    const step = this.wheels.turn(e.deltaY * (e.deltaMode ? 33 : 1), e.timeStamp);
    if (step) this.game.stepClub(step > 0 ? 1 : -1);
  }
  private readonly wheels = new ClubWheel();

  /* Meter and one tap */

  private swingByTap(t: number): void {
    const g = this.game;
    const p = g.planner;
    if (!p || !this.canSwing) return;
    if (g.settings.swing === 'tap') {
      const { difficulty, lefty } = g.settings;
      g.hit(oneTap(p.tapped, g.hud.putting, rng(g.chance('tap')), difficulty, lefty));
      return;
    }
    const k = g.settings.meterPace;
    this.meter = new Meter({ rise: METER.rise * k, over: METER.over * k, fall: METER.fall * k });
    this.meter.start(t);
    const fall = METER.fall * k;
    const scale = p.scale(g.settings.units);
    this.ticks = { mark: scale.target, last: 0, top: false };
    this.view.meter(scale, g.assist.meterPerfect / fall, g.assist.meterGood / fall);
  }

  private meterTap(t: number): void {
    const m = this.meter!;
    const late = m.tap(t);
    if (late === null) return;
    this.strikeMeter(late);
  }

  private strikeMeter(late: number): void {
    const g = this.game;
    const m = this.meter!;
    this.meter = null;
    const target = g.planner!.wanted;
    const s = g.hud.putting
      ? meterPutt(m.power, late, g.assist, target)
      : meterSwing(m.power, late, g.assist, target, g.settings.lefty);
    if (m.power < 0.02 || !this.hit(s)) {
      this.view.end(null);
      g.cancelSwing();
    }
  }

  private dropMeter(): void {
    this.meter = null;
    this.view.end(null);
    this.game.cancelSwing();
  }

  /** Every frame: the needle, and keys held down. */
  frame(t: number, dt: number): void {
    const m = this.meter;
    if (m || this.fingers.size || this.keys.size) this.game.attend();
    if (m) {
      const n = m.needle(t);
      this.view.needle(n);
      if (m.phase === 'rise') this.passed(n);
      // The club has to be at the ball when the needle is at the mark.
      const left = m.power > 0 ? (n / m.power) * m.timing.fall : 0;
      if (m.phase === 'fall' && left < DOWN) this.game.downswing(1 - Math.max(0, left) / DOWN);
      else this.game.backswing(m.phase === 'rise' ? Math.max(0.01, n) : m.power);
      // The menu, opened in the middle of a swing, stops it.
      const over = this.enabled ? m.expired(t) : 'cancel';
      if (over === 'cancel') this.dropMeter();
      else if (over === 'late') this.strikeMeter(320);
    }
    if (!this.keys.size || this.game.stage !== 'aim' || !this.enabled) return;
    const k = (a: string, b: string) => (this.keys.has(a) || this.keys.has(b) ? 1 : 0);
    const turn = k('d', 'arrowright') - k('a', 'arrowleft');
    const far = k('w', 'arrowup') - k('s', 'arrowdown');
    if (!turn && !far) return;
    const slow = this.keys.has('shift') ? 0.25 : 1;
    if (this.game.free) this.game.orbit(turn * dt * 70, -far * dt * 0.7, 1);
    else
      this.game.nudge(
        turn * dt * (this.game.hud.putting ? 4 : 18) * slow,
        this.game.hud.putting ? 0 : far * dt * 45 * slow,
      );
  }

  /** Set by the interface: map, journal and the lens. */
  onKey: (key: string) => boolean = () => false;

  private key(e: KeyboardEvent): void {
    if (
      !this.enabled ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))
    )
      return;
    const g = this.game;
    const k = e.key.toLowerCase();
    if (k === ' ' || k === 'enter') {
      // A focused button keeps its own keys.
      if (document.activeElement instanceof HTMLButtonElement) return;
      e.preventDefault();
      if (e.repeat) return;
      if (this.meter) this.meterTap(e.timeStamp);
      else if (g.stage === 'intro' || g.stage === 'flight') g.skip();
      else if (this.canSwing && k === ' ') {
        const was = g.settings.swing;
        // Space runs the meter whatever the thumb does.
        if (was === 'flick') g.settings.swing = 'meter';
        this.swingByTap(e.timeStamp);
        g.settings.swing = was;
      }
      return;
    }
    if (/^(a|d|w|s|shift|arrow(left|right|up|down))$/.test(k)) {
      if (k !== 'shift' && document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
      this.keys.add(k);
      if (g.stage === 'aim' && k !== 'shift') e.preventDefault();
      return;
    }
    // Escape goes one step back: out of the swing first, and only then to the menu.
    if (k === 'escape' && this.meter) return this.dropMeter();
    if (this.onKey(k)) {
      e.preventDefault();
      return;
    }
    if (g.stage !== 'aim') return;
    const p = g.planner!;
    if (k === 'q') g.stepClub(-1);
    else if (k === 'e') g.stepClub(1);
    else if (k === 'z') g.setShape(Math.max(-2, p.plan.shape - 1) as -2, p.plan.height);
    else if (k === 'x') g.setShape(Math.min(2, p.plan.shape + 1) as 2, p.plan.height);
    else if (k === 'f') g.freeLook(!g.free);
    else if (k === 'r') g.replay();
    else if (/^[1-5]$/.test(k)) {
      const t = p.types[Number(k) - 1];
      if (t) g.setType(t);
    }
  }
}
