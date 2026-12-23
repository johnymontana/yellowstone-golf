/**
 * The park map. Two drawings of the same ground lie on one another: a pencil survey sheet, and the painted map.
 * Colour shows only where the player has been. Rasters come from tools/maps/park.py, lines and names from
 * public/maps/park.json, so both stay sharp and can be chosen for the scale.
 */
import type { JournalEntry } from '../../graph/types.ts';
import { loadMapFonts } from './fonts.ts';
import { toSheet, type SheetFrame } from './geo.ts';
import { chooser, el, frame as mapFrame, Hover, json, picture, scaleBar, tool, trace } from './kit.ts';
import { beside, leads, reaches, stands } from './leads.ts';
import { Reveal, type Been } from './reveal.ts';
import { lengthOf, RoadNet, upTo } from './roads.ts';
import { Lettering, WATER, type Label, type Pt, type TypeStyle } from './type.ts';
import { calm, MapView, type Camera } from './view.ts';

export interface ParkHole {
  id: string;
  number: number;
  name: string;
  place: string;
  par: number;
  lon: number;
  lat: number;
}

export interface ParkMapOptions {
  holes: ParkHole[];
  onPick(holeId: string): void;
  /** A journal mark was chosen. */
  onEntry?: ((id: string) => void) | undefined;
  units?: 'yards' | 'metres' | undefined;
}

export interface ParkMap {
  /** Ids of holes and journal entries the player has been to: the sheet is in colour around them. */
  setExplored(ids: string[]): void;
  /** Ink the road from one hole to the next, `progress` 0-1 of the way. Null hides it. */
  setRoute(fromHole: string | null, toHole?: string | readonly string[] | null, progress?: number): void;
  setCurrent(hole: string | null): void;
  /** The holes that count now: the others step back. Null: all of them. */
  setPlayed(holes: readonly string[] | null): void;
  setJournal(entries: JournalEntry[]): void;
  resize(): void;
  destroy(): void;
}

/** public/maps/park.json, written by tools/maps/park.py. Points are sheet pixels. */
export interface ParkSheet {
  frame: SheetFrame;
  far: { x: number; y: number; w: number; h: number };
  /** Corners of the park. */
  extent: [number, number, number, number];
  paper: string;
  veil: string;
  roads: Record<'main' | 'minor' | 'unpaved', Pt[][]>;
  paths: Record<
    | 'outer'
    | 'trail'
    | 'river'
    | 'creek'
    | 'creekline'
    | 'boundary'
    | 'divide'
    | 'state'
    | 'falls'
    | 'park'
    | 'water',
    string
  >;
  thermal: Pt[];
  labels: SheetLabel[];
}

export interface SheetLabel {
  /** Class of name, level at which it appears, text ("/" breaks the line). */
  k: string;
  l: number;
  t: string;
  /** Middle of the words, the dot they belong to, or the line they run along. */
  p?: Pt;
  d?: Pt;
  s?: Pt[];
  ft?: number;
  /** Parts of one name. */
  g?: string;
}

/** Scale (CSS pixels to a sheet pixel) from which each level is set. */
const LEVELS = [0, 0, 0.105, 0.19, 0.34, 0.56, 0.85];
const INK = '#231f20';
const BLUE = '#006489';
const HOT = '#8f3a7e';
const GREEN = '#3f6f60';
const STYLES: Record<string, TypeStyle> = {
  park: { px: 17, weight: 700, color: GREEN, track: 0.3 },
  village: { px: 14, weight: 800, color: INK },
  town: { px: 12.5, weight: 700, color: INK },
  entrance: { px: 12, weight: 700, color: '#a83e2e' },
  bigwater: { px: 14, weight: 400, italic: true, color: BLUE, track: 0.12, ground: WATER },
  valley: { px: 12, weight: 700, italic: true, color: INK, track: 0.03, spread: 1.7 },
  basin: { px: 12, weight: 700, italic: true, color: HOT, spread: 1.4 },
  river: { px: 12, weight: 700, italic: true, color: BLUE, spread: 1.5 },
  watercurve: { px: 12.5, weight: 400, italic: true, color: BLUE, ground: WATER, spread: 1.5 },
  forest: { px: 13, weight: 400, color: '#56655c', track: 0.18, ground: 'rgba(233,238,234,.9)', spread: 1.8 },
  nps: { px: 13, weight: 700, color: GREEN, track: 0.1 },
  range: { px: 15, weight: 300, italic: true, color: '#333333', track: 0.1, spread: 2.6 },
  plateau: { px: 12.5, weight: 300, italic: true, color: '#2b2829', track: 0.13, spread: 1.9 },
  geyser: { px: 12, weight: 700, italic: true, color: HOT },
  falls: { px: 12, weight: 400, color: BLUE },
  poi: { px: 12, weight: 700, color: INK },
  peak: { px: 12, weight: 400, italic: true, color: INK, sub: { px: 12, color: INK } },
  pass: { px: 12, weight: 400, color: INK, sub: { px: 12, color: INK } },
  island: { px: 12, weight: 400, color: INK, ground: WATER },
  wild: {
    px: 12,
    weight: 300,
    italic: true,
    color: '#3a4a41',
    track: 0.06,
    ground: 'rgba(233,238,234,.9)',
    spread: 1.6,
  },
  lake: { px: 12, weight: 400, italic: true, color: BLUE },
  creek: { px: 12, weight: 400, italic: true, color: BLUE, spread: 1.35 },
  drive: { px: 12, weight: 400, color: INK, spread: 1.1 },
  state: { px: 12, weight: 400, color: '#4c4a4a', track: 0.2, spread: 1.6 },
  divide: { px: 12, weight: 600, color: '#7d5200', track: 0.05, spread: 1.4 },
  caldera: { px: 12, weight: 400, italic: true, color: '#4d463f', track: 0.05, spread: 1.6 },
};
const ORDER = Object.keys(STYLES);

