/** Play without a network, and the game as an app of its own: what the screens ask and may do. All of it is optional. */
import { published } from '../course/files.ts';
import { keeperModule, report } from '../game/modules.ts';
import type { Game } from '../game/game.ts';
import type { Keeper } from './keeper.ts';
import { noNetwork } from './shelf.ts';

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
}

const listeners = new Set<() => void>();
const changed = () => {
  for (const f of listeners) f();
};
/** Hear of every change below. Returns the way to stop. */
export function onOffline(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** Knows the holes on this device. Null until the graph is up, and for good where nothing can be kept. */
export let keeper: Keeper | null = null;
/** Whether it may still come: not in development, in a frame of another page, or in a browser without workers. */
export let hope = false;

/** This hole will not open now. */
export const outOfReach = (id: string): boolean => noNetwork() && keeper !== null && !keeper.holes.has(id);

const framed = (): boolean => window.self !== window.top;
const able = (): boolean => published().length > 0 && !framed() && 'serviceWorker' in navigator;

/** After everything else is loaded: the first visit is not to share its line with this. */
export async function beginKeeping(game: Game): Promise<void> {
  if (!hope || keeper) return;
  try {
    const m = await keeperModule<typeof import('./keeper.ts')>();
    if (m) keeper = await m.begin(game, changed);
  } catch (e) {
    report('play without a network', e);
  }
  hope = keeper !== null;
  changed();
}

/* The game among the apps. */

let offer: InstallPrompt | null = null;
export const isApp = (): boolean =>
  matchMedia('(display-mode: standalone)').matches ||
  (navigator as { standalone?: boolean }).standalone === true;
/** An iPhone or iPad: there only the player can do it, from the Share menu. */
export const byHand = (): boolean =>
  'standalone' in navigator && navigator.maxTouchPoints > 0 && !isApp() && !framed();
export const canInstall = (): boolean => offer !== null;
export async function install(): Promise<void> {
  const o = offer;
  // It may be asked once only. A browser that is refused offers it again another time.
  offer = null;
  await o?.prompt().catch(() => {});
  changed();
}

/** Called first thing: the browser makes its offer only once. */
export function watch(): void {
  hope = able();
  addEventListener('beforeinstallprompt', (e) => {
    // Otherwise some browsers lay a strip of their own over the game.
    e.preventDefault();
    offer = e as InstallPrompt;
    changed();
  });
  addEventListener('appinstalled', () => {
    offer = null;
    changed();
  });
}
