/** The actors of a hole. Each may be missing; the game asks for things here and never checks. */
import type { HerdState } from '../graph/types.ts';
import type { ShotEvent, ShotResult, V3 } from '../physics/types.ts';
import type {
  Actor,
  BallActor,
  CourseActor,
  EffectsActor,
  GeyserActor,
  GolferActor,
  GuidesActor,
  WildlifeActor,
} from '../render/types.ts';
import type { ForestActor } from '../render/forest.ts';
import type { GrassActor } from '../render/grass.ts';
import type { SteamActor } from '../render/steam.ts';
import type { World } from '../render/world.ts';
import { attempt, report, sceneModule } from './modules.ts';

interface Parts {
  ball: BallActor;
  golfer: GolferActor;
  course: CourseActor;
  guides: GuidesActor;
  effects: EffectsActor;
  geysers: GeyserActor;
  wildlife: WildlifeActor;
  forest: ForestActor;
  grass: GrassActor;
  steam: SteamActor;
  falls: Actor;
  birds: Actor;
}
export type Part = keyof Parts;

/** What the title shows. The rest may arrive behind it, what the player touches first before the others. */
const VIEW: Part[] = ['course', 'forest', 'steam', 'geysers', 'falls'];
const REST: Part[] = ['ball', 'golfer', 'guides', 'grass', 'effects', 'wildlife', 'birds'];
export const PARTS = { view: VIEW.length, rest: REST.length };

type Module = { create(w: World, o?: { who: 'a' | 'b' }): Promise<Actor> };

export class Cast {
  readonly parts: Partial<Parts> = {};
  private readonly world: World;
  private golfer: 'a' | 'b';
  private gone = false;
  private loading: Promise<void> = Promise.resolve();

  constructor(world: World, golfer: 'a' | 'b') {
    this.world = world;
    this.golfer = golfer;
  }

  /** The code of all parts, ahead of their time. */
  static fetch(): void {
    for (const p of [...VIEW, ...REST]) void sceneModule(p);
  }

  /**
   * Load every part for the hole the world shows, ready to be drawn without a pause. `view` resolves when what can
   * be seen from afar is in or has failed, `whole` when everything is. `behind` a picture that is already shown the
   * rest comes one by one, because each part is heavy on a phone.
   */
  load(behind: boolean, onPart: (part: Part) => void): { view: Promise<void>; whole: Promise<void> } {
    const { world } = this;
    const part = async (name: Part, shown: boolean): Promise<Actor | null> => {
      let a: Actor | null = null;
      let who = this.golfer;
      const m = await sceneModule<Module>(name);
      if (m?.create && !this.gone) {
        try {
          who = this.golfer;
          a = await (name === 'golfer' ? m.create(world, { who }) : m.create(world));
          if (shown) await world.prepare(a);
        } catch (e) {
          if (!this.gone) report(`the ${name}`, e);
        }
      }
      if (this.gone) {
        a?.dispose();
        return null;
      }
      if (a) {
        world.add(a);
        (this.parts as Record<string, Actor>)[name] = a;
        // The driver compiles while the next part is built.
        if (!shown) void world.prepare(a);
        // The player chose the other one meanwhile.
        if (name === 'golfer' && who !== this.golfer) await this.recast(this.golfer);
      }
      onPart(name);
      return a;
    };
    const ground = () =>
      world.sharpen().catch((e) => {
        if (!this.gone) report('the ground', e);
      });
    const view = (async () => {
      await Promise.all(
        behind
          ? VIEW.map((p) => part(p, false))
          : [...[...VIEW, ...REST].map((p) => part(p, false)), ground()],
      );
      if (!this.gone) await world.prepare();
      if (!this.gone)
        attempt('the first picture', () => world.rehearse(undefined, this.parts.course), undefined);
    })();
    const whole = !behind
      ? view
      : (async () => {
          await view;
          if (this.gone) return;
          const near = ground();
          const late: Actor[] = [];
          for (const p of REST) {
            await new Promise((r) => setTimeout(r));
            if (this.gone) return;
            const a = await part(p, true);
            if (a) late.push(a);
          }
          await near;
          if (!this.gone) attempt('the first picture', () => world.rehearse(late), undefined);
        })();
    this.loading = whole.catch(() => {});
    return { view, whole };
  }

  get who(): 'a' | 'b' {
    return this.golfer;
  }

  /** The other golfer on the same hole. Resolves when the figure stands there, or could not be made. */
  async recast(who: 'a' | 'b'): Promise<void> {
    this.golfer = who;
    // Not there yet: see load().
    if (!this.parts.golfer) return;
    const m = await sceneModule<{ create(w: World, o: { who: 'a' | 'b' }): Promise<GolferActor> }>('golfer');
    try {
      const a = await m?.create(this.world, { who });
      if (a) await this.world.prepare(a);
      const old = this.parts.golfer;
      if (!a) return;
      if (this.gone || !old || who !== this.golfer) {
        a.dispose();
        return;
      }
      this.world.remove(old);
      this.world.add(a);
      this.parts.golfer = a;
    } catch (e) {
      report('the golfer', e);
    }
  }

  /** The world is about to dispose of the actors. Resolves when none is still being made. */
  leave(): Promise<void> {
    this.gone = true;
    for (const k of Object.keys(this.parts)) delete (this.parts as Record<string, unknown>)[k];
    return this.loading;
  }

  /** Call one actor; a failure inside it is reported once and forgotten. */
  ask<K extends Part, R>(part: K, f: (a: Parts[K]) => R): R | undefined {
    const a = this.parts[part];
    return a ? attempt(`the ${part}`, () => f(a as Parts[K]), undefined) : undefined;
  }

  /** Turf, sand and splashes of one event. */
  burst(e: ShotEvent, r: ShotResult): void {
    const kind = (
      {
        sand: 'sand',
        splash: 'splash',
        scald: 'scald',
        trunk: 'wood',
        canopy: 'needles',
        hard: 'dust',
        bounce: 'turf',
      } as const
    )[e.kind as 'sand'];
    if (!kind || (e.kind === 'bounce' && e.speed < 5)) return;
    const dir = (Math.atan2(r.end[0] - r.start[0], -(r.end[2] - r.start[2])) * 180) / Math.PI;
    this.ask('effects', (a) => a.burst(kind, e.at, e.speed, dir));
  }

  herds(h: HerdState[]): void {
    this.ask('wildlife', (a) => a.setHerds(h));
  }

  place(at: V3): void {
    this.ask('ball', (b) => b.place(at));
  }
}
