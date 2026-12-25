# The graph

The game keeps the park and everything the player does in it as one graph, in an embedded database (Relate 1.7.0, Cypher, compiled to WebAssembly) that runs on the player's own device. This page says what is stored, what is asked, what each question costs, how to add to the content, and, for each question, whether it needs a graph at all.

| File | What it is |
|---|---|
| `src/graph/types.ts` | The contract with the game (`GraphApi`) |
| `src/graph/index.ts` | `createGraph({ units, onChange })` for the browser |
| `src/graph/park.ts` | What to ask, when to write, how an answer is said |
| `src/graph/queries.ts`, `sift.ts` | Every statement, and the patterns for the end of a round |
| `src/graph/client.ts`, `worker.ts`, `engine.ts` | The worker, tabs, recovery |
| `src/graph/store.ts`, `load.ts` | The save as JSON, in and out |
| `content/park.json` | The journal, herds and roads, written by hand |
| `tools/graph/build.mjs` | Holes and `park.json` into `public/graph/content.json` |
| `tools/graph/validate.mjs` | Is that file fit to ship? |

```
node tools/graph/build.mjs       # after any change to a hole or to content/park.json; about a minute for eighteen holes
node tools/graph/validate.mjs    # fails when the file is stale, a hole cannot be played, an entry cannot be found, a claim has no source
npx vitest run tests/graph       # the same code on the real engine, in Node
```

## 1. Rules

- The game never waits for the graph. The engine is fetched after the first playable frame. Before it is up, or if it never comes, every method returns its documented empty value.
- What happens before it is up is not lost. Rounds, strokes, finds and cards are kept in order and written down when the engine comes, also when that takes a second or third try (`boot()` can be called again after a failure). Questions are not kept: they were answered empty. The game keeps the same list on the device (`src/game/diary.ts`), so what was played in a tab that closed before the engine came is told on the next visit.
- Nothing is asked per frame. Questions are asked on arriving at a hole, on reaching the ball, after a stroke, at the end of a hole or round, and when a panel is opened.
- Which zone a ball is in, how far it is, how the wind shifts a club: that is geometry and is done in plain code.
- History is capped (section 6).
- No herd has a leader or a rank.
- Every link says where it comes from: `usgs`, `nps`, `paper`, or `game` when it is made up. The validator refuses a scientific link without an address.

## 2. What is stored

![What the graph holds. The park's part: holes, zones, clubs, grounds, herds, journal entries and reasons. The player's part: player, rounds, cards, shots, events and eruptions. Shots lead from zone to zone, events are about herds and caused by shots, and the player has found journal entries.](diagrams/graph-model.nifdi.svg)

The park, loaded from `content.json`:

| Node | One per | Properties |
|---|---|---|
| `Hole` | hole | number, name, place, par, lon, lat, season, elevation, mapped |
| `Zone` | place a ball can lie: a 20 m cell in the open, a compass sector by the green | hole, kind, name, x, z, toPin, worth (expected strokes from here) |
| `Club` | club | |
| `Feature` | journal entry | name, said, kind, text, source, sourceTitle, lon, lat, starter, everyMin, lastsMin, heightM |
| `Herd` | group of animals | name, count, keep (metres), source |
| `Ground` | place a herd can stand on a hole | hole, x, z, radius, name, land (what grows there) |
| `Reason` | thing the park says about how it works | text, source, sourceTitle |
| `Place` | road junction | name |
| `Meta` | the one record of which content is loaded | version |

