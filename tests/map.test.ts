import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import type { HoleJson, XZ } from '../src/course/types.ts';
import { toSheet } from '../src/ui/map/geo.ts';
import {
  atEdge,
  famous,
  holeReach,
  insetBox,
  insetCorner,
  leastZoom,
  wholeHole,
  type Plate,
  type Rect,
} from '../src/ui/map/hole.ts';
import { Hover, round125 } from '../src/ui/map/kit.ts';
import { cross, leads, reaches, stands } from '../src/ui/map/leads.ts';
import { clearView, type ParkSheet } from '../src/ui/map/park.ts';
import { lengthOf, RoadNet, upTo } from '../src/ui/map/roads.ts';
import { Lettering, type Label, type Pt, type TypeStyle } from '../src/ui/map/type.ts';
import { MapView, type Camera, type ViewHooks } from '../src/ui/map/view.ts';

const read = <T>(p: string) => JSON.parse(readFileSync(p, 'utf8')) as T;
const sheet = read<ParkSheet>('public/maps/park.json');
const dirs = readdirSync('public/holes', { withFileTypes: true }).filter(
  (d) => d.isDirectory() && existsSync(`public/holes/${d.name}/map.json`),
);

describe('park sheet', () => {
  // Surveyed places, longitude and latitude, against the dots of the official map after our fit.
  it('puts known places where the linework has them', () => {
    const at = (name: string) => sheet.labels.find((l) => l.t === name)!.d!;
    for (const [name, lon, lat] of [
      ['Mount Washburn', -110.4342, 44.7977],
      ['Electric Peak', -110.8374, 45.0052],
      ['Eagle Peak', -110.0259, 44.3208],
      ['Grand Prismatic Spring', -110.8382, 44.525],
      ['UPPER GEYSER/BASIN', -110.8372, 44.4664],
      ['Steamboat Geyser', -110.703, 44.7235],
    ] as const) {
      const [x, y] = toSheet(sheet.frame, lon, lat);
      const [u, v] = at(name);
      // A sheet pixel is about 32 m.
      expect(Math.hypot(x - u, y - v), name).toBeLessThan(14);
    }
    // Names of hot ground share their dot with the drawing.
    for (const l of sheet.labels)
      if (l.d && ['geyser', 'basin'].includes(l.k)) expect(sheet.thermal, l.t).toContainEqual(l.d);
  });

  it('has every name inside the country it shows, at a known level', () => {
    const { far } = sheet;
    expect(sheet.labels.length).toBeGreaterThan(250);
    for (const l of sheet.labels) {
      expect(l.l).toBeGreaterThanOrEqual(1);
      expect(l.l).toBeLessThanOrEqual(6);
      const p = l.p ?? l.s?.[0];
      expect(p, l.t).toBeDefined();
      expect(p![0] > far.x && p![0] < far.x + far.w && p![1] > far.y && p![1] < far.y + far.h, l.t).toBe(
        true,
      );
      if (l.s) expect(l.s.length).toBeGreaterThan(3);
    }
  });

  it('keeps the parts of a name together', () => {
    const groups = new Map<string, number>();
    for (const l of sheet.labels) if (l.g) groups.set(l.g, (groups.get(l.g) ?? 0) + 1);
    expect(groups.size).toBeGreaterThan(3);
    for (const n of groups.values()) expect(n).toBeGreaterThan(1);
  });

  it('joins the holes by road', () => {
    const { roads } = sheet;
    const net = new RoadNet([...roads.main, ...roads.minor, ...roads.unpaved]);
    const holes = read<{ id: string; number: number; lon: number; lat: number }[]>(
      'public/holes/index.json',
    ).sort((a, b) => a.number - b.number);
    // The last leg closes the loop: from West Thumb over Craig Pass, not all the way round.
    for (let i = 1; i <= holes.length; i++) {
      const last = holes[i - 1]!;
      const hole = holes[i % holes.length]!;
      const a = toSheet(sheet.frame, last.lon, last.lat);
      const b = toSheet(sheet.frame, hole.lon, hole.lat);
      const way = net.route(a, b);
      const direct = Math.hypot(a[0] - b[0], a[1] - b[1]);
      expect(way.length, `${last.id} to ${hole.id}`).toBeGreaterThan(direct > 100 ? 5 : 1);
      expect(lengthOf(way)).toBeGreaterThanOrEqual(direct);
      // Neighbours a few minutes' walk apart (17, 18 and 1; 7 and 11) may be farther by road.
      expect(lengthOf(way), `${last.id} to ${hole.id}`).toBeLessThan(direct * 2.5 + 60);
    }
  });
});

