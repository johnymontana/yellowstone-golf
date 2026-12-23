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
| 10 | lake-butte | Lake Butte | Lake Butte, Yellowstone Lake | 4 | 150 m down among the grey trunks of the 2003 fires to a shelf over the lake. The brave side is the edge of the bluff; the trees' side costs a longer second |
| 11 | south-rim | Artist's Rim | South Rim, Grand Canyon of the Yellowstone | 4 | Carry the corner of the canyon to a strip along the rim, or stay on the plateau and play a longer second without sight of the falls |
| 12 | tower-fall | Tower Fall | Tower Creek | 3 | A short iron down between the towers. The creek runs in front and on the left, where the fall is; the middle right is safe |
| 13 | narrows | The Narrows | Calcite Springs, The Narrows of the Yellowstone | 4 | Down to the floor of the gorge and over the river to a green under the columns of basalt. A tee shot close to the river shortens the carry |
| 14 | thunderer | The Thunderer | Soda Butte Creek | 5 | Flat meadow under one wall of a mountain. Dry channels of the creek cross the way: carry them for a green in two, or lay up in between |
| 15 | golden-gate | Golden Gate | Golden Gate Canyon, Swan Lake Flat | 5 | Out of the canyon beside the viaduct and up through the gate. A shoulder over the road gives a chance at the green in two; the bench on the right does not |
| 16 | fairy-falls | Fairy Falls | Fairy Falls | 3 | A thin fall of 60 m drops behind the flag. The pool and its creek guard the near side, the young forest the far one |
| 17 | riverside | Morning Glory | Riverside Geyser, Firehole River | 4 | Over the river past Riverside's leaning column: the narrow north end of the bend leaves a short second, the wide south end a long one. When the geyser plays, the straight way is shut |
| 18 | old-faithful-inn | Old Faithful | Observation Point, Upper Geyser Basin | 4 | Down from the lookout to a meadow, then over the edge and the river to a green in front of Old Faithful. From the brow one sees the flag; short of it is safe and blind |

A round goes over all eighteen, over one of the two nines, or over holes the player chooses. Holes 1, 17 and 18 share one basin and are walked between; 7 and 11 look into the same canyon from its two rims. Everything else is a drive.

Only the river, the pools and the ground decide where a hole can go. Each routing was chosen from several that were measured on the lidar: slope, carry, line of sight from every tee, and the sun at the hole's own date and hour.

## Designing a hole

