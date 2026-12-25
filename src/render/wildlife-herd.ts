/**
 * Where the animals of a herd stand and what each of them does: graze, look up, rest, walk on. No rendering here.
 * Everything follows from the herd's id and the time stepped, so a herd is the same on every visit.
 */
import type { Hole } from '../course/hole.ts';
import { Surface } from '../course/surfaces.ts';
import type { XZ } from '../course/types.ts';
import { Body, STYLES, wrap, type Ground, type Intent, type Rig } from './wildlife-motion.ts';

export interface Kind {
  name: string;
  /** Share of the herd, and at least this many when the herd has room. */
  share: number;
  min?: number;
  /** Young ones stay by a grown one. */
  young?: boolean;
}

export interface Species {
  kinds: Kind[];
  /** Metres between neighbours, nose to tail. */
  gap: number;
  /** Steepest ground, rise over run. */
  steep: number;
  /** Share of time grazing, lying, standing. */
  graze: number;
  rest: number;
  /** How alike they face, radians of spread. */
  spread: number;
}

export const SPECIES: Record<string, Species> = {
  bison: {
    kinds: [
      { name: 'cow', share: 0.5 },
      { name: 'bull', share: 0.28, min: 1 },
      { name: 'calf', share: 0.22, young: true },
    ],
    gap: 3.4,
    steep: 0.38,
    graze: 0.6,
    rest: 0.26,
    spread: 0.5,
  },
  elk: {
    kinds: [
      { name: 'cow', share: 0.86 },
      { name: 'bull', share: 0.14, min: 1 },
    ],
    gap: 2.9,
    steep: 0.45,
    graze: 0.58,
    rest: 0.24,
    spread: 0.6,
  },
  pronghorn: {
    kinds: [
      { name: 'doe', share: 0.68 },
      { name: 'buck', share: 0.32, min: 1 },
    ],
    gap: 2.6,
    steep: 0.4,
    graze: 0.6,
    rest: 0.2,
    spread: 0.7,
  },
  bighorn: {
    kinds: [
      { name: 'ewe', share: 0.6 },
      { name: 'ram', share: 0.4, min: 1 },
    ],
    gap: 2.0,
    steep: 1.0,
    graze: 0.45,
    rest: 0.35,
    spread: 1.1,
  },
};

