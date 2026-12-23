import { expect, test } from '@playwright/test';
import { load, open, settle, stage, step, teeOff } from './play.ts';

const pickUp = (page: import('@playwright/test').Page) => page.evaluate(() => window.__game.game.pickUp());

test('a round closed on the card is carried on with its card and its choice of road', async ({ page }) => {
  await open(page);
  await page.evaluate(
    () =>
      void window.__game.game.begin({
        mode: 'loop',
        holes: window.__game.game.cards.map((c) => c.id),
        tee: 'white',
        difficulty: 'standard',
        seed: 3,
      }),
  );
  await expect.poll(() => stage(page), { timeout: 40_000 }).toBe('intro');
  const name = await page.evaluate(() => window.__game.game.hole!.json.name);
  await page.evaluate(() => window.__game.game.skip());
  await step(page, 900);
  await pickUp(page);
  await expect(page.locator('.sheet-holed')).toBeVisible();
  const text = await page.locator('.sheet-holed').innerText();

  await load(page);
  await expect(page.getByRole('button', { name: /^Carry on/ })).toContainText(`${name} is played`);
  await page.getByRole('button', { name: /^Carry on/ }).click();
  await expect(page.locator('.sheet-holed')).toBeVisible({ timeout: 40_000 });
  expect(await page.locator('.sheet-holed').innerText()).toBe(text);
  await page.getByRole('button', { name: 'On to the next hole' }).click();
  await expect.poll(() => page.locator('.ways button').count()).toBeGreaterThan(1);
  await page.getByRole('button', { name: /^(Drive|Walk) to/ }).click();
  // The page's own loop is asleep here, and the way there is a fade.
  await expect.poll(async () => (await step(page, 100), stage(page)), { timeout: 40_000 }).toBe('intro');
  expect(await page.evaluate(() => window.__game.game.hole!.json.name)).not.toBe(name);
  await expect(page.locator('.sheet')).toHaveCount(0);
});

test('a round goes over the back nine when that is chosen, and the next one starts from there', async ({
  page,
}) => {
  await open(page);
  await page.getByRole('button', { name: /^Grand Loop/ }).click();
  await page.getByRole('radio', { name: 'Back nine' }).check({ force: true });
  await expect(page.locator('.is-tight .is-away')).toHaveCount(9);
  await page.getByRole('button', { name: /^Start at / }).click();
  await expect.poll(() => stage(page), { timeout: 40_000 }).toBe('intro');
  const [holes, all] = await page.evaluate(() => {
    const g = window.__game.game;
    return [g.round!.setup.holes, g.cards.map((c) => c.id)];
  });
  expect(holes).toEqual(all.slice(9));
  await page.evaluate(() => window.__game.game.leave());
  await page.getByRole('button', { name: /^Grand Loop/ }).click();
  await expect(page.getByRole('radio', { name: 'Back nine' })).toBeChecked();
});

test('plays a hole again from its card', async ({ page }) => {
  const { errors } = await open(page);
  await teeOff(page);
  await page.evaluate(() => window.__game.swing({ power: 0.7 }));
  await settle(page, true);
  await pickUp(page);
  await page.getByRole('button', { name: 'Play it again' }).click();
  await expect.poll(() => stage(page), { timeout: 40_000 }).toBe('intro');
  await expect(page.locator('.sheet')).toHaveCount(0);
  await page.getByRole('button', { name: 'Skip' }).click();
  await step(page, 900);
  expect(await stage(page)).toBe('aim');
  expect(await page.evaluate(() => window.__game.game.hud.stroke)).toBe(1);
  expect(errors).toEqual([]);
});

test('Back closes what is open, opens the menu on a hole and leaves from the title', async ({ page }) => {
  await page.goto('about:blank');
  await open(page);
  const start = await page.evaluate(() => history.length);
  const back = () => page.evaluate(() => history.back());
  await page.getByRole('button', { name: 'Settings' }).click();
  await back();
  await expect(page.locator('.sheet')).toHaveCount(0);
  await teeOff(page);
  await back();
  await expect(page.locator('.sheet')).toHaveCount(1);
  await page.locator('.sheet h2').click();
  await back();
  await expect(page.locator('.sheet')).toHaveCount(0);
  expect(await stage(page)).toBe('aim');
  expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(start + 2);
  await pickUp(page);
  await page.locator('.sheet h2').click();
  await back();
  await page.waitForTimeout(300);
  await expect(page.locator('.sheet-holed')).toBeVisible();
  await page.getByRole('button', { name: 'Finish the round' }).click();
  await page.getByRole('button', { name: 'Back to the start' }).click();
  await expect.poll(() => page.evaluate(() => history.state)).toBeNull();
  await page.goBack();
  expect(page.url()).toBe('about:blank');
});

