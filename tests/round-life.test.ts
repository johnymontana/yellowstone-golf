/** The life of a round: put aside and carried on in every phase, one of each kind, left at any moment. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mode, RoundSetup } from '../src/graph/types.ts';
import { bestScore } from '../src/game/records.ts';
import { putAside, savedRounds } from '../src/game/saves.ts';
import * as S from '../src/game/state.ts';
import { diskFetcher } from './helpers.ts';
import { type Device, freshDevice, visit } from './headless.ts';

vi.mock('../src/game/modules.ts', async (real) => (await import('./headless-modules.ts')).modules(real));
vi.setConfig({ testTimeout: 60_000 });

const setup = (mode: Mode, holes: string[], seed = 5): RoundSetup => ({
  mode,
  holes,
  tee: 'white',
  difficulty: 'standard',
  seed,
});
let device: Device;
beforeEach(() => {
  device = freshDevice();
  vi.stubGlobal('addEventListener', () => {});
});

describe('a round put aside and carried on after a reload', () => {
  it('on the tee, before the first stroke', async () => {
    const a = await visit();
    await a.game.begin(setup('hole', ['norris']));
    expect(a.game.stage).toBe('intro');
    const b = await visit();
    await b.game.resume(b.game.saved()!);
    expect(b.game.stage).toBe('intro');
    b.settle();
    expect(b.game.stage).toBe('aim');
    expect(b.game.hud.stroke).toBe(1);
  });

  it('at the ball', async () => {
    const a = await visit();
    await a.game.begin(setup('hole', ['norris']));
    a.settle();
    a.stroke(0.6);
    expect(a.game.stage).toBe('aim');
    const b = await visit('west-thumb');
    await b.game.resume(b.game.saved()!);
    expect(b.game.stage).toBe('aim');
    expect(b.game.hole!.json.id).toBe('norris');
    expect(b.game.round!.ball).toEqual(a.game.round!.ball);
    expect(b.game.hud.stroke).toBe(2);
  });

  it('with the ball in the air: the stroke is played again', async () => {
    const a = await visit();
    await a.game.begin(setup('hole', ['norris']));
    a.settle();
    a.game.hit({ power: 0.8, pathDeg: 0, faceDeg: 0, strikeQ: 1, tempo: 0 });
    a.game.advance(900);
    expect(a.game.stage).toBe('flight');
    a.game.leave();
    expect(a.game.stage).toBe('title');
    const b = await visit();
    await b.game.resume(b.game.saved()!);
    expect(b.game.stage).toBe('aim');
    expect(b.game.hud.stroke).toBe(1);
  });

  it('on the card between two holes: the same card again, then the choice of road, then the chosen hole', async () => {
    const a = await visit();
    await a.game.begin(setup('loop', ['norris', 'west-thumb', 'midway']));
    a.settle();
    a.game.pickUp();
    const was = a.last('holed')!;
    expect(was).toMatchObject({ last: false, score: { hole: 'norris', pickedUp: true } });

    const b = await visit('west-thumb');
    await b.game.resume(b.game.saved()!);
    expect(b.game.stage).toBe('holed');
    expect(b.game.hole!.json.id).toBe('norris');
    expect(b.last('holed')).toEqual(was);
    expect((await b.game.ways()).map((w) => w.hole)).toEqual(['west-thumb', 'midway']);
    await b.next('midway');
    expect(b.game.hole!.json.id).toBe('midway');
    b.settle();
    expect(b.game.stage).toBe('aim');
    expect(b.game.round!.setup.holes).toEqual(['norris', 'midway', 'west-thumb']);
  });

  it('on the card of the last hole: the recap still comes, and the round is over', async () => {
    const a = await visit();
    await a.game.begin(setup('hole', ['norris']));
    a.settle();
    a.game.pickUp();
    const b = await visit();
    await b.game.resume(b.game.saved()!);
    expect(b.last('holed')).toMatchObject({ last: true });
    await b.next();
    expect(b.last('finished')).toMatchObject({ round: { phase: 'finished', scores: [{ pickedUp: true }] } });
    expect(b.game.saved()).toBeNull();
    b.game.leave();
    expect(b.game.saved()).toBeNull();
  });

  it('says on the card after a break what was the best before', async () => {
    const card = async (seed: number, extra: number) => {
      const v = await visit();
      await v.game.begin(setup('hole', ['norris'], seed));
      v.settle();
      for (let i = 0; i < extra; i++) v.game.drop();
      v.settle();
      while (v.game.stage === 'aim') v.stroke();
      return v;
    };
    const one = await card(1, 2);
    const first = one.last('holed')!;
    expect(first.best).toBeNull();
    const two = (await card(1, 0)).last('holed')!;
    expect(two.score.strokes).toBeLessThan(first.score.strokes);
    expect(two.best).toBe(first.score.strokes);
    const again = await visit();
    await again.game.resume(again.game.saved()!);
    expect(again.last('holed')!.best).toBe(first.score.strokes);
  });
});

describe('saved rounds', () => {
  it('are kept one of a kind, and the one saved last is offered', async () => {
    const v = await visit();
    await v.game.begin(setup('loop', ['norris', 'west-thumb']));
    v.settle();
    v.stroke(0.5);
    v.game.leave();
    await new Promise((r) => setTimeout(r, 3));
    await v.game.begin(setup('hole', ['norris']));
    v.game.leave();
    expect(v.game.savedAll().map((r) => r.setup.mode)).toEqual(['hole', 'loop']);
    expect(v.game.saved()!.setup.mode).toBe('hole');
    await new Promise((r) => setTimeout(r, 3));
    await v.game.resume(v.game.savedAll()[1]!);
    expect(v.game.round!.scores[0]!.strokes).toBe(1);
    v.game.leave();
    expect(v.game.savedAll().map((r) => r.setup.mode)).toEqual(['loop', 'hole']);
    // A finished one goes; the other stays.
    await v.game.resume(v.game.savedAll()[1]!);
    v.settle();
    v.game.pickUp();
    await v.next();
    expect(v.game.savedAll().map((r) => r.setup.mode)).toEqual(['loop']);
  });

  it('from before the kinds were kept apart are still read, once', () => {
    const known = new Set(['norris']);
    const old = S.startRound(setup('expedition', ['norris']), {});
    device.setItem('grand-loop/round', JSON.stringify(old));
    expect(savedRounds(known)).toEqual([old]);
    putAside(S.startRound(setup('hole', ['norris']), {}), 7);
    expect(savedRounds(known).map((r) => r.setup.mode)).toEqual(['hole', 'expedition']);
    putAside(S.address(old), 9);
    expect(savedRounds(known).map((r) => [r.setup.mode, r.phase])).toEqual([
      ['expedition', 'address'],
      ['hole', 'arrive'],
    ]);
    expect(device.getItem('grand-loop/round')).toBeNull();
    putAside({ ...old, phase: 'finished' });
    expect(savedRounds(known).map((r) => r.setup.mode)).toEqual(['hole']);
  });
});

describe('leaving and changing at the wrong moment', () => {
  it('ends on the title when the round is left during a fade', async () => {
    const v = await visit();
    await v.game.begin(setup('hole', ['norris']));
    v.game.advance(200);
    v.game.skip();
    v.game.leave();
    expect(v.game.stage).toBe('title');
    v.game.advance(1000);
    expect(v.game.stage).toBe('title');
    expect(v.game.world.post.fade).toBe(1);
    // And from the walk after a stroke.
    await v.game.resume(v.game.saved()!);
    v.settle();
    v.game.hit({ power: 0.7, pathDeg: 0, faceDeg: 0, strikeQ: 1, tempo: 0 });
    const g = v.game as unknown as { fade: { then: unknown } };
    for (let i = 0; i < 2000 && !(v.game.round!.phase === 'address' && g.fade.then); i++) {
      v.game.skip();
      // The ball lies far from here, so the way there is a fade.
      v.game.world.camera.position.x += 500;
      v.game.advance(17);
    }
    expect(g.fade.then).toBeTruthy();
    v.game.leave();
    v.game.advance(1000);
    expect(v.game.stage).toBe('title');
  });

  it('lands a ball whose difficulty was changed in the air, and counts the hole for the easier setting', async () => {
    const v = await visit();
    v.game.change({ difficulty: 'pro' });
    await v.game.begin({ ...setup('hole', ['norris']), difficulty: 'pro' });
    v.settle();
    v.game.hit({ power: 0.8, pathDeg: 0, faceDeg: 0, strikeQ: 1, tempo: 0 });
    v.game.advance(700);
    v.game.change({ difficulty: 'casual' });
    v.settle();
    expect(['aim', 'holed']).toContain(v.game.stage);
    v.game.change({ difficulty: 'pro' });
    while (v.game.stage === 'aim') v.stroke();
    const s = v.last('holed')!.score;
    if (!s.pickedUp) {
      expect(bestScore('norris', 'white', 'casual')).toBe(s.strokes);
      expect(bestScore('norris', 'white', 'pro')).toBeNull();
    }
  });

  it('does not offer the last stroke of one hole on the next', async () => {
    const v = await visit();
    await v.game.begin(setup('loop', ['norris', 'west-thumb']));
    v.settle();
    v.stroke(0.6);
    expect(v.game.hud.canReplay).toBe(true);
    v.game.pickUp();
    await v.next();
    v.settle();
    expect(v.game.hud.canReplay).toBe(false);
  });

  it('stops a replay at once', async () => {
    const v = await visit();
    await v.game.begin(setup('hole', ['norris']));
    v.settle();
    expect(v.game.endReplay()).toBe(false);
    v.stroke(0.6);
    v.game.replay();
    v.game.advance(300);
    expect(v.game.stage).toBe('flight');
    expect(v.game.endReplay()).toBe(true);
    v.game.advance(700);
    expect(v.game.stage).toBe('aim');
    expect(v.game.hud.stroke).toBe(2);
  });

  it('tries a hole that would not load once more, or goes back to the one that is there', async () => {
    let down = false;
    const v = await visit('norris', (p) =>
      down && p.startsWith('holes/west-thumb') ? Promise.reject(new Error('offline')) : diskFetcher(p),
    );
    await v.game.begin(setup('loop', ['norris', 'west-thumb']));
    v.settle();
    v.game.pickUp();
    down = true;
    await expect(v.next()).rejects.toThrow('offline');
    await expect(v.next()).rejects.toThrow('offline');
    await v.game.home();
    expect(v.game.stage).toBe('title');
    expect(v.game.hole!.json.id).toBe('norris');
    expect(v.game.saved()).toMatchObject({ index: 1, phase: 'arrive' });
    down = false;
    await v.game.resume(v.game.saved()!);
    v.settle();
    expect(v.game.hole!.json.id).toBe('west-thumb');
    expect(v.game.stage).toBe('aim');
    // A round that never began does not take the place of a saved one.
    v.game.leave();
    await v.game.begin(setup('hole', ['norris'], 11));
    v.settle();
    v.game.leave();
    down = true;
    await expect(v.game.begin(setup('hole', ['west-thumb'], 12))).rejects.toThrow('offline');
    await v.game.home();
    expect(v.game.saved()!.setup.seed).toBe(11);
  });
});

describe('the way over the hole', () => {
  // The fade was begun anew at every step, and each new one ended the one before it: a hard cut.
  it.each([false, true])('ends in the dark before the ball is there, skipped: %s', async (skipped) => {
    const a = await visit();
    await a.game.begin(setup('hole', ['norris']));
    let last = 1;
    for (let i = 0; i < 6000 && a.game.stage === 'intro'; i++) {
      if (skipped && i % 3 === 0 && i > 60) a.game.skip();
      last = a.game.world.post.fade;
      a.game.step(1 / 60);
    }
    expect(a.game.stage).toBe('aim');
    expect(last).toBeLessThan(0.1);
  });
});
