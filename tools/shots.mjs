#!/usr/bin/env node
/**
 * Takes the pictures of the README again. Nothing in them is painted over: the built game runs in Chromium,
 * is brought to a moment, and is photographed there.
 *
 *   npm run build
 *   node tools/shots.mjs                          all of them, into docs/screenshots/
 *   node tools/shots.mjs --only=hero,porcelain-tee   some of them
 *   node tools/shots.mjs --draft --out=.cache/shots   small and light, to compose
 *
 *   --dist=dist        the build to serve          --url=http://localhost:4321/   or a server that runs already
 *   --tier=high        quality of the picture      --fresh   play the rounds that lie behind the pictures anew
 *   --play             only play the next of those rounds that is missing: a round takes some minutes
 *
 * One entry of SHOTS is one picture:
 *   file    name of the file, without ending
 *   size    a name in SIZES: the window, whether it has touch, and how wide the picture is kept
 *   hole, tee, seed   where it is, and whose day: the same seed gives the same wind, herds and eruptions
 *   clock   seconds on the trail clock, as if one had waited that long
 *   ball    the ball lies at this place of the hole [x, z] instead of on the tee
 *   swing   the planner's own stroke is played, and this many ms of it have passed; `settle` waits until the next stance
 *   camera  [eye, target, field of view], eye and target as [x, z, metres above the ground]. Without it, the player's own view
 *   set     settings that this picture needs
 *   ui      false hides everything that is written over the scene, and the aids for aiming
 *   aids    false hides the aids for aiming alone
 *   player  false leaves out the golfer and the ball
 *   run     anything else, with the Playwright page at hand
 *   fit     the window may grow or shrink a little, so that no line of text is cut at its edge; a number: from that height
 *   past    the rounds in PAST are remembered: played once by this script, in the game, and kept in node_modules/.cache/shots/
 *
 * Without a graphics card a picture takes up to a minute, and each change of hole about two. Chromium comes from
 * `npx playwright install --only-shell chromium`.
 */

import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { preview } from 'vite';

const CACHE = 'node_modules/.cache/shots';

/** Window, touch, and the width of the finished picture. Everything is drawn at two device pixels to one. */
const SIZES = {
  hero: { width: 1600, height: 900, keep: 1600 },
  wide: { width: 1280, height: 720, keep: 1280 },
  /** Smaller windows, so that what is written in them can be read in a column of text. */
  play: { width: 960, height: 600, keep: 1280 },
  sheet: { width: 960, height: 600, keep: 1600 },
  full: { width: 1100, height: 688, keep: 1600 },
  phone: { width: 390, height: 844, touch: true, keep: 780 },
  landscape: { width: 844, height: 390, touch: true, keep: 1600 },
};

/** All holes, in the order in which they are played. */
const LOOP = JSON.parse(readFileSync('public/holes/index.json', 'utf8')).map((h) => h.id);

/**
 * The rounds behind the pictures that speak of the past, oldest first. `days`: how long ago. `hits`: how much of the full
 * distance the strokes get, on average. The last four are practice on one tee, from which this player is always short.
 */
const PAST = [
  { days: 12, mode: 'loop', holes: LOOP, seed: 21, hits: 0.965 },
  { days: 6, mode: 'loop', holes: LOOP, seed: 34, hits: 0.965 },
  ...[5, 9, 10, 14].map((seed, i) => ({ days: 4 - i, mode: 'hole', holes: ['norris'], seed, hits: 0.93 })),
];

