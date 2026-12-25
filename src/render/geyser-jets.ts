/** How each geyser throws its water: the flight of a gout against the air, and one table of habits after photographs. */

export const G = 9.81;
/** Drag of the air on thrown water, per second: compact slugs, loose spray, and the big drops that fall back. */
export const DRAG = { slug: 0.12, spray: 0.42, rain: 0.2 };

/** Launch speed that carries water to height `h` against linear drag `k`. */
export function launchSpeed(h: number, k: number): number {
  let lo = 0;
  let hi = 200;
  for (let i = 0; i < 24; i++) {
    const v = (lo + hi) / 2;
    if (v / k - (G / (k * k)) * Math.log(1 + (k * v) / G) < h) lo = v;
    else hi = v;
  }
  return hi;
}
/** Seconds to the top. */
export const riseTime = (v: number, k: number) => Math.log(1 + (k * v) / G) / k;

/** Seconds from the vent up and back down to `below` metres under it. */
export function flight(v: number, k: number, below = 0): number {
  const y = (t: number) => ((v + G / k) * (1 - Math.exp(-k * t)) - G * t) / k;
  let lo = riseTime(v, k);
  let hi = lo * 4 + 2;
  for (let i = 0; i < 24; i++) {
    const m = (lo + hi) / 2;
    if (y(m) > -below) lo = m;
    else hi = m;
  }
  return hi;
}

/** What flies straightest gets highest, the rest falls back early and thickens the foot: a column with a point. */
export const wander = (share: number): number => 3.4 - 3 * share ** 0.8;

/** Rim of sinter round a vent: radius and height in metres, how much of it warm water stains, 0-1, and if it is broken. */
export type Cone = readonly [radius: number, height: number, warm: number, broken?: true];

/** How a vent throws. Lengths in metres; they grow with the eruption's height where noted. */
export interface Jet {
  /** Bursts from a pool, or a steady column. */
  bursts: boolean;
  /** Sideways speed for each metre a second upward. */
  fan: number;
  /** Half width of the mouth. */
  mouth: number;
  /** Half width of one gout of water as it leaves. */
  gout: number;
  /** Times it has widened, over the first, by the top. */
  swell: number;
  /** By how much of the height the weakest gouts fall short: a straight jet, or a cone that comes to a point. */
  taper: number;
  /** Gouts of water, broken water, drifting spray and showers of falling drops, a second. */
  rate: readonly [number, number, number, number];
  /** How thick the drifting spray is, 0-1. */
  spray: number;
  /** How much the height wavers. */
  surge: number;
  /** Radius of the steam round the column, and how fast it spreads downwind: 1 as for any geyser of the height. */
  steam: number;
  spread: number;
  /** How high it splashes while it fills, in metres. */
  splash: number;
  /** Steam that never stops, as if it threw to this share of its height. */
  idle: number;
  /** The cone it has built, where the survey is too coarse for it. */
  cone?: Cone;
}

/**
 * After the park's descriptions and photographs. Beehive: a cone little more than a metre high works as a nozzle,
 * a straight jet to 40-55 m. Old Faithful: a broader column in surges, 32-56 m, much steam. Castle: a wide spray from
 * a big cone, 23 m. Lion: a slim one, to 20 m. Grand: bursts from a pool, the tallest that are predicted, 60 m.
 * Steamboat: two mouths side by side, over 90 m.
 */
const JETS: Record<string, Partial<Jet>> = {
  beehive: {
    fan: 0.013,
    mouth: 0.2,
    gout: 0.46,
    swell: 1.6,
    taper: 0.5,
    rate: [110, 24, 30, 44],
    spray: 0.4,
    surge: 0.06,
    steam: 0.95,
    spread: 0.72,
  },
  'beehives-indicator': { fan: 0.03, mouth: 0.08, gout: 0.1, spray: 0.5, steam: 0.4, spread: 0.6 },
  'old-faithful': {
    fan: 0.042,
    mouth: 0.5,
    gout: 0.66,
    swell: 1.9,
    taper: 0.66,
    rate: [120, 50, 60, 110],
    spray: 0.62,
    surge: 0.24,
    steam: 1.7,
    // Visitors know them for false starts: three to fifteen metres.
    splash: 14,
    idle: 0.2,
    cone: [2.6, 0.8, 0.3],
  },
  castle: { fan: 0.07, mouth: 0.5, gout: 0.42, swell: 2, taper: 0.62, rate: [80, 34, 44, 60], steam: 1.8 },
  lion: { fan: 0.028, mouth: 0.2, gout: 0.32, swell: 1.8, steam: 1, cone: [1.7, 1.3, 0.4] },
  steamboat: {
    fan: 0.036,
    mouth: 1.5,
    gout: 1.15,
    swell: 2,
    taper: 0.6,
    rate: [130, 50, 60, 90],
    spray: 0.7,
    steam: 4.4,
    spread: 1,
  },
  // It leans out over the river and its water comes down in it.
  riverside: {
    fan: 0.045,
    mouth: 0.35,
    gout: 0.4,
    swell: 1.9,
    taper: 0.55,
    rate: [90, 40, 50, 95],
    spray: 0.6,
    steam: 1.7,
    // Grey blocks like a chair with its back to the bank.
    cone: [1.9, 1.9, 0.25, true],
  },
  grand: { fan: 0.05, mouth: 1.4, gout: 1, swell: 1.9, steam: 2.8 },
};

export function jet(id: string, height: number, fountain: boolean): Jet {
  const tall = Math.min(1.7, 0.45 + height / 60);
  const quiet = { splash: Math.max(1.4, height * 0.15), idle: 0 };
  const plain: Jet = fountain
    ? {
        ...quiet,
        bursts: true,
        fan: 0.07,
        mouth: 0.4 + height * 0.022,
        gout: 0.13 + height * 0.02,
        swell: 1.9,
        taper: 0.5,
        rate: [78 * tall, 30 * tall, 44 * tall, 44 * tall],
        spray: 0.6,
        surge: 0.17,
        steam: 0.5 + height * 0.045,
        spread: 0.9,
      }
    : {
        ...quiet,
        bursts: false,
        fan: 0.026,
        mouth: 0.12 + height * 0.006,
        gout: 0.12 + height * 0.011,
        swell: 1.9,
        taper: 0.5,
        rate: [78 * tall, 30 * tall, 40 * tall, 44 * tall],
        spray: 0.55,
        surge: 0.17,
        steam: 0.4 + height * 0.04,
        spread: 0.9,
      };
  return { ...plain, ...JETS[id] };
}

/** Radius of the cloud `age` seconds downwind. The shader of the plume does the same. */
export const cloudRadius = (age: number, j: Pick<Jet, 'steam' | 'spread'>, height: number): number =>
  j.steam + age ** 0.9 * (0.12 + 0.032 * height) * j.spread;
