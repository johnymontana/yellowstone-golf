# The nine holes

Par 35. Every hole sits on the real 1 m lidar ground at its real place; only turf, tees, greens and bunkers are added.

| # | id | Name | Place | Par | Idea |
|---|---|---|---|---|---|
| 1 | upper-basin | | Upper Geyser Basin | 4 | Old Faithful and the Inn |
| 2 | midway | Prismatic | Midway Geyser Basin | 4 | From Midway Bluff over the Firehole to turf on white sinter, Grand Prismatic behind the green |
| 3 | norris | | Porcelain Basin, Norris | 3 | Over acid milk-blue pools |
| 4 | mammoth | | Mammoth Hot Springs | 4 | Down past the travertine terraces |
| 5 | lamar | | Lamar Valley | 5 | River bends, bison, the biggest sky |
| 6 | washburn | | Mount Washburn | 4 | Alpine ridge, the whole caldera below |
| 7 | lower-falls | | Grand Canyon of the Yellowstone | 3 | Along the rim, Lower Falls behind the flag |
| 8 | hayden | | Hayden Valley | 5 | Old lake bed, sage swells, elk and cranes |
| 9 | west-thumb | | West Thumb, Yellowstone Lake | 3 | Home beside the lake and Fishing Cone |

## Designing a hole

`tools/geo/fetch.py` and `derive.py` have run for all nine; the raw square is in `$YGOLF_CACHE/<id>/` and `sheet.png` there is the drawing board: 1024 x 1024 m, grid every 100 m, contours, elevations and names. World frame: metres from the centre, x east, z **south**, compass headings.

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
| `geysers` | `{id, name, at, height, style}` for vents that erupt; `id` is the slug used in the graph (`old-faithful`) |
| `falls` | `{name, top:[x,z,y], bottom:[x,z,y], width}` |
| `steam` | extra steam sources `{at, radius, rate}` |
| `wildlife` | `{species, at, radius, count}`, the herd's usual place |
| `light` | `date` MM-DD, `time` local daylight time, `mood`: clear, fair, steamy, dramatic, golden, smoky |
| `wind` | `from` compass, `min`, `max` m/s |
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
