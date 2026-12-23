<!--
  For whoever keeps this page.
  Pictures: docs/screenshots/, one file to a name. A hole's picture has the hole's id for a name.
  When a hole is added, look at: the line under the title, "The holes" (a row; par and yards come from public/holes/index.json),
  "How the game uses Relate" (counts of strokes and entries), "Put it on the web" (traffic), and docs/holes.md.
-->

<p align="center">
  <img src="docs/screenshots/hero.webp" alt="A golfer at the top of the swing on a fairway in the Upper Geyser Basin, with Old Faithful in eruption behind the green" width="100%">
</p>

<h1 align="center">Grand Loop</h1>

<p align="center">
  <strong>Golf on the real ground of Yellowstone, in the browser.</strong><br>
  Nine holes along the Grand Loop Road, on land measured by lidar, for a phone or a desktop.
</p>

<p align="center">
  <a href="https://github.com/johnymontana/yellowstone-golf/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/johnymontana/yellowstone-golf/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="Licence: Apache 2.0" src="https://img.shields.io/badge/licence-Apache%202.0-0a7bbb"></a>
  <a href="https://threejs.org"><img alt="three.js, WebGL 2" src="https://img.shields.io/badge/three.js-WebGL%202-111111"></a>
  <a href="https://github.com/relatedb/relate"><img alt="Relate, an embedded graph database" src="https://img.shields.io/badge/Relate-embedded%20graph-2f7d5b"></a>
</p>

<!-- PLAY LINK: once the game is on the web, put its address here, for example
<p align="center"><a href="https://ADDRESS"><strong>Play it in the browser</strong></a></p>
-->

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> ·
  <a href="#how-to-play">How to play</a> ·
  <a href="#the-holes">The holes</a> ·
  <a href="#how-the-game-uses-relate">Relate</a> ·
  <a href="#how-the-land-is-made">The land</a> ·
  <a href="#how-the-maps-are-made">The maps</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#build-and-test">Build and test</a> ·
  <a href="#put-it-on-the-web">Put it on the web</a> ·
  <a href="#credits">Credits</a>
</p>

> **A work of fiction.** Golf is not allowed in Yellowstone. Leaving the boardwalk in a thermal area is dangerous and illegal, and so is throwing or hitting anything into a hot spring or a canyon: it does lasting harm. This game is not affiliated with or endorsed by the National Park Service or any Tribe. The course's local rules are the park's safety rules turned into golf rules.

You tee off near Old Faithful, play across the Firehole River to Grand Prismatic Spring, down to a terrace in the Grand Canyon of the Yellowstone, and out to a headland in Yellowstone Lake. The ground is the public elevation survey of the park, with a height for every metre. Every tree stands where the lidar found it. Geysers keep the intervals that the park publishes. Bison have the right of way.

