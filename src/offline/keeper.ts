/**
 * The page's side of play without a network. Once the game is up it sees to it that what was played with lies on the
 * shelf, and fetches all other holes when the player wishes it. The worker does the fetching and the writing, a few files
 * at a time, so nothing of it runs beside a frame, and while a hole is loading the line is left to that.
 */
import { placeOf, published, RELEASE, takeAsked } from '../course/files.ts';
import type { Game } from '../game/game.ts';
import { read, write } from '../game/store.ts';
import type { Tier } from '../render/quality.ts';
import { holeOf, wanted, whole } from './holes.ts';
import { nameIn, onShelf, takeOff, type Answer, type Ask, type Trouble } from './shelf.ts';

/** Bytes of each file, in the order of the marks. */
declare const __SIZES__: readonly number[] | undefined;

/** Storage key of the wish to have all holes. */
const WISH = 'offline';
/** One message to the worker: so many bytes, or one file. A browser may stop a worker that is busy for minutes. */
const LOAD = 2e6;
/** A hole that lacks no more than this is made whole unasked: mostly its map, 0.2 to 0.7 MB. */
const CRUMBS = 1.5e6;
/**
 * What a hole may come to need by chance, though the last visit did not. Herds move from hole to hole, and the rules know
 * of one whose model is missing: the player would meet it unseen. Geysers and birds are heard when they feel like it.
 * The park map lacks its closest sheets, which it can do without.
 */
const CHANCE =
  /^(models\/animal-\w+\.glb|audio\/\w+\.mp3|maps\/(park\.json|park-far\.webp|(park|survey)-2048\.webp))$/;
/** How often a file is asked for in vain before the next hole or the network's return has to call again. */
const TRIES = 5;

export interface Needs {
  tier: Tier;
  files: readonly string[];
  sizes: readonly number[];
  asked(): string[];
  /** A hole is on its way to the player: do not take the line from it. */
  busy(): boolean;
  /** A round has been begun. Whoever only looks at the title is spared every extra byte. */
  playing(): boolean;
  /** The player pays for the line, or asked the browser to be sparing. */
  frugal(): boolean;
  shelf(): Promise<Set<string>>;
  ask(a: Ask): Promise<Answer>;
  /** Resolves after a while, or when there is a network again. */
  later(): Promise<void>;
  changed(): void;
}

export class Keeper {
  /** Every hole is wanted. */
  all = read(WISH) === 'all';
  /** Files of that wish are being fetched. */
  busy = false;
  trouble: Trouble | null = null;
  private readonly need: Needs;
  private readonly size: Map<string, number>;
  private readonly mine: readonly string[];
  private have = new Set<string>();
  /** Asked for by the game and not known to be on the shelf. */
  private used = new Set<string>();
  private running = false;
  private again = false;
  private ids: Set<string> | null = null;

  constructor(need: Needs) {
    this.need = need;
    this.size = new Map(need.files.map((f, i) => [f, need.sizes[i] ?? 0]));
    this.mine = need.files.filter((f) => wanted(f, need.tier));
  }

  private has = (f: string): boolean => this.have.has(placeOf(f));
  private weigh = (files: readonly string[]): number =>
    files.reduce((n, f) => n + (this.size.get(f) ?? 0), 0);

  /** The holes that open without a network. */
  get holes(): ReadonlySet<string> {
    return (this.ids ??= whole(this.need.files, this.need.tier, this.has));
  }
  /** Bytes of what is kept, and of what all holes would still take. */
  get bytes(): { kept: number; left: number } {
    return {
      kept: this.weigh(this.need.files.filter(this.has)),
      left: this.weigh(this.mine.filter((f) => !this.has(f))),
    };
  }

