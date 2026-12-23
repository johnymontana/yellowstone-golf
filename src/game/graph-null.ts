import type { GraphApi } from '../graph/types.ts';

/** Stands in until the graph module has loaded, or for good if it cannot. Every answer is the documented empty one. */
export const noGraph: GraphApi = {
  ready: false,
  storage: null,
  boot: async () => false,
  startRound: async () => '',
  arrive: async () => ({ known: false, herds: [], forecasts: [], traces: [] }),
  eruption: async () => {},
  see: async () => [],
  shot: async () => ({ id: '', found: [], herdsMoved: [] }),
  finishHole: async () => {},
  finishRound: async () => null,
  advise: async () => null,
  lines: async () => [],
  why: async () => [],
  journal: async () => [],
  roads: async () => [],
  best: async () => null,
  neighbourhood: async () => ({ nodes: [], edges: [] }),
  cypher: async () => ({ columns: [], rows: [], error: 'The graph has not loaded.', ms: 0 }),
  exportSave: async () => '',
  importSave: async () => false,
  reset: async () => false,
};
