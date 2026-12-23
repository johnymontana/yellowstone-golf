/**
 * The geyser clock. Each vent has a schedule of eruptions drawn from its published mean interval and
 * duration, seeded by the round, in trail-clock seconds. The game steps it; the scene and the lines
 * of play follow.
 */
import type { GeyserDef } from '../course/types.ts';
import type { Forecast } from '../graph/types.ts';
import { clamp, gauss, hash, rng, smooth, type Rng } from './random.ts';

export interface Habit {
  /** Mean time between the starts of eruptions, and its spread, seconds. */
  every: number;
  spread: number;
  /** Shortest and longest eruption, seconds. */
  lasts: [number, number];
  /** Seconds of splashing before the column. */
  preplay: number;
  /** A vent that runs first: name and seconds of warning. */
  after?: { id: string; lead: number };
  /** Half width of the park's published prediction, seconds; null when it is not predicted. */
  window: number | null;
}

const MIN = 60;
const HOUR = 3600;

/**
 * Intervals and durations: NPS geyser activity page (nps.gov/yell/planyourvisit/geyser-activity.htm)
 * for the six predicted geysers; USGS and NPS feature pages for the others. Values that vary by
 * season are the published middle.
 */
const HABITS: Record<string, Habit> = {
  'old-faithful': { every: 90 * MIN, spread: 9 * MIN, lasts: [90, 300], preplay: 6 * MIN, window: 10 * MIN },
  daisy: { every: 165 * MIN, spread: 14 * MIN, lasts: [190, 230], preplay: 8 * MIN, window: 30 * MIN },
  riverside: {
    every: 6.5 * HOUR,
    spread: 14 * MIN,
    lasts: [18 * MIN, 21 * MIN],
    preplay: 40 * MIN,
    window: 30 * MIN,
  },
  grand: {
    every: 6.5 * HOUR,
    spread: 28 * MIN,
    lasts: [8 * MIN, 12 * MIN],
    preplay: 10 * MIN,
    window: 60 * MIN,
  },
  castle: {
    every: 13.5 * HOUR,
    spread: 22 * MIN,
    lasts: [15 * MIN, 20 * MIN],
    preplay: 12 * MIN,
    window: 45 * MIN,
  },
  beehive: {
    every: 28 * HOUR,
    spread: 5 * HOUR,
    lasts: [4 * MIN, 5 * MIN],
    preplay: 0,
    after: { id: 'beehives-indicator', lead: 14 * MIN },
    window: null,
  },
  'great-fountain': {
    every: 12 * HOUR,
    spread: HOUR,
    lasts: [45 * MIN, 60 * MIN],
    preplay: 70 * MIN,
    window: 2 * HOUR,
  },
  'lone-star': {
    every: 3 * HOUR,
    spread: 5 * MIN,
    lasts: [28 * MIN, 32 * MIN],
    preplay: 25 * MIN,
    window: 15 * MIN,
  },
  steamboat: {
    every: 20 * 24 * HOUR,
    spread: 8 * 24 * HOUR,
    lasts: [5 * MIN, 30 * MIN],
    preplay: 20 * MIN,
    window: null,
  },
  'white-dome': { every: 30 * MIN, spread: 12 * MIN, lasts: [120, 180], preplay: 60, window: null },
  echinus: { every: 60 * HOUR, spread: 20 * HOUR, lasts: [4 * MIN, 6 * MIN], preplay: 5 * MIN, window: null },
  constant: { every: 30 * MIN, spread: 14 * MIN, lasts: [5, 12], preplay: 5, window: null },
  whirligig: { every: 50 * MIN, spread: 20 * MIN, lasts: [2 * MIN, 5 * MIN], preplay: 60, window: null },
  vixen: { every: 14 * MIN, spread: 6 * MIN, lasts: [5, 50], preplay: 5, window: null },
  sawmill: { every: 2 * HOUR, spread: 40 * MIN, lasts: [15 * MIN, 60 * MIN], preplay: 2 * MIN, window: null },
  // In series, an hour and a half apart, then quiet for half a day.
  lion: { every: 88 * MIN, spread: 9 * MIN, lasts: [2 * MIN, 6 * MIN], preplay: 60, window: null },
  anemone: { every: 8 * MIN, spread: 90, lasts: [30, 60], preplay: 25, window: null },
  jewel: { every: 8 * MIN, spread: 90, lasts: [60, 90], preplay: 20, window: null },
  clepsydra: { every: 4 * MIN, spread: 60, lasts: [3 * MIN, 3.8 * MIN], preplay: 5, window: null },
  fountain: { every: 6 * HOUR, spread: HOUR, lasts: [25 * MIN, 35 * MIN], preplay: 60, window: null },
};
/** Any other vent: small ones often, tall ones hardly ever. */
const PLAIN: Habit = { every: 22 * MIN, spread: 7 * MIN, lasts: [60, 150], preplay: 40, window: null };
const RARE: Habit = {
  every: 30 * HOUR,
  spread: 9 * HOUR,
  lasts: [2 * MIN, 5 * MIN],
  preplay: 2 * MIN,
  window: null,
};

