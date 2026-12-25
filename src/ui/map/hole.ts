/**
 * The yardage-book plate of one hole. Ground, turf and trees are painted by tools/maps/hole.py; everything that
 * depends on the ball, the day or the reader's units is drawn here. The map is turned so that play runs up.
 */
import type { Hole } from '../../course/hole.ts';
import type { HoleJson, XZ } from '../../course/types.ts';
import type { HerdState, PastTrace, PlayLine } from '../../graph/types.ts';
import { loadMapFonts } from './fonts.ts';
import { greenSheet, type GreenSheet } from './green.ts';
import { el, frame as mapFrame, json, picture, scaleBar, tool, trace } from './kit.ts';
import { Lettering, WATER, type Label, type TypeStyle } from './type.ts';
import { MapView, type Camera } from './view.ts';

export type Units = 'yards' | 'metres';

/** Ground that is shut just now. */
export interface Closure {
  at: XZ;
  /** Metres. */
  radius: number;
  /** "Old Faithful is erupting" */
  text?: string;
}

export interface HoleMapOptions {
  hole: Hole;
  units: Units;
}

export interface HoleMap {
  setBall(at: XZ | null): void;
  setPin(at: XZ | null): void;
  setAim(at: XZ | null): void;
  setLines(lines: PlayLine[]): void;
  setHerds(herds: HerdState[]): void;
  setTraces(traces: PastTrace[]): void;
  setClosed(closed: Closure[]): void;
  /** Called while the player taps or drags the aim point. */
  onTarget: ((at: XZ) => void) | null;
  resize(): void;
  destroy(): void;
}

interface Picture {
  /** Upper left corner and size, metres. */
  x: number;
  z: number;
  w: number;
  h: number;
  px: [number, number];
}

/** public/holes/<id>/map.json, written by tools/maps/hole.py. Distances in metres. */
export interface Plate {
  id: string;
  /** Compass bearing that runs up the page. */
  bearing: number;
  map: Picture;
  wide: Picture;
  labels: { k: string; t: string; r: number; p?: XZ; s?: XZ[]; y?: number }[];
  hazards: {
    k: 'water' | 'hot' | 'sand';
    t: string;
    near: XZ;
    far: XZ;
    p?: XZ;
    carry: Record<string, [number, number]>;
  }[];
  landings: { p: XZ; y: number; left: number; tee: Record<string, number> }[];
  green: { p: XZ; y: number; depth: number; width: number; fall: number };
  tees: Record<string, { rise: number }>;
}

const YARD = 0.9144;
const FOOT = 0.3048;
const PAGE = '#ebeee6';
const INK = '#231f20';
const BLUE = '#006489';
const HOT = '#8f3a7e';
const GROUND = 'rgba(240,241,230,.88)';
const STYLES: Record<string, TypeStyle> = {
  geyser: { px: 12.5, weight: 700, italic: true, color: HOT, ground: GROUND },
  spring: { px: 12.5, weight: 700, italic: true, color: HOT, ground: GROUND },
  river: { px: 13.5, weight: 700, italic: true, color: BLUE, ground: WATER, track: 0.04, spread: 1.4 },
  creek: { px: 12, weight: 400, italic: true, color: BLUE, ground: GROUND, spread: 1.25 },
  lake: { px: 15, weight: 700, italic: true, color: BLUE, ground: WATER, track: 0.08 },
  falls: { px: 13, weight: 700, color: BLUE, ground: GROUND },
  road: { px: 12, weight: 400, color: INK, ground: 'rgba(243,240,233,.9)', spread: 1.15 },
  trail: { px: 12, weight: 400, italic: true, color: '#4d5632', ground: GROUND, spread: 1.15 },
  building: { px: 12, weight: 700, color: INK, ground: GROUND },
  peak: { px: 13, weight: 400, italic: true, color: INK, ground: GROUND, sub: { px: 12, color: INK } },
  view: { px: 12, weight: 400, color: INK, ground: GROUND },
};
/** Metres from the middle of a hole to a sight that its plate still points to. */
const FAR = 2500;
/** Below this width, CSS pixels, the names of the lines stand in the list under the plate alone. */
const WIDE = 700;
/** Scale (CSS pixels to a metre) from which names of each rank are set. */
const FROM = [0, 0, 1.15, 1.5, 2.4];
const FIGURE: TypeStyle = {
  px: 13,
  weight: 700,
  color: INK,
  ground: 'rgba(246,246,238,.95)',
  family: '"National Park"',
  sub: { px: 12, color: INK },
};
/** Size of a name at the edge. */
const POINTER = 13;
const TEES: Record<string, string> = { gold: '#e2ae2b', blue: '#2f6ea5', white: '#ffffff', red: '#c23b2b' };
const KINDS: Record<PlayLine['kind'], { colour: string; dash: number[] }> = {
  safe: { colour: '#2f6b46', dash: [] },
  smart: { colour: '#231f20', dash: [] },
  bold: { colour: '#b3392a', dash: [] },
  untried: { colour: '#7a3a86', dash: [2, 6] },
};

/** Eight points round a place, 26 metres off. */
const SPOT = Array.from({ length: 8 }, (_, i): XZ => [
  Math.cos((i * Math.PI) / 4) * 26,
  Math.sin((i * Math.PI) / 4) * 26,
]);

const dist = (a: XZ, b: XZ) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const same = (a: XZ | null, b: XZ | null) => a === b || (!!a && !!b && a[0] === b[0] && a[1] === b[1]);

/** Where the green's inset stands in a corner: upper left, lower left, lower right, right under the buttons. */
export function insetBox(
  w: number,
  h: number,
  corner: number,
): { x: number; y: number; s: number; foot: number } {
  const s = Math.round(w > 900 ? Math.min(232, h * 0.3) : Math.min(128, w * 0.33, h * 0.3));
  const foot = 22;
  return {
    x: corner < 2 ? 10 : w - s - 10,
    y: [10, h - s - foot - 10, h - s - foot - 62, 156][corner]!,
    s,
    foot,
  };
}

/** The first view of a hole: all tees, the way, the green, ball and flag, clear of the buttons. */
export function wholeHole(
  view: Pick<MapView, 'w' | 'h' | 'fit'>,
  j: Pick<HoleJson, 'tees' | 'path' | 'green'>,
  ball: XZ | null,
  pin: XZ | null,
): Camera {
  const { w, h } = view;
  const pts: XZ[] = [...Object.values(j.tees).map((t) => t.at), ...j.path, ...j.green];
  for (const p of [ball, pin]) if (p) pts.push(p);
  return view.fit(
    pts,
    w > 700 ? [44, 90, 44, 90] : [Math.min(54, h * 0.09), 62, Math.min(56, h * 0.092), 62],
    7,
  );
}