describe('marks', () => {
  const holes = read<{ id: string; number: number; lon: number; lat: number }[]>(
    'public/holes/index.json',
  ).sort((a, b) => a.number - b.number);
  const at = holes.map((h) => toSheet(sheet.frame, h.lon, h.lat));

  it('parts holes that lie on one another, and leaves the others where they are', () => {
    const places: Pt[] = [
      [100, 100],
      [100, 109],
      [118, 120],
      [300, 100],
      [500, 100],
      [500, 100],
    ];
    const o = leads(places, 13, 34);
    const p = places.map(([x, y], i): Pt => [x + o[i]![0], y + o[i]![1]]);
    for (let i = 0; i < p.length; i++)
      for (let j = 0; j < i; j++)
        expect(Math.hypot(p[i]![0] - p[j]![0], p[i]![1] - p[j]![1]), `${i} and ${j}`).toBeGreaterThan(33.9);
    expect(o[3]).toEqual([0, 0]);
    expect(leads(places, 13, 34)).toEqual(o);
    expect(leads([[5, 5]], 13, 34)).toEqual([[0, 0]]);
  });

  // From the whole park on a small phone to a close look, for half of the holes and for all.
  it.each([
    ['nine', at.slice(0, 9)],
    ['all', at],
  ] as const)(
    '%s marks can be read and touched at every scale, with lines that do not cross',
    (_, places) => {
      for (const k of [0.075, 0.086, 0.11, 0.15, 0.2, 0.3, 0.6, 1.4])
        for (const [r, gap] of [
          [13, 34],
          [15, 38],
        ] as const) {
          const px = places.map(([x, y]): Pt => [x * k, y * k]);
          const p = stands(places, k, r, gap).map(([x, y]): Pt => [x * k, y * k]);
          for (const w of reaches(p, 44)) expect(w, `scale ${k}`).toBeGreaterThanOrEqual(gap - 0.1);
          p.forEach((a, i) => {
            expect(Math.hypot(a[0] - px[i]![0], a[1] - px[i]![1]), `hole ${i + 1} at ${k}`).toBeLessThan(
              r * 5,
            );
            for (let j = 0; j < i; j++)
              expect(cross(px[i]!, a, px[j]!, p[j]!), `lines of ${i + 1} and ${j + 1} at ${k}`).toBe(false);
          });
        }
    },
  );

  it('opens an expedition with its holes clear of the buttons and the compass, on a phone', () => {
    for (const [w, h] of [
      [390, 337],
      [360, 260],
      [340, 340],
    ] as const) {
      const blocks: [number, number, number, number][] = [
        [w - 58, 8, w, 146],
        [w - 147, h - 54, w, h],
        [0, h - 46, 184, h],
      ];
      const v = camera(w, h, 0, {
        bounds: () => [0, 0, 4096, 4096],
        minZoom: () => Math.min(w / 3900, h / 4000),
        maxZoom: () => 1.5,
      });
      for (let i = 0; i < at.length; i++)
        for (const step of [1, 2]) {
          const three = [0, 1, 2].map((n) => (i + n * step) % at.length);
          const near = v.fit(
            three.map((n) => at[n]!),
            [52, 48, 100, 48],
            0.5,
          );
          const p = stands(at, near.k, 13, 34);
          const stops = three.map((n) => p[n]!);
          const c = clearView(
            v,
            near,
            stops,
            p.filter((q) => !stops.includes(q)),
            17,
            blocks,
            (q) => v.clampTo(q),
          );
          Object.assign(v.cam, c);
          for (const [x, y] of stops.map((p) => v.px(p[0], p[1]))) {
            const where = `${w}x${h}, from hole ${i + 1}: ${x | 0},${y | 0}`;
            expect(x > 12 && y > 12 && x < w - 12 && y < h - 12, where).toBe(true);
            for (const b of blocks)
              expect(x > b[0] - 12 && x < b[2] + 12 && y > b[1] - 12 && y < b[3] + 12, where).toBe(false);
          }
        }
    }
  });

  it('lets go of a mark that was taken away under the pointer', () => {
    let shown = true;
    const h = new Hover<string>(() => (shown = false));
    h.enter('clue');
    h.keep(['clue', 'hole 1']);
    expect([h.on, shown]).toEqual(['clue', true]);
    h.keep(['hole 1', 'clue, built afresh']);
    expect([h.on, shown]).toEqual([null, false]);
  });
});

