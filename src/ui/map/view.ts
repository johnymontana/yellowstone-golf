/** Camera, gestures and frame loop shared by both maps: pan, pinch, wheel, double tap and keyboard over one canvas. */

export interface Camera {
  /** World point at the middle of the element. */
  x: number;
  y: number;
  /** CSS pixels per world unit. */
  k: number;
}

export interface ViewHooks {
  /** World rectangle the view may show: x0, y0, x1, y1. */
  bounds(): readonly [number, number, number, number];
  /** What the middle of the window may always reach, even if the window then shows ground outside the bounds. */
  reach?(k: number): readonly [number, number, number, number] | null;
  minZoom(): number;
  maxZoom(): number;
  /** Draw the frame. `moving` is true while a gesture or flight is under way. */
  draw(ctx: CanvasRenderingContext2D, moving: boolean, dt: number): void;
  tap?(x: number, y: number, ev: PointerEvent): void;
  /** Return true to take the pointer for a drag of your own; `move` and `end` follow. */
  grab?(x: number, y: number, ev: PointerEvent): boolean;
  move?(x: number, y: number): void;
  end?(): void;
  key?(ev: KeyboardEvent): boolean;
  /** The element has a new size. `first` is true the first time it has any. */
  resized?(first: boolean): void;
}

const TAP = 9;
/** The game sets the class from its own setting and from that of the system. */
/** The player, or the device, asks for less motion. */
export const calm = () => document.documentElement.classList.contains('motion-still');
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export class MapView {
  readonly root: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly cam: Camera = { x: 0, y: 0, k: 1 };
  /** Turn of the map on the screen, radians clockwise. */
  readonly turn: number;
  private readonly cos: number;
  private readonly sin: number;
  w = 0;
  h = 0;
  dpr = 1;
  private readonly hooks: ViewHooks;
  private readonly points = new Map<number, { x: number; y: number }>();
  private raf = 0;
  private last = 0;
  private busy = 0;
  private flight: { from: Camera; to: Camera; t: number; dur: number; done?: () => void } | null = null;
  private glide = { x: 0, y: 0 };
  private down: { x: number; y: number; t: number; moved: boolean; own: boolean; mark: boolean } | null =
    null;
  /** The last press on a mark turned into a drag: its click is not meant. */
  private dragged = false;
  private lastTap = { t: 0, x: 0, y: 0 };
  private readonly ro: ResizeObserver;
  private readonly off = new AbortController();
  private readonly held = new Set<string>();

  constructor(root: HTMLElement, label: string, hooks: ViewHooks, turn = 0) {
    this.root = root;
    this.hooks = hooks;
    this.turn = turn;
    this.cos = Math.cos(turn);
    this.sin = Math.sin(turn);
    const c = (this.canvas = document.createElement('canvas'));
    c.className = 'gm-canvas';
    c.tabIndex = 0;
    c.setAttribute('role', 'application');
    c.setAttribute('aria-label', label);
    root.prepend(c);
    this.ctx = c.getContext('2d', { alpha: false })!;
    const on = { signal: this.off.signal };
    // Marks are buttons over the canvas. A drag or a pinch may start on one, so the whole element listens.
    root.addEventListener('pointerdown', this.onDown, on);
    root.addEventListener('pointermove', this.onMove, on);
    root.addEventListener('pointerup', this.onUp, on);
    root.addEventListener('pointercancel', this.onUp, on);
    root.addEventListener(
      'click',
      (e) => {
        if (!this.dragged) return;
        this.dragged = false;
        e.stopPropagation();
        e.preventDefault();
      },
      { ...on, capture: true },
    );
    c.addEventListener('keydown', this.onKey, on);
    c.addEventListener('keyup', (e) => this.held.delete(e.key), on);
    c.addEventListener('blur', () => this.held.clear(), on);
    root.addEventListener('wheel', this.onWheel, { ...on, passive: false });
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(root);
  }

  resize(): void {
    const first = !this.w;
    const r = this.root.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.w = this.root.clientWidth;
    this.h = this.root.clientHeight;
    // Six megapixels are sharp enough for any phone and keep its memory free.
    this.dpr = Math.min(window.devicePixelRatio || 1, 3, Math.sqrt(6e6 / (this.w * this.h)));
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.hooks.resized?.(first);
    this.settle();
    // Draw now: a cleared canvas would flash until the next frame.
    this.frame(performance.now(), true);
  }

  destroy(): void {
    this.off.abort();
    this.ro.disconnect();
    cancelAnimationFrame(this.raf);
    this.raf = -1;
    this.canvas.width = this.canvas.height = 0;
    this.canvas.remove();
  }

  /** World to CSS pixels in the element. */
  px(x: number, y: number): [number, number] {
    const { cam, cos, sin } = this;
    const dx = (x - cam.x) * cam.k;
    const dy = (y - cam.y) * cam.k;
    return [this.w / 2 + dx * cos - dy * sin, this.h / 2 + dx * sin + dy * cos];
  }

  world(px: number, py: number, k = this.cam.k): [number, number] {
    const { cam, cos, sin } = this;
    const dx = (px - this.w / 2) / k;
    const dy = (py - this.h / 2) / k;
    return [cam.x + dx * cos + dy * sin, cam.y - dx * sin + dy * cos];
  }

  /** Let `ctx` draw in world units. */
  toWorld(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D): void {
    const s = this.dpr;
    const k = this.cam.k * s;
    const { cos, sin, cam } = this;
    ctx.setTransform(
      k * cos,
      k * sin,
      -k * sin,
      k * cos,
      (this.w / 2) * s - (cam.x * cos - cam.y * sin) * k,
      (this.h / 2) * s - (cam.x * sin + cam.y * cos) * k,
    );
  }

  toScreen(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D): void {
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  invalidate(): void {
    if (this.raf === 0) this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  /** Keep frames coming for `ms`: something in the drawing is animating. */
  keep(ms: number): void {
    this.busy = Math.max(this.busy, performance.now() + ms);
    this.invalidate();
  }

  get moving(): boolean {
    return (
      !!this.flight ||
      this.points.size > 0 ||
      this.held.size > 0 ||
      Math.hypot(this.glide.x, this.glide.y) > 4
    );
  }

  private frame(now: number, force = false): void {
    if (this.raf === -1) return;
    if (!force) this.raf = 0;
    if (!this.w) return;
    const dt = clamp((now - this.last) / 1000, 0, 0.12);
    this.last = now;
    const f = this.flight;
    if (f) {
      f.t = Math.min(f.t + dt, f.dur);
      const e = f.dur ? smooth(0, 1, f.t / f.dur) : 1;
      // Zoom on a logarithm, and move so the point both ends share holds still.
      const k = f.from.k * (f.to.k / f.from.k) ** e;
      const m = Math.abs(f.to.k - f.from.k) < 1e-9 ? e : (1 / f.from.k - 1 / k) / (1 / f.from.k - 1 / f.to.k);
      this.cam.k = k;
      this.cam.x = f.from.x + (f.to.x - f.from.x) * m;
      this.cam.y = f.from.y + (f.to.y - f.from.y) * m;
      if (f.t >= f.dur) {
        this.flight = null;
        f.done?.();
      }
    }
    if (this.held.size) this.keys(dt);
    if (!this.points.size && Math.hypot(this.glide.x, this.glide.y) > 4) {
      this.pan(this.glide.x * dt, this.glide.y * dt);
      const d = Math.exp(-dt * 5);
      this.glide.x *= d;
      this.glide.y *= d;
    }
    const moving = this.moving;
    this.hooks.draw(this.ctx, moving, dt);
    if (moving || now < this.busy) this.invalidate();
  }

  /** Move the picture by CSS pixels. */
  pan(dx: number, dy: number): void {
    const { cam, cos, sin } = this;
    cam.x -= (dx * cos + dy * sin) / cam.k;
    cam.y -= (-dx * sin + dy * cos) / cam.k;
    this.settle();
  }

  zoomAt(px: number, py: number, factor: number): void {
    const [x, y] = this.world(px, py);
    this.cam.k = clamp(this.cam.k * factor, this.hooks.minZoom(), this.hooks.maxZoom());
    const [x2, y2] = this.world(px, py);
    this.cam.x += x - x2;
    this.cam.y += y - y2;
    this.settle();
  }

  /** Hold the camera inside its bounds. */
  clampTo(c: Camera): Camera {
    const [x0, y0, x1, y1] = this.hooks.bounds();
    const k = clamp(c.k, this.hooks.minZoom(), this.hooks.maxZoom());
    // Half the window, measured along the world's axes.
    const hw = (Math.abs(this.cos) * this.w + Math.abs(this.sin) * this.h) / 2 / k;
    const hh = (Math.abs(this.sin) * this.w + Math.abs(this.cos) * this.h) / 2 / k;
    const r = this.hooks.reach?.(k);
    const hold = (v: number, a: number, b: number, half: number, i: 0 | 1) => {
      const wide = half * 2 >= b - a;
      const lo = wide ? (a + b) / 2 : a + half;
      const hi = wide ? lo : b - half;
      return clamp(v, r ? Math.min(lo, r[i]) : lo, r ? Math.max(hi, r[(i + 2) as 2 | 3]) : hi);
    };
    return { x: hold(c.x, x0, x1, hw, 0), y: hold(c.y, y0, y1, hh, 1), k };
  }

  settle(): void {
    Object.assign(this.cam, this.clampTo(this.cam));
    this.invalidate();
  }

  flyTo(to: Partial<Camera>, dur = 0.7, done?: () => void): void {
    this.glide.x = this.glide.y = 0;
    const goal = this.clampTo({ ...this.cam, ...to });
    if (dur <= 0 || calm() || !this.w) {
      Object.assign(this.cam, goal);
      this.flight = null;
      this.invalidate();
      done?.();
      return;
    }
    this.flight = { from: { ...this.cam }, to: goal, t: 0, dur, ...(done && { done }) };
    this.last = performance.now();
    this.invalidate();
  }

  /** Camera that shows a set of world points with room around them (CSS pixels: top, right, bottom, left). */
  fit(
    pts: readonly (readonly [number, number])[],
    pad: readonly [number, number, number, number],
    most = Infinity,
  ): Camera {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const [x, y] of pts) {
      const u = x * this.cos - y * this.sin;
      const v = x * this.sin + y * this.cos;
      x0 = Math.min(x0, u);
      x1 = Math.max(x1, u);
      y0 = Math.min(y0, v);
      y1 = Math.max(y1, v);
    }
    const [t, r, b, l] = pad;
    const k = Math.min(
      (this.w - l - r) / Math.max(x1 - x0, 1e-6),
      (this.h - t - b) / Math.max(y1 - y0, 1e-6),
      most,
    );
    const u = (x0 + x1) / 2 + (r - l) / 2 / k;
    const v = (y0 + y1) / 2 + (b - t) / 2 / k;
    return { x: u * this.cos + v * this.sin, y: -u * this.sin + v * this.cos, k };
  }

  private local(e: PointerEvent | WheelEvent): [number, number] {
    const r = this.root.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private readonly onDown = (e: PointerEvent): void => {
    this.dragged = false;
    const mark = !!(e.target as Element).closest('.gm-mark');
    if (e.button > 0 || (e.target !== this.canvas && !mark)) return;
    const [x, y] = this.local(e);
    // A captured pointer would take the click away from a mark, so there it waits for the first movement.
    if (!mark) this.canvas.setPointerCapture(e.pointerId);
    this.flight = null;
    this.glide.x = this.glide.y = 0;
    this.points.set(e.pointerId, { x, y });
    if (this.points.size === 1) {
      const own = !mark && (this.hooks.grab?.(x, y, e) ?? false);
      this.down = { x, y, t: e.timeStamp, moved: false, own, mark };
    } else if (this.down) {
      if (this.down.own) this.hooks.end?.();
      this.down.own = false;
      this.down.moved = true;
    }
    this.canvas.classList.toggle('gm-grab', !this.down?.own);
    this.last = performance.now();
    this.invalidate();
  };

  private readonly onMove = (e: PointerEvent): void => {
    const p = this.points.get(e.pointerId);
    if (!p || !this.down) return;
    const [x, y] = this.local(e);
    if (this.down.own) {
      this.down.moved ||= Math.hypot(x - this.down.x, y - this.down.y) > 3;
      if (this.down.moved) this.hooks.move?.(x, y);
      p.x = x;
      p.y = y;
      this.invalidate();
      return;
    }
    if (this.points.size === 1) {
      if (!this.down.moved && Math.hypot(x - this.down.x, y - this.down.y) < TAP) return;
      if (!this.down.moved && this.down.mark) this.canvas.setPointerCapture(e.pointerId);
      this.down.moved = true;
      const dx = x - p.x;
      const dy = y - p.y;
      this.pan(dx, dy);
      const dt = Math.max((e.timeStamp - this.down.t) / 1000, 0.001);
      this.down.t = e.timeStamp;
      const a = Math.min(1, dt * 14 + 0.25);
      this.glide.x += (dx / dt - this.glide.x) * a;
      this.glide.y += (dy / dt - this.glide.y) * a;
    } else {
      const [a, b] = [...this.points.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const d0 = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      p.x = x;
      p.y = y;
      const d1 = Math.hypot(a.x - b.x, a.y - b.y);
      this.pan((a.x + b.x) / 2 - mx, (a.y + b.y) / 2 - my);
      if (d0 > 1) this.zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, d1 / d0);
      this.glide.x = this.glide.y = 0;
    }
    p.x = x;
    p.y = y;
  };

  private readonly onUp = (e: PointerEvent): void => {
    if (!this.points.delete(e.pointerId) || !this.down) return;
    this.canvas.classList.remove('gm-grab');
    const [x, y] = this.local(e);
    if (this.points.size) {
      // One finger is left of a pinch: go on as a pan from where it is.
      this.down.t = e.timeStamp;
      return;
    }
    const d = this.down;
    this.down = null;
    this.dragged = d.moved && d.mark;
    if (e.timeStamp - d.t > 60 || calm()) this.glide.x = this.glide.y = 0;
    const v = Math.hypot(this.glide.x, this.glide.y);
    if (v > 2600) {
      this.glide.x *= 2600 / v;
      this.glide.y *= 2600 / v;
    }
    if (d.own) {
      this.hooks.end?.();
      if (d.moved) return;
    }
    if (!d.moved && !d.mark && e.type === 'pointerup') {
      this.glide.x = this.glide.y = 0;
      const again =
        e.timeStamp - this.lastTap.t < 320 && Math.hypot(x - this.lastTap.x, y - this.lastTap.y) < 30;
      this.lastTap = { t: again ? 0 : e.timeStamp, x, y };
      if (again && !d.own) this.zoomBy(2, x, y);
      else this.hooks.tap?.(x, y, e);
    }
    this.invalidate();
  };

  /** Animated zoom about a screen point, the middle by default. */
  zoomBy(factor: number, px = this.w / 2, py = this.h / 2, dur = 0.32): void {
    const base = this.flight?.to ?? this.cam;
    const k = clamp(base.k * factor, this.hooks.minZoom(), this.hooks.maxZoom());
    const [x, y] = this.world(px, py);
    const [x2, y2] = this.world(px, py, k);
    this.flyTo({ x: this.cam.x + x - x2, y: this.cam.y + y - y2, k }, dur);
  }

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.flight = null;
    const [x, y] = this.local(e);
    const step = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? 240 : 1;
    this.zoomAt(x, y, Math.exp(-clamp(e.deltaY * step, -240, 240) * (e.ctrlKey ? 0.011 : 0.0016)));
    this.keep(160);
  };

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (this.hooks.key?.(e)) {
      e.preventDefault();
      return;
    }
    if (/^Arrow/.test(e.key)) {
      this.held.add(e.key);
      this.flight = null;
      this.last = performance.now();
      this.invalidate();
    } else if (e.key === '+' || e.key === '=') this.zoomBy(1.6);
    else if (e.key === '-' || e.key === '_') this.zoomBy(1 / 1.6);
    else return;
    e.preventDefault();
  };

  private keys(dt: number): void {
    const v = 620 * Math.max(dt, 0.012);
    const has = (k: string) => (this.held.has(k) ? v : 0);
    this.pan(has('ArrowLeft') - has('ArrowRight'), has('ArrowUp') - has('ArrowDown'));
  }
}