/**
 * A tee may stand at the very edge of the survey. The middle of the window can go to it, over the bare paper; from
 * the view of the whole hole outwards the plan comes back to the middle.
 */
export function holeReach(
  view: Pick<MapView, 'w' | 'h'>,
  j: Pick<HoleJson, 'tees' | 'path' | 'size'>,
  first: Camera,
  ball: XZ | null,
  k: number,
): [number, number, number, number] {
  const pts: XZ[] = [...Object.values(j.tees).map((t) => t.at), ...j.path, [first.x, first.y]];
  if (ball) pts.push(ball);
  const least = leastZoom(view, j.size);
  const t = first.k > least ? Math.min(1, Math.max(0, (k - least) / (first.k - least))) : 1;
  // Round the middle this much is in the window whichever way the plan is turned: beyond it the middle has to follow.
  const seen = (Math.min(view.w, view.h) / 2 - 40) / k;
  const pull = (p: XZ) => Math.max(t, 1 - seen / Math.max(Math.hypot(p[0], p[1]), 1e-6));
  const xs = pts.map((p) => p[0] * pull(p));
  const zs = pts.map((p) => p[1] * pull(p));
  return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
}

export const leastZoom = (view: Pick<MapView, 'w' | 'h'>, size: number) =>
  Math.min(view.w, view.h) / (size * 1.02);

/**
 * The corner where the inset hides least of the hole. A covered tee, ball or flag is worse than any piece of fairway, and
 * `known`, what the hole is famous for, needs room for its name too.
 */
export function insetCorner(
  view: Pick<MapView, 'w' | 'h' | 'px'>,
  way: readonly XZ[],
  ends: readonly XZ[],
  known: readonly XZ[] = [],
): number {
  let best = Infinity;
  let at = 0;
  for (let c = 0; c < 4; c++) {
    const b = insetBox(view.w, view.h, c);
    if (b.y + b.s + b.foot > view.h - 8) continue;
    const under = (p: XZ, room = 12) => {
      const [x, y] = view.px(...p);
      return x > b.x - room && x < b.x + b.s + room && y > b.y - 12 && y < b.y + b.s + b.foot + 12;
    };
    const cost =
      way.filter((p) => under(p)).length +
      ends.filter((p) => under(p)).length * 1000 +
      known.filter((p) => under(p, 70)).length * 100;
    if (cost < best) [best, at] = [cost, c];
  }
  return at;
}

type Named = Plate['labels'][number];

/**
 * What the hole is famous for, among the names of its plate: the sight that hole.json names and what the hole is called
 * after. It is named before every other place. A mountain that stands off the plate has no name on it and gets one here.
 */
export function famous(j: Pick<HoleJson, 'name' | 'sight'>, labels: readonly Named[]): (Named & { p: XZ })[] {
  const { name, sight } = j;
  const out = labels.filter(
    (q): q is Named & { p: XZ } =>
      !!q.p && (q.t === sight?.name || (q.r === 1 && q.k !== 'building' && q.t.startsWith(name))),
  );
  if (sight && !out.some((q) => q.t === sight.name) && Math.hypot(sight.at[0], sight.at[1]) < FAR)
    out.push({ k: 'view', t: sight.name, r: 1, p: [sight.at[0], sight.at[1]] });
  return out;
}

export type Rect = readonly [number, number, number, number];

/**
 * A place in the window for the name of something that lies outside it, `size` pixels large: at the edge, as near to the
 * way there as the other things in the window (`taken`) allow. Null if there is no room.
 */
export function atEdge(
  w: number,
  h: number,
  [x, y]: readonly [number, number],
  size: readonly [number, number],
  taken: readonly Rect[],
): Rect | null {
  const [a, b] = [w / 2 - 6 - size[0] / 2, h / 2 - 6 - size[1] / 2];
  const [dx, dy] = [x - w / 2, y - h / 2];
  const t = Math.min(a / Math.max(1e-6, Math.abs(dx)), b / Math.max(1e-6, Math.abs(dy)));
  const from = [dx * t, dy * t] as const;
  // Round the edge in steps, nearest first.
  const round: [number, number][] = [];
  for (let u = -a; u <= a; u += 6) round.push([u, -b], [u, b]);
  for (let v = -b; v <= b; v += 6) round.push([-a, v], [a, v]);
  const off = (q: readonly [number, number]) => Math.hypot(q[0] - from[0], q[1] - from[1]);
  for (const [u, v] of [[...from] as [number, number], ...round.sort((p, q) => off(p) - off(q))]) {
    const [l, o] = [w / 2 + u - size[0] / 2, h / 2 + v - size[1] / 2];
    const box = [l, o, l + size[0], o + size[1]] as const;
    if (taken.every((q) => box[0] > q[2] + 3 || box[2] < q[0] - 3 || box[1] > q[3] + 3 || box[3] < q[1] - 3))
      return box;
  }
  return null;
}

class HolePlate implements HoleMap {
  onTarget: ((at: XZ) => void) | null = null;
  private readonly root: HTMLDivElement;
  private readonly view: MapView;
  private readonly type: Lettering;
  private readonly hole: Hole;
  private readonly units: Units;
  private readonly bearing: number;
  private plate: Plate | null = null;
  private near: HTMLCanvasElement | null = null;
  private far: HTMLImageElement | null = null;
  private green: GreenSheet;
  private readonly inset = document.createElement('canvas');
  private insetAt = '';
  private ball: XZ | null = null;
  private pin: XZ | null = null;
  private aim: XZ | null = null;
  private lines: PlayLine[] = [];
  private herds: HerdState[] = [];
  private traces: PastTrace[] = [];
  private closed: Closure[] = [];
  private hatch: CanvasPattern | null = null;
  /** Between the finger and the aim point while it is dragged, CSS pixels. */
  private hold: [number, number] | null = null;
  private relabel = true;
  /** Corner of the inset. */
  private at = 0;
  /** The view of the whole hole. */
  private first: Camera | null = null;
  /** Where the line of play meets water and leaves it. */
  private edges: XZ[] = [];
  /** What the hole is famous for, and where at the edge its name points the way. */
  private fame: (Named & { p: XZ })[] = [];
  private pointers: { t: string; style: TypeStyle; box: Rect; turn: number }[] = [];
  private touched = false;
  private dead = false;
  private readonly box: [number, number, number, number];

