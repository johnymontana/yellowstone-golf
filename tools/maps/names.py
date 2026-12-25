"""Names of the park map: which of the official map's names we letter, in what style, and how soon they appear.

Text and positions come from the official map (linework.py). A "/" breaks the line. Levels: 1 always, 2 and 3 on
the whole-park view when there is room, 4 to 6 on the way in.
"""
from __future__ import annotations

import re

import numpy as np

from frame import MAIN
from linework import sheet

NAMES: dict[str, dict[int, str]] = {
    "village": {1: "Mammoth Hot Springs; Old Faithful; Canyon Village; Tower-Roosevelt; Norris; Madison; West Thumb",
                2: "Fishing Bridge; Lake Village; Grant Village", 3: "Bridge Bay"},
    "town": {2: "West/Yellowstone; Gardiner", 3: "Cooke/City", 4: "Silver/Gate; Jardine"},
    "entrance": {3: "North Entrance; Northeast Entrance; West/Entrance; East Entrance; South Entrance"},
    "poi": {4: "Roosevelt Lodge; Obsidian Cliff; Sheepeater Cliff; Lake Butte/Overlook",
            5: "Petrified Tree; Roosevelt Arch; Yellowstone/Natural Bridge; Bechler; Washburn/Hot Springs/Overlook; Two/Ribbons"},
    "pass": {4: "Dunraven Pass; Craig Pass; Sylvan Pass; Golden/Gate", 5: "Colter Pass; Eagle Pass"},
    "bigwater": {1: "YELLOWSTONE/LAKE", 3: "WEST/THUMB; LEWIS/LAKE"},
    "watercurve": {2: "SHOSHONE+LAKE", 3: "SOUTH ARM; SOUTHEAST ARM; JACKSON LAKE; HEART LAKE; Flat Mountain Arm", 4: "Hebgen Lake", 5: "Mary Bay; Sedge Bay"},
    "lake": {5: "Swan/Lake; Trout Lake; Sylvan/Lake; Eleanor/Lake; Delusion/Lake; Riddle/Lake; Goose/Lake; Grizzly/Lake; Mallard/Lake; Beula/Lake; De Lacy/Lakes; Isa/Lake;"
                " Mary/Lake; Beach/Lake; Trail/Lake; White/Lake; Buffalo/Lake; Summit/Lake; Hering/Lake; Grassy Lake/Reservoir",
             6: "Blacktail/Pond; McBride/Lake; Floating/Island/Lake; Phantom/Lake; Ranger/Lake; Ice/Lake; Wolf/Lake; Nymph/Lake; Twin/Lakes; Beaver/Lake; Scaup/Lake;"
                " LeHardys/Rapids; Wapiti Lake; Bridger/Lake; Lake of/the Woods; Indian/Lake; Sportsman/Lake"},
    "river": {2: "Yellowstone River", 3: "Lamar River; Madison River; Firehole River; Snake River; Lewis River; Gardner River; Gibbon River",
              4: "Bechler River; Fall River; Gallatin River; Firehole R"},
    "creek": {5: "Slough Creek; Soda Butte Creek; Cache Creek; Pelican Creek; Nez Perce Creek; Tower Creek; Hellroaring Creek; Pebble Creek; Lava Creek; Buffalo Creek; Thorofare Creek;"
                 " Little Firehole River; Grayling Creek; Indian Creek; Panther Creek; North Fork Shoshone River; Stillwater River",
              6: "Gneiss Creek; De Lacy Creek; Fairy Creek; Otter Creek; Alum Creek; Blacktail Deer Cr; Winter Creek; Antelope Creek; Straight Creek; Bear Creek; Boundary Creek; Specimen Creek;"
                 " Fan Creek; Miller Creek; Grouse Creek; Mountain Creek; Chipmunk Creek"},
    "falls": {3: "Lower Falls/Upper Falls", 4: "Gibbon Falls; Firehole Falls; Virginia/Cascade; Lewis Falls", 5: "Fairy/Falls; Mystic/Falls; Kepler/Cascades; Undine/Falls; Union Falls; Cave Falls; Dunanda Falls",
              6: "Moose/Falls; Wraith/Falls; Colonnade Falls"},
    "range": {2: "ABSAROKA; RANGE; GALLATIN", 3: "WASHBURN RANGE; RED MOUNTAINS"},
    "plateau": {3: "CENTRAL PLATEAU; PITCHSTONE PLATEAU; MIRROR PLATEAU; MADISON; PLATEAU; TWO OCEAN PLATEAU",
                4: "BLACKTAIL DEER/PLATEAU; BUFFALO PLATEAU; SPECIMEN RIDGE; MADISON VALLEY; PELICAN VALLEY; CASCADE; CORNER; THE TRIDENT; THE PROMONTORY"},
    "valley": {2: "HAYDEN VALLEY; LAMAR VALLEY", 3: "GRAND CANYON OF THE YELLOWSTONE", 5: "GARDNERS HOLE"},
    "basin": {2: "NORRIS GEYSER BASIN; UPPER GEYSER/BASIN; LOWER GEYSER BASIN; MIDWAY GEYSER BASIN", 3: "WEST THUMB GEYSER BASIN; Mammoth Hot Springs Terraces; Mud Volcano",
              4: "Biscuit Basin; Black Sand Geyser Basin"},
    "geyser": {4: "Old Faithful Geyser; Grand Prismatic Spring; Great Fountain Geyser; Steamboat Geyser", 5: "Fountain Paint Pot; Artists/Paintpots; Roaring Mountain; Sulphur Caldron; Lone Star/Geyser; Monument/Geyser Basin; Beryl Spring"},
    "peak": {3: "Mount Washburn; Electric Peak; Eagle Peak; Mount/Sheridan", 4: "Mount Holmes; Bunsen/Peak; Avalanche Peak; The/Thunderer; Mount Everts; Mount Haynes; Mount/Langford; Quadrant/Mountain; Abiathar/Peak; Colter/Peak",
             5: "National Park/Mountain; Little Quadrant/Mountain; Hellroaring/Mountain; Antler/Peak; Dome Mountain; Observation Peak; Prospect Peak; Mount Hancock; Grizzly Peak; Pelican/Cone; Mount/Stevenson;"
                " First Peoples/Mountain; Top Notch Peak; Reservation Peak; Mount Schurz; Table/Mountain; Turret/Mountain; Overlook/Mountain; Parker Peak; Saddle/Mountain; Pollux Peak; Castor Peak; Cody Peak;"
                " Pyramid Peak; Cache Mountain; Druid Peak; Mount/Norris; Barronette/Peak"},
    "island": {5: "Stevenson/Island; Dot/Island; Frank/Island", 6: "Steamboat/Point"},
    "forest": {3: "SHOSHONE/NATIONAL/FOREST; CUSTER-/GALLATIN/NATIONAL/FOREST; CARIBOU-/TARGHEE/NATIONAL/FOREST; BRIDGER - TETON/NATIONAL FOREST; CUSTER - GALLATIN/NATIONAL FOREST;"
               " CUSTER - GALLATIN NATIONAL FOREST; SHOSHONE NATIONAL FOREST"},
    "wild": {4: "LEE/METCALF/WILDERNESS; NORTH/ABSAROKA/WILDERNESS; WASHAKIE WILDERNESS; TETON WILDERNESS; WINEGAR/HOLE/WILDERNESS; JEDEDIAH/SMITH/WILDERNESS; ABSAROKA - BEARTOOTH WILDERNESS"},
    "nps": {2: "GRAND TETON/NATIONAL PARK", 4: "JOHN D./ROCKEFELLER, JR./MEMORIAL PARKWAY"},
    "drive": {5: "Blacktail Plateau Drive; Grassy Lake Road; Ashton-Flagg Ranch Road", 6: "Fountain Flat Drive; Firehole Canyon Drive; Firehole Lake Drive; Gull/Point/Drive; Old Yellowstone Trail"},
    "state": {4: "IDAHO; WYOMING; MONTANA"},
    "divide": {4: "CONTINENTAL DIVIDE"},
    "caldera": {4: "APPROXIMATE CALDERA BOUNDARY"},
}
#: Names the lettering runs together with a neighbour: middle of the words, in page points.
EXTRA = [("lake", 5, "Turbid Lake", 829, 721), ("lake", 5, "Indian/Pond", 747, 719), ("lake", 6, "Cascade/Lake", 581, 475), ("lake", 6, "Grebe/Lake", 545, 477),
         ("park", 1, "YELLOWSTONE", 505, 608), ("park", 1, "NATIONAL", 719, 608), ("park", 1, "PARK", 919, 608)]