  /** What to fetch, the most useful first. */
  private lacking(): string[] {
    const lack = (f: string) => !this.has(f);
    const out = new Set([...this.used].filter(lack));
    const add = (files: readonly string[]) => files.filter(lack).forEach((f) => out.add(f));
    if (this.all) {
      // Every hole needs the shared files; then one hole after the other becomes whole.
      add(this.mine.filter((f) => !holeOf(f)));
      add(this.mine);
    } else if (this.need.playing() && !this.need.frugal()) {
      add(this.mine.filter((f) => CHANCE.test(f)));
      const known = new Set(this.need.files);
      for (const p of this.have) {
        // Kept from an older release, and changed since. Holes are counted below.
        const f = p.replace(/^data\//, '').replace(/-[0-9a-f]{8}(?=\.\w+$)/, '');
        if (p !== f && known.has(f) && !holeOf(f)) add([f]);
      }
      const short = new Map<string, string[]>();
      const begun = new Set<string>();
      for (const f of this.mine) {
        const id = holeOf(f);
        if (!id) continue;
        if (lack(f)) short.set(id, [...(short.get(id) ?? []), f]);
        else begun.add(id);
      }
      for (const [id, files] of short) if (begun.has(id) && this.weigh(files) <= CRUMBS) add(files);
    }
    return [...out];
  }

  /** Put on the shelf what belongs there. Called when a hole has arrived, when the network is back and when the wish changes. */
  async tend(): Promise<void> {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.again = false;
        this.have = await this.need.shelf();
        this.ids = null;
        for (const f of this.need.asked()) this.used.add(f);
        if (await this.fill())
          await this.need.ask({
            do: 'tidy',
            from: nameIn(new URL('./', document.baseURI).href, RELEASE) ?? '',
            data: this.need.files.map(placeOf),
          });
      } while (this.again);
    } finally {
      this.running = false;
      this.busy = false;
      this.need.changed();
    }
  }

  /** True when nothing is lacking any more. */
  private async fill(): Promise<boolean> {
    this.trouble = null;
    let failed = 0;
    for (;;) {
      const lack = this.lacking();
      if (!lack.length) break;
      while (this.need.busy()) await new Promise((r) => setTimeout(r, 500));
      const load: string[] = [];
      for (let n = 0; lack.length && (!load.length || n + this.weigh([lack[0]!]) <= LOAD);) {
        n += this.weigh([lack[0]!]);
        load.push(lack.shift()!);
      }
      this.busy = this.all;
      this.need.changed();
      const { kept, trouble } = await this.need.ask({ do: 'keep', files: load.map(placeOf) });
      for (const p of kept) this.have.add(p);
      if (kept.length) this.ids = null;
      this.trouble = trouble;
      failed = trouble ? failed + 1 : 0;
      if (trouble === 'full' && this.all) this.wish(false);
      if (trouble === 'full' || trouble === 'gone' || failed >= TRIES) return false;
      if (trouble) {
        this.need.changed();
        await this.need.later();
      }
    }
    this.used.clear();
    return true;
  }

  private wish(on: boolean): void {
    this.all = on;
    write(WISH, on ? 'all' : null);
  }

  /** Have every hole on the device, or fetch no more of them. What is there stays. */
  keepAll(on: boolean): void {
    this.wish(on);
    if (!on) this.busy = false;
    this.need.changed();
    if (on) void this.tend();
  }

  /** Take the holes off the device, all but the one that is played. The next one played is kept again. */
  async clear(but: string | undefined): Promise<void> {
    this.wish(false);
    const off = [...this.have].filter((p) => {
      const id = holeOf(p.replace(/^data\//, ''));
      return id !== null && id !== but;
    });
    for (const f of this.used) if (holeOf(f) !== null && holeOf(f) !== but) this.used.delete(f);
    await takeOff(off);
    for (const p of off) this.have.delete(p);
    this.ids = null;
    this.trouble = null;
    this.need.changed();
  }
}

/** Resolves with a worker that is at work, on a first visit once it has put the program on the shelf. */
async function atWork(reg: ServiceWorkerRegistration): Promise<void> {
  if (reg.active) return;
  const w = reg.installing ?? reg.waiting;
  await new Promise<void>((done, fail) => {
    const look = () => {
      if (reg.active || w?.state === 'activated') done();
      else if (!w || w.state === 'redundant') fail(new Error('the worker could not put the program away'));
    };
    w?.addEventListener('statechange', look);
    look();
  });
}

export async function begin(game: Game, changed: () => void): Promise<Keeper> {
  const sw = navigator.serviceWorker;
  // Some guards answer with nothing instead of refusing.
  const reg = (await sw.register(new URL('sw.js', document.baseURI), { updateViaCache: 'none' })) as
    ServiceWorkerRegistration | undefined;
  if (!reg) throw new Error('no worker is allowed here');
  await atWork(reg);
  const line = (navigator as { connection?: { saveData?: boolean; type?: string } }).connection;
  const keeper = new Keeper({
    tier: game.quality.tier,
    files: published(),
    sizes: typeof __SIZES__ === 'undefined' ? [] : __SIZES__,
    asked: takeAsked,
    busy: () => game.stage === 'loading',
    playing: () => game.round !== null,
    frugal: () => line?.saveData === true || line?.type === 'cellular',
    shelf: onShelf,
    ask: (a) =>
      new Promise((done) => {
        const { port1, port2 } = new MessageChannel();
        const end = (r: Answer) => {
          clearTimeout(late);
          port1.close();
          done(r);
        };
        // The browser may have stopped the worker in the middle.
        const late = setTimeout(() => end({ kept: [], trouble: 'away' }), 150_000);
        port1.onmessage = (e: MessageEvent<Answer>) => end(e.data);
        reg.active!.postMessage(a, [port2]);
      }),
    later: () =>
      new Promise((done) => {
        const end = () => {
          clearTimeout(t);
          removeEventListener('online', end);
          done();
        };
        const t = setTimeout(end, 60_000);
        addEventListener('online', end);
      }),
    changed,
  });
  /** The hole on the screen, and whether a round is under way. */
  const now = () => `${game.hole?.json.id} ${game.round !== null}`;
  let seen = '';
  const look = () => {
    if (game.stage === 'loading' || seen === now()) return;
    seen = now();
    // Trees and animals may still be on their way.
    void Promise.resolve(game.arriving).then(() => keeper.tend());
  };
  game.listen((e) => {
    if (e.type === 'stage') look();
  });
  addEventListener('online', () => void keeper.tend());
  sw.addEventListener('controllerchange', () => void keeper.tend());
  look();
  return keeper;
}
