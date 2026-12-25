/**
 * Map lettering. Names keep their size on the screen while the map zooms, so they are placed afresh at every
 * scale: most important first, never touching, each on a soft patch of ground colour instead of an outline
 * (docs/research/patterson-cartography.md, section 6).
 */
import type { MapView } from './view.ts';

export type Tone = 'ink' | 'pencil';
export type Pt = readonly [number, number];
type Box = [number, number, number, number];

export interface TypeStyle {
  px: number;
  weight: number;
  italic?: boolean;
  color: string;
  /** Extra space between letters, em. */
  track?: number;
  /** Along a line: letters may spread this many times their normal length. */
  spread?: number;
  /** Colour of the patch under the type. */
  ground?: string;
  /** Second, smaller line: size and colour. */
  sub?: { px: number; color: string };
  family?: string;
  /** Fixed opacity for type that lies under everything else. */
  alpha?: number;
  /** White type on a coloured plate. */
  plate?: string;
}

export interface Label {
  id: string;
  /** Lines of text. */
  text: string[];
  /** Small line below: a height, a distance. */
  sub?: string;
  style: TypeStyle;
  /** Lower goes first. */
  rank: number;
  /** Middle of the type, or `dot` with the type beside it, or `line` to run along. World units. */
  at?: Pt;
  dot?: Pt;
  /** Other places for the middle of the type, tried in turn. */
  or?: readonly Pt[];
  /** Parts of one name, set far apart: all of them show, or none. */
  group?: string;
  /** Free space around the dot, CSS pixels. */
  gap?: number;
  /** The dot stands for something this large, world units: the type starts outside it. */
  reach?: number;
  line?: readonly Pt[];
  /** Side of the dot to try first. */
  side?: 'r' | 'l' | 't' | 'b';
  /** Shown between these scales. */
  from: number;
  to?: number;
  /** Do not test against other names (a lens label, a name that is part of the ground). */
  loose?: boolean;
}

interface State {
  l: Label;
  alpha: number;
  want: boolean;
  tone: Tone;
  side: number;
  boxes: Box[];
  /** The stretch of the line the name is set on: the part of it in the window. */
  part: readonly Pt[] | null;
}

interface Sprite {
  c: HTMLCanvasElement;
  w: number;
  h: number;
}

const PENCIL = '#544b41';
const PENCIL_GROUND = 'rgba(241,233,218,.85)';
export const LAND = 'rgba(228,234,221,.86)';
export const WATER = 'rgba(200,227,241,.9)';
const SIDES = ['r', 'l', 't', 'b'] as const;
const LEAD = 1.12;
/** Room the soft patch needs around the type. */
const PAD = 9;
/** Room between a name and the edge of the window. */
const EDGE = 4;

let probe: CanvasRenderingContext2D | null = null;
const fontOf = (s: TypeStyle, px = s.px, light = false) =>
  `${s.italic && !light ? 'italic ' : ''}${light ? 400 : s.weight} ${px}px ${s.family ?? '"Noto Sans"'}, "Noto Sans", sans-serif`;
const hits = (a: Box, b: Box, m: number) =>
  a[0] < b[2] + m && a[2] > b[0] - m && a[1] < b[3] + m && a[3] > b[1] - m;

export class Lettering {
  private readonly view: MapView;
  private states: State[] = [];
  private readonly sprites = new Map<string, Sprite>();
  private readonly advances = new Map<string, number>();
  /** Things no name may cover: markers, the scale bar. CSS pixels. */
  obstacles: () => readonly Box[] = () => [];
  tone: (x: number, y: number) => Tone = () => 'ink';
  /** A marker that covers this point (CSS pixels): the name of the dot below it moves out to its edge. */
  over: (x: number, y: number) => Box | null = () => null;
  private placedAt = { x: NaN, y: NaN, k: 0, t: -1e9, moving: false };
  private stale = true;
  /** Type grows a little on large screens. */
  scale = 1;

  constructor(view: MapView) {
    this.view = view;
  }

