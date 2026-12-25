/** Sound, if it is there: turns what happens in the game into calls on src/audio. */
import type { Sound, SoundKind } from '../audio/sound.ts';
import type { Hole } from '../course/hole.ts';
import type { ClubId, ShotEvent, Swing, V3 } from '../physics/types.ts';
import { soundModule } from './modules.ts';
import { clamp } from './random.ts';

const WOODS = new Set<ClubId>(['dr', '3w', '5w']);
const WEDGES = new Set<ClubId>(['pw', 'gw', 'sw', 'lw']);

export class Ears {
  private sound: Sound | null = null;
  private level = 0.8;
  private woken = false;
  private hole: Hole | null = null;

  async load(level: number): Promise<void> {
    this.level = level;
    const m = await soundModule<typeof import('../audio/sound.ts')>();
    if (!m) return;
    this.sound = m.createSound();
    this.sound.volume.master = this.level;
    this.sound.setHole(this.hole);
    if (this.woken) this.sound.unlock();
    document.addEventListener('visibilitychange', () =>
      document.hidden ? this.sound?.suspend() : this.sound?.resume(),
    );
  }

  volume(v: number): void {
    this.level = v;
    if (this.sound) this.sound.volume.master = v;
  }

  /** From a tap or a key: browsers stay silent until then. */
  wake(): void {
    this.woken = true;
    if (this.level > 0) this.sound?.unlock();
  }

  place(h: Hole): void {
    this.hole = h;
    this.sound?.setHole(h);
  }

  update(dt: number, at: V3, facing: number): void {
    this.sound?.listener(at, facing);
    this.sound?.update(dt);
  }

  play(kind: SoundKind, at: V3 | null = null, strength = 1): void {
    this.sound?.play(kind, at, clamp(strength, 0, 1));
  }

  strike(c: ClubId, s: Swing, at: V3): void {
    const kind =
      c === 'pt'
        ? 'strike-putter'
        : WOODS.has(c)
          ? 'strike-wood'
          : WEDGES.has(c)
            ? 'strike-wedge'
            : 'strike-iron';
    this.play(kind, at, c === 'pt' ? 0.25 + s.power * 0.6 : (0.3 + 0.7 * s.power) * (0.6 + 0.4 * s.strikeQ));
  }

  event(e: ShotEvent): void {
    if (e.kind === 'rest') return;
    const loud =
      e.kind === 'holed' || e.kind === 'lip'
        ? 1
        : e.kind === 'splash' || e.kind === 'scald' || e.kind === 'flagstick'
          ? 0.4 + e.speed / 30
          : e.speed / 22;
    if (loud > 0.03) this.play(e.kind, e.at, loud);
  }

  herd(species: string, at: V3): void {
    this.sound?.herd(species, at);
  }

  geyser(id: string, at: V3, power: number, splashing: boolean): void {
    this.sound?.geyser(id, at, power, splashing);
  }
}
