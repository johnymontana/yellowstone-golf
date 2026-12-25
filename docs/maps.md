# The maps

Two maps, both after the park maps Tom Patterson made for the National Park Service: relief that whispers, cool shadows and warm light, quiet natural colours, one blue for all water, and type that sits on soft ground instead of outlines. `docs/research/patterson-cartography.md` holds the measurements this work follows.

| Map | Pictures and data | Drawn by | Shown by |
|---|---|---|---|
| The park | `public/maps/` | `tools/maps/park.py` | `createParkMap` |
| A hole | `public/holes/<id>/map.webp`, `map-wide.webp`, `map.json` | `tools/maps/hole.py` | `createHoleMap` |

No picture contains lettering. Names, roads, marks and distances are data. They are drawn at the size of the screen, so they stay sharp at every scale and can be chosen for it.

## The park map

The sheet is a square of 4096 pixels in Web Mercator, about 32 m of ground to a pixel. `frame` in `public/maps/park.json` says where it lies, and `toSheet()` in `src/ui/map/geo.ts` turns longitude and latitude into a sheet pixel.

There are two drawings of the same ground.

- **The painted map** (`park-*.webp`): elevation from 3DEP, land cover from the 1970s and today, lakes with darker margins, the green ribbon along the boundary, the glow of the caldera rim. Outside the park a light veil lies over the colours. `park-far.webp` continues it for wide windows.
- **The survey sheet** (`survey-*.webp`): the same relief in about a million pencil hachures on paper, with engraved water lines in the lakes.

The player starts with the survey sheet. Colour soaks in around every hole and find they have been to, and along the road between two holes in a row. A button shows the painted map as a whole.

Roads, rivers, boundaries and the places of the names come from the official park map, which is in the public domain. `linework.py` reads them out of its PDF and fits them to the ground (median error 26 m). The names we letter, and the scale at which each appears, are listed in `tools/maps/names.py`; `PLACES` there has those of the holes' own places that the official map leaves out, by longitude and latitude. The relief, the colours and all the drawing are ours. The arrowhead, the park service's fonts and its page design are not used.

### Marks that lie close together

The first tee of hole 17 is under two kilometres from the green of 18, less than the width of a mark on a phone. `src/ui/map/leads.ts` therefore gives the marks their places afresh at every scale. A mark stands on its hole where there is room. Where there is none it moves out by the least that lets all of them be read and touched, with a thin line back to a dot at the true place, as on a printed map. No two lines cross, none runs under another mark, and a mark goes home as soon as the map is large enough. This is done only when the scale has changed by a tenth: for 18 holes it takes 4 to 6 ms of processor time on one core of a server at the scale of the whole park, and under 2 ms further in. Holes that are not part of the round chosen have pale marks in the same places.

Build the map once; it only changes when the style does:

```sh
export YGOLF_CACHE=/path/to/cache
python tools/maps/fetch.py                          # into the cache, which grows to about 260 MB
python tools/maps/linework.py                       # needs PyMuPDF
python tools/maps/park.py --only colour far         # about a minute
python tools/maps/park.py --only survey             # about a minute
python tools/maps/park.py --only data               # park.json
```

Python needs numpy, scipy, Pillow, rasterio and shapely. `--preview DIR` writes PNG files to a folder instead.

## The hole maps

`hole.py` reads the finished hole, not the raw survey. The plate therefore shows the same turf, the same trees in the same places, and the same pools as the 3D course. **Run it after every bake:**

```sh
python tools/maps/hole.py --all          # every hole whose plate is missing or out of date
python tools/maps/hole.py --id midway    # one hole
```

What it draws, from the ground up: soft colours for each kind of ground with the markings of the aerial photograph; thermal ground and hot pools in their real colours; mown turf; relief from the 1 m survey; contours every metre, firmer every five; sand; water; roads, trails and boardwalks; tees that are timber decks; the shadow and then the crown of every tree, aspens in their September gold; trunks on burnt ground, as a faint grain; buildings and falls.

Where the design says what the rock is (`rock`), bare ground takes the light tone of that kind and more of the photograph's own colours, so that the canyon is yellow and basalt is grey. A brown lip marks where flat ground breaks off into a wall. Needles of rock are small from above; a long pointed shadow says how tall they are. The viaduct has the firm edges of a bridge and throws its shadow on the slope.

The sheet is as large as the hole needs with some country round it. A fall, a geyser or another `sight`, and the viaduct, are taken onto it when they stand within 160 m of play. What lies farther off is on the wide picture. A creek that the map draws as one long straight line is led along the lowest ground beside it. The names in `map.json` begin with what the hole is named for, however small it is; a lake has its name out on the water, inside the sheet. A mapped creek is not drawn over a green, and a river without any water surface in the survey, such as Soda Butte Creek among its gravel, is drawn as a line where the map has it.

The picture has north at the top. The page turns it so that play runs up. The light is set for that: it falls from the upper left of the screen, not from the north-west. Otherwise hills on holes that play south would look like hollows.

`map.json` holds, in metres of the hole's frame:

- `bearing`: the compass direction that points up the page
- `map` and `wide`: where the two pictures lie
- `labels`: names with rank, and a point or a line to run along
- `hazards`: near and far edge on the line of play, and `carry` from each tee as `[to reach, to clear]`
- `landings`: landing areas with distance from each tee, elevation, and what is left
- `green`: middle, depth, width, and height difference
- `made`: a check number of the bake it was drawn from

At run time the component adds what depends on the moment: distances from the ball, water on the line of the shot, play lines, herds with the room to give them, closures, earlier rounds. It also draws the green as an inset with contours every 10 cm and arrows that point downhill, from the hole's own surface. Zoom in, and the map itself turns into that sheet.

## Using the components

```ts
import { createHoleMap, createParkMap, loadMapFonts } from './ui/map/index.ts';

await loadMapFonts();
const park = createParkMap(element, { holes, onPick, onEntry, units });
park.setExplored(ids);
park.setRoute('midway', 'norris', 0.4);

const plate = createHoleMap(element, { hole, units });
plate.setBall([12, -40]);
plate.onTarget = (at) => plate.setAim(at);
```

The element needs a size of its own. The map fills it and follows its changes. Call `destroy()` when it goes.

Drag, pinch, wheel and double tap move the map. With the keyboard: arrows, plus and minus; on the park map Tab goes from hole to hole; on a hole map Shift with an arrow moves the aim.

Lettering rules live in `src/ui/map/type.ts`. The important name goes first, no two names touch, none is cut by the edge of the window, the name of a river moves along it when something lies on its middle, and none is smaller than 12 pixels. On a hole the place it is famous for comes before every other name (`famous` in `src/ui/map/hole.ts`: the `sight` of the hole and what the hole is called after). If it lies outside the window, its name stands at the edge with an arrow that points there. A lake is named wherever the window has water enough, and the inset of the green leaves a corner with a famous place in it if another is free. Below 700 pixels of width the play lines carry no names on the map; the list under it has them. To try the maps alone, run `npx vite` and open `/src/dev/map.html`; its script lists the parameters.

## Fonts

`tools/maps/fonts.py` fetches Noto Sans, National Park and Source Serif 4, keeps their Latin letters, and writes `public/fonts/` with the licences. All three are under the SIL Open Font License. It needs fonttools and brotli.
