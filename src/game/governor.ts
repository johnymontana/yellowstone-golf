/** Keeps the frame rate: moves the render scale first, then says when a lower tier would be kinder. */
export class Governor {
  scale = 1;
  /** Called with the new scale; reallocates render targets, so not often. */
  onScale: (s: number) => void = () => {};
  /** The scale is at its floor and frames still run long. */
  onSlow: () => void = () => {};
  /** Milliseconds a frame may take. */
  target = 1000 / 60;
  private ema = 0;
  private last = 0;
  private slowSince = 0;
  private failed = 2;
  private smoothSince = 0;
  private told = false;

  reset(now: number): void {
    this.ema = 0;
    this.last = now + 1500;
    this.slowSince = 0;
  }

  frame(ms: number, now: number): void {
    // A frame of a second is a hidden tab or a load, not a slow scene.
    if (ms > 700) return;
    this.ema = this.ema ? this.ema + (ms - this.ema) * 0.05 : ms;
    if (this.ema > this.target * 1.2) this.smoothSince = now;
    if (now - this.last < 1500) return;
    if (this.ema > this.target * 1.25 && this.scale > 0.6) {
      this.failed = this.scale;
      this.set(Math.max(0.6, this.scale * 0.86), now);
    } else if (this.ema > this.target * 1.8 && this.scale <= 0.6) {
      this.slowSince ||= now;
      if (now - this.slowSince > 6000 && !this.told) {
        this.told = true;
        this.onSlow();
      }
    } else {
      this.slowSince = 0;
      // Up again only after ten smooth seconds, and never to a level that failed.
      if (this.scale < 1 && now - this.smoothSince > 10_000 && this.scale * 1.08 < this.failed) this.set(Math.min(1, this.scale * 1.08), now);
    }
  }

  private set(s: number, now: number): void {
    this.scale = s;
    this.last = now;
    this.onScale(s);
  }
}
