/**
 * Everything the player hears. The place comes from field recordings (public/audio, made by
 * tools/audio/build.py), the ball and club from synth.ts. Nothing is loaded or made before unlock(),
 * and each loop only when it first becomes audible.
 */
import { load } from '../course/files.ts';
import type { Hole } from '../course/hole.ts';
import type { V3 } from '../physics/types.ts';
import { shared } from '../render/shared.ts';
import { BANK } from './bank.ts';
import { chorus, singers, type Singer, type Voice } from './calls.ts';
import { PLACES, hear, places, type Heard, type Place, type Spots } from './places.ts';
import { VARIANTS, synth, variants, type SoundKind, type Synth } from './synth.ts';

export type { SoundKind } from './synth.ts';

type LoopName = keyof (typeof BANK)['loops'];

export interface Sound {
  /** Call from a tap, click or key: browsers stay silent until then. Safe to call every time. */
  unlock(): void;
  setHole(hole: Hole | null): void;
  /** Where the camera is and which way it looks, compass degrees. Every frame. */
  listener(pos: V3, forwardDeg: number): void;
  /** One sound. `at` null = inside the head (interface). `strength` 0..1: how hard. */
  play(kind: SoundKind, at: V3 | null, strength: number): void;
  /** How strongly a geyser of the hole is throwing, 0..1, or that it splashes. Every tick, or when it changes. */
  geyser(id: string, at: V3, power: number, splashing?: boolean): void;
  /** An animal or herd is disturbed, or simply speaks. */
  herd(species: string, at: V3): void;
  update(dt: number): void;
  /** 0..1 each. Write to it at any time. */
  volume: { master: number; ambience: number };
  mute(on: boolean): void;
  suspend(): void;
  resume(): void;
  dispose(): void;
}

const SPEED = 335;
/** Splashes before an eruption are heard near the vent, as this share of its power. */
const SPLASH = 0.1;

/**
 * Level of an eruption `d` metres off: `power` 0-1, `loud` 1 for a column of 45 m. Its recording is nearly all low
 * rumble, which the ear hears 7 to 10 dB below wind or river at the same level, so it plays that much above them: the
 * full column of Old Faithful stands over a breeze at the last green, and Riverside beside its river.
 */
export function roar(power: number, loud: number, d: number): number {
  const l = (4.6 * power ** 0.7 * loud * 60) / (60 + d);
  return l > 1 ? 1 + (l - 1) / (1 + (l - 1) * 0.8) : l;
}

/** Seconds between looks at the scene: gains glide in between. */
const TICK = 0.12;

/** Loudness of each one-shot at full strength, and the distance at which it has halved, metres. */
const KIND: Record<Synth, [gain: number, half: number]> = {
  'strike-wood': [0.95, 40],
  'strike-iron': [0.85, 35],
  'strike-wedge': [0.7, 30],
  'strike-putter': [0.62, 18],
  'strike-fat': [0.8, 30],
  'strike-thin': [0.6, 34],
  bounce: [0.75, 26],
  hard: [0.6, 30],
  sand: [0.55, 22],
  splash: [0.95, 38],
  scald: [0.75, 35],
  trunk: [0.85, 45],
  canopy: [0.5, 30],
  flagstick: [0.7, 35],
  lip: [0.5, 14],
  holed: [0.75, 18],
  herd: [0.6, 25],
  hooves: [0.55, 30],
  wash: [0.42, 24],
  geyser: [0.9, 90],
  building: [0.8, 40],
  'ui-tick': [0.22, 1],
  'ui-mark': [0.3, 1],
  'ui-full': [0.3, 1],
  'ui-top': [0.34, 1],
  'ui-page': [0.2, 1],
  found: [0.3, 1],
  rest: [0, 1],
  out: [0, 1],
};

/** Species of hole.json to the recordings there are. Hoofed ones are also heard running. */
const VOICE: Record<string, Voice> = {
  bison: 'bison',
  elk: 'elk',
  crane: 'crane',
  raven: 'raven',
  coyote: 'coyote',
  wolf: 'wolf',
  squirrel: 'squirrel',
};
/** The recordings are all equally loud; the animals are not. */
const LOUD: Record<Voice, number> = {
  elk: 1.2,
  bison: 1.1,
  raven: 0.6,
  crane: 0.95,
  coyote: 1,
  wolf: 1.1,
  meadowlark: 0.5,
  robin: 0.38,
  solitaire: 0.4,
  squirrel: 0.2,
};
const HOOFED = new Set(['bison', 'elk', 'pronghorn', 'bighorn', 'moose', 'deer', 'mule-deer']);