| Relationship | Properties |
|---|---|
| `(Zone)-[:PLAYS_TO]->(Zone)` | club, carry, `w` (cost for the reference player: `SKILL` in `src/graph/model.ts`), `mine` (cost for this player), `now` (the same, or null while closed), risk, by (what can close it) |
| `(Zone)-[:NEXT_TO]->(Zone)`, `(Hole)-[:HAS_ZONE]->(Zone)` | |
| `(Feature)-[:INDICATES, SHARES_WATER_WITH, EATS, ...]->(Feature)` | text, source, url, lagMin and lagMax for `INDICATES`; the 34 kinds and their wording are in `park.json` under `kinds` |
| `(Feature)-[:SEEN_AT]->(Hole)` | x, z, r (how near counts as seen) |
| `(Herd)-[:RANGES]->(Hole)` | seasons |
| `(Herd)-[:HOME]->(Ground)`, `(Herd)-[:OF_SPECIES]->(Feature)`, `(Ground)-[:ON_HOLE]->(Hole)` | |
| `(Hole or Place)-[:ROAD]->(Hole or Place)` | miles, foot (true where only a path goes) |
| `(Feature)-[:BECAUSE]->(Reason)-[:BECAUSE]->(Reason)` | why a geyser runs when it does, and what is behind that |
| `(Feature)-[:HABIT]->(Reason)` | why animals of this kind stand where they do: rank, and where given seasons, holes, lands, rut |

What the player adds, which is also what a save file holds:

| Node | Relationships |
|---|---|
| `Player` | `PLAYED` a `Round`; `FOUND {at, hole, how, round, seq}` a `Feature` |
| `Round` | `HAS_CARD` a `Card`, `HAS_SHOT` a `Shot` |
| `Card` | `CARD_OF` a `Hole`, `THEN` the next card |
| `Shot` | `FROM` and `TO` a `Zone`, `WITH` a `Club`, `NEXT` stroke |
| `Eruption` | `OF` a `Feature`, `CAUSED_BY {rel: 'after'}` the eruption that announced it |
| `Event` (`disturbed`, `moved`, `found`) | `ABOUT` a `Herd`, `Ground` or `Feature`; `CAUSED_BY` a `Shot`, `Event` or clue |
| | `(Herd)-[:AT {moved, event, round, held, rut}]->(Ground)`: where a herd is now. `event` is there when a ball sent it; `held` is the round it has stayed there for |
| | `(Zone)-[:TALLY {ground, n, ratio}]->(Club)`: strokes folded away by the cap |

Ids are stable text. A zone's id comes from its place on the ground, not from the order it was found in, so strokes played before a hole is retouched still belong to the right place afterwards. `seq` is a clock that never runs backwards, even when the device clock does.

`CAUSED_BY` always points from what happened to why. "Why?" in the game is one walk along it.

![One answer to "Why?". The player reads: the Hayden bison left Hayden Valley for Midway Geyser Basin, because your ball stopped within twenty-five yards of the bison, because of your 7-iron on Slow Water on Tuesday. Beside it the same three steps as nodes in the graph: two events and a shot, joined by CAUSED_BY.](diagrams/why.nifdi.svg)

## 3. How a hole becomes a graph

`tools/graph/zones.mjs` works on any baked hole; no hole is known by name.

1. **Zones.** The corridor of play is cut into cells by surface, the ground round the green into rings and compass sectors. Ground steeper than 20 degrees gets none, because no ball stays there.
2. **Strokes.** From each zone, for each club that suits the lie, the shot model is sampled 72 times with the flight model the game plays with. Where the balls end gives the cost and the chance of trouble. A ball in the water or below the `canyon` of the hole costs a stroke, as in the game. One that comes down on ground steeper than 20 degrees rolls on to where it is flatter. From a tee 25 m or more above the target the club and its numbers come from the flight itself (`fromTee`), because a ball that falls that far flies further, comes down steeply and hardly runs. If the perfect stroke misses the place by more than a twentieth of the way in the usual wind of the hole (a tenth from fairway to fairway), or ends in water, a longer club is tried; where none does better, or five of twelve strokes of the reference player are lost, the place is left out.
3. **Value iteration** settles what each zone is worth, and from that each stroke's `w`.
4. **Closers.** A stroke is tagged with each geyser and each grazing ground that can close it. On the present holes the herds do most of it: of some 12,300 strokes fewer than 60 pass a geyser, two of them Beehive on hole 1 and all others Riverside on hole 17.
5. **Grounds for herds.** Besides those the hole's designer drew, up to three are added where a herd is in the way of a line shown from the white tee: the sensible one first, then the safe one. The lines are chosen as the game chooses them, and a ground that stands on one without closing it is left out: the player would see an animal in the way and an open line. A place is taken only if a line within half a stroke of the best is left from every tee, also with herds on all the grounds beside the way. No ground reaches a green, or a tee with the distance the park asks for.
6. **A way is kept open.** Only the best strokes from each zone are kept, but always enough of them that a way to the cup is left with any one thing closed, and with any two where the ground allows it. The validator fails if one closure can block a tee. Pairs that would are listed by the build. A tee also keeps its best way for the worst day that the rule for grounds allows: a herd in the way and others on all the grounds beside it (`keepWays`). Those strokes may be among the best on no other day, and without them the check would find a hole that cannot be finished.

