# Grand Loop: game design

Eighteen holes along Yellowstone's Grand Loop Road, on the real ground. Third-person golf for phone and desktop, in the browser, with no account and no back end.

**The one idea:** the park is a linked system, and so is a round of golf. Water links geysers, roads link basins, a shot links to the shot before it. The game keeps those links in an embedded graph (Relate, compiled to WebAssembly, running on the player's device) and makes them useful: they decide what the caddie says, which line is open, where the bison stand, and what the map shows next.

> Fiction, stated in the game: golf is not allowed in Yellowstone. Leaving the boardwalk in a thermal area is dangerous and illegal, and so is throwing or hitting anything into a hot spring or a canyon: it does lasting harm. The game is not affiliated with or endorsed by the National Park Service or any Tribe. The course's local rules are the park's real safety rules turned into golf rules.

## 1. Who plays, and how a session feels

- **Phone, one thumb, 3 to 5 minutes:** one hole or the daily Expedition.
- **Desktop, 30 to 40 minutes:** one of the two nines, with the map between holes. All eighteen take twice that, and a round left at any stroke waits for you.
- Quiet, unhurried, precise. The land is the spectacle. The interface gets out of the way, like a park brochure folded in a back pocket.

## 2. Use of the graph, and what each use does for the player

From `research/embedded-graph-databases-in-games.md`. A feature stays only if the answer changes what the player does next, needs two or more hops, and would be missed.

| Mechanic | What the player sees | What the graph does |
|---|---|---|
| **M1 Caddie** | "8-iron. Your last six from the first cut flew 141, a little right." | Finds your own shots from this kind of ground at this place or its neighbours, shrinks small samples toward the club's norm, cites the shots it used. Silent when it has fewer than three. |
| **M2 Lines of play** | One to four lines on the yardage map: safe, sensible, bold, never tried, as many as really differ. A line closes while a geyser erupts across it or a herd stands on it. On about one hole in three a herd is in the way of one when you arrive, and there is always another nearly as good. | Zones and shots are a weighted graph per hole. `apoc.algo.dijkstra` and `shortestPath` over the edges that are open now. |
| **M3 Field journal** | Finding one thing points at the next. The park map is pencil and paper until you have been there; then it fills with colour. | The frontier: undiscovered neighbours of discovered things, with the relation as the clue ("something nearby shares its water"). |
| **M4 Linked geysers** | "Beehive's Indicator is running. Beehive follows a few minutes later." You can wait, or play before the wind and spray. | `INDICATES` and `SHARES_WATER_WITH` edges between vents, each with its published source. |
| **M5 Why?** | A small "Why?" beside an odd fact, where there is something true to say: *The Hayden bison left Hayden Valley for Midway because your ball came close, because of your 7-iron on Tuesday.* Or, with the park's own page as the source: *Old Faithful runs about every hour and a half because a long eruption uses up more water and heat.* | A `CAUSED_BY` path, walked back to the shot, or a `BECAUSE` path through what the park says about itself. |
| **M7 Wildlife that remembers** | The herds stand somewhere else each round, the same for everyone with the same seed. Animals you disturbed are where they fled to for the rest of the round and at the start of the next. | Herds, their grounds and ranges, and what disturbed them, which persists. No herd has a leader or a rank. |
| **M8 Recap** | Three lines and a map after the round: the moment that decided it, a first, and a link nobody planned. | Pattern queries over the round's chain of shots and events. |
| **M6 Validator** | Nothing. | In CI: every hole reachable from every tee with every single closure, every journal entry reachable, every scientific edge sourced. |

The **graph lens** (key `` ` ``, or "Look underneath" in the journal) shows the live graph around whatever you are looking at and lets you type Cypher, read-only. It is a feature for the curious, never required.

**Where the graph is not used:** ball flight, collision, rendering, input, animation. The engine is asked at decision points only (arriving at a hole, reaching the ball, finishing a shot, opening the map). The game starts and is playable before the engine has loaded, and keeps working if it fails.

## 3. Rules of play

Stroke play. Rules of Golf where they fit, and these local rules:

| Rule | Effect | The real rule behind it |
|---|---|---|
| **Thermal ground is out of play.** Ball at rest on sinter, bacterial mat or in a hot pool: one penalty stroke, drop at the nearest safe point no nearer the hole. | "Scalded" | Stay on boardwalks and trails |
| **Give them room.** Ball at rest within 23 m (25 yd) of bison or elk, or 91 m (100 yd) of a bear or wolf: free drop outside the distance, and the herd remembers. A ball that lands *among* them costs a stroke. | "Too close" | NPS distances: 25 yards, 100 yards |
| **Boardwalks, roads, buildings and aiming posts:** free relief, at the nearest ground where a player can stand and swing. | | |
| **Rivers and lakes:** penalty area, one stroke, drop behind the point of entry. | | |
| **An eruption is weather.** You may always wait. Waiting moves the clock, not the score. | | |

Score names as in golf. "Pick up" at par + 5 so no hole can trap a player.

### Time

Every hole has its own fixed light: a real date and hour whose sun direction is computed for that place and baked into the land. A **trail clock** runs for geysers, wind and animals: real seconds count as seconds, and walking to the ball adds the time it would take. "Wait" jumps ahead five minutes, or to where an eruption begins or ends.

## 4. Modes

- **Grand Loop:** all eighteen, the front nine, the back nine, or any holes the player picks. One row of four words, the holes in two columns below it, Out and In, as on a paper card. Starting point and direction are the player's; the road graph decides which holes come next, and says so when the next one is walked. Between holes the camera draws back to the park map and the route is inked in.
- **One hole:** any hole, any tee.
- **Expedition:** a new one each day, the same for everyone (seeded by date): three holes joined by road or trail, the same herds in the same places, and one condition (wind from the south, cold front, elk rut...).
- **Field journal** and **park map:** open at any time.

Tees: gold (long), blue, white, red. Difficulty: Casual, Standard, Pro, Sim. Each sets how much of an error reaches the ball and what is shown before a stroke: the flight, the ring, the power mark, what the lie costs, the slope of the green. The player can set each of these by hand ([ADR 0084](adr/ADR/0084.md); numbers in `research/golf-physics.md`, section 9).

## 5. Controls

One gesture on both devices: **pull back, then flick through the ball.** Three-tap meter and one-tap swing as alternatives. A hand can strike fat, thin, off the toe or off the heel, and a card after each stroke shows why the ball flew as it did. Full mapping in `research/golf-physics.md` 8.5 and 9.2 to 9.5.

| | Phone | Desktop |
|---|---|---|
| Aim | drag on the scene, or tap the map | drag, A/D, arrows; click the map |
| Swing | thumb in the lower part of the screen | drag down and up; Space for the meter |
| Club | arrows beside its name | wheel, Q/E |
| Shot type, shape | button by the club | 1 to 5, Z/X |
| Map, journal, replay | buttons | M, J, R |

## 6. Look

- **Land:** USGS 1 m lidar, NAIP aerial photographs with the trees and their shadows removed, every tree placed and sized from the lidar point cloud, water from OpenStreetMap, sun and sky light baked for the hole's hour. Around the square: 8 m terrain to 2 km, 64 m terrain with Sentinel-2 imagery to 16 km, and 256 m terrain to 65 km, so the skyline is the real one. One near mountain may have a finer survey of its own.
- **The sight of a hole:** what people travel there to see has the first seconds of the hole to itself, a place in the picture at the ball, and stands behind the green at the end. A hole is routed for it, and its hour is chosen for the light on it.
- **Models:** built or finished in Blender (`tools/blender`).
- **Maps:** after Tom Patterson's work for the National Park Service: natural colour, light from the north-west, cool shadows and warm light, flat ground without tone, quiet type. Method in `research/patterson-cartography.md`. The interface takes its manners from the same source: one black band, white type, paper, and one accent.
- **Type:** the open fonts chosen in `research/patterson-cartography.md` 6.1.
- **Sound:** wind, water, geysers and animals from the NPS Yellowstone sound library (public domain); ball and club sounds are synthesised.

## 7. The eighteen holes

See `docs/holes.md` for the table, sources and design notes for each.