/** Trim of each place against the others, and what plays it. */
const LAYERS: Record<Place, { loop: LoopName; gain: number; top: number }> = {
  river: { loop: 'river', gain: 1.05, top: 9000 },
  stream: { loop: 'stream', gain: 0.9, top: 12000 },
  lake: { loop: 'river', gain: 0.5, top: 1300 },
  falls: { loop: 'falls', gain: 5, top: 9000 },
  spring: { loop: 'spring', gain: 1.9, top: 12000 },
  vent: { loop: 'vent', gain: 0.75, top: 9000 },
  pines: { loop: 'pines', gain: 0.95, top: 14000 },
};

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** One loop going round, with its own tone, place and level. A wide one fills both ears from two points of the loop. */
class Voicing {
  private readonly ctx: BaseAudioContext;
  private readonly gain: GainNode;
  private readonly tone: BiquadFilterNode;
  private readonly pan: StereoPannerNode | null = null;
  private sources: AudioBufferSourceNode[] = [];
  private readonly inputs: AudioNode[] = [];
  readonly loop: LoopName;

  constructor(ctx: BaseAudioContext, to: AudioNode, loop: LoopName, wide: boolean) {
    this.ctx = ctx;
    this.loop = loop;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.Q.value = 0.3;
    this.tone.connect(this.gain).connect(to);
    if (wide) {
      for (const side of [-0.75, 0.75]) {
        const p = ctx.createStereoPanner();
        p.pan.value = side;
        const g = ctx.createGain();
        g.gain.value = 0.75;
        g.connect(p).connect(this.tone);
        this.inputs.push(g);
      }
    } else {
      this.pan = ctx.createStereoPanner();
      this.pan.connect(this.tone);
      this.inputs.push(this.pan);
    }
  }

  get running(): boolean {
    return this.sources.length > 0;
  }

  start(buffer: AudioBuffer, offset: number): void {
    const { pad, length } = BANK.loops[this.loop];
    this.sources = this.inputs.map((to, i) => {
      const s = this.ctx.createBufferSource();
      s.buffer = buffer;
      s.loop = true;
      s.loopStart = pad;
      s.loopEnd = pad + length;
      s.connect(to);
      s.start(0, pad + ((offset + i * 0.47) % 1) * length);
      return s;
    });
  }

  set(level: number, pan: number, top: number, glide = 0.25): void {
    const t = this.ctx.currentTime;
    this.gain.gain.setTargetAtTime(level, t, glide);
    this.pan?.pan.setTargetAtTime(clamp(pan, -1, 1), t, glide);
    this.tone.frequency.setTargetAtTime(clamp(top, 200, this.ctx.sampleRate * 0.45), t, glide);
  }

  stop(): void {
    const t = this.ctx.currentTime;
    this.gain.gain.cancelScheduledValues(t);
    this.gain.gain.setTargetAtTime(0, t, 0.25);
    for (const s of this.sources) s.stop(t + 1.5);
    const last = this.sources[0];
    const drop = () => this.gain.disconnect();
    if (last) last.onended = drop;
    else drop();
    this.sources = [];
  }
}

interface Vent {
  at: V3;
  loud: number;
  fountain: boolean;
  power: number;
  /** Powers on their way to the listener: time of arrival, value. */
  coming: [number, number][];
  voicing: Voicing | null;
}

