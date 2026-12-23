#!/usr/bin/env node
/**
 * Screenshots from the dev viewer:
 *   node tools/shot.cjs <hole> <out-dir> "name:camx,camz,up:lookx,lookz,up[:fov]" ... [--tier=high] [--size=1280x720]
 * Starts its own dev server on a free port with live reload off, so other work in the tree cannot
 * disturb a run. Extra query parameters: --q="with=forest,golfer&debug=1".
 */
const { chromium } = require('playwright');
const [hole, out, ...rest] = process.argv.slice(2);
const opt = (k, d) => (rest.find((a) => a.startsWith(`--${k}=`)) ?? `=${d}`).replace(/^[^=]*=/, '');
const views = rest.filter((a) => !a.startsWith('--')).map((a) => a.split(':'));
const [w, h] = opt('size', '1280x720').split('x').map(Number);
(async () => {
  const { createServer } = await import('vite');
  const srv = await createServer({
    root: `${__dirname}/..`,
    logLevel: 'error',
    server: { port: 0, hmr: false, watch: null },
  });
  await srv.listen();
  const base = `http://localhost:${srv.httpServer.address().port}`;
  const b = await chromium.launch();
  const pg = await b.newPage({ viewport: { width: w, height: h } });
  pg.on(
    'console',
    (m) => /GL Driver|ReadPixels/.test(m.text()) || console.log('[page]', m.text().slice(0, 1500)),
  );
  const failed = new Promise((_, no) => pg.on('pageerror', no));
  await pg.goto(`${base}/src/dev/view.html?hole=${hole}&tier=${opt('tier', 'high')}&${opt('q', '')}`);
  await Promise.race([pg.waitForFunction('window.view', null, { timeout: 60000 }), failed]);
  for (const [name, cam, look, fov] of views) {
    // Read the canvas in the same task as the draw: the buffer is not preserved afterwards.
    const data = await pg.evaluate(
      ([c, l, f]) => {
        const n = (s) => s.split(',').map(Number);
        const t = performance.now();
        window.view.shot(n(c), n(l), f ? Number(f) : 46);
        const url = document.querySelector('canvas').toDataURL('image/png');
        return { url, ms: Math.round(performance.now() - t), info: window.view.info() };
      },
      [cam, look, fov],
    );
    require('fs').mkdirSync(out, { recursive: true });
    require('fs').writeFileSync(`${out}/${name}.png`, Buffer.from(data.url.split(',')[1], 'base64'));
    console.log(name, data.ms, 'ms', JSON.stringify(data.info));
  }
  await b.close();
  await srv.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
