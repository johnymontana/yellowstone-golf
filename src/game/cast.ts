/** The actors of a hole. Each may be missing; the game asks for things here and never checks. */
import type { HerdState } from '../graph/types.ts';
import type { ShotEvent, ShotResult, V3 } from '../physics/types.ts';
import type { Actor, BallActor, CourseActor, EffectsActor, GeyserActor, GolferActor, GuidesActor, WildlifeActor } from '../render/types.ts';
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

/** What the player touches first comes first. */
const ORDER: Part[] = ['ball', 'course', 'golfer', 'guides', 'forest', 'grass', 'steam', 'geysers', 'falls', 'effects', 'wildlife', 'birds'];

export class Cast {
  readonly parts: Partial<Parts> = {};
  private readonly world: World;
  private readonly golfer: 'a' | 'b';
  private gone = false;

  constructor(world: World, golfer: 'a' | 'b') {
    this.world = world;
    this.golfer = golfer;
  }

  /** Load every part for the hole the world shows. Resolves when all are in or have failed. */
  async load(onPart: (part: Part, done: number, of: number) => void): Promise<void> {
    let done = 0;
    // Fetch the code together, build one at a time: each build is heavy on a phone.
    const code = ORDER.map((p) => sceneModule<{ create(w: World, o?: { who: 'a' | 'b' }): Promise<Actor> }>(p));
    for (const [i, name] of ORDER.entries()) {
      const m = await code[i];
      if (this.gone) return;
      if (m?.create) {
        try {
          const a = await (name === 'golfer' ? m.create(this.world, { who: this.golfer }) : m.create(this.world));
          if (this.gone) {
            a.dispose();
            return;
          }
          this.world.add(a);
          (this.parts as Record<string, Actor>)[name] = a;
        } catch (e) {
          report(`the ${name}`, e);
        }
      }
      onPart(name, ++done, ORDER.length);
      await new Promise((r) => setTimeout(r));
    }
  }

  /** The world has disposed of the actors, or is about to. */
  leave(): void {
    this.gone = true;
    for (const k of Object.keys(this.parts)) delete (this.parts as Record<string, unknown>)[k];
  }

  /** Call one actor; a failure inside it is reported once and forgotten. */
  ask<K extends Part, R>(part: K, f: (a: Parts[K]) => R): R | undefined {
    const a = this.parts[part];
    return a ? attempt(`the ${part}`, () => f(a as Parts[K]), undefined) : undefined;
  }

  /** Turf, sand and splashes of one event. */
  burst(e: ShotEvent, r: ShotResult): void {
    const kind = ({ sand: 'sand', splash: 'splash', scald: 'scald', trunk: 'wood', canopy: 'needles', hard: 'dust', bounce: 'turf' } as const)[e.kind as 'sand'];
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