![From public data to a playable hole, in four steps shown on the ground at Midway Geyser Basin: fetch survey data and photographs, derive trees and kinds of ground, bake the hole designed by hand into the land, draw its map. The finished files and the park's content, written by hand, become a graph that is checked on every change.](diagrams/land.nifdi.svg)

`tools/geo/fetch.py --id <id> --lon <lon> --lat <lat>` gets the raw data and `derive.py --id <id>` sorts it into ground, trees, water and cover. `fetch.py --far` gets the 200 km around the park once, for the mountains on the skyline. The raw square is in `$YGOLF_CACHE/<id>/`, and `sheet.png` there is the drawing board: 1024 x 1024 m, grid every 100 m, contours, elevations and names. World frame: metres from the centre, x east, z **south**, compass headings.

The design is one file, `tools/geo/holes/<id>.json` (`midway.json` is the model). Then `bake.py --id <id> --plan-only` (about 20 s) writes `plan.png` to the cache, and the full `bake.py --id <id>` (about 60 s) writes the playable hole to `public/holes/<id>/`.

| Field | Meaning |
|---|---|
| `tees` | gold (back), blue, white, red: `at` [x,z], `yaw` compass heading of play, `w`, `l` size in metres, `lift` above the ground, `blend` metres of shoulder |
| `path` | after the tee: landing spot(s), then the middle of the green. A par 3 has only the green |
| `fairways` | list of `{line: [[x, z, halfWidth], ...]}`, a smooth ribbon; several are allowed (islands, split fairways) |
| `green` | `poly` 6-9 points (a closed smooth curve, 450-700 m2), `tilt` [compass direction it falls toward, percent], `lift`, optional `elev`, `bumps` [[x,z,radius,height]], `tiers` [{at,az,h,w}], `pins` 4 positions at least 4 m from the edge, `blend` |
| `bunkers` | `{poly, depth}` 0.6-1.8 m |
| `sand` | `pale`, `black` (obsidian, geyser basins) or `ochre` (rhyolite) |
| `raise` | [[x, z, radius, height]] broad landforms; use rarely and gently |
| `clear` | `[{line: [[x,z,halfWidth],...]}]` corridors without trees |
| `rim` | height in metres of a low bank just outside fairways and green, built only where the ground falls away from them. For ridges, where a rolling ball would be lost |
| `landmarks` | `[{model, name, at, yaw, radius, height}]`: a cone or pillar from `public/models/landmarks.glb` that lidar at 1 m cannot draw. A ball bounces off it |
| `sight` | `{name, at:[x,z,y], from:[x,z,y], hold}`: what people travel here to see. It has the first 3 seconds of the hole to itself (`hold`), seen from `from`, or from above the gold tee if that is missing. At the ball the lens turns and tilts until it stands in the picture, and it is behind the green when the ball is in |
| `posts` | `[[x,z], ...]`: striped posts, 5 m tall with a ball on top, to aim at where a tee does not see its landing area. On the line of play, at the landing or on the brow before it |
| `geysers` | `{id, name, at, height, style}` for vents that erupt; `id` is the slug used in the graph (`old-faithful`). `lean: {az, deg}` for a jet that does not stand straight: compass heading and degrees from upright, wind adds to it. `due: "tee"` lets it go one to three minutes after the player comes to the tee, `due: "green"` as the ball comes to the green, or after eight to eleven minutes for a player who takes longer |
| `falls` | `{name, top:[x,z,y], bottom:[x,z,y], width}`. Measure the lip and the foot on the 1 m survey: `top` where the bed breaks away, `bottom` where the water meets the pool, both on the line the water takes. Under 6 m wide, or with a `style`, it is drawn as single gouts and threads: `"ribbon"` falls free and then runs down what rock it meets, `"stepped"` runs over ledges all the way. `foot`: width at the bottom, where it has spread |
| `current` | the river: `{color:[r,g,b], speed, weed, white}`, each optional. Linear albedo of deep water (deep green `[0.03,0.085,0.07]`), metres a second on the surface, 0-1 for a clear shallow stream over stones and weed. Where a river breaks white comes from the slope of its bed; `white` 0-1 takes some of it away |
| `surf` | `true` for small waves that break along the shore of a lake, seen and heard |
| `pools` | `{at, radius, steam}`: a hot pool one can walk up to, drawn as a blue throat in rings of green, yellow and orange. `steam` 0-1 against other springs of its size |
| `steam` | extra steam sources `{at, radius, rate}` |
| `wildlife` | `{species, at, radius, count}`, the herd's usual place. `bison`, `elk`, `pronghorn` and `bighorn` stand on grass or sage, 12 to 45 m of `radius`, and balls must be played round them; `osprey`, `raven`, `pelican`, `swan` and `crane` are only looked at. A species needs its entry in `content/park.json`, and a herd its range there (`docs/graph.md`) |
| `light` | `date` MM-DD, `time` local daylight time, `mood`: clear, fair, steamy, dramatic, golden, smoky |
| `wind` | `from` compass, `min`, `max` m/s |
| `fill` | `[{poly, y}]`: a stretch of river or lake that the lidar missed, held at a level |
| `thermal` | `"none"`: pale or orange ground here is rock, gravel or dry grass, not hot crust. A list of polygons: everything inside is hot crust |
| `survey` | how to read the data at this place: `photo` (year of the aerial photo), `gain` (its brightness), `river` (`photo` finds an unmapped river, `snap` moves a mapped one onto its bed), `warp` (where steam bent the photo: pairs of a point on the ground and where the photo shows it). Lamar uses the 2019 photo because the river moved in the flood of June 2022, after the lidar flight |
| `max_trees`, `tree_margin` | limits; default 24000, 5 m |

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
- At the ball the lens turns by no more than 6 degrees, and only on an upright phone. A sight within 12 degrees of the line of play is seen well there, one beyond 20 degrees is not seen at all. It can stand up to 27 degrees above the horizon.
- `tests/camera.test.ts` knows by name every tee from which the flag or the landing area is hidden. The list is exact: it fails for a new one, and also for one that is hidden no longer.

### Lessons from the pilot (Midway)

- An elevated tee needs its front edge near the brink, or the pad hides the hole. Check at eye height 1.7 m from the ball, not from above.
- A turf edge straight onto white sinter looks like a real desert course. Turf in a forest needs a wider opening than it seems on the plan: 25 m half width or more including rough.
- The sheet's photo shows cars and steam; the baker removes both.
