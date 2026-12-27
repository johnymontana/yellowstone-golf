# Assets and their sources

Every file under `public/`, where it comes from, which tool writes it and on what terms it may be used. The same sources stand in the game under Credits (`src/content/credits/*.json`), and the licence texts that have to travel with the game are in [public/licenses.txt](../public/licenses.txt). `tests/assets.test.ts` fails when a file in `public/` has no row here, when a row matches nothing, or when a credit lacks its licence or link.

`<id>` stands for the id of a hole. "Made here" means drawn, modelled or computed by the named script, with nothing taken from other people's work.

## Holes and maps

| Files | What | Written by | Sources and terms |
|---|---|---|---|
| `holes/index.json` | List of the holes | `tools/geo/bake.py` | Made here |
| `holes/<id>/hole.json` | Tees, pins, line of play, springs, boardwalks, roads, streams, buildings | `tools/geo/bake.py` from `tools/geo/holes/<id>.json` | The design is made here. Springs, walks, roads, streams and buildings: OpenStreetMap, ODbL 1.0 |
| `holes/<id>/height.bin` | Ground, one height a metre | `tools/geo/bake.py` | USGS 3DEP 1 m elevation (lidar survey of 2020), public domain, shaped for golf |
| `holes/<id>/masks.bin` | Edges of fairway, green, sand and tee | `tools/geo/bake.py` | Made here |
| `holes/<id>/cover.bin`, `holes/<id>/surface.bin`, `holes/<id>/light.bin` | What grows, what the ball meets, sun and water | `tools/geo/bake.py` | USGS and USDA data, public domain; a part of the water, boards, roads and springs: OpenStreetMap, ODbL 1.0 |
| `holes/<id>/trees.bin`, `holes/<id>/canopy4.bin` | Place, height, crown and kind of every tree, fallen trunks; share of woods round the hole | `tools/geo/bake.py`, `tools/geo/woods.py` | USGS lidar point cloud and USDA NAIP photographs, public domain |
| `holes/<id>/albedo.webp` | Photograph of the ground without trees and shadows | `tools/geo/bake.py` | USDA NAIP, public domain |
| `holes/<id>/ring*.bin`, `holes/<id>/ring*.webp` | The country round the hole, 4, 33 and 131 km wide | `tools/geo/bake.py` | USGS 3DEP and USDA NAIP, public domain; Sentinel-2: contains modified Copernicus Sentinel data 2022 to 2025 |
| `holes/<id>/sector.bin`, `holes/<id>/sectorlight.bin`, `holes/<id>/sector.webp` | A mountain close by in a finer survey, where the design asks for one | `tools/geo/rocks.py`, `tools/geo/bake.py` | USGS 3DEP 1 m elevation and USDA NAIP, public domain |
| `holes/<id>/map.webp`, `holes/<id>/map-wide.webp` | Map of the hole, without lettering | `tools/maps/hole.py` | Drawn here from the files above; © OpenStreetMap contributors |
| `holes/<id>/map.json` | Names, distances and hazards for that map | `tools/maps/hole.py` | Names: OpenStreetMap, ODbL 1.0 |
| `maps/park-*.webp`, `maps/first.webp` | Park map in natural colour; `first.webp` is a small copy for the first moment on the title | `tools/maps/park.py`; `first.webp` was scaled down by hand | USGS elevation and land cover, public domain; water and boundaries from the National Park Service map, public domain |
| `maps/survey-*.webp` | The same country as a pencil survey | `tools/maps/park.py` | As above |
| `maps/park.json` | Roads, rivers, boundaries and names of the park map | `tools/maps/park.py` | National Park Service park map (Harpers Ferry Center) and USGS National Map, public domain |

## Journal

| Files | What | Written by | Sources and terms |
|---|---|---|---|
| `graph/content.json` | What the graph starts from | `tools/graph/build.mjs` from `content/park.json` | Texts are written here; each names its source (National Park Service, U.S. Geological Survey, a paper). Lengths of road: OpenStreetMap, ODbL 1.0. Places of some geysers: GeyserTimes, ODbL 1.0 |

## Models and textures