  /** Replace the names. Those that stay (same id) keep their place and do not flicker. */
  set(labels: Label[]): void {
    const old = new Map(this.states.map((s) => [s.l.id, s]));
    this.states = labels
      .map((l): State => {
        const s = old.get(l.id);
        // A name keeps its stretch of river while the line itself is the same.
        return s
          ? Object.assign(s, { l, part: s.l.line === l.line ? s.part : null })
          : { l, alpha: 0, want: false, tone: 'ink', side: -1, boxes: [], part: null };
      })
      .sort((a, b) => a.l.rank - b.l.rank);
    this.touch();
  }

  /** Place the names again on the next frame. */
  touch(): void {
    this.stale = true;
    this.view.invalidate();
  }

  /** Forget all drawn type: the fonts have arrived, or the pixel ratio changed. */
  reset(): void {
    this.sprites.clear();
    this.advances.clear();
    this.touch();
  }

  /** What is on the map now, for tests. */
  shown(): { id: string; boxes: Box[] }[] {
    return this.states.filter((s) => s.want).map((s) => ({ id: s.l.id, boxes: s.boxes }));
  }

  draw(ctx: CanvasRenderingContext2D, dt: number): void {
    const { view } = this;
    const { cam } = view;
    const now = performance.now();
    const p = this.placedAt;
    const drift = Math.hypot(cam.x - p.x, cam.y - p.y) * cam.k;
    const zoomed = Math.abs(Math.log(cam.k / (p.k || 1e-9)));
    if (
      this.stale ||
      ((drift > 60 || zoomed > 0.05) && now - p.t > 90) ||
      (!view.moving && (p.moving || drift > 0.5 || zoomed > 1e-4))
    ) {
      this.place();
      this.placedAt = { x: cam.x, y: cam.y, k: cam.k, t: now, moving: view.moving };
      this.stale = false;
    } else if (drift || zoomed) {
      for (const s of this.states)
        if (s.want || s.alpha > 0) s.boxes = this.boxes(s.l, s.side, s.part) ?? s.boxes;
    }
    let easing = false;
    view.toScreen(ctx);
    // The least important go down first, so nothing lies over a village.
    for (let i = this.states.length - 1; i >= 0; i--) {
      const s = this.states[i]!;
      if (s.alpha !== (s.want ? 1 : 0)) {
        const step = dt / 0.18;
        s.alpha = s.want ? Math.min(1, s.alpha + step) : Math.max(0, s.alpha - step);
        easing = true;
      }
      if (s.alpha <= 0) continue;
      ctx.globalAlpha = s.alpha * (s.l.style.alpha ?? 1);
      if (s.l.line) this.drawLine(ctx, s);
      else this.drawFlat(ctx, s);
    }
    ctx.globalAlpha = 1;
    if (easing) view.keep(0);
  }

  private px(s: TypeStyle): number {
    return s.px * this.scale;
  }

  /** Choose the names for this view. `draw` calls it when the view has changed. */
  place(): void {
    const taken: Box[] = [...this.obstacles()];
    const done = new Set<string>();
    for (const s of this.states) {
      const { group } = s.l;
      if (group === undefined) {
        const f = this.fit(s, taken);
        this.settle(s, f, taken);
      } else if (!done.has(group)) {
        done.add(group);
        const all = this.states.filter((q) => q.l.group === group);
        const held = [...taken];
        const fits = all.map((q) => {
          const f = this.fit(q, held);
          if (f && f !== 'out') held.push(...f.boxes);
          return f;
        });
        const ok = fits.every(Boolean);
        all.forEach((q, i) => this.settle(q, ok ? fits[i]! : null, taken));
      }
    }
  }

  private settle(s: State, f: { side: number; boxes: Box[] } | 'out' | null, taken: Box[]): void {
    s.want = !!f && f !== 'out';
    if (!f || f === 'out') return;
    s.side = f.side;
    s.boxes = f.boxes;
    if (!s.l.loose) taken.push(...f.boxes);
    const at = this.spot(s.l, s.side) ?? s.l.dot ?? s.l.line![s.l.line!.length >> 1]!;
    s.tone = this.tone(at[0], at[1]);
  }

