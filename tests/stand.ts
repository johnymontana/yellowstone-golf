/** The real game without a picture: rules, planner, caddie and graph as they run in the browser. */
import { readFileSync } from 'node:fs';
import { PerspectiveCamera, Vector3 } from 'three';
import { Hole } from '../src/course/hole.ts';
import type { TeeId, XZ } from '../src/course/types.ts';
import { loadCards } from '../src/game/course.ts';
import { Game } from '../src/game/game.ts';
import type { Planner } from '../src/game/plan.ts';
import type { Sim } from '../src/game/sim.ts';
import type { ConditionId } from '../src/game/state.ts';
import type { GameEvent } from '../src/game/view.ts';
import type { Content } from '../src/graph/content.ts';
import type { GraphApi } from '../src/graph/types.ts';
import type { Difficulty, Swing } from '../src/physics/types.ts';
import { parkOf } from '../tools/graph/golfer.ts';
import { diskFetcher } from './helpers.ts';

/** What the tests look at or set that the interface never does. */
export interface Inside {
  sim: Sim;
  pin: [number, number, number];
  wind: { from: number; speed: number; gust: number };
}

const quiet = <T extends object>(has: T): T =>
  new Proxy(has, {
    get: (t, k) => (k in t ? Reflect.get(t, k) : k === 'then' ? undefined : () => undefined),
  });
const holes = new Map<string, Promise<Hole>>();
const cards = loadCards(diskFetcher);
export const PERFECT: Swing = { power: 1, pathDeg: 0, faceDeg: 0, strikeQ: 1, tempo: 0 };

export async function newPark(): Promise<GraphApi> {
  const file = (p: string) => readFileSync(new URL(p, import.meta.url));
  const park = parkOf(
    JSON.parse(file('../public/graph/content.json').toString()) as Content,
    file('../node_modules/@relate/relate-wasm/relate_bg.wasm'),
  );
  if (!(await park.boot())) throw new Error('The graph did not start');
  return park;
}

export class Stand {
  readonly game = new Game({} as HTMLCanvasElement, diskFetcher);
  readonly said: GameEvent[] = [];
  /** Questions that are still being answered. */
  private open = 0;

  constructor(graph: GraphApi | null = null) {
    const g = this.game;
    const counted =
      (f: (...a: unknown[]) => unknown) =>
      (...a: unknown[]) => {
        const x = f(...a);
        if (x instanceof Promise) {
          this.open++;
          void x.catch(() => {}).then(() => this.open--);
        }
        return x;
      };
    const asked =
      graph &&
      new Proxy(graph, {
        get: (t, k) => {
          const v = Reflect.get(t, k) as unknown;
          return typeof v === 'function' ? counted((v as (...a: unknown[]) => unknown).bind(t)) : v;
        },
      });
    const world = {
      camera: new PerspectiveCamera(),
      post: { fade: 1 },
      focus: new Vector3(),
      time: 0,
      quality: { tier: 'low' },
    };
    Object.assign(g, {
      world: quiet(world),
      rig: quiet({ still: true, progress: 0, lean: 0 }),
      cast: quiet({ parts: {} }),
      ears: quiet({}),
      ...(asked ? { graph: asked } : {}),
      think: counted((Reflect.get(Game.prototype, 'think') as (...a: unknown[]) => unknown).bind(g)),
      loadHole: async (id: string) => {
        if (!holes.has(id)) holes.set(id, Hole.load(id, diskFetcher));
        const hole = await holes.get(id)!;
        Object.assign(g, { hole, planner: null });
        (g as unknown as { setPin(i: number): void }).setPin(0);
      },
    });
    g.listen((e) => this.said.push(e));
  }

  get inside(): Inside {
    return this.game as unknown as Inside;
  }
  get planner(): Planner {
    return this.game.planner!;
  }
  /** Sentences on the strip, oldest first. */
  get words(): string[] {
    return this.said.flatMap((e) => (e.type === 'say' ? [e.text] : []));
  }

  /** On the tee, with everything the graph has to say already said. */
  async tee(
    hole: string,
    o: { tee?: TeeId; seed?: number; difficulty?: Difficulty; condition?: ConditionId | null } = {},
  ): Promise<void> {
    const g = this.game;
    g.cards = await cards;
    g.cardMap = new Map(g.cards.map((c) => [c.id, c]));
    g.settings = { ...g.settings, difficulty: o.difficulty ?? 'casual' };
    // As from the title: nothing is being played while the hole is laid out.
    g.stage = 'loading';
    let there = false;
    void g
      .begin(
        {
          mode: 'hole',
          holes: [hole],
          tee: o.tee ?? 'white',
          difficulty: g.settings.difficulty,
          seed: o.seed ?? 1,
        },
        o.condition ?? null,
      )
      .then(() => (there = true));
    await this.until(() => there);
    await this.settled();
    g.skip();
    await this.until(() => g.stage === 'aim');
    await this.settled();
  }

  /** Put the ball somewhere else on the hole. */
  async at(p: XZ): Promise<void> {
    const g = this.game;
    const hole = g.hole!;
    g.round = {
      ...g.round!,
      ball: [p[0], hole.ground.height(p[0], p[1]) + 0.02135, p[1]],
      surface: hole.surfaceAt(p[0], p[1]),
      putting: false,
    };
    (g as unknown as { toBall(): void }).toBall();
    await this.settled();
  }

  /** Let the caddie finish. */
  async settled(): Promise<void> {
    let calm = 0;
    while (calm < 12) {
      await new Promise((r) => setTimeout(r, 1));
      calm = this.open ? 0 : calm + 1;
    }
  }

  async until(done: () => boolean, seconds = 60): Promise<void> {
    for (let i = 0; i < seconds * 60 && !done(); i++) {
      if (this.game.hole) this.game.step(1 / 60);
      if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    if (!done()) throw new Error('It never happened');
  }

  /** One stroke, played to the next address or into the hole. */
  async play(s: Partial<Swing> = {}): Promise<void> {
    this.game.hit({ ...PERFECT, power: this.planner.plan.power, ...s });
    await this.until(() => this.game.stage !== 'flight' && this.game.stage !== 'rest');
    await this.settled();
  }
}
