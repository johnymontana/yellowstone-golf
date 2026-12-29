# Working on Grand Loop

This guide applies throughout [johnymontana/yellowstone-golf](https://github.com/johnymontana/yellowstone-golf). Start with the [README](README.md), the [design](docs/design.md) and the [contribution guide](CONTRIBUTING.md). [docs/README.md](docs/README.md) says what every other document is for.

## Set up and verify

Use Node.js 22.18 or later and npm. Run `npm ci`, then `npm run dev`. No API key, Python, map tool or database is needed to run, change, test or build the game: what the pipelines wrote is in the repository.

- Run `npm run typecheck`, `npm test`, `npm run graph:validate` and `npm run build` before handing off a change. While working, run single files, such as `npx vitest run tests/physics.test.ts`.
- CI also plays the built game: `npm run e2e`, or half of it with `npm run e2e -- --project=phone`. It needs Chromium once: `npx playwright install --only-shell chromium`. It is slow, because it draws without a graphics card. Run it locally when a change touches start-up, the loop, input or saving. One test runs with `npm run e2e -- --project=desktop --grep "part of its name"`.
- For anything that can be seen, look at it at 390 × 844 and at 1280 × 800, on the holes it touches. `node tools/shot.cjs` takes pictures from the hole viewer ([Try a change](CONTRIBUTING.md#try-a-change)).
- Say what you checked and what you did not. A test in headless Chromium says nothing about frame rate, Safari, Firefox or a real phone.
- Prettier is set to 110 columns and single quotes. Run `npm run format` before you commit; CI runs `npm run format:check`.

## Keep these boundaries

| Where | What it owns |
|---|---|
| `src/main.ts` | Start of the page, the loop's clock, and `window.__game`, the hooks of the browser tests |
| `src/visits.ts` | The count of visits on Vercel's builds. It knows nothing of the game |
| `src/game/` | One round: order of events, rules, swing, input, camera, wind, geysers, saves. `game.ts` owns the loop; `state.ts` holds the round as plain JSON |
| `src/course/` | Files of a hole: heights, surfaces, trees. `types.ts` defines the world frame |
| `src/physics/` | Ball flight, bounce, roll, putting, lies. `index.ts` begins with how to use it |
| `src/render/` | The picture: scene, materials, actors. Outside it, `src/game/` borrows only the vectors and the camera of three.js |
| `src/graph/` | Relate. `types.ts` is the contract with the game, `park.ts` decides what to ask and when to write, `queries.ts` and `sift.ts` hold the questions, `load.ts` fills the graph |
| `src/ui/`, `src/ui/map/`, `src/styles/` | Screens, head-up display, park map and hole maps |
| `src/audio/` | Recordings and sounds made in code. `bank.ts` is written by a tool |
| `src/offline/` | Play without a network: the service worker, and which files are kept. `worker.ts` runs outside the page and imports nothing but `shelf.ts` |
| `src/content/credits/` | The Credits, one file for each part of the game |
| `content/park.json` | Everything the journal says about the park |
| `src/dev/` | Hole viewer and map bench for development. They are not in the build |
| `tools/` | Pipelines and checks. The game never imports from here |

- **World frame.** Metres, x east, y up (true elevation), z **south**, origin in the middle of the hole's 1,024 m square. Headings are compass degrees. State and physics stay in metres. Yards and feet are made in `src/game/units.ts` for display.
- **One ground.** Drawing and physics read the same `src/course/heightfield.ts`. Do not add a second source of heights to either.
- **Motion comes from `step(dt)`.** The world never moves by the wall clock, so that tests can run a round without a screen. Actors in `src/render/` export `create(world)` and move in `update(dt)`.
- **Chance is seeded.** Wind, eruptions, herds, lies and strokes draw from `src/game/random.ts` or `src/physics/rng.ts` with the seed of the round. The same seed gives everyone the same day.
- **A shot is worked out at the strike and played back.** `src/physics/` imports neither three.js nor the page.
- **Optional parts may be missing.** Forest, animals, sound, maps and graph are loaded through `src/game/modules.ts`. A part that fails is reported once and leaves a gap. It never stops a round.
- **Materials.** Call `attach(material)` from `src/render/shared.ts` on everything added to the scene, or it stands outside the haze and the light of the hole.
- **Files of `public/` are asked for through `src/course/files.ts`**: `load`, `loadBy` or `fileUrl` with the plain name, such as `holes/midway/hole.json`. In a build they lie under `data/` with a mark of their contents in the name, so a hand-made address works in development and is a 404 on the public site. Addresses are relative to the page, so that a build runs from any folder: write none that starts with `/`. A new folder goes on the list in `tools/stamp.ts`, a new file of a hole on the one in `tools/check-dist.mjs`.
- **The public site has a strict policy** (`vercel.json`): no `style` attribute in markup, no `<style>`, no inline script, nothing from another host. Setting `element.style` in code is fine. `npm run build && npm run preview:vercel` shows what it blocks, and `e2e/publish.spec.ts` plays under it. See [docs/deploy.md](docs/deploy.md).
- **A hole that was played opens without a network** ([ADR 0087](docs/adr/ADR/0087.md)). The worker finds files by the marks in their names, so a file that is fetched past `src/course/files.ts` is missing there. A file that only a finer quality asks for goes on the list in `src/offline/holes.ts`, and one that is loaded by chance, such as an animal or a sound, on the one in `src/offline/keeper.ts`. Nothing is fetched ahead unless the player asks for it, and no page is ever loaded again by itself. `npx vitest run tests/offline.test.ts` and `npm run e2e -- --project=phone e2e/offline.spec.ts` check it; all other browser tests run without the worker, because it answers before a test can stop a request.
- **Nothing of the player's game leaves the device**, and nothing is asked of another host: no remote fonts, no script from elsewhere. One thing is counted, the visit itself, and only on a build that Vercel made: `src/visits.ts` loads Vercel Web Analytics from the site's own host ([ADR 0088](docs/adr/ADR/0088.md)). Hand it nothing of a round, a record or a setting, and add no other counter.

### Never per frame

- Do not ask the graph anything in the loop. Questions are asked on arriving at a hole, on reaching the ball, after a stroke, at the end of a hole or round, and when a panel opens. The game never waits for an answer.
- Do not build geometry or compile materials in `update(dt)`. What is new to the scene is compiled and drawn once behind the veil while a hole loads (`src/render/world.ts`).
- Do not simulate shots in the loop. The planner in `src/game/plan.ts` spaces the preview out by what it costs, and does the thorough work once the hand rests.
- Do not write to storage. The round is saved at its turning points, such as the end of a stroke, and `src/graph/` writes when it is told of them.

### Ids that never change

These ids are in the records of players. Rename what is shown, never the id. Do not use an old id for something else.

- Holes: the folder names under `public/holes/`.
- Features, herds and geysers: the `id` in `content/park.json`, and the same slug in the `geysers` of a hole.
- Clubs: `src/physics/clubs.ts`. Tees: `gold`, `blue`, `white`, `red`.
- Zones: they are made from the place on the ground, so moving a green or a fairway makes new ones there. History at the old ones stays with the hole.
- Surface numbers in `src/course/surfaces.ts`: they are baked into `surface.bin`.
- Storage keys under `grand-loop/`, and the format of a saved copy (`"game":"grand-loop","format":1`). A new format has to read the old one.
- Names of joints in the golfer models and bone slots of the animals.

The number of holes is not fixed. Read it from `public/holes/index.json`, in code, tests and texts.

## Edit a hole

- Read [Designing a hole](docs/holes.md#designing-a-hole). The design is `tools/geo/holes/<id>.json`. Everything in `public/holes/<id>/` is written by a tool: change the design and bake it again, never the result.
- After every bake, draw the maps of the hole and build the content of the graph: `python tools/geo/bake.py --id <id>`, `python tools/maps/hole.py --id <id>`, `npm run graph:build`, `npm run graph:validate`. Commit the results together with the design. The Python setup and the raw data are described under [Pipelines](CONTRIBUTING.md#pipelines).
- Run `npx vitest run tests/course.test.ts tests/course-built.test.ts tests/physics-holes.test.ts tests/game-holes.test.ts tests/flora.test.ts tests/wildlife-places.test.ts tests/map.test.ts tests/graph-content.test.ts`. They run once for each hole that is there.
- Turf never lies on a spring, a boardwalk, a building or a river. Every line must work from every tee.
- Look at the hole from each tee at eye height, over the landing area and behind the green.

## Edit the graph

- Read [docs/graph.md](docs/graph.md) before changing a question, and its list of [traps in the engine](docs/graph.md#8-traps-in-the-engine).
- Keep the questions of the game in `src/graph/queries.ts` and `src/graph/sift.ts`, and what fills the graph in `src/graph/load.ts`. The examples of the graph lens in `src/ui/lens.ts` are the only other Cypher. Values are parameters, labels and types are fixed text. Send numbers that must stay fractions through `toFloat()`.
- Distances, zones, wind and club choice are geometry. Keep them in plain code.
- History has a cap. Anything new that is stored for each stroke needs one too.
- A new method in `src/graph/types.ts` must answer with a documented empty value before the engine is there. Give it a stand-in in `src/game/graph-null.ts`.
- Run `npx vitest run tests/graph` and `npx vitest run tests/round-graph.test.ts tests/savefile.test.ts`. They use the real engine in Node.

## Edit what the journal says

- Follow [Adding content](docs/graph.md#7-adding-content). Run `npm run graph:build` and `npm run graph:validate` afterwards and commit `public/graph/content.json`.
- Every statement about the park names the page it comes from. If the page gives no figure, neither do we. What the game made up carries the tag `game`.
- No herd has a leader or a rank.
- Tribes *are* associated with the park, in the present tense. Name the Tribe, do not retell its stories, and link to the Tribe or to the park's page. Sacred places, names of Tribes and objects of their cultures are never hazards, rewards or finds. No hole is built on Obsidian Cliff or at Mud Volcano. Reasons and sources: [Writing about people](docs/research/yellowstone-sites.md#writing-about-people) and [Decision](docs/research/yellowstone-sites.md#1-decision).
- Golf is not allowed in Yellowstone. The notice in `src/ui/credits.ts` and in the README stays complete, and `tests/words.test.ts` reads it.

## Edit the maps

- Read [docs/maps.md](docs/maps.md). The pictures carry no lettering: names are set at run time by the rules in `src/ui/map/type.ts`.
- `tools/maps/` draws the pictures. `src/ui/map/` owns canvas and gestures and never changes a round.
- Open `/src/dev/map.html?map=park` and `/src/dev/map.html?map=hole&id=midway` on the development server. Run `npx vitest run tests/map.test.ts`.

## Edit the picture

- Every effect has three levels, `low`, `medium` and `high`, in `src/render/quality.ts`. A phone starts on `low` or `medium`. New work needs a cheap form or none on `low`.
- Open `/src/dev/view.html?hole=midway&tier=low&with=forest,grass` to see a hole without the game around it.
- Run `npx vitest run tests/quality.test.ts tests/governor.test.ts tests/trouble.test.ts tests/air.test.ts`.

## Edit models

- Models are made by scripts in `tools/blender/` with Blender's Python module. Change the script, run it, pack the result with `node tools/models/pack.mjs in.glb public/models/out.glb`, and commit the script and the GLB together. Working scenes stay out of Git.
- Golfer: the first lines of `tools/blender/golfer.py` list the sources, the steps and the pack commands. `src/render/golfer.ts` expects one node for each joint, all children of the root, and clips by phase, not by seconds. Run `npx vitest run tests/golfer.test.ts`.
- Animals: `tools/blender/wildlife.py`. Keep bone slots, levels of detail and the origin at the feet or the waterline. Run `npx vitest run tests/wildlife.test.ts`.
- Trees and plants: `tools/blender/flora.py`. Trunk and crown are stretched to what the lidar measured, so keep the vertex data described in `flora_trees.py`. Aspens, willows and burnt trunks are in `flora_groves.py`; their models and textures are loaded only where a hole has them. Run `npx vitest run tests/flora.test.ts tests/groves.test.ts`.
- Clubs, course furniture, lodges, the inn and the cones: `golfer_clubs.py`, `course_*.py`, `landmarks.py`, `stone.py`, packed with `--keep-names`, because the game looks parts up by name.

## Edit sound

- Recordings come from the National Park Service through `tools/audio/build.py CACHE`, which also writes `src/audio/bank.ts`. Strokes, bounces and the drop in the cup are made in `src/audio/synth.ts`.
- An animal is heard only where it can live and at an hour it calls: `src/audio/places.ts` and `calls.ts`. Run `npx vitest run tests/audio.test.ts`.

## Add an asset

Give it a row in [docs/assets.md](docs/assets.md) and a line in `src/content/credits/`, and run `npx vitest run tests/assets.test.ts`. Public domain, CC0 and open licences that allow changes and commercial use only. The emblem of the National Park Service is protected and must not appear.

## Use the Relate ADR vault

Read the relevant [architecture decision records](docs/adr/README.md) before changing a shared contract, a file format, a data pipeline or a design that crosses modules. The Markdown is the source of truth for the decisions. Look at the current source and tests for what the game does. `status` records review, `availability` records the code.

Browse [the notes](docs/adr/ADR/) directly or install the [Relate CLI](https://github.com/relatedb/relate); the commands here were run with 1.7.0. Run `relate --version` from the repository root. No database has to be set up. Read [ontology.yaml](docs/adr/ontology.yaml) or inspect it with the CLI.

```sh
RELATE_PREVIEW=ontology relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl 'CALL db.ontology.get()'
```

Find the decisions about the graph that the code follows, read one by its id, then find the records that build on another. Keep the inner double quotes, or the leading zeros are lost.

```sh
relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  'MATCH (a:ADR {area: "graph", availability: "implemented"}) RETURN a.name, a.title ORDER BY a.name LIMIT 20'

relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  --param 'id="0025"' 'MATCH (a:ADR {name: $id}) RETURN a.title, a.status, a.availability, a.body'

relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  'MATCH (a:ADR)-[r]->(b:ADR {name: "0005"}) RETURN a.name, a.title, type(r) ORDER BY a.name LIMIT 20'
```

Find the records that govern a file by its path in the repository.

```sh
relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  --param 'file="src/graph/engine.ts"' 'MATCH (a:ADR) WHERE $file IN a.governs RETURN a.name ORDER BY a.name LIMIT 20'
```

For a lasting change of design, follow the [template and review procedure](docs/adr/README.md#add-a-record). Take the next unused id above the highest `docs/adr/ADR/NNNN.md`. Use a quoted four-digit `name`, `status: proposed` and the `availability` that is true. Link the evidence, add a row to the index and point typed links at existing records, for example `DEPENDS_ON: ["[[ADR/0005]]"]`.

Use `REFINES` for compatible changes and `SUPERSEDES` for replacements. Keep earlier notes and change only their status, after a maintainer's review. Only a maintainer accepts. Edit the Markdown directly, run `npx vitest run tests/adr.test.ts` and check the links with read-only queries. Keep Relate's own state, logs and locks out of Git.