  private spot(l: Label, side: number): Pt | undefined {
    return side > 0 && !l.dot && l.or ? l.or[side - 1] : l.at;
  }

  /** A free place for the name: null if there is none, 'out' if it lies outside the window. */
  private fit(s: State, taken: readonly Box[]): { side: number; boxes: Box[] } | 'out' | null {
    const { w, h, cam } = this.view;
    const { l, want: was } = s;
    // While the map moves, a name may slide a little over the edge before it goes. At rest none is cut.
    const slack = was && this.view.moving;
    if (cam.k < l.from * (was ? 0.97 : 1) || cam.k > (l.to ?? Infinity)) return null;
    const first = l.side ? SIDES.indexOf(l.side) : 0;
    const tries = l.dot
      ? [first, first ^ 1, first ^ 2, first ^ 3]
      : [0, ...(l.or ?? []).map((_, i) => i + 1)];
    if (was && s.side > 0) tries.unshift(s.side);
    let out = false;
    if (l.line) {
      const kept =
        was &&
        s.part &&
        s.part.every((q) => this.inside(q, slack ? 0 : 12)) &&
        Math.abs(Math.log(cam.k / this.placedAt.k)) < 1e-4;
      const parts = kept ? [s.part!] : this.stretches(l, was ? s.part : null);
      if (!parts.length) {
        s.part = null;
        return 'out';
      }
      for (const part of parts) {
        const b = this.boxes(l, 0, part);
        if (!b) continue;
        const n = b.filter((q) => q[0] > 0 && q[2] < w && q[1] > 0 && q[3] < h).length;
        if (n < b.length * (slack ? 0.75 : 1)) out = true;
        else if (l.loose || b.every((q) => taken.every((t) => !hits(q, t, was ? 2 : 4)))) {
          s.part = part;
          return { side: 0, boxes: b };
        }
      }
      s.part = parts[0]!;
      return out ? 'out' : null;
    }
    for (const side of tries) {
      const b = this.boxes(l, side, null);
      if (!b) return null;
      const q = b[0]!;
      const seen =
        Math.max(0, Math.min(q[2], w) - Math.max(q[0], 0)) *
        Math.max(0, Math.min(q[3], h) - Math.max(q[1], 0));
      const whole = q[0] >= EDGE && q[1] >= EDGE && q[2] <= w - EDGE && q[3] <= h - EDGE;
      if (!whole && !(slack && seen > (q[2] - q[0]) * (q[3] - q[1]) * 0.85)) {
        out = true;
        continue;
      }
      if (l.loose || b.every((q) => taken.every((t) => !hits(q, t, was ? 2 : 4)))) return { side, boxes: b };
      out = false;
    }
    return out ? 'out' : null;
  }

  private inside(p: Pt, edge: number): boolean {
    const [x, y] = this.view.px(p[0], p[1]);
    return x > edge && y > edge && x < this.view.w - edge && y < this.view.h - edge;
  }

