/**
 * The picture a link to the game shows, public/card.jpg, 1200 x 630: a tee shot at high quality, under the game's own band.
 *
 *     node tools/card.mjs [HOLE] [--out FILE]
 *
 * Needs a browser for Playwright. Without a graphics card it takes a few minutes.
 */
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { createServer } from 'vite';

/** From the player's place on the tee: turned to the right and tilted up by radians, and the height of the view in degrees. */
const VIEWS = { 'lower-falls': [0, 0.03, 50], midway: [0.17, 0.03, 50] };

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const [, out] = at < 0 ? [null, 'public/card.jpg'] : args.splice(at, 2);
const hole = args[0] ?? 'lower-falls';
if (!JSON.parse(readFileSync('public/holes/index.json', 'utf8')).some((h) => h.id === hole))
  throw new Error(`no hole ${hole} in public/holes/index.json`);

const server = await createServer({ logLevel: 'error', server: { port: 0, hmr: false, watch: null } });
await server.listen();
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  page.setDefaultTimeout(600_000);
  page.on('pageerror', (e) => console.error(e));
  // Asleep, as in a hidden tab: this script says when a picture is drawn.
  await page.addInitScript(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    localStorage.setItem('grand-loop/settings', JSON.stringify({ quality: 'high' }));
  });
  await page.goto(`http://localhost:${server.httpServer.address().port}/`);
  await page.waitForFunction(() => window.__game?.ready);
  await page.evaluate(async (id) => {
    window.__game.game.stop();
    await window.__game.goto(id);
  }, hole);
  await page.waitForFunction(
    () => window.__game.actors.birds && window.__game.actors.golfer && window.__game.actors.guides,
  );
  await page.evaluate(
    ([turn, up, fov]) => {
      const { game, actors, world } = window.__game;
      game.advance(3000);
      actors.guides.object.visible = false;
      world.camera.rotateOnWorldAxis({ x: 0, y: 1, z: 0 }, -turn);
      world.camera.rotateX(up);
      world.camera.fov = fov;
      world.camera.updateProjectionMatrix();
      // Nothing of what the player sees on the glass, only the game's band, over the part of the tee where nothing is.
      document.querySelector('#ui').replaceChildren();
      const band = document.createElement('div');
      band.innerHTML = '<b>Grand Loop</b><span>Golf in Yellowstone,<br>on the real ground</span>';
      band.style.cssText =
        'position:fixed;inset:auto 0 0;height:112px;padding:0 40px 22px;display:flex;align-items:flex-end;justify-content:space-between;background:#0b0a0a;color:#fff;font:400 23px/1.3 "Noto Sans";text-align:right';
      // Behind an opaque element without a window Chromium leaves out a strip of the canvas, and not the one behind it.
      band.style.opacity = '0.999';
      band.firstChild.style.cssText = 'font:700 70px/0.85 "National Park"';
      document.body.append(band);
      world.update(0);
      world.render();
    },
    VIEWS[hole] ?? [0, 0, 46],
  );
  await page.evaluate(() => document.fonts.ready);
  const png = await page.screenshot({ timeout: 600_000 });
  const info = await sharp(png).jpeg({ quality: 84, mozjpeg: true }).toFile(out);
  console.log(`${out}: ${info.width} x ${info.height}, ${Math.round(info.size / 1000)} kB, ${hole}`);
} finally {
  await browser.close();
  await server.close();
}
