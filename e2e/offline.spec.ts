/** Play without a network: the build behind Vercel's headers, with its service worker, and then without a host. */
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { hash } from '../src/game/random.ts';
import { dayOf } from '../src/game/state.ts';
import { serve, type Answer } from '../tools/preview-vercel.mjs';
import { load, open, settle, stage, teeOff } from './play.ts';

const PORT = 4181;
let asked: Answer[] = [];
let server: Awaited<ReturnType<typeof serve>> | null = null;
const up = async (dir = 'dist') => {
  server = await serve({ port: PORT, dir, log: (a) => asked.push(a) });
};
const down = async () => {
  const s = server;
  server = null;
  s?.closeAllConnections();
  if (s) await new Promise((r) => s.close(r));
};
test.beforeEach(async () => {
  asked = [];
  await up();
});
test.afterEach(down);
// All others play without the worker, so that they can stop single requests.
test.use({ baseURL: `http://localhost:${PORT}/`, serviceWorkers: 'allow' });

const graph = (page: Page) =>
  expect.poll(() => page.evaluate(() => window.__game.game.graphState), { timeout: 90_000 }).toBe('ready');
const kept = (page: Page) => page.evaluate(() => [...(window.__game.keeper?.holes ?? [])].sort());
/** Until everything that comes by itself is there. */
const idle = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => (window.__game.keeper as unknown as { running: boolean }).running), {
      timeout: 90_000,
    })
    .toBe(false);
const shots = (page: Page) =>
  page.evaluate(
    async () => (await window.__game.game.graph.cypher('MATCH (s:Shot) RETURN count(s) AS n')).rows[0]?.n,
  );
/** Until the hole on the screen can be opened without a network. */
const keeps = async (page: Page) => {
  const id = await page.evaluate(() => window.__game.game.hole!.json.id);
  await expect.poll(() => kept(page), { timeout: 90_000 }).toContain(id);
  return id;
};
const other = (page: Page, not: string) =>
  page.evaluate((id) => window.__game.game.cards.find((c) => c.id !== id)!, not);

test('a hole that was played opens again without a network, with its record and its map', async ({
  page,
}) => {
  const { errors } = await open(page);
  await graph(page);
  const title = asked.reduce((n, a) => n + a.bytes, 0);
  await keeps(page);
  // Whoever only looks in pays next to nothing for it: a few small parts of the program.
  expect(asked.reduce((n, a) => n + a.bytes, 0) - title).toBeLessThan(400_000);
  await teeOff(page);
  const id = await keeps(page);
  await page.evaluate(() => window.__game.swing());
  await settle(page, true);
  await expect.poll(() => page.evaluate(() => window.__game.keeper!.trouble)).toBeNull();
  // Its map comes by itself, though nobody has opened it.
  await expect.poll(() => asked.filter((a) => a.path.includes(`/${id}/map-`)).length).toBeGreaterThan(0);
  await idle(page);
  expect(asked.filter((a) => a.status >= 400)).toEqual([]);
  // Any herd may stand here at the next visit, and any geyser may go off: nothing of that may be missing then.
  const chance = [
    ...readdirSync('public/models').filter((f) => f.startsWith('animal-')),
    ...readdirSync('public/audio').filter((f) => f.endsWith('.mp3')),
  ].map((f) => f.replace(/\.\w+$/, ''));
  const missing = () =>
    page.evaluate(async (names) => {
      const c = await caches.open((await caches.keys())[0]!);
      const there = (await c.keys()).map((r) => r.url.replace(/^.*\/|-[0-9a-f]{8}\.\w+$/g, ''));
      return names.filter((f) => !there.includes(f));
    }, chance);
  await expect.poll(missing).toEqual([]);
  // The stroke is written down in the background, half a second after the ball lies still.
  await expect.poll(() => shots(page)).toBe(1);

  await down();
  await load(page);
  await graph(page);
  expect(await shots(page)).toBe(1);
  // The park map lacks only its closest sheets, which it can do without.
  const lost: string[] = [];
  page.on('requestfailed', (r) => void (/maps\/\w+-4096-/.test(r.url()) || lost.push(r.url())));
  await page.getByRole('button', { name: 'Park map' }).click();
  const paper = () => page.locator('.gm-canvas').evaluate((c) => c.parentElement!.style.background);
  await expect.poll(paper).not.toBe('');
  await page.locator('.sheet:not([inert]) .band-close').click();
  await page.getByRole('button', { name: /^Carry on/ }).click();
  await expect.poll(() => stage(page), { timeout: 40_000 }).toMatch(/aim|holed/);
  if ((await stage(page)) === 'aim') {
    await page.getByRole('button', { name: 'Hole map' }).click();
    await expect(page.locator('.gm-canvas')).toBeVisible();
    await page.locator('.sheet:not([inert]) .band-close').click();
    await page.evaluate(() => window.__game.swing());
    await settle(page, true);
  }
  expect(lost).toEqual([]);
  expect(errors).toEqual([]);
});