/** Radius of the colour around a hole, a find, and the road travelled, in sheet pixels. */
const HOLE_R = 560;
const FIND_R = 260;
const ROAD_R = 270;
/** Part of the window drawn beyond each edge, so a pan has something to show. */
const SPARE = 0.16;

interface Mark {
  el: HTMLButtonElement;
  at: Pt;
  hole: ParkHole | null;
  /** Journal entries under this mark. */
  entries: JournalEntry[];
  x: number;
  y: number;
  on: boolean;
}

type Box = readonly [number, number, number, number];

/**
 * A view close to `cam` in which marks of radius `r` stand clear of the buttons, the scale bar and the edge: those
 * of `must` first of all, of the others as many as may be.
 */
export function clearView(
  { w, h }: { w: number; h: number },
  cam: Camera,
  must: readonly Pt[],
  others: readonly Pt[],
  r: number,
  blocks: readonly Box[],
  hold: (c: Camera) => Camera = (c) => c,
): Camera {
  let best = cam;
  let least = Infinity;
  for (const s of [1, 0.93, 0.86, 0.8, 0.74, 0.68])
    for (let i = -6; i <= 6; i++)
      for (let j = -6; j <= 6; j++) {
        const k = cam.k * s;
        const c = hold({ x: cam.x + (i * 15) / k, y: cam.y + (j * 15) / k, k });
        const bad = ([mx, my]: Pt): number => {
          const x = w / 2 + (mx - c.x) * c.k;
          const y = h / 2 + (my - c.y) * c.k;
          if (x < -r || y < -r || x > w + r || y > h + r) return 0.3;
          if (blocks.some((b) => x > b[0] - r && x < b[2] + r && y > b[1] - r && y < b[3] + r)) return 1;
          return x < r || y < r || x > w - r || y > h - r ? 0.4 : 0;
        };
        let cost = (1 - s) * 20 + Math.hypot(i, j) * 0.5;
        for (const p of must) cost += bad(p) * 1000;
        for (const p of others) cost += bad(p) * 12;
        if (cost < least) [least, best] = [cost, c];
      }
  return best;
}

class Park implements ParkMap {
  private readonly root: HTMLDivElement;
  private readonly marksEl = el('div', 'gm-marks');
  private readonly tip = el('div', 'gm-tip');
  private readonly view: MapView;
  private readonly type: Lettering;
  private readonly opt: ParkMapOptions;
  private sheet: ParkSheet | null = null;
  private lines: Record<string, Path2D> = {};
  private net: RoadNet | null = null;
  private reveal: Reveal | null = null;
  private pictures: Record<'survey' | 'park' | 'far', HTMLImageElement | null> = {
    survey: null,
    park: null,
    far: null,
  };
  private readonly tiles = new Map<string, HTMLImageElement | null>();
  /** Survey, painting, and the two together: the window and a little more, drawn at `drawn`. */
  private readonly layers = [0, 1, 2].map(() => document.createElement('canvas'));
  private drawn = { x: 0, y: 0, k: 0, dpr: 0 };
  /** The whole country at low resolution, under the layers while a gesture outruns them. */
  private readonly overview = document.createElement('canvas');
  private stale = true;
  private mixed = false;
  private bare = true;
  private readonly explored = new Set<string>();
  private exploredOnce = false;
  private journal: JournalEntry[] = [];
  private readonly holes: Mark[];
  /** Where the marks stand beside their places, in pixels, worked out for the scale `k`; `now` follows `to`. */
  private lead: { k: number; to: Pt[]; now: [number, number][]; pins: Pt[] } | null = null;
  private finds: Mark[] = [];
  private findsAt = 0;
  private route: { key: string; pts: Pt[]; progress: number } | null = null;
  private pendingRoute: [string, string | readonly string[], number] | null = null;
  private readonly foot: HTMLDivElement;
  private readonly full: HTMLButtonElement;
  private readonly zoomIn: HTMLButtonElement;
  private readonly zoomOut: HTMLButtonElement;
  private wantAll = 0;
  private last = 0;
  private readonly hover = new Hover<Mark>(() => this.tip.classList.remove('gm-on'));
  private closeList: (() => void) | null = null;
  private dead = false;
  private readonly box: [number, number, number, number] = [0, 0, 4096, 4096];
  /** Corners of the park, for the opening view. */
  private park: Pt[] = [
    [386, 327],
    [3716, 3758],
  ];