| Files | What | Written by | Sources and terms |
|---|---|---|---|
| `models/golfer-*.glb` | The two golfers and their movements | `tools/blender/golfer.py` | MakeHuman community assets, CC0 1.0; motion capture of subject 64 from the Carnegie Mellon University database, free to use in research and commercial projects, not to be resold as data. The scripts and garment pieces are made here |
| `models/clubs.glb` | Clubs | `tools/blender/golfer_clubs.py` | Made here |
| `models/animal-*.glb` | Animals and birds | `tools/blender/wildlife.py` | Made here |
| `models/landmarks.glb` | Liberty Cap, Fishing Cone, Beehive | `tools/blender/landmarks.py` | Made here |
| `models/stone.glb` | Pinnacles of Tower Fall in three shapes, the pillar at the Golden Gate | `tools/blender/stone.py` | Made here |
| `models/course-kit.glb`, `models/course-lodge.glb` | Tee markers, flagpoles, benches, rakes, signs, planks, building materials | `tools/blender/course_tex.py`, `course_kit.py` | Models made here; photographs of wood and stone from Poly Haven, CC0 1.0 |
| `models/course-inn.glb` | Old Faithful Inn | `tools/blender/course_inn.py` | Modelled here on the outline in OpenStreetMap (ODbL 1.0) and heights from USGS lidar (public domain) |
| `models/flora-*.glb`, `textures/flora-*.webp` | Trees, plants and rocks | `tools/blender/flora.py` | Photographs and scans from Poly Haven, CC0 1.0. Aspens, willows, burnt trunks (`flora-groves`) and the plants of meadows, springs and beaches (`flora-herbs`) are painted by code, over a photograph of wood grain on dead trunks |
| `textures/ground-*.webp` | Close-up ground | `tools/textures/ground.py` | Scans from Poly Haven and ambientCG, CC0 1.0 |
| `textures/rock-*.webp` | Cliffs, sand and stones seen from the front | `tools/textures/rock.py` | Basalt columns, the rock of Tower Fall, the crust of Calcite Springs and the stones of slopes are sewn from three photographs by the National Park Service (public domain). The canyon, tuff and andesite are formed here, with breaks and grain from scans by Poly Haven, CC0 1.0 |
| `textures/fx-*.webp` | Steam, spray and falling water | `tools/textures/fx.py` | Made here |
| `textures/cloud64.bin` | Noise behind the clouds | `tools/textures/clouds.py` | Made here |

## Sound and type

| Files | What | Written by | Sources and terms |
|---|---|---|---|
| `audio/*.mp3` | Water, wind, animals and birds | `tools/audio/build.py` | Yellowstone Sound Library, National Park Service, public domain; each recording and its author is in the Credits. Strokes, bounces, the drop in the cup and the small waves of the lake are computed in `src/audio/synth.ts` |
| `fonts/*.woff2`, `fonts/fonts.css`, `fonts/*-OFL.txt` | National Park, Noto Sans, Source Serif 4, cut down to Latin letters | `tools/maps/fonts.py` | SIL Open Font License 1.1; the texts lie beside the fonts |
| `licenses.txt` | Licence texts and terms of the open data | By hand | |

## The public page

| Files | What | Written by | Sources and terms |
|---|---|---|---|
| `icons/icon.svg`, `icons/*.png` | Icon of the page and of a home screen | By hand; the PNG files by `tools/icons.mjs` | Made here |
| `card.jpg` | Picture that a link to the game shows | `tools/card.mjs` | A view of the game, made from the files above |
| `manifest.webmanifest`, `robots.txt` | Name, icons and colours of the installed game; leave for search engines | By hand | Made here |

## Code from others

| What | Where | Terms |
|---|---|---|
| three.js | Dependency, in the build | MIT |
| meshoptimizer decoder | Comes with three.js, in the build | MIT |
| Relate (`@relate/relate-wasm`) | Dependency, in the build, not changed | Apache License 2.0; Copyright 2026 Neo4j, Inc.; no NOTICE file upstream |
| AgX film curve, fitted by Benjamin Wrensch | `src/render/post.ts` | MIT |
| "Hash without Sine" by David Hoskins | Shaders in `src/render/` (terrain, flora, geysers) | MIT |
| Aerial perspective after Jenny and Patterson | `tools/maps/carto.py`, not in the build | MIT, text below |

Development tools with other terms are not in the build: Blender's Python module (`bpy`) and the MPFB add-on are under the GNU GPL, and PyMuPDF, which `tools/maps/linework.py` calls, is under the GNU AGPL. What they write is not covered by those licences.

## What these terms ask of whoever publishes the game

- **Public domain, CC0:** nothing. The sources are named all the same.
- **National Park Service:** its works may be used, its arrowhead emblem may not. The game must not look as if the Service made or approved it.
- **OpenStreetMap and GeyserTimes (ODbL 1.0):** name them where people see the maps, keep the link to the licence, and offer the parts of the data files that come from them under the same licence. This does not reach the code, the pictures or the models.
- **MIT, Apache 2.0, SIL OFL 1.1:** keep `licenses.txt` and `fonts/*-OFL.txt` in every build, and keep the row "Their licences" in the Credits.
- **Copernicus Sentinel:** keep the sentence "Contains modified Copernicus Sentinel data".
- **Carnegie Mellon motion capture:** do not sell the capture itself.

## Adding a file

Take only what is in the public domain, CC0, or under a licence that allows changes and commercial use. A model or picture from the internet with "free download" and no licence does not qualify, and neither does anything under a non-commercial or no-derivatives licence. Then:

1. Add a row here and a credit in `src/content/credits/`: what, author, licence, link.
2. Commit the script that makes the file from the source, not only the result.
3. Take out metadata such as camera, place and author names of files you did not make public before.
4. Run `npx vitest run tests/assets.test.ts tests/words.test.ts`.

## Licence of the aerial perspective formula

```text
MIT License

Copyright (c) 2020 Bernhard Jenny, Monash University, Melbourne, Australia

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