/** @type {Record<string, any>[]} */
const SHOTS = [
  /* The holes, as they lie there */
  {
    file: 'hero',
    size: 'hero',
    hole: 'lower-falls',
    swing: 6100,
    camera: [[472.3, -354.7, 5.9], [265.3, -237.6, 27], 48],
    ui: false,
  },
  {
    file: 'firehole-river',
    size: 'wide',
    hole: 'upper-basin',
    clock: 1354,
    camera: [[-60, -90, 7], [51.6, 76.3, -3.8], 28],
    ui: false,
    player: false,
  },
  {
    file: 'firehole-putt',
    size: 'wide',
    hole: 'upper-basin',
    clock: 1840,
    ball: [-3, -1],
    camera: [[-16, 6, 3], [120, -14, 12], 40],
    ui: false,
  },
  {
    file: 'prismatic-tee',
    size: 'wide',
    hole: 'midway',
    swing: 2600,
    camera: [[211.8, -110, 2.2], [-126.5, 13.1, 20], 44],
    ui: false,
  },
  {
    file: 'prismatic-approach',
    size: 'wide',
    hole: 'midway',
    ball: [30, 78],
    swing: 4600,
    camera: [[-352, -22, 52], [-135, 55, 0], 42],
    ui: false,
  },
  {
    file: 'porcelain-tee',
    size: 'wide',
    hole: 'norris',
    clock: 40,
    camera: [[125, 8, 2.4], [-31, -9, 0], 46],
    ui: false,
  },
  {
    file: 'liberty-cap-green',
    size: 'wide',
    hole: 'mammoth',
    ball: [57, -155],
    camera: [[55, -163, 1.6], [50, -100, 6], 46],
    ui: false,
  },
  {
    file: 'braids-tee',
    size: 'wide',
    hole: 'lamar',
    camera: [[55, -302, 2.4], [193, -141, -5], 35],
    ui: false,
  },
  {
    file: 'lookout-ridge',
    size: 'wide',
    hole: 'washburn',
    ball: [126, -40],
    swing: 3700,
    camera: [[118.2, -44.8, 3.2], [212, -14.3, 7.5], 42],
    ui: false,
  },
  {
    file: 'red-rock-green',
    size: 'wide',
    hole: 'lower-falls',
    ball: [349.5, -286],
    camera: [[363.5, -291, 5], [108, -160, 0], 37],
    ui: false,
  },
  {
    file: 'slow-water-evening',
    size: 'wide',
    hole: 'hayden',
    camera: [[250, 60, 14], [-8, 85, -25], 42],
    ui: false,
    player: false,
  },
  {
    file: 'home-water-pools',
    size: 'wide',
    hole: 'west-thumb',
    swing: 5000,
    camera: [[-116, -120, 6], [-90, -145, 0], 46],
    ui: false,
  },
  {
    file: 'lake-butte-shore',
    size: 'wide',
    hole: 'lake-butte',
    swing: 4200,
    camera: [[352, -104, 34], [5, 256, 60], 46],
    ui: false,
  },
  {
    file: 'artists-rim-canyon',
    size: 'wide',
    hole: 'south-rim',
    camera: [[219, 173.4, 2.3], [-487, 119, 34], 32],
    ui: false,
  },
  {
    file: 'tower-fall-tee',
    size: 'wide',
    hole: 'tower-fall',
    ui: false,
  },
  {
    file: 'narrows-rim',
    size: 'wide',
    hole: 'narrows',
    camera: [[-73, 147, 8.5], [-128, -150, 45], 46],
    ui: false,
  },
  {
    file: 'thunderer-tee',
    size: 'wide',
    hole: 'thunderer',
    camera: [[-61, -173, 2], [60, -100, 14], 46],
    ui: false,
  },
  {
    file: 'golden-gate-viaduct',
    size: 'wide',
    hole: 'golden-gate',
    camera: [[268, -208, 15], [196, -190, 2.5], 50],
    ui: false,
    player: false,
  },
  {
    file: 'fairy-falls-green',
    size: 'wide',
    hole: 'fairy-falls',
    ball: [-60, -52],
    camera: [[-54, -66, 1.8], [-90, 70, 20], 50],
    ui: false,
  },
  {
    file: 'riverside-tee',
    size: 'wide',
    hole: 'riverside',
    camera: [[128, 31, 2.4], [40, -110, 8], 46],
    ui: false,
  },
  {
    file: 'old-faithful-last',
    size: 'wide',
    hole: 'old-faithful-inn',
    // The geyser goes when the ball comes to the green, and needs half a minute to its full height.
    ball: [92.5, 49],
    run: (page) =>
      page.evaluate(() => {
        const { game, advance } = window.__game;
        game.geysers.arrive(game.round.clock);
        advance(38_000);
      }),
    camera: [[100, 36, 2.4], [-5, 141, 13], 37],
    ui: false,
  },
  {
    file: 'bison-calf',
    size: 'wide',
    hole: 'lamar',
    camera: [[-60, -108, 2.5], [-92, -106.7, 0.5], 30],
    ui: false,
    player: false,
  },

  /* How it plays */
  {
    file: 'three-taps',
    size: 'play',
    hole: 'lamar',
    set: { swing: 'meter' },
    async run(page) {
      await page.evaluate(() => {
        // The needle runs by the clock on the wall, which does not wait for a picture: it is stopped on its way up.
        const input = window.__game.app.input;
        const frame = input.frame.bind(input);
        input.frame = () => {};
        const t = performance.now();
        input.swingByTap(t);
        frame(t + 620, 0.016);
        window.__game.advance(200);
        window.shots.after = () => {
          input.dropMeter();
          input.frame = frame;
        };
      });
    },
  },
  {
    file: 'caddie-remembers',
    size: 'play',
    hole: 'norris',
    past: true,
    run: (page) => page.evaluate(() => window.shots.advised()),
  },
  {
    file: 'bison-ruling',
    size: 'play',
    hole: 'lamar',
    past: true,
    ball: [-20, -118],
    aids: false,
    async run(page) {
      await page.evaluate(() => {
        const { game } = window.__game;
        // The western herd, where it stood when the ball came. It has begun to walk away from there.
        const there = game.herds.reduce((a, b) => (b.at[0] < a.at[0] ? b : a)).at;
        window.shots.at(there);
        game.aimAt(there);
        window.__game.advance(1200);
        window.shots.behind(there, 8, 0.6, 2.3, 36, 14);
      });
    },
  },
  {
    file: 'scalded',
    size: 'play',
    hole: 'midway',
    past: true,
    ball: [-20, 80],
    aids: false,
    async run(page) {
      await page.evaluate(() => {
        const spring = [-228, 5];
        window.shots.at([-190, 20]);
        window.__game.game.aimAt(spring);
        window.__game.advance(1200);
        window.shots.behind(spring, 8, -0.4, 3, 40, 12);
      });
    },
  },
  {
    file: 'geyser-forecast',
    size: 'play',
    hole: 'upper-basin',
    past: true,
    clock: 1354,
    ball: [-84, -55],
    run: (page) => page.evaluate(() => window.shots.advised()),
  },

  /* Maps */
  {
    file: 'map-park',
    size: 'sheet',
    past: true,
    async run(page) {
      await page.evaluate(() => window.__game.app.parkMap());
      await page.locator('.map-box canvas').first().waitFor();
      await page.waitForTimeout(4000);
    },
  },
  {
    file: 'map-hole',
    size: 'sheet',
    hole: 'hayden',
    // A day on which the bison stand beside the longest line.
    seed: 10,
    past: true,
    async run(page) {
      await page.evaluate(() => window.shots.advised());
      await page.keyboard.press('m');
      await page.locator('.map-box canvas').first().waitFor();
      await page.waitForTimeout(3000);
    },
  },
  {
    file: 'map-survey',
    size: 'sheet',
    async run(page) {
      await page.evaluate(() => window.__game.app.parkMap());
      await page.locator('.map-box canvas').first().waitFor();
      await page.waitForTimeout(4000);
    },
  },
  {
    file: 'map-painted',
    size: 'full',
    async run(page) {
      await page.evaluate(() => window.__game.app.parkMap());
      await page.locator('.map-box canvas').first().waitFor();
      await page.getByRole('button', { name: 'Show all in colour' }).click();
      // Closer, as far as every hole stays in it.
      await page.mouse.move(530, 300);
      await page.mouse.wheel(0, -400);
      await page.waitForTimeout(6000);
    },
  },

  /* The graph */
  {
    file: 'why',
    size: 'sheet',
    fit: 660,
    hole: 'norris',
    past: true,
    async run(page) {
      await page.evaluate(() => window.shots.advised());
      await page.getByRole('button', { name: 'Why?' }).first().click();
      await page.locator('.chain li').first().waitFor();
      await page.waitForTimeout(800);
    },
  },
  {
    file: 'journal',
    size: 'sheet',
    fit: true,
    past: true,
    async run(page) {
      await page.evaluate(() => window.__game.app.journal('grand-prismatic'));
      await page.locator('.entry-pane h3').first().waitFor();
      await page.waitForTimeout(800);
    },
  },
  {
    file: 'look-underneath',
    size: 'full',
    past: true,
    async run(page) {
      await page.evaluate(() => window.__game.app.lens({ label: 'Feature', id: 'beehive' }));
      await ask(page);
    },
  },
  {
    file: 'cypher',
    size: 'full',
    fit: 744,
    past: true,
    async run(page) {
      await page.evaluate(() => window.__game.app.lens({ label: 'Hole', id: 'norris' }));
      await page.locator('.ask textarea').fill(QUESTION);
      await ask(page);
    },
  },
  {
    file: 'recap',
    size: 'full',
    past: true,
    async run(page, past) {
      await page.evaluate(({ round, recap }) => window.__game.app.finished(round, recap), past.rounds[0]);
      await page.locator('.recap-score').waitFor();
      await page.waitForTimeout(800);
    },
  },

  /* On a phone */
  { file: 'phone-title', size: 'phone', run: (page) => page.waitForTimeout(500) },
  { file: 'phone-lesson', size: 'phone', hole: 'norris' },
  {
    file: 'phone-swing',
    size: 'phone',
    hole: 'lower-falls',
    past: true,
    run: (page) => pull(page, 300, 560, 0.86),
  },
  {
    file: 'phone-map',
    size: 'phone',
    hole: 'hayden',
    past: true,
    async run(page) {
      await page.evaluate(() => window.shots.advised());
      await page.getByRole('button', { name: 'Hole map' }).click();
      await page.locator('.map-box canvas').first().waitFor();
      await page.waitForTimeout(3000);
    },
  },
  {
    file: 'phone-journal',
    size: 'phone',
    fit: true,
    past: true,
    async run(page) {
      await page.evaluate(() => window.__game.app.journal('beehive'));
      await page.locator('.entry-pane h3').first().waitFor();
      await page.waitForTimeout(800);
    },
  },
  {
    file: 'phone-card',
    size: 'phone',
    fit: true,
    past: true,
    async run(page, past) {
      await page.evaluate((round) => {
        const { game, app } = window.__game;
        game.round = round;
        app.key('c');
        window.shots.after = () => (game.round = null);
      }, past.rounds[1].round);
      await page.waitForTimeout(800);
    },
  },
  { file: 'phone-landscape', size: 'landscape', hole: 'washburn', past: true },
];

