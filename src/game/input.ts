/**
 * Hands to game. One pointer path for touch, pen and mouse. A press low on the screen that goes down
 * is a swing; a press that goes sideways, or starts higher up, aims; a tap sets the target.
 */
import type { SwingView } from '../ui/swingview.ts';
import type { Game } from './game.ts';
import { rng } from './random.ts';
import { MAX_POWER, METER, Meter, PullFlick, evaluatePutt, evaluateSwing, meterPutt, meterSwing, oneTap, pullLength, samples, type Sample } from './swing.ts';

/** Share of the screen, from the bottom, where a press can start a swing. A phone on its side has less room to pull. */
const zone = (): number => (innerHeight > innerWidth ? 0.52 : 0.66);
/** Presses this close to the side edges belong to the phone's own gestures. */
const EDGE = 20;
const TAP_MS = 320;
const TAP_PX = 9;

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
  private readonly dice = rng((Date.now() & 0xffffffff) >>> 0);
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
      else if (this.grip === 'look') this.game.orbit(((s.x - this.at.x) / innerWidth) * 220, ((s.y - this.at.y) / innerHeight) * 1.8, 1);
      this.at = s;
    }
  }

  private decide(s: Sample, mouse: boolean): void {
    const dx = s.x - this.start.x;
    const dy = s.y - this.start.y;
    if (Math.hypot(dx, dy) < TAP_PX) return;
    const low = this.start.y > innerHeight * (1 - zone());
    if (low && dy > 0 && dy > Math.abs(dx) * 0.8 && this.game.settings.swing === 'flick' && this.canSwing) {
      this.grip = 'swing';
      // Started low, the pull is shortened so that full power still fits on the screen.
      const room = (innerHeight - 16 - this.start.y) / MAX_POWER;
      const L = Math.max(84, Math.min(room, pullLength(innerWidth, innerHeight, mouse) * (this.game.settings.large ? 1.12 : 1)));
      this.pull.begin(this.start, L);
      this.view.begin(this.start.x, this.start.y, L, this.game.planner!.scale(this.game.settings.units, this.game.settings.difficulty), this.game.settings.lefty ? 1 : -1);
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
    this.view.pull(this.pull.power, this.pull.dx);
    if (now === 'back') this.game.backswing(this.pull.power);
    if (now !== 'through') return true;
    this.finish();
    return false;
  }

  private finish(): void {
    const g = this.game;
    const target = g.planner!.plan.power;
    const putt = g.hud.putting;
    const r = putt ? evaluatePutt(this.pull.pts, this.pull.L, g.assist, target) : evaluateSwing(this.pull.pts, this.pull.L, g.assist, target, g.settings.lefty, g.tempo);
    this.grip = null;
    this.pull.end();
    if (!r) {
      this.view.end(null);
      g.cancelSwing();
      return;
    }
    if (!putt) g.learn(r.rawTempo);
    if (!g.hit(r)) this.view.end(null);
  }

  private up(e: PointerEvent): void {
    this.fingers.delete(e.pointerId);
    if (e.pointerId !== this.id) return;
    const grip = this.grip;
    const quick = e.timeStamp - this.start.t < TAP_MS;
    if (grip === 'swing') {
      for (const s of samples(e)) if (this.grip === 'swing' && s.t > this.pull.pts[this.pull.pts.length - 1]!.t) this.swinging(s);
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
    if (!g.hud.putting && !low) g.aimAtScreen((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2);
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
    this.turned += e.deltaY;
    if (Math.abs(this.turned) < 40) return;
    this.game.stepClub(this.turned > 0 ? 1 : -1);
    this.turned = 0;
  }
  private turned = 0;

  /* Meter and one tap */

  private swingByTap(t: number): void {
    const g = this.game;
    const p = g.planner;
    if (!p || !this.canSwing) return;
    if (g.settings.swing === 'tap') {
      g.hit(oneTap(p.plan.power, g.hud.putting, this.dice));
      return;
    }
    const k = g.settings.meterPace;
    this.meter = new Meter({ rise: METER.rise * k, over: METER.over * k, fall: METER.fall * k });
    this.meter.start(t);
    const fall = METER.fall * k;
    this.view.meter(p.scale(g.settings.units, g.settings.difficulty), g.assist.meterPerfect / fall, g.assist.meterGood / fall);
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
    const target = g.planner!.plan.power;
    const s = g.hud.putting ? meterPutt(m.power, late, g.assist, target) : meterSwing(m.power, late, g.assist, target, g.settings.lefty);
    if (m.power < 0.02 || !g.hit(s)) {
      this.view.end(null);
      g.cancelSwing();
    }
  }

  /** Every frame: the needle, and keys held down. */
  frame(t: number, dt: number): void {
    const m = this.meter;
    if (m) {
      const n = m.needle(t);
      this.view.needle(n);
      this.game.backswing(m.phase === 'rise' ? Math.max(0.01, n) : m.power);
      const over = m.expired(t);
      if (over === 'cancel') {
        this.meter = null;
        this.view.end(null);
        this.game.cancelSwing();
      } else if (over === 'late') this.strikeMeter(320);
    }
    if (!this.keys.size || this.game.stage !== 'aim' || !this.enabled) return;
    const k = (a: string, b: string) => (this.keys.has(a) || this.keys.has(b) ? 1 : 0);
    const turn = k('d', 'arrowright') - k('a', 'arrowleft');
    const far = k('w', 'arrowup') - k('s', 'arrowdown');
    if (!turn && !far) return;
    const slow = this.keys.has('shift') ? 0.25 : 1;
    if (this.game.free) this.game.orbit(turn * dt * 70, -far * dt * 0.7, 1);
    else this.game.nudge(turn * dt * (this.game.hud.putting ? 4 : 18) * slow, this.game.hud.putting ? 0 : far * dt * 45 * slow);
  }

  /** Set by the interface: map, journal and the lens. */
  onKey: (key: string) => boolean = () => false;

  private key(e: KeyboardEvent): void {
    if (!this.enabled || e.ctrlKey || e.metaKey || e.altKey || (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) return;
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
      if (k.startsWith('arrow') && document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
      this.keys.add(k);
      if (g.stage === 'aim' && k !== 'shift') e.preventDefault();
      return;
    }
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
