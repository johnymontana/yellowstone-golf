# The nine holes

Par 35. Every hole sits on the real 1 m lidar ground at its real place; only turf, tees, greens and bunkers are added.

| # | id | Name | Place | Par | Yards (gold / red) | Bold line and safe line |
|---|---|---|---|---|---|---|
| 1 | upper-basin | Firehole | Upper Geyser Basin | 4 | 400 / 356 | Follow the river's two bends for a shorter second, or play right into the meadow and take a long iron with Old Faithful behind the flag. When Beehive erupts, its steam drifts across the straight line |
| 2 | midway | Prismatic | Midway Geyser Basin | 4 | 490 / 255 | From the bluff, 66 m down over the Firehole to turf on white sinter. Long of the green is Grand Prismatic |
| 3 | norris | Porcelain | Porcelain Basin, Norris | 3 | 214 / 145 | Carry the milk-blue pools to the flag, or land on the apron short and left and chip |
| 4 | mammoth | Liberty Cap | Mammoth Hot Springs | 4 | 438 / 334 | Meadow across the road, or straight over a roof and a bunker to a green on travertine |
| 5 | lamar | Braids | Lamar Valley | 5 | 551 / 461 | One river crossing: from the tee, with the second, or with the third |
| 6 | washburn | Lookout | Mount Washburn | 4 | 427 / 377 | An iron to the next knob, or over the saddle to the crest |
| 7 | lower-falls | Red Rock | Grand Canyon of the Yellowstone | 3 | 161 / 147 | 71 m down from Lookout Point to a terrace on the canyon wall, Lower Falls behind the flag. The sand on the right holds a careful shot |
| 8 | hayden | Slow Water | Hayden Valley | 5 | 581 / 411 | Two crossings of the Yellowstone. The cape line gives a chance at the green in two |
| 9 | west-thumb | Home Water | West Thumb, Yellowstone Lake | 3 | 202 / 121 | Between Abyss Pool and Black Pool to a headland in the lake, or the turf short and left |

Only the river, the pools and the ground decide where a hole can go. Each routing was chosen from several that were measured on the lidar: slope, carry, line of sight from every tee, and the sun at the hole's own date and hour.

## Designing a hole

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
| `geysers` | `{id, name, at, height, style}` for vents that erupt; `id` is the slug used in the graph (`old-faithful`) |
| `falls` | `{name, top:[x,z,y], bottom:[x,z,y], width}` |
| `steam` | extra steam sources `{at, radius, rate}` |
| `rock` | what steep ground is made of, in the square and in the near ring: `[{poly, kind, from?, to?, strength?, tint?}]`. `kind`: `basalt` (upright columns), `rhyolite` (yellow, pink and rust buttresses), `tuff` (tan, jointed blocks), `calcite` (white and sulphur yellow), `andesite` (dark ledges with rubble between them). `from`, `to`: only between these elevations, for a band in a wall. `strength` 0-1: how much of the photograph it covers. `tint` [r, g, b] multiplies its colours. A later entry lies over an earlier one; 24 at most, four over one another. Only slopes above about 30 degrees change, so a polygon may be generous and take in flat ground, turf and trees. The hole gains a fetch of 0.8 MB (2 MB at high quality), shared by all holes with rock |
| `snow` | 0-1: old snow in the hollows and on the north sides of the mountains in the rings, from about 2,700 m up. It also ends the woods of the near ring at the tree line (2,820 to 2,960 m) |
| `sector` | `{at: [x, z], size}`: a square of finer survey for a mountain that stands 1 to 4 km away and is looked at. Edges on multiples of 512 m inside the near ring (2,048 m from the middle) and of 1,024 m outside it. `rocks.py --id <id>` fetches it, once, before `bake.py`. About 1.5 MB for 3 km; phones at the lowest quality do not fetch it |
| `wildlife` | `{species, at, radius, count}`, the herd's usual place |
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

### Lessons from the pilot (Midway)

- An elevated tee needs its front edge near the brink, or the pad hides the hole. Check at eye height 1.7 m from the ball, not from above.
- A turf edge straight onto white sinter looks like a real desert course. Turf in a forest needs a wider opening than it seems on the plan: 25 m half width or more including rough.
- The sheet's photo shows cars and steam; the baker removes both.