test('a hole that is not there says so, before and after it is chosen', async ({ page, context }) => {
  await open(page);
  const id = await keeps(page);
  await down();
  await context.setOffline(true);
  const c = await other(page, id);
  await page.getByRole('button', { name: /^One hole/ }).click();
  await expect(page.getByText('There is no network. One hole is on this device.')).toBeVisible();
  // The one that is there is offered.
  await expect(page.locator('.hole-index [aria-pressed="true"]')).not.toContainText('Not on this device');
  const row = page.locator('.hole-index button', { hasText: c.name });
  await expect(row).toContainText('Not on this device');
  await row.click();
  await page.getByRole('button', { name: /^Play / }).click();
  await expect(page.getByText('There is no network, and this hole is not on this device.')).toBeVisible();
  await page.getByRole('button', { name: 'Back to the start' }).click();
  await expect.poll(() => stage(page)).toBe('title');

  // The hole behind the title changes from day to day. Without a network it is one that is there.
  const ids = await page.evaluate(() => {
    localStorage.setItem('grand-loop/explored', '[]');
    return window.__game.game.cards.map((c) => c.id);
  });
  const days = Array.from({ length: 9 }, (_, i) => new Date(2027, 0, 1 + i, 12));
  await page.clock.setSystemTime(days.find((d) => ids[hash(dayOf(d)) % ids.length] !== id)!);
  // Once the browser knows that there is none, once it only finds nobody at home.
  for (const off of [true, false]) {
    await context.setOffline(off);
    await load(page);
    expect(await page.evaluate(() => window.__game.game.hole!.json.id)).toBe(id);
  }
});

test('the browser may install the game, and it is offered in the settings', async ({ page, context }) => {
  await open(page);
  await keeps(page);
  const cdp = await context.newCDPSession(page);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  // Tests run in a private window, which installs nothing. There is no other obstacle.
  expect(installabilityErrors.map((e) => e.errorId).filter((e) => e !== 'in-incognito')).toEqual([]);
  expect((await cdp.send('Page.getAppManifest')).errors).toEqual([]);
  await page.evaluate(() => {
    const e = new Event('beforeinstallprompt', { cancelable: true });
    dispatchEvent(Object.assign(e, { prompt: () => Promise.resolve((document.title = 'asked')) }));
    if (!e.defaultPrevented) throw new Error('the browser would lay its own strip over the game');
  });
  await page.getByRole('button', { name: 'Settings' }).click();
  const button = page.getByRole('button', { name: 'Install the game' });
  await button.click();
  await expect(button).toBeHidden();
  expect(await page.title()).toBe('asked');
});

test('all holes come on a wish, and open without a network', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'Once is enough: 125 MB');
  await open(page);
  await keeps(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /^Fetch all \d+ holes, \d+.MB$/ }).click();
  const n = await page.evaluate(() => window.__game.game.cards.length);
  await expect(page.getByText(`All ${n} holes are on this device.`)).toBeVisible({ timeout: 120_000 });
  await page.locator('.sheet:not([inert]) .band-close').click();
  const seen = await page.evaluate(() => window.__game.game.hole!.json.id);
  await down();
  const c = await page.evaluate((id) => window.__game.game.cards.findLast((c) => c.id !== id)!, seen);
  const lost: string[] = [];
  page.on('requestfailed', (r) => lost.push(r.url()));
  await teeOff(page, c.name);
  expect(await page.evaluate(() => window.__game.game.hole!.json.id)).toBe(c.id);
  await page.evaluate(() => window.__game.swing());
  await settle(page, true);
  expect(lost).toEqual([]);
});

test('a new release takes over at the next visit, and not under the player', async ({ page }) => {
  await open(page);
  await keeps(page);
  // The next release: one part of the program has another name, and the page says so.
  const dir = mkdtempSync(join(tmpdir(), 'release-'));
  try {
    cpSync('dist', dir, { recursive: true });
    const main = /assets\/(index-[\w-]{8})\.js/.exec(readFileSync(join(dir, 'index.html'), 'utf8'))![1]!;
    const css = /assets\/(index-[\w-]{8})\.css/.exec(readFileSync(join(dir, 'index.html'), 'utf8'))![1]!;
    expect(main).not.toBe(css);
    cpSync(join(dir, `assets/${css}.css`), join(dir, 'assets/index-NextOne1.css'));
    rmSync(join(dir, `assets/${css}.css`));
    for (const f of ['index.html', 'sw.js'])
      writeFileSync(
        join(dir, f),
        readFileSync(join(dir, f), 'utf8')
          .replaceAll(`${css}.css`, 'index-NextOne1.css')
          .replace('<title>Grand Loop', '<title>Grand Loop 2'),
      );
    await down();
    await up(dir);
    let loads = 0;
    page.on('load', () => loads++);
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r!.update()));
    // It waits a little, so as not to take the line from a page that is starting.
    await expect
      .poll(() => asked.filter((a) => a.path === '/assets/index-NextOne1.css').length, { timeout: 40_000 })
      .toBe(1);
    await teeOff(page);
    expect(await page.title()).toBe('Grand Loop');
    expect(loads).toBe(0);

    await down();
    await load(page);
    expect(await page.title()).toBe('Grand Loop 2');
    await keeps(page);
    // Nothing of the old release is left, and nothing of the new one is missing.
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const [name] = await caches.keys();
          return (await (await caches.open(name!)).keys())
            .map((r) => r.url.split('/').pop()!)
            .filter((f) => /^index-.*css$/.test(f));
        }),
      )
      .toEqual(['index-NextOne1.css']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
