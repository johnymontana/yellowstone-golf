# Contributing to Grand Loop

For a fault in the game, open an [issue](https://github.com/johnymontana/yellowstone-golf/issues) with the hole, the steps, what you expected and what happened, browser, device and way of playing. A picture or a short clip helps. A wrong statement about the park is a fault too: name the journal entry and a page that says otherwise. Follow [Security](SECURITY.md) for sensitive reports.

[AGENTS.md](AGENTS.md) holds the rules of the code: who owns what, what never runs in a frame, which ids never change. They hold for people as well. [docs/README.md](docs/README.md) says what every other document is for.

## Set up

You need Node.js 22.18 or later, npm, and about 1 GB of disk.

```sh
npm ci
npm run dev
```

Open the address it prints. To play on a phone in the same network, run `npm run dev -- --host` and open the network address. Everything the game needs is in the repository, so no key, account or map tool is required.

The page needs WebGL 2 and WebAssembly. Without WebAssembly you can still play, and the caddie, the journal and the lines of play stay quiet.

## Check a change

1. Make a branch for one change. Read the [design](docs/design.md) and the [decision records](docs/adr/README.md) that touch it.
2. Add a test under [tests/](tests/) for what you fix or add. They run in Node, with real holes and the real graph engine, and without a browser.
3. Run what [CI](.github/workflows/ci.yml) runs.

```sh
npm run typecheck
npm test
npm run graph:validate
npm run build
```

`npm test` takes a few minutes. While working, run the files that cover the change, such as `npx vitest run tests/physics.test.ts`, or `npm run test:watch`.

The browser tests in [e2e/](e2e/) build the game and play it in Chromium at the size of a phone and of a desktop. They draw in software and take many minutes, so run one half or one test when you can.

```sh
npx playwright install --only-shell chromium
npm run e2e -- --project=phone
npm run e2e -- --project=desktop --grep "remembered"
```

Traces of failed tests are in `node_modules/.cache/e2e/`. Open one with `npx playwright show-trace <trace.zip>`.

Prettier is set to 110 columns and single quotes. Run `npm run format` before you commit; CI checks it.

## Try a change

| To see | Do this |
|---|---|
| The game as it ships | `npm run build`, then `npm run preview:vercel`: the headers, the security policy and the 404s of the public site. `npm run preview` serves the same files without them |
| One hole without the game | `npm run dev` and open `/src/dev/view.html?hole=midway&tier=medium&with=forest,grass`. The head of [view.ts](src/dev/view.ts) lists the parameters |
| The maps | `npm run dev` and open `/src/dev/map.html?map=park` or `/src/dev/map.html?map=hole&id=midway`. The head of [map.ts](src/dev/map.ts) lists the parameters |
| Pictures of a hole from fixed places | `node tools/shot.cjs midway <out-dir> "tee:120,-30,2.2:-20,-40,1" --tier=low`. A view is a name, the camera and what it looks at, each as x, z and metres above the ground |
| Play without a network | `npm run build`, `npm run preview:vercel`, open the game, play a hole, stop the server and load the page again. The development server has no service worker. In Chromium's developer tools, **Application** shows the worker and what it keeps, and clears both |
| The graph behind what is on the screen | In the game, press the `` ` `` key, or choose "Look underneath" in the journal |
| The round from the console | `window.__game.state()` |

Before you open a pull request, play at least one hole that the change touches, on a phone-sized window with touch and on a wide one with mouse or keyboard:

- from the title to the first tee, a full stroke, a chip and a putt, to the card;
- leave in the middle of the hole, load the page again and go on;
- for the graph: a second round, so that there is a past to speak of. Look at the caddie, the lines on the map, the journal and a "Why?";
- for the picture: the quality levels in Settings, and a turn of the camera all the way round;
- for loading or publishing: a load with the browser's cache switched off, and one with the network cut after the first hole.

Nobody has tried the game on a real phone, in Safari or in Firefox yet, and nobody has listened to the sound. Reports from those are welcome.

## Pipelines

What the pipelines write is in the repository, so you need them only to change a hole, a map, a model or a sound. They want Python 3.11 or later and these packages. `bpy` is Blender as a Python module and is needed for the models alone.

```sh
python3 -m venv .venv && . .venv/bin/activate
pip install numpy scipy scikit-image pillow rasterio pyproj "laspy[lazrs]" requests shapely pymupdf fonttools brotli bpy
export YGOLF_CACHE=/somewhere/with/space
```

Raw data goes to `$YGOLF_CACHE`, or to `.cache/geo` when it is not set, and stays out of Git. One hole takes about 110 MB there.

### Add a hole

1. Choose the place. It has to be one that people travel to see, and the ground has to allow a hole: read [What makes a hole good here](docs/holes.md#what-makes-a-hole-good-here). Take an id that can stay for good, in lower case with hyphens.
2. Get the survey data round its middle, and turn them into ground, trees, water and cover.

   ```sh
   python tools/geo/fetch.py --id midway --lon -110.8352 --lat 44.5252
   python tools/geo/derive.py --id midway
   ```

   `sheet.png` in the cache is the drawing board, with a grid, contours and names. The mountains on the skyline need `python tools/geo/fetch.py --far` once for all holes.
3. Draw the hole in `tools/geo/holes/<id>.json`. [Designing a hole](docs/holes.md#designing-a-hole) explains every field. Look at the plan until it is right, then bake it.

   ```sh
   python tools/geo/bake.py --id midway --plan-only
   python tools/geo/bake.py --id midway
   ```

4. Draw its maps and build the graph's content.

   ```sh
   python tools/maps/hole.py --id midway
   npm run graph:build
   npm run graph:validate
   ```

5. Run the tests that go over every hole. [AGENTS.md](AGENTS.md#edit-a-hole) lists them.
6. Give the place its site, its entries in the journal and its junctions on the road in `content/park.json`, with sources, and tell its story in [docs/holes.md](docs/holes.md).
7. Commit the design, `public/holes/<id>/`, `public/holes/index.json` and `public/graph/content.json` together, and show the hole from every tee in the pull request.

### Add a journal entry

Entries, links, herds and reasons are in [content/park.json](content/park.json). [Adding content](docs/graph.md#7-adding-content) shows the form of each. Put the page you read under `sources` first. Write one to three true sentences, and leave out what the page does not say. A text with feet, miles, pounds or degrees Fahrenheit needs its twin in metres. Then run `npm run graph:build`, `npm run graph:validate` and `npx vitest run tests/graph`, and commit `public/graph/content.json` with your change.

### Change or add a model

Models are written as scripts under [tools/blender/](tools/blender/). The first lines of each say how to run it, what it writes and how to pack it. `node tools/models/pack.mjs in.glb public/models/out.glb` makes the file small enough for the web, and `--keep-names` keeps parts that the game looks up by name.

```sh
python tools/blender/landmarks.py .cache/landmarks
node tools/models/pack.mjs .cache/landmarks/landmarks.glb public/models/landmarks.glb --tex=1024 --keep-names
python tools/blender/stone.py .cache/stone
node tools/models/pack.mjs .cache/stone/stone.glb public/models/stone.glb --keep-names
```

The golfers also need the MPFB add-on with its packs of clothes and one file of motion capture. [golfer.py](tools/blender/golfer.py) says which. Commit script and GLB together, and keep `.blend` files to yourself.

### Change a map, a texture or a sound

- Park map and hole maps: [docs/maps.md](docs/maps.md).
- Ground, steam, falls and clouds: [tools/textures/](tools/textures/).
- Recordings: `python tools/audio/build.py <cache-dir>` needs `ffmpeg` and writes `public/audio/` and `src/audio/bank.ts`.

## Assets and sources

Every file under `public/` has a row in [docs/assets.md](docs/assets.md) and a line in the Credits, `src/content/credits/`. Use only the public domain, CC0 and open licences that allow changes and commercial use. Give where a file comes from, on what terms, and the script that made it. `npx vitest run tests/assets.test.ts` finds what is missing. Do not use the arrowhead or any other emblem of the National Park Service.

## Decision records

[docs/adr/](docs/adr/README.md) records why the game is built as it is. Add a record for a lasting choice of design or a change to something several modules rely on. Describe ordinary fixes in the pull request. The [procedure](docs/adr/README.md#add-a-record) says how to number, link and test a record.

## Open a pull request

Say what changed and why, link the issue, and list the checks you ran and what they said. Add pictures from before and after for what can be seen. For speed, give hole, hardware, browser, size of the window and the numbers. Keep `package-lock.json` in step with `package.json`. The game has two run-time libraries, three.js and Relate, and a third needs a decision record first.

Keep builds, caches, raw data, working scenes and videos out of the pull request.

## Licence

The original code is under [Apache 2.0](LICENSE), and a contribution is taken under the same licence unless you say otherwise. Material from others keeps its own terms, which stand in [docs/assets.md](docs/assets.md).