#: Places of the holes that the official map leaves out, a fall whose name must stay beside its mark, and a name in two lines on a bend: longitude and latitude, and on which side the name goes first. A side of None sets it over the place.
PLACES = [("poi", 5, "Artist Point", -110.4794, 44.7213, "r"), ("poi", 6, "Observation/Point", -110.8244, 44.4647, "r"), ("poi", 6, "Old Faithful/Inn", -110.8310, 44.4598, "b"),
          ("geyser", 5, "Calcite/Springs", -110.3953, 44.9052, "l"), ("geyser", 6, "Riverside/Geyser", -110.8409, 44.4735, "r"), ("geyser", 6, "Morning Glory/Pool", -110.8435, 44.4751, "l"),
          ("peak", 5, "Twin Buttes", -110.8819, 44.5355, "l"), ("falls", 6, "Rustic/Falls", -110.7240, 44.9345, None), ("falls", 4, "Tower Fall", -110.3869, 44.8937, "r"), ("valley", 5, "WILLOW/PARK", -110.7494, 44.8658, None),
          ("valley", 5, "THE/NARROWS", -110.3830, 44.9130, None),
          ("valley", 6, "SWAN LAKE/FLAT", -110.7660, 44.9250, None)]
#: Where the villages are, longitude and latitude: the official map marks their buildings, not the place.
VILLAGES = {"Mammoth Hot Springs": (-110.7009, 44.9766), "Old Faithful": (-110.8281, 44.4605), "Canyon Village": (-110.4915, 44.7355), "Tower-Roosevelt": (-110.4160, 44.9163),
            "Norris": (-110.6970, 44.7268), "Madison": (-110.8612, 44.6457), "West Thumb": (-110.5735, 44.4157), "Fishing Bridge": (-110.3730, 44.5645), "Lake Village": (-110.4005, 44.5503),
            "Grant Village": (-110.5570, 44.3930), "Bridge Bay": (-110.4340, 44.5341)}