At play time `mine` moves `w` by how each club has done for this player, and `now` is `mine` or null. Dijkstra over `now` therefore gives this player's best line around whatever is in the way at the moment.

### Where the herds stand

`src/graph/herds.ts` puts every herd on one of these grounds when a round begins. The round's seed decides, so the Expedition is the same for everyone. Nine of the eighteen holes have a ground in the way of the usual line. `herds.ts` works out how often a herd stands there, so that over the whole course a line from the white tee is closed on arrival on about one hole in three, however many holes there are (a test measures it over 600 seeds). Midway has no herd of its own: one of its neighbours comes by on three days in four. Norris, both holes at the canyon, Tower Fall and Lake Butte have no herd at all, because no page puts one there or because there is no room. On days of the elk rut the elk stand in the way, or as near to it as their holes allow.

A herd that a ball came near goes to another ground of the hole, and to another hole of its range when the round is over. It is still there when the next round begins, whatever the seed says, and until a round with a card has been played; then it goes by the seed again. Going on with a round that was left puts the herds back where they were in it.

"Why?" on a line that is closed by a herd leads to one of two chains: what your ball did, or the first `HABIT` that fits the animal, the hole, its season and the ground, with the park's page as the source.

## 4. Every question the game asks

![When the graph is asked: arriving at a hole, at the ball, after the stroke, holing out, at the end of the round, and when the journal or a "Why?" is opened. While the ball flies nothing is asked.](diagrams/decision-points.nifdi.svg)

Median and worst engine time in milliseconds of processor time, measured in Node 22 on one shared 4-core x86 server, with a save of 878 strokes after 28 full rounds unless marked. **No phone has been measured.** Plan for about four times these numbers, plus roughly a millisecond each way to the worker, and look at the real ones in the graph lens (`graph.timings` keeps the latest statements).

These tables were measured with nine holes. With eighteen the questions about a hole take as long as before, because each of them starts from that hole:

| Median in milliseconds, the same 950 strokes, both runs side by side on a busy server | 9 holes | 18 holes |
|---|---|---|
| Build the store (first start, or new content) | 1,280 | 1,690 |
| Arrive at a hole | 22 | 23 |
| Advice at the ball | 9 | 9 |
| Write a stroke down | 6 | 7 |
| Everything after a hole, most of it the checkpoint | 193 | 317 |
| Everything after a round | 210 | 337 |
| Open the journal | 7 | 11 |
| Roads to all other holes | 1.8 | 3.0 |
| "Why?" | 2.7 | 2.5 |
| Worst: the first arrival at a hole, which loads its zones and strokes | 977 | 1,119 |
| `content.json`, and packed | 378 KB, 115 KB | 782 KB, 238 KB |
| WebAssembly memory after the first round and after 950 strokes | 50, 74 MB | 90, 117 MB |

The last two rows were taken with rough versions of holes 10 to 18. Since then places where no ball stays were left out, and `content.json` has 598 KB, 183 KB packed. The answers come from a worker, so none of this holds up a picture.

"Graph?" is an honest answer: **yes** where the question is about how things hang together and would be painful otherwise; **handy** where it is easier here because the rest is here; **no** where a table or an array would do as well, and it is asked here only because the data already lives here.

### Arriving at a hole

