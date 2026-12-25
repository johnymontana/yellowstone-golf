# Documents

What each document is for. The [README](../README.md) shows the game and how to start it. [AGENTS.md](../AGENTS.md) holds the rules of the code, and [CONTRIBUTING.md](../CONTRIBUTING.md) the way of a change from the first command to the pull request.

## How the game works

| Document | Read it to |
|---|---|
| [design.md](design.md) | know what the game wants to be: rules of play, modes, controls, look, and what the graph does for the player |
| [holes.md](holes.md) | see the holes at a glance, or design one: every field of a hole's design file, and what makes a hole good here |
| [graph.md](graph.md) | change what the graph stores or is asked, add to the journal, find out what a question costs, or [ask it something yourself](graph.md#9-ask-it-yourself) |
| [maps.md](maps.md) | draw the park map or the map of a hole again, or change its lettering |
| [assets.md](assets.md) | find where a file under `public/` comes from, on what terms it may be used, and what those terms ask of a publisher |
| [deploy.md](deploy.md) | put the game on the web with Vercel, or find out what a browser keeps, what the security headers allow and what a visitor costs |
| [diagrams/](diagrams/README.md) | see how the parts fit together in seven pictures, or change one |
| [adr/](adr/README.md) | learn why it is built this way. A Relate Markdown vault of decision records that can be read as notes or asked in Cypher |

## Research behind it

Written in December 2026, before and while the game was built. They hold measurements, sources and rejected ways. Where one of them and the code disagree, the code is right.

| Document | What it answers |
|---|---|
| [research/embedded-graph-databases-in-games.md](research/embedded-graph-databases-in-games.md) | What can a game do with an embedded graph database, what does it cost, and when is it the wrong tool? With queries that were run on this game's data |
| [research/relate-capabilities.md](research/relate-capabilities.md) | What does Relate 1.7.0 do in the browser, how fast, and where are the traps? |
| [research/golf-physics.md](research/golf-physics.md) | How does a golf ball fly, bounce and roll at 2,000 to 3,100 m, and how should a swing feel? |
| [research/patterson-cartography.md](research/patterson-cartography.md) | How are the park maps of the National Park Service made, and how is that look made in code? |
| [research/rendering-and-assets.md](research/rendering-and-assets.md) | How is this landscape drawn on a phone, and which free models, textures and sounds are there? |
| [research/yellowstone-sites.md](research/yellowstone-sites.md) | Which places suit a hole, what is true about them, and what is left alone? [yellowstone-sites.json](research/yellowstone-sites.json) holds the same as data |

Pictures for the README are in [screenshots/](screenshots/). `tools/shots.mjs` takes them from the built game, and its first lines say how.