#: The official map sets its dots for hot ground where there is room for them, or leaves them out. These stand where the place is.
SITES = {"Grand Prismatic Spring": (-110.8382, 44.5250), "MIDWAY GEYSER BASIN": (-110.8382, 44.5250), "UPPER GEYSER/BASIN": (-110.8372, 44.4664), "NORRIS GEYSER BASIN": (-110.7040, 44.7262),
         "Steamboat Geyser": (-110.7030, 44.7235), "Beryl Spring": (-110.7507, 44.6786)}
#: Abbreviations of the official map, written out.
WRITTEN = {"Blacktail Deer Cr": "Blacktail Deer Creek", "Firehole R": "Firehole River"}
#: Names written in parts far apart: they show together or not at all.
PARTED = [("park", ["YELLOWSTONE", "NATIONAL", "PARK"]), ("range", ["GALLATIN", "RANGE"]), ("range", ["ABSAROKA", "RANGE"]), ("plateau", ["MADISON", "PLATEAU"]), ("plateau", ["CASCADE", "CORNER"])]
#: The dots that go with a class of name, and how far they may be from it in points.
DOT = {"peak": ("peak", 34), "town": ("town", 24), "geyser": ("thermal", 30), "basin": ("thermal", 26), "poi": ("place", 26), "pass": ("place", 40)}

bare = lambda s: re.sub(r"[\s|/+]", "", s).replace("\ufb01", "fi")


site = lambda name: [round(v, 1) for v in MAIN.lonlat(*SITES[name])]


def hot(dots, labels, room=24):
    """The dots for hot ground: those of the official map, but at SITES and PLACES the true place instead of the one next to it."""
    own = [list(p) for p in dict.fromkeys([tuple(site(n)) for n in SITES] + [tuple(round(v, 1) for v in MAIN.lonlat(lon, lat)) for k, _, _, lon, lat, _ in PLACES if k == "geyser"])]
    named = [q.get("d") for q in labels]
    return [p for p in dots["thermal"] if p in named or all(np.hypot(p[0] - q[0], p[1] - q[1]) > room for q in own)] + own


def resample(p, n):
    p = np.asarray(p, float)
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    t = np.linspace(0, d[-1], n)
    return np.c_[np.interp(t, d, p[:, 0]), np.interp(t, d, p[:, 1])]


