import { expect, test } from '@playwright/test';
import { flick, load, open, settle, stage, step, teeOff } from './play.ts';

const close = '.sheet:not([inert]) .band-close';

test('plays a hole from the title to the recap', async ({ page }, info) => {
  const { errors } = await open(page);
  await teeOff(page);

  // Keep what the aim arc or the putting grid was last asked to show.
  await page.evaluate(() => {
    const g = window.__game.actors.guides;
    const w = window as unknown as { shown: { arc: unknown; grid: unknown } };
    w.shown = { arc: null, grid: null };
    if (!g) return;
    const { preview, grid } = g;
    g.preview = (p) => {
      w.shown.arc = p;
      preview.call(g, p);
    };
    g.grid = (p) => {
      w.shown.grid = p;
      grid.call(g, p);
    };
  });

  // The first shot by hand.
  const { width, height } = page.viewportSize()!;
  await flick(page, info.project.name === 'phone', width * 0.6, height * 0.56, Math.min(height * 0.22, 200));
  expect(await stage(page)).toBe('flight');
  expect(['aim', 'holed']).toContain(await settle(page));
  expect(await page.evaluate(() => window.__game.game.hud.stroke)).toBeGreaterThan(1);
  if ((await stage(page)) === 'aim') {
    expect(
      await page.evaluate(() => {
        const w = window as unknown as { shown: { arc: unknown; grid: unknown } };
        return !window.__game.actors.guides || !!(w.shown.arc || w.shown.grid);
      }),
      'the second shot has its guides',
    ).toBe(true);
  }

  // The rest through the hooks. Nobody needs more than par and five.
  for (let i = 0; i < 14 && (await stage(page)) === 'aim'; i++) {
    await page.evaluate(() => {
      const g = window.__game;
      if (g.game.planner!.lie.blocked) g.game.drop();
      else g.swing();
    });
    await settle(page, true);
  }
  expect(await stage(page)).toBe('holed');
  await page.getByRole('button', { name: 'Finish the round' }).click();
  await expect(page.locator('.recap-score')).toBeVisible();
  await page.getByRole('button', { name: 'Back to the start' }).click();
  await expect(page.getByRole('button', { name: /^Expedition/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('opens every screen', async ({ page }) => {
  const { errors } = await open(page);
  const sheet = page.locator('.sheet:not([inert])');
  const seen = async (name: string | RegExp) => {
    await expect(sheet.getByRole('heading', { level: 2, name })).toBeVisible();
    await page.locator(close).click();
    await expect(sheet).toHaveCount(0);
  };
  for (const [button, title] of [
    ['Grand Loop', 'Grand Loop'],
    ['One hole', 'One hole'],
    ['Expedition', 'Expedition'],
    ['Park map', 'Park map'],
    ['Field journal', 'Field journal'],
    ['Settings', 'Settings'],
    ['Credits', 'Credits'],
  ] as const) {
    await page.getByRole('button', { name: new RegExp(`^${button}`) }).click();
    await seen(title);
  }
  await teeOff(page);
  for (const row of ['Scorecard', 'Park map', 'Field journal', 'Settings', 'Credits']) {
    await page.locator('.hud').getByRole('button', { name: 'Menu' }).click();
    await sheet.getByRole('button', { name: new RegExp(`^${row}`) }).click();
    await expect(sheet.getByRole('heading', { level: 2, name: row })).toBeVisible();
    await page.keyboard.press('Escape');
    await seen('Menu');
  }
  await page.getByRole('button', { name: 'Hole map' }).click();
  await seen(/./);
  await page.locator('.bar-shot').click();
  await seen('Shot');
  await page.keyboard.press('`');
  await seen('Look underneath');
  await page.locator('.hud').getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: /^Leave the round/ }).click();
  await expect(page.getByRole('button', { name: /^Carry on/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('remembers shots and answers questions about them', async ({ page }) => {
  const { errors } = await open(page);
  await page.waitForFunction(() => window.__game.game.graph.ready, null, { timeout: 60_000 });
  await teeOff(page);
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__game.swing());
  await settle(page);
  await expect
    .poll(() =>
      page.evaluate(
        async () => (await window.__game.game.graph.cypher('MATCH (s:Shot) RETURN count(*) AS n')).rows[0]?.n,
      ),
    )
    .toBe(1);
  await page.keyboard.press('`');
  await page.getByRole('button', { name: 'My longest shots' }).click();
  await expect(page.locator('.rows td').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('controls are large enough and nothing runs off a narrow screen', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone');
  await page.setViewportSize({ width: 320, height: 640 });
  await open(page);
  const check = async (where: string) => {
    const bad = await page.evaluate(() => {
      const out: string[] = [];
      for (const e of document.querySelectorAll<HTMLElement>('#ui button, #ui label')) {
        const r = e.getBoundingClientRect();
        if (!r.width || e.closest('[inert]') || getComputedStyle(e).visibility === 'hidden') continue;
        if (r.height < 43.5 || r.width < 43.5 || r.left < -1 || r.right > innerWidth + 1)
          out.push(
            `${e.textContent || e.getAttribute('aria-label')}: ${Math.round(r.left)} ${Math.round(r.width)}x${Math.round(r.height)}`,
          );
      }
      for (const e of document.querySelectorAll<HTMLElement>(
        '#ui p, #ui span, #ui strong, #ui button, #ui h2',
      )) {
        if (e.offsetParent && e.textContent && parseFloat(getComputedStyle(e).fontSize) < 12)
          out.push(`small type: ${e.textContent}`);
      }
      if (document.documentElement.scrollWidth > innerWidth) out.push('page scrolls sideways');
      return out;
    });
    expect(bad, where).toEqual([]);
  };
  await check('title');
  await page.getByRole('button', { name: 'Settings' }).click();
  await check('settings');
  await page.locator(close).click();
  await teeOff(page);
  await check('hud');
  await page.locator('.bar-shot').click();
  await check('shot');
});

test('tees and difficulty are in view when a hole is chosen', async ({ page }, info) => {
  const sizes =
    info.project.name === 'phone'
      ? [
          [390, 844],
          [360, 640],
        ]
      : [
          [1280, 720],
          [1366, 768],
          [1024, 768],
        ];
  await page.setViewportSize({ width: sizes[0]![0]!, height: sizes[0]![1]! });
  await open(page);
  for (const [width, height] of sizes as [number, number][]) {
    await page.setViewportSize({ width, height });
    await page.getByRole('button', { name: /^One hole/ }).click();
    const go = (await page.getByRole('button', { name: /^Play / }).boundingBox())!;
    for (const name of ['Tees', 'Difficulty']) {
      const box = (await page.getByRole('group', { name }).boundingBox())!;
      expect(box.y + box.height, `${name} at ${width}x${height}`).toBeLessThanOrEqual(go.y);
    }
    await page.locator(close).click();
  }
});

test('a line on the hole map takes the club it names', async ({ page }) => {
  await open(page);
  await page.waitForFunction(() => window.__game.game.graph.ready, null, { timeout: 60_000 });
  // Not the first hole: in most winds its driver does not get to the green, and one line is all there is.
  await teeOff(page, 'Prismatic');
  await expect
    .poll(() => page.evaluate(() => window.__game.game.lines.filter((l) => l.open && l.points.length).length))
    .toBeGreaterThan(1);
  await page.getByRole('button', { name: 'Hole map' }).click();
  const rows = page.locator('.line-list button[aria-pressed]:enabled');
  for (let i = 0; i < (await rows.count()); i++) {
    await rows.nth(i).click();
    await expect(rows.nth(i)).toHaveAttribute('aria-pressed', 'true');
    const [named, taken] = await page.evaluate((n) => {
      const g = window.__game.game;
      return [g.lines.filter((l) => l.open && l.points.length)[n]!.clubs[0], g.planner!.plan.club];
    }, i);
    expect(taken).toBe(named);
    // The sentence above the lines says the same club.
    const club = (await page.locator('.plate-aim').textContent())!.split(',')[0]!;
    expect((await rows.nth(i).textContent())!.toLowerCase()).toContain(club.toLowerCase());
  }
});

test('no shader asks for more pictures than a phone can bind', async ({ page }) => {
  await open(page);
  // A river between walls of rock: nothing asks more of the ground.
  await teeOff(page, 'Red Rock');
  const most = await page.evaluate(() => {
    const { renderer } = window.__game.world;
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const samplers = new Set<number>([
      gl.SAMPLER_2D,
      gl.SAMPLER_3D,
      gl.SAMPLER_CUBE,
      gl.SAMPLER_2D_ARRAY,
      gl.SAMPLER_2D_SHADOW,
      gl.SAMPLER_CUBE_SHADOW,
      gl.SAMPLER_2D_ARRAY_SHADOW,
    ]);
    const counts = (renderer.info.programs ?? []).map(({ program }) => {
      const p = program as unknown as WebGLProgram;
      let n = 0;
      for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
        const u = gl.getActiveUniform(p, i)!;
        if (samplers.has(u.type)) n += u.size;
      }
      return n;
    });
    return Math.max(...counts);
  });
  // Many bind sixteen, vertex and fragment shader together. One is kept free.
  expect(most).toBeGreaterThan(8);
  expect(most).toBeLessThanOrEqual(15);
});

test('runs without storage', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone');
  await page.addInitScript(() => {
    for (const k of ['localStorage', 'sessionStorage'])
      Object.defineProperty(window, k, {
        get: () => {
          throw new DOMException('denied', 'SecurityError');
        },
      });
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await load(page);
  await teeOff(page);
  await step(page, 100);
  expect(errors).toEqual([]);
});
