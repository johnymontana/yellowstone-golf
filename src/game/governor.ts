/** Sixty frames a second. */
const SIXTY = 1000 / 60;
const FLOOR = 0.6;
/** Browsers and phones that save power hold the picture at thirty a second. Nothing holds it lower. */
const CAP = 40;
/** Below this share of the old interval the frame has really become shorter. */
const SHORTER = 0.9;

/**
 * Keeps the frame rate: moves the render scale first, then says when a lower tier would be kinder. It sees
 * only the time between frames, and that can be long because the device is slow or because something holds
 * the rate down (a phone saving power, a screen at 48 Hz). Drawing fewer pixels tells the two apart.
 */
export class Governor {
  scale = 1;
  /** Called with the new scale; reallocates render targets, so not often. */
  onScale: (s: number) => void = () => {};
  /** Frames run long, and the scale cannot help or is at its floor. */
  onSlow: () => void = () => {};
  /** Milliseconds a frame may take: longer than a sixtieth while the rate is held down from outside. */
  target = SIXTY;
  /** All times below add up the frames seen, so a pause does not count. */
  private t = 0;
  private last = 0;
  private lateSince = 0;
  private slowSince = 0;
  private smoothSince = 0;
  private mean = 0;
  private work = 0;
  private n = 0;
  private failed = 2;
  private told = false;
  /** Steps down that did not shorten the frame, what was measured before each, and the scale before them. */
  private vain: number[] = [];
  private from = 1;
  /** The scale is not what makes the frames long. */
  private stuck = false;
  private caps = 0;

  /** After a load: judge afresh, and not at once. */
  reset(): void {
    this.vain = [];
    this.slowSince = 0;
    this.settle(1500);
  }

  /** The time from a drawn frame to the next, and how much of it the page itself was at work. */
  frame(ms: number, work = 0): void {
    // A frame of a second is a hidden tab or a load, not a slow scene.
    if (ms > 700) return;
    this.t += ms;
    // The change itself costs a frame or two.
    if (this.t < this.last + 300) return;
    const k = 1 / Math.min(20, ++this.n);
    this.mean += (ms - this.mean) * k;
    this.work += (work - this.work) * k;
    if (this.mean > this.target * 1.2) this.smoothSince = this.t;
    if (this.mean <= this.target * 1.3) this.lateSince = this.t;
    if (this.t < this.last + 1500) return;

    // Let go again. A device that falls back time after time is left at the rate it can hold.
    if (this.mean < this.target * 0.8 && this.target > SIXTY && this.caps < 3) this.target = SIXTY;
    if (this.vain.some((before) => this.mean < before * SHORTER)) this.vain = [];

    if (this.t - this.lateSince > 1000) {
      if (this.vain.length === 2) this.giveBack();
      else if (this.scale > FLOOR && !this.stuck) this.lower();
    } else if (this.lateSince === this.t) {
      this.vain = [];
      this.stuck = false;
      // Up again only after ten smooth seconds, and never to a level that failed.
      if (this.scale < 1 && this.t - this.smoothSince > 10_000 && this.scale * 1.08 < this.failed)
        this.set(Math.min(1, this.scale * 1.08));
    }

    const slow =
      (this.scale <= FLOOR || this.stuck) &&
      this.vain.length < 2 &&
      this.mean > Math.max(SIXTY * 1.8, this.target * 1.3);
    if (!slow) this.slowSince = 0;
    else {
      this.slowSince ||= this.t;
      if (this.t - this.slowSince > 6000 && !this.told) {
        this.told = true;
        this.onSlow();
      }
    }
  }

  private lower(): void {
    if (!this.vain.length) this.from = this.scale;
    // When one step changed nothing the next goes all the way, so that the answer is clear.
    const s = this.vain.length ? FLOOR : Math.max(FLOOR, this.scale * 0.86);
    this.vain.push(this.mean);
    this.failed = this.scale;
    this.set(s);
  }

  /** Fewer pixels were no help, so the player gets them back. */
  private giveBack(): void {
    // Held down from outside: always the same interval, and most of it spent waiting.
    if (this.mean < CAP && Math.abs(this.mean / this.vain[1]! - 1) < 0.05 && this.work < this.mean * 0.6) {
      this.target = this.mean;
      this.caps++;
    } else this.stuck = true;
    this.vain = [];
    this.failed = 2;
    this.set(this.from);
  }

  private set(s: number): void {
    this.scale = s;
    this.settle(0);
    this.onScale(s);
  }

  /** Start a new average, `later` milliseconds from now. */
  private settle(later: number): void {
    this.last = this.lateSince = this.smoothSince = this.t + later;
    this.mean = this.work = this.n = 0;
  }
}

/** Golf is mostly standing still: thirty frames a second will do while nothing happens, and the phone stays cool. */
export const idleFrame = (secondsSinceDrawn: number): boolean => secondsSinceDrawn >= 0.026;