Under it runs [Relate](https://github.com/relatedb/relate), an embedded graph database, on the player's own device. It remembers your shots and ties them to the park. That is how the caddie knows your 8-iron, why a line of play closes when a geyser goes up, and why the bison stand somewhere else this time.

There is no account and no key, no advertising and no server behind it. The game sends nothing about you anywhere.

## Highlights

### The land is the park

| Hayden Valley, on an evening in October | From the fire lookout on Mount Washburn, at 3,120 m |
|---|---|
| ![Hayden Valley in low evening light, with the Yellowstone River winding between two fairways and hills behind](docs/screenshots/hayden.webp) | ![The ridge of Mount Washburn from the lookout, with a green on the next knob and range after range behind](docs/screenshots/washburn.webp) |

Each hole is a square of 1,024 metres, surveyed from the air to one metre, with aerial photographs over it. Around it the country goes on in coarser steps to 65 km, so the mountains on the skyline are the ones you would see. The forest has 24,000 trees at Norris and 56 in the Lamar Valley, each at its own place, height and width, and the ball can hit any of them.

Every hole has one date and one hour. The sun stands where it really stands then, and the shadow of every ridge and tree has been worked out for it. Water, steam, cloud and grass are drawn by the game's own shaders.

### Geysers keep their own time

![The map of a hole with one line of play struck out while a geyser erupts across it, and the lines that are still open](docs/screenshots/geyser-closes-line.webp)

Old Faithful runs about every 90 minutes and Grand about every six and a half hours, as the park says. Beehive follows its Indicator, the small vent beside it, some minutes later. Steamboat goes up on about one visit in six hundred. A geyser that can be predicted is due within half an hour of your arrival. While it stands in your way the line across it is closed. You may always wait: waiting moves the clock, not the score.

### Wildlife has the right of way

| A herd on the line | A ball on hot ground |
|---|---|
| ![A herd of bison on the fairway in front of the golfer](docs/screenshots/herd-in-the-way.webp) | ![A ball on hot ground beside a spring, and the notice of a one-stroke penalty](docs/screenshots/thermal-drop.webp) |

The park asks visitors to stay 25 yards from bison and elk. Here that is a rule of golf. A ball that comes to rest inside that distance is moved free. A ball that lands among the animals costs a stroke. Either way the herd moves off, and it is still away when the next round begins. Hot ground costs a stroke as well, and the next one is played from the nearest safe place.

### The ball flies farther up here

Air at 2,000 to 3,100 m is thin, and the flight model knows it. It is fitted to the published TrackMan averages of the PGA Tour, with a mean error in carry of 0.8 per cent over 12 clubs ([golf physics](docs/research/golf-physics.md)). The same full swing on level ground, in still air at 16 °C:

| Club | At sea level | Old Faithful, 2,242 m | Mount Washburn, 3,120 m |
|---|---|---|---|
| Driver | 268 yd | 290 yd | 294 yd |
| 7-iron | 167 yd | 180 yd | 182 yd |
| Pitching wedge | 133 yd | 142 yd | 143 yd |

Wind blows weaker near the ground and behind trees. Slopes tilt the shot, sand stops it, and wet turf holds it where it lands. The shot is worked out in full when you strike it and then played back, so what you see is what was reckoned.

### Maps in the manner of the park

| Pencil and paper, until you have been there | Colour, along the road you have played |
|---|---|
| ![The park map as a pencil survey on paper, with hachures for the mountains and nine numbered holes along the road](docs/screenshots/survey-map.webp) | ![The park map in natural colour round the places that have been played, along the Grand Loop Road](docs/screenshots/park-map.webp) |

The park map follows the work of Tom Patterson for the National Park Service: quiet relief, cool shadows, one blue for all water, and type without outlines. It begins as a survey sheet drawn in about a million pencil strokes. Colour soaks in around the holes you have played and the things you have found.

![The map of a hole with contours, trees, pools and lines of play from the tee](docs/screenshots/hole-map.webp)

Each hole has a yardage map of its own, made from the same ground and the same trees. It shows up to four lines of play from the ball: safe, sensible, bold, and one you have never tried. Tap the map to aim.

### A caddie with a memory

| The caddie quotes your own shots | After the last hole |
|---|---|
| ![The view from the ball, with the caddie quoting the last shots from here with the same club](docs/screenshots/caddie-memory.webp) | ![The scorecard after the round beside three sentences about what decided it](docs/screenshots/recap.webp) |

The caddie looks at what you did from here, from ground like this, with this club. With fewer than three shots to go by it says nothing about them. After the round the game tells you in three lines what decided it, what was new, and which thing led to which.

### A journal that leads you on

| One find points at the next | Ask why |
|---|---|
| ![The field journal with an entry open, its links to other entries, and clues to what is not found yet](docs/screenshots/journal.webp) | ![The panel "Why?" with a chain of causes, one below the other](docs/screenshots/why.webp) |

What you pass near is written into a field journal: geysers, animals, plants, buildings, and the life that colours the hot water. Each entry gives its source, most often a page of the park. What you have not found shows as a clue: "Something hunts the cutthroat trout. Stay a hundred yards away." Beside an odd fact there is a small "Why?", and it answers back to the first cause.

## Quick start

You need [Node.js](https://nodejs.org) 22.12 or later and a browser with WebGL 2. Everything else is in the repository.

```sh
git clone https://github.com/johnymontana/yellowstone-golf.git
cd yellowstone-golf
npm ci
npm run dev
```

Open the address it prints. To play on a phone in the same network, run `npm run dev -- --host` and open the network address on the phone.

The game chooses a quality for the device: low, medium or high. You can change it under **Settings**, **Picture**. Without WebAssembly you can still play; then the caddie has no memory and the journal stays empty.

**What has not been tried yet:** the game has been played in Chromium, at the sizes of a phone and of a desktop. Nobody has tried it on a real phone, in Safari or in Firefox so far. Reports are [welcome](https://github.com/johnymontana/yellowstone-golf/issues).

## How to play

### The swing

| Pull back, then flick through the ball | Or three taps on a meter |
|---|---|
| ![A phone with the golfer in the backswing and the gauge beside the thumb](docs/screenshots/swing-phone.webp) | ![The meter of the three-tap swing](docs/screenshots/three-taps.webp) |

1. **Aim.** Drag the scene sideways, or open the map and tap the spot. A chalk line shows the flight, and the ring at its end is where two shots in three come down.
2. **Pull back** in the lower part of the screen, with a thumb or with the mouse. The longer the pull, the fuller the swing. A gauge like the scale bar of a map says what each length is worth and marks the power that was planned.
3. **Flick up** through the ring where you began. A straight flick starts the ball straight, a crooked or hurried one curves it. The game learns the rhythm that is usual for you.

A putt is the same movement without the rhythm: the pull sets the distance, the flick the line. A new player starts on the first hole from the red tees. Two other ways to swing are in **Settings**:

| Way | What you do |
|---|---|
| Pull and flick | One movement, as above |
| Three taps | Start, power, strike. The meter has three speeds |
| One tap | A steady swing at the planned power. No timing at all |

### On a phone

<table>
  <tr>
    <td width="20%"><img src="docs/screenshots/phone-title.webp" alt="The title on a phone"></td>
    <td width="20%"><img src="docs/screenshots/phone-tee.webp" alt="The first tee on a phone"></td>
    <td width="20%"><img src="docs/screenshots/phone-map.webp" alt="The map of a hole on a phone"></td>
    <td width="20%"><img src="docs/screenshots/phone-journal.webp" alt="The field journal on a phone"></td>
    <td width="20%"><img src="docs/screenshots/phone-card.webp" alt="The scorecard on a phone"></td>
  </tr>
  <tr>
    <td align="center">Title</td>
    <td align="center">First tee</td>
    <td align="center">Map of the hole</td>
    <td align="center">Journal</td>
    <td align="center">Scorecard</td>
  </tr>
</table>

One thumb is enough. The game also plays with the phone on its side:

![The game on a phone held sideways](docs/screenshots/landscape.webp)

### On a keyboard

| Key | Does |
|---|---|
| <kbd>Space</kbd> | Swings: three presses for start, power and strike, or one with "One tap" |
| <kbd>Space</kbd> or <kbd>Enter</kbd> | Skips the fly-over or the flight |
| <kbd>A</kbd> <kbd>D</kbd> or <kbd>←</kbd> <kbd>→</kbd> | Turn the aim |
| <kbd>W</kbd> <kbd>S</kbd> or <kbd>↑</kbd> <kbd>↓</kbd> | Aim farther or nearer, off the green |
| <kbd>Shift</kbd> | With the keys above: slowly |
| <kbd>Q</kbd> <kbd>E</kbd> or the wheel | Longer or shorter club |
| <kbd>1</kbd> to <kbd>5</kbd> | Kind of shot: full, knock-down, stinger, pitch, chip, flop or splash, as far as the club allows |
| <kbd>Z</kbd> <kbd>X</kbd> | Bend the shot to the left, to the right |
| <kbd>F</kbd> | Look round, and back |
| <kbd>R</kbd> | See the last shot again |
| <kbd>M</kbd> <kbd>J</kbd> <kbd>C</kbd> | Map, journal, scorecard |
| <kbd>&#96;</kbd> | Look underneath: the live graph |
| <kbd>Esc</kbd> | Back, or the menu |

The mouse does what a thumb does. The menu and Settings show this list too.

### Ways to play

| Mode | What it is |
|---|---|
| **Grand Loop** | Every hole. Start where you like and go round either way; after each hole the road offers up to three places to drive to |
| **One hole** | Any hole from any tee, in three to five minutes |
| **Expedition** | A new one every day, the same for everybody: three holes joined by road, the herds in the same places, and one condition, such as a cold front, the elk rut or three weeks without rain |

You can stop anywhere. The round is kept, and the title offers to go on with it.

| Difficulty | What helps you |
|---|---|
| Casual | Small errors, and the line of a putt is drawn |
| Standard | Fair errors, and a putting grid with a hint |
| Pro | Your power is your own, and so is the read of the green |
| Sim | Nothing. Walk the green to see its slope |

**Rules worth knowing.** Water costs a stroke. Boardwalks, roads and buildings are free relief. At five over par you may pick up, so no hole can trap you. "Wait five minutes" in the menu costs nothing.

### Settings that make it easier to play

- **One tap** takes the timing out of the swing. The meter of **three taps** can run at two slower speeds.
- **Larger controls** makes buttons and type bigger and the pull longer.
- **Reduce motion** shows cuts and still views in place of camera moves. It follows the setting of your system until you change it.
- **Left-handed** turns the golfer and the gauge round.
- Yards and feet, or metres. Volume. A golfer in navy or in red.
- **Your record** saves everything you did to a file, reads it back, or forgets it.

## The holes

Par 35, and 3,464 yards from the gold tees. The last column is the date and the hour of the light.

| | Hole | Place | Par | Gold | Blue | White | Red | Light |
|---:|---|---|:---:|---:|---:|---:|---:|---|
| 1 | Firehole | Upper Geyser Basin | 4 | 400 | 384 | 367 | 356 | 20 June, 8:40 |
| 2 | Prismatic | Midway Geyser Basin | 4 | 490 | 457 | 437 | 255 | 18 September, 11:00 |
| 3 | Porcelain | Porcelain Basin, Norris | 3 | 214 | 192 | 165 | 145 | 8 October, 15:00 |
| 4 | Liberty Cap | Mammoth Hot Springs | 4 | 438 | 433 | 349 | 334 | 20 June, 8:10 |
| 5 | Braids | Lamar Valley | 5 | 551 | 531 | 498 | 461 | 20 July, 7:30 |
| 6 | Lookout | Mount Washburn | 4 | 427 | 405 | 391 | 377 | 24 September, 17:40 |
| 7 | Red Rock | Grand Canyon of the Yellowstone | 3 | 161 | 156 | 152 | 147 | 10 July, 9:45 |
| 8 | Slow Water | Hayden Valley | 5 | 581 | 570 | 547 | 411 | 1 October, 17:40 |
| 9 | Home Water | West Thumb, Yellowstone Lake | 3 | 202 | 174 | 141 | 121 | 5 September, 18:15 |

| 1 Firehole | 2 Prismatic |
|---|---|
| ![Hole 1 in the Upper Geyser Basin](docs/screenshots/upper-basin.webp) | ![Hole 2 at Midway Geyser Basin](docs/screenshots/midway.webp) |
| Keep right in the meadow with Old Faithful behind the flag, or follow the river's two bends for a shorter second. When Beehive goes up, its steam drifts across the straight line. | From the bluff, 66 m down over the Firehole to turf on white sinter. Long of the green lies Grand Prismatic Spring. The red tees are across the river already. |
| **3 Porcelain** | **4 Liberty Cap** |
| ![Hole 3 at Porcelain Basin](docs/screenshots/norris.webp) | ![Hole 4 at Mammoth Hot Springs](docs/screenshots/mammoth.webp) |
| Carry the milk-blue pools to the flag, or land short and left and chip. | The meadow across the road, or straight over a roof and a bunker to a green on travertine beside Liberty Cap. |
| **5 Braids** | **6 Lookout** |
| ![Hole 5 in the Lamar Valley](docs/screenshots/lamar.webp) | ![Hole 6 on Mount Washburn](docs/screenshots/washburn.webp) |
| The river has to be crossed once: from the tee, with the second, or with the third. | From the fire lookout to the next knob on the ridge, or over open air to the crest. |
| **7 Red Rock** | **8 Slow Water** |
| ![Hole 7 in the Grand Canyon of the Yellowstone](docs/screenshots/lower-falls.webp) | ![Hole 8 in Hayden Valley](docs/screenshots/hayden.webp) |
| 71 m down from Lookout Point to a terrace on the canyon wall, with the Lower Falls behind the flag. The sand on the right holds a careful shot. | Two crossings of the Yellowstone. The line over the cape gives a chance at the green in two. |

![Hole 9 at West Thumb on Yellowstone Lake](docs/screenshots/west-thumb.webp)

*9 Home Water: between Abyss Pool and Black Pool to a headland in the lake, or to the turf short and left.*

Only turf, tees, greens and bunkers are added to the ground. Nothing is built on Obsidian Cliff or at Mud Volcano, and [the record](docs/adr/ADR/0009.md) says why. [docs/holes.md](docs/holes.md) has the design notes and shows how to make a hole.

## How the game uses Relate

A round of golf is linked, and so is the park. A stroke follows the stroke before it, from one piece of ground to another, with a club you have used there before. Water links geysers, and a small vent announces a large one. A herd stands in a valley because of what grows there, or because of a ball you hit on Tuesday. Those links are the interesting part, and following them is what a graph database does.

[Relate](https://github.com/relatedb/relate) is one: a property graph with Cypher, made by Neo4j Labs, here compiled to WebAssembly. It runs in a worker of the page, on the player's device, with its store on the device's disk. There is no server to ask.

![The live graph as circles and lines around one shot, with a box for Cypher and its result](docs/screenshots/look-underneath.webp)

*"Look underneath", or the <kbd>&#96;</kbd> key, shows the live graph around whatever you are looking at, and takes Cypher.*

### What it does for the player

| In the game | In the graph | Engine time |
|---|---|---|
| **Lines of play.** The map shows the good ways to the hole. One closes when a geyser or a herd is in the way, and the next best takes its place | Pieces of ground joined by strokes, each with a cost. A closed stroke loses its cost, and Dijkstra finds this player's best way through the rest | 0.9 ms, and 5.5 ms to open and close strokes |
| **"Why?"** Why did the bison leave, why is this line closed, why does Old Faithful run every hour and a half | One walk of unknown length along `CAUSED_BY`, or along `BECAUSE` through what the park says | 1.4 ms |
| **The journal.** What you found points at what you have not | The unknown neighbours of known things, with the kind of link as the clue | 3.1 ms |
| **The caddie.** What you did from here before | From the ball's piece of ground to its neighbours, to the strokes played there, to the clubs | 1.6 ms |
| **Geysers that announce each other** | A vent, the vent it announces, and when each last ran | 0.6 ms |
| **Herds that remember** | Stroke, disturbance and move are written with their causes in one step. The next round begins from there | 1.1 and 3.3 ms |
| **The end of the round.** Three lines about what happened | Patterns over the chain of strokes and events: a herd that moved on, a stroke that made up for the last one, one thing that led to another | 0.6 to 1.9 ms each |
| **The road.** Which places are next, and how far | Shortest paths over holes and junctions | 0.9 ms |
| **A check on every change** | From every tee the cup can be reached with any one thing in the way, every entry can be found, every claim has a source | in CI |

Times are medians in Node.js on one shared server with 28 rounds in the save, from [docs/graph.md](docs/graph.md), which has every question with its worst case. No phone has been measured. All of this is asked while nothing moves: on arriving, at the ball, after a stroke, when a panel opens.

![When the graph is asked: arriving at a hole, at the ball, after the stroke, holing out, at the end of the round, and when the journal or a "Why?" is opened. While the ball flies nothing is asked.](docs/diagrams/decision-points.nifdi.svg)

### Three questions, as they are asked

The statements are in [src/graph/queries.ts](src/graph/queries.ts); only the line breaks are new here. The answers below come from the real engine with the real content and a stand-in golfer who played three rounds. [A short script](docs/graph.md#9-ask-it-yourself) gives you the same.

**Which ways are open from here?** A stroke has the price `now`. It is what the stroke costs this player, or `null` while something stands in the way, and Dijkstra leaves out what has no price.

```cypher
MATCH (a:Zone {id: $from})-[r:PLAYS_TO]->(b:Zone), (t:Zone {id: $cup})
WHERE r.now IS NOT NULL
CALL apoc.algo.dijkstra(b, t, 'PLAYS_TO>', 'now') YIELD path, weight
WITH r, b, weight, nodes(path) AS ns, relationships(path) AS rs
RETURN r.club AS club, r.now + weight AS expected,
       [b.id] + [n IN tail(ns) | n.id] AS zones, [x IN rs | x.club] AS clubs,
       r.risk + reduce(s = 0.0, x IN rs | s + x.risk) AS risk,
       EXISTS { (:Shot)-[:TO]->(b) } AS been
ORDER BY expected
```

In that first round a band of pronghorn stood on the fairway in the Lamar Valley. Asked from the white tee:

| | Best way | Strokes expected |
|---|---|---|
| With the pronghorn gone | Driver, 8-iron, putts | 3.97 |
| With them there | 4-hybrid, 5-iron, putts | 4.17 |

The tee has eight first strokes, and the pronghorn leave two of them. Going round costs a fifth of a stroke, and the map says who is in the way.

**Why have the bison moved?** From the newest thing that happened to the herd, back along the causes, as far as they go:

```cypher
MATCH (x:Herd {id: $id})<-[:ABOUT]-(e:Event)
WITH e ORDER BY e.seq DESC, e.id DESC LIMIT 1
MATCH p = (e)-[:CAUSED_BY*0..12]->(root) WHERE NOT EXISTS { (root)-[:CAUSED_BY]->() }
RETURN [n IN nodes(p) | {label: labels(n)[0], p: properties(n)}] AS chain,
       [r IN relationships(p) | properties(r)] AS rels
ORDER BY length(p) DESC LIMIT 1
```

The answer has three steps: *the Hayden bison left Midway Geyser Basin for Hayden Valley*, because *your ball stopped within 25 yards of the bison*, because of *your driver on Prismatic*. The picture shows another such answer, from a test round, with the sentences beside the nodes.

![One answer to "Why?". The player reads: the Hayden bison left Hayden Valley for Midway Geyser Basin, because your ball stopped within twenty-five yards of the bison, because of your 7-iron on Slow Water on Tuesday. Beside it the same three steps as nodes in the graph: two events and a shot, joined by CAUSED_BY.](docs/diagrams/why.nifdi.svg)

**What should I look for next?** Everything one link away from what you have found, and how each of your finds leads there:

```cypher
MATCH (p:Player {id: 'me'})-[f:FOUND]->(k:Feature)-[l]-(u:Feature)
WHERE NOT EXISTS { (p)-[:FOUND]->(u) }
WITH u, l, k, f ORDER BY f.seq DESC, type(l)
RETURN u.id AS id, count(l) AS leads,
       collect({from: k.id, type: type(l), out: startNode(l) = k}) AS via
ORDER BY leads DESC, id
```

The grizzly came first, with four leads: it hunts the cutthroat trout, the elk and the bison, and it eats the seeds of the whitebark pine. The player reads "Something hunts the cutthroat trout" and has to find out what.

To ask in the game, press <kbd>&#96;</kbd> and type. It takes no parameters, so put a value such as `'hayden-bison'` in place of `$id`. It only reads.

### What is stored

![What the graph holds. The park's part: holes, zones, clubs, grounds, herds, journal entries and reasons. The player's part: player, rounds, cards, shots, events and eruptions. Shots lead from zone to zone, events are about herds and caused by shots, and the player has found journal entries.](docs/diagrams/graph-model.nifdi.svg)

The park's part is made when a hole is made: its ground is cut into pieces, and each club that suits the ground is tried 72 times from each piece with the flight model of the game. That gives about 1,400 pieces of ground and 7,500 strokes for the nine holes. Written by hand are the 87 entries of the journal, 112 links between them, each with its source, and the ranges of the herds. The player's part grows by about 1 KB for a stroke and is kept to 1,000 strokes, some 30 rounds; older ones are folded into averages.

### What the graph is not for

- **Nothing that happens in a frame.** Ball flight, collision, drawing, input and animation never ask it.
- **Geometry.** Which piece of ground the ball lies on, how far it is and what the wind does to it is plain arithmetic.
- **Anything the game cannot do without.** The engine is a download of just under 5 MB that comes last. Until it is there, or if it never comes, the game plays on, and tells the graph afterwards what happened.
- **Speed.** Plain JavaScript answers the same questions 35 to 250 times faster, except the search for a way, and SQLite reads as fast or faster. The graph earns its place where the answer is a path, and because the lines, the "Why?", the clues and the recap all read one history.

That comparison, with queries and timings, is in [embedded graph databases in games](docs/research/embedded-graph-databases-in-games.md). It also names uses that were looked at and left out. [Relate in the browser](docs/research/relate-capabilities.md) has what was measured about the engine itself, and [docs/graph.md](docs/graph.md) the whole of it: model, questions, costs, storage and how to add content.

## How the land is made

![From public data to a playable hole, in four steps shown on the ground at Midway Geyser Basin: fetch survey data and photographs, derive trees and kinds of ground, bake the hole designed by hand into the land, draw its map. The finished files and the park's content, written by hand, become a graph that is checked on every change.](docs/diagrams/land.nifdi.svg)

| Source | Used for | Detail |
|---|---|---|
| [USGS 3D Elevation Program](https://www.usgs.gov/3d-elevation-program), lidar of 2020 | Ground, trees, canopy | 1 m heights for the hole, and every tree from the point cloud |
| USDA National Agriculture Imagery Program | The photograph on the ground | Trees and their shadows are taken out, so that none stands on a picture of itself |
| [Copernicus](https://dataspace.copernicus.eu) Sentinel-2 | The country around, to 16 km | Summer pictures of 2022 to 2025 |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) | Rivers, pools, boardwalks, roads, buildings | Moved onto the bed or the edge that the lidar shows |

Four steps make a hole, in Python: `fetch.py` gets the data, `derive.py` sorts it into ground, trees, water and cover, `bake.py` lays the designed hole into it and works out sun, shadow and open sky for its date and hour, and `hole.py` draws its map. The design is one JSON file with tees, landing spots, green and bunkers. The result is a folder of 4 to 7 MB under `public/holes`.

The ball rolls on the same heights that you see. A tree that stops it is a tree in the picture. The survey gives a tree its place, height and crown, but not its species: that is chance, and the game does not pretend otherwise. [docs/holes.md](docs/holes.md) shows every field of a design file, and [CONTRIBUTING.md](CONTRIBUTING.md#add-a-hole) the steps from a place to a hole.

## How the maps are made

The style was measured, not guessed. [Patterson's cartography](docs/research/patterson-cartography.md) describes how the park maps of the National Park Service are made, with colours, light and type read from the published sheets. The game's maps are drawn anew from that:

- **The painted park map** has relief from the elevation survey, natural colours of the land cover, a light veil outside the park, and lakes with darker margins.
- **The survey sheet** is the same relief in pencil hachures, with engraved water lines.
- **The maps of the holes** read the finished hole, so turf, pools and trees are those of the course. Contours are a metre apart. The light falls from the upper left of the screen whichever way the hole runs.

No picture contains lettering. Names, roads and distances are data, drawn at the size of the screen, so they stay sharp when you zoom. The park service's arrowhead, typefaces and page design are not used. See [docs/maps.md](docs/maps.md).

## Architecture

The game is TypeScript with two libraries at run time, three.js and Relate. Everything runs in the page.

![How the game is built. Files on a web host are only read. In the page, the game stands in the middle: input, screens, the ground, the ball's flight, the picture and the sound are connected to it. It keeps simple records in localStorage. For the graph it asks Relate, which runs in a worker and keeps the save in OPFS, with a spare copy in IndexedDB.](docs/diagrams/architecture.nifdi.svg)

| Part | Where to start |
|---|---|
| Start and loop | [src/main.ts](src/main.ts) starts the page. [src/game/game.ts](src/game/game.ts) runs the round and [src/game/state.ts](src/game/state.ts) holds it as plain JSON |
| Swing and input | [src/game/input.ts](src/game/input.ts) reads thumb, mouse and keys, and [src/game/swing.ts](src/game/swing.ts) judges the stroke |
| Ball | [src/physics/index.ts](src/physics/index.ts) begins with how to use it. Flight, bounce, roll, putting, lies and the local rules, without three.js and without the page |
| Ground | [src/course/heightfield.ts](src/course/heightfield.ts), one field of heights for the picture and for the ball |
| Picture | [src/render/world.ts](src/render/world.ts). Terrain, sky, water, steam, geysers, forest, grass, animals and golfers each have a file beside it. [src/render/quality.ts](src/render/quality.ts) sets the three levels |
| Graph | [src/graph/types.ts](src/graph/types.ts) is the contract with the game. [src/graph/park.ts](src/graph/park.ts) decides what to ask and when to write, and [src/graph/queries.ts](src/graph/queries.ts) holds the statements |
| Screens and maps | [src/ui/app.ts](src/ui/app.ts) and [src/ui/map](src/ui/map) |
| Sound | [src/audio/sound.ts](src/audio/sound.ts). The place comes from field recordings, the ball and the club are made in code |

Models are built by script in Blender. Every chance, from wind to eruptions to where a herd stands, comes from the seed of the round, which is why an Expedition is the same for everybody.

The diagrams on this page are made with [nifdi](https://nifdi.app/). Each file is a picture and its own source: open it in the editor there, or let an agent edit it with `npx -y @nifdi/mcp`. [docs/diagrams](docs/diagrams/README.md) says how, and has a seventh about where the save lives.

### Folders

| Folder | What is in it |
|---|---|
| `src/` | The game, one folder to a part |
| `content/` | `content/park.json`: the journal, the herds and the roads, written by hand |
| `public/` | What the pipelines made, and what the game loads: holes, maps, models, textures, sound, graph |
| `tools/` | Pipelines for land, maps, models, sound and graph, and the checks of the build |
| `tests/`, `e2e/` | Tests in Node.js with the real holes and the real graph engine, and tests that play the built game in Chromium |
| `docs/` | [A guide to every document](docs/README.md), the research, the diagrams and the decision records |

## Build and test

| Command | What it does |
|---|---|
| `npm run dev` | Serves the game while you work on it |
| `npm run build` | Checks the types, builds the site into `dist/`, and refuses one that is not complete |
| `npm run preview` | Serves `dist/` |
| `npm run preview:vercel` | Serves `dist/` with the caching, the headers and the 404s of the public site |
| `npm run build:packed` | A build in `dist-packed/` for hosts that serve only web formats, with land and models packed as JSON |
| `npm test` | All unit tests. They take a few minutes; `npx vitest run tests/physics.test.ts` runs one file |
| `npm run test:watch` | The same, again after every change |
| `npm run typecheck` | Types only |
| `npm run format`, `npm run format:check` | Prettier, writing or only looking |
| `npm run graph:build` | Makes the graph's content from the holes and `content/park.json` |
| `npm run graph:validate` | Plays every hole on the graph with each closure and checks journal and sources |
| `npm run e2e` | Plays the built game in Chromium. Get the browser once with `npx playwright install --only-shell chromium` |
| `node tools/shots.mjs` | Takes the pictures on this page again, from a build. `--only=hero` takes one |

The two `graph:` commands need Node.js 22.18 or later. [CI](.github/workflows/ci.yml) runs format, types, unit tests, `graph:validate` and a build on every pull request, and plays the built game at the size of a phone and of a desktop.

The results of the pipelines are in the repository. You need Python and Blender only to change a hole, a map, a model or a sound: see [Pipelines](CONTRIBUTING.md#pipelines).

## Put it on the web

`npm run build` writes static files with relative addresses, about 98 MB for all nine holes. Any web server will do. The repository is set up for [Vercel](https://vercel.com):

1. Import the repository at [vercel.com/new](https://vercel.com/new). [vercel.json](vercel.json) has the build command, the folder, the caching and the security headers, so leave the form as it is. No environment variables are needed.
2. From then on each push to `main` becomes the public site, and every other branch gets a preview of its own.
3. Go through the list [after the first deployment](docs/deploy.md#after-the-first-deployment).

![From the repository to the player. A push is checked on GitHub and built on Vercel. Files with a mark of their contents in the name are kept by the browser for a year, the page itself is asked about on every visit. The browser loads the page, the hole, the title, then golfer and animals, and last the graph.](docs/diagrams/delivery.nifdi.svg)

A visitor with an empty cache fetches 27 to 34 MB for one hole and 64 to 71 MB for nine; the next visit costs less than a kilobyte. Vercel's free plan has 100 GB a month and is for personal, non-commercial use. That is enough for about 1,400 people who play all nine holes, or 2,900 who play one. [docs/deploy.md](docs/deploy.md) has the measurements, domains, rolling back, and what the free plan does when it runs out.

The game has not been deployed yet. It does not start without a network.

## Why it is built this way

[docs/adr](docs/adr/README.md) holds the decision records: what was chosen, why, what it costs, and which files and tests bear it out. They are Markdown notes that link to each other, and at the same time a graph that the [Relate CLI](https://github.com/relatedb/relate) can query. For instance, which decisions govern a file:

```sh
relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  --param 'file="src/graph/engine.ts"' \
  'MATCH (a:ADR) WHERE $file IN a.governs RETURN a.name, a.title ORDER BY a.name'
```

## Contributing

Faults, ideas and corrections are welcome. A wrong statement about the park counts as a fault. [CONTRIBUTING.md](CONTRIBUTING.md) has the way from the first command to the pull request, and [AGENTS.md](AGENTS.md) the rules of the code. For a weakness in security, use the way described in [SECURITY.md](SECURITY.md) and not a public issue.

## Credits

The human history of the Yellowstone region goes back more than 11,000 years. Today [27 associated Tribes](https://www.nps.gov/yell/learn/historyculture/associatedtribes.htm) have ancestral and modern connections to the park.

| Material | From | Terms |
|---|---|---|
| Elevation and lidar | U.S. Geological Survey, 3D Elevation Program | Public domain |
| Aerial photographs | USDA National Agriculture Imagery Program | Public domain |
| Satellite pictures | Contains modified Copernicus Sentinel data 2022 to 2025 | Copernicus terms |
| Water, paths, buildings | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) | ODbL |
| Lines of the park map, sounds of animals and geysers | National Park Service | Public domain |
| Places of some geysers | Contains information from [GeyserTimes](https://geysertimes.org) | ODbL |
| Swing of the golfers | CMU Graphics Lab Motion Capture Database, mocap.cs.cmu.edu, created with funding from NSF EIA-0196217 | Free to use |
| Textures and parts of models | Poly Haven, ambientCG, MakeHuman | CC0 |
| Graph engine | [Relate](https://github.com/relatedb/relate), Neo4j Labs | Apache 2.0 |
| Drawing | [three.js](https://threejs.org) | MIT |

The full list with links is under **Credits** in the game, in [docs/assets.md](docs/assets.md) and in [public/licenses.txt](public/licenses.txt). The maps follow Tom Patterson's published work. He has no part in this game.

## Licence

The original game code is licensed under [Apache 2.0](LICENSE). Third-party code, typefaces, pictures, sounds and geographic data keep their own terms: OpenStreetMap data, for one, is under the Open Database License. The files named above list them all.