  /**
   * Stretches of a line in the window that the name can be set on, no longer than it can use: the middle of the longest one
   * first, or the one nearest to where the name stood. Then those beside it, for something may lie on the first.
   */
  private stretches(l: Label, stood: readonly Pt[] | null): (readonly Pt[])[] {
    const line = l.line!;
    const { k } = this.view.cam;
    const fine: Pt[] = [];
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1]!;
      const b = line[i]!;
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]) * k;
      const n = Math.min(60, Math.max(1, Math.ceil(d / 12)));
      for (let j = i === 1 ? 0 : 1; j <= n; j++)
        fine.push([a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n]);
    }
    const runs: Pt[][] = [[]];
    for (const q of fine) {
      if (this.inside(q, 14)) runs.at(-1)!.push(q);
      else if (runs.at(-1)!.length) runs.push([]);
    }
    const out: Pt[][] = [];
    const px = this.px(l.style);
    const width = this.widthOf(l.text[0]!, l.style, px);
    const room = width * (l.style.spread ?? 1.06) * 1.12 + px * 2;
    for (const run of runs.sort((a, b) => b.length - a.length)) {
      if (run.length < 3) break;
      // How far along each point is, pixels.
      const at = [0];
      for (let i = 1; i < run.length; i++)
        at.push(at[i - 1]! + Math.hypot(run[i]![0] - run[i - 1]![0], run[i]![1] - run[i - 1]![1]) * k);
      const all = at.at(-1)!;
      if (all < room * 1.5) {
        out.push(run);
        continue;
      }
      // Steps of a third of the name to both sides of the middle.
      const mid = (all - room) / 2;
      const starts = [mid];
      for (let d = room / 3; d <= mid + 1 && starts.length < 13; d += room / 3) starts.push(mid - d, mid + d);
      for (const s of starts) {
        const i = Math.min(
          Math.max(
            0,
            at.findLastIndex((d) => d <= s),
          ),
          run.length - 3,
        );
        const j = at.findIndex((d) => d >= at[i]! + room);
        out.push(run.slice(i, j < 0 ? undefined : Math.max(j, i + 2) + 1));
      }
    }
    const was = stood?.[stood.length >> 1];
    if (was && this.inside(was, 12)) {
      const far = (q: readonly Pt[]) => {
        const m = q[q.length >> 1]!;
        return Math.hypot(m[0] - was[0], m[1] - was[1]);
      };
      out.sort((a, b) => far(a) - far(b));
    }
    return out;
  }

  private widthOf(t: string, s: TypeStyle, px: number, light = false): number {
    const f = fontOf(s, px, light);
    const key = `${f}|${t}`;
    let v = this.advances.get(key);
    if (v === undefined) {
      probe ??= document.createElement('canvas').getContext('2d')!;
      probe.font = f;
      this.advances.set(key, (v = probe.measureText(t).width));
    }
    return light ? v : v + t.length * (s.track ?? 0) * px;
  }

  /** Boxes the name would cover now, or null when it cannot be set at this scale. */
  private boxes(l: Label, side: number, part: readonly Pt[] | null): Box[] | null {
    const px = this.px(l.style);
    if (l.line) {
      const g = this.along(l, px, part ?? l.line);
      if (!g) return null;
      const r = px * 0.5;
      const out: Box[] = [];
      for (let i = 0; i < g.length; i += px < 13 ? 2 : 1)
        out.push([g[i]!.x - r, g[i]!.y - r, g[i]!.x + r, g[i]!.y + r]);
      return out;
    }
    const w = Math.max(
      ...l.text.map((t) => this.widthOf(t, l.style, px)),
      l.sub ? this.widthOf(l.sub, l.style, this.subPx(l), true) : 0,
    );
    const h = l.text.length * px * LEAD + (l.sub ? this.subPx(l) * LEAD : 0) + (l.style.plate ? 6 : 0);
    if (l.dot) {
      const [x, y] = this.view.px(l.dot[0], l.dot[1]);
      const g = (l.gap ?? 5) + (l.reach ?? 0) * this.view.cam.k;
      const m = this.over(x, y);
      const x0 =
        side === 0
          ? Math.max(x + g, m ? m[2] + 5 : -Infinity)
          : side === 1
            ? Math.min(x - g, m ? m[0] - 5 : Infinity) - w
            : x - w / 2;
      const y0 =
        side < 2
          ? y - (l.text.length > 1 || l.sub ? Math.min(h / 2, px * 1.1) : h / 2)
          : side === 2
            ? Math.min(y - g, m ? m[1] - 4 : Infinity) - h
            : Math.max(y + g, m ? m[3] + 4 : -Infinity);
      return [[x0, y0, x0 + w, y0 + h]];
    }
    const at = this.spot(l, side)!;
    const [x, y] = this.view.px(at[0], at[1]);
    return [[x - w / 2, y - h / 2, x + w / 2, y + h / 2]];
  }

  private subPx(l: Label): number {
    return (l.style.sub?.px ?? 12) * this.scale;
  }

  /** Letters along the spine: middle and angle of each on the screen, or null if the line is too short. */
  private along(
    l: Label,
    px: number,
    line: readonly Pt[],
  ): { c: string; x: number; y: number; a: number }[] | null {
    const pts = line.map(([x, y]) => this.view.px(x, y));
    let d = 0;
    const at = [0];
    for (let i = 1; i < pts.length; i++)
      at.push((d += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1])));
    const text = l.text[0]!;
    const natural = this.widthOf(text, l.style, px);
    // Type may run a quarter past its line on straight ends; beyond that it waits for a larger scale.
    if (natural > d * 1.35 + 6) return null;
    if (pts.at(-1)![0] - pts[0]![0] < -Math.abs(pts.at(-1)![1] - pts[0]![1]) * 0.35) {
      pts.reverse();
      for (let i = 0, j = at.length - 1; i <= j; i++, j--) [at[i], at[j]] = [d - at[j]!, d - at[i]!];
    }
    const room = Math.min(d * 0.94, natural * (l.style.spread ?? 1.06));
    const extra = Math.max(0, room - natural) / Math.max(1, text.length - 1);
    let s = d / 2 - (natural + extra * (text.length - 1)) / 2;
    const out: { c: string; x: number; y: number; a: number }[] = [];
    let j = 1;
    const point = (v: number): [number, number] => {
      while (j < at.length - 1 && at[j]! < v) j++;
      while (j > 1 && at[j - 1]! > v) j--;
      const t = (v - at[j - 1]!) / Math.max(at[j]! - at[j - 1]!, 1e-6);
      const a = pts[j - 1]!;
      const b = pts[j]!;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    };
    for (const c of text) {
      const w = this.widthOf(c, l.style, px);
      const [ax, ay] = point(s - px * 0.25);
      const [bx, by] = point(s + w + px * 0.25);
      const [x, y] = point(s + w / 2);
      if (c !== ' ') out.push({ c, x, y, a: Math.atan2(by - ay, bx - ax) });
      s += w + extra;
    }
    return out;
  }

  private drawLine(ctx: CanvasRenderingContext2D, s: State): void {
    const { dpr } = this.view;
    const px = this.px(s.l.style);
    const g = this.along(s.l, px, s.part ?? s.l.line!);
    if (!g) return;
    for (const glow of [true, false]) {
      for (const q of g) {
        const k = this.glyph(q.c, s.l.style, px, s.tone, glow);
        const c = Math.cos(q.a) * dpr;
        const n = Math.sin(q.a) * dpr;
        ctx.setTransform(c, n, -n, c, q.x * dpr, q.y * dpr);
        ctx.drawImage(k.c, -k.w / 2, -k.h / 2, k.w, k.h);
      }
    }
    this.view.toScreen(ctx);
  }

  private drawFlat(ctx: CanvasRenderingContext2D, s: State): void {
    const b = s.boxes[0]!;
    const k = this.sprite(s.l, s.tone, s.l.dot && s.side < 2 ? (s.side === 0 ? 'left' : 'right') : 'center');
    const r = this.view.dpr;
    // Whole device pixels keep the letters as sharp as they were rasterised.
    ctx.drawImage(k.c, Math.round((b[0] - PAD) * r) / r, Math.round((b[1] - PAD) * r) / r, k.w, k.h);
  }

  private canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D, Sprite] {
    const c = document.createElement('canvas');
    c.width = Math.ceil(w * this.view.dpr);
    c.height = Math.ceil(h * this.view.dpr);
    const x = c.getContext('2d')!;
    x.scale(this.view.dpr, this.view.dpr);
    return [c, x, { c, w: c.width / this.view.dpr, h: c.height / this.view.dpr }];
  }

  /** The soft patch: only the shadow of the type falls inside the canvas, the type itself stays outside. */
  private patch(x: CanvasRenderingContext2D, colour: string, blur: number, draw: (dx: number) => void): void {
    const far = 4000;
    x.save();
    x.shadowColor = colour;
    x.shadowOffsetX = far * this.view.dpr;
    x.shadowBlur = blur * this.view.dpr;
    x.lineJoin = 'round';
    for (let i = 0; i < 3; i++) draw(-far);
    x.restore();
  }

  private sprite(l: Label, tone: Tone, align: 'left' | 'right' | 'center'): Sprite {
    const s = l.style;
    const px = this.px(s);
    const key = [
      l.text.join('/'),
      l.sub,
      px,
      s.weight,
      s.italic,
      s.color,
      s.ground,
      s.plate,
      tone,
      align,
      s.family,
    ].join('|');
    const old = this.sprites.get(key);
    if (old) return old;
    const sub = this.subPx(l);
    const w = Math.max(
      ...l.text.map((t) => this.widthOf(t, s, px)),
      l.sub ? this.widthOf(l.sub, s, sub, true) : 0,
    );
    const inset = s.plate ? 3 : 0;
    const h = l.text.length * px * LEAD + (l.sub ? sub * LEAD : 0) + inset * 2;
    const [, x, out] = this.canvas(w + PAD * 2, h + PAD * 2);
    x.textBaseline = 'alphabetic';
    const paint = (dx: number, stroke: boolean) => {
      let y = PAD + inset;
      const line = (t: string, size: number, light: boolean) => {
        x.font = fontOf(s, size, light);
        const tw = this.widthOf(t, s, size, light);
        const track = light ? 0 : (s.track ?? 0) * size;
        let at = dx + PAD + (align === 'left' ? 0 : align === 'right' ? w - tw : (w - tw) / 2) + track / 2;
        const base = y + size * 0.88;
        for (const c of track ? t : [t]) {
          if (stroke) x.strokeText(c, at, base);
          x.fillText(c, at, base);
          at += x.measureText(c).width + track;
        }
        y += size * LEAD;
      };
      x.fillStyle = stroke ? '#fff' : tone === 'pencil' ? PENCIL : s.color;
      for (const t of l.text) line(t, px, false);
      if (l.sub) {
        if (!stroke) x.fillStyle = tone === 'pencil' ? PENCIL : (s.sub?.color ?? s.color);
        line(l.sub, sub, true);
      }
    };
    if (s.plate) {
      x.fillStyle = s.plate;
      x.fillRect(PAD - 5, PAD, w + 10, h);
    } else {
      x.lineWidth = 3;
      x.strokeStyle = '#fff';
      this.patch(x, tone === 'pencil' ? PENCIL_GROUND : (s.ground ?? LAND), 5, (dx) => paint(dx, true));
    }
    paint(0, false);
    if (this.sprites.size > 900) this.sprites.clear();
    this.sprites.set(key, out);
    return out;
  }

  private glyph(c: string, s: TypeStyle, px: number, tone: Tone, glow: boolean): Sprite {
    const key = `${c}|${px}|${s.weight}|${s.italic}|${glow ? s.ground : s.color}|${tone}|${glow}|${s.family}`;
    const old = this.sprites.get(key);
    if (old) return old;
    const size = px * 1.4 + (glow ? PAD * 2 : 4);
    const [, x, out] = this.canvas(size, size);
    x.font = fontOf(s, px);
    x.textAlign = 'center';
    x.textBaseline = 'alphabetic';
    const y = size / 2 + px * 0.35;
    if (glow) {
      x.lineWidth = 3;
      x.strokeStyle = x.fillStyle = '#fff';
      this.patch(x, tone === 'pencil' ? PENCIL_GROUND : (s.ground ?? LAND), 5, (dx) => {
        x.strokeText(c, dx + size / 2, y);
        x.fillText(c, dx + size / 2, y);
      });
    } else {
      x.fillStyle = tone === 'pencil' ? PENCIL : s.color;
      x.fillText(c, size / 2, y);
    }
    this.sprites.set(key, out);
    return out;
  }
}