test('Back does no harm in a frame from another site', async ({ page, baseURL }) => {
  // The same server under its other name is another origin.
  const inner = baseURL!.replace('localhost', '127.0.0.1');
  const outer = `${baseURL}licenses.txt`;
  await page.goto(outer);
  await page.evaluate((src) => {
    const f = document.createElement('iframe');
    f.src = src;
    f.style.cssText = 'width: 380px; height: 800px; border: 0';
    document.body.replaceChildren(f);
  }, inner);
  await expect.poll(() => page.frames().length).toBe(2);
  const frame = page.frames()[1]!;
  await frame.waitForFunction(() => window.__game?.ready, null, { timeout: 60_000 });
  await frame.evaluate(() => window.__game.game.stop());
  const start = await page.evaluate(() => history.length);
  for (let i = 0; i < 3; i++) {
    await frame.getByRole('button', { name: 'Settings' }).click();
    await expect(frame.locator('.sheet')).toHaveCount(1);
    await page.evaluate(() => history.back());
    await expect(frame.locator('.sheet')).toHaveCount(0);
  }
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(start + 2);
  expect(page.url()).toBe(outer);
  expect(await frame.evaluate(() => window.__game.game.stage)).toBe('title');
});

test('a hole that cannot be loaded is tried again, or left for the start', async ({ page, context }) => {
  await open(page);
  await teeOff(page);
  await page.evaluate(() => window.__game.game.leave());
  const here = await page.evaluate(() => window.__game.game.hole!.json.id);
  await context.route('**/holes/**', (r) => r.abort());
  const other = await page.evaluate((id) => window.__game.game.cards.find((c) => c.id !== id)!.name, here);
  await page.getByRole('button', { name: /^One hole/ }).click();
  await page.locator('.hole-index button', { hasText: other }).click();
  await page.getByRole('button', { name: /^Play / }).click();
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to the start' }).click();
  // The round put aside before is still the one on offer.
  await expect(page.getByRole('button', { name: /^Carry on/ })).not.toContainText(other);
  await context.unroute('**/holes/**');
  await page.getByRole('button', { name: /^Carry on/ }).click();
  await expect.poll(() => stage(page), { timeout: 40_000 }).toBe('aim');
  expect(await page.evaluate(() => window.__game.game.hole!.json.id)).toBe(here);
});

test('what is played before the graph can be fetched is remembered', async ({ page, context }) => {
  await context.route('**/graph/content*.json', (r) => r.abort());
  await open(page);
  await expect
    .poll(() => page.evaluate(() => window.__game.game.graphState), { timeout: 40_000 })
    .toBe('failed');
  await teeOff(page);
  await page.evaluate(() => window.__game.swing({ power: 0.7 }));
  await settle(page, true);
  await context.unroute('**/graph/content*.json');
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await expect
    .poll(() => page.evaluate(() => window.__game.game.graphState), { timeout: 60_000 })
    .toBe('ready');
  const rows = await page.evaluate(
    async () =>
      (
        await window.__game.game.graph.cypher(
          'MATCH (r:Round)-[:HAS_SHOT]->(s:Shot) RETURN count(r) AS n, min(s.k) AS first',
        )
      ).rows,
  );
  expect(rows).toEqual([{ n: 1, first: 1 }]);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('waiting')))).toEqual(
    [],
  );
});

test('the golfer chosen last plays, also on a hole that is already there', async ({ page }) => {
  await open(page);
  await teeOff(page);
  const figure = () => page.evaluate(() => window.__game.actors.golfer!.object.uuid);
  const first = await figure();
  const other = await page.evaluate(() => {
    const g = window.__game.game;
    g.leave();
    const who = g.settings.golfer === 'a' ? 'b' : 'a';
    g.change({ golfer: who });
    return who;
  });
  await page.getByRole('button', { name: /^Carry on/ }).click();
  await expect.poll(() => stage(page), { timeout: 40_000 }).toBe('aim');
  expect(await page.evaluate(() => window.__game.game.cast.who)).toBe(other);
  expect(await figure()).not.toBe(first);
});
