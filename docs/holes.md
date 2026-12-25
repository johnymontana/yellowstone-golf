# The eighteen holes

Par 71. Every hole sits on the real 1 m lidar ground at its real place; only turf, tees, greens and bunkers are added. Lengths are measured by the bake and stand in one place, `public/holes/index.json`; the game reads them there, and no document repeats them.

**Out**, par 35, once round the figure of eight that the park's roads make:

| # | id | Name | Place | Par | Bold line and safe line |
|---|---|---|---|---|---|
| 1 | upper-basin | Firehole | Upper Geyser Basin | 4 | Follow the river's two bends for a shorter second, or play right into the meadow and take a long iron with Old Faithful behind the flag. When Beehive erupts, its steam drifts across the straight line |
| 2 | midway | Prismatic | Midway Geyser Basin | 4 | From the bluff, 66 m down over the Firehole to turf on white sinter. Long of the green is Grand Prismatic |
| 3 | norris | Porcelain | Porcelain Basin, Norris | 3 | Carry the milk-blue pools to the flag, or land on the apron short and left and chip |
| 4 | mammoth | Liberty Cap | Mammoth Hot Springs | 4 | Meadow across the road, or straight over a roof and a bunker to a green on travertine |
| 5 | lamar | Braids | Lamar Valley | 5 | One river crossing: from the tee, with the second, or with the third |
| 6 | washburn | Lookout | Mount Washburn | 4 | An iron to the next knob, or over the saddle to the crest |
| 7 | lower-falls | Red Rock | Grand Canyon of the Yellowstone | 3 | 71 m down from Lookout Point to a terrace on the canyon wall, Lower Falls behind the flag. The sand on the right holds a careful shot |
| 8 | hayden | Slow Water | Hayden Valley | 5 | Two crossings of the Yellowstone. The cape line gives a chance at the green in two |
| 9 | west-thumb | Home Water | West Thumb, Yellowstone Lake | 3 | Between Abyss Pool and Black Pool to a headland in the lake, or the turf short and left |

**In**, par 36, begins where the ninth ends and comes home to where the first began:

| # | id | Name | Place | Par | Bold line and safe line |
|---|---|---|---|---|---|
| 10 | lake-butte | Lake Butte | Lake Butte, Yellowstone Lake | 4 | 150 m down from a burnt brow to a plain beside the lake, more than on any other hole. A ridge of dune sand splits the fairway: along the bluff the second is a short iron to the headland, the wide side keeps the lake at a distance and leaves a longer one |
| 11 | south-rim | Artist's Rim | South Rim, Grand Canyon of the Yellowstone | 4 | Over the gulf of the canyon to a meadow on its edge, Lower Falls beside the line. A wedge over sand is left, down to a green on the brink. What goes right or long is in the canyon |
| 12 | tower-fall | Tower Fall | Tower Creek | 3 | A wedge 40 m down to a shelf in the bend of Tower Creek, the fall and its needles of rock behind the flag. The bank on the left feeds a ball down to the turf; what goes right or long is in the creek |
| 13 | narrows | The Narrows | Calcite Springs, The Narrows of the Yellowstone | 4 | 130 m down to the Yellowstone, between columns of basalt and the white slope of Calcite Springs. An iron to the meadow and the second over the river, or a driver straight at the green on the far bar |
| 14 | thunderer | The Thunderer | Soda Butte Creek | 5 | A flat meadow under one wall of a mountain. A dry channel of dark sand crosses before the green: carry it with the second, or lay up in its bend for a short iron |
| 15 | golden-gate | Golden Gate | Golden Gate Canyon, Swan Lake Flat | 5 | Beside the viaduct and Rustic Falls to a shelf in the gap of pale rock. From there a long wood straight at the green, or a lay-up by the creek and a pitch out onto the high plain |
| 16 | fairy-falls | Fairy Falls | Fairy Falls | 3 | All carry, over a wet meadow to a terrace below the fall. The tongue in front is safe and leaves a chip up; the shelf behind the sand has the fall straight above the flag |
| 17 | riverside | Morning Glory | Riverside Geyser, Firehole River | 4 | A full drive past Riverside Geyser cuts the bend of the river and leaves a pitch to a green near Morning Glory Pool. The shorter way goes over to the old loop road first and has the river to cross again |
| 18 | old-faithful-inn | Old Faithful | Observation Point, Upper Geyser Basin | 4 | 74 m down from Observation Point, Old Faithful behind the flag all the way. A ball that stays up on the brow leaves a long second over the Firehole; a drive that runs on down the slope leaves a short iron |