describe('motion', () => {
  it('glides, and jumps when the root element asks for stillness', () => {
    const v = camera(400, 300, 0, { bounds: () => [0, 0, 4000, 4000], minZoom: () => 0.1, maxZoom: () => 4 });
    v.invalidate = () => {};
    const classes = new Set<string>();
    Object.assign(globalThis, {
      document: {
        ...globalThis.document,
        documentElement: { classList: { contains: (c: string) => classes.has(c) } },
      },
    });
    Object.assign(v, { glide: { x: 0, y: 0 }, cam: { x: 1000, y: 1000, k: 1 } });
    v.flyTo({ x: 2000 });
    expect(v.cam.x).toBe(1000);
    classes.add('motion-still');
    v.flyTo({ x: 2000 });
    expect(v.cam.x).toBe(2000);
  });
});

describe('roads', () => {
  it('takes the short way, also through a junction in the middle of a line', () => {
    const net = new RoadNet([
      [
        [0, 0],
        [100, 0],
      ],
      [
        [50, 4],
        [50, 80],
      ],
      [
        [0, 0],
        [0, 300],
        [50, 300],
        [50, 80],
      ],
    ]);
    const way = net.route([0, 0], [50, 80]);
    expect(lengthOf(way)).toBeLessThan(190);
  });

  it('cuts a line at a fraction of its length', () => {
    const p: Pt[] = [
      [0, 0],
      [10, 0],
      [10, 30],
    ];
    expect(upTo(p, 0.5).at(-1)).toEqual([10, 10]);
    expect(lengthOf(upTo(p, 1))).toBeCloseTo(40);
  });

  it('rounds scale bars to 1, 2 or 5', () => {
    expect([0.7, 1.4, 3, 9, 26, 70, 180].map(round125)).toEqual([0.5, 1, 2, 5, 20, 50, 100]);
  });
});

