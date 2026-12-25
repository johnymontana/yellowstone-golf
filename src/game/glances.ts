/**
 * When the player looks up from the ball at what people came to see: once on the tee and once on the green, where it does
 * not stand in the picture anyway, or on the green at a famous pool beside it, and each time the geyser of the hole goes
 * up. Never while the hand is busy.
 */

/** Seconds without a touch before the lens looks away by itself. */
const REST = 1;
/** Seconds it stays: with a view, with a geyser that was at work already, and with one that goes up before his eyes. */
const STAY = 1.8;
const AT_WORK = 3.5;
const ERUPTION = 6.5;
/** Share of its full height from which a jet is worth turning round for. */
const RISEN = 0.3;

/** The lens, as far as it matters here. */
interface Lens {
  readonly shown: boolean;
  /** Beside the green lies a famous pool, which is not the sight of the hole. */
  readonly pool: boolean;
  lookOver(stay: number, eruption?: boolean): boolean;
}

export class Glances {
  private readonly done = new Set<string>();
  /** Seconds since the last touch. */
  private quiet = 0;
  /** This eruption has been looked at, and it began before his eyes. */
  private met = false;
  private rose = false;

  /** At the first hole, and at each new one. */
  reset(): void {
    this.done.clear();
    this.quiet = 0;
    this.met = false;
    this.rose = false;
  }

  /** The player has come to the ball, or touched the screen: he is given a moment. */
  touch(): void {
    this.quiet = 0;
  }

  /**
   * Each step while the player stands at the ball with nothing in the way. `place`: where he stands; `jet`: the height of
   * the geyser that is the sight of the hole, 0-1, or null if the sight is none; `still`: motion is reduced.
   */
  step(dt: number, place: 'tee' | 'green' | null, jet: number | null, still: boolean, lens: Lens): void {
    this.quiet += dt;
    if (jet === 0) this.met = false;
    if (jet !== null && jet < RISEN) this.rose = true;
    if (this.quiet < REST) return;
    if (jet !== null && jet >= RISEN && !this.met) {
      this.met = true;
      // One that was at work when he came and stands in the picture beside the line is no news.
      if (this.rose) lens.lookOver(ERUPTION, true);
      else if (!lens.shown) lens.lookOver(AT_WORK, true);
      return;
    }
    // A view that stands still is no reason to move the picture of somebody who asked for less motion. A geyser at rest is
    // hardly a view: it has its turn when it goes.
    const pool = place === 'green' && lens.pool;
    if (!place || still || (jet !== null && !pool) || this.done.has(place)) return;
    this.done.add(place);
    if (pool || !lens.shown) lens.lookOver(STAY);
  }
}