  constructor(host: HTMLElement, opt: HoleMapOptions) {
    this.hole = opt.hole;
    this.units = opt.units;
    const j = opt.hole.json;
    const half = j.size / 2;
    this.box = [-half, -half, half, half];
    const from = (j.tees.blue ?? j.tees.gold ?? Object.values(j.tees)[0]!).at;
    const to = j.path.at(-1) ?? [0, 0];
    this.bearing =
      Math.round(((Math.atan2(to[0] - from[0], -(to[1] - from[1])) * 180) / Math.PI + 360) * 10) / 10;
    this.green = greenSheet(opt.hole, this.bearing);
    this.root = mapFrame(host);
    this.root.style.background = PAGE;
    this.view = new MapView(
      this.root,
      `Plan of hole ${j.number}, ${j.name}. Arrow keys move it, plus and minus zoom, Shift with an arrow key moves the aim.`,
      {
        bounds: () => this.box,
        reach: (k) => this.first && holeReach(this.view, j, this.first, this.ball, k),
        minZoom: () => leastZoom(this.view, j.size),
        maxZoom: () => 16,
        draw: (ctx, moving, dt) => this.draw(ctx, moving, dt),
        grab: (x, y) => this.grab(x, y),
        move: (x, y) => this.drag(x, y),
        end: () => {
          this.hold = null;
          this.type.touch();
        },
        tap: (x, y) => this.tap(x, y),
        key: (e) => this.key(e),
        resized: () => {
          this.type.scale = this.view.w > 900 ? 1.1 : 1;
          this.type.reset();
          this.relabel = true;
          this.insetAt = '';
          if (!this.touched) this.home(0);
        },
      },
      (-this.bearing * Math.PI) / 180,
    );
    this.type = new Lettering(this.view);
    this.type.obstacles = () => this.obstacles();
    const side = el('div', 'gm-side');
    const act = (f: () => void) => () => {
      this.touched = true;
      f();
    };
    side.append(
      tool(
        'in',
        'Zoom in',
        act(() => this.view.zoomBy(1.7)),
      ),
      tool(
        'out',
        'Zoom out',
        act(() => this.view.zoomBy(1 / 1.7)),
      ),
      tool('whole', 'Whole hole', () => this.home()),
    );
    this.root.append(side);
    this.root.addEventListener('pointerdown', () => (this.touched = true));
    this.root.addEventListener('wheel', () => (this.touched = true), { passive: true });
    void this.load();
  }

  private async load(): Promise<void> {
    const at = `holes/${this.hole.json.id}/`;
    const fonts = loadMapFonts().then(() => {
      this.insetAt = '';
      this.type.reset();
    });
    const plate = await json<Plate>(`${at}map.json`).catch(() => null);
    if (this.dead) return;
    this.plate = plate;
    this.fame = famous(this.hole.json, plate?.labels ?? []);
    this.relabel = true;
    if (!this.touched && this.view.w) this.home(0);
    this.view.invalidate();
    await fonts;
    if (!plate) return;
    // The square around the hole is small and comes first; the fine sheet follows and is laid on it.
    this.far = await picture(`${at}map-wide.webp`);
    if (this.dead) return;
    this.view.invalidate();
    const near = await picture(`${at}map.webp`);
    if (this.dead || !near) return;
    this.near = feather(near, 26);
    this.view.invalidate();
  }

  private home(dur = 0.7): void {
    const { json: j } = this.hole;
    this.touched = false;
    this.first = wholeHole(this.view, j, this.ball, this.pin);
    const to = this.view.clampTo(this.first);
    const now = { ...this.view.cam };
    Object.assign(this.view.cam, to);
    const ends = [...Object.values(j.tees).map((t) => t.at), this.ball, this.pin].filter((p) => p !== null);
    const known = this.fame.filter((q) => q.k !== 'lake').map((q) => q.p);
    this.at = insetCorner(this.view, [...j.green, ...j.path, ...this.ways(8)], ends, known);
    Object.assign(this.view.cam, now);
    this.view.flyTo(to, dur);
  }

  // ------------------------------------------------------------------ what the game tells us
  private changed(names = true): void {
    if (names) this.relabel = true;
    this.view.invalidate();
  }

  setBall(at: XZ | null): void {
    if (same(at, this.ball)) return;
    this.ball = at && [at[0], at[1]];
    this.insetAt = '';
    if (!this.touched && this.view.w) this.home(0);
    this.changed();
  }

  setPin(at: XZ | null): void {
    if (same(at, this.pin)) return;
    this.pin = at && [at[0], at[1]];
    this.insetAt = '';
    if (!this.touched && this.view.w) this.home(0);
    this.changed();
  }

  setAim(at: XZ | null): void {
    if (same(at, this.aim)) return;
    this.aim = at && [at[0], at[1]];
    this.changed();
  }

  setLines(lines: PlayLine[]): void {
    this.lines = lines;
    this.changed();
  }

  setHerds(herds: HerdState[]): void {
    this.herds = herds;
    this.changed();
  }

  setTraces(traces: PastTrace[]): void {
    this.traces = traces;
    this.changed(false);
  }

  setClosed(closed: Closure[]): void {
    this.closed = closed;
    this.changed();
  }

  // ------------------------------------------------------------------ aiming
  private aimNear(x: number, y: number, r: number): boolean {
    if (!this.aim || !this.onTarget) return false;
    const [ax, ay] = this.view.px(...this.aim);
    return Math.hypot(ax - x, ay - y) < r;
  }

  private grab(x: number, y: number): boolean {
    if (!this.aimNear(x, y, 34)) return false;
    const [ax, ay] = this.view.px(...this.aim!);
    this.hold = [ax - x, ay - y];
    return true;
  }

  private drag(x: number, y: number): void {
    if (!this.hold) return;
    this.target(x + this.hold[0], y + this.hold[1]);
  }

  private tap(x: number, y: number): void {
    const i = this.insetBox();
    if (x < i.x + i.s && x > i.x && y > i.y && y < i.y + i.s + i.foot) {
      this.touched = true;
      const s = this.green.side;
      const [mx, mz] = this.green.mid;
      this.view.flyTo(
        this.view.fit(
          [
            [mx - s / 2, mz - s / 2],
            [mx + s / 2, mz + s / 2],
            [mx - s / 2, mz + s / 2],
            [mx + s / 2, mz - s / 2],
          ],
          [40, 40, 40, 40],
        ),
        0.8,
      );
      return;
    }
    if (this.onTarget) this.target(x, y);
  }

  private target(x: number, y: number): void {
    const p = this.view.world(x, y);
    const half = this.hole.json.size / 2 - 1;
    const at: XZ = [Math.min(half, Math.max(-half, p[0])), Math.min(half, Math.max(-half, p[1]))];
    this.setAim(at);
    this.onTarget?.([at[0], at[1]]);
  }