describe('lettering', () => {
  const style: TypeStyle = { px: 12, weight: 400, color: '#000' };
  const view = (k = 1): MapView =>
    ({
      w: 400,
      h: 300,
      dpr: 1,
      cam: { x: 200, y: 150, k },
      px: (x: number, y: number) => [(x - 200) * k + 200, (y - 150) * k + 150],
      invalidate: () => {},
    }) as unknown as MapView;
  beforeAll(() => {
    // Every letter 7 pixels wide will do for layout.
    const ctx = { font: '', measureText: (t: string) => ({ width: t.length * 7 }) };
    Object.assign(globalThis, { document: { createElement: () => ({ getContext: () => ctx }) } });
  });
  const label = (id: string, rank: number, more: Partial<Label>): Label => ({
    id,
    text: [id],
    style,
    rank,
    from: 0,
    ...more,
  });
  const shown = (labels: Label[], k = 1) => {
    const t = new Lettering(view(k));
    t.set(labels);
    t.place();
    return t.shown();
  };

  it('never lets two names touch, and gives the place to the more important', () => {
    const labels = Array.from({ length: 120 }, (_, i) =>
      label(`name ${i}`, i, { dot: [(200 + i * 71) % 400, (150 + i * 37) % 300] }),
    );
    const s = shown(labels);
    expect(s[0]!.id).toBe('name 0');
    expect(s.length).toBeGreaterThan(10);
    const boxes = s.flatMap((q) => q.boxes);
    for (let i = 0; i < boxes.length; i++)
      for (let j = 0; j < i; j++) {
        const [a, b] = [boxes[i]!, boxes[j]!];
        expect(a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]).toBe(false);
      }
  });

  it('moves a name to the other side of its dot when the first is taken', () => {
    const s = shown([label('block', 0, { at: [230, 150] }), label('town', 1, { dot: [200, 150] })]);
    expect(s.find((q) => q.id === 'town')!.boxes[0]![2]).toBeLessThan(200);
  });

  it('tries every side of its dot, also when the first is above or below', () => {
    const blocks = [label('a', 0, { at: [200, 128] }), label('b', 0, { at: [200, 172] })];
    for (const side of ['t', 'b'] as const) {
      const s = shown([...blocks, label('Old Faithful', 1, { dot: [200, 150], side })]);
      expect(
        s.map((q) => q.id),
        side,
      ).toContain('Old Faithful');
    }
  });

  it('shows a parted name whole or not at all', () => {
    const parts = [
      label('ONE', 5, { at: [60, 60], group: 'g' }),
      label('TWO', 5, { at: [300, 200], group: 'g' }),
    ];
    expect(shown(parts)).toHaveLength(2);
    expect(shown([label('block', 0, { at: [300, 200] }), ...parts]).map((q) => q.id)).toEqual(['block']);
  });

  it('sets a name along a river only where the river has room for it', () => {
    const line: Pt[] = [
      [150, 150],
      [170, 145],
      [190, 150],
      [210, 155],
    ];
    expect(shown([label('A long river name', 0, { line })])).toHaveLength(0);
    expect(shown([label('A long river name', 0, { line })], 3)).toHaveLength(1);
  });

  it('moves the name of a river along it when something lies on its middle', () => {
    const line: Pt[] = [
      [20, 150],
      [380, 150],
    ];
    const river = label('Firehole River', 1, { line });
    const [free] = shown([river]);
    expect(free!.boxes[0]![0]).toBeGreaterThan(120);
    const s = shown([label('block', 0, { at: [200, 150] }), river]);
    const moved = s.find((q) => q.id === 'Firehole River');
    expect(moved, 'found another stretch').toBeTruthy();
    const block = s.find((q) => q.id === 'block')!.boxes[0]!;
    expect(moved!.boxes.every((b) => b[2] < block[0] || b[0] > block[2])).toBe(true);
    // Something along all of it: no name.
    const wall = Array.from({ length: 12 }, (_, i) => label(`wall ${i}`, 0, { at: [20 + i * 33, 150] }));
    expect(shown([...wall, river]).map((q) => q.id)).not.toContain('Firehole River');
  });

  it('cuts no name at the edge of the window, except for a moment while the map moves', () => {
    const v = view() as MapView & { moving: boolean };
    const names = new Lettering(v);
    const at = (x: number) => {
      names.set([label('Madison', 0, { at: [x, 150] })]);
      names.place();
      return names.shown().length;
    };
    expect(at(370)).toBe(1);
    Object.assign(v, { moving: true });
    expect(at(378)).toBe(1);
    Object.assign(v, { moving: false });
    expect(at(378)).toBe(0);
  });

  it('places nothing beyond the window, in any direction', () => {
    for (const x of [-200, 200, 600]) {
      for (const y of [-200, 150, 500]) {
        expect(shown([label('Madison', 0, { at: [x, y] })])).toHaveLength(x === 200 && y === 150 ? 1 : 0);
      }
    }
  });

  it('keeps names of a smaller scale back', () => {
    expect(shown([label('x', 0, { at: [200, 150], from: 2 })])).toHaveLength(0);
    expect(shown([label('x', 0, { at: [200, 150], from: 2 })], 2)).toHaveLength(1);
  });
});

