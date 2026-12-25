# Yellowstone sites for the course

Machine-readable twin: `yellowstone-sites.json` (same data, plus profiles, feature lists with position relative to the line, links and facts). Coordinates are WGS84. Elevations are from the USGS 1 m lidar (NAVD88). Researched and fact-checked 23 December 2026: section 9 lists what the check changed.

> A work of fiction. Golf is not permitted in Yellowstone National Park, and leaving the boardwalk or hitting objects into canyons or thermal features is dangerous and illegal. Not affiliated with or endorsed by the National Park Service or any Tribe.

> This file and its twin contain information from [GeyserTimes](https://geysertimes.org) and [OpenStreetMap](https://www.openstreetmap.org/copyright), which is made available here under the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/): positions and logged intervals of geysers, and the lines of roads, paths and water.

## 1. Decision

Nine holes, par 35, 3,545 yd from gold. Clockwise round the Grand Loop, starting at Midway and ending at Old Faithful, 7 miles from the first tee, so the route closes. Three par 3s, four par 4s, two par 5s. No two holes ask the same question.

| # | Hole | Place | Par | Yd | Drop | Plays | Gold tee (m) | Landing (m) | Green (m) |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Midway Bluff | Midway Geyser Basin | 4 | 427 | -66 m | 327 | 44.526149, -110.831596 (2280.8) | - | 44.524814, -110.836143 (2214.5) |
| 2 | Porcelain | Norris Geyser Basin, Porcelain Basin | 3 | 227 | -20 m | 188 | 44.726898, -110.703415 (2302.7) | - | 44.728611, -110.704454 (2282.5) |
| 3 | The Staircase | Mammoth Hot Springs, Lower Terraces | 4 | 468 | -65 m | 370 | 44.970442, -110.707803 (1981.0) | 44.971121, -110.705682 (1949.1) | 44.973134, -110.704429 (1916.3) |
| 4 | The Braids | Lamar Valley | 5 | 605 | +1 m | 563 | 44.880805, -110.227389 (1994.0) | 44.882932, -110.22636 (1994.7) | 44.884531, -110.223249 (1994.9) |
| 5 | The Lookout | Mount Washburn summit | 4 | 437 | -40 m | 352 | 44.797615, -110.433764 (3124.2) | 44.79751, -110.430869 (3109.8) | 44.796601, -110.429134 (3084.6) |
| 6 | Red Rock | Grand Canyon of the Yellowstone, Lower Falls | 3 | 162 | -72 m | 77 | 44.721022, -110.488516 (2372.4) | - | 44.720391, -110.490163 (2300.8) |
| 7 | The Oxbow | Hayden Valley, Yellowstone River | 5 | 586 | -21 m | 516 | 44.651153, -110.464649 (2368.9) | 44.651625, -110.461593 (2350.7) | 44.649991, -110.458783 (2347.8) |
| 8 | The Fishing Cone | West Thumb Geyser Basin, Yellowstone Lake | 3 | 187 | -6 m | 165 | 44.417959, -110.572624 (2367.2) | - | 44.417267, -110.570707 (2360.8) |
| 9 | Old Faithful | Upper Geyser Basin | 4 | 446 | +2 m | 413 | 44.463994, -110.834763 (2233.3) | 44.46247, -110.833007 (2234.1) | 44.461621, -110.830961 (2235.8) |

`plays = (yards + drop_yd) / (1 + 0.0000116 * elev_ft)`. The altitude term is the Titleist rule (see `golf-physics.md`). The 1:1 drop rule overstates big drops for wedges. Use the physics engine for real numbers.

**Alternates:** The Narrows (Calcite Springs and The Narrows, near Tower Fall), par 3, 261 yd; The Golden Gate (Golden Gate Canyon, Rustic Falls), par 3, 187 yd; White Dome (Lower Geyser Basin, Firehole Lake Drive), par 4, 462 yd. **Practice ground and lore:** Cascade Meadows. **Secret hole idea:** Shoshone, which has no road.

**Do not build on Obsidian Cliff or Mud Volcano.** The first is a quarry used for over 11,000 years and a National Historic Landmark. The second holds Dragon's Mouth, central to a Kiowa origin tradition and to Crow stories ([handbook](https://www.npshistory.com/publications/yell/handbook/2026.pdf)).

### Tees

| Hole | Gold | Blue | White | Red |
|---|---|---|---|---|
| Midway Bluff | 427 yd, 44.526149, -110.831596, 4.9% | 393 yd, 44.526212, -110.832061, 4.6% | 267 yd, 44.525422, -110.833196, 7.9% (beside the road; 8% pad, level it) | - |
| Porcelain | 227 yd, 44.726898, -110.703415, 6.5% | 207 yd, 44.727069, -110.703439, 14.7% (15% ground: build a deck) | 190 yd, 44.727195, -110.703514, 16.9% (17% bare ground between two walkways, 6 m clear: build a deck) | 136 yd, 44.727557, -110.703942, 0.9% (on the basin floor, 20 m from a spring: build a deck) |
| The Staircase | 468 yd, 44.970442, -110.707803, 1.4% | 452 yd, 44.970478, -110.707625, 2.9% | 412 yd, 44.970512, -110.707118, 3.4% | 361 yd, 44.970673, -110.706559, 4.7% |
| The Braids | 605 yd, 44.880805, -110.227389, 0.5% (in a dry gravel side channel: raise the pad) | 565 yd, 44.881119, -110.227246, 0.4% (in a dry gravel side channel: raise the pad) | 507 yd, 44.881549, -110.226949, 0.1% | 451 yd, 44.881989, -110.226753, 0.4% |
| The Lookout | 437 yd, 44.797615, -110.433764, 1.6% (on the paved lookout platform, 10 m north of the building) | - | - | 326 yd, 44.797689, -110.432461, 1.6% (in the saddle) |
| Red Rock | 162 yd, 44.721022, -110.488516, 11.6% (knoll beside the real Lookout Point path; flat top is only about 8 m wide: build a deck) | - | - | - |
| The Oxbow | 586 yd, 44.651153, -110.464649, 0.7% | 499 yd, 44.652658, -110.463147, 1.0% (far bank, upstream: first carry removed) | 399 yd, 44.651485, -110.462553, 0.8% (across the river: one carry removed) | - |
| The Fishing Cone | 187 yd, 44.417959, -110.572624, 1.0% | 152 yd, 44.417669, -110.572362, 5.6% | - | 113 yd, 44.417668, -110.571872, 3.7% |
| Old Faithful | 446 yd, 44.463994, -110.834763, 3.6% (dry bench between a hot runoff channel and Myriad Creek) | 421 yd, 44.463805, -110.834625, 0.9% | 396 yd, 44.463625, -110.834475, 1.3% | 341 yd, 44.463318, -110.83401, 0.6% |

Percent = ground slope within 5 m. "-" = no natural pad found; reuse the next tee forward or build a deck. All pads were checked against OpenStreetMap features, 1 m lidar slope and 2024 (Mammoth: 2025) aerial photos: see section 9.

### Road graph

Hole to hole, miles: midway > norris 23.9, norris > mammoth 21.3, mammoth > lamar 31.5, lamar > washburn 24.2, washburn > canyon 6.8, canyon > hayden 8.9, hayden > west-thumb 28.6, west-thumb > old-faithful 19.1, old-faithful > midway 7.0. Total 171.3.

Junction to junction, miles (OSRM, then the NPS/FHWA road inventory): mammoth - norris 20.4 (21.08), norris - madison 14.4 (13.38), madison - old-faithful 17.5 (16.0), old-faithful - west-thumb 19.2 (17.7), west-thumb - fishing-bridge 20.9 (20.72), fishing-bridge - canyon 15.5 (15.49), canyon - tower 18.3 (18.38), tower - mammoth 18.1 (18.27), norris - canyon 12.3 (11.64). The Norris-Canyon link makes the figure eight, so a player can play a north loop or a south loop.

Source: OSRM on OpenStreetMap data, computed for this report; the [road inventory](https://fhfl15gisweb.flhd.fhwa.dot.gov/Nps/Reports/Rip/Cycle4/YELL_C4_RouteID.pdf) measures to the main-road turnoff, so its two Old Faithful legs are 1.5 miles shorter; the 1 mile gap on Norris-Madison is unexplained. Lookout Point is on one-way North Rim Drive. Lamar is a spur: out and back. Washburn is measured to the Dunraven Pass trailhead; the summit is a hike. In winter only the road from the North Entrance through Mammoth and Lamar to Cooke City stays open to cars ([handbook](https://www.npshistory.com/publications/yell/handbook/2026.pdf)), a natural "winter Expedition".

## 2. The nine holes

### 1. Midway Bluff: Midway Geyser Basin

Drivable par 4 from a bluff over a river to a green on the edge of the largest hot spring in the park.

- **Square:** 44.5255, -110.8375, 1100 m. 2196-2324 m.
- **Ground:** Steep lodgepole bluff (66 m) above a road, the Firehole River and a flat sinter sheet. Relief in the square 2196-2324 m. Lodgepole regrowth on the bluff; bare white sinter with orange and brown runoff mats; no turf on the basin floor.
- **Air:** Heavy steam on cold mornings hides the green and the spring; colours are strongest around midday in summer with little steam (designer note).
- **Wildlife:** bison, osprey, killdeer, ephydrid fly.
- **Line:** One line, 248 deg. Drive over the road and river. Road at 168-186 yd, river water at 210-235 yd from the gold tee (2020 lidar and 2024 photo); treat 240 yd as the clean carry.
- **Hazards:** Firehole River across the line at 210-235 yd; Indigo Spring 40 yd right of the line at 339 yd; Excelsior Geyser Crater 189 yd right at 418 yd; Grand Prismatic mats begin about 80 m past the green (measured from imagery); Two unnamed OSM springs 37 m and 50 m from the green centre; Thin runoff traces cross the south half of the green pad (2024 photo): lift the pad.
- **Choice:** Go for it: about 327 yd plays-like, with Indigo Spring on the right as the pot hazard and mats long. Lay up: 245-300 yd to dry sinter, then a 130-180 yd second.
- **Unlike the rest:** The only drivable par 4, and the biggest single drop from a tee to a playable floor.
- **Elevation along the line, m, about every 25 m:** 2281 2276 2259 2243 2228 2215 2206 2203 2202 2208 2210 2211 2211 2213 2214 2214.
- **Near the line:** Indigo Spring 44.525391, -110.835374 (at 339 yd, 40 yd right); Midway Bluff 44.525495, -110.831334 (at 9 yd, 82 yd left); Excelsior Geyser Crater 44.526305, -110.836799 (at 411 yd, 189 yd right); Excelsior 44.526284, -110.83687 (at 418 yd, 189 yd right); Grand Prismatic Spring 44.525281, -110.838274 (at 577 yd, 123 yd right); Tromp Spring 44.526504, -110.837773 (at 480 yd, 244 yd right); Turquoise Spring 44.526651, -110.837695 (at 467 yd, 258 yd right).

### 2. Porcelain: Norris Geyser Basin, Porcelain Basin

Short rim-to-basin drop shot through steam to a green between hot runoff channels.

- **Square:** 44.727, -110.7045, 1100 m. 2279-2322 m.
- **Ground:** A 20 m rim above a flat, wet sinter basin with shallow streams. Relief 2279-2321 m. Lodgepole on the rim; the basin is bare silica with green and rust-coloured runoff.
- **Air:** Loud steam vents. Milky, acidic water. Fumarole steam crosses the line in still, cold air.
- **Wildlife:** killdeer, ephydrid fly, sagebrush lizard, bison.
- **Line:** One line, 337 deg, from the rim to a dry sinter flat. Runoff lies west and south of the green; a dry bank and the boardwalk lie 24 m north.
- **Hazards:** Dark Cavern, Valentine and Guardian geysers 14-26 yd right at 54-83 yd; Black Growler and Ledge 41-53 yd right at 63-66 yd (steam); Cats Eye Spring 52 yd left at 131 yd; Sprout, Little Whirligig, Splutter Pot and Whirligig 91-107 yd right at 186-212 yd; Rust-coloured runoff band at 160-185 yd and a green stream at 193-200 yd, just short of the green; Lizard's Mouth 34 m past the green.
- **Choice:** Steam hides the pin at random. Wait for a gap (clock cost only) or play blind to the centre.
- **Unlike the rest:** The only hole where visibility is the hazard.
- **Elevation along the line, m, about every 25 m:** 2303 2298 2292 2284 2284 2283 2283 2283 2282.
- **Near the line:** Dark Cavern 44.72757, -110.70364 (at 83 yd, 14 yd right); Valentine 44.727373, -110.703429 (at 54 yd, 22 yd right); Guardian 44.72753, -110.70347 (at 72 yd, 26 yd right); Lizard's Mouth 44.728848, -110.70472 (at 262 yd, 10 yd left); Black Growler Steam Vent 44.727523, -110.703293 (at 66 yd, 40 yd right); Black Growler 44.72753, -110.703276 (at 66 yd, 41 yd right); Glacial Melt Geyser 44.727641, -110.704492 (at 120 yd, 50 yd left).

### 3. The Staircase: Mammoth Hot Springs, Lower Terraces

A stepped par 4: land on one tier, then pitch over the falling terraces to a green beside Liberty Cap.

- **Square:** 44.9695, -110.7055, 1200 m. 1885-2070 m.
- **Ground:** Travertine steps falling 65 m from the Main Terrace shoulder to the flat at Liberty Cap. Relief in the square 1885-2069 m. Juniper, limber pine and sage on dead travertine; dry grass on the flat.
- **Air:** Lowest and warmest hole on the course; open in winter. Elk on the lawns, bugling in September (common knowledge).
- **Wildlife:** elk, bison, raven, coyote.
- **Line:** Dog-leg left. 201 yd ENE (66 deg) to a bench (8% slope), then 267 yd NNE (24 deg), 33 m down.
- **Hazards:** Live terrace edge right of the first leg (viewpoint 103 yd right at 129 yd); Terrace faces across the second leg, 14 m drop between 1938 m and 1924 m; Liberty Cap 16 yd right of the line, 26 yd short of the green centre; Live apron of the Palette Spring area about 25 m west of the green (2025 photo); Clematis Creek long left.
- **Choice:** Direct line cuts the corner over the active terraces to within a pitch of the green; a short ball is on travertine and out of play.
- **Unlike the rest:** Limestone, not lava. White steps instead of bunkers, and the ground runs away from you on every shot.
- **Elevation along the line, m, about every 25 m:** 1981 1977 1975 1971 1967 1958 1954 1949 / 1949 1947 1944 1944 1941 1939 1924 1920 1917 1916.
- **Near the line:** Liberty Cap 44.97288, -110.70438 (at 442 yd, 16 yd right); Clematis Creek 44.973553, -110.705222 (at 487 yd, 83 yd left); Viewpoint to the cascade 44.970107, -110.705953 (at 129 yd, 103 yd right).

### 4. The Braids: Lamar Valley

Flat par 5 along and across a braided river. The hazards walk.

- **Square:** 44.8823, -110.2288, 1200 m. 1989-2031 m.
- **Ground:** Flat glacial and river valley floor. The whole line stays between 1993.1 and 1995.0 m. A braided gravel river; on the line it is about 65 m of channels and bars (2024 photo). Dry grass and sage; green strips on the banks; no trees in play.
- **Air:** Wide sky, strong afternoon wind, cold clear mornings. Road open all winter. Rut noise in August.
- **Wildlife:** bison, wolf, coyote, pronghorn, elk, grizzly bear, raven, bald eagle.
- **Line:** 273 yd NNE (19 deg) to a sage meadow, then 332 yd NE (54 deg) across the main channel.
- **Hazards:** River channels and bars at 441-512 yd: 168-239 yd from the landing area (2024 photo); Dry gravel side channel at 0-90 yd, under the gold and blue tees: expect spring flood water; Old channel swale, green grass, beside the green; Bison herd: 25 yd exclusion radius around each animal.
- **Choice:** Carry 240 yd over the river in two, or lay up about 150 yd and play about 180 yd in. The herd decides which side is open.
- **Unlike the rest:** The only hole with no height change (+0.9 m), and the only one with a moving hazard as the main idea.
- **Elevation along the line, m, about every 25 m:** 1994 1994 1994 1994 1994 1994 1995 1995 1995 1995 / 1995 1994 1994 1994 1995 1995 1995 1993 1993 1995 1995 1995 1995.

### 5. The Lookout: Mount Washburn summit

Highest tee in the game, from the fire lookout down a ridge with a cliff bowl on the bold line.

- **Square:** 44.7965, -110.4305, 1200 m. 2751-3124 m.
- **Ground:** Alpine ridge at 3124 m. A saddle at 3074 m, a knoll at 3110 m and a shoulder at 3085 m. Open bowl to the south, floor of the direct line 3058 m. Alpine turf, scree, whitebark pine and fir krummholz.
- **Air:** Strongest wind on the course; fast cloud; snow patches into July (designer note). Caldera rim visible to the south.
- **Wildlife:** bighorn sheep, yellow-bellied marmot, Clark's nutcracker, grizzly bear, red squirrel.
- **Line:** Safe: 251 yd east (93 deg) over the saddle to the knoll, then 186 yd SE (126 deg) down to the shoulder. Bold: direct over the bowl.
- **Hazards:** South bowl: 66 m below the tee on the direct line, no recovery; Saddle 50 m below the tee short of the knoll; Shoulder falls at 14-25% beyond the green.
- **Choice:** Direct 419 yd, plays 336, over the bowl; safe 437 yd, plays 352, with the second from a crown that sheds weak shots.
- **Unlike the rest:** Air density. The ball carries about 12% farther than at sea level, and the wind takes it.
- **Elevation along the line, m, about every 25 m:** 3124 3116 3105 3086 3078 3082 3088 3095 3105 3110 / 3110 3106 3098 3092 3089 3087 3085.
- **Near the line:** Mount Washburn 44.797556, -110.433792 (at -2 yd, 7 yd right).

### 6. Red Rock: Grand Canyon of the Yellowstone, Lower Falls

Seventy metres straight down the canyon wall to a small bench, with the 308 ft Lower Falls behind the flag.

- **Square:** 44.7168, -110.4945, 1200 m. 2178-2419 m.
- **Ground:** Lookout Point knoll on the north rim at 2372 m, a natural bench on the canyon wall at 2301 m, river at 2183 m. The bench is about 35 m long and 9 m wide, with 40-80% walls above and below it. Dense lodgepole on the rims and on the bench; bare yellow, red and white altered rhyolite walls.
- **Air:** Permanent roar, spray and updraught. Rainbow in the spray in morning sun (designer note). Osprey over the gorge.
- **Wildlife:** osprey, raven, bighorn sheep, black bear, violet-green swallow.
- **Line:** One line, 242 deg. No fairway. The falls stand 559 m beyond the green and within 1 deg of the line.
- **Hazards:** Canyon wall left and long; the river is 118 m below the green and about 160 m from it; Banks right (40-80%) and short (about 22%) fall toward the bench; The real Red Point Trail passes under the line at 111 yd and 37 m from the green: leave it out of the game or close it.
- **Choice:** 162 yd with a 72 m drop. The 1:1 rule says it plays 77 yd, which is too short: use the physics engine. A ball on the right or short bank can feed down to the bench; left and long are lost.
- **Unlike the rest:** The biggest drop and the smallest target. No lay-up exists.
- **Elevation along the line, m, about every 25 m:** 2372 2354 2326 2310 2306 2301.
- **Near the line:** Canyon Lookout Point 44.720884, -110.488581 (at 13 yd, 12 yd left); Red Rock Point 44.719863, -110.490224 (at 197 yd, 54 yd left); Red Rock 44.720778, -110.492438 (at 313 yd, 135 yd right).

### 7. The Oxbow: Hayden Valley, Yellowstone River

Par 5 that crosses the same river twice, to a green on a peninsula.

- **Square:** 44.65, -110.4607, 1200 m. 2341-2422 m.
- **Ground:** Glacial lake-bed grassland with a slow river, about 70 yd wide where the hole crosses it, in S-bends. Bluff tee at 2369 m, meadow at 2348-2351 m, river at 2341 m. Grass and sage; sedge on the banks; no trees in play.
- **Air:** Dawn fog on the river; bison rut in August; very quiet.
- **Wildlife:** bison, grizzly bear, wolf, coyote, trumpeter swan, American white pelican, bald eagle, river otter, cutthroat trout.
- **Line:** 271 yd ENE (78 deg) from the bluff over the road and the first bend, then 314 yd SE (129 deg) over the second.
- **Hazards:** First crossing at 91-163 yd (2024 photo); Second crossing at 451-518 yd: 180-247 yd from the landing area (2024 photo); Grand Loop Road under the line at 70-80 yd; River wraps the green on two sides.
- **Choice:** Carry 247 yd in two, or lay up at about 430 yd and play about 155 yd in over the river.
- **Unlike the rest:** Two forced carries over one river, with fog that lifts as you play.
- **Elevation along the line, m, about every 25 m:** 2369 2363 2350 2342 2341 2341 2349 2350 2350 2351 / 2351 2351 2351 2351 2350 2351 2346 2342 2342 2345 2347 2348.

### 8. The Fishing Cone: West Thumb Geyser Basin, Yellowstone Lake

Short par 3 to an infinity green at the lake, beside a cone that sits in the water.

- **Square:** 44.417, -110.5715, 1000 m. 2358-2409 m.
- **Ground:** Small lakeside sinter apron falling 6 m to the shore. Relief 2358-2409 m. Lodgepole edge; bare sinter; deep blue pools.
- **Air:** Lake wind from the south-west most afternoons (designer note), waves and steam at the shore; ice into late May or June (common knowledge).
- **Wildlife:** bald eagle, osprey, river otter, cutthroat trout, lake trout, elk.
- **Line:** One line, 117 deg, between Abyss Pool and the blue pools.
- **Hazards:** Abyss Pool 38 yd left at the tee; Black Pool 55 yd left at 43 yd; Little Cone 17 m from the green centre; Fishing Cone 36 m past the green; Lake long and left; Lakeshore Geyser beyond right.
- **Choice:** Club choice in lake wind. Front third is safe; the back pin is over the edge of the water.
- **Unlike the rest:** The only lake hole.
- **Elevation along the line, m, about every 25 m:** 2367 2367 2366 2366 2364 2363 2361.
- **Near the line:** Hillside-West Thumb 44.417834, -110.572052 (at 51 yd, 9 yd left); Little Cone 44.417421, -110.570733 (at 176 yd, 16 yd left); Abyss Pool 44.418248, -110.57245 (at -2 yd, 38 yd left); Fishing Cone 44.417292, -110.570253 (at 221 yd, 20 yd left); Roadside Steamer 44.417851, -110.573062 (at -28 yd, 29 yd right); Big Cone Spring 44.417609, -110.5706 (at 176 yd, 41 yd left); Skinny 44.418159, -110.572045 (at 34 yd, 44 yd left).

### 9. Old Faithful: Upper Geyser Basin

Classic closing par 4 aimed straight at Old Faithful, timed to its eruption.

- **Square:** 44.464, -110.8325, 1200 m. 2230-2364 m.
- **Ground:** Flat meadow and sinter between the road and the Firehole River. Elevation change on the line +2.4 m. Dry meadow, sinter patches, scattered lodgepole.
- **Air:** Eruptions on a clock. Bison graze the warm ground in winter. Crowds on the boardwalk are part of the scene.
- **Wildlife:** bison, coyote, raven, yellow-bellied marmot, ephydrid fly, killdeer.
- **Line:** 240 yd SE (140 deg) to the meadow, then 206 yd ESE (120 deg).
- **Hazards:** Firehole River left the whole way; Myriad Creek across the line at 56-60 yd; Beehive 146 yd left at the green: drifts spray across the green in an east or north-east wind; Castle Geyser 141 yd right, 65 yd behind the tee; Road right.
- **Choice:** Drive down the river side for a flat second and the full view; the right side is safe and blind to the geyser.
- **Unlike the rest:** The hole has a schedule. Finish as Old Faithful goes off for a journal entry.
- **Elevation along the line, m, about every 25 m:** 2233 2234 2233 2234 2234 2234 2234 2234 2234 / 2234 2234 2235 2235 2235 2235 2235 2236.
- **Near the line:** Myriad Creek 44.463828, -110.833557 (at 82 yd, 68 yd left); Sprinkler 44.464533, -110.835747 (at -105 yd, 24 yd right); Spatter 44.464686, -110.835539 (at -108 yd, 1 yd left); Fissure Spring 44.464897, -110.834765 (at -85 yd, 70 yd left); Rubber Pool 44.46496, -110.834695 (at -87 yd, 79 yd left); Liberty Pool 44.465018, -110.835447 (at -134 yd, 33 yd left); Beehive's South Bubbler 44.462594, -110.830011 (at 458 yd, 144 yd left).

**Build notes**

- **The canyon hole was moved.** The first version put the green at 44.718249, -110.496508: on the real Brink of the Lower Falls platform, on a 46-58% slope, 7 m from the river edge and 17 m from the cliff line. Do not use it.
- **The new canyon green is a natural bench,** 3% within 5 m of the pin but only about 9 m deep. Shape it as a wide, shallow green, about 35 x 9 m, or extend it 3-4 m on fill. Every other green is 6.8% or flatter over a 13 m radius.
- **All-carry spare for the canyon:** tee 44.715227, -110.49714 (2369.5 m) to green 44.71481, -110.500477 (2343.9 m), 293 yd over a 56 m gorge above the Lower Falls. Both pads are about 4% and clear of paths; the green is 15 m from a restroom-size building.
- **Canyon has one tee.** No second natural pad with a view of the bench was found. Forward tees need decks along the Lookout Point path.
- **Midway and Norris are bare sinter.** The turf there is invented. Show it as laid turf, and keep sinter out of play.
- **Old Faithful** is 44.460464, -110.828155, about 240 m past the green.
- **GNIS points for thermal features can be 50-100 m off.** Prefer the GeyserTimes or OSM positions in the JSON.
- **Lamar and Hayden rivers move.** Ground heights are from the 2020 lidar. River bands on these two holes are from the August 2024 photo. The two agree on the line to about 12 yd at Lamar and 20 yd at Hayden, but the June 2022 flood came between them, so check the rest of the channel against the photo.

## 3. Candidates measured

| Site | Status | Centre | Elev m | Par, yd, plays | Tee > green | Idea and verdict |
|---|---|---|---|---|---|---|
| Calcite Springs and The Narrows, near Tower Fall | alternate | 44.9015, -110.3915 | 1854-2115 | 3, 261, 235 | 44.902407, -110.389413 > 44.901431, -110.392109 | Rim-to-rim par 3 over the Yellowstone River. Level carry over a gorge; the Canyon hole drops 72 m. Gold tee is on the real Yellowstone River Overlook path and the green is 5 m from a path: move both before use. |
| Golden Gate Canyon, Rustic Falls | alternate | 44.933, -110.725 | 2125-2312 | 3, 187, 138 | 44.933843, -110.723475 > 44.935052, -110.724813 | Par 3 over the road, the creek and a waterfall. A road, a cliff and a waterfall in one frame. |
| Lower Geyser Basin, Firehole Lake Drive | alternate | 44.5375, -110.801 | 2221-2272 | 4, 462, 418 | 44.536147, -110.799368 > 44.538719, -110.803136 | Par 4 from one geyser to another. Tee and green both sit in geyser spray zones. OpenStreetMap maps the green site as wetland and the tee is 10 m from Firehole Lake Drive: move both before use. |
| Cascade Meadows, Norris-Canyon Road | practice | 44.7365, -110.5085 | 2390-2486 | 5, 565, 513 | 44.736827, -110.502902 > 44.735124, -110.508853 | Practice ground and lore: the meadow where a golf course was once an idea on a list. The only site with a documented link to golf (site match is an inference). |
| Fountain Paint Pot | candidate | 44.55, -110.8065 | 2210-2256 | 3, 235, 215 | 44.551094, -110.803903 > 44.550783, -110.806573 | Par 3 to a green between a mudpot and a silica spring. Mud, not water. Dropped: same basin type as Midway and Norris. |
| Gibbon Falls, caldera rim | candidate | 44.654, -110.771 | 2129-2247 | 3, 164, 139 | 44.653278, -110.770271 > 44.653912, -110.771934 | Par 3 across the gorge below the falls. On the caldera rim. Dropped: weaker version of the Canyon hole. |
| Firehole Falls | candidate | 44.63, -110.864 | 2083-2301 | 3, 208, 180 | 44.631168, -110.862005 > 44.632592, -110.863338 | Par 3 over rhyolite lava walls. Dark lava walls. Dropped: falls are 199 yd behind the line. |
| Sheepeater Cliff | candidate | 44.892, -110.729 | 2198-2276 | 4, 379, 328 | 44.892983, -110.733377 > 44.891138, -110.729865 | Short par 4 with a green against basalt columns. A rock backboard. Tied to Tukudika history: use the name with care. |
| Gibbon Meadows | candidate | 44.701, -110.748 | 2236-2244 | 5, 583, 537 | 44.702616, -110.746024 > 44.699906, -110.750075 | Par 5 round a small meandering river. Small-scale river strategy. Dropped: Hayden does it bigger. |
| Lewis Falls | candidate | 44.268, -110.637 | 2351-2495 | 3, 223, 180 | 44.268503, -110.636671 > 44.266722, -110.637271 | Par 3 across the lip of the falls. Dropped: far from the loop and lower drama than Canyon. |
| Shoshone Geyser Basin (backcountry) | candidate | 44.354, -110.7995 | 2376-2420 | 3, 244, 218 | 44.353823, -110.801232 > 44.354539, -110.79862 | Par 3 over Shoshone Creek between geysers. Not on a road, so not on the graph. Good secret hole. |
| Slough Creek and Lamar River confluence | candidate | 44.933, -110.312 | 1887-2173 | 4, 548, 496 | 44.928921, -110.313367 > 44.932656, -110.31464 | Links-like par 4 among kettle ponds. Best natural links ground. First reserve if a tenth hole is wanted. |
| Boiling River and Gardner River | candidate | 44.985, -110.69 | 1720-1915 | 3, 191, 179 | 44.984739, -110.689963 > 44.984571, -110.687757 | Par 3 over a hot confluence. Dropped: poor green site. |
| Fishing Bridge and Pelican Creek | candidate | 44.56, -110.37 | 2358-2376 | 4, 499, 459 | 44.562349, -110.376359 > 44.560484, -110.371241 | Par 4 along a lake bar and lagoon. Dropped: West Thumb is the better lake hole. |
| Obsidian Cliff | excluded | 44.8215, -110.729 | 2245-2430 | 4, 434, 399 | 44.818838, -110.730075 > 44.822292, -110.729022 | 434 yd meadow par 4 was measured and rejected. Excluded: National Historic Landmark and quarry used for more than 11,000 years. Use only as a respectful journal entry. |
| Mud Volcano and Dragon's Mouth | excluded | 44.625, -110.433 | 2343-2423 | 4, 351, 299 | 44.626787, -110.433991 > 44.626722, -110.429945 | 351 yd river carry was measured and rejected. Excluded: Dragon's Mouth is central to a Kiowa origin tradition and to Crow stories. |

Rejected without a hole: Electric Peak (off-road, too steep); Artist Point (no rim-to-rim pair under 330 m; use it for the flyover camera, 44.7212665, -110.4794075).

## 4. Geysers

Two sources, and they differ. NPS gives rounded, dated averages. GeyserTimes columns are the main cluster of logged intervals over the year to 23 December 2026, with gaps in watching removed by a filter written for this report, so they are estimates, not official figures. Use GeyserTimes for the clock and NPS for the text.

| Geyser | Lat, lon | NPS or published interval | GeyserTimes p10 / median / p90, min | Duration, min | Height, ft | Source |
|---|---|---|---|---|---|---|
| Old Faithful | 44.460464, -110.828155 | 102 min; +/-12 (range 54-118) | 79 / 102 / 113 | 1.5-5 | 106-184, avg 130 | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf). 3,700-8,400 US gal per eruption. The NPS activity table (2025) gives 94 or 68 min, +/-10, and the 106-184 ft height: https://www.nps.gov/yell/learn/nature/geyseractivity.htm |
| Beehive | 44.4626134, -110.8299965 | 10 h to 5 days | 944 / 1253 / 1632 | 4-5 | 130-190 | [link](https://rcn.montana.edu/Features/Detail.aspx?id=9083). Interval range from the NPS hydrothermal features page: https://www.nps.gov/yell/learn/nature/hydrothermal-features.htm. The NPS activity table says 22-36 h to over two weeks; GeyserTimes (about 21 h) is the current one. |
| Beehive's Indicator | 44.462635, -110.82995 | starts seconds to 30 min before Beehive, 15-20 min on average | - | continues into Beehive | 6-15 | [link](https://en.wikipedia.org/wiki/Beehive_Geyser). Wikipedia only for height and timing. Not a guarantee: Beehive can erupt without it. |
| Castle | 44.463668, -110.836486 | 840 min; about 14 h on average (NPS) | 948 / 989 / 1334 | 20 water + 30-40 steam | 75 | [link](https://www.nps.gov/places/000/castle-geyser.htm). A minor eruption makes the next one unpredictable. Current mode is about 16.5 h (GeyserTimes). |
| Grand | 44.4666627, -110.8370021 | 390 min; +/-60 (NPS table, 2025) | 399 / 505 / 606 | 9-12 | up to 200 | [link](https://www.nps.gov/places/000/grand-geyser.htm). Interval: https://www.nps.gov/yell/learn/nature/geyseractivity.htm. GeyserTimes now runs longer, about 8.4 h. Tallest predictable geyser. 1-4 bursts. About half of eruptions pause at 8-9 min and then start again. |
| Turban | 44.4667498, -110.8369954 | 20 min; about every 20 min | - | - | - | [link](https://www.nps.gov/features/yell/ofvec/exhibits/eruption/prediction/predict4.htm) |
| Vent | 44.466768, -110.837018 | with Grand | - | - | - | [link](https://www.nps.gov/features/yell/ofvec/exhibits/eruption/prediction/predict4.htm) |
| Riverside | 44.47347, -110.8409146 | 380 min; +/-30 | 375 / 402 / 416 | 20 | 75 | [link](https://www.nps.gov/places/000/riverside-geyser.htm). Arches over the Firehole River. |
| Daisy | 44.4701878, -110.8441868 | usually regular; wind delays it | 105 / 111 / 119 | 3-5 | 75 | [link](https://www.hmdb.org/m.asp?m=88380). NPS wayside sign text. The NPS table (2025) still says 2 h 45 min; use GeyserTimes. |
| Splendid | 44.4701949, -110.8446726 | dormant: last known eruption 1997; now only boils | - | - | - | [link](https://www.nps.gov/places/000/splendid-geyser.htm). Lore only. Do not schedule it. |
| Comet | 44.4701955, -110.8444359 | near-constant splashing | - | - | - | [link](https://en.wikipedia.org/wiki/Comet_Geyser) |
| Giant | 44.470657, -110.840558 | dormant and active phases | 10653 / 13700 / 18473 | 60-90 | 200-250 | [link](https://www.hmdb.org/m.asp?m=88352). More than 1 million gal per eruption. 14 eruptions logged on GeyserTimes from 26 June to 15 December 2026, 6-13 days apart since August. |
| Grotto | 44.4718025, -110.8417597 | - | 162 / 206 / 252 | 57 (GeyserTimes median) | - | [link](https://geysertimes.org/) |
| Lion | 44.4640593, -110.8309673 | in series; 60-90 min within a series | 77 / 88 / 99 | 6-7 first, 3-5 later | 60 first, 30 later | [link](https://www.nps.gov/yell/learn/nature/geyseractivity.htm). NPS activity table, 2025. |
| Giantess | 44.463531, -110.829022 | rare: none to 41 eruptions a year | - | 4-48 h | up to 200 | [link](https://www.nps.gov/places/000/giantess-geyser.htm). Duration from https://www.nps.gov/yell/learn/nature/geyseractivity.htm |
| Fan and Mortar | 44.4743499, -110.8427914 | irregular: days to months | - | 35 | 100+ | [link](https://www.nps.gov/places/000/mortar-geyser.htm). Duration and height from https://www.nps.gov/yell/learn/nature/geyseractivity.htm |
| Great Fountain | 44.536574, -110.8000526 | 690 min; +/-120 (NPS table, 2025) | 642 / 734 / 849 | 45-60 | 70-200+ | [link](https://www.nps.gov/yell/learn/nature/geyseractivity.htm). Overflow starts 70-100 min before (older NPS page: https://www.nps.gov/features/yell/ofvec/exhibits/eruption/prediction/predict6.htm). |
| White Dome | 44.539318, -110.8028189 | - | - | - | - | [link](https://geysertimes.org/). No current NPS interval or height found. |
| Fountain | 44.5511839, -110.808328 | 3.5-11 h | 247 / 289 / 343 | 20+ | 10-50 | [link](https://www.nps.gov/places/000/fountain-geyser.htm) |
| Jet | 44.5508884, -110.8082518 | active in the hours before Fountain | - | - | - | [link](https://www.nps.gov/places/000/jet-geyser.htm) |
| Spasm | 44.55106, -110.808702 | goes quiet after Fountain | - | - | - | [link](https://www.nps.gov/places/000/spasm-geyser.htm) |
| Twig | 44.551143, -110.807815 | 2-3 h | - | - | 2-10 | [link](https://www.nps.gov/places/000/twig-geyser.htm) |
| Steamboat | 44.7234895, -110.7030023 | unpredictable; 3 majors logged in the past year | - | 3-40+ water, hours to days steam | >300 (majors), 6-40 (minors) | [link](https://www.nps.gov/yell/learn/nature/steamboat-geyser.htm). Tallest active geyser. Active phase since 15 March 2018; 48 majors in each of 2019 and 2020. |
| Cistern Spring | 44.723041, -110.704045 | drains after a Steamboat major | - | - | - | [link](https://www.nps.gov/places/000/cistern-spring.htm). A spring, not a geyser. |
| Bonita Pool | 44.470225, -110.843996 | overflow varies | - | - | - | [link](https://www.hmdb.org/m.asp?m=88380). A pool in the Daisy group. |
| Brilliant Pool | 44.470106, -110.844413 | - | - | - | - | [link](https://en.wikipedia.org/wiki/Daisy_Geyser). A pool in the Daisy group. |
| Clepsydra | 44.551133, -110.808915 | almost without pause since the 1959 earthquake | - | - | - | [link](https://www.nps.gov/places/000/clepsydra-geyser.htm). Position from GeyserTimes. |
| Morning | 44.551451, -110.808287 | very rare: last eruption 2013 (NPS) | - | - | 150-200 | [link](https://www.nps.gov/places/000/morning-geyser.htm). Read as a search extract only. Position from GeyserTimes. |
| West Triplet | 44.466388, -110.83703 | - | - | - | - | [link](https://geysertimes.org/). Position only. |
| Echinus | 44.722006, -110.702055 | episodic: months to years between active spells | 314 / 598 / 1378 | 3-5 | 30+ (75 at its best) | [link](https://www.usgs.gov/observatories/yvo/news/echinus-geyser-back-action-now). Woke on 7 February 2026, the first eruption since December 2020. GeyserTimes logged 103 eruptions in the year: 41 in February, 55 since 9 November. The three interval figures are for 27 November to 22 December 2026 only. In February it ran at about 110-120 min for three days. Duration and usual height: https://www.nps.gov/yell/learn/nature/geyseractivity.htm |

Clock model: `next = last + clamp(normal(median, (p90 - p10) / 2.56), p10, p90)`. Old Faithful: median 102, sd 12. Steamboat: no prediction; 3 majors in the past year.

### Links between vents

| From | Link | To | What happens | Confidence | Source |
|---|---|---|---|---|---|
| beehives-indicator | INDICATES | beehive | Usually starts within 30 minutes before Beehive, 15-20 on average. | published | [link](https://en.wikipedia.org/wiki/Beehive_Geyser) |
| beehives-indicator | SHARES_WATER_WITH | beehive | A side channel of Beehive. | published | [link](https://rcn.montana.edu/Features/Detail.aspx?id=9083) |
| turban | INDICATES | grand | Grand usually starts just before, or within a minute of, a Turban eruption. | NPS | [link](https://www.nps.gov/features/yell/ofvec/exhibits/eruption/prediction/predict4.htm) |
| vent | SHARES_WATER_WITH | grand | Vent and Turban erupt with Grand and go on for about an hour after it. Vent then waits for the next Grand. | NPS | [link](https://www.nps.gov/features/yell/ofvec/exhibits/eruption/prediction/predict4.htm) |
| turban | SHARES_WATER_WITH | vent | Erupt together with Grand. | NPS | [link](https://www.nps.gov/features/yell/ofvec/exhibits/eruption/prediction/predict4.htm) |
| splendid | EXCHANGES_ENERGY_WITH | daisy | When Splendid erupts, Daisy can become irregular. Splendid has not erupted since 1997, so this is history. | NPS sign | [link](https://www.hmdb.org/m.asp?m=88380) |
| bonita-pool | EXCHANGES_ENERGY_WITH | daisy | Heavy overflow at Bonita Pool upsets Daisy. | NPS sign | [link](https://www.hmdb.org/m.asp?m=88380) |
| comet | SHARES_WATER_WITH | daisy | Comet slows after Splendid and sometimes after Daisy. Wikipedia says they "might be" connected. | secondary | [link](https://en.wikipedia.org/wiki/Comet_Geyser) |
| brilliant-pool | SHARES_WATER_WITH | daisy | Water level drops about 4 ft when the group erupts. | secondary | [link](https://en.wikipedia.org/wiki/Daisy_Geyser) |
| grotto | EXCHANGES_ENERGY_WITH | giant | Links to the Grotto Group are part of why Giant is unpredictable. | NPS sign | [link](https://www.hmdb.org/m.asp?m=88352) |
| fan-mortar | SHARES_WATER_WITH | fan-mortar | NPS says their activity is closely related. They erupt together. Model as one feature. | NPS | [link](https://www.nps.gov/places/000/mortar-geyser.htm) |
| steamboat | SHARES_WATER_WITH | cistern-spring | Cistern Spring drains after a major eruption. Link confirmed in 1983. | NPS | [link](https://www.nps.gov/places/000/cistern-spring.htm) |
| jet | INDICATES | fountain | Jet erupts more often in the hours before Fountain. | NPS | [link](https://www.nps.gov/places/000/jet-geyser.htm) |
| fountain | EXCHANGES_ENERGY_WITH | spasm | Spasm goes quiet after Fountain. | NPS | [link](https://www.nps.gov/places/000/spasm-geyser.htm) |
| twig | SHARES_WATER_WITH | fountain | Appears to be connected. | NPS, tentative | [link](https://www.nps.gov/places/000/twig-geyser.htm) |
| giantess | SHARES_WATER_WITH | beehive | NPS says Giantess is connected to "many of the surrounding features" but does not name Beehive. Do not ship without a better source. | unverified | [link](https://www.nps.gov/places/000/giantess-geyser.htm) |
| clepsydra | EXCHANGES_ENERGY_WITH | fountain | Clepsydra sometimes stops during a Fountain eruption. | NPS | [link](https://www.nps.gov/places/000/clepsydra-geyser.htm) |
| morning | EXCHANGES_ENERGY_WITH | fountain | Wikipedia says they sometimes erupt together but are mostly independent. No NPS or USGS source. | unverified | [link](https://en.wikipedia.org/wiki/Morning_Geyser) |
| west-triplet | EXCHANGES_ENERGY_WITH | grand | Studied, but a 2009 university poster calls the relationship unclear. | unverified | [link](https://minds.wisc.edu/items/42674036-dcf7-4a45-89ad-1aedb16c23f3) |

Do not ship the three **unverified** links (`ship: false` in the JSON) as science. Riverside is an isolated spring, a useful contrast ([NPS](https://www.nps.gov/features/yell/ofvec/exhibits/eruption/prediction/predict5.htm)).

The [NPS activity table](https://www.nps.gov/yell/learn/nature/geyseractivity.htm) was last updated in 2025, and some rows are older than that. Where it and GeyserTimes disagree on today, trust GeyserTimes.

## 5. Food web

| Species | Fact | Sites | Source |
|---|---|---|---|
| American bison | About 5,300 in 2025. Bulls weigh up to 2,000 lb. Grass and sedge are more than 90% of the diet. | lamar, hayden, old-faithful, midway | [link](https://www.nps.gov/yell/learn/nature/bison.htm) |
| Elk | 10,000-20,000 in summer. 85-90% of what wolves kill in winter (NPS elk page 85%, 2026 handbook 90%). | mammoth, lamar, canyon | [link](https://www.nps.gov/yell/learn/nature/elk.htm) |
| Gray wolf | At least 84 in January 2026. 31 were brought back in 1995-96. | lamar, hayden | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| Grizzly bear | Eats moths, whitebark nuts, elk and bison, trout and plants. | hayden, washburn, lamar | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| Black bear | Once fished the same spawning streams as grizzlies. | canyon | [link](https://pmc.ncbi.nlm.nih.gov/articles/PMC6426464/) |
| Coyote | Eats voles, mice, carrion and young elk calves. | hayden, lamar, old-faithful | [link](https://www.nps.gov/yell/learn/nature/coyote.htm) |
| Cougar | Hunts elk and mule deer. | lamar | [link](https://www.nps.gov/yell/learn/nature/cougar.htm) |
| Pronghorn | 500-600 in 2024, counting some that live north of the park. Runs at 45-50 mph. | lamar | [link](https://www.nps.gov/yell/learn/nature/pronghorn.htm) |
| Beaver | 121 colonies estimated in 2024. A keystone species. | lamar | [link](https://www.nps.gov/yell/learn/nature/beaver.htm) |
| Red squirrel | Stores whitebark cones in middens. Needs mixed forest; rare in pure whitebark stands. | washburn | [link](https://www.nps.gov/yell/learn/how-important-is-whitebark-pine-to-grizzly-bears.htm) |
| River otter | Trout were in 73% of otter scat in 2002-03 and 53% later. | hayden, west-thumb | [link](https://pmc.ncbi.nlm.nih.gov/articles/PMC6426464/) |
| Bighorn sheep | Seen on Washburn in summer. | washburn, canyon | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| Yellow-bellied marmot | Lives in rocks behind Grand Geyser and on Washburn. | washburn, old-faithful | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| Common raven | Follows wolves to their kills. 200-300 on the northern range. | lamar, mammoth, old-faithful | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| Osprey | Fish hunter. No nests on Yellowstone Lake in 2023. | canyon, west-thumb | [link](https://www.nps.gov/yell/learn/nature/osprey.htm) |
| Bald eagle | Eats fish, waterfowl and carrion. 31 territories monitored in 2023. | hayden, west-thumb, lamar | [link](https://www.nps.gov/yell/learn/nature/bald-eagle.htm) |
| Trumpeter swan | 29 in the park in 2023. Eight were released near Alum Creek in Hayden Valley that year. | hayden | [link](https://www.nps.gov/yell/learn/nature/trumpeter-swan.htm) |
| American white pelican | Eats cutthroat trout; nesting success fell with the trout. | hayden, west-thumb | [link](https://www.nps.gov/articles/birds-and-mammals-that-consume-cutthroat-trout.htm) |
| Clark's nutcracker | The main planter of whitebark pine. | washburn | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| Killdeer | Lives at Norris all year, eating flies from warm water. | norris, old-faithful | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| Yellowstone cutthroat trout | 16 birds and 4 mammals eat it. The 2026 handbook calls it a keystone species. | west-thumb, hayden | [link](https://www.nps.gov/articles/birds-and-mammals-that-consume-cutthroat-trout.htm) |
| Lake trout | Not native. Found in Yellowstone Lake in 1994. Lives deeper and spawns in the lake, not in shallow streams, so bears and birds cannot use it as they use cutthroat. | west-thumb | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| Whitebark pine | Listed as threatened in January 2023. | washburn | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| Lodgepole pine | Nearly 80% of the park forest. Some cones open only at about 113 F. | midway, norris, canyon, west-thumb | [link](https://www.nps.gov/yell/learn/nature/ecological-consequences-of-fire.htm) |
| Big sagebrush | Winter food of pronghorn. | lamar, hayden | [link](https://www.nps.gov/yell/learn/nature/pronghorn.htm) |
| Willow | Food and timber for beaver. | lamar | [link](https://www.nps.gov/yell/learn/nature/beaver.htm) |
| Quaking aspen | Elk eat the bark; beaver cut the wood. | lamar | [link](https://www.nps.gov/yell/learn/nature/elk.htm) |
| Grasses and sedges | What bison eat. | lamar, hayden | [link](https://www.nps.gov/yell/learn/nature/bison.htm) |
| Microbial mats | Heat-loving microbes that colour the runoff. | midway, norris, old-faithful | [link](https://www.nps.gov/yell/learn/nature/thermophilic-bacteria.htm) |
| Ephydrid fly | Lays salmon-coloured eggs beside hot runoff. | old-faithful, midway, norris | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| Mat spiders | Hunt flies on the mats. | old-faithful | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| Army cutworm moth | High-country food for grizzlies. | washburn | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| Mountain pine beetle | Kills whitebark pine; spreads in warm winters. | washburn | [link](https://www.nps.gov/yell/learn/how-important-is-whitebark-pine-to-grizzly-bears.htm) |

| From | Link | To | Note | Source |
|---|---|---|---|---|
| wolf | PREYS_ON | elk | Main prey in winter. | [link](https://www.nps.gov/yell/learn/nature/elk.htm) |
| wolf | PREYS_ON | bison | Kills some, scavenges more. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| wolf | COMPETES_WITH | coyote | Kills coyotes. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| wolf | COMPETES_WITH | cougar | Kills cougars at times. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| grizzly | PREYS_ON | bison | With wolves, the only predator of adult bison. | [link](https://www.nps.gov/yell/learn/nature/bison.htm) |
| grizzly | PREYS_ON | elk | Calves above all. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| grizzly | USURPS_KILLS_OF | wolf | Takes kills. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| grizzly | PREYS_ON | cutthroat | Fell from about 20,910 fish a year in the late 1980s to 2,266 in the late 1990s and 302 in the late 2000s. | [link](https://pmc.ncbi.nlm.nih.gov/articles/PMC6426464/) |
| grizzly | EATS_SEEDS_OF | whitebark | In autumn, from squirrel middens. | [link](https://www.nps.gov/yell/learn/how-important-is-whitebark-pine-to-grizzly-bears.htm) |
| grizzly | ROBS | red-squirrel | Digs up its cone stores. | [link](https://www.nps.gov/yell/learn/how-important-is-whitebark-pine-to-grizzly-bears.htm) |
| grizzly | PREYS_ON | cutworm-moth | High slopes. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| black-bear | PREYS_ON | cutthroat | The number of black bears visiting spawning streams fell 64-84% after the trout decline. | [link](https://pmc.ncbi.nlm.nih.gov/articles/PMC6426464/) |
| cougar | PREYS_ON | elk | Main prey, with mule deer. | [link](https://www.nps.gov/yell/learn/nature/cougar.htm) |
| coyote | PREYS_ON | elk | Young calves. | [link](https://www.nps.gov/yell/learn/nature/coyote.htm) |
| coyote | PREYS_ON | pronghorn | Fawns. | [link](https://www.nps.gov/yell/learn/nature/pronghorn.htm) |
| raven | FOLLOWS | wolf | Cannot open thick hide, so needs the wolves. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| raven | SCAVENGES | elk | At wolf kills. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| bald-eagle | SCAVENGES | elk | At wolf kills. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| pronghorn | EATS | sagebrush | Winter food. | [link](https://www.nps.gov/yell/learn/nature/pronghorn.htm) |
| bison | EATS | grass | More than 90% of diet. | [link](https://www.nps.gov/yell/learn/nature/bison.htm) |
| elk | EATS | aspen | Bark. | [link](https://www.nps.gov/yell/learn/nature/elk.htm) |
| elk | EATS | grass |  | [link](https://www.nps.gov/yell/learn/nature/elk.htm) |
| beaver | EATS | willow | Preferred winter food. | [link](https://www.nps.gov/yell/learn/nature/beaver.htm) |
| beaver | EATS | aspen | Food and lodge timber. | [link](https://www.nps.gov/yell/learn/nature/beaver.htm) |
| osprey | PREYS_ON | cutthroat | Nests on the lake fell from 38 (1987-91) to 3 (2013-17) with the trout. | [link](https://pmc.ncbi.nlm.nih.gov/articles/PMC6426464/) |
| bald-eagle | PREYS_ON | cutthroat | Changed its diet when trout fell. | [link](https://pmc.ncbi.nlm.nih.gov/articles/PMC6426464/) |
| river-otter | PREYS_ON | cutthroat | Main food. | [link](https://pmc.ncbi.nlm.nih.gov/articles/PMC6426464/) |
| pelican | PREYS_ON | cutthroat |  | [link](https://www.nps.gov/articles/birds-and-mammals-that-consume-cutthroat-trout.htm) |
| lake-trout | PREYS_ON | cutthroat | The start of the cascade. | [link](https://pmc.ncbi.nlm.nih.gov/articles/PMC6426464/) |
| nutcracker | PLANTS | whitebark | Buries the wingless seeds. Each depends on the other. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| nutcracker | EATS_SEEDS_OF | whitebark | Preferred food. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| red-squirrel | EATS_SEEDS_OF | whitebark | Stores cones in middens. | [link](https://www.nps.gov/yell/learn/how-important-is-whitebark-pine-to-grizzly-bears.htm) |
| pine-beetle | KILLS | whitebark | Outbreaks hit about 82% of whitebark stands in the region. | [link](https://www.nps.gov/yell/learn/how-important-is-whitebark-pine-to-grizzly-bears.htm) |
| ephydrid | EATS | mats | Larvae eat the mat. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| spider | PREYS_ON | ephydrid |  | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| killdeer | PREYS_ON | ephydrid |  | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |

**Best chain for the journal:** lake trout > cutthroat trout > grizzly bears > elk calves. Four species, three links. It joins West Thumb and Hayden. Ospreys and otters branch off at the trout: they lose food but do not eat elk. The last link is the paper's likely explanation, not a measurement: bears that lost trout may have taken more elk calves ([paper](https://pmc.ncbi.nlm.nih.gov/articles/PMC6426464/)). Write "may".

Second chain: nutcracker > whitebark pine > red squirrel > grizzly, all on Washburn.

## 6. Field journal facts

| Topic | Site | Fact | Source |
|---|---|---|---|
| hydrothermal | midway | Grand Prismatic is the largest hot spring in Yellowstone, 200-330 ft in diameter and more than 121 ft (37 m) deep. The OpenStreetMap outline measures 311 x 264 ft. Say "about 300 ft across". | [link](https://www.nps.gov/places/000/grand-prismatic-spring.htm) |
| colour | midway | The centre is about 189 F (87 C), too hot for colour-making microbes. Deep clear water scatters blue light. | [link](https://www.smithsonianmag.com/travel/science-behind-yellowstones-rainbow-hot-spring-180950483/) |
| colour | midway | Yellow ring: about 165 F (74 C). Synechococcus lives at its upper limit and makes carotenoids as sunscreen. | [link](https://www.smithsonianmag.com/travel/science-behind-yellowstones-rainbow-hot-spring-180950483/) |
| colour | midway | Orange ring: about 149 F (65 C). Synechococcus with Chloroflexi. | [link](https://www.smithsonianmag.com/travel/science-behind-yellowstones-rainbow-hot-spring-180950483/) |
| colour | midway | Outer red-brown ring: about 131 F (55 C). The most varied community. | [link](https://www.smithsonianmag.com/travel/science-behind-yellowstones-rainbow-hot-spring-180950483/) |
| colour | midway | Less winter sun means less carotenoid, so the rings turn greener. | [link](https://www.smithsonianmag.com/travel/science-behind-yellowstones-rainbow-hot-spring-180950483/) |
| colour | park | NPS temperature ranges: Synechococcus 52-74 C (green), Phormidium 35-57 C (orange), Oscillatoria 36-45 C (orange), Calothrix 30-45 C (dark brown), Chloroflexus 35-85 C (green), Thermocrinis 40-79 C (pink, red or orange streamers; NPS pages differ). | [link](https://www.nps.gov/yell/learn/nature/thermophilic-bacteria.htm) |
| hydrothermal | midway | Excelsior crater is 200 x 300 ft and sends more than 4,000 gal a minute to the Firehole River. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| hydrothermal | norris | Norris is the hottest and most changeable basin. A drill hole measured 459 F (237 C) at 1,087 ft. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| colour | norris | Silica or clay makes the acid water milky. Iron oxides, arsenic and cyanobacteria make the reds. Cyanidium glows green. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| hydrothermal | park | More than 10,000 hydrothermal features, more than 500 of them geysers. Water boils at about 199 F (93 C) here. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| history | west-thumb | Visitors once cooked trout in Fishing Cone on the line. It is now prohibited. It erupted to 40 ft in 1919. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| hydrothermal | west-thumb | Abyss Pool is about 53 ft deep; Black Pool 35-40 ft. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| geology | park | Three giant eruptions: 2.1 million, 1.3 million and 631,000 years ago. The last made the 30 x 45 mile caldera. | [link](https://www.nps.gov/yell/learn/nature/volcano.htm) |
| geology | west-thumb | West Thumb is a smaller crater inside the caldera, about 174,000 years old. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| geology | park | The last lava flowed about 70,000 years ago. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| geology | mammoth | Mammoth lies outside the caldera. Its water dissolves limestone and lays it down as travertine. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| geology | washburn | Washburn is half of a volcano about 50 million years old. The eruption 631,000 years ago took the other half. The 2026 handbook gives 10,219 ft in its text and 10,243 ft on its map. Use 10,243: the lidar surface at the tee is 10,250 ft. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| history | washburn | The fire lookout is staffed from mid-June to the end of the fire season. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| geology | canyon | Lower Falls 308 ft, Upper Falls 109 ft, Tower Fall 132 ft. The canyon is about 20 miles long and more than 1,000 ft deep. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| geology | canyon | Hot water changed the iron in the rhyolite. That made the yellows and reds. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| geology | hayden | Ice dammed the river and made a lake here. Its clay bed holds water, so few trees grow. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| history | hayden | Associated Tribes have asked for the valley to be named Buffalo People's Valley. In 2022 Mount Doane became First Peoples Mountain. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| geology | west-thumb | Yellowstone Lake: 131.7 square miles, about 430 ft deep. A swimmer lasts 20-30 minutes. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| fire | park | In 1988 fire touched 793,880 acres, 36% of the park. A quarter inch of snow on 11 September ended it. | [link](https://www.nps.gov/yell/learn/nature/1988-fires.htm) |
| fire | park | Serotinous lodgepole cones open at about 113 F, so fire plants the next forest. | [link](https://www.nps.gov/yell/learn/nature/ecological-consequences-of-fire.htm) |
| history | park | "Tribes feared the geysers" is a myth. NPS and USGS both reject it. Archaeology and oral history show long use of the geyser basins. | [link](https://www.nps.gov/articles/archeology-debunkingthemyth-fear-of-yellowstone.htm) |
| history | park | People have lived here for more than 11,000 years. 27 Tribes are formally associated with the park. | [link](https://www.nps.gov/yell/learn/historyculture/associatedtribes.htm) |
| history | park | The Tukudika, or Mountain Shoshone, lived here all year. They were forced out in the late 1800s. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| history | park | Obsidian from the Cliff was traded as far as Ohio about 1,800 years ago. It is a National Historic Landmark. Leave it where it lies. | [link](https://www.npshistory.com/publications/yell/handbook/2026.pdf) |
| history | park | In 1877 the Nez Perce crossed the park while the US Army pursued them. | [link](https://www.nps.gov/yell/learn/historyculture/flightnezperce.htm) |
| wildlife | west-thumb | After lake trout came, cutthroat fell. Ospreys, otters and bears lost a food; eagles turned to other prey. | [link](https://pmc.ncbi.nlm.nih.gov/articles/PMC6426464/) |
| golf | cascade-meadows | In 1958 the park concessioner listed "building a golf course on Cascade Creek Meadows" among ideas for study. No evidence was found that it was built. | [link](https://www.govinfo.gov/content/pkg/GOVPUB-I29-PURL-gpo177264/pdf/GOVPUB-I29-PURL-gpo177264.pdf) |

### Writing about people

- Say Tribes "are associated with" the park, in the present tense. Name the Tribe. Credit stories to the people who tell them.
- Do not retell the Kiowa or Crow stories in the game. Say that they exist and link to the Tribe or to NPS.
- Never use sacred places, Tribal names or cultural objects as hazards, rewards or collectibles.
- "Tribes feared the geysers" is a myth. [NPS](https://www.nps.gov/articles/archeology-debunkingthemyth-fear-of-yellowstone.htm) and [USGS](https://www.usgs.gov/observatories/yvo/news/indigenous-people-were-never-afraid-yellowstone) both reject it. Never repeat it as fact.

## 7. Park rules as golf rules

| Park rule | Golf rule | Source |
|---|---|---|
| Stay 25 yards from bison, elk and all other wildlife; 100 yards from bears, wolves and cougars. | Ball at rest inside the distance: free drop outside it. The herd remembers. | [link](https://www.nps.gov/yell/planyourvisit/safety.htm) |
| Stay on boardwalks and trails in thermal areas. Never touch the water or runoff. | Sinter, mats and hot pools are out of play: one stroke, drop at the nearest safe point. | [link](https://www.nps.gov/yell/planyourvisit/safety.htm) |
| Yellowstone rule 36 CFR 7.13(j): in thermal areas, and in the canyon between the Upper Falls and Inspiration Point, foot travel must stay on boardwalks and marked trails. | No free-roam walking off the hole in thermal areas or the canyon. The Red Rock hole breaks this rule in real life; the disclaimer covers it. | [link](https://www.ecfr.gov/current/title-36/chapter-I/part-7/section-7.13) |
| Never throw or roll objects into thermal features, canyons or down hillsides (36 CFR 2.1(a)(3)). | The opening card says so: shots like these would break this rule in the real park. | [link](https://www.ecfr.gov/current/title-36/chapter-I/part-2/section-2.1) |
| Never feed wildlife (36 CFR 2.2(a)(2)). | No items can be left on the course. | [link](https://www.ecfr.gov/current/title-36/chapter-I/part-2/section-2.2) |
| Leave natural and cultural objects where they are. | The journal records; the player never collects. | [link](https://www.ecfr.gov/current/title-36/chapter-I/part-2/section-2.1) |

The 100-yard rule for cougars is on the NPS safety page; the 2026 handbook names only bears and wolves. Precedent: a person who hit a golf ball into the Grand Canyon in 2022 was fined ([golf.com](https://golf.com/news/grand-canyon-golf-stunt-fine/)). Do not name them. The canyon and thermal-area rule is park-specific: [36 CFR 7.13(j)](https://www.ecfr.gov/current/title-36/chapter-I/part-7/section-7.13).

## 8. Was there ever a golf course?

Not that this search could find. In 1958 the Yellowstone Park Company listed "building a golf course on Cascade Creek Meadows" among ideas for a consulting firm. The superintendent's approach to protecting the park conflicted with such plans ([Culpin 2003, p. 108](https://www.govinfo.gov/content/pkg/GOVPUB-I29-PURL-gpo177264/pdf/GOVPUB-I29-PURL-gpo177264.pdf)). Placing it at the GNIS "Cascade Meadows" is an inference. Three searches found no course at Mammoth, only an informal disc-golf course for employees ([DGCourseReview](https://dgcoursereview.com/courses/mammoth-ridges-dgc.4199)).

Show this text on first run:

> A work of fiction. Golf is not permitted in Yellowstone National Park, and leaving the boardwalk or hitting objects into canyons or thermal features is dangerous and illegal. Not affiliated with or endorsed by the National Park Service or any Tribe.

## 9. Checks

### How

- **Elevation:** 52 tee, landing and green points compared with the USGS point service (`epqs.nationalmap.gov`, 1 m source). Largest difference 0.16 m.
- **Distance:** every length recomputed as a WGS84 geodesic from the coordinates above.
- **Placement:** for each of the 42 course points and the three alternates: slope within 5 m, height range on a 6 m ring, distance to the nearest OpenStreetMap water, spring, cliff, path, road and building, then a look at the aerial photo. OpenStreetMap lines can be 3-8 m off the photo, so the photo decided.
- **Facts:** checked against NPS and USGS pages, the 2026 NPS handbook, the eCFR and the cited papers.

### Placement results

Clear points are in the JSON only (`placement_checks`). These need care:

| Site | Point | Verdict | Slope | Why |
|---|---|---|---|---|
| midway | green | caution | 2.2% | thin runoff traces across the south half: lift the pad |
| norris | tee blue | caution | 14.7% | 15% ground, 5 m from a walkway: deck |
| norris | tee white | caution | 16.9% | 17% ground, 6.6 m from the walkway in the photo: deck |
| norris | tee red | caution | 0.9% | bare sinter, 19 m from a hot spring: deck |
| mammoth | tee gold | caution | 1.4% | on dry travertine of Cleopatra Terrace |
| mammoth | tee blue | caution | 2.9% | on dry travertine of Cleopatra Terrace |
| mammoth | tee red | caution | 4.7% | on dry travertine of Minerva Terrace |
| mammoth | landing1 | caution | 6.6% | on dry travertine of Minerva Terrace |
| lamar | tee gold | caution | 0.5% | dry gravel side channel: floods in spring |
| lamar | tee blue | caution | 0.4% | dry gravel side channel: floods in spring |
| lamar | green | caution | 1.6% | old channel swale: raise it |
| canyon | tee gold | caution | 11.6% | natural knoll 8 m wide, path 8 m west and rim 4-5 m east: deck |
| canyon | green | caution | 3.1% | bench about 35 x 9 m, wooded; 40-80% walls beyond it |
| tower | tee gold | fail | 5.9% | on the Yellowstone River Overlook path |
| tower | green | fail | 9.0% | 5 m from a path |
| great-fountain | tee gold | caution | 2.1% | 10 m from Firehole Lake Drive |
| great-fountain | green | fail | 2.0% | inside an OpenStreetMap wetland |

No course tee, landing or green is now in water, in a spring, on a path or in a building. Seven points were moved or replaced:

| Point | Problem found | Fix |
|---|---|---|
| Canyon green, gold, blue, white | Green on the real viewing platform, 46-58% slope at the river edge | New hole from Lookout Point to a natural bench |
| Old Faithful gold | In a hot runoff channel | Moved 12 m to a dry bench; hole is 446 yd, was 458 |
| Old Faithful white | 6 m from Myriad Creek | Moved 5 m; 9 m clear |
| Washburn gold | Pad touched the lookout building | Moved 10 m north on the paved platform |
| Hayden blue | On the Grand Loop Road | Moved to the far bank; 499 yd |
| Norris white | On the walkway | Moved 6 m; still 17% ground |
| West Thumb blue | Boardwalk crossed the pad | Moved 12 m; 152 yd |

### Facts changed

- Hayden river crossings are 91-163 and 451-518 yd (were 112-155 and 466-510). The river is about 70 yd wide there, not 40-45.
- Lamar river band is 441-512 yd (was 459-505). The "side channel at 411-437" and "braids at 149-245" are not in the 2024 photo.
- Splendid is dormant since 1997, not "rare, irregular".
- Grand: half of eruptions pause at 8-9 min and restart; they do not stop.
- Clepsydra to Fountain is now confirmed by NPS. Fan and Mortar is now sourced to NPS.
- Echinus woke in February 2026 and is active again now. The old 114 min figure covered three days in February only.
- Giant erupted 14 times in the year, not 12.
- Old Faithful height is 106-184 ft (was 180).
- Mount Washburn: 10,243 ft on the handbook map, 10,219 ft in its text. The lidar supports 10,243.
- Grand Prismatic: no source for the 370 ft figure. Two facts pointed at an NPS page that does not contain them; links fixed.
- Pronghorn count is for 2024, not spring 2025. The 64-84% fall is in the number of black bears at streams, not visits.
- The food chain has three links, not five, and ospreys and otters do not eat elk calves.
- 36 CFR 7.13(j) added: it bans leaving the walkway in thermal areas and in the canyon from the Upper Falls to Inspiration Point.

## 10. Not confirmed

- Links Morning-Fountain, West Triplet-Grand and Giantess-Beehive.
- Beehive's Indicator height and lead time, Comet and Brilliant Pool links: Wikipedia only.
- Ring temperatures at Grand Prismatic come from Smithsonian Magazine, not a measurement paper.
- Light, wind and season notes marked "designer note" or "common knowledge".
- White Dome height and interval, Grotto height: no current NPS figure found.
- Condition of the Boiling River trail today.
- NPS Management Policies wording on golf courses: the document could not be fetched.
- Cascade Creek Meadows (1958) being the same place as Cascade Meadows (GNIS).
- How long the current Echinus active spell will last. Leave it out of the clock, or show it as "active now".
- Morning Geyser NPS page: read as a search extract only, the site timed out.
- The bear and elk-calf step: the paper offers it as a likely effect, not a measured one.
- A search extract of a US government history says plans for "golf links and tennis courts" in the park came to nothing. The document could not be opened, so its title, date and page are unknown.
- Pads at the 13 candidate, practice and excluded sites were not checked against buildings, paths or water.
- River and runoff positions after August 2024.