  constructor(host: HTMLElement, opt: ParkMapOptions) {
    this.opt = opt;
    this.root = mapFrame(host);
    this.marksEl.hidden = true;
    this.root.append(this.marksEl, this.tip);
    this.view = new MapView(
      this.root,
      'Map of Yellowstone. Arrow keys move it, plus and minus zoom, Tab goes from hole to hole.',
      {
        bounds: () => this.box,
        minZoom: () => this.minZoom(),
        maxZoom: () => 1.5,
        draw: (ctx, moving, dt) => this.draw(ctx, moving, dt),
        tap: () => this.closeList?.(),
        resized: (first) => {
          this.stale = true;
          this.type.scale = this.view.w > 900 ? 1.12 : 1;
          this.root.classList.toggle('gm-small', this.view.w < 560);
          this.root.classList.toggle('gm-tiny', this.view.w < 560 && this.view.h < 300);
          this.lead = null;
          this.type.reset();
          if (first) this.home(0);
        },
      },
    );
    this.type = new Lettering(this.view);
    this.type.tone = (x, y) => (this.reveal?.at(x, y) ? 'ink' : 'pencil');
    this.type.obstacles = () => this.obstacles();
    this.type.over = (x, y) => {
      const m = this.holes.find((q) => q.on && Math.abs(q.x - x) < 24 && Math.abs(q.y - y) < 24);
      if (!m) return null;
      const r = this.markR();
      // A journal mark hangs beside its hole: a name set on that side starts beyond both.
      const f = this.finds.find((q) => q.on && q.el.dataset['by'] === m.hole!.id) ?? m;
      return [
        Math.min(m.x - r, f.x - 10),
        Math.min(m.y - r, f.y - 10),
        Math.max(m.x + r, f.x + 10),
        Math.max(m.y + r, f.y + 10),
      ];
    };

    const side = el('div', 'gm-side');
    this.zoomIn = tool('in', 'Zoom in', () => this.view.zoomBy(1.7));
    this.zoomOut = tool('out', 'Zoom out', () => this.view.zoomBy(1 / 1.7));
    side.append(
      this.zoomIn,
      this.zoomOut,
      tool('whole', 'Whole park', () => this.home()),
    );
    this.foot = el('div', 'gm-foot');
    this.full = el('button', '', 'Show all in colour');
    this.full.type = 'button';
    this.full.addEventListener('click', () => {
      this.wantAll = this.wantAll ? 0 : 1;
      this.full.textContent = this.wantAll ? 'Show where I have been' : 'Show all in colour';
      if (this.wantAll) this.box.splice(0, 4, ...this.wide());
      else this.box.splice(0, 4, 0, 0, 4096, 4096);
      this.stale = true;
      this.view.settle();
    });
    this.foot.append(this.full);

    this.holes = [...opt.holes]
      .sort((a, b) => a.number - b.number)
      .map((h) => {
        const b = el('button', 'gm-mark gm-hole');
        b.type = 'button';
        b.setAttribute('aria-label', `Hole ${h.number}, ${h.name}, par ${h.par}. ${h.place}`);
        const dot = el('span', 'gm-dot');
        dot.append(el('b', '', `${h.number}`));
        b.append(dot);
        const m: Mark = { el: b, at: [0, 0], hole: h, entries: [], x: 0, y: 0, on: true };
        b.addEventListener('click', () => opt.onPick(h.id));
        this.hoverable(m);
        this.marksEl.append(b);
        return m;
      });
    this.root.append(side, this.foot);
    void this.load();
  }

