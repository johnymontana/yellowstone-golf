/**
 * A stand-in player for the tests and the validator: walks the strokes in content.json with a repeatable scatter and
 * reports each one the way the game does. It is not the ball simulation; it only has to give the graph believable rounds.
 */
import { Surface, type SurfaceId } from '../../src/course/surfaces.ts';
import type { XZ } from '../../src/course/types.ts';
import { Atlas, type Content } from '../../src/graph/content.ts';
import type { InitInput } from '@relate/relate-wasm';
import { Local } from '../../src/graph/local.ts';
import { rng } from '../../src/graph/model.ts';
import { Park, type ParkOptions } from '../../src/graph/park.ts';
import { memoryStore } from '../../src/graph/store.ts';
import type { ShotRecord } from '../../src/graph/types.ts';
import type { ClubId, Lie, Penalty, ShotResult, V3 } from '../../src/physics/types.ts';

export const lie = (surface: SurfaceId): Lie => ({
  surface,
  quality: 'clean',
  up: 0,
  side: 0,
  speed: 1,
  launch: 0,
  spin: 1,
  error: 1,
  blocked: false,
  label: '',
});

/** The whole game side of the graph on the engine in this process. */
export function parkOf(content: Content, wasm: InitInput, o: Partial<ParkOptions> = {}): Park {
  return new Park({
    connect: (h) => new Local(wasm, h),
    content: async () => content,
    store: memoryStore(),
    ...o,
  });
}

export interface Stroke {
  hole: string;
  stroke: number;
  club: ClubId;
  from: XZ;
  to: XZ;
  surface: SurfaceId;
  endSurface: SurfaceId;
  pin: XZ;
  /** Aim point; the end of the shot when missing. */
  target?: XZ;
  power?: number;
  penalty?: Penalty;
  next?: XZ;
  holed?: boolean;
  clock?: number;
  carry?: number;
}

export function record(s: Stroke): ShotRecord {
  const total = Math.hypot(s.to[0] - s.from[0], s.to[1] - s.from[1]);
  const target = s.target ?? s.to;
  const [ax, az] = [target[0] - s.from[0], target[1] - s.from[1]];
  const a = Math.hypot(ax, az) || 1;
  const at = (p: XZ): V3 => [p[0], 0, p[1]];
  const putt = s.club === 'pt';
  const result: ShotResult = {
    track: new Float32Array([0, ...at(s.from), 1, ...at(s.to)]),
    duration: 1,
    events: [],
    start: at(s.from),
    end: at(s.to),
    endSurface: s.endSurface,
    carry: putt ? NaN : (s.carry ?? total * 0.94),
    total,
    side: ((s.to[1] - s.from[1]) * ax - (s.to[0] - s.from[0]) * az) / a,
    apex: 20,
    landDeg: 45,
    holed: s.holed ?? false,
    penalty: s.penalty ?? null,
    next: at(s.next ?? s.to),
  };
  return {
    hole: s.hole,
    stroke: s.stroke,
    club: s.club,
    type: putt ? 'putt' : 'full',
    lie: lie(s.surface),
    from: at(s.from),
    target,
    toPin: Math.hypot(s.pin[0] - s.from[0], s.pin[1] - s.from[1]),
    swing: { power: s.power ?? 1, pathDeg: 0, faceDeg: 0, strikeQ: 1, tempo: 0 },
    wind: { speed: 2, from: 240 },
    result,
    clock: s.clock ?? s.stroke * 60,
  };
}

/** Plays a hole to the end; `each` sees every stroke before it is sent. Returns strokes and putts. */
export async function play(
  park: Park,
  atlas: Atlas,
  hole: string,
  seed: number,
  each: (s: Stroke) => void | Promise<void> = () => {},
): Promise<{ strokes: number; putts: number; shots: Awaited<ReturnType<Park['shot']>>[] }> {
  const h = atlas.holes.get(hole)!;
  const zones = atlas.zones.get(hole)!;
  const r = rng(seed);
  const pin = h.pins[0]!;
  const ways = new Map<number, { to: number; club: number; w: number }[]>();
  for (let i = 0; i < h.plays.length; i += 7) {
    const [a, to, club, , w] = h.plays.slice(i, i + 5) as [number, number, number, number, number];
    if (!ways.has(a)) ways.set(a, []);
    ways.get(a)!.push({ to, club, w: w / 1000 + h.zones[to]![7] / 100 });
  }
  let at: XZ = [zones[0]!.x, zones[0]!.z];
  let surface = zones[0]!.surface;
  const out = { strokes: 0, putts: 0, shots: [] as Awaited<ReturnType<Park['shot']>>[] };
  for (;;) {
    const here = atlas.zoneAt(hole, at[0], at[1])!;
    const left = Math.hypot(pin[0] - at[0], pin[1] - at[1]);
    out.strokes++;
    let s: Stroke;
    if (here.kind === 'green' || here.kind === 'cup' || left < 5) {
      const holed = out.putts >= 2 || r() < Math.min(0.97, 1.4 / Math.max(1, left - 0.5));
      const short = r() * 0.24 - 0.08;
      s = {
        hole,
        stroke: out.strokes,
        club: 'pt',
        from: at,
        to: holed ? pin : [pin[0] + (at[0] - pin[0]) * short, pin[1] + (at[1] - pin[1]) * short],
        surface: Surface.green,
        endSurface: Surface.green,
        pin,
        target: pin,
        holed,
      };
      out.putts++;
    } else {
      const way =
        ways.get(zones.indexOf(here))!.sort((a, b) => a.w - b.w)[Math.floor(r() * r() * 3)] ??
        ways.get(zones.indexOf(here))![0]!;
      const goal = zones[way.to]!;
      const spread = Math.hypot(goal.x - at[0], goal.z - at[1]) * 0.05;
      const to: XZ = [goal.x + (r() + r() - 1) * spread, goal.z + (r() + r() - 1) * spread];
      const end = atlas.zoneAt(hole, to[0], to[1])!;
      s = {
        hole,
        stroke: out.strokes,
        club: atlas.content.clubs[way.club]!.id as ClubId,
        from: at,
        to,
        surface,
        endSurface: end.surface,
        pin,
        target: goal.kind === 'cup' ? pin : [goal.x, goal.z],
      };
    }
    await each(s);
    out.shots.push(await park.shot(record(s)));
    if (s.holed) return out;
    at = s.next ?? s.to;
    surface = s.endSurface;
  }
}