/** The camera of a map without its canvas. */
function camera(w: number, h: number, turn: number, hooks: Partial<ViewHooks>): MapView {
  const v = Object.create(MapView.prototype) as MapView;
  const cam = { x: 0, y: 0, k: 1 };
  return Object.assign(v, { w, h, turn, cos: Math.cos(turn), sin: Math.sin(turn), cam, hooks }) as MapView;
}

// The room the plan has in the game: beside its column on a desktop, above its foot on a phone.
describe.each([
  ['390x844', 390, 560],
  ['360x640', 360, 390],
  ['844x390', 544, 340],
  ['1280x720', 920, 670],
  ['1920x1080', 1500, 1030],
])('first view of a hole at %s', (_, w, h) => {
  it.each(dirs.map((d) => d.name))('shows ball, tee and flag of %s from every tee', (id) => {
    const j = read<HoleJson>(`public/holes/${id}/hole.json`);
    const tees = Object.values(j.tees);
    const from = (j.tees.blue ?? j.tees.gold ?? tees[0]!).at;
    const to = j.path.at(-1)!;
    const turn = -Math.atan2(to[0] - from[0], -(to[1] - from[1]));
    const half = j.size / 2;
    for (const ball of tees.map((t) => t.at))
      for (const p of j.pins) {
        const pin: XZ = [p[0], p[1]];
        let first: Camera | null = null;
        const v: MapView = camera(w, h, turn, {
          bounds: () => [-half, -half, half, half],
          minZoom: () => leastZoom(v, j.size),
          maxZoom: () => 16,
          reach: (k) => first && holeReach(v, j, first, ball, k),
        });
        first = wholeHole(v, j, ball, pin);
        Object.assign(v.cam, v.clampTo(first));
        const b = insetBox(w, h, insetCorner(v, j.path, [ball, pin]));
        for (const [q, up] of [
          [ball, 7],
          [pin, 26],
        ] as const) {
          const [x, y] = v.px(q[0], q[1]);
          expect(x > 8 && x < w - 8 && y - up > 0 && y < h - 8, `${id} ${q} at ${x | 0},${y | 0}`).toBe(true);
          expect(x > w - 58 && y < 146, `${id} under the buttons`).toBe(false);
          const under = x > b.x - 5 && x < b.x + b.s + 5 && y > b.y - 5 && y < b.y + b.s + b.foot + 5;
          expect(under, `${id} under the green's inset`).toBe(false);
        }
        // And at the widest zoom, however far from the middle the tee lies.
        Object.assign(v.cam, v.clampTo({ ...first, k: 1e-6 }));
        for (const q of [ball, pin]) {
          const [x, y] = v.px(q[0], q[1]);
          expect(x > 8 && x < w - 8 && y > 8 && y < h - 8, `${id} ${q} at ${x | 0},${y | 0}, all of it`).toBe(
            true,
          );
        }
      }
  });
});