  private key(e: KeyboardEvent): boolean {
    if (!e.shiftKey || !/^Arrow/.test(e.key) || !this.onTarget) return false;
    const from = this.aim ?? this.pin;
    if (!from) return false;
    const [x, y] = this.view.px(...from);
    const s = Math.max(1, 3 * this.view.cam.k);
    this.target(
      x + (e.key === 'ArrowRight' ? s : e.key === 'ArrowLeft' ? -s : 0),
      y + (e.key === 'ArrowDown' ? s : e.key === 'ArrowUp' ? -s : 0),
    );
    return true;
  }

  // ------------------------------------------------------------------ names and figures
  private long(m: number): string {
    return `${Math.round(this.units === 'yards' ? m / YARD : m)}`;
  }

  private get unit(): string {
    return this.units === 'yards' ? 'yd' : 'm';
  }

  private rise(a: XZ, b: XZ): string {
    const d = this.hole.ground.height(...b) - this.hole.ground.height(...a);
    const v = Math.round(this.units === 'yards' ? d / FOOT : d);
    return Math.abs(v) < (this.units === 'yards' ? 4 : 1)
      ? 'level'
      : `${Math.abs(v)} ${this.units === 'yards' ? 'ft' : 'm'} ${v > 0 ? 'up' : 'down'}`;
  }

  /** Where the hole goes from the ball: the ball, the landing areas still ahead, the pin. */
  private route(): XZ[] {
    const j = this.hole.json;
    const end = this.pin ?? j.path.at(-1)!;
    const from = this.ball ?? Object.values(j.tees)[0]!.at;
    const left = dist(from, end);
    return [from, ...j.path.slice(0, -1).filter((p) => dist(p, end) < left - 30 && dist(p, from) > 25), end];
  }

  private labels(): Label[] {
    const out: Label[] = [];
    const { ball, pin, aim, plate } = this;
    this.edges = [];
    const figure = (
      id: string,
      text: string,
      rank: number,
      dot: XZ,
      side: Label['side'],
      gap: number,
      sub?: string,
      style = FIGURE,
    ): void => {
      out.push({
        id,
        text: [text],
        style,
        rank,
        dot,
        gap,
        from: 0,
        ...(side && { side }),
        ...(sub && { sub }),
      });
    };
    if (aim && ball) {
      figure('aim', `${this.long(dist(ball, aim))} ${this.unit}`, 0, aim, 'r', 17, this.rise(ball, aim), {
        ...FIGURE,
        px: 17,
      });
      if (pin && dist(aim, pin) > 8)
        figure('left', `${this.long(dist(aim, pin))} left`, 3, mid(aim, pin), 'l', 7);
    }
    if (pin && ball)
      figure('pin', this.long(dist(ball, pin)), 1, pin, 'r', 19, undefined, {
        ...FIGURE,
        px: 15,
        color: '#9b2a1d',
      });
    if (plate) {
      const way = this.route();
      const from = way[0]!;
      const to = aim ?? way[1] ?? from;
      const ahead = (c: XZ) =>
        (c[0] - from[0]) * (to[0] - from[0]) + (c[1] - from[1]) * (to[1] - from[1]) > 0;
      this.crossings(from, to).forEach(([a, b], i) => {
        this.edges.push(a, b);
        figure(`water${i}a`, `${this.long(dist(from, a))} to reach`, 50 + i, a, 'r', 7, undefined, {
          ...FIGURE,
          color: BLUE,
        });
        figure(`water${i}b`, `${this.long(dist(from, b))} to clear`, 30 + i, b, 'l', 7, undefined, {
          ...FIGURE,
          color: BLUE,
        });
      });
      const sand = plate.hazards.filter((h) => h.k === 'sand');
      this.hole.json.bunkers.forEach((ring, i) => {
        const c = sand[i]?.p ?? ring[0]!;
        const d = ring.map((q) => dist(from, q));
        const n = Math.min(...d);
        // Only what lies ahead and can be reached with one stroke says anything.
        if (!ahead(c) || n < 25 || n > 290) return;
        figure(`sand${i}`, `${this.long(n)}\u2013${this.long(Math.max(...d))}`, 40 + i, c, 'r', 4);
        out.at(-1)!.reach = Math.max(...ring.map((q) => dist(c, q))) * 0.9;
      });
      if (!aim)
        plate.landings.forEach((l, i) => {
          if (dist(l.p, from) > 40)
            figure(
              `land${i}`,
              `${this.long(dist(from, l.p))}`,
              20 + i,
              l.p,
              'l',
              9,
              `${this.long(l.left)} left`,
            );
        });
      // A geyser that is at work is named as such.
      const works = this.shut();
      const fame = this.fame.filter((q) => !works.some((c) => c.text && dist(c.at, q.p) < 20));
      const known = new Set(this.fame.map((q) => q.t));
      const names = plate.labels.filter((q) => !q.p || !known.has(q.t));
      [...fame, ...names].forEach((q, i) => {
        const first = i < fame.length;
        const l: Label = {
          id: `n:${q.k}:${q.t}`,
          text: [q.t],
          style: STYLES[q.k]!,
          rank: first ? 2 + i / 10 : 100 + q.r * 100 + i / 10,
          from: first ? 0 : FROM[q.r]!,
        };
        if (q.s) l.line = q.s;
        else {
          l.dot = q.p!;
          l.gap = q.k === 'building' ? 8 : 7;
          const words = q.t.split(' ');
          if (words.length > 2 && q.t.length > 16) {
            const cut = Math.ceil(words.length / 2);
            l.text = [words.slice(0, cut).join(' '), words.slice(cut).join(' ')];
          }
          // A lake is named wherever the window has water enough.
          if (first && q.k === 'lake') {
            l.text = words;
            l.at = q.p!;
            l.or = this.water(q.p!);
            delete l.dot;
          }
        }
        if (q.y)
          l.sub =
            this.units === 'yards' ? `${Math.round(q.y / FOOT).toLocaleString('en-US')} ft` : `${q.y} m`;
        out.push(l);
      });
    }
    for (const [i, d] of this.arcs().entries())
      out.push({
        id: `arc${i}`,
        text: [this.long(d.r)],
        style: { ...FIGURE, px: 12, weight: 600 },
        rank: 60 + i,
        at: d.end,
        or: [d.start],
        from: 0.75,
      });
    this.herds.forEach((h) =>
      out.push({
        id: `herd:${h.id}`,
        text: [h.name],
        sub: `keep ${this.long(h.keep)} ${this.unit} away`,
        style: {
          ...FIGURE,
          px: 12.5,
          family: '"Noto Sans"',
          color: '#5a3a1e',
          sub: { px: 12, color: '#5a3a1e' },
        },
        rank: 8,
        dot: h.at,
        gap: 16,
        from: 0,
      }),
    );
    this.shut().forEach(
      (c, i) =>
        c.text &&
        out.push({
          id: `shut${i}`,
          text: [c.text],
          style: { ...FIGURE, px: 12.5, family: '"Noto Sans"', color: '#9b2a1d' },
          rank: 9,
          dot: c.at,
          reach: c.radius,
          side: this.rightOfPlay(c.at) ? 'r' : 'l',
          gap: 5,
          from: 0,
        }),
    );
    const named = this.view.w >= WIDE ? this.lines : [];
    named.forEach((l) => {
      const p =
        l.points.length > 2 ? l.points[1]! : l.points.length === 2 ? mid(l.points[0]!, l.points[1]!) : null;
      if (p)
        out.push({
          id: `line:${l.id}`,
          text: [l.name],
          ...(l.open ? {} : { sub: 'closed' }),
          style: {
            ...FIGURE,
            px: 12.5,
            family: '"Noto Sans"',
            color: l.open ? KINDS[l.kind].colour : '#6a645c',
            sub: { px: 12, color: '#6a645c' },
          },
          rank: 15,
          dot: p,
          gap: 9,
          from: 0.6,
        });
    });
    return out;
  }

