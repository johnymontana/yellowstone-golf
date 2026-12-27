/** Settings: the holes on this device, and the game among the apps. */
import type { Game } from '../game/game.ts';
import { byHand, canInstall, hope, install, keeper, onOffline, outOfReach } from '../offline/index.ts';
import { noNetwork } from '../offline/shelf.ts';
import { button, h, put, show } from './dom.ts';

/** Megabytes, the way a phone's own settings count them. */
const mb = (bytes: number): string =>
  `${Math.max(1, Math.round(bytes / 1e6)).toLocaleString('en-US')}\u00a0MB`;

/** What to say of a hole in a list while there is no network; empty when it will open. */
export const reach = (id: string): string => (outOfReach(id) ? 'Not on this device' : '');

/** The holes to choose from while there is no network, in a sentence; empty while there is one. */
export function reachText(game: Game): string {
  if (!noNetwork() || !keeper) return '';
  const n = keeper.holes.size;
  if (n === game.cards.length) return '';
  return `There is no network. ${n === 1 ? 'One hole is' : `${n} holes are`} on this device.`;
}

export function offlineSection(game: Game): { el: HTMLElement; close(): void } {
  const state = h('p', { role: 'status' });
  const bar = h('progress', { max: '1', 'aria-label': 'Holes fetched' });
  const all = button(
    '',
    () => {
      if (!keeper) return;
      // The browser is asked to spare all of this when the device runs short.
      if (!keeper.all) void navigator.storage?.persist?.().catch(() => false);
      keeper.keepAll(!keeper.all);
    },
    'button button-plain',
  );
  const clear = button(
    'Take the holes off this device',
    () => void keeper?.clear(game.hole?.json.id),
    'text-button',
  );
  const app = button('Install the game', () => void install(), 'button button-plain');
  const hand = h(
    'p',
    { class: 'quiet' },
    'To have the game on your home screen, open the Share menu of the browser and choose Add to Home Screen. The game there keeps a record of its own, so save a copy of yours here first and load it there.',
  );
  const act = h('div', { class: 'actions' }, all);
  const holes = h(
    'div',
    null,
    h(
      'p',
      { class: 'quiet' },
      'Every hole you play stays on this device, and opens again without a network.',
    ),
    state,
    bar,
    act,
    clear,
  );
  const el = h('section', { class: 'save offline' }, h('h3', null, 'Without a network'), holes, app, hand);
  /** Bytes there were to fetch when it began. */
  let whole = 0;
  const draw = () => {
    show(app, canInstall());
    show(hand, byHand());
    show(holes, keeper !== null || hope);
    show(el, !holes.hidden || !app.hidden || !hand.hidden);
    const k = keeper;
    for (const e of [act, clear, bar]) show(e, k !== null);
    if (!k) {
      put(state, 'The game is still being put away for that.');
      return;
    }
    const { kept, left } = k.bytes;
    const n = game.cards.length;
    const has = k.holes.size;
    const coming = k.all && left > 0;
    whole = coming ? Math.max(whole, left) : 0;
    show(bar, coming);
    // The bar tells how far it is. Nobody wants to hear every megabyte.
    state.setAttribute('aria-live', coming ? 'off' : 'polite');
    if (whole) bar.value = 1 - left / whole;
    const now =
      has === n
        ? `All ${n} holes are on this device.`
        : `${has === 1 ? '1 hole is' : `${has} holes are`} on this device.`;
    put(
      state,
      k.trouble === 'full'
        ? `${now} There is no room for more.`
        : k.trouble === 'gone'
          ? `${now} A newer version of the game has come out. Open the game again to fetch the rest.`
          : coming
            ? `${now} ${mb(left)} to fetch${k.trouble === 'away' || noNetwork() ? ', as soon as there is a network' : ''}. You can go on playing.`
            : `${now} That takes up ${mb(kept)}.`,
    );
    show(act, left > 0);
    all.textContent = k.all ? 'Stop' : `Fetch all ${n} holes, ${mb(left)}`;
    all.disabled = !k.all && noNetwork();
    // Without a network they could not be fetched again.
    show(clear, has > 1 && !coming && !noNetwork());
  };
  draw();
  const stop = onOffline(draw);
  addEventListener('online', draw);
  addEventListener('offline', draw);
  return {
    el,
    close: () => {
      stop();
      removeEventListener('online', draw);
      removeEventListener('offline', draw);
    },
  };
}