| Question | Median | Worst | Graph? |
|---|---|---|---|
| `mapZones`, `mapPlays`, `mapNear`: load the hole's zones, strokes and neighbours, once per save (1) | 40, 58, 15 | 250, 230, 76 | It is the graph |
| `clubForm`: how each club does for this player | 2.1 | 9.8 | No. An average per club |
| `weigh`: what each stroke costs this player | 6.2 | 9.4 | No. A pass over the edges, done here so that Dijkstra can use the result |
| `herdsOn`: who is here | 0.6 | 1.5 | Handy |
| `shut`: open and close strokes | 5.5 | 6.6 | Handy. Finding the strokes is a scan; what follows from it is not |
| `lastStroke`: where the counting stopped | 0.4 | 4.5 | No |
| `eruptionsOf`: which vents ran in this round | 0.5 | 0.6 | No |
| `signs`: vents that announce another, and when they last ran | 0.6 | 0.7 | **Yes**, small: vent to vent to eruption. The one place where a real link in the ground changes what the player does |
| `traces`: the last three rounds here, as lines on the map | 1.2 | 1.5 | No |

### At the ball

| Question | Median | Worst | Graph? |
|---|---|---|---|
| `shotsHere`: your strokes from this zone and the zones next to it | 1.6 | 3.5 | **Yes**, short: neighbour to stroke to club |
| `shotsLike`: your full strokes from this kind of ground | 3.9 | 8.1 | No |
| `tallies`: the same from rounds folded away | 0.4 | 0.7 | No |
| `puttsLike`: your putts from about this far | 1.2 | 4.8 | No |
| `linesFrom`: for each stroke possible now, the best way on | 0.9 | 2.3 | **Yes.** A shortest path from every neighbour, with some edges missing |
| `linesIfOpen`: the same with nothing closed, to say what is lost and why | 1.1 | 2.4 | **Yes** |
| `fewest`: fewest strokes to the cup, whatever the risk | 0.4 | 1.6 | **Yes** |

### After a stroke

| Question | Median | Worst | Graph? |
|---|---|---|---|
| `shot`: the stroke with its five links, in one commit with all it caused | 2.0 | 5.8 | Handy. An append-only log would store it; the links are what the later questions walk |
| `commit` | 0.4 | 0.6 | |
| `disturb`, `walkAway`: a ball near a herd, and where the herd goes (2) | 1.1, 3.3 | 2.2, 30 | Handy. It writes the causes that "Why?" and the recap read |
| `erupt`: an eruption, tied to the one that announced it (2) | 3.2 | 8.7 | **Yes**, small |
| `find`: write down what was met (2) | 1.5 | 18 | No |
| `findCause`: which earlier find pointed here (2) | 3.2 | 31 | **Yes** |
| `findByShot`: or else which stroke (2) | 0.9 | 19 | Handy |

### Opening something

| Question | Median | Worst | Graph? |
|---|---|---|---|
| `found`, `starters`: the journal | 1.6, 0.8 | 2.3, 1.1 | No |
| `frontier`: things not yet found, one link from things found, with the links as clues | 3.1 | 4.4 | **Yes.** This is the journal. The next clue depends on which things you happened to meet first |
| `why`: from the newest thing that happened, back to the first cause (2) | 1.4 | 3.5 | **Yes.** A chain of unknown length through different kinds of things |
| `whyEruption`, `whyVent`, `shotById` (2) | 1.1, 0.6 | 14, 3.3 | **Yes**, **yes**, no |
| `whyHere`, `whyGeyser`, `reasons`: what the park says about it | not timed | | **Yes**, small: species, habit, ground and hole, then reasons of unknown number |
| `roads`: the way to every other hole | 0.9 | 1.2 | **Yes**, but it is a very small graph. Eighteen holes and ten junctions could be a table |
| `around`, `node`: the lens (2) | 1.0, 0.1 | 16, 0.4 | It shows the graph |

### End of a hole and of a round