def lettered(text, dots, pt):
    """Labels for park.json. `text` as linework.py wrote it, `pt` sheet pixels per point."""
    out, used = [], set()
    keys = [bare(g["t"]) for g in text]

    def find(name, k):
        """Every run of up to four consecutive groups that spells the name."""
        want, hits = bare(name), []
        for i in range(len(text)):
            s = ""
            for n in range(4):
                if i + n >= len(text):
                    break
                s += keys[i + n]
                if s == want:
                    if not used & set(range(i, i + n + 1)) and len({text[j]["size"] for j in range(i, i + n + 1)}) == 1:
                        hits.append(range(i, i + n + 1))
                    break
                if not want.startswith(s):
                    break
        return hits

    table = [(k, level, name.strip()) for k, levels in NAMES.items() for level, names in levels.items() for name in names.split(";") if name.strip()]
    # Longest first: "Mount Norris" must claim its words before "Norris" does.
    for k, level, name in sorted(table, key=lambda r: -len(bare(r[2]))):
        # The same words can name a campground and a river, or stand in one line and in three.
        blue = k in ("bigwater", "watercurve", "lake", "river", "creek", "falls")
        lines = name.count("/") + 1
        hits = [h for h in find(name, k) if (text[h[0]]["color"] == "#0096cc") == blue and (k != "village" or text[h[0]]["size"] > 9)]
        hits = [h for h in hits if not all(text[i]["flat"] for i in h) or len(rows([text[i] for i in h])) == lines]
        if not hits:
            print("not on the official map:", k, name)
        for h in hits:
            used |= set(h)
            lab = label(k, level, name, [text[i] for i in h], dots, pt)
            nxt = text[h[-1] + 1]["t"] if h[-1] + 1 < len(text) else ""
            m = re.match(r"\s*(\d+)\s?ft", nxt)
            if m and k in ("peak", "pass", "falls", "village", "entrance", "poi"):
                lab["ft"] = int(m[1])
            if k == "village":
                lab["d"] = [round(v, 1) for v in MAIN.lonlat(*VILLAGES[name])]
            if name in SITES:
                lab["d"] = site(name)
            lab["t"] = WRITTEN.get(name, lab["t"])
            out.append(lab)
    for k, level, name, x, y in EXTRA:
        out.append(dict(k=k, l=level, t=name, p=[round(v, 1) for v in sheet(x, y)]))
    for k, level, name, lon, lat, side in PLACES:
        x, y = MAIN.lonlat(lon, lat)
        dx, dy = dict(r=(40, 0), l=(-40, 0), t=(0, -30), b=(0, 30)).get(side, (0, 0))
        out.append(dict(k=k, l=level, t=name, p=[round(x + dx, 1), round(y + dy, 1)]) | (dict(d=[round(x, 1), round(y, 1)]) if side else {}))
    # Outside the park the official map repeats a gate's name with the way to it: keep the one at the gate.
    gate = {}
    for q in [q for q in out if q["k"] == "entrance"]:
        old = gate.setdefault(q["t"], q)
        if old is not q:
            far = max(old, q, key=lambda r: abs(r["p"][0] - MAIN.w / 2) + abs(r["p"][1] - MAIN.h / 2))
            out.remove(far)
            gate[q["t"]] = q if far is old else old
    for n, (k, words) in enumerate(PARTED):
        first, *rest = [[q for q in out if q["k"] == k and q["t"] == w and "g" not in q] for w in words]
        for i, a in enumerate(first):
            a["g"] = f"{n}.{i}"
            for more in rest:
                mid = lambda q: np.mean(q.get("s") or [q["p"]], axis=0)
                near = min((q for q in more if "g" not in q), key=lambda q: np.hypot(*(mid(q) - mid(a))))
                near["g"], near["l"] = a["g"], a["l"]
    order = list(NAMES)
    return sorted(out, key=lambda q: (q["l"], order.index(q["k"]) if q["k"] in order else -1, q["t"]))


def rows(g):
    """Baselines of level type, top to bottom: {y: [x, ...]}. The sheet is turned a hair against the page, so allow some drift."""
    out = {}
    for c, x, y in (c for q in g for c in q["glyphs"]):
        if c.strip():
            out.setdefault(next((k for k in out if abs(k - y) < 5), y), []).append(x)
    return dict(sorted(out.items()))


def label(k, level, name, g, dots, pt):
    size = g[0]["size"] * pt
    flat = all(q["flat"] for q in g)
    lab = dict(k=k, l=level, t=name.replace("+", " "))
    glyphs = [c for q in g for c in q["glyphs"] if c[0].strip()]
    if not flat:
        p = np.array([[x, y] for _, x, y in glyphs])
        # Middle of the letters instead of their feet: the runtime centres type on the line.
        t = np.gradient(ni_smooth(p), axis=0)
        t /= np.maximum(np.hypot(*t.T), 1e-6)[:, None]
        p = p + t * size * 0.28 + np.c_[t[:, 1], -t[:, 0]] * size * 0.33
        end = p[-1] + t[-1] * size * 0.3
        p = np.vstack([p[0] - t[0] * size * 0.3, p, end])
        lab["s"] = [[round(float(v), 1) for v in q] for q in resample(ni_smooth(p), min(14, max(4, len(p) // 2)))]
        return lab
    at = rows(g)
    ys = list(at)
    x0, x1 = [min(at[y]) for y in ys], [max(at[y]) + size * 0.55 for y in ys]
    cx, cy = (min(x0) + max(x1)) / 2, (ys[0] + ys[-1]) / 2 - size * 0.33
    lab["p"] = [round(cx, 1), round(cy, 1)]
    if k in DOT:
        name_, reach = DOT[k]
        box = lambda q: np.hypot(max(min(x0) - q[0], 0, q[0] - max(x1)), max(ys[0] - size - q[1], 0, q[1] - ys[-1]))
        near = min(dots.get(name_, []), key=box, default=None)
        if near and box(near) < reach * pt:
            lab["d"] = near
    return lab


def ni_smooth(p, k=1):
    q = p.copy()
    for _ in range(k):
        q[1:-1] = 0.25 * q[:-2] + 0.5 * q[1:-1] + 0.25 * q[2:]
    return q
