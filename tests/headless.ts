/** The game without a screen: real holes, real ball flight, real rounds; the picture is a stub and the graph is what the test gives. */
import * as THREE from 'three';
import { vi } from 'vitest';
import type { Fetcher } from '../src/course/hole.ts';
import { loadCards } from '../src/game/course.ts';
import { Game } from '../src/game/game.ts';
import type { GameEvent } from '../src/game/view.ts';
import { diskFetcher } from './helpers.ts';

/** A device: what it stores outlives the page. */
export class Device {
  readonly kept = new Map<string, string>();
  get length(): number {
    return this.kept.size;
  }
  key(i: number): string | null {
    return [...this.kept.keys()][i] ?? null;
  }
  getItem(k: string): string | null {
    return this.kept.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.kept.set(k, v);
  }
  removeItem(k: string): void {
    this.kept.delete(k);
  }
}

export interface Visit {
  game: Game;
  events: GameEvent[];
  last<T extends GameEvent['type']>(type: T): Extract<GameEvent, { type: T }> | undefined;
  /** Fly-overs, flights and fades, until the player is asked for something. */
  settle(): void;
  /** Balls hit so far on each hole; penalties and drops are strokes, but not these. */
  hits: Record<string, number>;
  /** One stroke and what follows. */
  stroke(power?: number): void;
  /** From the card to the next tee, or to the recap. */
  next(hole?: string): Promise<void>;
}

/** Open the page: the title is up, the graph has not been asked for. */
export async function visit(first = 'norris', get: Fetcher = diskFetcher): Promise<Visit> {
  const game = new Game(null as unknown as HTMLCanvasElement, get);
  const events: GameEvent[] = [];
  game.listen((e) => events.push(e));
  game.cards = await loadCards(diskFetcher);
  game.cardMap = new Map(game.cards.map((c) => [c.id, c]));
  const world = {
    hole: null as unknown,
    time: 0,
    camera: new THREE.PerspectiveCamera(46, 0.5),
    focus: new THREE.Vector3(),
    post: { fade: 1 },
    quality: { tier: 'low' },
    setHole: async (h: unknown) => void (world.hole = h),
    update: () => {},
    render: () => {},
    setScale: () => {},
    add: () => {},
    remove: () => {},
    sharpen: async () => {},
    prepare: async () => {},
    rehearse: () => {},
  };
  game.world = world as unknown as Game['world'];
  await (game as unknown as { loadHole(id: string): Promise<void> }).loadHole(first);
  game.showTitle();
  const settle = () => {
    for (let i = 0; i < 400; i++) {
      if (game.stage === 'intro' || game.stage === 'flight') game.skip();
      game.advance(400);
      if (game.stage === 'aim' || game.stage === 'holed' || game.stage === 'title') return;
    }
    throw new Error(`stuck in ${game.stage}`);
  };
  const hits: Record<string, number> = {};
  return {
    game,
    events,
    settle,
    hits,
    next: (hole) => {
      const p = game.next(hole);
      game.advance(600);
      return p;
    },
    last: (type) => events.filter((e) => e.type === type).at(-1) as never,
    stroke: (power) => {
      if (game.planner!.lie.blocked) game.drop();
      else {
        const id = game.hole!.json.id;
        hits[id] = (hits[id] ?? 0) + 1;
        game.hit({ power: power ?? game.planner!.plan.power, pathDeg: 0, faceDeg: 0, strikeQ: 1, tempo: 0 });
      }
      settle();
    },
  };
}

export const freshDevice = (): Device => {
  const d = new Device();
  vi.stubGlobal('localStorage', d);
  return d;
};
