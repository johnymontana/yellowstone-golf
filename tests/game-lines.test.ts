import { beforeAll, describe, expect, it } from 'vitest';
import { Surface, surfaceName } from '../src/course/surfaces.ts';
import type { XZ } from '../src/course/types.ts';
import { sensible, tellApart, type Around } from '../src/game/lines.ts';
import { APART, WEDGE } from '../src/game/plan.ts';
import { club } from '../src/game/sim.ts';
import type { HerdState, PlayLine } from '../src/graph/types.ts';
import { holeIds } from './helpers.ts';
import { newPark, Stand } from './stand.ts';

const apart = (a: XZ, b: XZ): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

describe('lines of play side by side', () => {
  const line = (id: string, at: XZ, more: Partial<PlayLine>): PlayLine => ({
    id,
    kind: 'smart',
    name: `Driver to ${id}`,
    points: [[0, 0], at, [0, -400]],
    clubs: ['dr'],
    strokes: 2,
    expected: 4,
    open: true,
    closedBy: null,
    lost: 0,
    ...more,
  });
  // Everything west of the ball is sagebrush.
  const around: Around = {
    ball: [0, 0],
    pin: [0, -400],
    surfaceAt: ([x]) => (x < 0 ? Surface.sage : Surface.fairway),
    idea: [10, -250],
    start: true,
  };
  const ids = (l: PlayLine[]) => l.map((x) => `${x.id} ${x.kind}`);

  it('leave out what costs more and gains nothing', () => {
    const own = line('own', [10, -250], {});
    expect(ids(sensible([own, line('dear', [10, -150], { expected: 4.6, kind: 'safe' })], around))).toEqual([
      'own smart',
    ]);
    const risky = { ...own, lost: 0.2 };
    expect(ids(sensible([risky, line('dear', [10, -150], { expected: 4.6, kind: 'safe' })], around))).toEqual(
      ['dear safe', 'own smart'],
    );
  });

  it('do not end in the brush, nor begin with a wedge, while there is another way', () => {
    const own = line('own', [10, -250], {});
    const brush = line('brush', [-60, -280], { expected: 3.8, kind: 'bold' });
    expect(ids(sensible([own, brush], around))).toEqual(['own smart']);
    expect(ids(sensible([own, { ...brush, expected: 3.4 }], around))).toContain('brush bold');
    const wedge = line('wedge', [10, -110], { clubs: ['sw'], kind: 'safe', expected: 4.2 });
    expect(ids(sensible([own, wedge], around))).toEqual(['own smart']);
    expect(ids(sensible([wedge], { ...around, idea: null }))).toEqual(['wedge safe']);
  });

  it('are called safe only where the ball holds, and sensible is the one that the caddie names', () => {
    const own = line('own', [10, -250], { kind: 'safe' });
    const other = line('other', [10, -200], { kind: 'smart', lost: 0.02 });
    expect(ids(sensible([own, other], around))).toEqual(['other safe', 'own smart']);
    expect(ids(sensible([own, { ...other, lost: 0.12 }], around))).toEqual(['own smart', 'other bold']);
  });

  it('say how far they go where two have one name', () => {
    const far = (l: PlayLine) => `${apart([0, 0], l.points[1]!)} yards`;
    const a = line('a', [0, -250], { name: 'Driver to the fairway' });
    const b = line('b', [0, -290], { name: 'Driver to the fairway' });
    expect(tellApart([a, b], far).map((l) => l.name)).toEqual([
      'Driver to the fairway, 250 yards',
      'Driver to the fairway, 290 yards',
    ]);
    const same = tellApart([{ ...a, open: false }, line('c', [0, -255], { name: a.name })], far);
    expect(same.map((l) => `${l.id} ${l.name}`)).toEqual(['c Driver to the fairway']);
  });
});

const herd: HerdState = {
  id: 'riverside/bison-0',
  species: 'bison',
  name: 'the bison',
  count: 12,
  hole: 'riverside',
  at: [0, 0],
  radius: 18,
  keep: 23,
  moved: null,
};

describe('the lines from the tees of the park', () => {
  let s: Stand;
  beforeAll(async () => {
    s = new Stand(await newPark());
  }, 60_000);

  it('are all worth a thought', async () => {
    const odd: string[] = [];
    let seen = 0;
    for (const hole of await holeIds())
      for (const [tee, seed] of [
        ['white', 1],
        ['gold', 3],
      ] as const) {
        await s.tee(hole, { tee, seed });
        const p = s.planner;
        const open = s.game.lines.filter((l) => l.open);
        const best = open.reduce((a, l) => (a.expected <= l.expected ? a : l));
        const own = open.filter((l) => l.kind === 'smart');
        const start = s.game.hole!.json.par > 3;
        if (own.length !== 1 || apart(own[0]!.points[1]!, p.idea.target) > APART)
          odd.push(`${hole} ${tee}: ${own.length} sensible lines`);
        for (const l of open) {
          seen++;
          const ground = surfaceName(s.game.hole!.surfaceAt(...l.points[1]!));
          const what = `${hole} ${tee} ${l.kind}: ${l.name}, ${l.expected.toFixed(2)}, on ${ground}`;
          if (l.kind === 'safe' && l.lost! > 0.05) odd.push(`${what}: not safe`);
          if (l === own[0]) {
            // Taken from the map it is the stroke that the caddie means.
            const full = p.idea.type === 'full';
            if (full && l.clubs[0] !== p.idea.club) odd.push(`${what}: the caddie says ${p.idea.club}`);
            continue;
          }
          if (l.expected > best.expected + 0.4 && l.lost! >= best.lost! - 0.04) odd.push(`${what}: too dear`);
          if (['sage', 'forest', 'meadow', 'rough'].includes(ground) && l.expected > best.expected - 0.5)
            odd.push(`${what}: rough ground`);
          if (start && club(l.clubs[0]!).loft >= WEDGE) odd.push(`${what}: a wedge`);
        }
      }
    expect(seen).toBeGreaterThan((await holeIds()).length * 2);
    expect(odd).toEqual([]);
  }, 180_000);

  it('are closed where many balls end among the animals, though the spot itself is clear', async () => {
    await s.tee('riverside', { tee: 'blue', seed: 1 });
    // On the right side of the fairway: the green can only be reached over them, or by rolling through.
    const g = s.game as unknown as {
      herds: HerdState[];
      known: boolean;
      setEnv(): void;
      think(): Promise<void>;
    };
    g.herds = [{ ...herd, at: [-12, -172] }];
    g.known = true;
    g.setEnv();
    await g.think();
    const { sim } = s.inside;
    const by = s.game.lines.filter((l) => !l.open && !sim.crowded(l.points[1]!));
    expect(by.map((l) => l.closedBy!.text)).toEqual(['The bison are too close to it']);
    expect(by[0]!.closedBy!.ref).toEqual({ label: 'Herd', id: herd.id });
    for (const l of s.game.lines.filter((x) => x.open))
      expect((await s.planner.appraise(l.clubs[0]!, 'full', l.points[1]!, async () => {})).herd).toBeLessThan(
        0.25,
      );
  });
});
