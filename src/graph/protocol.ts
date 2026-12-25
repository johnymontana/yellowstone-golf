/** Messages between the page and the engine worker. Results travel as the engine's own JSON text. */
export interface Step {
  /** Name shown in the timings of the graph lens. */
  q: string;
  cypher: string;
  params?: unknown;
}

export type Op =
  | { op: 'open'; name: string; mode: 'opfs' | 'memory'; timeoutMs: number }
  | { op: 'run'; step: Step; readOnly?: boolean }
  | { op: 'tx'; steps: Step[] }
  | { op: 'close' }
  | { op: 'mem' };
export type Req = Op & { id: number };

/** One statement's answer: the wire envelope as text, and how long the engine took. */
export interface Raw {
  json: string;
  ms: number;
}
export type Res =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; message: string; trap: boolean; locked: boolean };

export interface Envelope<T> {
  columns: string[];
  rows: T[];
  stats: Record<string, number>;
  error: string | null;
}

export class GraphError extends Error {
  readonly trap: boolean;
  readonly locked: boolean;
  constructor(message: string, trap = false, locked = false) {
    super(message);
    this.name = 'GraphError';
    this.trap = trap;
    this.locked = locked;
  }
}
