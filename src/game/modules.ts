/**
 * Optional parts of the game, loaded one by one. A part that is missing or fails leaves a gap in the
 * scenery, never a stopped game: it is reported once and skipped.
 */
import { part } from '../course/files.ts';

type Load = () => Promise<unknown>;

const scene = import.meta.glob([
  '../render/{forest,grass,golfer,course,ball,guides,effects,steam,geysers,falls,wildlife,birds}.ts',
]) as Record<string, Load>;
const parts = import.meta.glob([
  '../graph/index.ts',
  '../audio/sound.ts',
  '../ui/map/index.ts',
  '../offline/keeper.ts',
]) as Record<string, Load>;

const told = new Set<string>();
export const trouble: string[] = [];

export function report(what: string, e: unknown): void {
  if (told.has(what)) return;
  told.add(what);
  const why = e instanceof Error ? e.message : String(e);
  trouble.push(`${what}: ${why}`);
  console.warn(`Grand Loop runs without ${what}: ${why}`);
}

async function load<T>(what: string, f: Load | undefined): Promise<T | null> {
  if (!f) {
    report(what, 'not in this build');
    return null;
  }
  try {
    return (await part(f)) as T;
  } catch (e) {
    report(what, e);
    return null;
  }
}

export const sceneModule = <T>(name: string): Promise<T | null> =>
  load<T>(name, scene[`../render/${name}.ts`]);
export const graphModule = <T>(): Promise<T | null> => load<T>('graph', parts['../graph/index.ts']);
export const soundModule = <T>(): Promise<T | null> => load<T>('sound', parts['../audio/sound.ts']);
export const mapModule = <T>(): Promise<T | null> => load<T>('maps', parts['../ui/map/index.ts']);

export const keeperModule = <T>(): Promise<T | null> =>
  load<T>('play without a network', parts['../offline/keeper.ts']);

/** Run something that must not stop the game. */
export function attempt<T>(what: string, f: () => T, otherwise: T): T {
  try {
    return f();
  } catch (e) {
    report(what, e);
    return otherwise;
  }
}