/** Vents that keep days between eruptions keep them here too: nobody is told to wait for one. */
const SELDOM = 72 * HOUR;

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/['\u2019]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .replace(/-geyser$/, '');
export const habitOf = (g: Pick<GeyserDef, 'id' | 'name'> & { height?: number }): Habit =>
  HABITS[slug(g.id)] ?? HABITS[slug(g.name)] ?? ((g.height ?? 0) > 12 ? RARE : PLAIN);

export interface Eruption {
  start: number;
  end: number;
}
export interface GeyserEvent {
  id: string;
  kind: 'preplay' | 'began' | 'ended';
}

/** The next change of a vent. */
export interface Turn {
  id: string;
  name: string;
  kind: 'start' | 'end';
  at: number;
}

interface Vent {
  def: GeyserDef;
  habit: Habit;
  r: Rng;
  list: Eruption[];
  state: 'quiet' | 'preplay' | 'erupting';
}

/** Metres from the vent within which falling water and spray close the ground. */
export const splashRadius = (g: Pick<GeyserDef, 'height'>): number => clamp(g.height * 0.45, 6, 28);

export class GeyserClock {
  private readonly vents: Vent[] = [];

  /**
   * Visitors plan a day around the board at the visitor centre, so on arrival the first eruption of a
   * predicted geyser is due within the half hour. For those that go every day or two the odds are raised: on one visit
   * in three it is soon. The rest keep their real odds, for Steamboat about once in six hundred visits.
   */
  constructor(defs: readonly GeyserDef[], seed: number, now: number) {
    for (const def of defs) {
      const habit = habitOf(def);
      const r = rng(seed ^ hash(def.id));
      const often = habit.every <= HOUR;
      const planned = habit.window !== null || often;
      // Even a slow player is near the green by then: arrive() lets it go sooner.
      const lead =
        def.due === 'green'
          ? (8 + 3 * r()) * MIN
          : def.due === 'tee'
            ? (1 + 2 * r()) * MIN
            : planned
              ? Math.min(habit.every, 28 * MIN) * (0.12 + 0.88 * r())
              : r() < (habit.every < SELDOM ? 0.35 : 0)
                ? (6 + 30 * r()) * MIN
                : habit.every * r();
      const v: Vent = { def, habit, r, list: [], state: 'quiet' };
      v.list.push(this.one(v, now + lead));
      this.vents.push(v);
    }
    // A linked pair keeps its order: the indicator runs, then the big one goes.
    for (const v of this.vents) {
      const first = v.habit.after && this.find(v.habit.after.id);
      if (first) first.list = [{ start: v.list[0]!.start - v.habit.after!.lead, end: v.list[0]!.start + 60 }];
    }
  }

  /**
   * The ball has come to the green. A vent that is planned for this moment (`due` in the design file) goes a few
   * seconds from now, and stands while the player putts; one that has begun already is left alone.
   */
  arrive(t: number): void {
    for (const v of this.vents) {
      const e = v.list[0]!;
      if (v.def.due !== 'green' || v.list.length > 1 || e.start < t + 10) continue;
      v.list[0] = { start: t + 10, end: t + 10 + Math.max(e.end - e.start, 0.8 * v.habit.lasts[1]) };
    }
  }

  private find(id: string): Vent | undefined {
    return this.vents.find((v) => v.def.id === id || slug(v.def.id) === id || slug(v.def.name) === id);
  }

  private one(v: Vent, start: number): Eruption {
    const [a, b] = v.habit.lasts;
    return { start, end: start + a + (b - a) * v.r() };
  }

  /** Eruption under way at `t`, or the next one. */
  private at(v: Vent, t: number): Eruption {
    let e = v.list[v.list.length - 1]!;
    while (e.end < t) {
      const gap = Math.max(v.habit.every * 0.35, v.habit.every + gauss(v.r) * v.habit.spread);
      v.list.push((e = this.one(v, e.start + gap)));
    }
    for (let i = v.list.length - 1; i > 0 && v.list[i - 1]!.end >= t; i--) e = v.list[i - 1]!;
    return e;
  }

  get ids(): string[] {
    return this.vents.map((v) => v.def.id);
  }

  /** Height of the column as a share of its full height. */
  power(id: string, t: number): number {
    const v = this.vents.find((x) => x.def.id === id);
    if (!v) return 0;
    const e = this.at(v, t);
    if (t < e.start) return 0;
    const len = e.end - e.start;
    const u = (t - e.start) / len;
    const rise = smooth(0, Math.min(18, len * 0.3), t - e.start);
    // Full for the first third, then it sinks; pulses all the way.
    const body = 1 - 0.55 * smooth(0.3, 0.95, u);
    const pulse = 0.88 + 0.12 * Math.sin(t * 1.7 + v.def.at[0]) * Math.sin(t * 0.61);
    return clamp(rise * body * pulse * (1 - smooth(0.95, 1, u)), 0, 1);
  }

  preplay(id: string, t: number): boolean {
    const v = this.vents.find((x) => x.def.id === id);
    if (!v) return false;
    const e = this.at(v, t);
    return t < e.start && t > e.start - v.habit.preplay;
  }

  /** Seconds away: "Wait for it" goes to this moment, also at a vent that gives no sign. */
  soon(id: string, t: number): boolean {
    const v = this.vents.find((x) => x.def.id === id);
    const s = v ? this.at(v, t).start - t : 0;
    return s > 0 && s < 10;
  }

  erupting(t: number): GeyserDef[] {
    return this.vents.filter((v) => this.at(v, t).start <= t).map((v) => v.def);
  }

  /** What changed since the last call. */
  step(t: number): GeyserEvent[] {
    const out: GeyserEvent[] = [];
    for (const v of this.vents) {
      const e = this.at(v, t);
      const now = t >= e.start ? 'erupting' : t > e.start - v.habit.preplay ? 'preplay' : 'quiet';
      if (now === v.state) continue;
      if (v.state === 'erupting') out.push({ id: v.def.id, kind: 'ended' });
      if (now === 'erupting') out.push({ id: v.def.id, kind: 'began' });
      else if (now === 'preplay') out.push({ id: v.def.id, kind: 'preplay' });
      v.state = now;
    }
    return out;
  }

  /** Soonest start or end after `t`. The start of a vent that seldom goes is nobody's business. */
  next(t: number): Turn | null {
    let best: Turn | null = null;
    for (const v of this.vents) {
      const e = this.at(v, t);
      const kind = e.start > t ? 'start' : 'end';
      if (kind === 'start' && v.habit.every >= SELDOM) continue;
      const at = kind === 'start' ? e.start : e.end;
      if (!best || at < best.at) best = { id: v.def.id, name: v.def.name, kind, at };
    }
    return best;
  }

  /** The vent that runs before a big one, while the big one is still to come. */
  sign(id: string, t: number): string | null {
    const v = this.vents.find((x) => x.def.id === id);
    const first = v?.habit.after && this.find(v.habit.after.id);
    return first && this.at(first, t).start <= t && this.at(v, t).start > t ? first.def.name : null;
  }

  /**
   * The vent worth talking about, and the moment that "Wait" goes to: a big one whose sign has begun; or the tallest
   * that is running or splashing; or else whatever comes next.
   */
  watch(t: number): Turn | null {
    const turn = (v: Vent): Turn => {
      const e = this.at(v, t);
      const kind = e.start > t ? 'start' : 'end';
      return { id: v.def.id, name: v.def.name, kind, at: kind === 'start' ? e.start : e.end };
    };
    const big = this.vents.find((v) => this.sign(v.def.id, t));
    if (big) return turn(big);
    const busy = this.vents.filter((v) =>
      v.habit.every < SELDOM ? this.at(v, t).start - v.habit.preplay < t : this.at(v, t).start <= t,
    );
    const tall = busy.sort((a, b) => b.def.height - a.def.height)[0];
    return tall ? turn(tall) : this.next(t);
  }

  /** What the board at the visitor centre would say. Never the true second. */
  forecast(id: string, t: number): { next: number; window: number; name: string } | null {
    const v = this.vents.find((x) => x.def.id === id);
    if (!v) return null;
    const e = this.at(v, t);
    const w = v.habit.window ?? (v.habit.every <= HOUR ? v.habit.spread * 1.2 : null);
    const running = v.habit.after && this.find(v.habit.after.id);
    if (running && this.at(running, t).start <= t)
      return { next: this.at(running, t).start + v.habit.after!.lead, window: 6 * MIN, name: v.def.name };
    if (w === null) return null;
    // The prediction is off by a steady amount for each eruption.
    const off = (rng(hash(`${id}${Math.round(e.start)}`))() - 0.5) * w;
    return { next: Math.max(t + 30, e.start + off), window: w, name: v.def.name };
  }
}

const minutes = (s: number) => Math.max(1, Math.round(s / 60));
const longer = (s: number) => (s < 90 * 60 ? `${minutes(s)} min` : `${Math.round(s / 3600)} h`);

/** One line for the geyser strip. The graph's words win when it has some. */
export function notice(
  clock: GeyserClock,
  id: string,
  name: string,
  t: number,
  graph: Forecast | null,
): string {
  if (clock.power(id, t) > 0 || clock.erupting(t).some((g) => g.id === id)) return `${name} is erupting`;
  const sign = clock.sign(id, t);
  if (sign) return graph?.signs[0]?.text ?? `${sign} is running. ${name} should follow`;
  const f = clock.forecast(id, t);
  if (!clock.preplay(id, t) && clock.soon(id, t)) return `${name}, any moment now`;
  if (clock.preplay(id, t)) return `${name} is splashing, any minute now`;
  if (!f) return `${name} is quiet. Nobody can say for how long`;
  const s = f.next - t;
  if (f.window > s * 0.8) return `${name} some time in the next ${longer(s + f.window)}`;
  return `${name} in about ${longer(s)}, give or take ${longer(f.window)}`;
}