  private hoverable(m: Mark): void {
    const on = () => {
      this.hover.enter(m);
      this.showTip();
    };
    const off = () => this.hover.leave(m);
    m.el.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && on());
    m.el.addEventListener('pointerleave', off);
    m.el.addEventListener('focus', () => {
      if (!m.el.matches(':focus-visible')) return;
      // A mark reached with Tab may lie outside the window.
      const { w, h } = this.view;
      if (m.x < 40 || m.y < 40 || m.x > w - 60 || m.y > h - 60)
        this.view.flyTo({ x: m.at[0], y: m.at[1] }, 0.4);
      on();
    });
    m.el.addEventListener('blur', off);
  }

  private async load(): Promise<void> {
    const [sheet] = await Promise.all([json<ParkSheet>('maps/park.json'), loadMapFonts()]);
    if (this.dead) return;
    this.sheet = sheet;
    for (const [k, d] of Object.entries(sheet.paths)) this.lines[k] = new Path2D(d);
    for (const [k, l] of Object.entries(sheet.roads)) {
      const p = new Path2D();
      for (const q of l) trace(p, q);
      this.lines[k] = p;
    }
    this.reveal = new Reveal(sheet.far);
    for (const m of this.holes) m.at = toSheet(sheet.frame, m.hole!.lon, m.hole!.lat);
    const [x0, y0, x1, y1] = sheet.extent;
    this.park = [
      [x0, y0],
      [x1, y1],
    ];
    this.root.style.background = sheet.paper;
    this.type.set(this.labels(sheet));
    this.findsAt = 0;
    this.soak(false);
    if (this.view.w) this.home(0);
    if (this.pendingRoute) this.setRoute(...this.pendingRoute);
    // The survey first: it is what an unexplored park looks like. Each picture shows as soon as it is there.
    const put = async (k: 'survey' | 'park' | 'far', path: string) => {
      const i = await picture(path);
      if (this.dead) return;
      this.pictures[k] = i;
      this.overview.width = 0;
      this.stale = true;
      this.view.invalidate();
    };
    await put('survey', 'maps/survey-2048.webp');
    await Promise.all([put('park', 'maps/park-2048.webp'), put('far', 'maps/park-far.webp')]);
  }

  private labels(s: ParkSheet): Label[] {
    const seen = new Map<string, number>();
    const out = s.labels.map((q, i): Label => {
      const style = STYLES[q.k]!;
      const n = seen.get(q.k + q.t) ?? 0;
      seen.set(q.k + q.t, n + 1);
      const text = q.t.split('/');
      const l: Label = {
        id: `${q.k}:${q.t}:${n}`,
        text: q.s ? [text.join(' ')] : text,
        style,
        // The lake is what the eye looks for first.
        rank: q.t === 'YELLOWSTONE/LAKE' ? 500 : q.l * 1000 + ORDER.indexOf(q.k) * 20 + i / 1000,
        from: LEVELS[q.l]!,
      };
      if (q.ft && (q.k === 'peak' || q.k === 'pass'))
        l.sub =
          this.opt.units === 'metres'
            ? `${Math.round(q.ft * 0.3048)} m`
            : `${q.ft.toLocaleString('en-US')} ft`;
      if (q.s) l.line = q.s;
      else if (q.d && q.p) {
        l.dot = q.d;
        l.gap = q.k === 'village' ? 8 : 6;
        const dx = q.p[0] - q.d[0];
        const dy = q.p[1] - q.d[1];
        l.side = Math.abs(dx) * 0.4 > Math.abs(dy) ? (dx > 0 ? 'r' : 'l') : dy > 0 ? 'b' : 't';
      } else l.at = q.p!;
      // On a phone a marker on the shore may stand in the way: the lake has room to spare.
      if (q.t === 'YELLOWSTONE/LAKE' && q.p)
        l.or = [
          [100, 0],
          [60, -90],
          [170, 60],
        ].map(([x, y]): Pt => [q.p![0] + x!, q.p![1] + y!]);
      if (q.g) l.group = q.g;
      if (q.k === 'park') l.from = 0.24;
      return l;
    });
    // Spread over the park its title needs room. Without that it stands together, where there is a quiet place.
    out.push({
      id: 'park:title',
      text: ['YELLOWSTONE', 'NATIONAL PARK'],
      style: { ...STYLES['park']!, px: 14, track: 0.14 },
      rank: 900,
      at: [2300, 3420],
      or: [
        [1320, 1480],
        [2780, 1860],
        [1250, 3500],
      ],
      from: 0,
      to: 0.24,
    });
    return out;
  }

  /** Room the opening view leaves around the park, and the smallest scale. */
  private pad(): [number, number, number, number] {
    return this.view.w > 700 ? [16, 60, 22, 16] : [12, 8, 60, 8];
  }

  private home(dur = 0.8): void {
    this.view.flyTo(this.clear(this.view.fit(this.park, this.pad())), dur);
  }

  private clear(cam: Camera, stops: readonly Pt[] = []): Camera {
    if (!this.sheet) return cam;
    // Not the places: a mark that stands beside its own is what has to be seen.
    const at = stands(
      this.holes.map((m) => m.at),
      cam.k,
      this.markR(),
      this.gap(),
    );
    const must = at.filter((_, i) => stops.includes(this.holes[i]!.at));
    const rest = at.filter((_, i) => !stops.includes(this.holes[i]!.at));
    return clearView(this.view, cam, must, rest, this.markR() + 4, this.furniture(), (c) =>
      this.view.clampTo(c),
    );
  }

  /** What lies fixed over the map: the buttons, the switch, the scale bar with its arrow. */
  private furniture(): [number, number, number, number][] {
    const { w, h } = this.view;
    return [
      [w - 58, 8, w, 146],
      [w - this.foot.offsetWidth - 12, h - 54, w, h],
      [0, h - 46, this.barRoom() + 100, h],
    ];
  }

  private minZoom(): number {
    const { w, h } = this.view;
    return w ? Math.min(w / 3900, h / 4000) : 0.05;
  }

  private wide(): [number, number, number, number] {
    const f = this.sheet?.far;
    return f ? [f.x, f.y, f.x + f.w, f.y + f.h] : [0, 0, 4096, 4096];
  }

  private obstacles(): [number, number, number, number][] {
    const { w, h } = this.view;
    const out = this.furniture();
    // Names keep off the road being travelled.
    for (const [x, y] of this.route?.pts ?? []) {
      const [u, v] = this.view.px(x, y);
      if (u > 0 && v > 0 && u < w && v < h) out.push([u - 3, v - 3, u + 3, v + 3]);
    }
    for (const m of [...this.holes, ...this.finds]) {
      if (!m.on) continue;
      const r = m.hole ? this.markR() : 10;
      out.push([m.x - r, m.y - r, m.x + r, m.y + r]);
      if (!m.hole) continue;
      const [x, y] = this.view.px(m.at[0], m.at[1]);
      for (const t of [0, 0.35]) {
        const [u, v] = [x + (m.x - x) * t, y + (m.y - y) * t];
        if (Math.hypot(m.x - x, m.y - y) > r) out.push([u - 4, v - 4, u + 4, v + 4]);
      }
    }
    return out;
  }

  // ------------------------------------------------------------------ what the game tells us
  setExplored(ids: string[]): void {
    this.explored.clear();
    for (const i of ids) this.explored.add(i);
    for (const m of this.holes) m.el.classList.toggle('gm-seen', this.explored.has(m.hole!.id));
    this.soak(this.exploredOnce);
    this.exploredOnce = true;
  }

  setCurrent(hole: string | null): void {
    for (const m of this.holes) {
      const now = m.hole!.id === hole;
      m.el.classList.toggle('gm-now', now);
      if (now) m.el.setAttribute('aria-current', 'location');
      else m.el.removeAttribute('aria-current');
    }
  }

  setPlayed(holes: readonly string[] | null): void {
    for (const m of this.holes)
      m.el.classList.toggle('gm-out', holes !== null && !holes.includes(m.hole!.id));
  }

  setJournal(entries: JournalEntry[]): void {
    this.journal = entries;
    this.findsAt = 0;
    this.soak(this.exploredOnce);
    this.view.invalidate();
  }

  setRoute(from: string | null, to: string | readonly string[] | null = null, progress = 0): void {
    if (!from || !to) {
      this.route = this.pendingRoute = null;
      this.type.touch();
      return;
    }
    if (!this.sheet) {
      this.pendingRoute = [from, to, progress];
      return;
    }
    const key = `${from}>${to}`;
    if (this.route?.key !== key) {
      const stops = [from, ...(typeof to === 'string' ? [to] : to)]
        .map((id) => this.holes.find((m) => m.hole!.id === id)?.at)
        .filter((p) => p !== undefined);
      if (stops.length < 2) return;
      this.route = { key, pts: stops.slice(1).flatMap((b, i) => this.byRoad(stops[i]!, b)), progress };
      const [t, r, d, l] = this.pad();
      this.view.flyTo(
        this.clear(this.view.fit(this.route.pts, [t + 40, r + 40, d + 40, l + 40], 0.5), stops),
        this.pendingRoute ? 0 : 0.9,
      );
    }
    this.route!.progress = Math.min(1, Math.max(0, progress));
    this.type.touch();
  }

  private byRoad(a: Pt, b: Pt): Pt[] {
    const { roads } = this.sheet!;
    // Side roads count for more, so the way keeps to the Grand Loop where it can.
    this.net ??= new RoadNet(
      [...roads.main, ...roads.minor, ...roads.unpaved],
      [...roads.main.map(() => 1), ...roads.minor.map(() => 1.3), ...roads.unpaved.map(() => 2.5)],
    );
    const p = this.net.route(a, b);
    // Neighbours a short walk apart: nobody drives round to the other side of the river.
    const direct = lengthOf([a, b]);
    return p.length && (direct > 60 || lengthOf(p) < direct * 1.6) ? p : [a, b];
  }

  /** Work out where the sheet is in colour. */
  private soak(animate: boolean): void {
    if (!this.reveal || !this.sheet) return;
    const been: Been[] = [];
    const seen = this.holes.filter((m) => this.explored.has(m.hole!.id));
    for (const m of seen) been.push({ at: m.at, radius: HOLE_R });
    // Between two holes in a row that were both visited lies a road the player has driven.
    seen.forEach((m, i) => {
      const next = seen[i + 1];
      if (!next || next.hole!.number !== m.hole!.number + 1) return;
      const p = this.byRoad(m.at, next.at);
      const n = Math.ceil(lengthOf(p) / 90);
      for (let j = 1; j < n; j++) been.push({ at: upTo(p, j / n).at(-1)!, radius: ROAD_R });
    });
    for (const e of this.journal)
      if (e.lonlat && e.state === 'found' && this.explored.has(e.id))
        been.push({ at: toSheet(this.sheet.frame, ...e.lonlat), radius: FIND_R });
    this.bare = !been.length;
    this.reveal.set(been, animate);
    this.mixed = false;
    this.type.touch();
  }

  // ------------------------------------------------------------------ drawing
  private vectors(ctx: CanvasRenderingContext2D, k: number, pencil: boolean): void {
    const { lines } = this;
    // Lines widen slowly as the map grows, from their printed width on the whole-park view.
    const pt = (Math.max(k, 0.07) / 0.1) ** 0.32 / k;
    const stroke = (p: string, colour: string, width: number, alpha = 1, dash: number[] = []) => {
      ctx.strokeStyle = colour;
      ctx.lineWidth = width * pt;
      ctx.globalAlpha = alpha;
      ctx.setLineDash(dash.map((d) => d * pt));
      ctx.stroke(lines[p]!);
    };
    ctx.lineJoin = 'round';
    ctx.lineCap = 'butt';
    if (pencil) {
      const g = '#5a5046';
      const w = '#55656f';
      stroke('water', w, 0.55, 0.9);
      stroke('creekline', w, 0.45, 0.65);
      stroke('creek', w, 0.4, 0.7);
      stroke('river', w, 0.9, 0.85);
      stroke('falls', w, 1.1);
      stroke('divide', g, 0.7, 0.75, [7, 3, 1.4, 3]);
      stroke('state', g, 0.5, 0.45, [9, 2, 1, 2]);
      stroke('boundary', g, 1, 0.8, [6, 2.6]);
      stroke('trail', g, 0.6, 0.6, [2, 2]);
      stroke('unpaved', g, 0.8, 0.75, [3, 2]);
      stroke('minor', g, 0.8, 0.85);
      // The road as surveyors draw one: two fine lines.
      for (const p of ['outer', 'main']) {
        stroke(p, '#4a433b', 2.5, p === 'main' ? 1 : 0.6);
        stroke(p, '#f1e9da', 1.3);
      }
    } else {
      const w = '#48b1dc';
      ctx.globalAlpha = 1;
      ctx.fillStyle = w;
      ctx.fill(lines['creek']!, 'evenodd');
      stroke('creekline', w, 0.5, 0.9);
      stroke('creek', w, 0.35);
      stroke('river', w, 1.15);
      stroke('water', w, 0.5);
      stroke('falls', '#0096cc', 1.3);
      stroke('state', '#666666', 0.5, 0.8, [15, 2, 1, 2]);
      stroke('boundary', '#7fb893', 0.8);
      stroke('divide', '#e29617', 0.95);
      stroke('trail', '#5f6e44', 0.6, 0.9, [2.4, 1.6]);
      stroke('unpaved', '#231f20', 1.5);
      stroke('unpaved', '#ffffff', 0.85);
      stroke('minor', '#231f20', 0.95);
      stroke('outer', '#a83e2e', 1.2, 0.75);
      stroke('main', '#a83e2e', 1.6);
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    const r = 1.9 * pt;
    ctx.fillStyle = pencil ? '#5a5046' : '#b3559f';
    ctx.beginPath();
    for (const [x, y] of this.sheet!.thermal) {
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, 7);
    }
    ctx.fill();
    // Peaks: a small triangle on the spot height.
    if (k > 0.17) {
      ctx.beginPath();
      const q = 2.2 * pt;
      for (const l of this.sheet!.labels) {
        if (l.k !== 'peak' || !l.d || LEVELS[l.l]! > k) continue;
        ctx.moveTo(l.d[0], l.d[1] - q);
        ctx.lineTo(l.d[0] + q, l.d[1] + q * 0.8);
        ctx.lineTo(l.d[0] - q, l.d[1] + q * 0.8);
      }
      ctx.fillStyle = pencil ? '#5a5046' : '#4a4642';
      ctx.fill();
    }
    // Villages in black; towns outside the park in yellow with a black ring.
    for (const kind of ['village', 'town']) {
      ctx.beginPath();
      const s = (kind === 'village' ? 2.3 : 1.9) * pt;
      for (const l of this.sheet!.labels) {
        if (l.k !== kind || !l.d || LEVELS[l.l]! > k) continue;
        ctx.moveTo(l.d[0] + s, l.d[1]);
        ctx.arc(l.d[0], l.d[1], s, 0, 7);
      }
      ctx.fillStyle = pencil ? '#544b41' : kind === 'town' ? '#ffd300' : '#231f20';
      ctx.fill();
      if (pencil || kind === 'village') continue;
      ctx.strokeStyle = '#231f20';
      ctx.lineWidth = 0.7 * pt;
      ctx.stroke();
    }
  }

  private ground(
    ctx: CanvasRenderingContext2D,
    k: number,
    dpr: number,
    pencil: boolean,
    rect: [number, number, number, number],
  ): void {
    const s = this.sheet!;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = pencil ? s.paper : s.veil;
    ctx.fillRect(rect[0], rect[1], rect[2] - rect[0], rect[3] - rect[1]);
    if (!pencil && this.pictures.far) ctx.drawImage(this.pictures.far, s.far.x, s.far.y, s.far.w, s.far.h);
    const base = this.pictures[pencil ? 'survey' : 'park'];
    if (!base) return;
    ctx.drawImage(base, 0, 0, 4096, 4096);
    if (k * dpr < 0.62) return;
    const name = pencil ? 'survey' : 'park';
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const x = c * 1024;
        const y = r * 1024;
        if (x > rect[2] || y > rect[3] || x + 1024 < rect[0] || y + 1024 < rect[1]) continue;
        const key = `maps/${name}-4096-${r}${c}.webp`;
        const t = this.tiles.get(key);
        // A hair over the edge hides the seam between two tiles.
        if (t) ctx.drawImage(t, x, y, 1024 + 0.6 / k, 1024 + 0.6 / k);
        else if (t === undefined) {
          this.tiles.set(key, null);
          void picture(key).then((i) => {
            if (!i || this.dead) return;
            this.tiles.set(key, i);
            this.stale = true;
            this.view.invalidate();
          });
        }
      }
    }
  }

  private render(): void {
    const { view, layers } = this;
    const { cam, dpr } = view;
    const w = Math.ceil(view.w * (1 + 2 * SPARE) * dpr);
    const h = Math.ceil(view.h * (1 + 2 * SPARE) * dpr);
    const k = cam.k;
    const all = this.reveal!.all;
    const hw = w / 2 / k / dpr;
    const hh = h / 2 / k / dpr;
    const rect: [number, number, number, number] = [cam.x - hw, cam.y - hh, cam.x + hw, cam.y + hh];
    layers.forEach((c, i) => {
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      if (i === 2 || (i === 0 && all >= 1) || (i === 1 && this.bare && !all && !this.wantAll)) return;
      const ctx = c.getContext('2d')!;
      ctx.setTransform(k * dpr, 0, 0, k * dpr, w / 2 - cam.x * k * dpr, h / 2 - cam.y * k * dpr);
      this.ground(ctx, k, dpr, i === 0, rect);
      this.vectors(ctx, k, i === 0);
    });
    this.drawn = { x: cam.x, y: cam.y, k, dpr };
    this.stale = false;
    this.mixed = false;
  }

  /** Lay the painting over the survey through the wash. */
  private mix(): void {
    const [survey, painted, out] = this.layers as [HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement];
    const r = this.reveal!;
    const ctx = out.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'copy';
    if (r.all >= 1) ctx.drawImage(painted, 0, 0);
    else if (this.bare && !r.all) ctx.drawImage(survey, 0, 0);
    else {
      const { x, y, k, dpr } = this.drawn;
      const s = this.sheet!.far;
      // The mask, then the painting where the mask is, then the survey behind it.
      ctx.setTransform(k * dpr, 0, 0, k * dpr, out.width / 2 - x * k * dpr, out.height / 2 - y * k * dpr);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(r.canvas, s.x, s.y, s.w, s.h);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-in';
      ctx.drawImage(painted, 0, 0);
      ctx.globalCompositeOperation = 'destination-over';
      ctx.drawImage(survey, 0, 0);
    }
    ctx.globalCompositeOperation = 'source-over';
    this.mixed = true;
  }

  private drawOverview(): void {
    const c = this.overview;
    const s = this.sheet!.far;
    c.width = 1100;
    c.height = Math.round((1100 * s.h) / s.w);
    const k = c.width / s.w;
    const r = this.reveal!;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(r.canvas, 0, 0, c.width, c.height);
    ctx.globalCompositeOperation = 'source-in';
    const at = () => ctx.setTransform(k, 0, 0, k, -s.x * k, -s.y * k);
    if (this.pictures.far) ctx.drawImage(this.pictures.far, 0, 0, c.width, c.height);
    ctx.globalCompositeOperation = 'source-atop';
    at();
    if (this.pictures.park) ctx.drawImage(this.pictures.park, 0, 0, 4096, 4096);
    ctx.globalCompositeOperation = 'destination-over';
    if (this.pictures.survey) ctx.drawImage(this.pictures.survey, 0, 0, 4096, 4096);
    ctx.fillStyle = this.sheet!.paper;
    ctx.fillRect(s.x, s.y, s.w, s.h);
  }

  private draw(ctx: CanvasRenderingContext2D, moving: boolean, dt: number): void {
    const { view, sheet, reveal } = this;
    const { cam, dpr, w, h } = view;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = sheet?.paper ?? '#f1e9da';
    ctx.fillRect(0, 0, view.canvas.width, view.canvas.height);
    if (!sheet || !reveal || !this.pictures.survey) return;
    if (reveal.all !== this.wantAll) {
      reveal.all = this.wantAll ? Math.min(1, reveal.all + dt / 0.7) : Math.max(0, reveal.all - dt / 0.7);
      this.mixed = false;
      this.type.touch();
      if (reveal.all === this.wantAll) this.overview.width = 0;
      view.keep(0);
    }
    // The wash keeps its pace on a slow machine: real time, not the capped step of the camera.
    const now = performance.now();
    if (reveal.update(Math.min(0.4, (now - this.last) / 1000))) {
      this.mixed = false;
      this.overview.width = 0;
      this.type.touch();
      view.keep(0);
    }
    this.last = now;
    const d = this.drawn;
    const slip = Math.max(Math.abs(cam.x - d.x) / w, Math.abs(cam.y - d.y) / h) * cam.k;
    const zoom = d.k ? Math.abs(Math.log(cam.k / d.k)) : 9;
    const still = !moving && (slip > 0 || zoom > 0);
    if (this.stale || d.dpr !== dpr || still || slip > SPARE * 0.92 || zoom > 0.5) this.render();
    if (!this.mixed) this.mix();
    const f = this.drawn;
    if (moving) {
      if (this.overview.width < 1100) this.drawOverview();
      view.toWorld(ctx);
      ctx.drawImage(this.overview, sheet.far.x, sheet.far.y, sheet.far.w, sheet.far.h);
    }
    const out = this.layers[2]!;
    const q = cam.k / f.k;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingQuality = 'medium';
    // At rest the layer lands on whole pixels and stays as sharp as it was drawn.
    const x = (w / 2 + (f.x - cam.x) * cam.k) * dpr - (out.width * q) / 2;
    const y = (h / 2 + (f.y - cam.y) * cam.k) * dpr - (out.height * q) / 2;
    if (q === 1) ctx.drawImage(out, Math.round(x), Math.round(y));
    else ctx.drawImage(out, x, y, out.width * q, out.height * q);
    this.drawRoute(ctx);
    this.place(dt);
    this.drawLeads(ctx);
    // Not before they have a place: all in one corner they would lie under the pointer there.
    this.marksEl.hidden = false;
    this.type.draw(ctx, dt);
    this.drawBar(ctx);
    this.zoomIn.disabled = cam.k >= 1.499;
    this.zoomOut.disabled = cam.k <= this.minZoom() * 1.002;
  }

  private drawRoute(ctx: CanvasRenderingContext2D): void {
    const r = this.route;
    if (!r) return;
    const k = this.view.cam.k;
    this.view.toWorld(ctx);
    ctx.lineCap = ctx.lineJoin = 'round';
    const line = (p: readonly Pt[], colour: string, width: number, dash: number[] = []) => {
      ctx.beginPath();
      trace(ctx, p);
      ctx.strokeStyle = colour;
      ctx.lineWidth = width / k;
      ctx.setLineDash(dash.map((d) => d / k));
      ctx.stroke();
    };
    line(r.pts, 'rgba(255,253,246,.85)', 7);
    line(r.pts, '#231f20', 2.2, [0.1, 5.5]);
    const done = upTo(r.pts, r.progress);
    if (done.length > 1) line(done, '#231f20', 4);
    ctx.setLineDash([]);
    if (r.progress > 0 && r.progress < 1) {
      const [x, y] = done.at(-1)!;
      ctx.beginPath();
      ctx.arc(x, y, 6 / k, 0, 7);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 3 / k;
      ctx.stroke();
    }
  }

  private markR(): number {
    return this.root.classList.contains('gm-tiny') ? 11 : this.view.w < 560 ? 13 : 15;
  }

  /** Least distance between two marks: a finger has to find the one it means. */
  private gap(): number {
    return this.markR() * 2 + (this.root.classList.contains('gm-tiny') ? 4 : 8);
  }

  /** From each mark that stands aside a thin line to its true place. */
  private drawLeads(ctx: CanvasRenderingContext2D): void {
    this.view.toScreen(ctx);
    const aside = this.holes.flatMap((m) => {
      if (!m.on) return [];
      const [x, y] = this.view.px(m.at[0], m.at[1]);
      return Math.hypot(m.x - x, m.y - y) > 3 ? [{ m, x, y }] : [];
    });
    ctx.lineCap = 'round';
    for (const [colour, width] of [
      ['rgba(255,253,246,.85)', 3.6],
      ['#1a1817', 1.2],
    ] as const) {
      ctx.beginPath();
      for (const { m, x, y } of aside) {
        ctx.moveTo(x, y);
        ctx.lineTo(m.x, m.y);
      }
      ctx.strokeStyle = colour;
      ctx.lineWidth = width;
      ctx.stroke();
      ctx.beginPath();
      for (const { x, y } of aside) {
        ctx.moveTo(x, y);
        ctx.arc(x, y, width < 2 ? 2 : 3.4, 0, 7);
      }
      ctx.fillStyle = colour;
      ctx.fill();
    }
  }

  private barRoom(): number {
    return this.view.w > 700 ? 150 : 84;
  }

  private drawBar(ctx: CanvasRenderingContext2D): void {
    const { view } = this;
    const f = this.sheet!.frame;
    const x = 22;
    const y = view.h - 25;
    view.toScreen(ctx);
    // Soft ground, as under the names.
    const [mx, my] = view.world(x + 60, y);
    const ground = this.reveal!.at(mx, my) ? '233,238,234' : '241,233,218';
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (let i = 0; i <= 6; i++) g.addColorStop(i / 6, `rgba(${ground},${0.94 * (1 - (i / 6) ** 3)})`);
    ctx.save();
    ctx.translate(x + this.barRoom() / 2 + 34, y);
    ctx.scale(this.barRoom() / 2 + 92, 44);
    ctx.fillStyle = g;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
    scaleBar(
      ctx,
      x,
      y,
      this.barRoom(),
      (f.px * f.ground) / view.cam.k,
      { name: 'km', size: 1000 },
      { name: 'mi', size: 1609.344 },
      0,
      INK,
    );
  }

  // ------------------------------------------------------------------ marks
  /** Move the marks to where the map is, and gather those that would lie on one another. */
  private place(dt: number): void {
    const { view } = this;
    if (Math.abs(Math.log(view.cam.k / (this.findsAt || 1e-9))) > 0.12) this.gather();
    const lead = this.leads(dt);
    this.holes.forEach((m, i) => {
      const [x, y] = view.px(m.at[0], m.at[1]);
      m.x = x + lead.now[i]![0];
      m.y = y + lead.now[i]![1];
    });
    for (const m of [...this.holes, ...this.finds]) {
      const i = this.holes.findIndex((q) => q.hole!.id === m.el.dataset['by']);
      const by = m.hole ? null : this.holes[i];
      const [x, y] = by
        ? [by.x + lead.pins[i]![0], by.y + lead.pins[i]![1]]
        : m.hole
          ? [m.x, m.y]
          : view.px(m.at[0], m.at[1]);
      m.x = x;
      m.y = y;
      m.on = x > -30 && y > -30 && x < view.w + 30 && y < view.h + 30;
      m.el.classList.toggle('gm-off', !m.on);
      // One that is out of sight waits at the edge, so Tab still finds it and nothing scrolls.
      const at = m.on
        ? [m.x, m.y]
        : [Math.min(view.w - 24, Math.max(24, m.x)), Math.min(view.h - 24, Math.max(24, m.y))];
      m.el.style.transform = `translate(${at[0]!.toFixed(1)}px,${at[1]!.toFixed(1)}px)`;
    }
    if (this.hover.on) this.showTip();
  }

  /** Where the marks stand beside their places. They walk there when the scale has changed. */
  private leads(dt: number): { now: readonly Pt[]; pins: Pt[] } {
    const { k } = this.view.cam;
    let l = this.lead;
    if (!l || Math.abs(Math.log(k / l.k)) > 0.1) {
      const at = this.holes.map((m): Pt => [m.at[0] * k, m.at[1] * k]);
      const to = leads(at, this.markR(), this.gap());
      const p = at.map((a, i): Pt => [a[0] + to[i]![0], a[1] + to[i]![1]]);
      const pins = p.map((_, i) => beside(i, p, at, this.markR() + 8));
      l = this.lead = { k, to, now: l?.now ?? to.map((o) => [o[0], o[1]]), pins };
      reaches(p, 44).forEach((w, i) => {
        const e = this.holes[i]!.el.style;
        e.width = e.height = `${w.toFixed(1)}px`;
        e.left = e.top = `${(-w / 2).toFixed(1)}px`;
      });
      this.type.touch();
    }
    const u = calm() ? 1 : Math.min(1, dt * 12);
    let far = 0;
    l.now.forEach((o, i) => {
      const t = l.to[i]!;
      far = Math.max(far, Math.abs(t[0] - o[0]), Math.abs(t[1] - o[1]));
      o[0] += (t[0] - o[0]) * u;
      o[1] += (t[1] - o[1]) * u;
    });
    if (far > 0.2) this.view.keep(0);
    else l.now.forEach((o, i) => ([o[0], o[1]] = l.to[i]!));
    return l;
  }

  private gather(): void {
    const { sheet, view } = this;
    if (!sheet) return;
    this.findsAt = view.cam.k;
    const near = 24 / view.cam.k;
    const groups: { at: Pt; by: Mark | null; entries: JournalEntry[] }[] = [];
    for (const e of this.journal) {
      if (!e.lonlat) continue;
      const p = toSheet(sheet.frame, ...e.lonlat);
      const hole = this.holes.find((m) => Math.hypot(m.at[0] - p[0], m.at[1] - p[1]) < near);
      const g = groups.find((q) =>
        hole ? q.by === hole : !q.by && Math.hypot(q.at[0] - p[0], q.at[1] - p[1]) < near,
      );
      if (g) g.entries.push(e);
      else groups.push({ at: hole ? hole.at : p, by: hole ?? null, entries: [e] });
    }
    const focused = this.finds.find((m) => m.el === document.activeElement)?.entries[0]?.id;
    for (const m of this.finds) m.el.remove();
    // On the whole-park view of a phone the holes stand close: what is still to be found waits for more room.
    const shown = groups.filter(
      (g) => !g.by || this.findsAt > 0.17 || g.entries.some((e) => e.state === 'found'),
    );
    this.finds = shown.map(({ at, by, entries }) => {
      const found = entries.filter((e) => e.state === 'found');
      const b = el('button', `gm-mark gm-entry${found.length ? '' : ' gm-clue'}`);
      b.type = 'button';
      if (by) b.dataset['by'] = by.hole!.id;
      const one = entries.length === 1 ? entries[0]! : null;
      const what = one
        ? one.state === 'found'
          ? one.name
          : 'Not found yet'
        : `${found.length} found${entries.length > found.length ? `, ${entries.length - found.length} still to find` : ''}`;
      b.setAttribute('aria-label', `Field journal: ${what}`);
      b.append(
        el(
          'span',
          `gm-pin${entries.length > 1 && found.length ? ' gm-many' : ''}`,
          found.length ? (entries.length > 1 ? `${found.length}` : '') : '?',
        ),
      );
      const m: Mark = { el: b, at, hole: null, entries, x: 0, y: 0, on: true };
      b.addEventListener('click', () => this.open(m));
      this.hoverable(m);
      this.marksEl.append(b);
      if (focused && entries.some((e) => e.id === focused)) b.focus({ preventScroll: true });
      return m;
    });
    this.hover.keep([...this.holes, ...this.finds]);
    this.type.touch();
  }

  private open(m: Mark): void {
    this.closeList?.();
    const act = this.opt.onEntry;
    if (!act) return;
    if (m.entries.length === 1) {
      act(m.entries[0]!.id);
      return;
    }
    const items = [...m.entries]
      .sort((a, b) => (a.state === b.state ? a.name.localeCompare(b.name) : a.state === 'found' ? -1 : 1))
      .map((e) => ({
        text: e.state === 'found' ? e.name : 'Not found yet',
        ...(e.state === 'clue' && e.clue ? { note: e.clue } : {}),
        act: () => act(e.id),
      }));
    const by = this.holes.find((h) => h.hole!.id === m.el.dataset['by']);
    this.closeList = chooser(
      this.root,
      [m.x, m.y],
      by ? by.hole!.place : 'Field journal',
      items,
      m.el,
      () => (this.closeList = null),
    );
  }

  private showTip(): void {
    const m = this.hover.on;
    if (!m || this.closeList) return;
    const { tip } = this;
    const key = m.el.getAttribute('aria-label')!;
    if (tip.dataset['key'] !== key) {
      tip.dataset['key'] = key;
      tip.replaceChildren();
      if (m.hole) tip.append(el('strong', '', m.hole.name), `${m.hole.place}, par ${m.hole.par}`);
      else tip.append(key.replace('Field journal: ', ''));
    }
    const w = tip.offsetWidth;
    const r = m.hole ? 22 : 16;
    const x = m.x + r + w > this.view.w - 8 ? m.x - r - w : m.x + r;
    tip.style.transform = `translate(${Math.round(Math.max(8, x))}px,${Math.round(m.y - tip.offsetHeight / 2)}px)`;
    tip.classList.add('gm-on');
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
    this.closeList?.();
    this.view.destroy();
    for (const c of [...this.layers, this.overview]) c.width = c.height = 0;
    this.tiles.clear();
    this.pictures = { survey: null, park: null, far: null };
    this.root.remove();
  }
}

export function createParkMap(host: HTMLElement, opt: ParkMapOptions): ParkMap {
  return new Park(host, opt);
}
