import { expect, test, type Page } from '@playwright/test';
import { flick, open, settle, stage, step, teeOff } from './play.ts';

/** A thumb on the glass, through these places at these times: [x, y, ms since the last]. */
async function thumb(page: Page, way: [number, number, number][]): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  for (const [i, [x, y, wait]] of way.entries()) {
    if (wait) await page.waitForTimeout(wait);
    await cdp.send('Input.dispatchTouchEvent', {
      type: i ? 'touchMove' : 'touchStart',
      touchPoints: [{ x, y }],
    });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

const line = (x: number, from: number, to: number, ms: number, n = 10): [number, number, number][] =>
  Array.from({ length: n }, (_, i) => [x, from + ((to - from) * (i + 1)) / n, ms / n]);

test('says what was wrong with a swing, and says it inside the picture', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone');
  await page.setViewportSize({ width: 360, height: 640 });
  await open(page);
  await teeOff(page);
  const lesson = page
    .getByText('Pull down, then flick up', { exact: true })
    .and(page.locator('.lesson-text'));
  await expect(lesson).toBeVisible();
  const word = page.locator('.swing-word');
  const fits = async () => {
    const box = (await word.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(7);
    expect(box.x + box.width).toBeLessThanOrEqual(353);
    expect(box.height).toBeLessThan(56);
  };
  // At the right edge, where a long word used to run off the glass.
  await thumb(page, [[320, 340, 0], ...line(320, 340, 480, 400), ...line(320, 480, 334, 1500, 16)]);
  await expect(word).toHaveText('Flick up faster');
  await fits();
  await thumb(page, [[320, 340, 0], ...line(320, 340, 354, 100, 4)]);
  await expect(word).toHaveText('Pull down, then flick up');
  await fits();
  expect(await stage(page)).toBe('aim');
  await expect(lesson).toBeVisible();
  // So low that a full pull has no room.
  await thumb(page, [[180, 560, 0], ...line(180, 560, 620, 200)]);
  await expect(word).toHaveText('Start higher: put your thumb on the ring');
  await fits();
  expect(await stage(page)).toBe('aim');
  await page.evaluate(() =>
    window.__game.game.hit({ power: 1, pathDeg: 0, faceDeg: -2, strikeQ: 0.9, tempo: -0.5, low: -0.15 }),
  );
  await step(page, 2000);
  await expect(word).toHaveText(/^A little thin: quick, (pull|hook|draw|pull hook|pull draw)$/);
  await fits();
  // The longest there is.
  await word.evaluate((e) => (e.textContent = 'A little heavy: slow, a touch of draw'));
  await fits();
});

test('shows on a card what the hand did, and lets each aid be set by hand', async ({ page }, info) => {
  const { errors } = await open(page, { difficulty: 'pro' });
  await teeOff(page);
  const { width, height } = page.viewportSize()!;
  await expect(page.getByRole('button', { name: 'Last swing' })).toBeHidden();
  await flick(page, info.project.name === 'phone', width * 0.6, height * 0.5, Math.min(height * 0.22, 200));
  expect(await stage(page)).toBe('flight');
  const words = await page.locator('.swing-word').innerText();
  expect(await settle(page)).toBe('aim');
  await page.getByRole('button', { name: 'Last swing' }).click();
  const card = page.locator('.sheet-card');
  await expect(card.locator('.card-words')).toHaveText(words);
  for (const name of ['Path', 'Face', 'Tempo', 'Ball speed', 'Launch', 'Spin', 'Carry', 'Miss'])
    await expect(card.getByText(name, { exact: true })).toBeVisible();
  await expect(card.locator('polyline')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);

  const aids = () => page.evaluate(() => window.__game.game.aids);
  expect(await aids()).toMatchObject({ arc: 'start', mark: 'none' });
  await page.getByRole('button', { name: /^Menu/ }).click();
  await page.getByRole('button', { name: /^Settings/ }).click();
  await page.getByText('What you are shown before a stroke').click();
  const mark = page.getByRole('group', { name: 'Power mark' });
  await expect(mark.getByRole('radio', { name: 'By level' })).toBeChecked();
  await mark.getByRole('radio', { name: 'Level and calm' }).check({ force: true });
  expect(await aids()).toMatchObject({ arc: 'start', mark: 'level' });
  await mark.getByRole('radio', { name: 'By level' }).check({ force: true });
  expect(await aids()).toMatchObject({ arc: 'start', mark: 'none' });
  expect(errors).toEqual([]);
});

test('gives Space back to the swing after a click, and leaves the focus where the keys put it', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop');
  await open(page);
  await teeOff(page);
  await expect(page.locator('.lesson-text')).toHaveText(
    'Pull down, then flick up, or press Space three times',
  );
  const club = () => page.evaluate(() => window.__game.game.planner!.plan.club);
  const shorter = page.getByRole('button', { name: 'Shorter club' });
  const was = await club();
  await shorter.click();
  const now = await club();
  expect(now).not.toBe(was);
  await page.keyboard.press(' ');
  await step(page, 100);
  expect(await club()).toBe(now);
  expect(await stage(page)).toBe('swing');
  // The meter runs out and the swing is off.
  await page.waitForTimeout(2600);
  await step(page, 100);
  expect(await stage(page)).toBe('aim');
  await shorter.focus();
  await page.keyboard.press('Enter');
  await expect(shorter).toBeFocused();
  expect(await club()).not.toBe(now);
});

test('leaves the flag in the hole for all but the short putts', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone');
  await open(page);
  await teeOff(page);
  const out = (metres: number) =>
    page.evaluate((d) => {
      const g = window.__game.game;
      const [x, , z] = g.debug.pin;
      g.debugPlace([x, g.hole!.ground.height(x, z + d), z + d]);
      window.__game.advance(900);
      return [g.hud.putting, (g as unknown as { flagIsOut: boolean }).flagIsOut];
    }, metres);
  expect(await out(5)).toEqual([true, false]);
  expect(await out(2)).toEqual([true, true]);
  await page.evaluate(() => window.__game.game.showTitle());
  expect(await page.evaluate(() => (window.__game.game as unknown as { flagIsOut: boolean }).flagIsOut)).toBe(
    false,
  );
});
