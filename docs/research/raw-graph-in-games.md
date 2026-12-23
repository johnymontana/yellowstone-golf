# Graph and embedded databases in games, and what that means for this one

Researched 2026-12-23. Every Cypher block marked `tested` was run on `@relate/relate-wasm` 1.7.0.
Timings marked **measured** come from this project's container (section 3), not from vendors.
Fact-checked 2026-12-23: every named game, studio and paper was reopened at its cited source. Where a source could
not be opened, the text says so. The Cypher and the section 3 timings were not re-run in that pass.

## 1. Bottom line

1. **Graph-shaped data is everywhere in shipped games. Graph databases are not.** Quest graphs, tech
   trees, navmeshes, NPC relationships and mission generators ship constantly, stored in custom structures,
   tables or an ECS. I found **no shipped commercial game that embeds a property-graph database in its
   client**. That is an absence in my searches, not proof.
2. **Declarative relationship queries inside a shipped client are proven, without a graph DB.** *City of Gangsters*
   (2021) runs its social rules as logic queries over a relationship graph of about 1,200 NPCs. Larian's Osiris
   (*Divinity: Original Sin 2*, *Baldur's Gate 3*) runs story rules on one game-wide fact database that is kept in
   the save. *Versu* (iPad) kept its whole world state in a logic database. **These are the strongest precedents for
   this design** (4.1, 4.7).
3. **Production graph-DB use in games is on the studio or server side.** The best case is *Here Be
   Monsters* (Gamesys, Neo4j): about 8,000 nodes and 40,000 edges, an offline analysis used to price items and
   study quest and monster progression. Live player data stayed in DynamoDB. Others are fraud, collusion and social recommendation,
   and all of those are vendor-reported.
4. **Embedded SQL databases do ship inside games** (Civilization V, Vintage Story, Project Zomboid, Conan
   Exiles) for saves, content and modding. So "embedded DB in a game client" is proven; "embedded *property-graph*
   DB in a game client" is only proven by demos.
5. **The closest technical match is the Relate hackathon games from Nov-Dec 2026.** *Table for Trouble* runs Relate
   WASM in a Web Worker and uses Cypher as its rules engine. Demos, but they prove the technique.
6. **At our size the graph does not buy speed.** A few thousand nodes could be walked in plain JS in under
   a millisecond. It buys: relationship rules as data, *paths as answers* ("why is there a herd on 7?"),
   transactional saves, and one query language shared by game, map, debug tools and CI.
7. **Rule for this game: the graph runs at decision points, never in the frame loop.** Decision points are
   hole load, address, ball at rest, hole end, round end.

### Mechanics to build, in order

| # | Mechanic | Player-visible effect | Pattern | Best evidence for the pattern | Priority |
|---|---|---|---|---|---|
| M1 | Caddie that remembers your shots | Advice cites your own past shots from this ground | 4.1 | B (Valve, Osiris), E (strokes gained) | P0 |
| M2 | Lines of play | 2-3 routes per hole; routes open and close with geysers and herds | 4.2 | E (golf as a stochastic shortest path), B (navmesh, EVE) | P0 |
| M3 | Field journal | Discoveries point at undiscovered ones; reveals the map | 4.3 | B (Outer Wilds) | P0 |
| M4 | Linked geysers | Reading one vent forecasts another | 4.4 | Real USGS science; game use is ours | P0 |
| M5 | "Why?" on any world change | A causal chain back to the exact shot | 4.5 | B (City of Gangsters, CK3 show the reason, one step deep); D (Relate demos, full chain) | P0 (cheap) |
| M6 | Course validator in CI | None directly: no unwinnable hole, no orphan content | 4.6 | **A** (Gamesys), E (Ubisoft), D (SoftLock) | P0 for the build |
| M7 | Wildlife that remembers | Herds displaced by play stay displaced across rounds | 4.7 | B (City of Gangsters, Census), E; **patent caution** | P1 |
| M8 | Story-sifted round recap | The card tells what happened, not just the score | 4.8 | E | P1 |
| M9 | Shared rounds | Import a friend's round as a ghost with its history | 4.9 | None found for file-shared round graphs | P2 |

**Gimmick test, apply to each feature:** (a) does the answer change what the player does next; (b) does it
need two or more hops, or a path as the answer; (c) would removing it be noticed? If (a) or (c) is no, cut
it. If (b) is no, use a `Map` or an array.

## 2. How to read the evidence

| Grade | Meaning |
|---|---|
| **A** | In use at a game company, graph database, described by the people who built it |
| **B** | In shipped games, graph-shaped or fact-database pattern, but **not** a graph database |
| **C** | Production, but vendor-published or press-reported; numbers not independently checked |
| **D** | Demo, hackathon, or unreleased |
| **E** | Academic |

| Claim | Grade | Source |
|---|---|---|
| Gamesys modelled items, recipes, quests, monsters and locations of *Here Be Monsters* in Neo4j to automate balancing. 5,000 items, 800 recipes, 500 locations, 1,500 quests (each "over"); 8,000+ nodes, ~40,000+ edges. **Design-time only**: the author says the analysis "happens statically" | **A** | https://theburningmonk.com/2015/04/modelling-game-economy-with-neo4j/ ; Gamesys named at https://qconlondon.com/london2018/london-2015/presentation/modelling-complex-game-economy-graph-database.html |
| Gamesys also ran its bingo chat and refer-a-friend social graph on Neo4j, and used it to spot referral abuse | C | https://neo4j.com/blog/fraud-detection/gamesys-neo4j-competitive-advantage/ |
| Faceit used Neo4j for friend and tournament recommendation; reports 20% of users joined *special* competitions through recommendations. Faceit is a tournament platform, not a game | C | https://go.neo4j.com/rs/710-RRC-335/images/Neo4j-case-study-Faceit-EN-A4.pdf |
| Zupee moved wallet-anomaly checks from relational to Amazon Neptune; began at 1M+ wallet transactions/day, now 5M+ nodes and edges, under 50 ms "in optimal conditions" | C | https://aws.amazon.com/blogs/database/zupee-implements-amazon-neptune-to-detect-wallet-transaction-anomalies-in-real-time |
| Games24x7 used Neptune to look for collusion among the six players at a rummy table. One sentence in an article marked "Sponsored by AWS"; no numbers | C (weak) | https://www.theregister.com/2022/07/19/how_graph_databases_took_over/ |
| Huuuge Games uses Neptune for player-journey analysis (customer blurb, no detail) | C (weak) | https://aws.amazon.com/neptune/customers/ |
| *Proxi* (Will Wright, Gallium) used Neo4j for a graph of player memories, per a Feb 2017 interview; whether later builds kept it is unverified. Unreleased; staff let go Oct 2024 | D | https://neo4j.com/blog/genai/cindee-madison-data-engineer-gallium-artistic-services/ , https://en.wikipedia.org/wiki/Proxi |
| *City of Gangsters* (SomaSim, 2021) writes social norms as logic-language queries over "a city-wide knowledge graph" of ~1,200 NPCs, in the shipped client. The graph lives in ordinary C# structures, not in a database | B | https://cdn.aaai.org/ojs/18912/18912-52-22678-1-2-20211004.pdf |
| Larian's Osiris: "a collection of rules that operate on a single, game-wide database" of facts. Studio docs cover *Divinity: Original Sin 2*; that *Baldur's Gate 3* uses it too comes from a community modding guide | B | https://docs.larian.game/Osiris_Overview , https://tom-bg3-modding.github.io/bg3-modding-guides/wiki/osiris-intro.html |
| *Baldur's Gate 3* keeps choices and actions in per-player "story" databases inside the save; they outgrew the save limit and Hotfix 2.1 removed it | B | Larian quoted at https://www.nme.com/news/baldurs-gate-3-patch-fixes-story-getting-too-big-for-save-files-3481259 |
| *Versu* (iPad): the complete simulation state is a set of sentences in a logic database; actions add and remove sentences | B | https://www.cs.uky.edu/~sgware/reading/papers/evans2014versu.pdf |
| *Rise of Industry 2* (SomaSim, 2025) used TED, a Datalog embedded in C#. One line in a paper co-written by TED's author; scope of use unknown | B (weak) | https://ceur-ws.org/Vol-4090/paper10.pdf |
| Watch Dogs: Legion's NPC system is "a big relational database called Census" that unpacks a character on demand (creative director, E3 2019, before release) | B | https://www.engadget.com/2019/06/10/watch-dogs-legion-e3-first-look/ |
| Valve's dialogue system queries a rule database against world facts; used across Orange Box, L4D, Portal, Dota | B | https://cdn.fastly.steamstatic.com/apps/valve/2012/GDC2012_Ruskin_Elan_DynamicDialog.pdf |

## 3. Measured: what Relate costs in this game

Container: 4 shared x86 cores, other jobs running. **Phones will be slower; 4-8x is my planning assumption,
unverified.** Test on a real phone before fixing budgets.

**In memory, Node 22, golf-shaped graph** (18 holes, 1,080 zones, 120 features, 300 journal entries; "heavy"
adds 250 rounds). `first` is the first run of that statement and includes parse and plan.

| Query | Light: 3,007 nodes / 14,090 rels p50 / p95 | Heavy: 19,797 / 92,750 p50 / p95 | `first` |
|---|---|---|---|
| Record shot (1 node, 5 rels) | 1.5 / 11.8 ms | 0.8 / 1.6 ms | 1-2 ms |
| Caddie: this zone + neighbours, by club | 0.7 / 4.4 | 1.0 / 1.5 | 9-10 |
| Caddie: same lie on any hole | 0.2 / 3.8 | 1.1 / 3.4 | 7-8 |
| Fewest strokes, skipping closed zones | 0.2 / 0.7 | 0.1 / 0.3 | 5-8 |
| Weighted route (`apoc.algo.dijkstra`; separate 1,080-zone, 6,840-edge graph) | 0.17 / 0.31 | not run | 10 |
| Journal frontier | 0.1 / 0.3 | 0.1 / 0.2 | 4-5 |
| Geyser cascade, 1-4 hops | 0.06 / 0.14 | 0.06 / 0.11 | 2 |
| Causal chain, 4 hops | 0.2 / 0.8 | 0.07 / 0.12 | 2-3 |
| Herd relocation (write) | 2.5 / 4.5 | 1.2 / 1.6 | 7-11 |
| Point read of one zone | 0.02 / 0.03 | 0.02 / 0.02 | 1.2 |
| *The same read from a JS `Map`* | *14 ns* | *12 ns* | |

**Headless Chrome, dedicated Web Worker, OPFS store, 14,401 shots:**

| Operation | Result |
|---|---|
| Durable shot write | p50 **6.2 ms**, p95 **40.5 ms**, max 52 ms |
| 5 small updates in one `begin()`/`commit()` | p50 6.0 ms, p95 16.7 ms |
| Caddie query | p50 0.9 ms, p95 1.8 ms, first 22 ms |
| `postMessage` round trip (tiny payload) | p95 0.1 ms |
| Module init, then opening an empty store | 129 ms, then 62 ms |
| Module init, then reopening with 15,594 nodes | 105 ms, then **723 ms** |
| OPFS use | 5.8 MB |
| `relate_bg.wasm` | 17.3 MB raw, 5.75 MB gzip, 4.63 MB brotli (q5) |

What follows from the numbers:

- One durable write can exceed two 60 Hz frames (16.7 ms each). It must be in the worker, and the renderer must never await it.
- Five updates in a transaction cost about the same as one. **Batch each shot's consequences into one commit.**
- A point read costs about 1,500x a `Map` lookup. At load, copy zone lie, state and wildlife positions into
  typed arrays; let the graph push changes.
- **Pre-warm.** Run each statement shape once behind the loading screen. First runs cost 1-22 ms here.
- Fetch the WASM after the first playable frame. The first hole must be playable while the DB is still opening.
- Always pass parameters, never concatenate, so the plan cache hits.

## 4. Patterns, and the mechanic each one becomes

### 4.1 Facts, rules and memory (dialogue, reactive narrative)

**What it is.** World state is a pool of facts. Lines or events carry conditions. The most specific match
wins, and firing it writes new facts back, which is the "memory".

**Who does it.**
- Valve (B): each query is a flat pile of world facts; the rule with the most matching criteria wins. The talk says
  "This is not a relational database. You cannot represent this as an SQL query", because rules would be mostly
  NULL columns. With about 50 rules per hash bucket and 8 criteria per rule, lookup is **under a microsecond**.
  https://cdn.fastly.steamstatic.com/apps/valve/2012/GDC2012_Ruskin_Elan_DynamicDialog.pdf
- Heaven's Vault (B): 10,000+ lines, each gated on what knowledge states it *requires* and what makes it
  *redundant*. That same tagging was later reused to find lines related to what was just learned.
  https://gamedeveloper.com/business/ideas-and-dynamic-conversation-in-heaven-s-vault
- Hades (B): checks mid-run state (for example low health) and picks among pre-written events, with weights.
  https://gamedeveloper.com/design/how-supergiant-weaves-narrative-rewards-into-i-hades-i-cycle-of-perpetual-death
- Larian's Osiris (B): an `IF` rule fires when a fact is added or a game event arrives, joins other facts through shared
  variables, then adds or removes facts. The docs call it "similar to Prolog in some ways". Stale facts cost: the docs
  tell authors to delete unused ones because that "reduces savegame sizes and speeds up the game".
  https://docs.larian.game/Osiris_Overview . *Baldur's Gate 3* then hit the limit in production: some players' story
  databases "got too big" for the save (NME link, section 2). **Lesson: cap and prune history from day one** (section 7).
- Versu (B): its authors list what a queryable world state gave them: visibility (ask any question of the state without
  new code), debuggability (break on "what made this fact true") and trivial save and load.
  https://www.cs.uky.edu/~sgware/reading/papers/evans2014versu.pdf

**What a graph buys.** Not matching speed: Valve's hash buckets beat us by orders of magnitude. It buys
sparse conditions without NULL columns, and the "related to what I just learned" step, which is one more hop.

**Bad fit.** Barks fired many times a second. Keep those in a JS table.

**Mechanic M1, the caddie.** At address, ask what *you* have done from here. Score with strokes gained,
`g = J(start) - J(end) - 1`, where `J` is expected strokes to hole out given distance and lie
(Broadie, E: https://business.columbia.edu/sites/default/files-efs/pubfiles/4996/assessing_golfer_performance.full.pdf).
Shrink small samples so two lucky shots do not become advice: `(n*mean + k*prior) / (n + k)`, start with
`k = 8` (my value; tune it). The caddie must cite evidence: "Three times from this sinter you came up
short with the 7." Stay silent when `n < 3`.

```cypher tested name=caddie_advice
MATCH (z:Zone {id: $zone})-[:ADJACENT]-{0,1}(near:Zone)<-[:FROM]-(s:Shot)-[:WITH]->(c:Club)
WITH c, count(DISTINCT s) AS n, avg(s.sg) AS mean, avg(s.missM) AS missM
WHERE n >= $minShots
RETURN c.id AS club, n, missM, (n * mean + $k * coalesce(c.priorSg, 0.0)) / (n + $k) AS score
ORDER BY score DESC LIMIT 3
```

```cypher tested name=caddie_line
// Most specific line whose needed facts are all true and that has not been said this round.
MATCH (l:Line)
WHERE NOT EXISTS { (l)-[:NEEDS]->(f:Fact) WHERE NOT f.on }
  AND NOT EXISTS { (l)-[:MADE_REDUNDANT_BY]->(g:Fact) WHERE g.on }
  AND NOT EXISTS { (:Round {id: $round})-[:SAID]->(l) }
RETURN l.id AS id, l.text AS text ORDER BY COUNT { (l)-[:NEEDS]->() } DESC, l.id LIMIT 1
```

### 4.2 Navigation and route graphs

**What it is.** Places are nodes, legal moves are edges, search finds a path.

**Who does it.**
- Recast/Detour says it powers AI navigation in Unity, Unreal, Godot and "countless AAA and indie games" (B, the
  project's own README: https://github.com/recastnavigation/recastnavigation).
- EVE Online (B): CCP's developer site tells third-party toolmakers to load solar systems as nodes and stargates, wormholes
  and player-owned jump bridges as edges, then run Dijkstra or A*. The in-game planner offers shorter, safer and less-secure
  routes; its internals are not described. https://developers.eveonline.com/docs/guides/route-calculation/
- **Golf itself (E).** Stauffer and Guillot model a hole as a *stochastic shortest path*: states are ball positions, actions are
  (distance, direction), the cost is one stroke, solved by value iteration from PGA Tour data and aerial images. About 10,000 states
  and 150 million actions took 27 minutes per player and hole on a 32-core, 96 GB node, mostly to build the model.
  https://arxiv.org/pdf/2309.00485 . This is M2's method at pixel scale; run ours offline, per zone, with few candidate targets.

No source here mentions a graph database.

**What a graph buys.** For *strategic* routing: conditions on nodes and edges, routes that explain
themselves, and joins to history ("the line you took last time").

**Bad fit.** Agent steering, ball physics, terrain queries. Use the heightfield and typed arrays.

**Mechanic M2, lines of play.** In golf **one edge is one stroke**, so unweighted shortest path *is* the
fewest-strokes line. For the smart line, weight each edge so that Dijkstra approximates the best expected score
(the edge weights are our own derivation, not from the paper above):

```
w(z,a) = 1 + sum_j P(j | z,a) * (J(j) - J(target))      clamp to >= 0.05
```

`J` is computed offline per zone by value iteration, and `P` comes from sampling the shot model. Dijkstra needs
non-negative weights, hence the clamp. Show 2-3 lines at the tee: fewest strokes, best expected score, and
"never been there". An erupting geyser or a resting herd sets `open = false`, and the lines redraw.

```cypher tested name=line_fewest_strokes
MATCH (a:Zone {id: $from}), (b:Zone {id: $green})
MATCH p = shortestPath((a)-[:PLAYS_TO*1..8]->(b))
WHERE all(n IN nodes(p) WHERE n.open)
RETURN length(p) AS strokes, [r IN relationships(p) | r.club] AS clubs, [n IN nodes(p) | n.id] AS zones
```

```cypher tested name=line_best_expected
MATCH (a:Zone {id: $from}), (b:Zone {id: $green})
CALL apoc.algo.dijkstra(a, b, 'PLAYS_TO>', 'w') YIELD path, weight
RETURN weight AS expected, [n IN nodes(path) | n.id] AS zones
```

**Trap, verified.** The three spellings differ when the direct route is closed:

| Spelling | Result |
|---|---|
| `shortestPath(...)` + `WHERE all(n IN nodes(p) WHERE n.open)` | Correct detour |
| `ANY SHORTEST` + the same outer `WHERE` | **0 rows**: it picks the closed path, then filters it out |
| `ANY SHORTEST` with `(y:Zone WHERE y.open)` inside the repeated part | Correct detour |

`apoc.algo.dijkstra` takes no node filter. When a zone closes, set `w` on its incoming edges to 1e6 and restore it after.

### 4.3 Discovery and knowledge graphs

**What it is.** The unit of progress is a fact, and facts point at other facts.

**Who does it.** Outer Wilds' ship log has a rumor mode: entries hold *rumor facts* (heard of it) and *explore facts*
(found it), and a `SourceID` draws a line from one entry to another. The data ships as one XML file per planet (B; source is
the modding documentation, not the studio: https://nh.outerwildsmods.com/guides/ship-log). Path of Exile publishes its
passive and Atlas trees as data, the only in-game data it exports outside its APIs (B, https://www.pathofexile.com/developer/docs/data).

**What a graph buys.** The *frontier*: unknown nodes one hop from known ones, ranked by how many leads point
there. That is one line of Cypher and is the whole UI.

**Bad fit.** Flat collect-them-all lists, which are a table.

**Mechanic M3, field journal.** Entries are geysers, springs, species, landforms, historic places and golf
lines. States are `unknown`, `rumoured`, `known`. Examples: a warm runoff channel hints at an unseen spring; a
wallow hints at bison. Knowing an entry has a use: its label and relief detail appear on the cartographic
map, and its rules appear in M1 and M4. Do not gate a hole behind a discovery.

```cypher tested name=journal_frontier
MATCH (k:Entry {state: 'known'})-[h:HINTS_AT]->(u:Entry)
WHERE u.state <> 'known'
RETURN u.id AS entry, count(k) AS leads, collect(h.text)[0..3] AS clues
ORDER BY leads DESC, entry LIMIT 5
```

### 4.4 Linked systems and cascades (tech trees, crafting, economies)

**What it is.** A dependency graph where a change propagates.

**Who does it.** *Here Be Monsters* asked, at design time, for everything made directly or indirectly from White Bread: 10
recipes directly and 5 more through Sausage, all needing a new price (A,
https://theburningmonk.com/2015/04/modelling-game-economy-with-neo4j/).

**What a graph buys.** Variable-depth "what does this affect" without a recursive join per depth.

**Bad fit.** Continuous simulation. Red Thread, a Relate demo whose rules are all Cypher, takes 0.5 s for a
12-day season of a 37-person town but **8 s for 922 people** (D, self-reported, https://github.com/narmi924/red-thread).

**Mechanic M4, linked geysers.** The real park works this way, so skill here is real knowledge:
- Beehive eruptions "always occur a few minutes after activity at a smaller adjacent 'indicator' vent" (USGS).
- Cistern Spring empties in the 24 hours after a Steamboat water eruption and refills over a few days. They are
  about 100 m apart, probably joined by a network of cracks (USGS).
  https://www.usgs.gov/observatories/yvo/news/complex-plumbing-systems-steamboat-geyser-and-cistern-spring

NPS intervals and heights to seed the graph (https://www.nps.gov/yell/planyourvisit/geyser-activity.htm, table last updated 2025):

| Geyser | Interval | Duration | Height |
|---|---|---|---|
| Old Faithful | 94 or 68 min, +/-10 | 1.5-5 min | 106-184 ft |
| Daisy | 2 h 45, +/-30 min or longer if windy | 3.5 min | 75 ft |
| Riverside | 6 h 30, +/-30 min | 20 min | 75 ft |
| Grand | 6 h 30, +/-60 min | 8-12 min | 160+ ft |
| Castle | 13 h 30, +/-45 min | 15-20 min | 75 ft |
| Beehive | irregular, 22-36 h to over two weeks | 5 min | 150+ ft |

In play: an indicator starts, the player who has *learned* that link sees a countdown, and the column closes a
carry or opens an alternative. Only real, cited links get `source: 'usgs'`. Invented ones must be `source: 'game'` and be
shown as such in the journal.

```cypher tested name=geyser_forecast
MATCH p = (f:Feature {id: $erupting})-[:HYDRO_LINKED*1..4]->(g:Feature)-[:IN_ZONE]->(z:Zone)
WHERE all(r IN relationships(p) WHERE type(r) = 'IN_ZONE' OR r.learned)
RETURN g.id AS feature, z.id AS zone, reduce(t = 0, r IN relationships(p) | t + coalesce(r.lagMin, 0)) AS inMinutes
ORDER BY inMinutes
```

### 4.5 Causality and provenance

**What it is.** Every event node keeps `CAUSED_BY` edges, so the game can answer "why".

**Who does it.**
- *City of Gangsters* (B): each relationship edge carries a list of history events, and each event has player-facing text
  ("-10: they heard that you beat up their family member"). An event can name a third and fourth person, so "you extorted my brother" explains an ambush by someone you
  never met. https://cdn.aaai.org/ojs/18912/18912-52-22678-1-2-20211004.pdf
- *Crusader Kings 3* 1.7 (B): characters keep a viewable list of memories, some fade, and events cite them ("an assassin might
  now actually cite a specific slight"). Mirror of Paradox dev diary 105:
  https://devtrackers.gg/crusader-kings/p/2a45f27a-dev-diary-105-1-7-bastion-update
- Both show a reason one step deep. **Multi-step cause chains stored as a graph I found only in Relate demos**: *Table for
  Trouble* writes `Incident` nodes and `TRIGGERED` chains; *Red Thread* pulls any event back to its cause; *Worlds* follows a
  rumour teller by teller (all D, section 5).
- CD Projekt's quest director says delayed consequences make the biggest impression, but must be "clear and visible" or
  players will not see them (B, design advice: https://www.gamedeveloper.com/marketing/10-key-takeaways-from-the-quest-design-of-cyberpunk-2077-and-the-witcher-3).

**What a graph buys.** The path *is* the explanation. This is the strongest argument for a graph here.

**Bad fit.** Logging every physics contact. Record only consequences the player can see.

**Mechanic M5, "Why?"** Tap a displaced herd, a trampled bank or a closed line and see:
*your 4-iron on 3, two rounds ago -> herd disturbed -> herd moved -> 7th fairway blocked*. It is a small amount
of code and it makes M4 and M7 legible.

```cypher tested name=why
MATCH p = (e:Event {id: $event})-[:CAUSED_BY*1..12]->(root)
WHERE NOT EXISTS { (root)-[:CAUSED_BY]->() }
RETURN [n IN nodes(p) | coalesce(n.text, n.id)] AS chain ORDER BY length(p) DESC LIMIT 1
```

### 4.6 Content validation and generation

**What it is.** Treat the game's content as a graph and prove properties of it before shipping.

**Who does it.**
- *Here Be Monsters* (A): price items from their inputs, then rules such as "a quest should not reward items
  whose total price exceeds the quest's price". The post presents the quest rules as what the model makes possible; it
  does not say they ran as an automated gate.
- *Unexplored* (B): rewrites a graph into loops and lock-and-key puzzles, then into tiles. Two generators (dungeon, floor plan),
  "each" with about 5,000 find-replace rules. https://www.boristhebrave.com/2021/04/10/dungeon-generation-in-unexplored/
- *The Witcher 3* (B): quests authored in a node-based Quest Graph tool. https://game.watch.impress.co.jp/docs/news/749169.html (Japanese)
- *Horizon Zero Dawn* (B): "a quest is represented as a graph of steps", linked by cause and effect. Guerrilla's stated weak spot
  is ours too: when player actions had to undo story events, the system did not support it. **Decide now whether an event can be
  reverted** (we append a new event, never delete one).
  https://www.guerrilla-games.com/media/News/Files/GDC2017_Szczepanski_BuildingNonLinearNarrativesInHorizonZeroDawn.pdf
- Ubisoft (E, with Ubisoft authors): a dependency graph of a whole launched game, assets included. Code files were only 2.8% of
  nodes, and non-code artifacts touched 95.7% of edges. **Validate data and assets in CI, not only code.** No graph
  database is named. https://rebels.cs.uwaterloo.ca/papers/icse2024_sun.pdf
- *SoftLock* (D, Relate): enumerates reachable states of a level (cap 20,000; 2,000 in the browser) and finds the move after which
  it cannot be won. Includes levels taken from *Zork I*. https://github.com/esineokov/softlock

**What a graph buys.** Reachability questions are one query. This is the only use here with **a graph database in real
use on a game** (grade A), and it carries no runtime risk.

**Bad fit.** Do not generate terrain or holes at runtime. The terrain is real lidar; holes should be designed.

**Mechanic M6, CI validator** (Node, same WASM, same data). Fail the build when: a zone cannot reach its
green; closing any one feature or herd zone leaves the tee with no line; a journal entry is unreachable from
the starting set; a `HYDRO_LINKED` edge has no `source`. Measured: 1.5 ms p50 per hole for the first check.

```cypher tested name=ci_trap_zones
MATCH (h:Hole)-[:HAS_ZONE]->(z:Zone)
WHERE NOT EXISTS { (z)-[:PLAYS_TO]->*(:Zone {id: h.greenZone}) }
RETURN h.id AS hole, collect(z.id) AS stuck
```

```cypher tested name=ci_orphan_entries
MATCH (u:Entry)
WHERE NOT EXISTS { (:Entry {starter: true})-[:HINTS_AT]->*(u) }
RETURN collect(u.id) AS unreachable
```

### 4.7 NPC memory and relationships

**What it is.** Characters keep relationships and memories that change what they do later.

**Who does it.**
- *City of Gangsters* (B, **closest shipped match to M7**): when anyone acts, rules look for link patterns ("X should retaliate
  against Y if Y hurt a member F of X's family") and add a history event to the affected edges. Events expire. It uses tens of rules, not
  hundreds. Written in BotL, a logic language built to run in a small fixed memory and never trigger garbage collection. Its authors
  credit the query language with easy changes, and warn that custom languages lack debugging tools and need a specialist. They also
  say you can have such queries **without storing the game state in a database**, which is the honest case against us.
  https://cdn.aaai.org/ojs/18912/18912-52-22678-1-2-20211004.pdf
- Watch Dogs: Legion (B): characters are generated on demand and promoted in tiers. The database keeps those you
  met plus, for example, a sibling of someone you met; old ones are cycled out.
  https://gamedeveloper.com/design/how-watch-dogs-legion-s-play-as-anyone-simulation-works
- Shadow of Mordor / Shadow of War's Nemesis system (B): ranked orc hierarchy that remembers encounters. A Monolith developer
  describes "the data structure that represents an orc, and we keep on adding new events to that orc", which the system later scores to
  pick a line or an action. That is an event list per character, not a graph store.
  https://www.tomshardware.com/news/nemesis-system-shadow-of-war,35988.html
- Crusader Kings 3 (B): characters keep memories that trigger events (4.5). **I could not confirm how they are stored.**
- Dwarf Fortress (B): Legends mode links figures, events and places, and exports XML. https://dwarffortresswiki.org/index.php/Legends
- *Talk of the Town* (E): each character's knowledge is "an ontology of interlinked mental models"; beliefs have
  evidence and strength, spread, decay and can be wrong. https://cdn.aaai.org/ojs/12825/12825-52-16341-1-2-20201228.pdf
- *Gossamer* (E): "each character stores their memories" in **a character-specific DataScript database**, queried by story-sifting
  patterns. The nearest academic precedent to an embedded DB per mind. https://mkremins.github.io/publications/Gossamer_CoG2023.pdf
- *Prom Week* (E, released free 14 Feb 2012): binary relationships, scalar networks and a social-facts database feed over 5,000
  influence rules. https://cs.uky.edu/~sgware/reading/papers/mccoy2014cif.pdf

**What a graph buys.** Second-degree effects and "who told whom" without a join table per relationship type.

**Bad fit.** Flocking and steering. The graph decides *which zone* a herd is in; TypeScript moves the animals.

**Mechanic M7, wildlife that remembers.** A ball landing within the NPS viewing distance disturbs a group:
**23 m (25 yd)** for bison and elk, **91 m (100 yd)** for bears, wolves and cougars. NPS also says it is
illegal to remain near wildlife at any distance that disturbs or displaces it
(https://www.nps.gov/yell/planyourvisit/safety.htm). So animals are never targets: disturbing them costs a
penalty stroke and reputation, a group in the way gives free relief, and it may move to a neighbouring zone
that its species uses that season. Wariness decays by 0.1 per round (my value). Bison winter in hydrothermal
areas (https://www.nps.gov/yell/learn/nature/bison.htm), so season changes where herds block play.

```cypher tested name=herd_disturbed
MATCH (h:Herd {id: $herd})-[at:AT]->(:Zone)-[:ADJACENT]-{1,3}(n:Zone), (s:Shot {id: $shot})
WHERE EXISTS { (h)-[:OF]->(:Species)-[u:USES]->(:Habitat {lie: n.lie}) WHERE $season IN u.seasons }
  AND NOT EXISTS { (:Herd)-[:AT]->(n) }
WITH DISTINCT h, at, n, s ORDER BY n.id LIMIT 1
DELETE at
CREATE (h)-[:AT]->(n),
       (d:Event {id: $eid + '-d', kind: 'disturbed', text: 'herd disturbed'})-[:CAUSED_BY]->(s),
       (m:Event {id: $eid + '-m', kind: 'moved', text: 'herd moved'})-[:CAUSED_BY]->(d),
       (m)-[:AFFECTS]->(n), (h)-[:REMEMBERS]->(d)
SET h.wariness = coalesce(h.wariness, 0.0) + 0.25
RETURN n.id AS movedTo
```

**Patent caution (not legal advice).** The Nemesis family has at least three granted US patents (Warner Bros.), all listed as active:

| Patent | Listed expiry | Claim 1, in short |
|---|---|---|
| [US10926179B2](https://patents.google.com/patent/US10926179B2/en) (2021) | 2036-08-11 | Event with one NPC that **automatically opposes** the avatar changes stored parameters of a **second** opposing NPC, and the change is shown |
| [US11660540B2](https://patents.google.com/patent/US11660540B2/en) (2023) | 2036-04-11 | Same idea, without the "is shown" step; the second NPC is then controlled by the changed parameters |
| [US12201908B2](https://patents.google.com/patent/US12201908B2/en) (2025) | 2036-03-25 | **Broader on behaviour**: NPCs in a faction with a **hierarchy** need only "automatically interact"; a status change of one affects how a second is controlled |

So "animals never oppose" is not enough by itself. Keep clear this way: animals avoid and never oppose; **no hierarchy or rank inside a
herd or any group of NPCs** (no lead animal whose status changes the others); an event changes only the group involved; and no ranked
ladder of rival golfers. Get counsel before adding rivals, factions or shared grudges.

### 4.8 Telemetry, play graphs and story sifting

**What it is.** Turn play into a graph of states and transitions, then search it for patterns.

**Who does it.** *Playtracer* and *Glyph* draw many players' runs as state graphs (E,
https://grail.cs.washington.edu/projects/playtracer/fdg2010/fdg2010.pdf , https://arxiv.org/pdf/2106.13742).
Playtracer's authors warn it is unusable on large or continuous state spaces without reducing state to features
(https://grail.cs.washington.edu/projects/playtracer/fdg2011/fdg2011.pdf). **Golf is continuous, so zones are
that reduction. Get zone size right:** about 15-25 m in fairways and 5 m near greens (my values). In fraud analysis, community detection on
about 6M *Lineage* trades by 200,000+ users picked out likely real-money-trading groups. The check was a correlation with listings on
two trading sites, not confirmed cases (E, NCSOFT co-author, https://ar5iv.labs.arxiv.org/html/1801.06368).

**What a graph buys.** Sequence patterns ("bogey, then lost ball, then birdie on the same hole") as data-driven queries.

**Bad fit.** Averages, leaderboards and handicaps are plain aggregates. Cheating is moot with no server.

**Mechanic M8, the recap.** Store about 12-20 sifting patterns as content, run them at round end, show the top 3.
Each has a rarity, and one pattern may not repeat in consecutive rounds.

```cypher tested name=sift_redemption
// A shot that beat the zone that cost you strokes in an earlier round.
MATCH (r:Round {id: $round})-[:HAS_SHOT]->(now:Shot)-[:FROM]->(z:Zone)<-[:FROM]-(old:Shot)<-[:HAS_SHOT]-(prev:Round)
WHERE prev.id < r.id AND old.sg < -0.8 AND now.sg > 0.3
RETURN z.id AS zone, prev.id AS lastTime, old.sg AS then, now.sg AS now ORDER BY now.sg - old.sg DESC LIMIT 1
```

### 4.9 Social graphs, matchmaking, sharing

In production on servers, by vendor-published accounts only (Faceit, Zupee, Games24x7, Gamesys bingo; section 2). We have no
server, so friend graphs, matchmaking and anti-cheat **do not apply**. **M9 (P2):** export one round as JSON and import it under the
friend's `Player` node; their ghost, lines and discoveries become queryable. Dependent claims in the Nemesis patents
cover sending faction data to another player's game, so share rounds, not grudges.

### 4.10 LLM characters with graph memory

- Generative Agents (E) stores memories as a *list* scored by recency, importance and relevance, not a graph.
  https://ar5iv.labs.arxiv.org/html/2304.03442
- Zep/Graphiti (vendor paper) builds a time-aware graph on Neo4j; its tests are chat recall, not games. https://arxiv.org/html/2501.13956
- *Allay* (D, Relate in Minecraft): same small local model scored 8/36 alone and 36/36 with the graph, self-reported.
  https://github.com/martinohanlon/Allay
- I found no shipped game confirmed to use graph memory for LLM characters.

**Recommendation: no LLM.** It adds a key, a server or a multi-gigabyte download, and the caddie needs only the
4.1 pattern. The graph would be the right grounding layer if one is added later.

## 5. Games already built on Relate (all D: demos and hackathon entries)

The gallery listed 876 projects on 2026-12-22 (https://relatedb.ai/projects). Descriptions are the authors' own; I read READMEs and did not run the games. *Worlds* and *Allay* need a Python process and an LLM, and *Contradict* a Python server, so only the first two and *SoftLock*'s page are in-browser precedents.

| Project | What Relate does | Take from it |
|---|---|---|
| [Table for Trouble](https://github.com/AvenueValley/table-for-trouble) | WASM in a module worker, in memory. Every scoring rule is a Cypher pattern | Closest architecture. Overlay a social graph and a spatial graph, and let the player move one edge type |
| [Red Thread](https://github.com/narmi924/red-thread) | WASM + OPFS. 46 rules, each one Cypher. Every event has `CAUSED_BY` | Causal rewind is compelling; whole-world simulation in Cypher does not scale |
| [Worlds](https://github.com/anagnole/relatehack) | One graph for truth, one per character for belief | Separate truth from belief. Our `state`/`learned` flags do this more cheaply |
| [SoftLock](https://github.com/esineokov/softlock) | State graph and unwinnable-move search, Python and WASM | Copy the idea for M6 |
| [Contradict Case #047](https://github.com/2129984020-eng/contradict-case047-relate) | 3-4 hop contradiction checks, ~0.15 ms claimed | Show the matched path to the player |
| [Allay](https://github.com/martinohanlon/Allay) | Recipe graph plus live inventory in one graph | Join static content to live state |

## 6. Embedded databases inside game clients

| Game | Use | Source and strength |
|---|---|---|
| Civilization V | Game data and mods as SQL over SQLite | Community wiki: https://modiki.civfanatics.com/index.php/XML-SQL_Cheat_Sheet_(Civ5) . Civ VI: community guides describe a `DebugGameplay.sqlite` cache and SQL mods, but I saw only search excerpts, so **unverified** |
| Vintage Story | World save is SQLite, mostly protobuf blobs, "very few of the sqlite features are used" | Official wiki: https://wiki.vintagestory.at/Modding:VCDBS_format |
| Project Zomboid | `players.db` with separate single- and multiplayer tables | Hosting guide: https://shockbyte.com/help/knowledgebase/articles/how-to-convert-single-player-save-data-to-multiplayer-save-data-and-back |
| Conan Exiles | One SQLite file holds the whole world (`game.db`, or `game_0.db` since the 2026 UE5 version). A player blamed SQLite for missing items | Hosting guide: https://low.ms/knowledgebase/conan-exiles-save-location-how-to-upload . Complaint, cause unproven: https://forums.funcom.com/t/dbms-issues-with-persistence-you-have-the-wrong-dbms/6885 |
| Divinity: Original Sin 2, Baldur's Gate 3 | Osiris fact database: story rules and choices, stored in the save | Studio docs and studio statement, sections 2 and 4.1 |
| BitCraft Online | Whole MMO backend is one SpacetimeDB module (relational, server side) | Vendor and studio: https://github.com/clockworklabs/SpacetimeDB |

**Why studios embed one:** atomic saves, partial updates, moddable content, and tools for free. SQLite reports
reading small blobs about 35% faster than separate files (https://sqlite.org/fasterthanfs.html).
**Lessons for us:** (1) the Vintage Story split is right: bulk terrain and imagery stay as binary tiles, and only
connected facts go in the DB; (2) ship a visible "export save" from day one, because browsers can evict storage
and a player blames the database.

### ECS versus tables versus graph

- Flecs makes relationships first-class: pairs on entities, joins, and queries over entity graphs. Its docs also
  name the cost, *fragmentation*: many distinct pairs create many tables. Query terms that use variables (the
  ones needed for joins across entities) are not cached yet. `DontFragment` relationships reduce the cost. The README lists Tempest Rising as a user.
  https://github.com/SanderMertens/flecs/blob/master/docs/Relationships.md , https://github.com/SanderMertens/flecs/blob/master/docs/Queries.md
- Bevy 0.16 added relationships, one-to-many only in that release. https://bevy.org/news/bevy-0-16/
- *Data-Oriented Design* argues for relational normalisation as a way to reason about game state, not for
  running a database. https://www.dataorienteddesign.com/dodbook/node3.html

| Need | Use |
|---|---|
| Thousands of items, every frame, few fields | Typed arrays (or an ECS) |
| "What is near this point" | Uniform grid over the course; heightfield lookup |
| "All X with Y", totals, best scores | Array filter or an aggregate query |
| Settings, last club, audio level | `localStorage` |
| Variable depth, mixed types, paths, "why", "what next" | **Relate** |
| Terrain, imagery, models | Static binary files, never the DB |

## 7. Architecture this evidence supports

```
main thread   rAF: physics, render, input        reads typed arrays only
   |  postMessage at decision points (never awaited in rAF)
worker        Relate WASM + opfs://<name>         one writer, one store
   |  returns small packets: advice, lines, closures, herd moves, journal changes
main thread   applies packet to typed arrays, then animates
```

| Decision point | Reads | Write (one transaction) |
|---|---|---|
| Hole load | lines, closures, herds, features, frontier | none |
| Address (club or aim settled 250 ms) | `caddie_advice`, `caddie_line` | `SAID` |
| Ball at rest | herds and features within radius (grid test in TS first) | shot, consequences, discoveries |
| Hole end | none | score, lines used |
| Round end | sifting patterns, `why` for top events | recap, wariness decay |

- **World and save must share one store.** A Relate statement reads one graph, with no cross-graph joins
  (`/home/user/oskardamkjaer/relate/docs/limitations.md`). Label static nodes `:World` with stable string ids,
  keep `(:Meta {worldVersion})`, and update content with `MERGE` by id so saves survive new releases.
- Ship the world as JSON rows loaded by `UNWIND`, or as a `.rl` bundle through `RelateDb.cloneBundle`. The browser
  build cannot read Parquet checkpoints: use `relate clone --to-snapshot-format json`. Loading 18 holes took 0.5-1.1 s (measured).
- OPFS needs a dedicated worker. If it fails to open (private mode, second tab), run in memory and tell the player the round will not be saved.
- A WASM trap kills the instance. Detect with `isWasmTrap`, restart the worker, reopen the store. The round in progress must survive in main-thread state.
- `Shot` nodes grow without limit. Keep the newest 100 rounds in full; fold older ones into `(:Zone)-[:TALLY {n, sg}]->(:Club)`. Reopen time (723 ms at 15.6k nodes) is the reason, and *Baldur's Gate 3* shipped a hotfix for exactly this kind of growth (4.1).
- Pass time in as a parameter. `rand()` and `datetime()` inside a statement make replays differ.

**Schema used by the tested queries**

```
(Hole {id, greenZone})-[:HAS_ZONE]->(Zone {id, lie, open})
(Zone)-[:ADJACENT]->(Zone)                (Zone)-[:PLAYS_TO {club, w}]->(Zone)
(Feature {id})-[:IN_ZONE]->(Zone)         (Feature)-[:HYDRO_LINKED {lagMin, effect, source, learned}]->(Feature)
(Species)-[:USES {seasons}]->(Habitat {lie})   (Herd {id, wariness})-[:OF]->(Species)   (Herd)-[:AT]->(Zone)
(Entry {id, state, starter})-[:HINTS_AT {text}]->(Entry)
(Round {id})-[:HAS_SHOT]->(Shot {id, sg, missM, text})-[:NEXT]->(Shot)
(Shot)-[:FROM|LANDED_IN]->(Zone)          (Shot)-[:WITH]->(Club {id, priorSg})
(Event {id, kind, text})-[:CAUSED_BY]->(Event|Shot)   (Event)-[:AFFECTS]->(Zone)   (Herd)-[:REMEMBERS]->(Event)
(Line {id, text})-[:NEEDS|MADE_REDUNDANT_BY]->(Fact {id, on})   (Round)-[:SAID]->(Line)
```

Index `id` on Zone, Shot, Club, Feature, Entry, Round, Event, Herd, Hole.

## 8. Risks

| Risk | Mitigation |
|---|---|
| Graph is a gimmick bolted onto a golf game | Gimmick test in section 1. Ship M1-M5 well before M7-M9 |
| 4.6-5.75 MB engine download on phones | Load after first playable frame, cache, brotli |
| Write stalls (p95 40 ms on a fast machine) | Worker only, one commit per shot, never awaited |
| Players do not notice consequences | M5 "Why?" plus a map marker for every world change |
| Advice from tiny samples feels wrong | Shrinkage, `n >= 3`, always show the evidence |
| Teaching false science | `source` on every ecological or hydrothermal edge; label invented ones |
| Normalising bad park behaviour | Thermal ground is never walkable; disturbing animals is always a loss; say it is fiction |
| Nemesis patents (three granted) | No opposing NPCs, no hierarchy inside any NPC group; counsel before rivals |
| Young engine: Relate is 1.7.x and used by few games | Hide it behind one TS interface with an in-memory fallback; pin the version. Kuzu, an earlier embedded graph DB with a browser build, was archived in Oct 2025 (https://www.theregister.com/2025/10/14/kuzudb_abandoned/) after Apple agreed to buy the company (https://cs.uwaterloo.ca/news/waterloo-based-graph-database-start-up-kuzu-acquired-apple) |

## 9. Not confirmed

- Phone latency, iOS Safari OPFS behaviour and mobile memory. Not tested here.
- Any shipped title with a property-graph database in the client. None found; absence only. City of Gangsters, Osiris and
  Versu are fact or logic stores, not graph databases.
- How Crusader Kings 3 stores memories and relations. Civilization VI's SQLite use (search excerpts only).
- That *Baldur's Gate 3*'s "story databases" are Osiris databases. Larian did not use the word Osiris in the quote; it is my reading.
- How much of *Rise of Industry 2* runs on TED.
- Status and scope of any further pending application in the Nemesis family.
- Trophic links (wolf-elk-willow, lake trout-cutthroat-bear). NPS pages timed out. Verify before adding edges.
- Golf rules for thermal areas and animals (for example No Play Zones). The USGA page refused the request.
- Zone sizes, `k = 8`, wariness values and the 250 ms settle time are my starting values, not sourced.
- Published golf work covers optimal strategy as a stochastic shortest path (4.2). I found none that uses a graph *database*, remembers a player's own shots by place, or closes routes with world events. That combination (M1, M2) is our own reasoning.
