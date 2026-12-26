/**
 * Short sounds made in code: ball, club, cup, sand, water, wood and the few interface sounds.
 * Struck things are sums of damped sines (the modes of the thing) plus a little shaped noise.
 */
import type { ShotEventKind } from '../physics/types.ts';

export type StrikeKind = 'strike-wood' | 'strike-iron' | 'strike-wedge' | 'strike-putter';
/** What a poor strike adds to the sound of the club: the ground before the ball, or the edge of the club on it. */
export type MissKind = 'strike-fat' | 'strike-thin';
/** Marks on the way back: the power that is marked, all of the swing, and the turn at the top. */
export type MarkKind = 'ui-mark' | 'ui-full' | 'ui-top';
export type SoundKind = ShotEventKind | StrikeKind | MissKind | MarkKind | 'ui-tick' | 'ui-page' | 'found';
export type Synth = SoundKind | 'hooves' | 'wash';

/** Small seeded generator, so that a sound is the same on every device. */
function dice(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Clip {
  readonly d: Float32Array<ArrayBuffer>;
  readonly sr: number;
  readonly rnd: () => number;
  constructor(seconds: number, sr: number, rnd: () => number) {
    this.d = new Float32Array(Math.ceil(seconds * sr));
    this.sr = sr;
    this.rnd = rnd;
  }

  /** Damped sine: `tau` is the time to fall by a factor e. `drop` bends the pitch down (or up, below 0) as it dies. */
  ring(at: number, hz: number, amp: number, tau: number, drop = 0): this {
    const { d, sr } = this;
    const from = Math.round(at * sr);
    const n = Math.min(d.length - from, Math.ceil(tau * 7 * sr));
    const fade = Math.exp(-1 / (tau * sr));
    const w = (6.2832 * hz) / sr;
    let e = amp;
    let ph = 0;
    // A steady pitch needs no sine: turn a pointer by the same angle every sample.
    const [cw, sw] = [Math.cos(w), Math.sin(w)];
    let [co, si] = [1, 0];
    for (let i = 0; i < n; i++) {
      if (drop) si = Math.sin((ph += w * (1 - drop * (1 - e / amp))));
      else [co, si] = [co * cw - si * sw, si * cw + co * sw];
      e *= fade;
      // A tenth of a millisecond of attack: a click, not a step.
      d[from + i]! += e * si * (i * 9000 < sr ? (i * 9000) / sr : 1);
    }
    return this;
  }

  /** Noise between two frequencies under an envelope: `env(t)` in seconds from `at`. */
  noise(at: number, seconds: number, lo: number, hi: number, amp: number, env: (t: number) => number): this {
    const { d, sr, rnd } = this;
    const from = Math.round(at * sr);
    const n = Math.min(d.length - from, Math.ceil(seconds * sr));
    // Two state-variable filters in a row: high-pass, then low-pass.
    const g1 = Math.tan((Math.PI * Math.min(lo, sr * 0.45)) / sr);
    const g2 = Math.tan((Math.PI * Math.min(hi, sr * 0.45)) / sr);
    const k = 1.35;
    const a1 = 1 / (1 + g1 * (g1 + k));
    const a2 = 1 / (1 + g2 * (g2 + k));
    let [b1, l1, b2, l2] = [0, 0, 0, 0];
    // Narrow bands hold less of the noise: level by width, so `amp` means the same everywhere.
    const level = amp * Math.sqrt((sr * 0.5) / Math.max(200, hi - lo)) * 0.6;
    for (let i = 0; i < n; i++) {
      const x = rnd() * 2 - 1;
      const v1 = (b1 + g1 * (x - l1)) * a1;
      const w1 = l1 + g1 * v1;
      b1 = 2 * v1 - b1;
      l1 = 2 * w1 - l1;
      const high = x - k * v1 - w1;
      const v2 = (b2 + g2 * (high - l2)) * a2;
      const w2 = l2 + g2 * v2;
      b2 = 2 * v2 - b2;
      l2 = 2 * w2 - l2;
      d[from + i]! += level * w2 * env(i / sr);
    }
    return this;
  }

  /** Peak to `top`, and the last few milliseconds to zero. */
  done(top = 0.85): Float32Array<ArrayBuffer> {
    const { d } = this;
    let p = 1e-6;
    for (const v of d) p = Math.max(p, Math.abs(v));
    const tail = Math.min(d.length, Math.round(this.sr * 0.008));
    for (let i = 0; i < d.length; i++) d[i]! *= (top / p) * Math.min(1, (d.length - i) / tail);
    return d;
  }
}

const decay =
  (tau: number, attack = 0.0005) =>
  (t: number) =>
    Math.min(1, t / attack) * Math.exp(-t / tau);

/** Water closing over a ball: the hole snaps shut and the trapped air rings upward. */
function plunk(c: Clip, at: number, hz: number, amp: number): void {
  c.ring(at, hz, amp, 0.028, -0.9).ring(at + 0.004, hz * 1.62, amp * 0.3, 0.016, -0.7);
}

const MAKE: Record<Exclude<Synth, 'rest' | 'out'>, [seconds: number, (c: Clip) => void]> = {
  'strike-wood': [
    0.3,
    (c) => {
      const r = 0.985 + c.rnd() * 0.03;
      c.noise(0, 0.004, 900, 14000, 0.9, decay(0.0008, 0.0001));
      c.ring(0, 215 * r, 0.5, 0.02, 0.3)
        .ring(0, 720 * r, 0.42, 0.015)
        .ring(0, 1580 * r, 0.36, 0.012);
      c.ring(0, 3340 * r, 0.52, 0.03)
        .ring(0.0002, 4410 * r, 0.42, 0.024)
        .ring(0.0002, 6080 * r, 0.22, 0.014)
        .ring(0, 7900 * r, 0.1, 0.008);
      c.noise(0.002, 0.09, 1800, 9000, 0.12, decay(0.022, 0.002));
    },
  ],
  'strike-iron': [
    0.32,
    (c) => {
      const r = 0.98 + c.rnd() * 0.04;
      c.noise(0, 0.004, 1200, 15000, 0.95, decay(0.0007, 0.0001));
      c.ring(0, 1240 * r, 0.42, 0.009)
        .ring(0, 2170 * r, 0.42, 0.011)
        .ring(0, 2960 * r, 0.34, 0.012)
        .ring(0, 5230 * r, 0.2, 0.008);
      // The club meets the turf a moment after the ball.
      c.ring(0.0025, 128 * r, 0.75, 0.042, 0.35);
      c.noise(0.003, 0.16, 120, 1500, 0.4, decay(0.035, 0.004)).noise(
        0.006,
        0.2,
        1500,
        6500,
        0.07,
        decay(0.05, 0.012),
      );
    },
  ],
  'strike-wedge': [
    0.4,
    (c) => {
      const r = 0.97 + c.rnd() * 0.06;
      c.noise(0, 0.004, 1000, 11000, 0.6, decay(0.0009, 0.0001));
      c.ring(0, 1060 * r, 0.3, 0.007)
        .ring(0, 1890 * r, 0.28, 0.009)
        .ring(0, 3420 * r, 0.14, 0.007);
      c.ring(0.001, 112 * r, 0.85, 0.05, 0.35);
      c.noise(0.001, 0.22, 90, 1200, 0.55, decay(0.045, 0.004)).noise(
        0.004,
        0.3,
        1200,
        5500,
        0.12,
        decay(0.07, 0.02),
      );
    },
  ],
  'strike-putter': [
    0.16,
    (c) => {
      const r = 0.985 + c.rnd() * 0.03;
      c.noise(0, 0.003, 700, 7000, 0.35, decay(0.0009, 0.0002));
      c.ring(0, 420 * r, 0.3, 0.012)
        .ring(0, 1120 * r, 0.6, 0.018)
        .ring(0, 2310 * r, 0.32, 0.014)
        .ring(0, 3890 * r, 0.1, 0.006);
    },
  ],
  // The sole digs in first: a dull thump, tearing turf, and hardly any click.
  'strike-fat': [
    0.34,
    (c) => {
      const r = 0.93 + c.rnd() * 0.14;
      c.ring(0, 84 * r, 1, 0.07, 0.4).ring(0, 171 * r, 0.5, 0.035, 0.3);
      c.noise(0, 0.26, 60, 700, 0.75, decay(0.06, 0.006)).noise(
        0.01,
        0.3,
        700,
        3200,
        0.16,
        decay(0.07, 0.02),
      );
    },
  ],
  // The leading edge on the middle of the ball: a hard, high clack that rings in the shaft.
  'strike-thin': [
    0.24,
    (c) => {
      const r = 0.97 + c.rnd() * 0.06;
      c.noise(0, 0.003, 2500, 15000, 0.9, decay(0.0006, 0.0001));
      c.ring(0, 2780 * r, 0.6, 0.02)
        .ring(0, 4120 * r, 0.5, 0.026)
        .ring(0.0002, 6350 * r, 0.3, 0.018)
        .ring(0, 540 * r, 0.22, 0.03);
    },
  ],
  bounce: [
    0.22,
    (c) => {
      const r = 0.9 + c.rnd() * 0.2;
      c.ring(0, 150 * r, 1, 0.028, 0.45).ring(0, 74 * r, 0.5, 0.045, 0.2);
      c.noise(0, 0.1, 80, 900, 0.5, decay(0.018, 0.001)).noise(
        0.001,
        0.14,
        1400,
        5000,
        0.07,
        decay(0.03, 0.004),
      );
    },
  ],
  hard: [
    0.2,
    (c) => {
      const r = 0.93 + c.rnd() * 0.14;
      c.noise(0, 0.003, 1500, 13000, 0.8, decay(0.0006, 0.0001));
      c.ring(0, 340 * r, 0.4, 0.012, 0.2)
        .ring(0, 1720 * r, 0.5, 0.007)
        .ring(0, 2650 * r, 0.55, 0.009)
        .ring(0, 4380 * r, 0.35, 0.006);
      c.noise(0.004, 0.09, 2500, 9000, 0.06, decay(0.02, 0.003));
    },
  ],
  sand: [
    0.34,
    (c) => {
      c.ring(0, 105, 0.4, 0.03, 0.4);
      c.noise(0, 0.2, 350, 2600, 0.8, decay(0.045, 0.003));
      // Grains landing after the splash.
      for (let i = 0; i < 26; i++)
        c.noise(0.03 + c.rnd() ** 1.4 * 0.24, 0.02, 2200, 8500, 0.05 + 0.1 * c.rnd(), decay(0.003, 0.0008));
      c.noise(0.02, 0.3, 1800, 7000, 0.1, decay(0.09, 0.02));
    },
  ],
  // A small wave of the lake: it draws itself up, topples along its length, runs up the gravel and drains away.
  wash: [
    3.6,
    (c) => {
      const top = 0.7 + c.rnd() * 0.25;
      const hump = (at: number, up: number, down: number) => (t: number) =>
        t < at ? Math.exp(-(((t - at) / up) ** 2)) : Math.exp(-(((t - at) / down) ** 1.3));
      c.noise(0, 2.4, 70, 420, 0.5, hump(top, 0.34, 0.5));
      c.noise(0.2, 2.4, 380, 2100, 0.62, hump(top - 0.1, 0.22, 0.55));
      c.noise(0.3, 3, 1800, 7000, 0.26, hump(top + 0.12, 0.3, 0.85));
      // Pebbles and trapped air tick as the water sinks back between them.
      for (let k = 0; k < 70; k++) {
        const at = top + 0.35 + 2.2 * c.rnd() ** 1.5;
        c.ring(
          at,
          900 + 3400 * c.rnd() ** 1.4,
          0.05 * c.rnd() * Math.exp(-(at - top) / 1.3),
          0.004 + 0.012 * c.rnd(),
          -0.4,
        );
      }
    },
  ],
  splash: [
    0.75,
    (c) => {
      c.noise(0, 0.12, 300, 5200, 0.55, decay(0.022, 0.002));
      c.noise(0.05, 0.6, 1300, 7500, 0.32, decay(0.11, 0.03));
      plunk(c, 0.055 + c.rnd() * 0.015, 330 + c.rnd() * 90, 0.95);
      plunk(c, 0.14 + c.rnd() * 0.04, 560 + c.rnd() * 200, 0.4);
      for (let i = 0; i < 9; i++)
        plunk(c, 0.18 + c.rnd() ** 0.8 * 0.42, 900 + c.rnd() * 1700, 0.04 + 0.13 * c.rnd());
    },
  ],
  scald: [
    1.5,
    (c) => {
      c.noise(0, 0.12, 300, 4500, 0.5, decay(0.02, 0.002));
      plunk(c, 0.05, 300 + c.rnd() * 80, 0.8);
      plunk(c, 0.15, 520 + c.rnd() * 160, 0.4);
      // Hiss of steam, breaking up as it dies.
      let gust = 1;
      c.noise(0.05, 1.4, 3200, 12000, 0.34, (t) => {
        if (c.rnd() < 0.0015) gust = 0.55 + 0.75 * c.rnd();
        return gust * Math.min(1, t / 0.06) * Math.exp(-t / 0.36);
      });
      for (let i = 0; i < 16; i++) plunk(c, 0.2 + c.rnd() * 1.0, 420 + c.rnd() * 900, 0.05 + 0.15 * c.rnd());
    },
  ],
  trunk: [
    0.3,
    (c) => {
      const r = 0.88 + c.rnd() * 0.24;
      c.noise(0, 0.004, 700, 9000, 0.7, decay(0.0009, 0.0001));
      c.ring(0, 228 * r, 0.75, 0.034, 0.05)
        .ring(0, 517 * r, 0.7, 0.024)
        .ring(0, 905 * r, 0.5, 0.016)
        .ring(0, 1480 * r, 0.36, 0.01)
        .ring(0, 2240 * r, 0.2, 0.006);
      c.noise(0.002, 0.06, 500, 3000, 0.12, decay(0.014, 0.001));
    },
  ],
  canopy: [
    0.7,
    (c) => {
      let puff = 0.5;
      c.noise(0, 0.65, 1700, 9000, 0.4, (t) => {
        if (c.rnd() < 0.002) puff = 0.25 + 0.9 * c.rnd();
        return puff * Math.min(1, t / 0.012) * Math.exp(-t / 0.15);
      });
      for (let i = 0; i < 5; i++) {
        const at = 0.005 + c.rnd() ** 1.3 * 0.3;
        c.ring(at, 700 + c.rnd() * 1300, 0.35 * c.rnd() + 0.12, 0.006 + 0.006 * c.rnd()).noise(
          at,
          0.004,
          1500,
          9000,
          0.3,
          decay(0.0008, 0.0001),
        );
      }
    },
  ],
  flagstick: [
    0.7,
    (c) => {
      const r = 0.97 + c.rnd() * 0.06;
      const hit = (at: number, a: number) => {
        c.noise(at, 0.003, 1500, 12000, 0.6 * a, decay(0.0006, 0.0001));
        c.ring(at, 318 * r, 0.32 * a, 0.05)
          .ring(at, 1046 * r, 0.5 * a, 0.075)
          .ring(at, 2290 * r, 0.42 * a, 0.09)
          .ring(at, 3870 * r, 0.24 * a, 0.05)
          .ring(at, 5620 * r, 0.12 * a, 0.025);
      };
      hit(0, 1);
      // The stick knocks about in the cup.
      hit(0.047 + c.rnd() * 0.02, 0.28);
      hit(0.118 + c.rnd() * 0.03, 0.12);
    },
  ],
  lip: [
    0.2,
    (c) => {
      const r = 0.96 + c.rnd() * 0.08;
      c.ring(0, 505 * r, 0.6, 0.022)
        .ring(0, 1330 * r, 0.6, 0.02)
        .ring(0, 2080 * r, 0.3, 0.012)
        .noise(0, 0.003, 800, 7000, 0.3, decay(0.0008, 0.0002));
    },
  ],
  holed: [
    0.85,
    (c) => {
      // Down the side, onto the bottom, and to rest: each knock sooner and softer than the last.
      let at = 0;
      let gap = 0.105 + c.rnd() * 0.02;
      let a = 0.8;
      for (let i = 0; i < 7; i++) {
        const r = 0.94 + c.rnd() * 0.12;
        c.noise(at, 0.003, 700, 6500, 0.35 * a, decay(0.0008, 0.0002));
        c.ring(at, 246 * r, 0.55 * a, 0.045)
          .ring(at, 492 * r, 0.6 * a, 0.05)
          .ring(at, 1310 * r, 0.5 * a, 0.032)
          .ring(at, 1960 * r, 0.26 * a, 0.02)
          .ring(at, 3050 * r, 0.1 * a, 0.01);
        at += gap;
        gap *= 0.7;
        a *= i ? 0.66 : 1.15;
      }
    },
  ],
  herd: [
    0.3,
    (c) => {
      c.ring(0, 96, 1, 0.045, 0.35)
        .ring(0, 190, 0.4, 0.02, 0.2)
        .noise(0, 0.16, 100, 900, 0.5, decay(0.03, 0.003));
    },
  ],
  hooves: [
    2.4,
    (c) => {
      for (let g = 0; g < 5; g++) {
        const pace = 0.23 + c.rnd() * 0.08;
        const start = c.rnd() * 0.3;
        for (let at = start; at < 2.1; at += pace * (0.9 + 0.2 * c.rnd())) {
          const a = (0.25 + 0.5 * c.rnd()) * Math.exp(-at / 1.1) * Math.min(1, 0.35 + at * 2);
          c.ring(at, 78 + 45 * c.rnd(), a, 0.032, 0.35).noise(
            at,
            0.06,
            150,
            1300,
            0.28 * a,
            decay(0.014, 0.002),
          );
        }
      }
    },
  ],
  geyser: [
    2.2,
    (c) => {
      let surge = 1;
      c.noise(0, 2.1, 90, 1500, 0.8, (t) => (1 - Math.exp(-t / 0.16)) * Math.exp(-t / 0.8));
      c.noise(0.05, 2.1, 1500, 9000, 0.35, (t) => {
        if (c.rnd() < 0.0008) surge = 0.6 + 0.8 * c.rnd();
        return surge * (1 - Math.exp(-t / 0.22)) * Math.exp(-t / 0.7);
      });
      c.ring(0, 62, 0.6, 0.22, 0.3);
    },
  ],
  building: [
    0.45,
    (c) => {
      const r = 0.92 + c.rnd() * 0.16;
      const hit = (at: number, a: number) => {
        c.noise(at, 0.004, 600, 8000, 0.6 * a, decay(0.001, 0.0001));
        c.ring(at, 172 * r, 0.8 * a, 0.05, 0.08)
          .ring(at, 388 * r, 0.6 * a, 0.034)
          .ring(at, 742 * r, 0.42 * a, 0.022)
          .ring(at, 1240 * r, 0.3 * a, 0.012);
      };
      hit(0, 1);
      hit(0.13 + 0.05 * c.rnd(), 0.22);
    },
  ],
  'ui-tick': [
    0.06,
    (c) => {
      c.ring(0, 1180, 0.5, 0.005).ring(0, 2360, 0.16, 0.003).ring(0, 410, 0.3, 0.007);
    },
  ],
  // Three marks that differ in pitch and number, so that they can be told apart without looking.
  'ui-mark': [0.09, (c) => void c.ring(0, 1760, 0.6, 0.012).ring(0, 3520, 0.18, 0.006)],
  'ui-full': [
    0.13,
    (c) => void c.ring(0, 990, 0.5, 0.009).ring(0.055, 990, 0.55, 0.012).ring(0.055, 1980, 0.15, 0.006),
  ],
  'ui-top': [0.1, (c) => void c.ring(0, 392, 0.7, 0.016, 0.2).ring(0, 784, 0.2, 0.008)],
  'ui-page': [
    0.34,
    (c) => {
      let grain = 1;
      // A sheet lifts, turns, and lies down.
      c.noise(0, 0.33, 1100, 7500, 0.6, (t) => {
        if (c.rnd() < 0.006) grain = 0.35 + 0.9 * c.rnd();
        const lift = Math.exp(-(((t - 0.07) / 0.035) ** 2));
        const lay = 0.75 * Math.exp(-(((t - 0.21) / 0.04) ** 2));
        return grain * (lift + lay + 0.12);
      });
      c.ring(0.235, 150, 0.12, 0.018);
    },
  ],
  found: [
    1.7,
    (c) => {
      // Two notes on a wooden bar, a fifth apart.
      const bar = (at: number, hz: number, a: number) =>
        c
          .ring(at, hz, a, 0.34)
          .ring(at, hz * 2.003, a * 0.12, 0.2)
          .ring(at, hz * 3.93, a * 0.22, 0.07)
          .ring(at, hz * 9.2, a * 0.06, 0.018);
      bar(0, 392, 0.75);
      bar(0.15, 587.3, 0.85);
      bar(0.15, 293.7, 0.25);
    },
  ],
};

/** Variants of each sound: the same knock twice in a row is what gives a recording away. */
export const VARIANTS = 4;
const SINGLE: ReadonlySet<Synth> = new Set(['ui-tick', 'ui-mark', 'ui-full', 'ui-top', 'found', 'geyser']);
export const variants = (k: Synth): number => (SINGLE.has(k) ? 1 : VARIANTS);

/** Samples of one sound, or null for events that make none. */
export function synth(kind: Synth, variant: number, sampleRate: number): Float32Array<ArrayBuffer> | null {
  if (kind === 'rest' || kind === 'out') return null;
  const [seconds, make] = MAKE[kind];
  let seed = 17 + variant * 101;
  for (const ch of kind) seed = Math.imul(seed, 31) + ch.charCodeAt(0);
  const c = new Clip(seconds, sampleRate, dice(seed));
  make(c);
  return c.done();
}