/** Small repeatable generator, one per herd. */
export function random(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The ground as an animal sees it. */
export interface Site {
  y: Ground;
  /** 0 = will not stand here, 1 = good grazing. */
  worth(x: number, z: number, steep: number): number;
  /** Can walk through: not a tree trunk, not deep water, not a wall. */
  open(x: number, z: number, steep: number): boolean;
}

const GRAZING: Partial<Record<number, number>> = {
  [Surface.meadow]: 1,
  [Surface.rough]: 0.9,
  [Surface.sage]: 0.75,
  [Surface.firstCut]: 0.5,
  [Surface.fairway]: 0.45,
  [Surface.forest]: 0.3,
  [Surface.rock]: 0.12,
  [Surface.scree]: 0.12,
  [Surface.gravel]: 0.05,
};
const CLOSED: ReadonlySet<number> = new Set([
  Surface.hotwater,
  Surface.mat,
  Surface.boardwalk,
  Surface.green,
  Surface.sand,
  Surface.tee,
]);

export function site(hole: Hole): Site {
  const g = hole.ground;
  const slope = (x: number, z: number) => {
    const [, a, b] = g.sample(x, z);
    return Math.hypot(a, b);
  };
  const tree = (x: number, z: number, r: number) => {
    let hit = false;
    hole.trees.near(x, z, r, () => (hit = true));
    return hit;
  };
  const wet = (x: number, z: number) => hole.surfaceAt(x, z) === Surface.water;
  return {
    y: (x, z) => {
      const y = g.height(x, z);
      if (!wet(x, z)) return y;
      // The land model ends at the water's surface. Wading depth, shelving from the bank.
      let deep = 0;
      for (const [a, b] of [
        [1.5, 0],
        [-1.5, 0],
        [0, 1.5],
        [0, -1.5],
      ] as const)
        if (wet(x + a, z + b)) deep += 0.13;
      return y - deep;
    },
    worth: (x, z, steep) => {
      if (!g.contains(x, z, 6)) return 0;
      const s = hole.surfaceAt(x, z);
      const w = GRAZING[s] ?? 0;
      if (!w || slope(x, z) > steep) return 0;
      if (
        hole.distance('green', x, z) > -7 ||
        hole.distance('tee', x, z) > -5 ||
        hole.distance('sand', x, z) > -1.5
      )
        return 0;
      for (let a = 0; a < 6; a++) {
        const c = GRAZING[hole.surfaceAt(x + 1.8 * Math.cos(a), z + 1.8 * Math.sin(a))];
        if (!c) return 0;
      }
      return tree(x, z, 2.4) ? 0 : w;
    },
    open: (x, z, steep) =>
      g.contains(x, z, 4) &&
      !CLOSED.has(hole.surfaceAt(x, z)) &&
      slope(x, z) < steep * 1.5 &&
      !tree(x, z, 1.3),
  };
}

type Doing = 'graze' | 'stand' | 'look' | 'rest' | 'walk';

export class Animal {
  readonly body: Body;
  readonly kind: number;
  readonly young: boolean;
  /** Its own patch of the herd's ground. */
  home: XZ;
  doing: Doing = 'graze';
  /** Seconds left of what it does. */
  left = 0;
  goal: XZ | null = null;
  /** Seconds until it answers an alarm; below zero when there is none. */
  wait = -1;
  readonly want: Intent = { speed: 0, psi: 0, graze: 0, alert: 0, look: 0, lie: 0, chew: 0 };
  /** Coat: brightness and warmth, 0-1 random. */
  readonly shade: number;
  readonly warm: number;
  stuck = 0;
  /** Heading it walks on, and seconds until it looks where it is going again. */
  course = 0;
  blink = 0;

  constructor(body: Body, kind: number, young: boolean, home: XZ, shade: number, warm: number) {
    this.body = body;
    this.kind = kind;
    this.young = young;
    this.home = home;
    this.shade = shade;
    this.warm = warm;
  }
}

/** Spots for n animals around a point: loose knots with room between, on ground they would choose. */
export function spots(
  n: number,
  at: XZ,
  radius: number,
  gap: number,
  steep: number,
  s: Site,
  rnd: () => number,
): XZ[] {
  const out: XZ[] = [];
  const knots: XZ[] = [];
  const good = (x: number, z: number, d: number) => {
    if (Math.hypot(x - at[0], z - at[1]) > radius) return 0;
    for (const p of out) if (Math.hypot(p[0] - x, p[1] - z) < d) return 0;
    return s.worth(x, z, steep);
  };
  const m = Math.max(1, Math.round(n / 6));
  for (let i = 0; i < 400 && knots.length < m; i++) {
    const r = radius * 0.88 * Math.sqrt(rnd());
    const a = rnd() * 6.2832;
    const x = at[0] + r * Math.cos(a);
    const z = at[1] + r * Math.sin(a);
    if (
      s.worth(x, z, steep) > rnd() * 0.8 &&
      knots.every((k) => Math.hypot(k[0] - x, k[1] - z) > (radius * 1.1) / Math.sqrt(m))
    )
      knots.push([x, z]);
    if (i % 60 === 59 && !knots.length) knots.push([x, z]);
  }
  for (let i = 0; i < n * 160 && out.length < n; i++) {
    const k = knots[Math.floor(rnd() * knots.length)] ?? at;
    // Far more tries near the knots; the last ones take any place inside the circle, then a little beyond.
    const late = i > n * 70;
    const wide = late ? radius : Math.min(radius, gap * (1.1 + Math.sqrt(n / m) * 0.75));
    const r = wide * (late ? Math.sqrt(rnd()) : Math.sqrt(-Math.log(1 - rnd() * 0.93)) * 0.72);
    const a = rnd() * 6.2832;
    const c = late ? at : k;
    const x = c[0] + r * Math.cos(a);
    const z = c[1] + r * Math.sin(a);
    if (good(x, z, gap * (late ? 0.75 : 0.85 + rnd() * 0.5)) > rnd() * 0.6) out.push([x, z]);
  }
  return out;
}

const pick = (rnd: () => number, a: number, b: number) => a + (b - a) * rnd();
/** Turn that faces along (dx, dz). */
const facing = (dx: number, dz: number) => Math.atan2(-dz, dx);

export class Herd {
  readonly id: string;
  readonly species: string;
  readonly spec: Species;
  readonly animals: Animal[] = [];
  at: XZ;
  radius: number;
  private readonly site: Site;
  private readonly rnd: () => number;
  /** The way most of them face while grazing. */
  private way: number;
  /** Where an alarm came from. */
  private alarm: XZ | null = null;
  private calm = 0;

  constructor(id: string, species: string, count: number, at: XZ, radius: number, rigs: Rig[], s: Site) {
    this.id = id;
    this.species = species;
    const spec = (this.spec = SPECIES[species]!);
    this.at = [...at];
    this.radius = radius;
    this.site = s;
    const rnd = (this.rnd = random(id));
    this.way = rnd() * 6.2832;
    const kinds = spec.kinds.flatMap((k, i) =>
      Array.from({ length: Math.max(count > 2 ? (k.min ?? 0) : 0, Math.round(count * k.share)) }, () => i),
    );
    // Shares are rounded; the first kind takes up the difference.
    while (kinds.length < count) kinds.unshift(0);
    while (kinds.length > count) kinds.splice(kinds.indexOf(0) < 0 ? 0 : kinds.indexOf(0), 1);
    const grown = kinds.filter((k) => !spec.kinds[k]!.young);
    const young = kinds.filter((k) => spec.kinds[k]!.young);
    for (let i = grown.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [grown[i], grown[j]] = [grown[j]!, grown[i]!];
    }
    const place = spots(grown.length, at, radius, spec.gap, spec.steep, s, rnd);
    const add = (kind: number, p: XZ, psi: number) => {
      const b = new Body(rigs[kind]!, STYLES[species]!, pick(rnd, 0.93, 1.06), rnd());
      b.place(p[0], p[1], psi, s.y);
      const a = new Animal(b, kind, !!spec.kinds[kind]!.young, p, rnd(), rnd());
      this.animals.push(a);
      const r = rnd();
      this.start(
        a,
        r < spec.graze
          ? 'graze'
          : r < spec.graze + spec.rest
            ? 'rest'
            : r < spec.graze + spec.rest + 0.09
              ? 'stand'
              : 'look',
        rnd(),
      );
      b.assume(a.doing === 'graze' ? 1 : 0, a.doing === 'rest' ? 1 : 0, s.y);
    };
    place.forEach((p, i) => add(grown[i]!, p, this.face(rnd)));
    for (const k of young) {
      if (!place.length) break;
      for (let i = 0; i < 40; i++) {
        const m = place[Math.floor(rnd() * place.length)]!;
        const a = rnd() * 6.2832;
        const r = pick(rnd, 1.7, 2.8);
        const p: XZ = [m[0] + r * Math.cos(a), m[1] + r * Math.sin(a)];
        if (
          s.worth(p[0], p[1], spec.steep) &&
          this.animals.every((q) => Math.hypot(q.home[0] - p[0], q.home[1] - p[1]) > 1.6)
        ) {
          add(k, p, this.face(rnd));
          break;
        }
      }
    }
  }

  private face(rnd: () => number): number {
    if (rnd() < 0.16) return rnd() * 6.2832;
    return this.way + (rnd() + rnd() + rnd() - 1.5) * 1.3 * this.spec.spread;
  }

  private start(a: Animal, d: Doing, part = 1): void {
    const r = this.rnd;
    a.doing = d;
    a.goal = null;
    a.left =
      part *
      (d === 'rest'
        ? pick(r, 50, 160)
        : d === 'graze'
          ? pick(r, 14, 50)
          : d === 'look'
            ? pick(r, 3, 8)
            : pick(r, 8, 24));
    const w = a.want;
    w.speed = 0;
    w.graze = d === 'graze' ? 1 : 0;
    w.lie = d === 'rest' ? 1 : 0;
    w.alert = d === 'look' ? 1 : d === 'rest' ? 0.25 + r() * 0.2 : 0;
    w.look = d === 'look' ? pick(r, -0.9, 0.9) : pick(r, -0.25, 0.25);
    w.chew = d === 'graze' || d === 'rest' || (d === 'stand' && r() < 0.6) ? 1 : 0;
    w.psi = a.body.psi;
    if (d === 'stand' && r() < 0.35) a.body.shake = 0;
  }

  /** Go to new ground at a walk; heads up toward `from` first when there was an alarm. */
  move(to: XZ, from: XZ | null): void {
    const r = this.rnd;
    this.alarm = from;
    this.calm = 0;
    const next = spots(this.animals.length, to, this.radius, this.spec.gap, this.spec.steep, this.site, r);
    this.at = [...to];
    this.way = facing(to[0] - this.animals[0]!.body.x, to[1] - this.animals[0]!.body.z) + pick(r, -0.4, 0.4);
    // The nearest to the new ground take its far side, so nobody walks through anybody.
    const dx = to[0] - (from ?? this.animals[0]!.home)[0];
    const dz = to[1] - (from ?? this.animals[0]!.home)[1];
    const along = (p: XZ) => p[0] * dx + p[1] * dz;
    next.sort((a, b) => along(b) - along(a));
    const order = [...this.animals].sort((a, b) => along([b.body.x, b.body.z]) - along([a.body.x, a.body.z]));
    order.forEach((a, i) => {
      a.home = next[i] ?? [to[0] + pick(r, -4, 4), to[1] + pick(r, -4, 4)];
      a.wait = from
        ? Math.min(2.2, Math.hypot(a.body.x - from[0], a.body.z - from[1]) * 0.02) + r() * 0.7
        : r() * 2;
      a.stuck = 0;
    });
  }

  /** True while someone is still on the way. */
  get moving(): boolean {
    return this.animals.some((a) => a.doing === 'walk' || a.wait >= 0);
  }

  update(dt: number): void {
    this.calm += dt;
    for (const a of this.animals) {
      this.think(a, dt);
      a.body.update(dt, a.want, this.site.y);
    }
  }

  private think(a: Animal, dt: number): void {
    const r = this.rnd;
    const b = a.body;
    const w = a.want;
    if (a.wait >= 0) {
      a.wait -= dt;
      if (a.wait < 0) {
        // The alarm reaches it: head up, look, then go.
        this.start(a, 'walk');
        a.goal = a.home;
        a.left = this.alarm ? pick(r, 1.6, 3.6) + (b.lie > 0.5 ? 1.2 : 0) : 0.5;
        w.lie = 0;
        w.graze = 0;
        w.alert = 1;
        w.chew = 0;
        if (this.alarm) w.look = clampLook(wrap(facing(this.alarm[0] - b.x, this.alarm[1] - b.z) - b.psi));
      }
      return;
    }
    a.left -= dt;
    if (a.doing === 'walk') {
      if (a.left > 0) return;
      const goal = a.goal!;
      const dx = goal[0] - b.x;
      const dz = goal[1] - b.z;
      const d = Math.hypot(dx, dz);
      if (d < 1.4 || a.stuck > 25) {
        a.home = [b.x, b.z];
        this.start(a, this.calm < 60 || r() < 0.8 ? 'graze' : 'stand');
        return;
      }
      if ((a.blink -= dt) <= 0) {
        a.blink = 0.12;
        a.course = this.steer(a, facing(dx, dz), d, 0.12);
      }
      w.psi = a.course;
      w.speed =
        STYLES[this.species]!.walk *
        (this.alarm ? 1.22 : 1) *
        Math.min(1, 0.35 + d * 0.12) *
        (0.94 + 0.12 * a.shade) *
        (Math.abs(wrap(w.psi - b.psi)) > 1.2 ? 0.25 : 1);
      w.look = 0;
      w.alert = this.calm < 12 ? 0.6 : 0.15;
      return;
    }
    if (a.doing === 'graze') {
      // A few steps, then a while in one place, head down all along.
      if (a.goal) {
        const dx = a.goal[0] - b.x;
        const dz = a.goal[1] - b.z;
        const d = Math.hypot(dx, dz);
        w.psi = facing(dx, dz);
        w.speed = d < 0.25 ? 0 : 0.22;
        w.graze = 0.9;
        if (d < 0.3 || (a.stuck += dt) > 14) {
          a.goal = null;
          a.stuck = -pick(r, 4, 13);
          w.speed = 0;
          w.graze = 1;
        }
      } else if ((a.stuck += dt) > 0) {
        a.stuck = 0;
        const t = b.psi + pick(r, -0.6, 0.6);
        const l = pick(r, 0.8, 2.2);
        const p: XZ = [b.x + Math.cos(t) * l, b.z - Math.sin(t) * l];
        const out = Math.hypot(p[0] - this.at[0], p[1] - this.at[1]) > this.radius;
        const near = this.animals.some(
          (o) => o !== a && Math.hypot(o.body.x - p[0], o.body.z - p[1]) < this.spec.gap * 0.62,
        );
        if (!out && !near && this.site.worth(p[0], p[1], this.spec.steep) > 0) a.goal = p;
        else {
          a.stuck = -2;
          w.psi = b.psi + pick(r, -0.9, 0.9);
        }
      }
    }
    if (a.left > 0) return;
    const { graze, rest } = this.spec;
    const p = r();
    if (a.doing === 'rest') this.start(a, p < 0.7 ? 'graze' : 'stand');
    else if (a.doing === 'graze') this.start(a, p < 0.62 ? 'look' : p < 0.62 + rest * 0.5 ? 'rest' : 'stand');
    else this.start(a, p < graze + 0.15 ? 'graze' : p < graze + 0.15 + rest * 0.6 ? 'rest' : 'look');
    a.stuck = 0;
  }

  /** Heading that leads to the goal around trunks, pools and each other. */
  private steer(a: Animal, to: number, d: number, dt: number): number {
    const b = a.body;
    let best = to;
    let cost = Infinity;
    const far = Math.min(d, 7);
    for (let i = -4; i <= 4; i++) {
      const t = to + i * 0.36;
      let c = Math.abs(i) * 0.5 + Math.abs(wrap(t - b.psi)) * 0.25;
      for (const l of [1.6, 3.2, far]) {
        const x = b.x + Math.cos(t) * Math.min(l, far);
        const z = b.z - Math.sin(t) * Math.min(l, far);
        if (!this.site.open(x, z, this.spec.steep)) c += 14 / l;
      }
      for (const o of this.animals) {
        if (o === a) continue;
        const ox = o.body.x - b.x;
        const oz = o.body.z - b.z;
        const e = Math.hypot(ox, oz);
        if (e > 5) continue;
        const ahead = Math.cos(t) * ox - Math.sin(t) * oz;
        const side = Math.abs(Math.sin(t) * ox + Math.cos(t) * oz);
        if (ahead > 0 && side < 1.3) c += (2.4 * (5 - e)) / 5;
      }
      if (c < cost) {
        cost = c;
        best = t;
      }
    }
    a.stuck = cost > 6 ? a.stuck + dt : Math.max(0, a.stuck - dt);
    return best;
  }
}

const clampLook = (v: number) => Math.min(Math.max(v, -1.25), 1.25);
