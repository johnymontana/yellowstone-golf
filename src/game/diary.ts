/**
 * Stands in for the graph while it is not there: still on its way, failed, or lost. It answers with the documented
 * empty values and writes down what happens, in order and on the device, so that a hole played on a slow line, or a
 * whole visit without the graph, still reaches the player's record.
 */
import type { XZ } from '../course/types.ts';
import type { GraphApi, ShotRecord, Sight } from '../graph/types.ts';
import type { V3 } from '../physics/types.ts';
import { noGraph } from './graph-null.ts';
import { report } from './modules.ts';
import { keys, readJson, read, write } from './store.ts';

const TOLD = ['startRound', 'arrive', 'eruption', 'see', 'shot', 'finishHole', 'finishRound'] as const;
type Call = (typeof TOLD)[number];
/** A call of the graph with its arguments, or a place where the ball lay: what is to be found there only the graph knows. */
export type Entry = { [K in Call]: [K, ...Parameters<GraphApi[K]>] }[Call] | ['stood', string, XZ];

const KEY = 'waiting/';
/** Far more than a full loop. */
const MOST = 600;

/** What can be found by standing here. */
export const nearby = (sights: Sight[], at: XZ): Sight[] =>
  sights.filter(
    (s) => !s.found && s.how === 'near' && s.at && Math.hypot(at[0] - s.at[0], at[1] - s.at[1]) <= s.r,
  );

async function tell(g: GraphApi, e: Entry): Promise<unknown> {
  if (e[0] !== 'stood') return (g[e[0]] as (...a: unknown[]) => Promise<unknown>)(...e.slice(1));
  const found = [];
  for (const s of nearby((await g.sights?.(e[1])) ?? [], e[2]))
    found.push(...(await g.see(s.id, e[1], 'near')));
  return found;
}

const parse = (key: string): Entry[] => {
  const list = readJson<unknown>(key, null);
  return Array.isArray(list)
    ? list.filter(
        (e): e is Entry =>
          Array.isArray(e) && (e[0] === 'stood' || (TOLD as readonly unknown[]).includes(e[0])),
      )
    : [];
};
const keep = (key: string, list: Entry[]): void => write(key, list.length ? JSON.stringify(list) : null);

/** The round and the hole that whatever comes after `list` belongs to. A graph told the rest without them could not place it. */
function heading(list: Entry[]): Entry[] {
  let round: Entry | null = null;
  let hole: Entry | null = null;
  for (const e of list) {
    if (e[0] === 'startRound') round = ['startRound', e[1], true];
    if (e[0] === 'finishRound') round = null;
    if (e[0] === 'arrive') hole = e;
    else if (e[0] === 'startRound' || e[0] === 'finishRound') hole = null;
  }
  return [round, hole].filter((x) => x !== null);
}

export class Diary {
  readonly graph: GraphApi = {
    ...noGraph,
    ...Object.fromEntries(
      TOLD.map((k) => [
        k,
        (...a: unknown[]) => (this.add([k, ...a] as Entry), (noGraph[k] as () => unknown)()),
      ]),
    ),
  };
  private entries: Entry[] = [];
  /** One list for each visit: two tabs must not write over each other's. */
  private readonly key: string;

  constructor(now = Date.now()) {
    this.key = `${KEY}${now.toString(36)}`;
  }

  private add(e: Entry): void {
    this.forget();
    if (this.entries.length >= MOST) {
      // A page left open sees one eruption after the other. They make room for strokes.
      const i = this.entries.findIndex((x) => x[0] === 'eruption');
      if (i < 0 || e[0] === 'eruption') return;
      this.entries.splice(i, 1);
    }
    // The flight in full is large, and only the game looks at it.
    this.entries.push(
      e[0] === 'shot'
        ? [
            'shot',
            { ...e[1], result: { ...e[1].result, track: [] as unknown as ShotRecord['result']['track'] } },
          ]
        : e,
    );
    keep(this.key, this.entries);
  }

  /** Another tab has told the graph already, or the player had everything forgotten: only what comes now is new. */
  private forget(): void {
    if (this.entries.length && read(this.key) === null) this.entries = heading(this.entries);
  }

  stood(hole: string, at: V3): void {
    const last = this.entries[this.entries.length - 1];
    if (last?.[0] !== 'stood' || last[2][0] !== at[0] || last[2][1] !== at[2])
      this.add(['stood', hole, [at[0], at[2]]]);
  }

  /**
   * Tell the graph everything that waits, earlier visits first. What happens meanwhile is still written down here and
   * told as well; `done` runs in the same breath as the last of it. False when the graph went away before the end.
   */
  async into(g: GraphApi, heard: (e: Entry, answer: unknown) => void, done: () => void): Promise<boolean> {
    for (const key of keys()
      .filter((k) => k.startsWith(KEY) && k !== this.key)
      .sort())
      if (!(await this.read(g, key, parse(key), heard))) return false;
    this.forget();
    if (!(await this.read(g, this.key, this.entries, heard))) return false;
    done();
    return true;
  }

  private async read(
    g: GraphApi,
    key: string,
    list: Entry[],
    heard: (e: Entry, answer: unknown) => void,
  ): Promise<boolean> {
    let told: Entry[] = [];
    while (list.length) {
      const e = list[0]!;
      try {
        const answer = await tell(g, e);
        if (g.ready) heard(e, answer);
      } catch (x) {
        report('the graph', x);
      }
      if (!g.ready) {
        list.unshift(...told);
        return false;
      }
      told = heading([...told, e]);
      list.shift();
      keep(key, list.length ? [...told, ...list] : []);
    }
    return true;
  }
}