/** `make` and `random` are for tests. */
export function createSound(
  make: () => AudioContext = () => new AudioContext({ latencyHint: 'interactive' }),
  random: () => number = Math.random,
): Sound {
  const volume = { master: 1, ambience: 1 };
  let ctx: AudioContext | null = null;
  let master!: GainNode;
  let ambience!: GainNode;
  let effects!: GainNode;
  let echo!: GainNode;
  const buffers = new Map<string, AudioBuffer>();
  const loading = new Map<string, Promise<AudioBuffer | null>>();
  const made = new Map<string, AudioBuffer>();

  let hole: Hole | null = null;
  let spots: Record<Place, Spots> | null = null;
  let voices: { s: Singer; due: number }[] = [];
  let birds = 0;
  let quiet = 0;
  let nextWave = 0;
  const layers = new Map<string, Voicing>();
  const vents = new Map<string, Vent>();
  const ear: V3 = [0, 0, 0];
  let facing = 0;
  let heardFrom = false;
  let muted = false;
  let paused = false;
  let told = false;
  let since = TICK;
  let clock = 0;
  let swell = 0;
  const heard: Heard = { level: 0, pan: 0, far: 0, front: 0 };
  let turn = 0;

  // ---- plumbing ----

  function build(): void {
    ctx = make();
    const session = (globalThis.navigator as (Navigator & { audioSession?: { type: string } }) | undefined)
      ?.audioSession;
    // Play alongside the listener's own music rather than stop it.
    if (session) session.type = 'ambient';
    master = ctx.createGain();
    master.gain.value = 0;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -9;
    limit.knee.value = 8;
    limit.ratio.value = 6;
    limit.attack.value = 0.002;
    limit.release.value = 0.2;
    master.connect(limit).connect(ctx.destination);
    ambience = ctx.createGain();
    ambience.gain.value = volume.ambience;
    ambience.connect(master);
    effects = ctx.createGain();
    effects.connect(master);
    // Open country answers late, dull and faint.
    echo = ctx.createGain();
    const room = ctx.createConvolver();
    room.normalize = true;
    room.buffer = valley(ctx);
    const far = ctx.createGain();
    far.gain.value = 0.5;
    echo.connect(room).connect(far).connect(master);
  }

  function valley(c: BaseAudioContext): AudioBuffer {
    const n = Math.round(c.sampleRate * 1.9);
    const b = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < n; i++) {
        const t = i / c.sampleRate;
        // Slopes at a few distances return the sound one after another, over a thin tail.
        const slopes =
          Math.exp(-(((t - 0.19 - ch * 0.02) / 0.05) ** 2)) +
          0.6 * Math.exp(-(((t - 0.46 + ch * 0.03) / 0.09) ** 2)) +
          0.35 * Math.exp(-(((t - 0.95) / 0.16) ** 2));
        const k = 0.35 * Math.exp(-t / 0.5) + 0.08;
        low += k * ((Math.random() * 2 - 1) * (slopes * 0.8 + 0.12 * Math.exp(-t / 0.55)) - low);
        d[i] = low;
      }
    }
    return b;
  }

  async function fetchClip(name: string): Promise<AudioBuffer | null> {
    return ctx!.decodeAudioData(await load(`audio/${name}.mp3`, (r) => r.arrayBuffer()));
  }

  function want(name: string): AudioBuffer | null {
    const b = buffers.get(name);
    if (b) return b;
    if (!loading.has(name)) {
      loading.set(
        name,
        fetchClip(name)
          .then((v) => (v && buffers.set(name, v), v))
          .catch((e: unknown) => {
            // A missing recording leaves a gap in the ambience, nothing worse. It is not asked for again.
            console.warn(e instanceof Error ? e.message : e);
            return null;
          }),
      );
    }
    return null;
  }

  /** Makes the sounds of a shot one by one while nothing happens, so that none is made in the middle of a swing. */
  function* rehearse(): Generator<void> {
    const often: Synth[] = [
      'ui-tick',
      'ui-mark',
      'ui-top',
      'ui-full',
      'strike-wood',
      'strike-iron',
      'strike-wedge',
      'strike-putter',
      'strike-fat',
      'strike-thin',
      'bounce',
      'holed',
      'sand',
      'hard',
      'splash',
      'trunk',
      'canopy',
      'lip',
      'flagstick',
      'ui-page',
      'found',
      'geyser',
      'scald',
      'hooves',
      ...(hole?.json.surf ? (['wash'] as const) : []),
    ];
    for (let v = 0; v < VARIANTS; v++) {
      for (const k of often) {
        if (v >= variants(k)) continue;
        sample(k, v);
        yield;
      }
    }
  }
  let ready: Generator<void> | null = null;

  function sample(kind: Synth, v = Math.floor(random() * variants(kind))): AudioBuffer | null {
    const key = `${kind}${v}`;
    let b = made.get(key);
    if (!b) {
      const d = synth(kind, v, ctx!.sampleRate);
      if (!d) return null;
      b = ctx!.createBuffer(1, d.length, ctx!.sampleRate);
      b.copyToChannel(d, 0);
      made.set(key, b);
    }
    return b;
  }

  /** One clip at a place: later, duller and to one side as distance and direction ask. */
  function shoot(
    b: AudioBuffer,
    at: V3 | null,
    gain: number,
    half: number,
    o: {
      bright?: number;
      rate?: number;
      send?: number;
      offset?: number;
      length?: number;
      bus?: AudioNode;
    } = {},
  ): void {
    const c = ctx!;
    let level = gain;
    let delay = 0;
    let pan = 0;
    let top = 18000;
    if (at) {
      const x = at[0] - ear[0];
      const z = at[2] - ear[2];
      const d = Math.hypot(x, at[1] - ear[1], z);
      const a = (facing * Math.PI) / 180;
      const flat = Math.hypot(x, z);
      level *= half / (half + d);
      delay = Math.min(d / SPEED, 3);
      // Close to the ears there is no side.
      pan = flat > 0.01 ? ((z * Math.sin(a) + x * Math.cos(a)) / flat) * Math.min(1, flat / 4) * 0.85 : 0;
      const behind = flat > 3 && x * Math.sin(a) - z * Math.cos(a) < 0;
      top = (behind ? 11000 : 18000) / (1 + d / 170);
    }
    if (level < 0.0008) return;
    const when = c.currentTime + delay;
    const s = c.createBufferSource();
    s.buffer = b;
    s.playbackRate.value = o.rate ?? 1;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 0.3;
    f.frequency.value = clamp(Math.min(top, o.bright ?? 18000), 300, c.sampleRate * 0.45);
    const g = c.createGain();
    g.gain.value = level;
    const p = c.createStereoPanner();
    p.pan.value = clamp(pan, -1, 1);
    s.connect(f)
      .connect(g)
      .connect(p)
      .connect(o.bus ?? effects);
    let wet: GainNode | null = null;
    if (o.send) {
      wet = c.createGain();
      wet.gain.value = o.send;
      p.connect(wet).connect(echo);
    }
    s.onended = () => {
      p.disconnect();
      wet?.disconnect();
    };
    if (o.length === undefined) s.start(when, o.offset ?? 0);
    else s.start(when, o.offset ?? 0, o.length);
  }

  function call(voice: Voice, at: V3, gain: number): boolean {
    const b = want(voice);
    if (!b) return false;
    const clips = BANK.calls[voice].clips;
    const [start, length] = clips[Math.floor(random() * clips.length)]!;
    const rate = 0.96 + random() * 0.08;
    shoot(b, at, gain * LOUD[voice], 70, {
      offset: Math.max(0, start - 0.03),
      length: length + 0.1,
      rate,
      send: 0.55,
      bus: ambience,
    });
    return true;
  }

  // ---- the place ----

  function layer(key: string, loop: LoopName, level: number, pan: number, top: number, wide = false): void {
    let v = layers.get(key);
    if (!v) {
      if (level < 0.012) return;
      const b = want(loop);
      if (!b) return;
      v = new Voicing(ctx!, ambience, loop, wide);
      v.start(b, random());
      layers.set(key, v);
    }
    v.set(level, pan, top);
  }

  function ambient(): void {
    if (!spots || !heardFrom) return;
    const w = shared.uWind.value;
    const wind = Math.hypot(w.x, w.z);
    let sheltered = 0;
    for (const p of PLACES) {
      if (!spots[p].length) continue;
      const o = LAYERS[p];
      hear(p, spots[p], ear, facing, heard);
      let level = heard.level * o.gain;
      let top = o.top;
      if (p === 'pines') {
        sheltered = Math.min(1, heard.level);
        // The voice of the trees: rises with the wind and brightens with it.
        level = Math.min(1, level) * Math.min(1.5, (wind / 5) ** 1.35);
        top = 1500 + 2200 * wind;
      } else if (p === 'lake') level = Math.min(1, level) * (0.45 + 0.55 * swell);
      // Loud things do not get louder without end.
      if (level > 0.6) level = 0.6 + (level - 0.6) / (1 + (level - 0.6) * 1.1);
      top = Math.min(top, 18000 / (1 + heard.far / 160)) * (0.85 + 0.15 * heard.front);
      layer(p, o.loop, level, heard.pan * 0.9, top, p === 'pines');
    }
    // Wind over open ground: the same air without the needles.
    layer(
      'open',
      'pines',
      Math.min(0.9, (wind / 9) ** 1.4) * (1 - 0.6 * sheltered),
      0,
      260 + 70 * wind,
      true,
    );
    if (birds > 0) layer('birds', 'birds', birds * 0.3 * (0.8 + 0.2 * swell), 0, 9000, true);
  }

  function erupting(): void {
    for (const v of vents.values()) {
      while (v.coming.length && v.coming[0]![0] <= clock) v.power = v.coming.shift()![1];
      const x = v.at[0] - ear[0];
      const z = v.at[2] - ear[2];
      const d = Math.hypot(x, v.at[1] - ear[1], z);
      const level = roar(v.power, v.loud, d);
      if (!v.voicing) {
        if (level < 0.012) continue;
        const loop: LoopName = v.fountain ? 'fountain' : 'cone';
        const b = want(loop);
        if (!b) continue;
        v.voicing = new Voicing(ctx!, ambience, loop, false);
        v.voicing.start(b, random());
      } else if (v.power === 0 && !v.coming.length) {
        v.voicing.stop();
        v.voicing = null;
        continue;
      }
      const a = (facing * Math.PI) / 180;
      const pan = d > 1 ? ((z * Math.sin(a) + x * Math.cos(a)) / d) * 0.85 : 0;
      v.voicing.set(level, pan, (4000 + 14000 * v.power) / (1 + d / 220), 0.18);
    }
  }

  function animals(dt: number): void {
    quiet -= dt;
    for (const v of voices) {
      v.due -= dt;
      if (v.due > 0 || quiet > 0) continue;
      const { s } = v;
      let at: V3;
      if (s.at) {
        const a = random() * 6.283;
        const r = Math.sqrt(random()) * s.at[2];
        at = [s.at[0] + Math.cos(a) * r, 0, s.at[1] + Math.sin(a) * r];
      } else {
        const a = random() * 6.283;
        const r = s.near + (s.far - s.near) * random();
        at = [ear[0] + Math.cos(a) * r, 0, ear[2] + Math.sin(a) * r];
      }
      at[1] = hole!.ground.contains(at[0], at[2], 2) ? hole!.ground.height(at[0], at[2]) : ear[1];
      // Not loaded yet: ask again in a moment.
      if (!call(s.voice, at, 1)) {
        v.due = 1.5;
        continue;
      }
      v.due = s.every * (0.45 - Math.log(1 - random() * 0.95) * 0.55);
      quiet = 3 + random() * 5;
    }
  }

  /** Waves come in one by one along the nearest stretch of shore, now here, now there. */
  function waves(dt: number): void {
    if (!hole?.json.surf || !spots?.lake.length || (nextWave -= dt) > 0) return;
    nextWave = 1.1 + 2.4 * random();
    const s = spots.lake;
    let best = -1;
    let least = 160;
    for (let i = 0; i < s.length; i += 4) {
      const d = Math.hypot(s[i]! - ear[0], s[i + 2]! - ear[2]) * (0.75 + 0.7 * random());
      if (d < least) [least, best] = [d, i];
    }
    const b = best < 0 ? null : sample('wash');
    if (!b) return;
    const [gain, half] = KIND.wash;
    const w = shared.uWind.value;
    shoot(
      b,
      [s[best]!, s[best + 1]!, s[best + 2]!],
      gain * Math.min(1.4, 0.55 + 0.1 * Math.hypot(w.x, w.z)) * (0.6 + 0.6 * random()),
      half,
      {
        rate: 0.82 + random() * 0.3,
        bus: ambience,
      },
    );
  }

  function clear(): void {
    for (const v of layers.values()) v.stop();
    layers.clear();
    for (const v of vents.values()) v.voicing?.stop();
    vents.clear();
  }

  return {
    volume,

    unlock() {
      try {
        if (!ctx) build();
      } catch (e) {
        if (!told) console.warn(`no sound: ${e instanceof Error ? e.message : e}`);
        told = true;
        return;
      }
      // iOS also stops the context after a phone call or an alarm.
      if (ctx!.state !== 'running' && !paused) void ctx!.resume().catch(() => {});
    },

    setHole(h) {
      if (h === hole) return;
      if (ctx) clear();
      hole = h;
      spots = h && places(h);
      birds = h ? chorus(h) : 0;
      // The first calls come soon, in no fixed order.
      voices = h ? singers(h).map((s) => ({ s, due: 4 + random() * Math.min(60, s.every) })) : [];
      // The waves of a lake are made for the hole that has one.
      if (h?.json.surf) ready = null;
      quiet = 3;
      heardFrom = false;
      // Recordings that this hole has no use for give their memory back.
      const keep = new Set<string>(['pines', 'raven']);
      if (spots) for (const p of PLACES) if (spots[p].length) keep.add(LAYERS[p].loop);
      for (const v of voices) keep.add(v.s.voice);
      if (birds > 0) keep.add('birds');
      for (const g of h?.json.geysers ?? []) keep.add(g.style === 'fountain' ? 'fountain' : 'cone');
      for (const k of [...buffers.keys()]) {
        if (keep.has(k)) continue;
        buffers.delete(k);
        loading.delete(k);
      }
      since = TICK;
    },

    listener(pos, forwardDeg) {
      ear[0] = pos[0];
      ear[1] = pos[1];
      ear[2] = pos[2];
      facing = forwardDeg;
      heardFrom = true;
    },

    play(kind, at, strength) {
      if (!ctx || ctx.state !== 'running') return;
      const b = sample(kind);
      if (!b) return;
      const k = clamp(strength, 0, 1);
      const [gain, half] = KIND[kind];
      const ui = kind.startsWith('ui-') || kind === 'found';
      // A soft touch is not only quieter but duller.
      shoot(b, at, gain * (ui ? 0.4 + 0.6 * k : 0.06 + 0.94 * k ** 1.3), half, {
        bright: ui ? 18000 : 1400 + 16500 * k ** 0.8,
        rate: ui ? 1 : 0.97 + random() * 0.06,
        send: ui ? 0 : kind.startsWith('strike') ? 0.1 * k : 0.04,
      });
    },

    geyser(id, at, power, splashing = false) {
      const p = clamp(splashing ? Math.max(power, SPLASH) : power, 0, 1);
      let v = vents.get(id);
      if (!v) {
        if (p <= 0) return;
        const def = hole?.json.geysers?.find((g) => g.id === id);
        v = {
          at: [at[0], at[1], at[2]],
          loud: clamp(((def?.height ?? 15) / 45) ** 0.8, 0.12, 1.5),
          fountain: def?.style === 'fountain',
          power: 0,
          coming: [],
          voicing: null,
        };
        vents.set(id, v);
      }
      const last = v.coming.length ? v.coming[v.coming.length - 1]![1] : v.power;
      if (p === last || (p > 0 && p < 1 && Math.abs(p - last) < 0.015)) return;
      const d = Math.hypot(at[0] - ear[0], at[1] - ear[1], at[2] - ear[2]);
      // The first rush of water. Whoever comes to a geyser at work has missed it.
      if (last <= SPLASH && p > SPLASH && p < 0.5 && ctx?.state === 'running') {
        const b = sample('geyser');
        if (b)
          shoot(b, at, KIND.geyser[0] * v.loud * (0.4 + 0.6 * p), KIND.geyser[1], {
            send: 0.15,
            bus: ambience,
          });
      }
      v.coming.push([clock + d / SPEED, p]);
      if (v.coming.length > 200) v.coming.shift();
    },

    herd(species, at) {
      if (!ctx || ctx.state !== 'running') return;
      if (HOOFED.has(species)) {
        const b = sample('hooves');
        if (b)
          shoot(b, at, KIND.hooves[0], KIND.hooves[1], {
            bright: 5000,
            rate: species === 'bison' ? 0.8 : 1.05,
          });
      }
      const v = VOICE[species];
      if (v) call(v, at, 1.1);
    },

    update(dt) {
      clock += dt;
      if (!ctx || paused) return;
      since += dt;
      if (since < TICK) return;
      const step = Math.min(since, 1);
      since = 0;
      const t = ctx.currentTime;
      master.gain.setTargetAtTime(muted ? 0 : clamp(volume.master, 0, 1) ** 1.6, t, muted ? 0.04 : 0.12);
      ambience.gain.setTargetAtTime(clamp(volume.ambience, 0, 1) ** 1.6, t, 0.12);
      if (ctx.state !== 'running') return;
      swell = 0.5 + 0.32 * Math.sin(clock * 0.9) + 0.18 * Math.sin(clock * 0.37 + 1.3);
      ready ??= rehearse();
      ready.next();
      // The place changes slowly: walk its thousands of points every other look.
      if (turn++ % 2 === 0) ambient();
      erupting();
      if (hole && heardFrom) {
        animals(step);
        waves(step);
      }
    },

    mute(on) {
      muted = on;
      since = TICK;
    },
    suspend() {
      paused = true;
      void ctx?.suspend().catch(() => {});
    },
    resume() {
      paused = false;
      void ctx?.resume().catch(() => {});
    },
    dispose() {
      clear();
      buffers.clear();
      loading.clear();
      made.clear();
      ready = null;
      void ctx?.close().catch(() => {});
      ctx = null;
    },
  };
}