  /** Does this lie to the right of the way from the ball to the flag, as the plate is turned? */
  private rightOfPlay(p: XZ): boolean {
    const way = this.route();
    const [a, b] = [way[0]!, way.at(-1)!];
    return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0;
  }

  /** Places in open water, the nearest to `p` first: where the name of a lake can stand. */
  private water(p: XZ): XZ[] {
    const { hole } = this;
    const wet = hole.light[2];
    const half = hole.json.size / 2;
    const out: XZ[] = [];
    if (!wet) return out;
    const step = 40;
    for (let x = -half + step; x < half; x += step)
      for (let z = -half + step; z < half; z += step)
        if ([0, 1, 2, 3, 4, 5, 6, 7].every((i) => hole.plane(wet, x + SPOT[i]![0], z + SPOT[i]![1]) > 128))
          out.push([x, z]);
    return out.sort((a, b) => dist(a, p) - dist(b, p));
  }

  /** Closures that are not simply the room around a herd, which has its own drawing. */
  private shut(): Closure[] {
    return this.closed.filter((c) => !this.herds.some((h) => dist(h.at, c.at) < 1));
  }

  /** Water between two points: where each stretch of it begins and ends, at most two. */
  private crossings(a: XZ, b: XZ): [XZ, XZ][] {
    const water = this.hole.light[2];
    const n = Math.ceil(dist(a, b));
    if (!water || n < 10) return [];
    const at = (i: number): XZ => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n];
    const out: [XZ, XZ][] = [];
    let first = -1;
    let dry = 0;
    for (let i = 0; i <= n; i++) {
      const p = at(i);
      if (this.hole.plane(water, p[0], p[1]) > 128) {
        if (first < 0) first = i;
        dry = 0;
      } else if (first >= 0 && (++dry > 5 || i === n)) {
        // A trickle is no hazard to speak of.
        if (i - dry - first >= 4) out.push([at(first), at(i - dry + 1)]);
        first = -1;
        dry = 0;
      }
    }
    return out.slice(0, 2);
  }

  /** Points down the middle of the fairway and beside it, `gap` metres apart. */
  private ways(gap: number): XZ[] {
    const { json: j } = this.hole;
    const way: XZ[] = [Object.values(j.tees)[0]!.at, ...j.path];
    const out: XZ[] = [];
    for (let i = 1; i < way.length; i++) {
      const [a, b] = [way[i - 1]!, way[i]!];
      const d = dist(a, b);
      const [ux, uz] = [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
      for (let s = 0; s < d; s += gap)
        for (const o of [-16, 0, 16]) out.push([a[0] + ux * s - uz * o, a[1] + uz * s + ux * o]);
    }
    return out;
  }

  /** Arcs of equal distance to the green, every 50 of the player's units, where the hole crosses them. */
  private arcs(): { r: number; from: number; to: number; end: XZ; start: XZ }[] {
    const c = this.plate?.green.p ?? this.hole.json.path.at(-1)!;
    const tees = Object.values(this.hole.json.tees);
    const way: XZ[] = [tees.reduce((a, b) => (b.yards > a.yards ? b : a)).at, ...this.hole.json.path];
    const step = this.units === 'yards' ? 50 * YARD : 50;
    const out = [];
    for (let r = step; r < dist(way[0]!, c) - 30; r += step) {
      let dir = 0;
      for (let i = way.length - 1; i > 0; i--) {
        const a = way[i]!;
        const b = way[i - 1]!;
        if (dist(b, c) < r) continue;
        let lo = 0;
        let hi = 1;
        for (let n = 0; n < 24; n++) {
          const t = (lo + hi) / 2;
          if (Math.hypot(a[0] + (b[0] - a[0]) * t - c[0], a[1] + (b[1] - a[1]) * t - c[1]) < r) lo = t;
          else hi = t;
        }
        dir = Math.atan2(a[1] + (b[1] - a[1]) * lo - c[1], a[0] + (b[0] - a[0]) * lo - c[0]);
        break;
      }
      const span = Math.min(0.62, 36 / r);
      const p = (a: number, q: number): XZ => [c[0] + Math.cos(a) * q, c[1] + Math.sin(a) * q];
      // The number stands just off the end of its arc, right of play.
      out.push({
        r,
        from: dir - span,
        to: dir + span,
        end: p(dir - span - 9 / r, r),
        start: p(dir + span + 9 / r, r),
      });
    }
    return out;
  }

  private obstacles(): [number, number, number, number][] {
    return [...this.markers(), ...this.pointers.map((q): [number, number, number, number] => [...q.box])];
  }

  /** The names of famous places that lie outside the window or under the inset, each at the edge with an arrow there. */
  private point(ctx: CanvasRenderingContext2D): void {
    const { view } = this;
    const { w, h, cam } = view;
    const now: typeof this.pointers = [];
    // Close to the green it is about the green.
    if (this.first && cam.k < this.first.k * 1.6) {
      const shown = new Set(this.type.shown().map((q) => q.id));
      const taken: Rect[] = this.markers();
      const way = this.route();
      for (let i = 1; i < way.length; i++) {
        const [a, b] = [view.px(...way[i - 1]!), view.px(...way[i]!)];
        const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 12);
        for (let k = 0; k <= n; k++) {
          const [x, y] = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
          taken.push([x - 9, y - 9, x + 9, y + 9]);
        }
      }
      const i = this.insetBox();
      for (const q of this.fame) {
        if (q.k === 'lake' || shown.has(`n:${q.k}:${q.t}`)) continue;
        const [x, y] = view.px(...q.p);
        const under = x > i.x && x < i.x + i.s && y > i.y && y < i.y + i.s + i.foot;
        if (x > 8 && x < w - 8 && y > 8 && y < h - 8 && !under) continue;
        const style = STYLES[q.k]!;
        ctx.font = `${style.italic ? 'italic ' : ''}700 ${POINTER * this.type.scale}px "Noto Sans", sans-serif`;
        const box = atEdge(w, h, [x, y], [ctx.measureText(q.t).width + 34, 24], taken);
        if (!box) continue;
        taken.push(box);
        const turn = Math.atan2(y - (box[1] + box[3]) / 2, x - (box[0] + box[2]) / 2);
        now.push({ t: q.t, style, box, turn });
      }
    }
    const key = (l: typeof now) => l.map((q) => `${q.t}${q.box.map(Math.round).join()}`).join();
    if (key(now) !== key(this.pointers)) {
      this.pointers = now;
      this.type.touch();
    }
    for (const { t, style, box, turn } of now) {
      const [l, o, r, b] = box;
      ctx.fillStyle = 'rgba(247,245,234,.94)';
      ctx.fillRect(l, o, r - l, b - o);
      ctx.fillStyle = ctx.strokeStyle = style.color;
      ctx.font = `${style.italic ? 'italic ' : ''}700 ${POINTER * this.type.scale}px "Noto Sans", sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      // The arrow stands on the side it points to.
      const right = Math.cos(turn) > 0;
      const mid = (o + b) / 2;
      ctx.fillText(t, right ? l + 7 : l + 27, mid + 0.5);
      ctx.save();
      ctx.translate(right ? r - 14 : l + 14, mid);
      ctx.rotate(turn);
      ctx.lineWidth = 1.8;
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-7, 0);
      ctx.lineTo(7, 0);
      ctx.moveTo(2.5, -4.5);
      ctx.lineTo(7, 0);
      ctx.lineTo(2.5, 4.5);
      ctx.stroke();
      ctx.restore();
    }
  }

  private markers(): [number, number, number, number][] {
    const { w, h } = this.view;
    const i = this.insetBox();
    const out: [number, number, number, number][] = [
      [w - 58, 8, w, 146],
      [i.x, i.y, i.x + i.s, i.y + i.s + i.foot],
      [w - this.barRoom() - 118, h - 48, w, h],
    ];
    const add = (p: XZ | null, r: number) => {
      if (!p) return;
      const [x, y] = this.view.px(...p);
      out.push([x - r, y - r, x + r, y + r]);
    };
    add(this.ball, 7);
    add(this.aim, 13);
    if (this.pin) {
      const [x, y] = this.view.px(...this.pin);
      out.push([x - 4, y - 26, x + 14, y + 4]);
    }
    return out;
  }

  // ------------------------------------------------------------------ drawing
  private draw(ctx: CanvasRenderingContext2D, moving: boolean, dt: number): void {
    const { view, plate } = this;
    const { cam } = view;
    if (this.relabel) {
      this.relabel = false;
      this.type.set(this.labels());
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = PAGE;
    ctx.fillRect(0, 0, view.canvas.width, view.canvas.height);
    view.toWorld(ctx);
    ctx.imageSmoothingQuality = moving ? 'medium' : 'high';
    if (plate && this.far) ctx.drawImage(this.far, plate.wide.x, plate.wide.z, plate.wide.w, plate.wide.h);
    if (plate && this.near) ctx.drawImage(this.near, plate.map.x, plate.map.z, plate.map.w, plate.map.h);
    if (!plate || !this.far) this.plain(ctx);
    const px = 1 / cam.k;
    // Near the green the map turns into the green sheet.
    const g = this.green;
    const near = Math.min(1, Math.max(0, (cam.k - 3.6) / 1.8));
    if (near > 0) {
      ctx.globalAlpha = near;
      ctx.drawImage(g.canvas, g.x, g.z, g.side, g.side);
      this.arrows(ctx, px, 9);
      ctx.globalAlpha = 1;
    }
    this.drawTraces(ctx, px);
    this.drawArcs(ctx, px);
    this.drawShut(ctx, px);
    this.drawHerds(ctx, px);
    this.drawTees(ctx, px);
    this.drawLines(ctx, px);
    this.drawAim(ctx, px);
    for (const [x, z] of this.edges) {
      ctx.beginPath();
      ctx.arc(x, z, 2.8 * px, 0, 7);
      ctx.fillStyle = BLUE;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2 * px;
      ctx.stroke();
    }
    this.type.draw(ctx, dt);
    this.point(ctx);
    this.drawMarks(ctx);
    this.drawInset(ctx);
    this.drawBar(ctx);
  }

  /** Without a painted plate the hole's own outlines still make a usable plan. */
  private plain(ctx: CanvasRenderingContext2D): void {
    const j = this.hole.json;
    const fill = (p: readonly XZ[], c: string) => {
      ctx.beginPath();
      trace(ctx, p);
      ctx.closePath();
      ctx.fillStyle = c;
      ctx.fill();
    };
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath();
    trace(ctx, [Object.values(j.tees)[0]!.at, ...j.path]);
    ctx.strokeStyle = '#bcd298';
    ctx.lineWidth = 34;
    ctx.stroke();
    for (const s of j.streams) {
      ctx.beginPath();
      trace(ctx, s.pts);
      ctx.strokeStyle = '#a9d8ec';
      ctx.lineWidth = s.kind === 'river' ? 22 : 2;
      ctx.stroke();
    }
    fill(j.green, '#96cb8b');
    for (const b of j.bunkers) fill(b, '#f6efdb');
  }

  private drawTraces(ctx: CanvasRenderingContext2D, px: number): void {
    ctx.lineJoin = 'round';
    this.traces.forEach((t, i) => {
      if (t.points.length < 2) return;
      // Older rounds fade.
      ctx.globalAlpha = 0.75 * Math.max(0.35, 1 - (this.traces.length - 1 - i) * 0.09);
      ctx.beginPath();
      trace(ctx, t.points);
      ctx.strokeStyle = '#fffdf4';
      ctx.lineWidth = 2.6 * px;
      ctx.stroke();
      ctx.strokeStyle = '#5f5a78';
      ctx.lineWidth = 1.1 * px;
      ctx.stroke();
      ctx.beginPath();
      for (const [x, z] of t.points.slice(1)) {
        ctx.moveTo(x + 2 * px, z);
        ctx.arc(x, z, 2 * px, 0, 7);
      }
      ctx.fillStyle = '#5f5a78';
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  }

  private drawArcs(ctx: CanvasRenderingContext2D, px: number): void {
    if (this.view.cam.k < 0.75) return;
    const c = this.plate?.green.p ?? this.hole.json.path.at(-1)!;
    for (const a of this.arcs()) {
      ctx.beginPath();
      ctx.arc(c[0], c[1], a.r, a.from, a.to);
      ctx.strokeStyle = 'rgba(255,253,244,.55)';
      ctx.lineWidth = 2.4 * px;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(35,31,32,.62)';
      ctx.lineWidth = 0.8 * px;
      ctx.stroke();
    }
  }

  private pattern(ctx: CanvasRenderingContext2D): CanvasPattern {
    if (this.hatch) return this.hatch;
    const c = document.createElement('canvas');
    c.width = c.height = 16;
    const x = c.getContext('2d')!;
    x.strokeStyle = '#a83e2e';
    x.lineWidth = 1.7;
    x.beginPath();
    for (const o of [-16, 0, 16]) {
      x.moveTo(o - 2, 18);
      x.lineTo(o + 18, -2);
    }
    x.stroke();
    return (this.hatch = ctx.createPattern(c, 'repeat')!);
  }

  private drawShut(ctx: CanvasRenderingContext2D, px: number): void {
    for (const c of this.shut()) {
      ctx.beginPath();
      ctx.arc(c.at[0], c.at[1], c.radius, 0, 7);
      const p = this.pattern(ctx);
      // Lines keep their weight on the screen whatever the scale.
      p.setTransform(new DOMMatrix().scale(px * 0.75));
      ctx.fillStyle = 'rgba(168,62,46,.10)';
      ctx.fill();
      ctx.globalAlpha = 0.6;
      ctx.fillStyle = p;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#a83e2e';
      ctx.lineWidth = 1.5 * px;
      ctx.stroke();
    }
  }

  private drawHerds(ctx: CanvasRenderingContext2D, px: number): void {
    for (const h of this.herds) {
      const [x, z] = h.at;
      ctx.beginPath();
      ctx.arc(x, z, h.radius + h.keep, 0, 7);
      ctx.fillStyle = 'rgba(122,78,40,.10)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,250,238,.8)';
      ctx.lineWidth = 3 * px;
      ctx.stroke();
      ctx.setLineDash([6 * px, 4 * px]);
      ctx.strokeStyle = '#6b431f';
      ctx.lineWidth = 1.4 * px;
      ctx.stroke();
      ctx.setLineDash([]);
      // The animals: small shapes that face different ways, always the same for one herd.
      let s = 7;
      for (const ch of h.id) s = (s * 31 + ch.charCodeAt(0)) % 9973;
      const next = () => (s = (s * 7621 + 1) % 32768) / 32768;
      const n = Math.min(h.count, 40);
      const size = Math.max(1.5, 3.4 * px);
      ctx.fillStyle = '#4a2f18';
      for (let i = 0; i < n; i++) {
        const r = Math.sqrt(next()) * Math.max(h.radius, 9 * px);
        const a = next() * Math.PI * 2;
        ctx.beginPath();
        ctx.ellipse(
          x + Math.cos(a) * r,
          z + Math.sin(a) * r,
          size * 0.62,
          size * 0.36,
          next() * Math.PI,
          0,
          7,
        );
        ctx.fill();
      }
    }
  }

  private drawTees(ctx: CanvasRenderingContext2D, px: number): void {
    for (const [id, t] of Object.entries(this.hole.json.tees)) {
      ctx.beginPath();
      ctx.arc(t.at[0], t.at[1], 3.6 * px, 0, 7);
      ctx.fillStyle = TEES[id] ?? '#fff';
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1 * px;
      ctx.stroke();
    }
  }

  private drawLines(ctx: CanvasRenderingContext2D, px: number): void {
    ctx.lineJoin = ctx.lineCap = 'round';
    // Open lines lie over closed ones.
    for (const l of [...this.lines].sort((a, b) => Number(a.open) - Number(b.open))) {
      if (l.points.length < 2) continue;
      const k = KINDS[l.kind];
      ctx.beginPath();
      trace(ctx, l.points);
      ctx.strokeStyle = 'rgba(255,253,244,.85)';
      ctx.lineWidth = 5 * px;
      ctx.stroke();
      ctx.setLineDash((l.open ? k.dash : [5, 5]).map((d) => d * px));
      ctx.strokeStyle = l.open ? k.colour : '#8a8378';
      ctx.lineWidth = (l.open ? 2.2 : 1.6) * px;
      ctx.stroke();
      ctx.setLineDash([]);
      for (const [x, z] of l.points.slice(1, -1)) {
        ctx.beginPath();
        ctx.arc(x, z, 3.4 * px, 0, 7);
        ctx.fillStyle = '#fffdf4';
        ctx.fill();
        ctx.lineWidth = 1.7 * px;
        ctx.stroke();
      }
    }
  }

  private drawAim(ctx: CanvasRenderingContext2D, px: number): void {
    const { ball, aim, pin } = this;
    if (!aim) return;
    const line = (a: XZ, b: XZ, dash: number[], w: number) => {
      ctx.beginPath();
      trace(ctx, [a, b]);
      ctx.setLineDash(dash.map((d) => d * px));
      ctx.strokeStyle = 'rgba(35,31,32,.75)';
      ctx.lineWidth = (w + 1.8) * px;
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = w * px;
      ctx.stroke();
      ctx.setLineDash([]);
    };
    ctx.lineCap = 'round';
    if (pin && dist(aim, pin) > 6) line(aim, pin, [0.1, 6], 2.2);
    if (ball) line(ball, aim, [], 1.8);
  }

  /** Ball, pin and aim keep their size and stand upright. */
  private drawMarks(ctx: CanvasRenderingContext2D): void {
    this.view.toScreen(ctx);
    if (this.aim) {
      const [x, y] = this.view.px(...this.aim);
      for (const [c, w] of [
        ['rgba(35,31,32,.8)', 4],
        ['#ffffff', 2],
      ] as const) {
        ctx.strokeStyle = c;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.arc(x, y, this.hold ? 14 : 10.5, 0, 7);
        for (let i = 0; i < 4; i++) {
          const a = (i * Math.PI) / 2;
          const r = this.hold ? 14 : 10.5;
          ctx.moveTo(x + Math.cos(a) * (r - 5), y + Math.sin(a) * (r - 5));
          ctx.lineTo(x + Math.cos(a) * (r + 4), y + Math.sin(a) * (r + 4));
        }
        ctx.stroke();
      }
    }
    if (this.pin) flag(ctx, ...this.view.px(...this.pin), 1);
    if (this.ball) ballMark(ctx, ...this.view.px(...this.ball), 4.6);
  }

  private arrows(ctx: CanvasRenderingContext2D, px: number, size: number): void {
    ctx.strokeStyle = 'rgba(40,52,28,.85)';
    ctx.lineWidth = 1.2 * px;
    ctx.lineCap = 'round';
    for (const f of this.green.fall) {
      // Longer for steeper: 1 % is a stub, 4 % and more the full length.
      const l = size * px * Math.min(1.25, 0.45 + f.pct * 0.2);
      const x = f.at[0] + f.dx * l * 0.5;
      const z = f.at[1] + f.dz * l * 0.5;
      ctx.beginPath();
      ctx.moveTo(x - f.dx * l, z - f.dz * l);
      ctx.lineTo(x, z);
      for (const s of [-1, 1]) {
        ctx.moveTo(x, z);
        ctx.lineTo(
          x - (f.dx * 0.8 + f.dz * s * 0.6) * 3.4 * px,
          z - (f.dz * 0.8 - f.dx * s * 0.6) * 3.4 * px,
        );
      }
      ctx.stroke();
    }
  }

  private insetBox(): { x: number; y: number; s: number; foot: number } {
    return insetBox(this.view.w, this.view.h, this.at);
  }

  /** The green sheet in the corner, play up, with its depth. Drawn once and kept. */
  private drawInset(ctx: CanvasRenderingContext2D): void {
    const { view, green: g } = this;
    if (view.cam.k > 5.2) return;
    const { x, y, s, foot } = this.insetBox();
    const key = `${s}|${view.dpr}`;
    if (this.insetAt !== key) {
      this.insetAt = key;
      const c = this.inset;
      c.width = Math.round(s * view.dpr);
      c.height = Math.round((s + foot) * view.dpr);
      const q = c.getContext('2d')!;
      q.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
      q.fillStyle = '#f7f5ea';
      q.fillRect(0, 0, s, s + foot);
      q.save();
      q.beginPath();
      q.rect(0, 0, s, s);
      q.clip();
      q.translate(s / 2, s / 2);
      q.rotate(view.turn);
      const k = (s - 14) / (g.side - 3);
      q.scale(k, k);
      q.translate(-g.mid[0], -g.mid[1]);
      q.imageSmoothingQuality = 'high';
      q.drawImage(g.canvas, g.x, g.z, g.side, g.side);
      this.arrows(q, 1 / k, s > 160 ? 9 : 6.5);
      q.restore();
      const at = (p: XZ): [number, number] => {
        const dx = (p[0] - g.mid[0]) * k;
        const dz = (p[1] - g.mid[1]) * k;
        return [
          s / 2 + dx * Math.cos(view.turn) - dz * Math.sin(view.turn),
          s / 2 + dx * Math.sin(view.turn) + dz * Math.cos(view.turn),
        ];
      };
      if (this.pin) flag(q, ...at(this.pin), 0.85);
      if (this.ball && dist(this.ball, g.mid) < g.side / 2) ballMark(q, ...at(this.ball), 3.6);
      q.fillStyle = INK;
      q.font = '400 12px "Noto Sans", sans-serif';
      q.textBaseline = 'middle';
      const deep = this.plate?.green.depth ?? g.side - 5;
      q.textAlign = 'left';
      q.fillText(`Green ${this.long(deep)} ${this.unit} deep`, 7, s + foot / 2);
      if (s > 200) {
        q.textAlign = 'right';
        q.fillText('contours 10 cm', s - 7, s + foot / 2);
      }
      q.strokeStyle = INK;
      q.lineWidth = 1;
      q.strokeRect(0.5, 0.5, s - 1, s + foot - 1);
    }
    view.toScreen(ctx);
    ctx.globalAlpha = Math.min(1, Math.max(0, (5.2 - view.cam.k) / 0.8));
    ctx.drawImage(this.inset, x, y, s, s + foot);
    ctx.globalAlpha = 1;
  }

  private barRoom(): number {
    return this.view.w > 700 ? 130 : 78;
  }

  private drawBar(ctx: CanvasRenderingContext2D): void {
    const { view } = this;
    const room = this.barRoom();
    const x = view.w - room - 98;
    const y = view.h - 25;
    view.toScreen(ctx);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (let i = 0; i <= 6; i++) g.addColorStop(i / 6, `rgba(240,241,230,${0.94 * (1 - (i / 6) ** 3)})`);
    ctx.save();
    ctx.translate(x + room / 2 + 30, y);
    ctx.scale(room / 2 + 78, 38);
    ctx.fillStyle = g;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
    scaleBar(
      ctx,
      x,
      y,
      room,
      1 / view.cam.k,
      { name: 'yd', size: YARD },
      { name: 'm', size: 1 },
      view.turn,
      INK,
    );
  }

  resize(): void {
    this.view.resize();
  }

  /** For tests: what is lettered now. */
  lettered(): { id: string; boxes: [number, number, number, number][] }[] {
    return this.type.shown();
  }

  destroy(): void {
    this.dead = true;
    this.view.destroy();
    for (const c of [this.near, this.green.canvas, this.inset]) if (c) c.width = c.height = 0;
    this.near = this.far = null;
    this.root.remove();
  }
}

const mid = (a: XZ, b: XZ): XZ => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

function flag(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.ellipse(4, 0.6, 6.5, 1.7, 0, 0, 7);
  ctx.fillStyle = 'rgba(40,52,28,.28)';
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, -23);
  ctx.strokeStyle = '#fffdf4';
  ctx.lineWidth = 3.4;
  ctx.stroke();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0.7, -23);
  ctx.quadraticCurveTo(6, -24.5, 12.5, -20.5);
  ctx.quadraticCurveTo(6.5, -18.5, 0.7, -14);
  ctx.closePath();
  ctx.fillStyle = '#c2321f';
  ctx.strokeStyle = '#fffdf4';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fill();
  ctx.restore();
}

function ballMark(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x + 0.8, y + 1.4, r + 1, 0, 7);
  ctx.fillStyle = 'rgba(35,31,32,.35)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 7);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.4;
  ctx.stroke();
}

/** The picture with its rim faded out over `edge` pixels, so it melts into the coarser one below. */
function feather(i: HTMLImageElement, edge: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = i.naturalWidth;
  c.height = i.naturalHeight;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(i, 0, 0);
  ctx.globalCompositeOperation = 'destination-out';
  for (const [x0, y0, x1, y1, w, h] of [
    [0, 0, edge, 0, edge, c.height],
    [c.width, 0, c.width - edge, 0, edge, c.height],
    [0, 0, 0, edge, c.width, edge],
    [0, c.height, 0, c.height - edge, c.width, edge],
  ] as const) {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, 'rgba(0,0,0,1)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(Math.min(x0, x1 === x0 ? 0 : x1), Math.min(y0, y1 === y0 ? 0 : y1), w, h);
  }
  return c;
}

export function createHoleMap(host: HTMLElement, opt: HoleMapOptions): HoleMap {
  return new HolePlate(host, opt);
}
