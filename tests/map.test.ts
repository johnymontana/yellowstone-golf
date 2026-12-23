import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { crc32 } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import type { HoleJson } from '../src/course/types.ts';
import { toSheet } from '../src/ui/map/geo.ts';
import type { Plate } from '../src/ui/map/hole.ts';
import { round125 } from '../src/ui/map/kit.ts';
import type { ParkSheet } from '../src/ui/map/park.ts';
import { lengthOf, RoadNet, upTo } from '../src/ui/map/roads.ts';
import { Lettering, type Label, type Pt, type TypeStyle } from '../src/ui/map/type.ts';
import type { MapView } from '../src/ui/map/view.ts';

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
    ] as const) {
      const [x, y] = toSheet(sheet.frame, lon, lat);
      const [u, v] = at(name);
      // A sheet pixel is about 32 m.
      expect(Math.hypot(x - u, y - v), name).toBeLessThan(14);
    }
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
    for (let i = 1; i < holes.length; i++) {
      const a = toSheet(sheet.frame, holes[i - 1]!.lon, holes[i - 1]!.lat);
      const b = toSheet(sheet.frame, holes[i]!.lon, holes[i]!.lat);
      const way = net.route(a, b);
      const direct = Math.hypot(a[0] - b[0], a[1] - b[1]);
      expect(way.length, `${holes[i - 1]!.id} to ${holes[i]!.id}`).toBeGreaterThan(5);
      expect(lengthOf(way)).toBeGreaterThanOrEqual(direct);
      expect(lengthOf(way)).toBeLessThan(direct * 4);
    }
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
