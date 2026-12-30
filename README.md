<!--
  For whoever keeps this page.
  Pictures: docs/screenshots/, taken by `node tools/shots.mjs`, one entry there to a file.
  When a hole is added, look at: the line under the title, "The holes" (a row; par and yards come from public/holes/index.json),
  "How the game uses Relate" (counts of strokes and entries), "Put it on the web" (traffic), and docs/holes.md.
-->

<p align="center">
  <img src="docs/screenshots/hero.webp" alt="A golfer on the tee of hole 7 watches the ball fly toward the Lower Falls, with the green far below in the Grand Canyon of the Yellowstone" width="100%">
</p>

<h1 align="center">Grand Loop</h1>

<p align="center">
  <strong>Golf on the real ground of Yellowstone, in the browser.</strong><br>
  Eighteen holes along the Grand Loop Road, on land measured by lidar, for a phone or a desktop.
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

You tee off near Old Faithful, play across the Firehole River to Grand Prismatic Spring, over the Grand Canyon of the Yellowstone, along the lake and under Tower Fall, and finish with Old Faithful itself behind the last flag. The ground is the public elevation survey of the park, with a height for every metre. Every tree stands where the lidar found it. Geysers keep the intervals that the park publishes. Bison have the right of way.

Under it runs [Relate](https://github.com/relatedb/relate), an embedded graph database, on the player's own device. It remembers your shots and ties them to the park. That is how the caddie knows your 8-iron, how the map finds a way round a herd on the fairway, and how the game can tell you why the bison stand somewhere else this time.

There is no account and no key, no advertising and no server behind it. Your rounds, your shots and your journal stay on your device. The public site counts its visits, without a cookie and through its own host only: [what is counted](docs/deploy.md#counting-visits). A copy you build or host yourself counts nothing.

## Highlights

### The land is the park

![Grand Prismatic Spring from above, blue and green with a yellow and orange rim. Behind it a ball is on its way to the green, which lies on white ground, with the Firehole River and wooded hills beyond](docs/screenshots/prismatic-approach.webp)

Each hole is a square of 1,024 metres, surveyed from the air to one metre, with aerial photographs over it. Around it the country goes on in coarser steps to 65 km, so the mountains on the skyline are the ones you would see. There are 23,000 trees on this square at Midway and 56 on the one in the Lamar Valley, each at its own place, height and width, and the ball can hit any of them.

Every hole has one date and one hour. The sun stands where it really stands then, and the shadow of every ridge and tree has been worked out for it. Water, steam, cloud and grass are drawn by the game's own shaders.

### Geysers keep their own time

![A golfer putts on the green of hole 1 while the white column of Beehive Geyser stands high behind the flag, and other vents steam along the hill](docs/screenshots/firehole-putt.webp)

Old Faithful runs about every 90 minutes and Grand about every six and a half hours, as the park says. Beehive follows its Indicator, the small vent beside it, some minutes later. Steamboat goes up on about one visit in six hundred. Three things are arranged. A geyser that the park predicts is due within half an hour of your arrival, Riverside plays while you are at hole 17, and Old Faithful goes up while you are at the last. You may always wait for it, because waiting moves the clock and not the score. A ball that flies into the column is thrown about. The strip at the top says what is coming:

![On the fairway of hole 1 a strip says "Beehive's Indicator is running. Beehive follows a few minutes later", with a link to wait for it, while a vent steams behind the flag](docs/screenshots/geyser-forecast.webp)

### Wildlife has the right of way

![Bison and their orange calves graze in long grass in the Lamar Valley, with wooded slopes behind](docs/screenshots/bison-calf.webp)

<table>
  <tr>
    <td width="50%" align="center"><img src="docs/screenshots/bison-ruling.webp" alt="A notice after a shot in the Lamar Valley: &quot;Among the animals. One penalty stroke. Nobody goes in after it: you drop well clear of them.&quot; The herd stands across the meadow in front of the golfer"><br>A ball among the animals</td>
    <td width="50%" align="center"><img src="docs/screenshots/scalded.webp" alt="A notice at Grand Prismatic Spring: &quot;Scalded. Thermal ground is out of play.&quot; It costs a penalty stroke and a drop on safe ground, this side of the boardwalk"><br>A ball on hot ground</td>
  </tr>
</table>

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

<table>
  <tr>
    <td width="50%" align="center"><img src="docs/screenshots/map-survey.webp" alt="The park map before the first round: grey pencil relief on cream paper, the roads, and eighteen yellow numbers along them"><br>Pencil and paper, until you have been there</td>
    <td width="50%" align="center"><img src="docs/screenshots/map-park.webp" alt="The same map after two rounds: green, blue and brown have soaked in round the holes and the finds, and the rest is still pencil"><br>Colour, along the road you have played</td>
  </tr>
</table>

The park map follows the work of Tom Patterson for the National Park Service: quiet relief, cool shadows, one blue for all water, and type without outlines. It begins as a survey sheet drawn in about a million pencil strokes. Colour soaks in around the holes you have played and the things you have found.

![The map of hole 8 beside the Yellowstone River, with a circle round the bison, four lines of play, and one of them struck out: "The Hayden bison are too close to it"](docs/screenshots/map-hole.webp)

Each hole has a yardage map of its own, made from the same ground and the same trees. It shows up to four lines of play from the ball: safe, sensible, bold, and one you have never tried. Tap the map to aim.

### A caddie with a memory

<table>
  <tr>
    <td width="50%" align="center"><img src="docs/screenshots/caddie-remembers.webp" alt="The tee of hole 3 at Norris, 174 yards from the flag. The caddie says: &quot;7-iron. 174 yards to the flag. Your last five from here flew 167&quot;"><br>The caddie quotes your own shots</td>
    <td width="50%" align="center"><img src="docs/screenshots/why.webp" alt="A panel, &quot;Why this club&quot;, lists the five shots with the 7-iron on this hole: the day, the length and where each came to rest"><br>Ask why, and it names them</td>
  </tr>
</table>

The caddie looks at what you did from here, from ground like this, with this club. With fewer than three shots to go by it says nothing about them.

### A journal that leads you on

<table>
  <tr>
    <td width="50%" align="center"><img src="docs/screenshots/journal.webp" alt="The journal at Grand Prismatic Spring: the finds on the left, and on the right what the spring leads to, from the Firehole River to the microbes that colour it, each with a line that says why"><br>One find points at the next</td>
    <td width="50%" align="center"><img src="docs/screenshots/recap.webp" alt="The card after a round of 72, one over par. Beside it: it turned on the sand wedge on Tower Fall, a 3-wood moved the Riverside bison, and Beehive led to its Indicator"><br>After the last hole: what decided the round</td>
  </tr>
</table>

What you pass near is written into a field journal: geysers, animals, plants, buildings, and the life that colours the hot water. Each entry gives its source, most often a page of the park. What you have not found shows as a clue: "Something hunts the cutthroat trout. Stay a hundred yards away." Beside an odd fact there is a small "Why?", and it answers back to the first cause.

## Quick start

You need [Node.js](https://nodejs.org) 22.18 or later and a browser with WebGL 2. Everything else is in the repository.

```sh
git clone https://github.com/johnymontana/yellowstone-golf.git
cd yellowstone-golf
npm ci
npm run dev
```

Open the address it prints. To play on a phone in the same network, run `npm run dev -- --host` and open the network address on the phone.

The game chooses a quality for the device: low, medium or high. You can choose another under **Settings**, **Picture**, and it is used from the next start on. Without WebAssembly you can still play; then the caddie has no memory and the journal stays empty.

**What has not been tried yet:** the game has been played in Chromium, at the sizes of a phone and of a desktop. Nobody has tried it on a real phone, in Safari or in Firefox so far. Reports are [welcome](https://github.com/johnymontana/yellowstone-golf/issues).

## How to play

### The swing

1. **Aim.** Drag the scene sideways, or open the map and tap the spot. On the easier levels a chalk line shows the flight, and the ring at its end is where two shots in three come down.
2. **Pull back** in the lower part of the screen, with a thumb or with the mouse. The longer the pull, the fuller the swing, and the same pull is worth the same from wherever you begin. A gauge like the scale bar of a map says what each length is worth. A full pull is the club's distance; a little past it the driver goes farther and is harder to hold.
3. **Flick up** through the ring where you began. The club comes down with your thumb. A straight flick starts the ball straight, a crooked one curves it. A thumb that slows into the ring hits the ground first, one that snatches from the top hits the ball thin, and one that crosses far beside the ring finds the toe or the heel. The game learns the rhythm that is usual for you.

**Your swing**, a button after each stroke, opens a card with the way of your thumb, the path, the face, the strike, and what the ball made of it. In a bunker the shot sheet lets you choose how far behind the ball the club goes in.

A putt is the same movement without the rhythm: the pull sets the distance, the flick the line. A new player is offered hole 1 from the red tees. Two other ways to swing are in **Settings**:

![A backswing on the tee of hole 5, with a meter across the picture: a scale in yards, a needle on its way up and a mark at 317 yards](docs/screenshots/three-taps.webp)

| Way | What you do |
|---|---|
| Pull and flick | One movement, as above |
| Three taps | Start, power, strike. The meter has three speeds |
| One tap | An ordinary swing at the distance you are told. No timing at all |

### On a phone

<table>
  <tr>
    <td width="33%" align="center"><img src="docs/screenshots/phone-title.webp" alt="The title on a phone: a view of Midway Geyser Basin above Grand Loop, One hole and Expedition"><br>Title</td>
    <td width="33%" align="center"><img src="docs/screenshots/phone-lesson.webp" alt="The tee of hole 3 on a phone, 174 yards from the flag, with a line that shows how to pull down and flick up"><br>On the tee</td>
    <td width="33%" align="center"><img src="docs/screenshots/phone-swing.webp" alt="The tee of hole 7 on a phone above the Lower Falls, the pull at 143 yards on the gauge"><br>The pull</td>
  </tr>
  <tr>
    <td width="33%" align="center"><img src="docs/screenshots/phone-map.webp" alt="The map of hole 8 on a phone, with the lines of play listed under it"><br>Map of the hole</td>
    <td width="33%" align="center"><img src="docs/screenshots/phone-journal.webp" alt="The entry for Beehive Geyser on a phone, with three links and its source"><br>Journal</td>
    <td width="33%" align="center"><img src="docs/screenshots/phone-card.webp" alt="The scorecard of eighteen holes on a phone: 76 strokes, par 71"><br>Scorecard</td>
  </tr>
</table>

One thumb is enough. The game also plays with the phone on its side:

![The game on a phone held sideways: the tee of hole 6 high on Mount Washburn, with ridges far below](docs/screenshots/phone-landscape.webp)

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
| <kbd>+</kbd> <kbd>−</kbd> and the arrows | On a map: closer, wider, and move it |
| <kbd>&#96;</kbd> | Look underneath: the live graph |
| <kbd>Esc</kbd> | Back, or the menu |

The mouse does what a thumb does. The menu and Settings show this list too.

### Ways to play

| Mode | What it is |
|---|---|
| **Grand Loop** | All eighteen, the front nine, the back nine, or any holes you pick. Start where you like and go round either way; after each hole the road offers up to three places to go on to |
| **One hole** | Any hole from any tee, in three to five minutes |
| **Expedition** | A new one every day, the same for everybody: three holes joined by road or trail, the herds in the same places, one thing to find, and one condition, such as a cold front, the elk rut or three weeks without rain |

You can stop anywhere. The round is kept, and the title offers to go on with it.

| Difficulty | What helps you | What is up to you |
|---|---|---|
| Casual | Small errors. The whole flight, the exact power, what the lie costs, and the line of a putt | The swing |
| Standard | Fair errors. The flight in still air, a mark for level ground, the distance as it plays, and a grid on the green | The wind, the height and the break |
| Pro | Your start line, the wind and the height. The grid fades | The power, the lie, the pace |
| Sim | The distance and the wind. Walk the green to see its slope | Everything else |

A ball in the grass is a gamble from Standard on: it may come out short, and one flier in three jumps. Under **Settings**, "What you are shown before a stroke" sets every one of these by hand, whatever the level.

**Rules worth knowing.** Water costs a stroke. Boardwalks, roads and buildings are free relief. You may pick up at any time, and at five over par the hole ends by itself, so no hole can trap you. "Wait five minutes" in the menu costs nothing.

### Settings that make it easier to play

- **One tap** takes the timing out of the swing. **What you are shown before a stroke** can be all of it on any level. The meter of **three taps** can run at two slower speeds.
- **Larger controls** makes buttons and type bigger and the pull longer.
- **Reduce motion** shows cuts and still views in place of camera moves. It follows the setting of your system until you change it.
- **Left-handed** turns the golfer and the gauge round.
- Yards and feet, or metres. The volume of the sound. A golfer in navy or in red.
- **Your record** saves everything you did to a file, reads it back, or forgets it.

### Without a network

A hole you have played opens again without a network, with the caddie, the journal and the park map. **Settings**, "Without a network", fetches all the others, 110 to 125 MB depending on the quality, and takes them off the device again. Without a network the lists show which holes are there.

The game can be installed, so that it opens from the home screen or the dock in a window of its own. Where the browser allows it, the button is in the same place; on an iPhone or iPad use Share, Add to Home Screen. There the installed game keeps a record of its own, so save a copy first and load it there.

This works in the built game, not under `npm run dev`. [docs/deploy.md](docs/deploy.md#without-a-network) says what it does to a release and to the traffic.

## The holes

Par 71, and 7,168 yards from the gold tees. The last column is the date and the hour of the light.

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
| 9 | Home Water | West Thumb Geyser Basin | 3 | 202 | 174 | 141 | 121 | 5 September, 18:15 |
| 10 | Lake Butte | Yellowstone Lake | 4 | 566 | 553 | 535 | 392 | 20 October, 16:45 |
| 11 | Artist's Rim | Grand Canyon of the Yellowstone | 4 | 430 | 420 | 411 | 401 | 10 June, 10:15 |
| 12 | Tower Fall | Tower Creek | 3 | 135 | 126 | 122 | 103 | 10 July, 12:30 |
| 13 | The Narrows | Yellowstone River at Calcite Springs | 4 | 433 | 428 | 423 | 408 | 5 June, 15:15 |
| 14 | The Thunderer | Soda Butte Creek | 5 | 544 | 512 | 463 | 425 | 28 September, 17:50 |
| 15 | Golden Gate | Golden Gate Canyon and Swan Lake Flat | 5 | 544 | 534 | 522 | 492 | 22 September, 10:30 |
| 16 | Fairy Falls | Fairy Falls, below the Madison Plateau | 3 | 189 | 163 | 129 | 113 | 2 July, 8:35 |
| 17 | Morning Glory | Riverside Geyser and Morning Glory Pool | 4 | 395 | 374 | 354 | 335 | 14 August, 17:45 |
| 18 | Old Faithful | Observation Point to the Firehole | 4 | 468 | 425 | 393 | 364 | 15 September, 8:45 |

| 1 Firehole | 2 Prismatic |
|---|---|
| ![Hole 1: the green across the blue Firehole River, with Old Faithful in eruption behind it and the tall wooden Old Faithful Inn on the right](docs/screenshots/firehole-river.webp) | ![Hole 2: a drive from the tee on the bluff beside a wooden sign. Below lie the river, the fairway on white ground, and Grand Prismatic Spring with its orange rim](docs/screenshots/prismatic-tee.webp) |
| Keep right in the meadow with Old Faithful behind the flag, or follow the river's two bends for a shorter second. When Beehive goes up, its steam drifts across the straight line. | From the bluff, 66 m down over the Firehole to turf on white sinter. Long of the green lies Grand Prismatic Spring. The red tees are across the river already. |
| **3 Porcelain** | **4 Liberty Cap** |
| ![Hole 3: the tee above Porcelain Basin, with a wooden sign, steam vents and a boardwalk on the way to the green](docs/screenshots/porcelain-tee.webp) | ![Hole 4: a putt on the green beside Liberty Cap, a cone of travertine, with the white and yellow terraces of Mammoth behind](docs/screenshots/liberty-cap-green.webp) |
| Carry the milk-blue pools to the flag, or land short and left and chip. | The meadow across the road, or straight over a roof and a bunker to a green on travertine beside Liberty Cap. |
| **5 Braids** | **6 Lookout** |
| ![Hole 5: on the tee in the Lamar Valley beside a wooden sign, with the river on the right and mountains on both sides](docs/screenshots/braids-tee.webp) | ![Hole 6: the second shot from the crest of Mount Washburn, the ball in the air above a green on a narrow ridge, and blue country to the horizon](docs/screenshots/lookout-ridge.webp) |
| The river has to be crossed once: from the tee, with the second, or with the third. | From the fire lookout to the next knob on the ridge, or over open air to the crest. |
| **7 Red Rock** | **8 Slow Water** |
| ![Hole 7: a putt on the terrace in the canyon, with the Lower Falls behind](docs/screenshots/red-rock-green.webp) | ![Hole 8: the low sun on the Yellowstone River in Hayden Valley, with the green on its bank](docs/screenshots/slow-water-evening.webp) |
| 71 m down from Lookout Point to a terrace on the canyon wall, with the Lower Falls behind the flag. The sand on the right holds a careful shot. | Two crossings of the Yellowstone. The line over the cape gives a chance at the green in two. |
| **9 Home Water** | **10 Lake Butte** |
| ![Hole 9: the ball in the air over a blue-green pool at West Thumb, with the green at the edge of Yellowstone Lake](docs/screenshots/home-water-pools.webp) | ![Hole 10: a drive high over the plain, with the fairway split by a ridge of sand, burnt trees around it, and a path of gold light on Yellowstone Lake](docs/screenshots/lake-butte-shore.webp) |
| Between Abyss Pool and Black Pool to a headland in the lake, or to the turf short and left. | From the butte, 150 m down to a plain beside the lake. A ridge of dune sand splits the fairway: along the bluff the next iron is shorter, on the wide side the water is farther away. |
| **11 Artist's Rim** | **12 Tower Fall** |
| ![Hole 11: on the tee at the edge of the canyon, with the brink of the Lower Falls and the wall of yellow and red rock ahead](docs/screenshots/artists-rim-canyon.webp) | ![Hole 12: the tee on its wooden deck, the green far below in a bend of the creek, and Tower Fall between dark needles of rock behind it](docs/screenshots/tower-fall-tee.webp) |
| Over a bay of the canyon to a meadow on its edge, then a wedge over sand to a green on the brink. Right and long belong to the canyon. | A wedge, 40 m down to a shelf in the bend of Tower Creek. The bank on the left feeds a ball back to the turf; the creek gives nothing back. |
| **13 The Narrows** | **14 The Thunderer** |
| ![Hole 13: the tee on the canyon rim. Far below, the blue-green Yellowstone bends round the white slope of Calcite Springs, and the fairway and the green lie on its banks](docs/screenshots/narrows-rim.webp) | ![Hole 14: the tee beside a wooden sign, golden aspens across the valley, and the banded cliffs of The Thunderer with new snow](docs/screenshots/thunderer-tee.webp) |
| From the rim, 130 m down to a long meadow on the bank of the Yellowstone. Stop short on it and the river is a long carry; go far up it and the flag is close, but so is the bank. | A dry channel of dark sand crosses in front of the green. Carry it with the second, or lay up in its bend, under a wall that stands a kilometre above you. |
| **15 Golden Gate** | **16 Fairy Falls** |
| ![Hole 15: the road on its concrete viaduct along the cliff of the Golden Gate, with Glen Creek in the shadow below](docs/screenshots/golden-gate-viaduct.webp) | ![Hole 16: a putt on the green under Fairy Falls, a thin white fall down the middle of a high wall of rock](docs/screenshots/fairy-falls-green.webp) |
| Up the canyon beside the road on its viaduct, past Rustic Falls, to a shelf in the gap of pale rock, and out onto the high plain. | All carry, over a wet meadow to a terrace under a waterfall 60 m high. The low tongue in front is the safe part. |
| **17 Morning Glory** | **18 Old Faithful** |
| ![Hole 17: on the tee beside a wooden sign, with Riverside Geyser throwing its arch of water and steam over the Firehole River](docs/screenshots/riverside-tee.webp) | ![Hole 18: a putt on the last green while Old Faithful stands at full height behind it, with the Old Faithful Inn to the right of the flag](docs/screenshots/old-faithful-last.webp) |
| Riverside Geyser leans over the Firehole beside the line. A full drive past it cuts the bend of the river; the shorter way goes over to the old loop road and back. | The last tee shot falls from Observation Point toward Old Faithful, which goes up behind the flag, with the Inn to its right. |

Only turf, tees, greens and bunkers are added to the ground. Nothing is built on Obsidian Cliff or at Mud Volcano, and [the record](docs/adr/ADR/0009.md) says why. [docs/holes.md](docs/holes.md) has the design notes and shows how to make a hole.

## How the game uses Relate

A round of golf is linked, and so is the park. A stroke follows the stroke before it, from one piece of ground to another, with a club you have used there before. Water links geysers, and a small vent announces a large one. A herd stands in a valley because of what grows there, or because of a ball you hit on Tuesday. Those links are the interesting part, and following them is what a graph database does.

[Relate](https://github.com/relatedb/relate) is one: a property graph with Cypher, made by Neo4j Labs, here compiled to WebAssembly. It runs in a worker of the page, on the player's device, with its store on the device's disk. There is no server to ask.

![The graph round Beehive Geyser as dots and arrows: its Indicator, Old Faithful, the player and the rounds. Beside it a Cypher query for the links between geysers, and its answer as a table](docs/screenshots/look-underneath.webp)

*"Look underneath", or the <kbd>&#96;</kbd> key, shows the live graph around whatever you are looking at, and takes Cypher.*

### What it does for the player

| In the game | In the graph | Engine time |
|---|---|---|
| **Lines of play.** The map shows the good ways to the hole. One closes when a herd stands in the way, and the next best takes its place | Pieces of ground joined by strokes, each with a cost. A closed stroke loses its cost, and Dijkstra finds this player's best way through the rest. | 0.9 ms, and 5.5 ms to open and close strokes |
| **"Why?"** Why did the bison leave, why is this line closed, why does Old Faithful run every hour and a half | One walk of unknown length along `CAUSED_BY`, or along `BECAUSE` through what the park says | 1.4 ms |
| **The journal.** What you found points at what you have not | The unknown neighbours of known things, with the kind of link as the clue | 3.1 ms |
| **The caddie.** What you did from here before | From the ball's piece of ground to its neighbours, to the strokes played there, to the clubs | 1.6 ms |
| **Geysers that announce each other** | A vent, the vent it announces, and when each last ran | 0.6 ms |
| **Herds that remember** | Stroke, disturbance and move are written with their causes in one step. The next round begins from there | 1.1 and 3.3 ms |
| **The end of the round.** Three lines about what happened | Patterns over the chain of strokes and events: a herd that moved on, a stroke that made up for the last one, one thing that led to another | 0.6 to 1.9 ms each |
| **The road.** Which places are next, and how far | Shortest paths over holes and junctions | 0.9 ms |
| **A check on every change** | From every tee the cup can be reached with any one thing in the way, every entry can be found, every claim has a source | in CI |

A geyser closes strokes in the same way as a herd. It matters at hole 17, where Riverside stands beside the line; on most holes hardly any stroke passes close to one.

Times are medians in Node.js on one shared server with 28 rounds of nine holes in the save, from [docs/graph.md](docs/graph.md), which has every question with its worst case. Questions about a hole take as long with eighteen, because each starts from that hole; the journal and the road take about 1.6 times as long. No phone has been measured. All of this is asked while nothing moves: on arriving, at the ball, after a stroke, when a panel opens.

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

The rock on both sides of the Golden Gate came first, with four leads: the painter Thomas Moran, Bunsen Peak, Rustic Falls and the viaduct. The player reads "Thomas Moran came here with a paintbox. One side is much older than the other." and has to find out where.

To ask in the game, press <kbd>&#96;</kbd> and type. It takes no parameters, so put a value such as `'hayden-bison'` in place of `$id`. It only reads.

![The view underneath at hole 3: the zones round the green as dots, and a Cypher query that counts which club sent the ball to which zone, with its answer as a table](docs/screenshots/cypher.webp)

### What is stored

![What the graph holds. The park's part: holes, zones, clubs, grounds, herds, journal entries and reasons. The player's part: player, rounds, cards, shots, events and eruptions. Shots lead from zone to zone, events are about herds and caused by shots, and the player has found journal entries.](docs/diagrams/graph-model.nifdi.svg)

The park's part is made when a hole is made: its ground is cut into pieces, and each club that suits the ground is tried 72 times from each piece with the flight model of the game. From a high tee the stroke is flown, not taken from a table. That gives about 2,300 pieces of ground and 12,300 strokes for the eighteen holes. Written by hand are the 126 entries of the journal, 177 links between them, each with its source or the mark that the game made it up, and the ranges of the herds. The player's part grows by about 1 KB for a stroke and is kept to 1,000 strokes, some 14 rounds of eighteen; older ones are folded into averages.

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
| [USGS 3D Elevation Program](https://www.usgs.gov/3d-elevation-program), lidar of 2020 | Ground, trees, canopy | 1 m heights for the hole, and the trees from the point cloud |
| USDA National Agriculture Imagery Program | The photograph on the ground | Trees and their shadows are taken out, so that none stands on a picture of itself |
| [Copernicus](https://dataspace.copernicus.eu) Sentinel-2 | The country around, to 16 km | Summer pictures of 2022 to 2025 |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) | Rivers, pools, boardwalks, roads, buildings | Moved onto the bed or the edge that the lidar shows |

Four steps make a hole, in Python: `fetch.py` gets the data, `derive.py` sorts it into ground, trees, water and cover, `bake.py` lays the designed hole into it and works out sun, shadow and open sky for its date and hour, and `hole.py` draws its map. The design is one JSON file with tees, landing spots, green and bunkers. The result is a folder of 4 to 8 MB under `public/holes`.

The ball rolls on the same heights that you see. A tree that stops it is a tree in the picture. A square keeps up to 24,000 of them; where the lidar found more, as at Norris, those farthest from play are left out. The survey gives a tree its place, height and crown, but not its species: that is chance, and the game does not pretend otherwise. [docs/holes.md](docs/holes.md) shows every field of a design file, and [CONTRIBUTING.md](CONTRIBUTING.md#add-a-hole) the steps from a place to a hole.

## How the maps are made

The style was measured, not guessed. [Patterson's cartography](docs/research/patterson-cartography.md) describes how the park maps of the National Park Service are made, with colours, light and type read from the published sheets. The game's maps are drawn anew from that:

![The park map with all its colour: green relief with cool shadows, blue lakes, purple names for the thermal basins, and eighteen holes along the red road](docs/screenshots/map-painted.webp)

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
| Play without a network | [src/offline/worker.ts](src/offline/worker.ts) answers from the files on the device, [src/offline/keeper.ts](src/offline/keeper.ts) sees that they are there |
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

[CI](.github/workflows/ci.yml) runs format, types, unit tests, `graph:validate` and a build on every pull request, and plays the built game at the size of a phone and of a desktop.

The results of the pipelines are in the repository. You need Python and Blender only to change a hole, a map, a model or a sound: see [Pipelines](CONTRIBUTING.md#pipelines).

## Put it on the web

`npm run build` writes static files with relative addresses, about 162 MB for all eighteen holes. Any web server will do. The repository is set up for [Vercel](https://vercel.com):

1. Import the repository at [vercel.com/new](https://vercel.com/new). [vercel.json](vercel.json) has the build command, the folder, the caching and the security headers, so leave the form as it is. No environment variables are needed.
2. From then on each push to `main` becomes the public site, and every other branch gets a preview of its own.
3. Go through the list [after the first deployment](docs/deploy.md#after-the-first-deployment).

![From the repository to the player. A push is checked on GitHub and built on Vercel. Files with a mark of their contents in the name are kept by the browser for a year, the page itself is asked about on every visit. The browser loads the page, the hole, the title, then golfer and animals, and last the graph.](docs/diagrams/delivery.nifdi.svg)

A visitor with an empty cache fetches 27 to 34 MB for one hole and about 120 MB for all eighteen; the next visit costs less than a kilobyte. Vercel's free plan has 100 GB a month and is for personal, non-commercial use. That is enough for about 800 people who play every hole, or 2,900 who play one. [docs/deploy.md](docs/deploy.md) has the measurements, domains, rolling back, and what the free plan does when it runs out.

The game has not been deployed yet.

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