| Question | Median | Worst | Graph? |
|---|---|---|---|
| `best` | 0.6 | 1.6 | No |
| `card` | 1.3 | 1.5 | No |
| `checkpoint` | 111 | 125 | Housekeeping |
| `decider`, `firsts`, `before`, `longest`, `foundIn`, `bestStroke`, `told` | 0.6 to 3.0 | | No. Plain sorting and counting |
| The 13 patterns in `sift.ts` | 0.6 to 1.9 | | Some. See below |
| `disturbedIn`, `moveOn` (2) | 0.7, 4.5 | 1.0, 8.1 | Handy: herd, range, season, free ground |
| `herdSpots`, `holdHerds`, `unplace`, `place`, `placed`, `placedFor`: the herds at the start of a round | not timed | | Handy |
| `endRound`, `dropEruptions`, `shotCount` | 0.3 to 1.5 | | No |
| `startRound`, `openRound`, `leaveRounds` | not timed | | No |
| `oldRounds`, `fold`, `foldLongest`, `dropWalks`, `dropShots` | not timed | | No. Only once the cap is reached |
| The save, as 14 statements | 124 in all | 44 for one | Housekeeping |

Of the patterns told at the end of a round, `herd-moved-on` (stroke, event, event, herd, ground, hole), `foretold`, `redemption`, `one-thing-led` and `old-friend` are walks through things of different kinds and are why the recap can say more than a scorecard. `three-good` and `bounce-back` are short chains that an array would hold just as well. `ace`, `rescue`, `hot-club`, `many-grounds`, `long-putt` and `clean-feet` are filters.

(1) First arrival, a cold statement on a busy machine. On a quieter one 100 to 140 and 20 to 40 were also seen for the largest holes.
(2) From a shorter run of three rounds in which many statements ran for the first time; the worst value is that first run.

The caddie and the line on the map can name neighbouring clubs for the same shot. A line is planned from the middle of a zone in still air; the caddie uses the exact distance, the wind and your own strokes. The game then measures the shot and may take another club: `memory` in the advice holds what the graph knows of your full swings with each of the others, so that the caddie speaks of the club in the hand.

**What would be lost without a graph.** Lines that re-route around an eruption or a herd, "Why?", the clues, and five of the recap's sentences. Those are the reasons it is here. Scores, bests, club averages and distances would be as well served by a few arrays, and nobody should copy this design for those alone.

## 5. Where the save lives

![Where the save lives: on disk in OPFS at best, otherwise in memory with copies in IndexedDB, failing that in memory only. Below, what happens when the disk is full, a second tab is open, the engine stops or is not there, or the park has a new version.](diagrams/storage.nifdi.svg)

