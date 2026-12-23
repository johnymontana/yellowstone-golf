/** The build as Vercel would serve it: its headers, its "not found", its caching (tools/preview-vercel.mjs). */
import type { AddressInfo } from 'node:net';
import { expect, test, type Page } from '@playwright/test';
import { serve, type Answer } from '../tools/preview-vercel.mjs';
import { open, settle, stage, teeOff } from './play.ts';

let asked: Answer[] = [];
let server: Awaited<ReturnType<typeof serve>>;
test.beforeAll(async () => {
  server = await serve({ log: (a) => asked.push(a) });
});
test.afterAll(() => server.close());
test.beforeEach(() => {
  asked = [];
});
test.use({ baseURL: async ({}, use) => use(`http://localhost:${(server.address() as AddressInfo).port}/`) });

const bytes = () => asked.reduce((n, a) => n + a.bytes, 0);
const engine = (page: Page) => expect.poll(() => page.evaluate(() => window.__game.game.graphState), { timeout: 90_000 }).toBe('ready');

test('plays under the public policy, and comes back for almost nothing', async ({ page }) => {
  const broken: string[] = [];
  await page.addInitScript(() => addEventListener('securitypolicyviolation', (e) => console.error(`policy: ${e.violatedDirective} ${e.blockedURI}`)));
  page.on('requestfailed', (r) => broken.push(`${r.url()} ${r.failure()?.errorText}`));
  page.on('console', (m) => {
    if (/polic/i.test(m.text())) broken.push(m.text());
  });
  const { errors } = await open(page);
  await engine(page);
  expect(await page.evaluate(() => window.__game.game.graph.storage)).toBe('opfs');
  await teeOff(page);
  // The map brings styles of its own, a click brings the sound.
  await page.getByRole('button', { name: 'Map' }).click();
  await expect(page.locator('.gm-canvas')).toBeVisible();
  expect(await page.locator('.gm').evaluate((e) => getComputedStyle(e).position)).toBe('relative');
  await page.locator('.sheet:not([inert]) .band-close').click();
  await page.evaluate(() => window.__game.swing());
  await settle(page, true);
  expect(['aim', 'holed']).toContain(await stage(page));
  await expect.poll(() => asked.filter((a) => a.path.startsWith('/data/audio/')).length).toBeGreaterThan(0);
  expect(asked.filter((a) => a.status !== 200)).toEqual([]);
  expect(broken).toEqual([]);
  expect(errors).toEqual([]);

  const first = bytes();
  asked = [];
  await page.goto('about:blank');
  await open(page);
  await engine(page);
  // Only the page itself is asked about again.
  expect(asked.filter((a) => /^\/(assets|data)\//.test(a.path))).toEqual([]);
  expect(bytes()).toBeLessThan(first / 100);
});
