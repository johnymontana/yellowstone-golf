/**
 * Bench for the maps: /src/dev/map.html
 *   ?map=park&seen=upper-basin,midway&now=midway&route=upper-basin,midway,0.6&all=1&finds=1
 *   ?map=hole&id=midway&units=metres&ball=12,-40&day=1      (day: play lines, a herd, a closure, old rounds)
 */
import { Hole } from '../course/hole.ts';
import type { HoleJson, XZ } from '../course/types.ts';
import type { JournalEntry, PlayLine } from '../graph/types.ts';
import { createHoleMap, createParkMap, type HoleMap, type ParkHole } from '../ui/map/index.ts';

/** One of everything that can lie on a hole. */
function day(map: HoleMap, hole: Hole, from: XZ): void {
  const j = hole.json;
  const end = j.path.at(-1)!;
  const by = (a: XZ, b: XZ, t: number, off: number): XZ => {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [
      a[0] + (b[0] - a[0]) * t - ((b[1] - a[1]) / d) * off,
      a[1] + (b[1] - a[1]) * t + ((b[0] - a[0]) / d) * off,
    ];
  };
  const line = (kind: PlayLine['kind'], name: string, points: XZ[], open = true): PlayLine => ({
    id: kind,
    kind,
    name,
    points,
    clubs: [],
    strokes: points.length + 1,
    expected: 4.4,
    open,
    closedBy: null,
  });
  map.setLines([
    line('safe', 'Short of the bend', [from, by(from, end, 0.45, -26), end]),
    line('smart', 'Middle', [from, j.path[0]!, end]),
    line('bold', 'Straight at it', [from, by(from, end, 0.62, 22), end], false),
  ]);
  map.setHerds([
    {
      id: 'herd-1',
      species: 'bison',
      name: 'Bison herd',
      count: 14,
      hole: j.id,
      at: by(from, end, 0.5, 95),
      radius: 16,
      keep: 23,
      moved: null,
    },
  ]);
  map.setClosed([{ at: by(from, end, 0.7, -70), radius: 22, text: 'Geyser in eruption' }]);
  map.setTraces(
    [0, 1, 2].map((i) => ({
      round: `${i}`,
      when: '2026-07-01',
      strokes: 5,
      points: [from, by(from, end, 0.4 + i * 0.09, i * 14 - 20), by(from, end, 0.86, 6 - i * 9), end],
    })),
  );
}

const q = new URLSearchParams(location.search);
const host = document.getElementById('map')!;
const units = q.get('units') === 'metres' ? 'metres' : 'yards';
const log = (s: string) => console.log(s);

if (q.get('map') === 'hole') {
  const hole = await Hole.load(q.get('id') ?? 'midway');
  const j = hole.json;
  const map = createHoleMap(host, { hole, units });
  const tee = (j.tees.white ?? Object.values(j.tees)[0])!;
  const pin = j.pins[0]!;
  const ball = q.get('ball')?.split(',').map(Number);
  map.setBall(ball ? [ball[0]!, ball[1]!] : tee.at);
  map.setPin([pin[0], pin[1]]);
  if (!q.get('noaim')) map.setAim(j.path[0]!);
  if (q.get('day')) day(map, hole, ball ? [ball[0]!, ball[1]!] : tee.at);
  map.onTarget = (at) => {
    log(`target ${at.map((v) => v.toFixed(1))}`);
    map.setAim(at);
  };
  Object.assign(window, { map, hole });
} else {
  const holes = (await (await fetch('/holes/index.json')).json()) as (ParkHole & HoleJson)[];
  const map = createParkMap(host, {
    holes,
    units,
    onPick: (h) => log(`pick ${h}`),
    onEntry: (e) => log(`entry ${e}`),
  });
  const seen = q.get('seen')?.split(',') ?? [];
  if (q.get('finds')) {
    const entries: JournalEntry[] = holes.flatMap((h, i) =>
      ['Hot spring', 'Lodgepole pine', 'Bison', 'Old road'].slice(0, 1 + (i % 4)).map((name, n) => ({
        id: `${h.id}-${n}`,
        name,
        kind: 'spring' as JournalEntry['kind'],
        state: n === 1 || !seen.includes(h.id) ? ('clue' as const) : ('found' as const),
        clue: 'Something that opens only after a fire.',
        text: null,
        hole: h.id,
        lonlat: [h.lon + n * 0.004, h.lat + n * 0.003] as [number, number],
        source: null,
        links: [],
        foundAt: null,
      })),
    );
    map.setJournal(entries);
    seen.push(...entries.filter((e) => e.state === 'found').map((e) => e.id));
  }
  map.setExplored(seen);
  map.setCurrent(q.get('now'));
  const r = q.get('route')?.split(',');
  if (r) map.setRoute(r[0]!, r[1]!, Number(r[2] ?? 0));
  Object.assign(window, { map });
}
document.documentElement.dataset['ready'] = '1';
