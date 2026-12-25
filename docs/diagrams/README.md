# Diagrams

Seven pictures of how the game works, made with [nifdi](https://nifdi.app/). Each file is a picture and its own source: GitHub shows the SVG, and nifdi reads the model stored inside it. The files carry their background and their typefaces, so they look the same on light and dark pages.

| File | What it shows | Must agree with |
|---|---|---|
| [architecture](architecture.nifdi.svg) | The parts of the program, what passes between them, and what stays on the device | `src/`, one folder to a box |
| [land](land.nifdi.svg) | From survey data to a playable hole, with the same piece of ground at each step | `tools/geo`, `tools/maps`, `tools/graph`, [holes.md](../holes.md) |
| [graph-model](graph-model.nifdi.svg) | Node kinds and relationships; green is the park's part, purple the player's | [graph.md](../graph.md), section 2 |
| [decision-points](decision-points.nifdi.svg) | When the graph is told and asked something, and what the player sees of it | [graph.md](../graph.md), section 4 |
| [storage](storage.nifdi.svg) | Where the save lives, and what happens when something fails | [graph.md](../graph.md), section 5; `src/graph/client.ts`, `src/game/diary.ts` |
| [why](why.nifdi.svg) | One answer to "Why?", as a chain in the graph and as the sentences the player reads | `why` in `src/graph/queries.ts`, `src/ui/why.ts` |
| [delivery](delivery.nifdi.svg) | Checks, build, caching, and the order in which the browser loads the game | `.github/workflows/ci.yml`, `vercel.json`, `src/main.ts`, `src/game/cast.ts` |

None of them counts the holes, so a new hole changes nothing here.

## Showing one

A picture says little to somebody who cannot see it. Use these lines, with the path as it is from the document:

```markdown
![How the game is built. Files on a web host are only read. In the page, the game stands in the middle: input, screens, the ground, the ball's flight, the picture and the sound are connected to it. It keeps simple records in localStorage. For the graph it asks Relate, which runs in a worker and keeps the save in OPFS, with a spare copy in IndexedDB.](docs/diagrams/architecture.nifdi.svg)

![From public data to a playable hole, in four steps shown on the ground at Midway Geyser Basin: fetch survey data and photographs, derive trees and kinds of ground, bake the hole designed by hand into the land, draw its map. The finished files and the park's content, written by hand, become a graph that is checked on every change.](docs/diagrams/land.nifdi.svg)

![What the graph holds. The park's part: holes, zones, clubs, grounds, herds, journal entries and reasons. The player's part: player, rounds, cards, shots, events and eruptions. Shots lead from zone to zone, events are about herds and caused by shots, and the player has found journal entries.](docs/diagrams/graph-model.nifdi.svg)

![When the graph is asked: arriving at a hole, at the ball, after the stroke, holing out, at the end of the round, and when the journal or a "Why?" is opened. While the ball flies nothing is asked.](docs/diagrams/decision-points.nifdi.svg)

![Where the save lives: on disk in OPFS at best, otherwise in memory with copies in IndexedDB, failing that in memory only. Below, what happens when the disk is full, a second tab is open, the engine stops or is not there, or the park has a new version.](docs/diagrams/storage.nifdi.svg)

![One answer to "Why?". The player reads: the Hayden bison left Hayden Valley for Midway Geyser Basin, because your ball stopped within twenty-five yards of the bison, because of your 7-iron on Slow Water on Tuesday. Beside it the same three steps as nodes in the graph: two events and a shot, joined by CAUSED_BY.](docs/diagrams/why.nifdi.svg)

![From the repository to the player. A push is checked on GitHub and built on Vercel. Files with a mark of their contents in the name are kept by the browser for a year, the page itself is asked about on every visit. The browser loads the page, the hole, the title, then golfer and animals, and last the graph.](docs/diagrams/delivery.nifdi.svg)
```

GitHub shows a picture in a README about 830 pixels wide. The diagrams are 1,002 wide and their smallest letters 15 high, which leaves about 12. A tap on a phone opens the picture alone, where it can be enlarged.

## Editing one

- **By hand:** open the file in the editor at [nifdi.app](https://nifdi.app/), or in the one the local server opens in the browser. Save it under the same name.
- **With an agent:** nifdi's MCP server works on the files where they are. Any client that speaks MCP can start it. Its folder is set with `NIFDI_ROOT`, as a full path:

  ```json
  {
    "mcpServers": {
      "nifdi-diagram": {
        "command": "npx",
        "args": ["-y", "@nifdi/mcp@0.3.0"],
        "env": { "NIFDI_ROOT": "/path/to/yellowstone-golf/docs/diagrams" }
      }
    }
  }
  ```

Three things to keep to:

- The name ends in `.nifdi.svg`. That ending tells nifdi that the file can be edited.
- Do not edit the drawing in a text editor. It is drawn anew from the model at the next save.
- The server keeps its history in a folder `.nifdi/`, which stays out of Git.

The look comes from the game: paper and ink, a black band with the title, Noto Sans, and one colour for each meaning. Green is the land and the park, blue is Relate, purple is the player, ochre is what is on disk or made by hand, red is trouble. Classes in the file hold these styles; use them for a new box instead of setting colours. Then look at the result at 830 pixels, as an image in a page and not in the editor.

## What the pictures rest on

- The four pictures in `land` show 660 by 575 metres of Midway Geyser Basin and were made from the data of each step: a NAIP photograph beside the shaded lidar surface, the kinds of ground and the trees, the baked ground colours under the hole's own sunlight, and the finished map. USGS and NAIP data are in the public domain. Water, roads, boardwalks and names are © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL.
- The chain in `why` was not made up. A test round was played against the real engine: a 7-iron at Hayden Valley came to rest near the bison, the round was finished, and the question was asked two days later. The sentences are the answer, word for word.
- The files carry the letters they use of Noto Sans and Fira Mono, both under the SIL Open Font License 1.1.