/** A question for the picture of the box that takes Cypher: which club ended where, at Porcelain? */
const QUESTION = `MATCH (s:Shot)-[:WITH]->(c:Club),
      (s)-[:TO]->(z:Zone)
WHERE z.hole = 'norris'
  AND c.id <> 'pt'
RETURN c.name AS club, z.name AS to,
       count(*) AS balls
ORDER BY balls DESC`;

/** Ask what stands in the box, with the box drawn out by its corner so that all of it can be read, and let the web settle. */
async function ask(page) {
  await page.locator('.ask textarea').evaluate((t) => (t.style.height = `${t.scrollHeight + 4}px`));
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await page.locator('.rows table').waitFor();
  await page.waitForTimeout(6000);
}

/** The window a little higher or lower, so that its edge does not run through a line of text. */
async function fit(page, { width, height }) {
  // Lists lay out what can be seen, so it has to be seen first.
  await page.setViewportSize({ width, height: height + 80 });
  await page.waitForTimeout(500);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const h = await page.evaluate((base) => {
    const lines = [];
    const walk = document.createTreeWalker(
      [...document.querySelectorAll('.sheet')].at(-1),
      NodeFilter.SHOW_TEXT,
    );
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      // Words for a screen reader only take no room.
      if (n.parentElement.closest('.hidden-text')) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      lines.push(...range.getClientRects());
    }
    // With as much air under the last line as can be had.
    const cut = (h, air) => lines.some((l) => l.height && l.top < h && l.bottom > h - air);
    for (const air of [14, 10, 6, 3])
      for (let d = 0; d < 60; d++) for (const h of [base + d, base - d]) if (!cut(h, air)) return h;
    return base;
  }, height);
  await page.setViewportSize({ width, height: h });
  await page.waitForTimeout(500);
}