describe('what a hole is famous for', () => {
  const label = (t: string, k = 'spring', r = 1): Plate['labels'][number] => ({ k, t, r, p: [100, -200] });
  const names = (name: string, sight: HoleJson['sight'], labels: Plate['labels']) =>
    famous({ name, sight }, labels).map((q) => q.t);
  const see = (name: string, at: XZ): HoleJson['sight'] => ({ name, at: [...at, 2200] });

  it('is its sight and what it is called after, and not the house or the road of the same name', () => {
    expect(
      names('Morning Glory', see('Riverside Geyser', [86, -52]), [
        label('Firehole River', 'river'),
        label('Morning Glory Pool'),
        label('Riverside Geyser', 'geyser'),
        label('Morning Glory Trail', 'trail', 4),
      ]),
    ).toEqual(['Morning Glory Pool', 'Riverside Geyser']);
    expect(names('Midway', undefined, [label('Grand Prismatic Spring')])).toEqual([]);
  });

  it('points to a mountain that stands off the plate, but not to one beyond the horizon', () => {
    expect(names('The Thunderer', see('The Thunderer', [1424, 848]), [])).toEqual(['The Thunderer']);
    expect(names('Golden Gate', see('Golden Gate', [-8704, 7168]), [])).toEqual([]);
  });

  it('is written at the edge, on the way there, clear of everything else in the window', () => {
    const size = [100, 24] as const;
    const [w, h] = [390, 460];
    const free = atEdge(w, h, [900, 230], size, [])!;
    expect([free[2], (free[1] + free[3]) / 2]).toEqual([w - 6, h / 2]);
    // The buttons of the map stand in the way: it gives way along the edge.
    const tools: Rect = [w - 58, 190, w, 270];
    const moved = atEdge(w, h, [900, 230], size, [tools])!;
    expect(moved[1] > tools[3] || moved[3] < tools[1] || moved[2] < tools[0]).toBe(true);
    expect(moved[0] >= 0 && moved[1] >= 0 && moved[2] <= w && moved[3] <= h).toBe(true);
    expect(atEdge(w, h, [900, 230], size, [[0, 0, w, h]])).toBeNull();
  });
});

// A hole that was baked after its plate was drawn is skipped by name: its plate is old, not wrong.
const plates = dirs.map(({ name: id }) => {
  const files = ['hole.json', 'masks.bin', 'height.bin', 'trees.bin'].map((f) =>
    readFileSync(`public/holes/${id}/${f}`),
  );
  const made = crc32(Buffer.concat(files)).toString(16).padStart(8, '0');
  return { id, old: made !== read<Plate & { made: string }>(`public/holes/${id}/map.json`).made };
});

const old = plates.filter((p) => p.old).map((p) => p.id);
if (old.length) it.skip(`plates out of date, run tools/maps/hole.py --all: ${old.join(', ')}`);

describe.each(plates.filter((p) => !p.old).map((p) => p.id))('plate of %s', (id) => {
  const plate = read<Plate>(`public/holes/${id}/map.json`);
  const hole = read<HoleJson>(`public/holes/${id}/hole.json`);

  it('shows the whole hole on the fine sheet', () => {
    const { x, z, w, h } = plate.map;
    for (const [px, pz] of [
      ...Object.values(hole.tees).map((t) => t.at),
      ...hole.path,
      ...hole.green,
      ...hole.bunkers.flat(),
    ]) {
      expect(px > x && px < x + w && pz > z && pz < z + h).toBe(true);
    }
    expect(w / plate.map.px[0]).toBeCloseTo(h / plate.map.px[1], 2);
    expect(existsSync(`public/holes/${id}/map.webp`) && existsSync(`public/holes/${id}/map-wide.webp`)).toBe(
      true,
    );
  });

  it('turns play up the page', () => {
    const from = (hole.tees.blue ?? hole.tees.gold ?? Object.values(hole.tees)[0]!).at;
    const to = hole.path.at(-1)!;
    const b = (plate.bearing * Math.PI) / 180;
    const up = (to[0] - from[0]) * Math.sin(b) - (to[1] - from[1]) * Math.cos(b);
    expect(up).toBeCloseTo(Math.hypot(to[0] - from[0], to[1] - from[1]), 0);
  });

  it('gives carries for every tee that has the hazard ahead', () => {
    expect(plate.hazards.filter((h) => h.k === 'sand')).toHaveLength(hole.bunkers.length);
    for (const h of plate.hazards)
      for (const [tee, [near, far]] of Object.entries(h.carry)) {
        expect(tee in hole.tees).toBe(true);
        expect(far).toBeGreaterThan(near);
      }
    for (const l of plate.labels) expect(l.p ?? l.s, l.t).toBeDefined();
  });
});
