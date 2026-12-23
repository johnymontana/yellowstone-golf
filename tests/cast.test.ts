import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { World } from '../src/render/world.ts';

/** How each part answers: undefined = at once, a promise = when that resolves, 'fails' = never. */
const parts: Record<string, undefined | 'fails' | Promise<void>> = {};
const made: string[] = [];
const reported: string[] = [];
vi.mock('../src/game/modules.ts', () => ({
  report: (what: string) => reported.push(what),
  attempt: (_: string, f: () => unknown) => f(),
  sceneModule: async (name: string) => ({
    async create() {
      made.push(name);
      const how = parts[name];
      if (how === 'fails') throw new Error('no line');
      await how;
      return { object: { name }, dispose: () => made.push(`-${name}`) };
    },
  }),
}));
const { Cast, PARTS } = await import('../src/game/cast.ts');

function world() {
  const log: string[] = [];
  const name = (o: { object: unknown }) => (o.object as { name: string }).name;
  return {
    log,
    world: {
      add: (a: { object: unknown }) => log.push(`add ${name(a)}`),
      sharpen: async () => void log.push('ground'),
      prepare: async (a?: { object: unknown }) => void log.push(a ? `compile ${name(a)}` : 'compile all'),
      rehearse: (only?: { object: unknown }[]) =>
        log.push(only ? `rehearse ${only.map(name)}` : 'rehearse all'),
    } as unknown as World,
  };
}
const soon = () => new Promise((r) => setTimeout(r, 20));

beforeEach(() => {
  for (const k of Object.keys(parts)) delete parts[k];
  made.length = reported.length = 0;
});

describe('the parts of a hole', () => {
  it('come all together behind the veil, and are drawn once before anybody sees them', async () => {
    const { world: w, log } = world();
    const got: string[] = [];
    const { view, whole } = new Cast(w, 'a').load(false, (p) => got.push(p));
    await view;
    await whole;
    expect(got.length).toBe(PARTS.view + PARTS.rest);
    expect(log).toContain('ground');
    expect(log.slice(-2)).toEqual(['compile all', 'rehearse all']);
  });

  it('show the title before what it does not show has arrived', async () => {
    let grass = () => {};
    parts.golfer = new Promise<void>((r) => (grass = r));
    const { world: w, log } = world();
    const cast = new Cast(w, 'a');
    const { view, whole } = cast.load(true, () => {});
    await view;
    expect(Object.keys(cast.parts).sort()).toEqual(['course', 'falls', 'forest', 'geysers', 'steam']);
    expect(log.indexOf('ground')).toBeGreaterThan(log.indexOf('rehearse all'));
    grass();
    await whole;
    expect(Object.keys(cast.parts).length).toBe(PARTS.view + PARTS.rest);
    expect(log).toContain('ground');
    // What joins a picture that is shown has its shaders ready first.
    expect(log.indexOf('compile golfer')).toBeLessThan(log.indexOf('add golfer'));
    expect(log.at(-1)).toMatch(/^rehearse ball,golfer/);
  });

  it('leave a gap when one fails, and ask for it again on the next hole', async () => {
    parts.forest = 'fails';
    const first = new Cast(world().world, 'a');
    await first.load(false, () => {}).whole;
    expect(first.parts.forest).toBeUndefined();
    expect(first.parts.golfer).toBeDefined();
    expect(reported).toEqual(['the forest']);
    delete parts.forest;
    const next = new Cast(world().world, 'a');
    await next.load(false, () => {}).whole;
    expect(next.parts.forest).toBeDefined();
  });

  it('do not turn up in the next hole when they come too late', async () => {
    let late = () => {};
    parts.golfer = new Promise<void>((r) => (late = r));
    const { world: w, log } = world();
    const cast = new Cast(w, 'a');
    const { view } = cast.load(true, () => {});
    await view;
    await soon();
    expect(made).toContain('golfer');
    let left = false;
    const leaving = cast.leave().then(() => (left = true));
    await soon();
    // The hole must not change under a part that is still being made for it.
    expect(left).toBe(false);
    late();
    await leaving;
    expect(made).toContain('-golfer');
    expect(log).not.toContain('add golfer');
    expect(made).not.toContain('grass');
  });
});