/** A thumb goes down at (x, y) and draws back to this power, and is still there when the picture is taken. */
async function pull(page, x, y, power) {
  const c = await page.context().newCDPSession(page);
  const touch = (type, Y) =>
    c.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y: Y, id: 1 }],
    });
  await touch('touchStart', y);
  const far = Math.min((844 - 16 - y) / 1.08, 260) * power;
  for (let i = 1; i <= 12; i++) await touch('touchMove', y + (far * i) / 12);
  await page.evaluate(() => {
    window.__game.advance(300);
    window.shots.after = () => window.__game.app.input.callOff();
  });
}

/* In the page */

/** Helpers that the pictures use, put into the page as window.shots. */
function helpers() {
  const { game } = window.__game;
  const ground = ([x, z, up]) => [x, game.hole.ground.height(x, z) + up, z];
  window.shots = {
    /** The camera stands where it is put. Null gives it back to the game. */
    camera(view) {
      const rig = game.rig;
      delete rig.update;
      rig.cut();
      if (!view) return;
      const [eye, target, fov] = view;
      rig.update = () => {
        const c = game.world.camera;
        c.fov = fov;
        c.aspect = innerWidth / innerHeight;
        c.position.set(...ground(eye));
        c.lookAt(...ground(target));
        c.updateProjectionMatrix();
      };
    },
    ui(on, aids = on) {
      document.querySelector('#ui').style.visibility = on ? '' : 'hidden';
      const lines = window.__game.actors.guides?.object;
      if (lines) lines.visible = aids;
    },
    /** The golfer and the ball. From far away the ball is drawn larger than it is, which helps a player and not a view. */
    player(on) {
      for (const part of ['golfer', 'ball']) {
        const o = window.__game.actors[part]?.object;
        if (o) o.visible = on;
      }
    },
    /** As if one had waited until this second of the trail clock. */
    clock(t) {
      // Water and steam need some seconds to rise.
      game.round = { ...game.round, clock: t - 9 };
      window.__game.advance(9000);
      window.__game.app.hud.hush();
    },
    ball([x, z]) {
      game.lines = [];
      game.debugPlace([x, game.hole.ground.height(x, z), z]);
      window.__game.advance(400);
    },
    /** The lines of play and the caddie are there. */
    async advised() {
      for (let i = 0; i < 200 && !(game.hud.advice && game.lines.length); i++) {
        window.__game.advance(100);
        await new Promise((r) => setTimeout(r, 100));
      }
      // The strip is written in the step after the answer has come.
      window.__game.advance(100);
    },
    /** A stroke at this place, true and of the right length, and what comes of it. */
    at(place) {
      game.aimAt(place);
      window.__game.swing();
      this.settle();
    },
    /** The camera behind the player: metres back, to his right and up. It looks at a place, or some degrees left of it. */
    behind([x, z], back, right, up, fov, left = 0) {
      const [bx, , bz] = game.round.ball;
      const d = Math.hypot(x - bx, z - bz);
      const [ux, uz] = [(x - bx) / d, (z - bz) / d];
      const eye = [bx - ux * back - uz * right, bz - uz * back + ux * right, up];
      const a = (-left * Math.PI) / 180;
      const [dx, dz] = [x - eye[0], z - eye[1]];
      const to = [
        eye[0] + dx * Math.cos(a) - dz * Math.sin(a),
        eye[1] + dx * Math.sin(a) + dz * Math.cos(a),
        1,
      ];
      this.camera([eye, to, fov]);
    },
    /** Let the world run until the next stance or the card. */
    settle(skip = false) {
      for (let i = 0; i < 160 && !['aim', 'holed'].includes(game.stage); i++) {
        window.__game.advance(500);
        if (skip && game.stage === 'flight') game.skip();
      }
      return game.stage;
    },
  };
}

