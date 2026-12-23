/** The parts the game loads by itself, for tests: no scenery, no sound, and the graph that the test gives. */
import type { GraphApi } from '../src/graph/types.ts';

/** What the game finds when it asks for the graph. Set it before bootGraph(). */
export const graphs: { make: ((onChange: () => void) => GraphApi) | null } = { make: null };

/** `vi.mock('../src/game/modules.ts', async (real) => (await import('./headless-modules.ts')).modules(real))` */
export const modules = async (real: () => Promise<unknown>) => ({
  ...((await real()) as object),
  report: () => {},
  sceneModule: async () => null,
  soundModule: async () => null,
  graphModule: async () => ({
    createGraph: (o: { onChange: () => void }) =>
      Object.assign(graphs.make!(o.onChange), { setUnits: () => {} }),
  }),
});
