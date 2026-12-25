/**
 * The browser may take the graphics context away: memory is short, or the page was in the background. three.js
 * restores what it can, but the sky, the light and the pictures of the trees were drawn once and are gone.
 * The round is saved, so loading the page again is the honest way back.
 */
const PATIENCE = 4000;

export interface PictureLost {
  /** Stop, save and say so. The answer is whether to come back without asking. */
  lost(): boolean;
  /** It does not come back by itself: let the player try. */
  offer(): void;
  reload(): void;
}

export function watchPicture(
  canvas: EventTarget,
  page: EventTarget & { readonly hidden: boolean },
  on: PictureLost,
  patience = PATIENCE,
): void {
  let state: 'fine' | 'lost' | 'back' = 'fine';
  let ask = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const go = () => {
    clearTimeout(timer);
    // In the background there may be no memory to load it into, and nobody is waiting.
    if (state === 'fine' || page.hidden) return;
    if (state === 'back' && !ask) on.reload();
    else timer = setTimeout(on.offer, ask ? 0 : patience);
  };
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    if (state !== 'lost') ask = !on.lost();
    state = 'lost';
    go();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    state = 'back';
    go();
  });
  page.addEventListener('visibilitychange', go);
}
