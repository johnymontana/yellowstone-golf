import { expect, type Page } from '@playwright/test';
import type {} from '../src/main.ts';

export interface Session {
  page: Page;
  /** What the page complained about. */
  errors: string[];
}

/**
 * Load the page with its loop asleep, as if the tab were in the background: a software renderer would
 * otherwise spend the whole test drawing. Tests move the world with `step`.
 */
export async function load(page: Page): Promise<void> {
  await page.addInitScript(() =>
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }),
  );
  await page.goto('./');
  await page.waitForFunction(() => window.__game?.ready, null, { timeout: 60_000 });
  await page.evaluate(() => {
    window.__game.game.stop();
    delete (document as { hidden?: boolean }).hidden;
  });
}

/** Open the game on the title. */
export async function open(page: Page, settings: Record<string, unknown> = {}): Promise<Session> {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(
    (s) => {
      if (!localStorage.getItem('grand-loop/settings')) localStorage.setItem('grand-loop/settings', s);
    },
    JSON.stringify({ quality: 'low', ...settings }),
  );
  await load(page);
  await expect(page.getByRole('heading', { name: 'Grand Loop' })).toBeVisible();
  return { page, errors };
}

export const step = (page: Page, ms: number): Promise<void> =>
  page.evaluate((m) => window.__game.advance(m), ms);
export const stage = (page: Page): Promise<string> => page.evaluate(() => window.__game.game.stage);

/** From the title to the first tee, or to the tee of the hole with this name. */
export async function teeOff(page: Page, hole?: string): Promise<void> {
  await page.getByRole('button', { name: /^One hole/ }).click();
  const list = page.locator('.hole-index button');
  await (hole ? list.filter({ hasText: hole }) : list.first()).click();
  await page.getByRole('button', { name: /^Play / }).click();
  await expect.poll(() => stage(page), { timeout: 40_000 }).toBe('intro');
  await page.getByRole('button', { name: 'Skip' }).click();
  await step(page, 900);
  expect(await stage(page)).toBe('aim');
}

/** Let the world run until the ball is at rest and the next stance is taken. `skip` cuts the flight short, as a tap does. */
export const settle = (page: Page, skip = false): Promise<string> =>
  page.evaluate((cut) => {
    const g = window.__game;
    for (let i = 0; i < 120; i++) {
      g.advance(500);
      if (cut && g.game.stage === 'flight') g.game.skip();
      if (g.game.stage === 'aim' || g.game.stage === 'holed') break;
    }
    return g.game.stage;
  }, skip);

/** One pull and flick, sent in real time and not waiting for the page, as a thumb would. */
export async function flick(page: Page, touch: boolean, x: number, y: number, pull: number): Promise<void> {
  const c = await page.context().newCDPSession(page);
  const sent: Promise<unknown>[] = [];
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const send = (kind: 'down' | 'move' | 'up', Y: number) => {
    sent.push(
      touch
        ? c.send('Input.dispatchTouchEvent', {
            type: ({ down: 'touchStart', move: 'touchMove', up: 'touchEnd' } as const)[kind],
            touchPoints: kind === 'up' ? [] : [{ x, y: Y, id: 1 }],
          })
        : c.send('Input.dispatchMouseEvent', {
            type: ({ down: 'mousePressed', move: 'mouseMoved', up: 'mouseReleased' } as const)[kind],
            x,
            y: Y,
            button: 'left',
            buttons: kind === 'up' ? 0 : 1,
            clickCount: 1,
          }),
    );
  };
  const move = async (from: number, to: number, ms: number) => {
    const t = Date.now();
    for (let k = 0; k < 1;) {
      k = Math.min(1, (Date.now() - t) / ms);
      send('move', from + (to - from) * k);
      await wait(12);
    }
  };
  send('down', y);
  await wait(40);
  await move(y, y + pull, 650);
  await wait(80);
  await move(y + pull, y - 110, 190);
  send('up', y - 110);
  await Promise.all(sent);
}