/** A page of its own on the title, with its loop asleep: this script says when time passes and when a picture is drawn. */
async function open(browser, url, size, { tier, past = null, scale = 2, days = 0, settings = {} }) {
  const s = SIZES[size];
  const context = await browser.newContext({
    viewport: { width: s.width, height: s.height },
    deviceScaleFactor: scale,
    hasTouch: !!s.touch,
    isMobile: !!s.touch,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(600_000);
  page.on('pageerror', (e) => console.error(e));
  await page.addInitScript(
    ({ set, records, days }) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      // A note that goes away after some seconds would be gone before its picture is taken.
      const wait = window.setTimeout;
      window.setTimeout = (f, ms, ...a) => wait(f, ms > 3000 && ms < 10_000 ? ms * 60 : ms, ...a);
      if (days) {
        // A round of last week is played on a day of last week.
        const D = Date;
        const ago = days * 864e5;
        window.Date = class extends D {
          constructor(...a) {
            if (a.length) super(...a);
            else super(D.now() - ago);
          }
          static now = () => D.now() - ago;
        };
      }
      localStorage.setItem('grand-loop/settings', JSON.stringify(set));
      for (const [k, v] of Object.entries(records)) localStorage.setItem(`grand-loop/${k}`, v);
    },
    // Whoever has rounds behind him has learnt the swing.
    {
      set: { quality: tier, volume: 0, ...settings },
      records: past ? { ...past.records, swung: '1' } : {},
      days,
    },
  );
  await page.goto(url);
  await page.waitForFunction(() => window.__game?.ready);
  await page.evaluate(() => window.__game.game.stop());
  await page.evaluate(helpers);
  await page.waitForFunction(() => window.__game.game.graph.ready);
  if (past) await page.evaluate((j) => window.__game.game.graph.importSave(j), past.save);
  return page;
}

/** Stand on the tee of a hole, with everything in place. */
async function arrive(page, { hole, tee = 'white', seed = 1 }) {
  await page.evaluate(
    async ([id, tee, seed]) => {
      window.shots.camera(null);
      window.shots.ui(true);
      window.shots.player(true);
      // Notes that were kept for the picture before this one.
      window.__game.app.hud.hush();
      window.__game.app.ruling.hidden = true;
      // Time passes only when it is told to, also while the old hole fades out.
      let there = false;
      void window.__game.game.goto(id, tee, seed).then(() => (there = true));
      while (!there) {
        window.__game.advance(50);
        await new Promise((r) => setTimeout(r, 20));
      }
    },
    [hole, tee, seed],
  );
  await page.waitForFunction(() => !window.__game.game.arriving);
  await page.evaluate(() => {
    window.__game.advance(900);
    window.__game.game.planner?.update(true);
  });
}

/* The past */

/** A player with ordinary hands plays a round to its end. */
async function playRound(page, { mode, holes, seed, hits, tee = 'white', difficulty = 'standard' }) {
  await page.evaluate((s) => void window.__game.game.begin(s), { mode, holes, seed, tee, difficulty });
  for (let i = 0; i < holes.length; i++) {
    // The way to a hole fades out and in, and time passes only when it is told to.
    await page.evaluate(async () => {
      while (window.__game.game.stage !== 'intro') {
        window.__game.advance(50);
        await new Promise((r) => setTimeout(r, 20));
      }
      window.__game.game.skip();
      window.__game.advance(500);
    });
    for (let k = 0; k < 16; k++) {
      const stage = await page.evaluate(
        async ([n, hits]) => {
          const g = window.__game.game;
          // The caddie has a word first, and the graph has heard of the stroke before.
          await g.graph.cypher('RETURN 1 AS one');
          if (g.stage !== 'aim') return g.stage;
          if (g.planner.lie.blocked) g.drop();
          else {
            let s = n * 2654435761;
            const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
            const putt = g.planner.plan.type === 'putt';
            window.__game.swing({
              power: g.planner.plan.power * (putt ? 1 + r() * 0.07 : hits + r() * 0.04),
              pathDeg: r() * (putt ? 0.4 : 2.2),
              faceDeg: r() * (putt ? 0.5 : 1.7),
            });
          }
          return window.shots.settle(true);
        },
        [seed * 1000 + i * 100 + k, hits],
      );
      if (stage === 'holed') break;
    }
    console.log(
      `  ${holes[i]}: ${await page.evaluate(() => window.__game.game.round.scores.at(window.__game.game.round.index).strokes)}`,
    );
    await page.evaluate(
      async (next) => {
        window.__game.app.screens.clear();
        void window.__game.game.next(next);
      },
      holes[i + 1],
    );
  }
  await page.evaluate(async () => {
    while (!document.querySelector('.recap-score')) {
      window.__game.advance(50);
      await new Promise((r) => setTimeout(r, 20));
    }
  });
}

/** What the player remembers: played once, kept beside the other caches. `one`: only the next round that is missing. */
async function remember(browser, url, one) {
  mkdirSync(CACHE, { recursive: true });
  let past = null;
  for (const [i, round] of PAST.entries()) {
    const file = join(CACHE, `past-${i + 1}.json`);
    if (existsSync(file)) {
      past = JSON.parse(readFileSync(file, 'utf8'));
      continue;
    }
    console.log(`round ${i + 1} of ${PAST.length} behind the pictures`);
    const page = await open(browser, url, 'wide', { tier: 'low', scale: 0.25, past, days: round.days });
    await page.evaluate(() => {
      window.__game.game.listen((e) => {
        if (e.type === 'finished') window.shots.last = { round: e.round, recap: e.recap };
      });
    });
    await playRound(page, round);
    past = await page.evaluate(
      async (before) => ({
        // The rounds as they ended, for the sheets that show one.
        rounds: [...before, window.shots.last],
        save: await window.__game.game.graph.exportSave(),
        records: Object.fromEntries(
          Object.keys(localStorage)
            .filter((k) => /^grand-loop\/(best\/|explored|rhythm|swung|played)/.test(k))
            .map((k) => [k.slice('grand-loop/'.length), localStorage.getItem(k)]),
        ),
      }),
      past?.rounds ?? [],
    );
    writeFileSync(file, JSON.stringify(past));
    await page.context().close();
    if (one) break;
  }
  return past;
}

/* Taking them */

async function take(page, shot, out, { draft, past }) {
  const s = SIZES[shot.size];
  await page.setViewportSize({ width: s.width, height: s.height });
  if (shot.hole) {
    const now = await page.evaluate(() => window.__game.game.hole?.json.id);
    if (now !== shot.hole || shot.fresh !== false) await arrive(page, shot);
  }
  await page.evaluate((set) => window.__game.game.change(set), { swing: 'flick', ...shot.set });
  if (shot.clock) await page.evaluate((t) => window.shots.clock(t), shot.clock);
  if (shot.ball) await page.evaluate((b) => window.shots.ball(b), shot.ball);
  if (shot.swing)
    await page.evaluate(([ms, how]) => {
      window.__game.swing(how);
      if (ms === 'settle') window.shots.settle();
      else window.__game.advance(ms);
    }, [].concat(shot.swing));
  if (shot.run) await shot.run(page, past);
  if (shot.fit) await fit(page, { width: s.width, height: shot.fit === true ? s.height : shot.fit });
  await page.evaluate(
    ([view, ui, aids, player]) => {
      if (view) window.shots.camera(view);
      window.shots.ui(ui, aids);
      window.shots.player(player);
      window.__game.advance(50, true);
    },
    [shot.camera ?? null, shot.ui ?? true, shot.aids ?? shot.ui ?? true, shot.player ?? true],
  );
  // What slides in has to be there.
  await page.waitForTimeout(900);
  const raw = await page.screenshot({ type: 'png', animations: 'disabled' });
  await page.evaluate(() => {
    window.shots.after?.();
    window.shots.after = null;
    window.__game.app.screens.clear();
  });
  const file = join(out, `${shot.file}.webp`);
  const small = sharp(raw).resize(draft ? Math.min(800, s.keep) : s.keep);
  for (const quality of [88, 84, 80, 76, 72, 66]) {
    const b = await small.clone().webp({ quality, effort: 6, smartSubsample: true }).toBuffer();
    if (b.length > 340_000 && quality > 66) continue;
    writeFileSync(file, b);
    console.log(`${file}  ${Math.round(b.length / 1024)} KB  quality ${quality}`);
    break;
  }
}

const option = (k, d) => {
  const a = process.argv.find((x) => x === `--${k}` || x.startsWith(`--${k}=`));
  return a === undefined ? d : a.includes('=') ? a.slice(a.indexOf('=') + 1) : true;
};
const only = option('only', '');
const draft = option('draft', false);
const out = option('out', 'docs/screenshots');
const tier = option('tier', draft ? 'low' : 'high');
const list = SHOTS.filter((s) => !only || only.split(',').includes(s.file));
if (option('fresh', false)) rmSync(CACHE, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const given = option('url', '');
const server = given
  ? null
  : await preview({ build: { outDir: option('dist', 'dist') }, preview: { port: 0 }, logLevel: 'error' });
const url = given || server.resolvedUrls.local[0];
const browser = await chromium.launch({
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
  ],
});
try {
  if (option('play', false)) await remember(browser, url, true);
  else {
    const past = list.some((s) => s.past) ? await remember(browser, url, false) : null;
    // Pictures that share a window and a memory share a page, and stay on a hole as long as they can.
    const kind = (s) => `${s.past ? 'past' : 'new'} ${SIZES[s.size].touch ? 'touch' : 'mouse'}`;
    for (const k of new Set(list.map(kind))) {
      const mine = list
        .filter((s) => kind(s) === k)
        .sort((a, b) => (a.hole ?? '').localeCompare(b.hole ?? ''));
      const page = await open(browser, url, mine[0].size, {
        tier,
        scale: draft ? 1 : 2,
        past: mine[0].past ? past : null,
      });
      for (const s of mine) await take(page, s, out, { draft, past });
      await page.context().close();
    }
  }
} finally {
  await browser.close();
  await server?.close();
}
