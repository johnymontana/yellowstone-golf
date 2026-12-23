# Grand Loop

Nine holes of golf along Yellowstone's Grand Loop Road, on the real ground, in the browser, on a phone or a desktop.

![A tee shot over the Firehole River to Grand Prismatic Spring](docs/images/midway.jpg)

The land is measured, not modelled: the 1 m elevation survey of 2020, aerial photographs, every tree placed and sized from the lidar points, and a skyline that is correct out to 65 km. The maps follow Tom Patterson's work for the National Park Service. Under it all runs [Relate](docs/research/relate-capabilities.md), an embedded graph database, on the player's own device. It remembers your shots and links them to the park: it is why the caddie knows your 8-iron, why a line of play closes when a geyser goes up, and why the bison are standing somewhere else this time.

> **A work of fiction.** Golf is not allowed in Yellowstone. Leaving the boardwalk in a thermal area is dangerous and illegal, and so is throwing or hitting anything into a hot spring or a canyon: it does lasting harm. This game is not affiliated with or endorsed by the National Park Service or any Tribe. The course's local rules are the park's safety rules turned into golf rules.

## Play

```
npm ci
npm run dev        # then open the address it prints
```

Pull back, then flick through the ball: with a thumb on a phone, with the mouse on a desktop. Settings has a three-tap meter and a one-tap swing instead. The game needs WebGL 2.

`npm run build` writes `dist/`, about 98 MB of static files with relative paths. One hole loads 15 to 22 MB of them, depending on the quality, and the engine of the graph 17 MB more, or 6 MB where the server compresses it. Any web server will do; there is no back end. For hosts that serve only web formats, such as claude.ai artifacts, `npm run build:packed` writes `dist-packed/`, with the terrain and the models as base64 in JSON.

## The graph

| | |
|---|---|
| [docs/research/embedded-graph-databases-in-games.md](docs/research/embedded-graph-databases-in-games.md) | How an embedded graph database can be used in games: use cases with tested queries, timings against SQLite and plain JavaScript, and where it is the wrong tool |
| [docs/graph.md](docs/graph.md) | What this game stores and asks, and what each question costs |

In the game, "Why?" beside any odd fact walks the graph back to its cause. The `` ` `` key, or "Look underneath" in the journal, opens the live graph and lets you type Cypher.

## How it is made

| Part | Where | Notes |
|---|---|---|
| Design | [docs/design.md](docs/design.md) | Rules, modes, controls, look |
| Holes | `tools/geo`, [docs/holes.md](docs/holes.md) | USGS 3DEP lidar, NAIP, Sentinel-2 and OpenStreetMap in; `public/holes` out |
| Maps | `tools/maps`, [docs/maps.md](docs/maps.md) | The painted park map, the pencil survey sheet, the yardage maps |
| Models | `tools/blender`, `tools/models` | Trees, animals, golfers, buildings and landmarks, scripted in Blender's Python |
| Renderer | `src/render` | three.js, with our own terrain, water, sky, forest and grass |
| Ball | `src/physics`, [docs/research/golf-physics.md](docs/research/golf-physics.md) | Fitted to TrackMan averages, with thin air at 2,000 to 3,100 m |
| Graph | `src/graph`, `content/park.json`, `tools/graph` | |
| Game | `src/game`, `src/ui` | |

Checks: `npm test`, `npm run graph:validate`, and `npm run e2e` in a browser.

The results of the pipelines are in the repository, so you only need them to change something. They want Python 3.11 or later with

```
pip install numpy scipy pillow rasterio pyproj "laspy[lazrs]" requests shapely scikit-image pymupdf fonttools brotli bpy
export YGOLF_CACHE=/somewhere/with/2-GB
```

and then, for one hole: `tools/geo/fetch.py --id midway --lon … --lat …`, `derive.py`, `bake.py`, `tools/maps/hole.py`, and `npm run graph:build`.

## Sources

Elevation and lidar: U.S. Geological Survey, 3D Elevation Program. Aerial photographs: USDA National Agriculture Imagery Program. Satellite images: contains modified Copernicus Sentinel data 2022 to 2025. Water, paths and buildings: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. Park map lines and animal and geyser sounds: National Park Service, public domain. Swing: motion capture from the CMU Graphics Lab (mocap.cs.cmu.edu, funded by NSF EIA-0196217). Textures and model parts: Poly Haven, ambientCG and MakeHuman, CC0. Relate: Neo4j Labs, Apache 2.0. The full list, with links, is under Credits in the game and in `src/content/credits`.

## Licence

The original game code is licensed under [Apache 2.0](LICENSE). Third-party code, fonts, pictures, sounds and geographic data keep their own terms: OpenStreetMap data, for one, is under the Open Database License. The Credits in the game, `src/content/credits` and [public/licenses.txt](public/licenses.txt) name them all.
