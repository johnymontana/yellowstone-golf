import { readFileSync, readdirSync, statSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import { BANK } from '../src/audio/bank.ts';
import { chorus, singers } from '../src/audio/calls.ts';
import { hear, places, type Heard } from '../src/audio/places.ts';
import { createSound, roar } from '../src/audio/sound.ts';
import { synth, variants, type Synth } from '../src/audio/synth.ts';
import { Hole } from '../src/course/hole.ts';

const file = async (p: string) => {
  const b = readFileSync(new URL(`../public/${p}`, import.meta.url));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const load = (id: string) => Hole.load(id, file);

const KINDS: Synth[] = [
  'strike-wood',
  'strike-iron',
  'strike-wedge',
  'strike-putter',
  'bounce',
  'hard',
  'sand',
  'splash',
  'scald',
  'trunk',
  'canopy',
  'flagstick',
  'lip',
  'holed',
  'herd',
  'hooves',
  'wash',
  'geyser',
  'building',
  'ui-tick',
  'ui-page',
  'found',
];

describe('sounds made in code', () => {
  test('are finite, at one level, and end in silence', () => {
    for (const k of KINDS)
      for (let v = 0; v < variants(k); v++) {
        const d = synth(k, v, 44100)!;
        let peak = 0;
        for (const s of d) peak = Math.max(peak, Math.abs(s));
        expect(peak, k).toBeCloseTo(0.85, 3);
        expect(Math.abs(d[d.length - 1]!), k).toBeLessThan(0.005);
      }
    expect(synth('rest', 0, 44100)).toBeNull();
    expect(synth('out', 0, 44100)).toBeNull();
  });
  test('a strike is over at once, a splash is not', () => {
    const share = (k: Synth) => {
      const d = synth(k, 0, 48000)!;
      let early = 0;
      let all = 0;
      d.forEach((s, i) => ((all += s * s), i < 2400 && (early += s * s)));
      return early / all;
    };
    expect(share('strike-wood')).toBeGreaterThan(0.9);
    expect(share('splash')).toBeLessThan(0.3);
  });
});

describe('an eruption', () => {
  test('fills the ear at the green, carries to the tee, and never overdrives', () => {
    expect(roar(1, 1, 127)).toBeGreaterThan(1.2);
    expect(roar(1, 1, 560)).toBeGreaterThan(0.3);
    expect(roar(1, 1.5, 20)).toBeLessThan(2.1);
    expect(roar(0.1, 1, 127)).toBeLessThan(roar(1, 1, 127) / 3);
  });
});

describe('the files', () => {
  test('exist and stay under 4 MB together', () => {
    const dir = new URL('../public/audio/', import.meta.url);
    const names = [...Object.keys(BANK.loops), ...Object.keys(BANK.calls)];
    const have = readdirSync(dir).sort();
    expect(have).toEqual(names.map((n) => `${n}.mp3`).sort());
    expect(have.reduce((s, f) => s + statSync(new URL(f, dir)).size, 0)).toBeLessThan(4e6);
  });
});

describe('where sound comes from', () => {
  const o: Heard = { level: 0, pan: 0, far: 0, front: 0 };
  test('right is right, whichever way you face', () => {
    const east = new Float32Array([100, 0, 0, 50]);
    expect(hear('river', east, [0, 0, 0], 0, o).pan).toBeCloseTo(1, 2);
    expect(hear('river', east, [0, 0, 0], 180, o).pan).toBeCloseTo(-1, 2);
    expect(hear('river', east, [0, 0, 0], 90, o).pan).toBeCloseTo(0, 2);
    expect(o.front).toBeCloseTo(1, 2);
    expect(o.far).toBeCloseTo(100, 0);
  });
  test('Lower Falls: the fall is heard from the tee and fills the canyon at its foot', async () => {
    const h = await load('lower-falls');
    const p = places(h);
    const t = h.json.tees.gold!;
    const tee = hear('falls', p.falls, [t.at[0], t.y + 2, t.at[1]], t.yaw, o).level;
    const f = h.json.falls![0]!.bottom;
    const foot = hear('falls', p.falls, [f[0] + 40, f[2] + 5, f[1]], 270, o).level;
    expect(tee).toBeGreaterThan(0.02);
    expect(foot).toBeGreaterThan(tee * 8);
    // Its spray is not taken for a steam vent.
    expect(p.vent.length).toBe(0);
  });
  test('a geyser basin bubbles, a meadow does not', async () => {
    const [basin, meadow] = await Promise.all([load('upper-basin'), load('lamar')]);
    expect(places(basin).spring.length).toBeGreaterThan(400);
    expect(places(meadow).spring.length).toBe(0);
  });
});

describe('who is singing', () => {
  test('follows the calendar', async () => {
    const [june, fall, valley] = await Promise.all([load('upper-basin'), load('washburn'), load('lamar')]);
    const names = (h: Hole) => singers(h).map((s) => s.voice);
    expect(chorus(june)).toBeGreaterThan(0.3);
    expect(chorus(fall)).toBe(0);
    expect(names(june)).not.toContain('elk');
    expect(names(fall)).toContain('elk');
    expect(names(fall)).not.toContain('meadowlark');
    expect(names(valley)).toEqual(expect.arrayContaining(['bison', 'wolf', 'meadowlark']));
  });
});

/** Just enough of Web Audio to see what is asked of it. */
function stage() {
  const started: { loop: boolean; at: number }[] = [];
  const param = () => ({ value: 0, setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn() });
  const node = () => ({
    connect: (n: unknown) => n,
    disconnect: vi.fn(),
    gain: param(),
    pan: param(),
    frequency: param(),
    Q: param(),
    playbackRate: param(),
    threshold: param(),
    knee: param(),
    ratio: param(),
    attack: param(),
    release: param(),
  });
  const source = () => {
    const s = {
      ...node(),
      loop: false,
      start: (at: number) => started.push({ loop: s.loop, at }),
      stop: vi.fn(),
    };
    return s;
  };
  const ctx = {
    currentTime: 0,
    sampleRate: 8000,
    state: 'running',
    destination: node(),
    createGain: node,
    createBiquadFilter: node,
    createStereoPanner: node,
    createConvolver: node,
    createDynamicsCompressor: node,
    createBufferSource: source,
    createBuffer: (_: number, n: number) => ({
      getChannelData: () => new Float32Array(n),
      copyToChannel: vi.fn(),
    }),
    decodeAudioData: async () => ({}),
    resume: async () => {},
    suspend: async () => {},
    close: async () => {},
  };
  return { ctx: ctx as unknown as AudioContext, started };
}

describe('the player', () => {
  test('is silent and harmless before the first touch', () => {
    const make = vi.fn();
    const s = createSound(make as unknown as () => AudioContext);
    s.listener([0, 0, 0], 0);
    s.play('bounce', [1, 0, 1], 1);
    s.geyser('x', [0, 0, 0], 1);
    s.herd('elk', [0, 0, 0]);
    s.mute(true);
    s.suspend();
    s.resume();
    s.update(1);
    s.setHole(null);
    expect(make).not.toHaveBeenCalled();
  });

  test('goes without sound where there is none', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = createSound(() => {
      throw new Error('no device');
    });
    s.unlock();
    s.unlock();
    s.play('bounce', null, 1);
    s.update(1);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  test('distant sounds arrive late', () => {
    const { ctx, started } = stage();
    const s = createSound(() => ctx);
    s.unlock();
    s.listener([0, 0, 0], 0);
    s.play('strike-wood', [0, 0, -1], 1);
    s.play('strike-wood', [0, 0, -335], 1);
    expect(started.map((q) => q.at)).toEqual([expect.closeTo(0.003, 3), expect.closeTo(1, 3)]);
    s.play('rest', [0, 0, 0], 1);
    expect(started).toHaveLength(2);
  });

  test('an eruption begins with a rush of water, but not for one who comes while it plays', () => {
    const { ctx, started } = stage();
    const s = createSound(() => ctx);
    s.unlock();
    s.listener([0, 0, 0], 0);
    const at: [number, number, number] = [0, 0, -100];
    s.geyser('early', at, 0.9);
    s.geyser('faithful', at, 0, true);
    expect(started).toHaveLength(0);
    for (const power of [0.01, 0.04, 0.09, 0.2, 0.6]) s.geyser('faithful', at, power);
    expect(started).toHaveLength(1);
  });

  test('loads a loop only where it can be heard', async () => {
    const { ctx } = stage();
    const asked: string[] = [];
    vi.stubGlobal('document', { baseURI: 'http://x/' });
    vi.stubGlobal(
      'fetch',
      async (u: URL) => (asked.push(u.pathname), { ok: true, arrayBuffer: async () => new ArrayBuffer(1) }),
    );
    const h = await load('lamar');
    const s = createSound(
      () => ctx,
      () => 0.5,
    );
    s.unlock();
    s.setHole(h);
    const t = Object.values(h.json.tees)[0]!;
    for (let i = 0; i < 20; i++) {
      s.listener([t.at[0], t.y + 2, t.at[1]], t.yaw);
      s.update(0.2);
      await new Promise((r) => setTimeout(r, 1));
    }
    expect(asked).toContain('/audio/pines.mp3');
    expect(asked).toContain('/audio/birds.mp3');
    expect(asked.filter((a) => /spring|vent|falls|cone|fountain/.test(a))).toEqual([]);
    expect(new Set(asked).size).toBe(asked.length);
    s.dispose();
    vi.unstubAllGlobals();
  });

  test('plays on without a recording that will not load, and asks for it once', async () => {
    const { ctx, started } = stage();
    const asked: string[] = [];
    let last = '';
    vi.stubGlobal('document', { baseURI: 'http://x/' });
    vi.stubGlobal(
      'fetch',
      async (u: URL) => (
        asked.push((last = u.pathname)),
        { ok: true, arrayBuffer: async () => new ArrayBuffer(1) }
      ),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    ctx.decodeAudioData = (async () => {
      if (last.endsWith('birds.mp3')) throw new Error('damaged');
      return {};
    }) as unknown as AudioContext['decodeAudioData'];
    const s = createSound(
      () => ctx,
      () => 0.5,
    );
    s.unlock();
    s.setHole(await load('washburn'));
    for (let i = 0; i < 20; i++) {
      s.listener([0, 2900, 0], 0);
      s.update(0.2);
      await new Promise((r) => setTimeout(r, 1));
    }
    expect(new Set(asked).size).toBe(asked.length);
    expect(started.some((q) => q.loop)).toBe(true);
    s.dispose();
    warn.mockRestore();
    vi.unstubAllGlobals();
  });
});
