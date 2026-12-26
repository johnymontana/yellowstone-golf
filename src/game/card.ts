/**
 * The swing card: what the thumb did, what that made of the club, and what the ball did because of it, so that a player can
 * see why a shot went where it went.
 */
import type { Launch, Lie, ShotPlan, ShotResult, Swing } from '../physics/types.ts';
import { WINDOWS } from '../physics/swing.ts';
import type { Difficulty } from '../physics/types.ts';
import { contactWord, flightWord, tempoWord, type Finish, type Sample, type Stroke } from './swing.ts';

/** A place of the thumb in pull lengths from the ring: right, and down. */
export type Spot = readonly [x: number, y: number];

export interface SwingCard {
  putt: boolean;
  /** "7-iron, pitch" */
  shot: string;
  /** The way of the thumb, thinned out; null where nothing was pulled: three taps, one tap. */
  trace: readonly Spot[] | null;
  /** The mark that stood on the gauge. */
  mark: number | null;
  swing: Swing & Partial<Stroke>;
  /** The same words that were shown at the strike. */
  words: string;
  /** One or two sentences: the hand first, then what the ball made of it. */
  why: string;
  /** Tempo by the windows of the level: "in time", "a little quick", "slow". Empty for a putt. */
  tempo: string;
  contact: string;
  launch: Launch;
  carry: number;
  total: number;
  finish: Finish;
  /** Ball speed that the lie took (-) or gave (+) beyond what such a lie usually does, as a share. */
  luck: number;
}

/** No more points than a small picture can show. */
const POINTS = 90;

export function traced(pts: readonly Sample[], L: number): Spot[] {
  const a = pts[0];
  if (!a) return [];
  const step = Math.max(1, Math.ceil(pts.length / POINTS));
  const out: Spot[] = [];
  for (let i = 0; i < pts.length; i += step) out.push([(pts[i]!.x - a.x) / L, (pts[i]!.y - a.y) / L]);
  const z = pts[pts.length - 1]!;
  out.push([(z.x - a.x) / L, (z.y - a.y) / L]);
  return out;
}

const way = (x: number): string => (x > 0 ? 'right' : 'left');

/** What of the hand sent the ball off its line, the greatest first; what does not matter is left out. */
function why(s: SwingCard['swing'], f: Finish, luck: number, level: Difficulty, lefty: boolean): string {
  const w = WINDOWS[level];
  const out: string[] = [];
  const low = s.low ?? 0;
  const off = s.off ?? 0;
  const flight = flightWord(f, lefty);
  // How the thumb spent its speed had more to do with it than how long it took.
  const pace = w.err * (s.slows ?? 0) * Math.sign(low) > Math.abs(low) / 2;
  if (f.bladed) out.push('The club took no sand and met the ball with its edge.');
  else if (low >= 0.06)
    out.push(
      pace
        ? 'The thumb slowed down on its way into the ring, so the club met the ground before the ball.'
        : 'The downswing was slow, so the club met the ground before the ball.',
    );
  else if (low <= -0.06)
    out.push(
      pace
        ? 'The thumb snatched from the top, so the club did not get down to the ball.'
        : 'The downswing was quick, so the club did not get down to the ball.',
    );
  if (Math.abs(off) >= 7)
    out.push(
      `The thumb crossed far to the ${way(off)} of the ring: the ball met the ${off > 0 !== lefty ? 'toe' : 'heel'}, not the middle of the face.`,
    );
  if (flight) {
    // Degrees between face and path, by what turned them.
    const lean = -0.55 * s.pathDeg;
    const cross = w.err * 38 * (s.cross ?? 0);
    const rest = s.faceDeg - s.pathDeg - lean - cross;
    const [most] = [
      { by: Math.abs(lean), t: 'lean' },
      { by: Math.abs(cross), t: 'cross' },
      { by: Math.abs(rest), t: 'tempo' },
    ].sort((a, b) => b.by - a.by);
    const curve = f.side - f.start;
    if (most!.t === 'lean' && s.flick !== undefined)
      out.push(
        `The flick leaned ${Math.round(Math.abs(s.flick))}° to the ${way(s.flick)}: the ball sets off that way and bends back past its line.`,
      );
    else if (most!.t === 'cross' && Math.abs(off) < 7)
      out.push(
        `The thumb passed the ring on the ${way(s.cross!)}, which turned the face that way, and the ball went after it.`,
      );
    else if (most!.t === 'tempo' && most!.by > 0.2 && Math.abs(low) < 0.06)
      out.push(
        `The downswing was ${s.tempo < 0 ? 'quicker' : 'slower'} than your usual one, which left the face pointing ${way(s.faceDeg)}.`,
      );
    else if (!out.length) out.push(`The ball bent to the ${way(curve)}.`);
  }
  if (Math.abs(luck) > 0.03)
    out.push(
      luck < 0
        ? `The lie took ${Math.round(-luck * 100)}% more speed than most like it.`
        : `The ball jumped out of its lie with ${Math.round(luck * 100)}% more speed than most.`,
    );
  if (s.power > 1.005) out.push('Past the full swing the face is harder to hold.');
  if (!out.length) return 'Straight through the ring and in good time.';
  return out.slice(0, 2).join(' ');
}

export function swingCard(o: {
  plan: ShotPlan;
  shot: string;
  swing: SwingCard['swing'];
  words: string;
  trace: SwingCard['trace'];
  mark: number | null;
  launch: Launch;
  result: ShotResult;
  finish: Finish;
  lie: { usual: Lie; drawn: Lie };
  level: Difficulty;
  lefty: boolean;
}): SwingCard {
  const { swing, finish, level, lefty, result } = o;
  const putt = o.plan.type === 'putt';
  const w = WINDOWS[level];
  const luck = o.lie.drawn.speed / o.lie.usual.speed - 1;
  const slow = tempoWord(swing, w);
  const slight = tempoWord(swing, w, false);
  return {
    putt,
    shot: o.shot,
    trace: o.trace,
    mark: o.mark,
    swing,
    words: o.words,
    why: putt
      ? Math.abs(finish.start) < 0.054
        ? 'Straight through the ring. What it did after that was the green.'
        : `The thumb passed the ring on the ${way(finish.start)}, and the putt set off that way.`
      : why(swing, finish, luck, level, lefty),
    tempo: putt ? '' : slow ? `Too ${slow}` : slight ? `A little ${slight}` : 'In time',
    contact: putt ? '' : contactWord(swing, lefty, finish.bladed),
    launch: o.launch,
    carry: result.carry,
    total: result.total,
    finish,
    luck,
  };
}