A round goes over all eighteen, over one of the two nines, or over holes the player chooses. Holes 1, 17 and 18 share one basin and are walked between; 7 and 11 look into the same canyon from its two rims. Everything else is a drive.

Only the river, the pools and the ground decide where a hole can go. Each routing was chosen from several that were measured on the lidar: slope, carry, line of sight from every tee, and the sun at the hole's own date and hour.

## Designing a hole

![From public data to a playable hole, in four steps shown on the ground at Midway Geyser Basin: fetch survey data and photographs, derive trees and kinds of ground, bake the hole designed by hand into the land, draw its map. The finished files and the park's content, written by hand, become a graph that is checked on every change.](diagrams/land.nifdi.svg)

`tools/geo/fetch.py --id <id> --lon <lon> --lat <lat>` gets the raw data and `derive.py --id <id>` sorts it into ground, trees, water and cover. `fetch.py --far` gets the 200 km around the park once, for the mountains on the skyline. The raw square is in `$YGOLF_CACHE/<id>/`, and `sheet.png` there is the drawing board: 1024 x 1024 m, grid every 100 m, contours, elevations and names. World frame: metres from the centre, x east, z **south**, compass headings.

The design is one file, `tools/geo/holes/<id>.json` (`midway.json` is the model). Then `bake.py --id <id> --plan-only` (about 20 s) writes `plan.png` to the cache, and the full `bake.py --id <id>` (about 60 s) writes the playable hole to `public/holes/<id>/`. When only the name, the place or the blurb has changed, `bake.py --id <id> --words` takes them over and leaves the ground as it is.

| Field | Meaning |
|---|---|
| `tees` | gold (back), blue, white, red: `at` [x,z], `yaw` compass heading of play, `w`, `l` size in metres, `lift` above the ground, `blend` metres of shoulder. `deck: true` builds a timber deck on posts there instead, for ground over 12 % or wet ground: turf in a frame of boards, steps to the ground, a rail behind the player and over a drop of more than half a metre, and a low log along the other edges over a drop, so that no post stands before the ball, the line or the sight from any tee; 6 x 4.6 m look right, 4 x 4.4 m is the least; `lift` 0.35 to 0.8, or `elev` for the height of its boards |
| `path` | after the tee: landing spot(s), then the middle of the green. A par 3 has only the green. The caddie looks for places to aim at along this line first |
| `fairways` | list of `{line: [[x, z, halfWidth], ...]}`, a smooth ribbon; several are allowed (islands, split fairways) |
| `green` | `poly` 6-9 points (a closed smooth curve, 450-700 m2), `tilt` [compass direction it falls toward, percent], `lift`, optional `elev`, `bumps` [[x,z,radius,height]], `tiers` [{at,az,h,w}], `pins` 4 positions at least 4 m from the edge, `blend` |
| `bunkers` | `{poly, depth, waste?}` 0.6-1.8 m. With `waste: true` the sand lies `depth` below the ground as it is, up its banks and over its humps, for a dry channel or a dune; without, it is a bowl with a level floor |
| `sand` | `pale`, `black` (obsidian, geyser basins) or `ochre` (rhyolite) |
| `raise` | [[x, z, radius, height]] broad landforms; use rarely and gently |
| `shelves` | `[{poly, tilt, keep, blend}]`: a piece of bank eased toward a plane, for a place where a ball is dropped beside water and could not be stood to. `tilt` [compass direction it falls toward, percent]; the plane lies at the mean height of what it replaces, `keep` (0.2) is the share of the old relief that stays and `blend` (5) the metres over which it joins the ground |
| `clear` | `[{line: [[x,z,halfWidth],...]}]` corridors without trees |
| `rim` | height in metres of a low bank just outside fairways and green, built only where the ground falls away from them. For ridges, where a rolling ball would be lost |
| `sight` | `{name, at:[x,z,y], from:[x,z,y], hold, turn, look, way}`: what people travel here to see. It has the first 3 seconds of the hole to itself (`hold`), seen from `from`, or from above the gold tee if that is missing. `look: [x,z,y]`: the opening looks there and not at `at`, for something at the start of the hole that play leaves behind. `way: [[x,z,y], ...]`: from the opening the lens goes on by these points and joins the line of play beside the last one, without a cut. Both need `from`. At the ball the lens turns by up to `turn` degrees (8 if missing) and tilts until it stands in the picture; where that is not enough it looks over at it once and comes back. It is behind the green when the ball is in |
| `canyon` | `{below, drop?}`: a gorge beside play. Nobody climbs after a ball that lies below the elevation `below`. It costs a stroke and is dropped at `drop` [x, z], or without one on the nearest fairway or at the brink it went over. Without the field that is so 30 m below both the player and the flag. Keep `below` under everything that is mown |
| `posts` | `[[x,z], ...]`: striped posts, 5 m tall with a ball on top, to aim at where a tee does not see its landing area. On the line of play, at the landing or on the brow before it |
| `geysers` | `{id, name, at, height, style}` for vents that erupt; `id` is the slug used in the graph (`old-faithful`). `lean: {az, deg}` for a jet that does not stand straight: compass heading and degrees from upright, wind adds to it. `due` for the one geyser that a hole is about: with `"tee"` it is at work when people arrive, for one that lasts as long as the hole; with `"green"` it is at work in the opening view, one interval passes in the dark before the tee shot, and it goes again as the ball comes to the green, or by itself at the end of the window that the board gives |
| `falls` | `{name, top:[x,z,y], bottom:[x,z,y], width}`. Measure the lip and the foot on the 1 m survey: `top` where the bed breaks away, `bottom` where the water meets the pool, both on the line the water takes. Under 6 m wide, or with a `style`, it is drawn as single gouts and threads: `"ribbon"` falls free and then runs down what rock it meets, `"stepped"` runs over ledges all the way. `foot`: width at the bottom, where it has spread |
| `current` | the river: `{color:[r,g,b], speed, weed, white, grain}`, each optional. Linear albedo of deep water (deep green `[0.03,0.085,0.07]`), metres a second on the surface, 0-1 for a clear shallow stream over stones and weed. Where a river breaks white comes from the slope of its bed; `white` 0-1 takes some of it away. `grain` 0.5 or 0.25: waves and foam of half or a quarter of the size, for a creek |
| `surf` | `true` for small waves that break along the shore of a lake, seen and heard |
| `pools` | `{at, radius, steam}`: a hot pool one can walk up to, drawn as a blue throat in rings of green, yellow and orange. `steam` 0-1 against other springs of its size |
| `landmarks` | `[{model, name, at, yaw, radius, height}]`: what stands alone and lidar at 1 m cannot draw. A ball bounces off it. `liberty-cap`, `fishing-cone`, `beehive`: cones from `landmarks.glb`. `spire_a`, `spire_b`, `spire_c`: pinnacles of breccia from `stone.glb`, stretched to `radius` (2.8 to 5 m) and `height` (8 to 20 m); their tip stands where the highest echo of the laser came from within 1.5 m of `at`, or at `top` (elevation), and the bake takes the stump below away. `pillar`: the rock at the Golden Gate. `viaduct`: its road follows `line`, from shelf to shelf on an even grade. `guardwall`: a low wall of rubble along `line` |
| `walks` | `[{line, half, rail}]`: boardwalks read from the survey, `half` metres to each side. They take the place of mapped ones within 12 m, which can be metres off at a cliff |
| `asphalt` | `true`: the mapped roads and car parks get their asphalt and gravel shoulders, on the level bed that the survey shows beside the mapped line. For a hole whose road is part of the picture |
| `benches` | `[[[x,z],[x,z]]]`: long seats without a back, beside those the map knows |
| `bridges` | `[{at, width}]`: a mapped footbridge within 8 m of `at` that was built for a road gets this width and the park's masonry |
| `steam` | extra steam sources `{at, radius, rate}` |
| `rock` | what steep ground is made of, in the square and in the near ring: `[{poly, kind, from?, to?, strength?, tint?}]`. `kind`: `basalt` (upright columns), `rhyolite` (yellow, pink and rust buttresses), `tuff` (tan, jointed blocks), `calcite` (white and sulphur yellow), `andesite` (dark ledges with rubble between them), `breccia` (grey-brown rubble of old volcanoes in upright pillars, as at Tower Fall), `scree` (a bare slope of sand and stones without a wall). `from`, `to`: only between these elevations, for a band in a wall. `strength` 0-1: how much of the photograph it covers. `tint` [r, g, b] multiplies its colours. A later entry lies over an earlier one; 24 at most, four over one another. Walls begin at about 45 degrees. Below them bare slopes from about 25 degrees on get sand and stones and keep the colour of the photograph, so a polygon may be generous and take in flat ground, turf and trees. Fallen blocks are scattered below the walls, away from everything mown. The hole fetches two sheets for each kind, one of them the same for most: 0.35 MB (1.1 MB at high quality) with one kind, and about half of that for each further one |
| `snow` | 0-1: old snow in the hollows and on the north sides of the mountains in the rings, from about 2,700 m up. It also ends the woods of the near ring at the tree line (2,820 to 2,960 m) |
| `sector` | `{at: [x, z], size}`: a square of finer survey for a mountain that stands 1 to 4 km away and is looked at. Edges on multiples of 512 m inside the near ring (2,048 m from the middle) and of 1,024 m outside it. `rocks.py --id <id>` fetches it, once, before `bake.py`. About 1.5 MB for 3 km; phones at the lowest quality do not fetch it |
| `wildlife` | `{species, at, radius, count}`, the herd's usual place. `bison`, `elk`, `pronghorn` and `bighorn` stand on grass or sage, 12 to 45 m of `radius`, and balls must be played round them; `osprey`, `raven`, `pelican`, `swan` and `crane` are only looked at. A species needs its entry in `content/park.json`, and a herd its range there (`docs/graph.md`) |
| `light` | `date` MM-DD, `time` local daylight time, `mood`: clear, fair, steamy, crisp (steam over the springs, the far side sharp), dramatic, golden, smoky |
| `wind` | `from` compass, `min`, `max` m/s |
| `fill` | `[{poly, y}]`: a stretch of river or lake that the lidar missed, held at a level. `[{line: [[x, z, halfWidth, y], ...]}]`: a creek that runs downhill, level from bank to bank, `y` the height of its water: the lowest point of its bed on the survey and 0.1 to 0.3 m, always falling. It flows and foams where the map has a `waterway` within 14 m |
| `boulders` | `[{line: [[x, z, half], ...], per_100m, size: [least, most]}]`: loose rocks in and beside a creek or river, metres across, seen from the tee too. The large ones lie only in the water. A ball bounces off one on dry land that is more than 0.4 m across |
| `thermal` | `"none"`: pale or orange ground here is rock, gravel or dry grass, not hot crust. A list of polygons: everything inside is hot crust |
| `survey` | how to read the data at this place: `photo` (year of the aerial photo), `gain` (its brightness), `river` (`photo` finds an unmapped river, `snap` moves a mapped one onto its bed), `warp` (where steam bent the photo: pairs of a point on the ground and where the photo shows it). Lamar uses the 2019 photo because the river moved in the flood of June 2022, after the lidar flight |
| `max_trees`, `tree_margin` | limits; default 24000, 5 m. Over the limit the trees that show from tees, landings, green and from a ball in the air stand one by one; the others stand in handfuls, so that the forest stays closed |
| `trees_first` | `[[x, z, radius]]`: trees that must stand one by one whatever the limit does |
| `aspens` | `[{poly, share, per_ha?}]`: the leafiest crowns inside become quaking aspens, up to `share` of all; `per_ha` plants more where fewer stand. Green until late August, gold from about 10 September, bare late in October, by the date in `light` |
| `willows` | `[{poly, per_ha}]`: shrubs 1 to 4 m tall, for the banks of creeks |
| `burnt` | `[{poly, standing, down, young?}]`, trunks per hectare. What the lidar and the photo show comes first: standing snags, and fallen trunks where they lie. Young pines stay, and `young` plants more of them, 1 to 5 m tall: most of what came up after a fire is too low for the lidar. A trunk on the ground stops a rolling ball |
| `driftwood` | `[{line, per_100m}]`: washed wood along a shore |
| `plants` | `{cured, wet: [{poly, pools}], springs, dunes: [{poly}]}`. `cured` 0-1: grass that has turned to straw (about 0.5 early in September, 0.8 at its end), with rabbitbrush and asters; gravel that is no road, trail, river bar or beach then carries thin grass and sagebrush. `wet`: sedge in its greens, dark moss in the hollows, bistort, elephant's head and monkey flowers, `pools` the share under standing water, which costs a ball like any other water. `springs` 0-1: panic grass and monkey flowers where warm ground begins. `dunes`: wild rye |

### What makes a hole good here

- **The place is the reason.** The tee shot should aim at, across or past the thing people travel to see, and the best view should come at the tee or the green.
- **A real choice.** A bold line with a clear reward, a safe line that costs something. State the carry for each. Both must work from every tee for a 200 m driver.
- **Use the ground as it is.** Fairways where the land already allows them (side slope under about 12 %, under 8 % along play in the landing area). Read elevations off the sheet; check slopes with numpy before trusting an area. Greens must be nearly level pads that belong to the terrain, with 1.2 to 2.8 % of fall; no point steeper than 4 %.
- **Fair hazards.** Thermal ground and water are penalties: give 12 m or more of turf or safe ground beside them on the safe side. Never put turf over a hot spring, a boardwalk, a building or the river.
- **Distances** at 2,000 to 3,000 m run 6 to 8 % longer: driver carries about 265 m for a good amateur (190 m from the red tees), 7-iron 160 m. Par 3: 130 to 200 m. Par 4: 330 to 430 m. Par 5: 480 to 570 m from gold.
- **Light sells it.** Pick the hour so that the main view has side or back light with shape in it, and the green is not in the shade of a hill. The baker prints sun azimuth and height.
- **Keep everything at least 25 m inside the square.**

### Showing the sight

- `at` is the top of a mountain, the middle of a waterfall or a spring, or a point far out on a lake; it may lie outside the square. If one of the `falls` or `geysers` stands there, its height is known and the opening view is as wide as it needs to be.
- `from` wants open air: no trunk nearer than 8 m on the way, 3 to 20 m above the ground, something of the hole in the foreground. An upright phone shows 16 to 33 degrees from side to side, so what matters must fit into a narrow column.
- At the ball the lens turns by 8 degrees at most, on a wide screen only for what lies beyond its middle. A sight within 14 degrees of the line of play is seen well on an upright phone, one within 25 degrees on a wide screen. `turn` allows more, but beyond 10 degrees the flag comes close to the edge of an upright phone. With a `turn` of more than 8 the phone also keeps a sight up to 21 degrees off, near the edge of the picture, and where that sight lies deep below the tee the lens rises until the edge of the tee no longer hides it. It can stand up to 27 degrees above the horizon.
- What is farther off gets a look of its own (`src/game/glances.ts`): a second after the player has come to the tee, and once more on the green, the lens goes up, turns to it, and comes back after two seconds. Any touch ends it. A geyser at rest gets none; when it erupts, the lens turns to it once for each eruption, for six seconds. It needs a free line from within 10 m above the ball to the upper half of the sight: keep trees off it.
- In flight the lens keeps a fall behind the green in the picture. When the ball is in, a famous pool within 90 m of the flag comes before the sight, and an inn beside the sight is taken into the picture.
- `tests/camera.test.ts` knows by name every tee from which the flag or the landing area is hidden. The list is exact: it fails for a new one, and also for one that is hidden no longer.

### Lessons from the pilot (Midway)

- An elevated tee needs its front edge near the brink, or the pad hides the hole. Check at eye height 1.7 m from the ball, not from above.
- A turf edge straight onto white sinter looks like a real desert course. Turf in a forest needs a wider opening than it seems on the plan: 25 m half width or more including rough.
- The sheet's photo shows cars and steam; the baker removes both, and on the later holes the pale lines of fallen trunks, which it lays in the round.
