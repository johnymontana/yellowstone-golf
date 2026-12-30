import { Game } from './game/game.ts';
import { App } from './ui/app.ts';
import { carried, kept, restore } from './game/store.ts';
import { attempt } from './game/modules.ts';
import { beginKeeping, keeper, watch } from './offline/index.ts';
import { count, counted } from './visits.ts';

declare global {
  interface Window {
    __game: ReturnType<typeof hooksOf>;
    /** Where the page is hosted as an artifact: carries what is in memory over to a new version of the page. */
    claude?: {
      hot?: { data?: unknown; ready?(f: (data: unknown) => void): void; snapshot?(f: () => unknown): void };
    };
  }
}

/** For tests and for the curious: drive the game from the console. */
const hooksOf = (game: Game, app: App, ready: () => boolean) => ({
  get ready() {
    return ready();
  },
  state: () => ({
    stage: game.stage,
    round: game.round,
    hud: game.hud,
    graph: game.graph.ready,
    wind: game.debug.wind,
    pin: game.debug.pin,
  }),
  advance: (ms: number, render = false) => game.advance(ms, render),
  swing: (s: { power?: number; pathDeg?: number; faceDeg?: number } = {}) =>
    game.hit({
      power: s.power ?? game.planner?.plan.power ?? 1,
      pathDeg: s.pathDeg ?? 0,
      faceDeg: s.faceDeg ?? 0,
      strikeQ: 1,
      tempo: 0,
    }),
  goto: (id: string) => game.goto(id),
  get actors() {
    return game.cast?.parts ?? {};
  },
  get world() {
    return game.world;
  },
  get keeper() {
    return keeper;
  },
  game,
  app,
});

async function start(data: unknown): Promise<void> {
  watch();
  restore(carried());
  restore(data);
  const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
  const game = new Game(canvas);
  const app = new App(document.querySelector<HTMLElement>('#ui')!, canvas, game);
  let ready = false;
  window.__game = hooksOf(game, app, () => ready);

  addEventListener('resize', () => game.world?.resize());

  const last = { t: performance.now() };
  const tick = (t: number) => {
    app.input.frame(t, Math.min(0.1, (t - last.t) / 1000));
    last.t = t;
    requestAnimationFrame(tick);
  };

  try {
    await game.boot();
    game.start();
    requestAnimationFrame(tick);
    ready = true;
    // After the first picture, so that it costs the start nothing.
    if (counted) attempt('the count of visits', () => count(), false);
    // First the picture, then what the player will hold in hand, then the engine: its download is the largest.
    await Promise.race([game.arriving, new Promise((r) => setTimeout(r, 25_000))]);
    setTimeout(() => void game.bootGraph().finally(() => beginKeeping(game)), 400);
  } catch (e) {
    console.error(e);
    const gl = !document.createElement('canvas').getContext('webgl2');
    app.fail(
      gl
        ? 'Grand Loop needs WebGL 2, which this browser does not offer. A current version of Safari, Chrome, Edge or Firefox does.'
        : 'The game could not start. Check the connection and try again.',
    );
  }
}

const hot = window.claude?.hot;
hot?.snapshot?.(kept);
if (hot?.ready) hot.ready((d) => void start(d));
else void start(hot?.data);