1. **OPFS**, in the worker. Every committed stroke is on disk when the call returns.
2. **IndexedDB**, when OPFS is missing (Safari's private windows, old browsers): the engine runs in memory and the save is written as JSON after every hole. A stroke played since the last hole is lost with the tab. With OPFS the same JSON is written after each round as a spare copy.
3. **Memory**, when neither works (in a frame with `sandbox="allow-scripts"` alone, for instance, where the worker has to be started from a `data:` address), and from the moment the device has no room left: the store is reopened once, and if the disk refuses again everything goes on in memory, with all strokes so far. `full` is then true, and the game says so once. "Erase everything" also clears the store that is still on the disk.

`storage` says which one it is. The save can be downloaded and read back (`exportSave`, `importSave`); a file that is not one of ours, or is damaged, is refused and nothing changes.

- **New content.** When `content.json` has a new version the store is rebuilt: the save is taken out, the park loaded, the save put back. Strokes from a zone that has gone are tied to the zone that covers the spot now, and a herd whose ground has gone goes home.
- **Two tabs.** One tab holds the store. A second one plays in memory and says so (`tab === 'held'`); `takeOver()` moves the store there and the first tab becomes `paused`.
- **A crash or a hang.** No answer for 12 seconds, or a trap in the engine: the worker is replaced, the store reopened, play goes on. In memory the store is rebuilt from the last save and the writes since. More than five in a row, each within a minute of the last, and the graph gives up quietly.

Checked in headless Chromium against a production build: OPFS start, reload, take-over in both directions, killed worker, a trap, a runaway question, start without OPFS, reload from IndexedDB, reset and import. Not checked: Safari, Firefox, any phone.

## 6. Keeping it small

- At most 1,000 strokes are kept one by one: some 14 rounds of eighteen, or twice as many of nine. Then the oldest rounds are folded into `TALLY` (count and average per zone, ground and club) and their strokes deleted, except those that explain something still told. Cards and discoveries stay.
- Eruptions are kept for one round.
- A save is close to 1 KB per stroke: 796 KB at 878 strokes.
- Zones and the strokes between them are the big part of the park, so a hole's are loaded the first time the player gets there. Building a store, at the first start and after every change of the content, costs about the same for eighteen holes as for nine.
- WebAssembly memory never shrinks. A hole that has been visited takes about 3 MB. It was 74 MB after 26 rounds on nine holes and 117 MB after 13 on eighteen. Two things keep it there: `weigh` writes only what differs, and there is a checkpoint after every hole, in memory mode too. Without them 300 arrivals took it from 30 to 306 MB.

## 7. Adding content

Everything is in `content/park.json`.

**An entry.** Add to `features`:

```json
{
  "id": "castle", "name": "Castle Geyser", "as": "Castle", "kind": "geyser",
  "sites": ["upper-basin"], "at": [-110.8365, 44.4637], "r": 260,
  "source": "castle",
  "hint": "A few words that go with any clue to it.",
  "text": "One to three true sentences."
}
```

- `source` is a key of `sources`; add the page there first, with its title and address. Read the page. If it does not give a figure, neither do we.
- `metric` is the same text for players who have chosen metres. It is needed as soon as `text` holds feet, miles, yards, inches, pounds, acres, gallons or degrees Fahrenheit, and takes the source's own metric figure where the page gives one. A test fails without it. The hint, the first clue and the note of a geyser have no twin, so keep measures out of them.
- `sites` are the places it can be met, by the names under `sites` at the top of the file. A site belongs to the nearest hole within 6 km, so holes can be added, moved or renamed without touching this file.
- `r` is how near counts as seen, in metres. For a mountain it is how far away it can be met: one outside the square of a hole belongs to it while the middle of the hole lies within `r`.
- `starter` is for things a new player can meet without a lead: its text is the first clue. Everything else must be linked to something.
- Give a geyser a `geyser` block. `every: null` means nobody can predict it, and the game will say so.

**A link.** Add to `links`: `[from, kind, to, text, tag, source, lag?]`. The text is what the journal says once both ends are known; as a pair `["… 9 feet …", "… 3 metres …"]` where it needs both measures. The tag is `usgs`, `nps`, `paper` or `game`. `lag` is `[least, most]` minutes, for `INDICATES`.

**A kind of link.** Add to `kinds`: `rel` and `back` are the words read forwards and backwards; `clue` and `clueBack` are what a player reads who has only one end. `{a}` is the end they know. A clue must be true of every link of its kind, and wherever the player happened to meet the end they know: elk are met in Hayden too, so "not far from the elk" would be false for a building in Mammoth. Read it with each link before keeping it.

**A herd.** Add to `herds`, with a source for its range. Ranges name sites and seasons, as published. Every species needs a line in `habits` that fits wherever its herds can stand.

**A road.** `roads` are `[from, to, miles]` between sites and `places`, measured along the road on OpenStreetMap; `places` are the junctions the road page names. A fourth value `"foot"` marks a path: when all of the way to the next hole is walked, the game says "Walk to" and not "Drive to".

**A reason.** Add to `reasons`: `[id, text, source, reason behind it?]`. The text is one step of a "Why?" and follows the word "because"; leave out the last full stop. Then point to it: with `because` in an entry, in `vents` for a geyser that has no entry, or with a line in `habits` (`species`, `reason`, and where it is not always so `sites`, `seasons`, `lands`, `rut`). The first line that fits is the answer, so put the special ones first. Where no page says why, leave it out: the game then offers no "Why?".

Then build, validate, and run the tests. The build refuses to write a file with a problem in it.

**Left out on purpose**, because the sources disagree, are old, or are not ours to tell in a sentence: links between Splendid, Bonita and Daisy and between Grotto and Giant; Obsidian Cliff; almost all of the history of the Tribes associated with the park. These deserve their own words from better sources. The journal tells of one ford, one trail and one camp and names the peoples in the text, as the park does. It sends the player to the Heritage Center at Old Faithful, where people of the Tribes speak for themselves, and it takes back the old tale that they feared the geysers. No entry is called after a Tribe: entries are found and counted, and a people is not a find. The Credits say in the park's words that 27 Tribes are associated with it, and link to its page about them.

**One soft spot.** Beehive's Indicator has a `lag` of 2 to 30 minutes. The USGS page says only "a few minutes", and so does the journal; the wider range decides only whether the game links two eruptions it has seen.

## 8. Traps in the engine

Beyond `docs/research/relate-capabilities.md`:

- A relationship cannot be read after `DELETE` in the same statement, not even inside `CREATE`. Carry its values over in a `WITH` first.
- The log of changes grows in memory mode too. Checkpoint there as well.
- `ANY SHORTEST` towards a set of targets that is not bound yet runs into the time limit.
- One statement per label is about twice as fast as one statement with a list of relationship types when the store also holds thousands of other relationships.
- JSON has one number type: send what must be a float through `toFloat()`.
- A `MATCH` that finds nothing makes the rest of the statement write nothing, and says nothing. `shot` checks its answer for that reason.

## 9. Ask it yourself

**In the game.** The `` ` `` key, or "Look underneath" in the journal, shows the live graph and has a box for Cypher. It reads and does not write, takes at most 300 rows of an answer and shows the first 60, and says how long the engine took. It takes no parameters: put the values in place of `$id` and the like. A hole's strokes are there once you have been to the hole.

**In Node**, on the real engine and the real content, from the root of the repository after `npm ci`. The files are TypeScript, which Node.js runs as they are from version 22.18 on. A stand-in golfer plays three rounds first, so that there is something to remember; that takes about 15 seconds.

```sh
node --input-type=module <<'EOF'
import { readFileSync } from 'node:fs';
import { Atlas } from './src/graph/content.ts';
import { Local } from './src/graph/local.ts';
import { Q } from './src/graph/queries.ts';
import { parkOf, play } from './tools/graph/golfer.ts';

const wasm = readFileSync('node_modules/@relate/relate-wasm/relate_bg.wasm');
const content = JSON.parse(readFileSync('public/graph/content.json', 'utf8'));
const holes = content.holes.map((h) => h.id);
let db;
const park = parkOf(content, wasm, { connect: (hooks) => (db = new Local(wasm, hooks)) });
await park.boot();
const ask = async (cypher, params) => console.log(JSON.stringify(await db.query({ q: 'mine', cypher, params }), null, 1));

for (let seed = 1; seed <= 3; seed++) {
  await park.startRound({ mode: 'loop', holes, tee: 'white', difficulty: 'standard', seed });
  for (const hole of holes) {
    await park.arrive(hole, 0);
    if (seed === 1 && hole === 'lamar') {
      // In this round a band of pronghorn stands on the fairway: the ways from the white tee now, and as if they had left.
      await ask(Q.linesFrom, { from: 'lamar/tee-white', cup: 'lamar/cup' });
      await ask(Q.linesIfOpen, { from: 'lamar/tee-white', cup: 'lamar/cup' });
    }
    const { strokes, putts } = await play(park, new Atlas(content), hole, seed * 100 + holes.indexOf(hole));
    await park.finishHole(hole, strokes, putts);
  }
  await park.finishRound();
}
await ask(Q.why, { id: 'hayden-bison' }); // the last thing that happened to this herd, back to its cause
await ask(Q.frontier); // what the finds point at
EOF
```

`Q` holds the statements of `src/graph/queries.ts` under the names used in section 4. Your own Cypher goes in as text.
