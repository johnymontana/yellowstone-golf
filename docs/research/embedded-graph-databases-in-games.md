# Embedded graph databases in games, and what this golf game does with one

Researched, fact-checked and measured on 23 December 2026 with `@relate/relate-wasm` 1.7.0. Relate is Neo4j Labs' embedded property-graph database; here it runs in a Web Worker in the player's browser. Engine details: [relate-capabilities.md](relate-capabilities.md). Game design built on this: [design.md](../design.md).

Every Cypher block with a `name=` was extracted from this file and run on the game's real content: 9 holes, 1,346 zones, 7,397 possible strokes, 87 journal entries, 112 links between them, 10 herds. Two histories were used, both made by the project's stand-in golfer (`tools/graph/golfer.ts`), not by a person: **early** (3 rounds, 92 shots) and **full** (34 rounds, 995 shots; 2,991 nodes, 18,540 relationships in the store). Content version `d083e46ece47`; the histories were recorded on an earlier version, `9ecb4b58c859`, and all 995 shots still found their zone after loading. The content is still changing, so counts will drift; the statements should not.

## 1. The short answer

Games are full of graph-shaped data, but I found no shipped commercial game with a property-graph database in its client; the nearest are games that query facts and relationships in their own structures (*City of Gangsters*, *Baldur's Gate 3*, *Versu*) and games that ship SQLite (*Civilization V*, *Vintage Story*). Speed is no reason to use one: at our size plain JavaScript answers the same questions 35 to 250 times faster than Relate, except route search, and SQLite is as fast or up to 8 times faster at reading with a download 14 times smaller. The reason is the shape of the answer: "why is there a herd on 7?", "what does this clue lead to?" and "what is the way round?" are answered by **a path**, in one short statement, and that path is the text the player reads. Here that earns its place in five things: **"Why?" chains, the field journal, the round recap, a lens on the live graph, and lines of play that open and close**. The caddie, linked geysers, roads, ghosts and wandering herds then reuse data that is already there. Skip rivals with memory (three active patents), a language-model caddie and dialogue rules in the database, and turn one idea round: near wolves, elk *leave* open grass, so wolves should open a fairway, not block it. Ask the graph only at decision points, in the worker, and never let a frame or the first tee wait for it. No phone has been measured, so plan for 4 to 8 times the times below.

## 2. What "embedded" changes

| | Server graph DB (Neo4j, Neptune) | Embedded graph (Relate WASM) | Embedded SQL (SQLite WASM) | ECS or typed arrays | JSON or `Map` |
|---|---|---|---|---|---|
| Needs a server, an account, a connection | yes | no | no | no | no |
| Works offline, no cost per player | no | yes | yes | yes | yes |
| Player's data leaves the device | yes | no | no | no | no |
| Many players in one graph | **yes** | no, one writer per store | no | no | no |
| Atomic save, partial update | yes | yes, WAL + OPFS | yes | you write it | rewrite the file |
| Variable depth, mixed types, path as the answer | yes | **yes** | recursive CTE; paths by hand | by hand | by hand |
| Weighted shortest path | yes, with a plugin | **built in** (`apoc.algo.dijkstra`) | bounded recursion only | by hand | by hand |
| Every frame, thousands of items | no | no | no | **yes** | small sets |
| Cost to ship | a service | 17.3 MB, 5.8 MB gzip | 0.91 MB, 0.42 MB gzip | 0 | 0 |

"Embedded" removes the reasons games gave for keeping graph databases on the studio side: latency, hosting and privacy. It does not remove the cost of a query, and it adds a download.

### The same questions, three ways

Same machine, same data (**full**; the frontier on **early**), Node 22, all in memory. The three gave the same answers. SQLite is `@sqlite.org/sqlite-wasm` 3.55.0 with an index on every looked-up column. Best / median of 40 runs after 40 warm-up runs, ms.

| Question | Relate | SQLite WASM | Plain JS |
|---|---|---|---|
| Read one zone by id | 0.016 / 0.019 | 0.006 / 0.007 | below 0.0001 |
| My shots from here and next door, by club | 1.06 / 5.15 | 0.14 / 0.18 | 0.004 / 0.008 |
| Best way to the hole for each first stroke | **0.25 / 0.38** | 0.24 / 0.27 (at most 4 strokes) | 0.45 / 0.72 (all zones, binary heap) |
| Journal frontier | 0.25 / 0.33 | 0.16 / 0.18 | 0.007 / 0.008 |
| Why is this herd here | 0.13 / 0.20 | 0.020 / 0.021 | 0.001 / 0.001 |
| Store one shot | 1.20 / 1.71 (1 node, 4 relationships) | 0.015 / 0.018 (1 row, 4 columns as links) | below 0.001 |

How to read it: SQLite would serve this game well, and a hand-written index would serve it fastest. Relate is worth its 5.8 MB only where several mechanics share one connected history, where relationship *kinds* are content, and where the player gets to look at the graph itself. If the lens, the journal and "Why?" were cut, **cut Relate too and use JSON.**

### Relate in the browser

Measured in this project in headless Chrome, dedicated worker, OPFS store. Desktop-class container with other jobs running.

| Operation | Result |
|---|---|
| Durable write of one shot, 14,401 shots stored | p50 6.2 ms, p95 40.5 ms, max 52 ms |
| Same, page to worker and back, three other runs | p50 3.8, 10 and 19 ms; p95 12, 54 and 99 ms |
| Five small updates in one transaction | p50 6.0 ms, p95 16.7 ms: about the price of one |
| Caddie query | p50 0.9 ms, p95 1.8 ms, first call 22 ms |
| Worker round trip for a trivial statement | about 0.7 ms p50 |
| Load engine, open an empty store | about 130-175 ms, then 62-115 ms |
| Reopen with 15,594 nodes | 723 ms |
| Reopen with 5,000 shots and no checkpoint / after a checkpoint | 6.4 s / 0.34 s |
| WASM memory: after init / with 5,000 shots | 18 MiB / 63 MiB |

At seven times our size (19,797 nodes, 92,750 relationships, in memory, an earlier test schema) the same kinds of question kept a median of 0.02 to 1.2 ms, so growth hurts at reopening, not at asking.

What follows:

- One durable write can outlast two 60 Hz frames. It stays in the worker and the renderer never awaits it.
- Put a shot and everything it caused in **one** transaction.
- Run each statement shape once behind the loading screen. First calls cost 1 to 50 ms, later ones about 1 ms.
- `CALL db.checkpoint()` after every hole. Pass values as parameters, so plans are reused.
- Fetch the engine after the first playable frame. The first hole must play without it.

### Why studios embed a database at all

| Game | What it keeps in one | Source |
|---|---|---|
| Civilization V | Game data and mods, as SQL over SQLite | [community wiki](https://modiki.civfanatics.com/index.php/XML-SQL_Cheat_Sheet_(Civ5)). Civ VI probably the same; **unverified**, search extracts only |
| Vintage Story | The world save: mostly binary blobs in SQLite, "very few of the sqlite features are used" | [official wiki](https://wiki.vintagestory.at/Modding:VCDBS_format) |
| Project Zomboid | Players, with separate single and multiplayer tables | [hosting guide](https://shockbyte.com/help/knowledgebase/articles/how-to-convert-single-player-save-data-to-multiplayer-save-data-and-back) |
| Conan Exiles | The whole world in one SQLite file. Players blame it for lost items, cause unproven | [hosting guide](https://low.ms/knowledgebase/conan-exiles-save-location-how-to-upload), [complaint](https://forums.funcom.com/t/dbms-issues-with-persistence-you-have-the-wrong-dbms/6885) |
| Divinity: Original Sin 2, Baldur's Gate 3 | Story facts and choices in Osiris, kept in the save | 3.1 |
| BitCraft Online | The whole online world in one SpacetimeDB module (relational, on a server) | [vendor](https://github.com/clockworklabs/SpacetimeDB) |

They get atomic saves, partial updates, moddable content and free tools. SQLite reports reading small blobs about 35% faster than from separate files ([sqlite.org](https://sqlite.org/fasterthanfs.html)). Two lessons: keep terrain and pictures as plain files and only connected facts in the database; and ship a visible "export save", because browsers can evict storage and players then blame the game.

ECS is the closest rival for relationships. Flecs has them as pairs with joins and graph queries, and names the cost, fragmentation: many different pairs make many tables, and query terms with variables are not cached yet ([relationships](https://github.com/SanderMertens/flecs/blob/master/docs/Relationships.md), [queries](https://github.com/SanderMertens/flecs/blob/master/docs/Queries.md)). Its README lists *Tempest Rising* as a user. Bevy 0.16 has one-to-many relationships only ([release notes](https://bevy.org/news/bevy-0-16/)). *Data-Oriented Design* argues for relational thinking about game state, not for running a database ([book](https://www.dataorienteddesign.com/dodbook/node3.html)).

| You need | Use |
|---|---|
| Thousands of items, every frame | Typed arrays or an ECS |
| "What is near this point" | A uniform grid, the heightfield |
| Totals, averages, best scores | An array or an aggregate |
| Settings, last club | `localStorage` |
| Variable depth, mixed types, "why", "what next", "how are these connected" | **Relate** |
| Terrain, pictures, models | Static files |

## 3. The use cases

**Evidence labels.** **A**: a graph database in use at a game company, described by the people who built it. **B**: in shipped games or products, graph-shaped or fact-based, but *not* a graph database. **C**: in production, reported by a vendor or the press, not checked. **D**: demo, hackathon entry or unreleased. **E**: academic.

Times are engine time for one statement: the first run (parse and plan included), then the best and median of the next 40. There is no other warm-up, so medians are higher than in section 2. The box had 4 cores and a load of 17 to 26; the best run is the fair one.

Where graph databases really are in games today:

| Who | What for | Label |
|---|---|---|
| *Here Be Monsters* (Gamesys, Neo4j) | Design-time balancing: over 5,000 items, 800 recipes, 1,500 quests; 8,000 nodes, about 40,000 edges. The author says the analysis "happens statically". Live player data stayed in DynamoDB. [Post](https://theburningmonk.com/2015/04/modelling-game-economy-with-neo4j/), [talk](https://qconlondon.com/london2018/london-2015/presentation/modelling-complex-game-economy-graph-database.html) | A |
| Gamesys bingo | Chat and refer-a-friend graph, referral abuse. [Neo4j](https://neo4j.com/blog/fraud-detection/gamesys-neo4j-competitive-advantage/) | C |
| Faceit (tournament platform) | Friend and tournament suggestions; says 20% of users joined special competitions through them. [Neo4j](https://go.neo4j.com/rs/710-RRC-335/images/Neo4j-case-study-Faceit-EN-A4.pdf) | C |
| Zupee | Wallet anomalies on Neptune; over 5M nodes and edges, under 50 ms "in optimal conditions". [AWS](https://aws.amazon.com/blogs/database/zupee-implements-amazon-neptune-to-detect-wallet-transaction-anomalies-in-real-time) | C |
| Games24x7, Huuuge Games | Collusion at rummy tables; player journeys. One line each. [The Register](https://www.theregister.com/2022/07/19/how_graph_databases_took_over/) (sponsored), [AWS](https://aws.amazon.com/neptune/customers/) | C, weak |
| *Proxi* (Will Wright, Gallium) | A graph of player memories in Neo4j, per a 2017 interview. Unreleased; staff let go in October 2024. [Interview](https://neo4j.com/blog/genai/cindee-madison-data-engineer-gallium-artistic-services/), [Wikipedia](https://en.wikipedia.org/wiki/Proxi) | D |
| KuzuGD | A Godot binding for the embedded graph database Kuzu, so the idea of one inside an engine is not new. No shipped game found. [README](https://raw.githubusercontent.com/kthecoder/KuzuGD/main/README.md) | D |
| Relate hackathon games, November to December 2026 | The closest technical match ([gallery](https://relatedb.ai/projects)); see 3.13 | D |

Everything player-facing in a production game is label B. The patterns are proven; the storage is our choice.

### 3.1 Memory of what the player did: the caddie

**Pattern.** The world is a pool of facts; advice and lines carry conditions; what happened is written back, and that is the "memory".

**Prior art.**
- **Arccos AI Strategy** (B): the real-world version. It uses the golfer's own recorded shots, the course, the wind and the pin to give a club, "your optimal target based on dispersion" and an expected score ([Arccos](https://www.arccosgolf.com/blogs/community/introducing-arccos-ai-strategy-beta)). It does not show which shots it relied on, as far as its page says. That is our opening.
- Valve's dialogue system (B): a query of world facts against rules, the most specific rule wins, **under a microsecond** a lookup. The talk says of it: "You cannot represent this as an SQL query" ([GDC 2012](https://cdn.fastly.steamstatic.com/apps/valve/2012/GDC2012_Ruskin_Elan_DynamicDialog.pdf)).
- Larian's Osiris (B): "a collection of rules that operate on a single, game-wide database" ([Larian](https://docs.larian.game/Osiris_Overview)). *Baldur's Gate 3* uses it too, says a [community guide](https://tom-bg3-modding.github.io/bg3-modding-guides/wiki/osiris-intro.html). Its story databases outgrew the save file and needed a hotfix ([NME](https://www.nme.com/news/baldurs-gate-3-patch-fixes-story-getting-too-big-for-save-files-3481259)). **Cap history from day one.**
- *Versu* (B): the whole simulation state is sentences in a logic database. Its authors list what that gave them: ask anything without new code, stop on "what made this true", trivial saves ([paper](https://www.cs.uky.edu/~sgware/reading/papers/evans2014versu.pdf)).
- Strokes gained (E): `SG = J(start) - J(end) - 1` ([Broadie 2012](https://business.columbia.edu/sites/default/files-efs/pubfiles/4996/assessing_golfer_performance.full.pdf); table in [golf-physics.md](golf-physics.md) 8.3).

**Graph.** `(:Round)-[:HAS_SHOT]->(:Shot {sg, along, side, ground})-[:FROM]->(:Zone)-[:NEXT_TO]-(:Zone)`, `(:Shot)-[:WITH]->(:Club)`.

```cypher name=caddie_from_here store=full
MATCH (z:Zone {id: $zone})-[:NEXT_TO]-{0,1}(near:Zone)
WITH DISTINCT near
MATCH (near)<-[:FROM]-(s:Shot {ground: $ground})-[:WITH]->(c:Club)
WHERE s.kind <> 'putt'
WITH c, s ORDER BY s.seq DESC
RETURN c.id AS club, count(s) AS n, round(avg(s.sg), 2) AS sg, round(avg(s.along), 1) AS along,
       round(avg(s.side), 1) AS side, collect(s.id)[0..6] AS evidence
ORDER BY n DESC
```

**Result** (fairway of Braids): 5-iron 23 shots, SG -0.06, 0.3 m short; 6-iron 7 shots, SG +0.15, 1.2 m short and 2.4 m left; with the ids of the last six of each. First 46.1, best 1.24, median 7.34 ms.

**Not when** the answer is only an average per club: that is one array filter. The graph part is small (a zone, its neighbours, their shots) and the value is the `evidence` list. Shrink small samples: `(n * mean + 8 * norm) / (n + 8)`, and stay silent below three shots. The 8 and the 3 are our starting values.

### 3.2 Routes: lines of play

**Pattern.** Places are nodes, legal moves are edges, search finds a way.

**Prior art.**
- Recast navmeshes say they power AI in Unity, Unreal, Godot and "countless AAA and indie games" (B, [README](https://github.com/recastnavigation/recastnavigation)).
- *EVE Online* tells toolmakers to load systems as nodes and gates as edges and run Dijkstra or A*; players choose shorter or safer (B, [CCP](https://developers.eveonline.com/docs/guides/route-calculation/)).
- **Golf as a stochastic shortest path** (E): states are ball positions, actions are aim and distance, the cost is a stroke. About 10,000 states and 150 million actions took 27 minutes per player and hole on 32 cores ([Stauffer and Guillot](https://arxiv.org/pdf/2309.00485)). Hence our split: heavy sampling offline, a light search in play.

**Graph.** `(:Zone)-[:PLAYS_TO {club, w, now, risk, by}]->(:Zone)`. The build samples each stroke and solves the hole by value iteration; `w = max(0.05, expected total from here with this stroke - expected from the target)`. Summing `w` along a path gives expected strokes. Dijkstra needs weights of zero or more, hence the floor. `by` lists what can close the stroke (geysers, grazing grounds).

```cypher name=lines_of_play store=full
MATCH (a:Zone {id: $from})-[r:PLAYS_TO]->(b:Zone), (t:Zone {id: $cup})
WHERE r.now IS NOT NULL
CALL apoc.algo.dijkstra(b, t, 'PLAYS_TO>', 'now') YIELD path, weight
RETURN r.club AS club, round(r.now + weight, 2) AS expected, [b.name] + [n IN tail(nodes(path)) | n.name] AS stops
ORDER BY expected
```

**Result** (white tee of Braids, a par 5): eight first strokes, from driver at 4.02 to the 4-iron at 4.26. First 45.1, best 0.40, median 0.52 ms.

**Close an edge by setting its weight to `null`, not to a big number:** `SET r.now = null`. The procedure then skips it and no path can contain it. Tested traps:

| Spelling, with the direct way closed | Result |
|---|---|
| `shortestPath((a)-[:P*1..8]->(g))` + `WHERE all(n IN nodes(p) WHERE n.open)` | correct detour |
| `ANY SHORTEST` + the same outer `WHERE` | **no rows**: picks the closed way, then filters it out |
| `ANY SHORTEST` with the condition inside: `-[r:P WHERE r.now IS NOT NULL]->+` | correct detour |
| `apoc.algo.dijkstra` with `now = null` | correct detour |

**Not when** something steers every frame, or for ball flight. A heap in JavaScript does the same search at the same speed; the graph wins on closures, on joining the route to history ("never tried"), and on naming what closed it.

### 3.3 Discovery: the field journal

**Pattern.** Progress is knowledge, and each known thing points at unknown ones.

**Prior art.**
- *Outer Wilds* (B): the ship log has a rumour mode; entries hold rumour facts and explore facts, and a source id draws a line from one entry to another ([mod docs](https://nh.outerwildsmods.com/guides/ship-log), not the studio).
- *Heaven's Vault* (B): over 10,000 lines, each gated by the knowledge it requires and the knowledge that makes it redundant ([Game Developer](https://gamedeveloper.com/business/ideas-and-dynamic-conversation-in-heaven-s-vault)).
- *Path of Exile* (B) publishes its passive and Atlas trees as data ([GGG](https://www.pathofexile.com/developer/docs/data)).

**Graph.** `(:Player)-[:FOUND]->(:Feature)`, and 28 kinds of link between features: `PREYS_ON`, `EATS`, `SHARES_WATER_WITH`, `INDICATES`, `MADE_OF`, `FLOWS_INTO`, `COLOURS` ... each with its published source.

```cypher name=journal_frontier store=early
MATCH (p:Player {id: 'me'})-[f:FOUND]->(k:Feature)-[l]-(u:Feature)
WHERE NOT EXISTS { (p)-[:FOUND]->(u) }
WITH u, l, k, f ORDER BY f.seq DESC
RETURN u.id AS unfound, count(l) AS leads, collect(k.id + ' ' + type(l))[0..3] AS via
ORDER BY leads DESC, unfound LIMIT 5
```

**Result** (48 of 87 found): grizzly with 4 leads, then the orange mat *Phormidium* with 3. First 51.4, best 2.19, median 15.5 ms.

**No separate `REQUIRES` tree.** The obvious design adds `REQUIRES`/`REVEALS` edges. They are not needed: the scientific link *is* the reveal, read in either direction, and a second tree would have to be kept in step with the first. A locked tree also punishes players for playing holes out of order.

**Not when** the list is flat ("collect 50 feathers"). That is a table.

### 3.4 Systems that affect each other: linked geysers

**Pattern.** A change here has consequences there, to any depth.

**Prior art.** *Here Be Monsters* asked for everything made directly or indirectly from White Bread: ten recipes, and five more through Sausage (A, [post](https://theburningmonk.com/2015/04/modelling-game-economy-with-neo4j/)).

**The real thing.** Beehive usually follows its Indicator, and Cistern Spring drains after a Steamboat eruption, about 100 m away ([USGS](https://www.usgs.gov/observatories/yvo/news/complex-plumbing-systems-steamboat-geyser-and-cistern-spring); intervals from the [NPS table](https://www.nps.gov/yell/planyourvisit/geyser-activity.htm) and GeyserTimes in [yellowstone-sites.md](yellowstone-sites.md) section 4).

**Graph.** `(:Feature)-[:INDICATES {lagMin, lagMax, source}]->(:Feature)`, `-[:SHARES_WATER_WITH]->`, `(:Eruption {clock})-[:OF]->(:Feature)`.

```cypher name=geyser_signs store=full
MATCH (s:Feature)-[l:INDICATES]->(g:Feature)-[:SEEN_AT]->(:Hole {id: $hole})
MATCH (e:Eruption {round: $round})-[:OF]->(s)
WITH s, g, l, max(e.clock) AS ran
RETURN s.name AS sign, g.name AS expect, ran + l.lagMin * 60 AS earliest, ran + l.lagMax * 60 AS latest, l.source AS source
```

**Result:** Beehive's Indicator ran at 300 s, so expect Beehive between 420 s and 2,100 s. First 2.66, best 0.11, median 0.17 ms.

**Be honest about size.** The shipped content has **one** `INDICATES` link and two `SHARES_WATER_WITH` links. A lookup table would forecast just as well. The links earn their place in the journal and in "Why?". There is no long eruption cascade in the literature we read, so do not invent one.

**Not when** the system is continuous. *Red Thread*, a Relate demo with all rules in Cypher, reports 0.5 s for a 12-day season of 37 people and **8 s for 922** (D, [README](https://github.com/narmi924/red-thread)).

### 3.5 Causes: "Why?"

**Pattern.** Each event keeps a link to what caused it.

**Prior art.**
- *City of Gangsters* (B, 2021): relationships carry a list of events with text for the player ("they heard that you beat up their family member"), over about 1,200 characters, queried in a small logic language in the shipped client ([paper](https://cdn.aaai.org/ojs/18912/18912-52-22678-1-2-20211004.pdf)). One of its authors later used the Datalog TED in *Rise of Industry 2* (B, weak: one line in a [paper](https://ceur-ws.org/Vol-4090/paper10.pdf)).
- *Crusader Kings 3* 1.7 (B): characters keep memories, and events cite them ([dev diary mirror](https://devtrackers.gg/crusader-kings/p/2a45f27a-dev-diary-105-1-7-bastion-update)).
- Both give a reason one step deep. Chains of several steps kept as a graph I found only in Relate demos (3.13).
- CD Projekt's quest director: late consequences impress most, but must be "clear and visible" (B, [Game Developer](https://www.gamedeveloper.com/marketing/10-key-takeaways-from-the-quest-design-of-cyberpunk-2077-and-the-witcher-3)).

**Graph.** `(:Event)-[:ABOUT]->(:Herd|:Feature)`, `(:Event|:Eruption)-[:CAUSED_BY {rel}]->(:Event|:Eruption|:Shot)`.

```cypher name=why store=early
MATCH (:Herd {id: $id})<-[:ABOUT]-(e:Event)
WITH e ORDER BY e.seq DESC, e.id DESC LIMIT 1
MATCH p = (e)-[:CAUSED_BY*0..12]->(root) WHERE NOT EXISTS { (root)-[:CAUSED_BY]->() }
RETURN [n IN nodes(p) | coalesce(n.text, n.club + ' on ' + n.hole)] AS chain
ORDER BY length(p) DESC LIMIT 1
```

**Result:** "the Hayden bison left Hayden Valley for Midway Geyser Basin", because "Your ball landed among the bison", because of "4i on hayden". First 18.8, best 0.14, median 0.25 ms.

**This is the strongest case for the graph:** the path is the explanation, and one statement serves herds, eruptions and discoveries. **Not when** you would log every bounce. Record only what the player can see, and never delete an event: add a new one that ends it.

### 3.6 Story from data: the round recap

**Pattern.** Search the chain of events for shapes worth telling ("story sifting").

**Prior art.** *Gossamer* searches characters' memories, each in its own DataScript database, with sifting patterns: the nearest academic precedent for an embedded database per mind (E, [paper](https://mkremins.github.io/publications/Gossamer_CoG2023.pdf)). *Playtracer* and *Glyph* draw many players' runs as state graphs (E, [2010](https://grail.cs.washington.edu/projects/playtracer/fdg2010/fdg2010.pdf), [2021](https://arxiv.org/pdf/2106.13742)). Playtracer's authors warn that continuous state must first be cut into features ([2011](https://grail.cs.washington.edu/projects/playtracer/fdg2011/fdg2011.pdf)); our zones are that cut. *Dwarf Fortress* Legends links figures, events and places (B, [wiki](https://dwarffortresswiki.org/index.php/Legends)). *Hades* picks among written events by the state of the run (B, [Game Developer](https://gamedeveloper.com/design/how-supergiant-weaves-narrative-rewards-into-i-hades-i-cycle-of-perpetual-death)).

**Graph.** The one that is already there. Each pattern is one statement plus one sentence.

```cypher name=sift_moved_on store=full
MATCH (:Round {id: $round})-[:HAS_SHOT]->(x:Shot)<-[:CAUSED_BY]-(:Event {kind: 'disturbed'})<-[:CAUSED_BY]-(m:Event {kind: 'moved'})-[:ABOUT]->(h:Herd)-[:AT]->(g:Ground)-[:ON_HOLE]->(t:Hole)
RETURN x.club AS club, x.hole AS struckOn, h.name AS herd, g.name AS ground, t.name AS hole
ORDER BY m.seq DESC LIMIT 1
```

**Result:** the 4-iron on Slow Water (Hayden) sent the Hayden elk to "the meadow north-west of the green" on the same hole. Six hops from the round to where the herd stands now. First 19.2, best 0.10, median 0.13 ms.

**Not when** the pattern is a total. "Best round so far" is a sort. Keep 12 to 20 patterns, rare ones first, and never tell the same one twice within two rounds.

### 3.7 Checking content before it ships

**Pattern.** Treat the content as a graph and prove things about it.

**Prior art.** The only label A: *Here Be Monsters* priced items from their inputs and stated rules such as "a quest should not reward items whose total price exceeds the quest's price"; the post does not say they ran as an automatic gate ([post](https://theburningmonk.com/2015/04/modelling-game-economy-with-neo4j/)). *SoftLock*, on Relate, lists reachable states and finds the move after which a level cannot be won (D, [README](https://github.com/esineokov/softlock)). Ubisoft researchers built a dependency graph of a whole game: code was 2.8% of nodes, and other assets touched 95.7% of edges, so **check data, not only code** (E, [ICSE 2024](https://rebels.cs.uwaterloo.ca/papers/icse2024_sun.pdf)). *The Witcher 3* and *Horizon Zero Dawn* author quests as graphs (B, [Impress Watch, Japanese](https://game.watch.impress.co.jp/docs/news/749169.html), [Guerrilla](https://www.guerrilla-games.com/media/News/Files/GDC2017_Szczepanski_BuildingNonLinearNarrativesInHorizonZeroDawn.pdf)). *Unexplored* builds dungeons by rewriting graphs, with about 5,000 rules in each of two generators (B, [Boris the Brave](https://www.boristhebrave.com/2021/04/10/dungeon-generation-in-unexplored/)). We do not generate holes: the ground is real.

**Graph.** The whole content graph as the player will load it: `(:Zone)-[:PLAYS_TO {by}]->(:Zone)`, `(:Feature)--(:Feature)`.

```cypher name=ci_closures store=full
MATCH (h:Hole)-[:HAS_ZONE]->(:Zone)-[r:PLAYS_TO]->()
UNWIND r.by AS closer
WITH DISTINCT h, closer
MATCH (h)-[:HAS_ZONE]->(t:Zone {kind: 'tee'}), (h)-[:HAS_ZONE]->(c:Zone {kind: 'cup'})
WHERE NOT EXISTS { (t)-[r:PLAYS_TO WHERE NOT closer IN r.by]->+(c) }
RETURN h.id AS hole, closer, collect(t.id) AS stuckTees
```

**Result:** no rows. On all nine holes, whichever single geyser or herd closes, every tee still has a way to the cup. First 347, best 73.2, median 114 ms.

```cypher name=ci_orphans store=full
MATCH p = ANY SHORTEST (s:Feature {starter: true}) ((a:Feature)--(b:Feature))+ (x:Feature)
WITH collect(DISTINCT x.id) AS reached
MATCH (u:Feature) WHERE u.starter IS NULL AND NOT u.id IN reached
RETURN collect(u.id) AS unreachable
```

**Result:** empty; every journal entry can be found from what a new player meets. First 237, best 54.3, median 70.7 ms.

**Trap.** The natural spelling, `WHERE NOT EXISTS { (:Feature {starter: true})-[:!SEEN_AT]-*(u) }`, took **17 s** here, and the `ANY SHORTEST` form without node labels inside failed with `WalkBudgetExceeded` after 10 million steps. Undirected `*` walks every trail, through clubs, shots and rounds. Use `ANY SHORTEST` and label the inner nodes.

**Not when** twenty lines of code will do. The build's own check (`playable()` in `tools/graph/check.ts`) asks the same reachability question with a stack and a set, on data that never enters the engine. Keep both: one guards the file, the other guards the loaded graph.

### 3.8 Creatures that remember: herds

**Pattern.** Characters keep history that changes what they do later.

**Prior art.** *City of Gangsters* (B, 3.5) is the closest: rules look for link patterns and add an event that expires, with tens of rules, not hundreds. Its authors praise easy changes, warn about missing debugging tools, and point out that one can have such queries **without** a database. *Watch Dogs: Legion* keeps people you met, and for example their siblings, in "a big relational database called Census" and unpacks them on demand (B, [Engadget](https://www.engadget.com/2019/06/10/watch-dogs-legion-e3-first-look/), [Game Developer](https://gamedeveloper.com/design/how-watch-dogs-legion-s-play-as-anyone-simulation-works)). *Talk of the Town* gives each character beliefs with evidence, which spread, fade and can be wrong (E, [paper](https://cdn.aaai.org/ojs/12825/12825-52-16341-1-2-20201228.pdf)). *Prom Week* runs over 5,000 influence rules on relationships and a facts database (E, [paper](https://cs.uky.edu/~sgware/reading/papers/mccoy2014cif.pdf)). *Shadow of Mordor*'s Nemesis system adds events to each orc and scores them: a list per character, not a graph (B, [Tom's Hardware](https://www.tomshardware.com/news/nemesis-system-shadow-of-war,35988.html)). See the patents in section 6.

**Graph.** `(:Herd)-[:AT]->(:Ground)-[:ON_HOLE]->(:Hole)`, `(:Herd)-[:RANGES {seasons}]->(:Hole)`, `(:Event)-[:ABOUT]->(:Herd)`.

```cypher name=herd_moves_on store=full write
MATCH (h:Herd {id: $herd})-[at:AT]->(:Ground)-[:ON_HOLE]->(here:Hole)
MATCH (h)-[u:RANGES]->(there:Hole)<-[:ON_HOLE]-(g:Ground)
WHERE there.id <> here.id AND there.season IN u.seasons AND NOT EXISTS { (:Herd)-[:AT]->(g) }
MATCH (d:Event {kind: 'disturbed', round: $round})-[:ABOUT]->(h)
WITH h, at, here, there, g, d
ORDER BY point.distance(point({longitude: here.lon, latitude: here.lat}), point({longitude: there.lon, latitude: there.lat})), g.id, d.seq DESC LIMIT 1
DELETE at
CREATE (h)-[:AT {moved: true, event: $id}]->(g)
CREATE (h)<-[:ABOUT]-(m:Event {id: $id, kind: 'moved', round: $round, seq: $seq, text: h.name + ' left ' + here.place + ' for ' + there.place})-[:CAUSED_BY {rel: 'because'}]->(d)
RETURN m.text AS text, there.id AS hole, g.name AS ground
```

**Result** (run and rolled back): "the Hayden bison left Hayden Valley for Midway Geyser Basin", now on "the left side of the fairway" there. First 17.2, best 2.70, median 14.1 ms.

**Not when** it moves on screen. The graph says *which place*; TypeScript walks the animals there.

### 3.9 Rules between species: a wolf nearby

**Pattern.** Behaviour follows from the kind of link, not from a script per pair.

**The obvious version is backwards.** It has predators driving elk onto the fairway. In the Yellowstone area, GPS-collared elk used conifer woods *more* and open meadows *less* when wolves were present (E, [Creel et al. 2005](https://www.esapubs.org/bulletin/backissues/086-4/pdf_web/photo1_86_4.pdf)). In northern Yellowstone, elk avoided open grassland when wolves were active and went back when they were not, mostly at night (E, [Kohl et al. 2018](https://qanr.usu.edu/wild/labs/macnulty-lab/files/kohl-et-al-2018.pdf)). So the true rule is also the better mechanic: **hear wolves, and the elk clear the meadow.** It gives instead of taking.

**Graph.** `(wolf)-[:PREYS_ON]->(elk)<-[:OF_SPECIES]-(:Herd)-[:RANGES]->(:Hole)<-[:ON_HOLE]-(:Ground)`, and the strokes each ground can close (`by`).

```cypher name=wolf_opens store=full
MATCH (w:Feature {id: 'wolf'})-[:PREYS_ON]->(:Feature {id: 'elk'})<-[:OF_SPECIES]-(h:Herd)-[:RANGES]->(x:Hole)<-[:ON_HOLE]-(g:Ground)
WHERE EXISTS { (w)-[:SEEN_AT]->(x) }
WITH h, x, g, COUNT { (x)-[:HAS_ZONE]->(:Zone)-[r:PLAYS_TO]->() WHERE g.id IN r.by } AS strokes
WHERE strokes > 0
RETURN h.name AS herd, x.name AS hole, g.name AS leaves, strokes AS reopened ORDER BY reopened DESC
```

**Result:** one place in the whole park: the Hayden elk, on Slow Water, leaving "the right side of the fairway" reopens 97 strokes. First 82.3, best 51.7, median 70.1 ms. On the previous content version the answer was *nowhere*, so run this again whenever grazing grounds move.

The same links answer a longer question for the journal, a well-studied food-web story:

```cypher name=food_web store=full
MATCH (start:Feature {id: $start})-[:PREYS_ON]->(x)<-[:PREYS_ON]-(y)-[:PREYS_ON|EATS|EATS_SEEDS_OF]->(z)
WHERE y <> start AND z <> x
RETURN x.name AS fewer, y.name AS hungry, collect(z.name) AS turnsTo
```

**Result** (start: lake trout): fewer Yellowstone cutthroat trout leaves the grizzly hungry, and it turns to army cutworm moths, bison, elk and whitebark pine. First 7.84, best 0.06, median 0.06 ms. The study behind it says bear predation on elk calves *may* have increased once the trout declined ([paper](https://pmc.ncbi.nlm.nih.gov/articles/PMC6426464/)). The game must also say "may".

**Not when** there is only one pair. With wolf and elk alone, an `if` is enough.

### 3.10 Choosing the way: the road

**Pattern.** A map as a graph the player routes through. Prior art: *EVE*, 3.2.

**Graph.** `(:Hole)-[:ROAD {miles}]-(:Place)`: nine holes, eight junctions, 18 stretches of road.

```cypher name=roads store=full
MATCH (a:Hole {id: $from}), (b:Hole) WHERE b.id <> $from
CALL apoc.algo.dijkstra(a, b, 'ROAD', 'miles') YIELD path, weight
RETURN b.id AS hole, round(weight, 1) AS miles, [n IN nodes(path) WHERE n:Place | n.name] AS via
ORDER BY miles
```

**Result** (from Norris): Lower Falls 13.5 miles via Norris Junction and Canyon Village, Washburn 19.9, Hayden 20.8, and five more. First 2.16, best 0.27, median 0.36 ms.

**Not when** speed or need decides: a fixed 9 by 9 table would do. It is in the graph because the holes already are, and `via` is what the road screen prints.

### 3.11 A new challenge every day

**Pattern.** Generate content by asking for things that fit together.

**Prior art.** *Spelunky*'s daily: everyone plays "an identical set of levels" (B, [Game Developer](https://gamedeveloper.com/design/the-understated-genius-of-the-i-spelunky-i-daily-challenge)).

**The catch.** A challenge that is the *same for everyone* cannot depend on *this player's* graph. So the date seeds the three holes and the weather in plain code. The graph can then choose the one thing **you** should look for there.

**Graph.** The journal frontier (3.3), kept to the holes of the day.

```cypher name=daily_find store=early
MATCH (p:Player {id: 'me'})-[:FOUND]->(k:Feature)-[l]-(u:Feature)-[:SEEN_AT]->(h:Hole)
WHERE h.id IN $holes AND NOT EXISTS { (p)-[:FOUND]->(u) }
RETURN u.id AS find, h.id AS hole, count(DISTINCT l) AS leads
ORDER BY leads DESC, find LIMIT 3
```

**Result** (Hayden, Lower Falls, Washburn): the grizzly at Hayden or Washburn (4 leads each), then the nutcracker at Washburn (2). First 3.80, best 0.18, median 0.24 ms.

**Not when** a seeded shuffle is enough, which it is for holes, wind and season.

### 3.12 Ghosts and "what if"

**Pattern.** Compare this run with an earlier one, or with the run you could have had.

**Prior art.** Racing ghosts: a recording of an earlier run to race against (B, [Mario Wiki](https://www.mariowiki.com/Ghost_(Mario_Kart))). Chess review: the tool walks you through the mistakes of your own game and lets you try other moves from each (B, [Lichess](https://lichess.org/@/lichess/blog/learn-from-your-mistakes/WFvLpiQA)). For golf, the useful cut is **choice against execution**: was it the wrong club, or a bad swing?

**Graph.** `(:Round)-[:HAS_CARD]->(:Card)-[:CARD_OF]->(:Hole)`, `(:Shot)-[:FROM]->(:Zone)-[:PLAYS_TO {w}]->(:Zone {worth})`: what you did, beside what you could have done.

```cypher name=ghosts store=full
MATCH (r:Round)-[:HAS_CARD]->(c:Card)-[:CARD_OF]->(:Hole {id: $hole})
WHERE r.id <> $round
WITH r, c ORDER BY r.seq DESC LIMIT 3
MATCH (r)-[:HAS_SHOT]->(s:Shot {hole: $hole})
WITH r, c, s ORDER BY s.k
RETURN r.id AS round, c.strokes AS strokes, collect([s.ex, s.ez]) AS ends ORDER BY strokes
```

**Result:** the last three visits to Braids with every resting place, ready to draw. First 6.92, best 0.35, median 0.53 ms. (An array of rounds would do.)

```cypher name=what_if store=full
MATCH (:Round {id: $round})-[:HAS_SHOT]->(s:Shot)-[:FROM]->(a:Zone)-[x:PLAYS_TO]->(b:Zone)
WHERE s.kind <> 'putt'
WITH s, x.club AS club, min(x.w + b.worth) AS v ORDER BY v
WITH s, collect({club: club, v: v}) AS options
WITH s, options[0] AS best, [o IN options WHERE o.club = s.club][0] AS mine
WHERE mine IS NOT NULL AND mine.v - best.v > 0.05
RETURN s.hole AS hole, s.k AS stroke, s.club AS played, best.club AS better, round(mine.v - best.v, 2) AS choiceCost, round(s.sg, 2) AS sg
ORDER BY choiceCost DESC LIMIT 3
```

**Result:** on Midway, stroke 2, you played 8-iron where the 7-iron was the better choice by 0.20 strokes, yet the shot gained 0.16. First 9.10, best 1.32, median 2.04 ms. So the club was the worse choice and the swing made up for it: two numbers that a scorecard cannot tell apart.

**Not when** the swing itself must be replayed: that needs the stored seed and swing (golf-physics.md section 10), not the graph.

### 3.13 The lens: let the player look

**Pattern.** Show the machine. The graph around whatever is on screen, and read-only questions typed by hand.

**Prior art.** All D, from the [Relate gallery](https://relatedb.ai/projects) (876 projects on 22 December 2026). Descriptions are the authors'; I read the READMEs and did not run the games.

| Project | What Relate does | What we take |
|---|---|---|
| [Table for Trouble](https://github.com/AvenueValley/table-for-trouble) | WASM in a worker; every scoring rule is a Cypher pattern, incidents form `TRIGGERED` chains | The architecture. Show the matched pattern |
| [Red Thread](https://github.com/narmi924/red-thread) | WASM + OPFS, 46 rules, every event has `CAUSED_BY` | Following a cause back is the fun part; simulating everything in Cypher is not |
| [Worlds](https://github.com/anagnole/relatehack) | One graph for truth, one per character for belief. Needs Python and a language model | Our `FOUND` does this for one mind |
| [SoftLock](https://github.com/esineokov/softlock) | State graph, search for unwinnable moves, up to 2,000 states in the browser | 3.7 |
| [Contradict Case #047](https://github.com/2129984020-eng/contradict-case047-relate) | Contradictions across 3-4 hops. Needs a Python server | Show the matched path |
| [Allay](https://github.com/martinohanlon/Allay) | Minecraft recipes and live inventory in one graph | Join fixed content to live state |

**Graph.** All of it.

Relate's own repository has a small dungeon in which every move is a Cypher statement (`extensions/relate-dungeon`).

```cypher name=connect_two store=full
MATCH p = ANY SHORTEST (a:Feature {id: $a}) ((x:Feature)--(y:Feature))+ (b:Feature {id: $b})
RETURN [n IN nodes(p) | n.name] AS chain, [r IN relationships(p) | type(r)] AS links
```

**Result:** Grand Prismatic Spring is `MADE_OF` geyserite, as is Old Faithful, which is `NEAR` the bison, which the gray wolf `PREYS_ON`. First 5.57, best 0.10, median 0.11 ms.

"How are these two things connected?" is the question a graph answers most directly, and it is a good toy. A breadth-first search in code gives the same path; here it takes three lines and works over every kind of link. **Not when** it becomes homework: it is optional, and nothing is locked behind it.

### 3.14 History as statistics

**Pattern.** Totals over everything played: where do I lose strokes? **Prior art** for the measure: Broadie, 3.1. **Graph.** `(:Round)-[:HAS_SHOT]->(:Shot {kind, k, toPin, sg})`.

```cypher name=sg_parts store=full
MATCH (r:Round)-[:HAS_SHOT]->(s:Shot)
WITH r, s, CASE WHEN s.kind = 'putt' THEN 'putting' WHEN s.k = 1 THEN 'tee' WHEN s.toPin < 45 THEN 'short' ELSE 'approach' END AS part
RETURN part, count(s) AS shots, round(sum(s.sg) / count(DISTINCT r), 2) AS perRound ORDER BY perRound
```

**Result:** short game -0.40 strokes a round, tee -0.26, approach +0.26, putting +1.26 (the stand-in golfer putts too well). First 17.3, best 3.14, median 7.54 ms.

**Not when** you need nothing else: this is a table query, done here only because the shots are here. *Lineage* shows where play data does become a graph: groups found in about 6 million trades matched likely real-money traders, checked only by correlation with listings (E, [paper](https://ar5iv.labs.arxiv.org/html/1801.06368)).

### 3.15 Dialogue rules in the database

**Pattern.** Lines with `NEEDS` and `MADE_REDUNDANT_BY` links to facts; the most specific line that fits is said. **Prior art.** Valve (3.1) and Heaven's Vault (3.3), both B. **Graph.** `(:Line)-[:NEEDS|MADE_REDUNDANT_BY]->(:Fact {on})`, `(:Round)-[:SAID]->(:Line)`.

```cypher name=dialogue store=full synthetic
MATCH (l:Line)
WHERE NOT EXISTS { (l)-[:NEEDS]->(f:Fact) WHERE NOT f.on }
  AND NOT EXISTS { (l)-[:MADE_REDUNDANT_BY]->(g:Fact) WHERE g.on }
  AND NOT EXISTS { (:Round {id: $round})-[:SAID]->(l) }
RETURN l.id AS id ORDER BY COUNT { (l)-[:NEEDS]->() } DESC, l.id LIMIT 1
```

**Result** on 300 made-up lines and 60 facts: one line. First 28.4, best 12.2, median 23.9 ms. **Not when** lines are many and conditions are flat, which is our case: Valve does this in under a microsecond, so **use a table in TypeScript.** The recap patterns (3.6) already are "a line with a condition", in the one place where the condition is a path.

### 3.16 Looked at and left out, no statement run

| Idea | Why not |
|---|---|
| **Rivals who remember you** | Patents (section 6), and a golf rival needs characters, voices and a ladder that this game does not have |
| **Language-model caddie on graph memory** | Needs a key, a server or gigabytes. *Generative Agents* keeps memories as a scored list, not a graph (E, [paper](https://ar5iv.labs.arxiv.org/html/2304.03442)); Zep's time-aware graph on Neo4j is tested on chat recall (vendor, [paper](https://arxiv.org/html/2501.13956)); *Allay* reports 36/36 with the graph against 8/36 without (D, self-reported). I found no shipped game confirmed to do this. The graph would be the right grounding if it is ever added |
| **Friends, matchmaking, anti-cheat** | Need a server. Production use elsewhere is label C |
| **Sharing a round as a file** | Possible later: the save is already JSON. Import under a second `Player` node, and share rounds, not grudges (section 6) |
| **Eruptions that change the wind** | No source for it at the scale of a hole. Spray and steam drift *with* the wind; that belongs to the renderer |

## 4. Ranking for this game

Scores are my judgement, 0 to 5. **Value**: would a player notice it gone? **Need**: 5 means a graph is clearly the simplest way to do it (code could still, section 6), 1 means an array would do. **Ease**: how directly the data and engine support it now. **Risk**: legal, factual, performance or design (5 is worst). Total = value + need + ease - risk. A low **need** is not a reason to drop a feature; it is a reason not to build it *for the graph*.

| # | Use case | Value | Need | Ease | Risk | Total | Decision |
|---|---|---|---|---|---|---|---|
| 1 | "Why?" chains (3.5) | 4 | 5 | 5 | 1 | 13 | **Build** (M5) |
| 2 | Field journal: finds point at finds (3.3) | 5 | 4 | 5 | 1 | 13 | **Build** (M3) |
| 3 | Round recap from patterns (3.6) | 4 | 4 | 5 | 1 | 12 | **Build** (M8) |
| 4 | Graph lens (3.13) | 3 | 5 | 5 | 1 | 12 | **Build** |
| 5 | Lines of play that open and close (3.2) | 5 | 3 | 4 | 2 | 10 | **Build** (M2) |
| 6 | Caddie that cites your shots (3.1) | 5 | 2 | 5 | 2 | 10 | **Build** (M1) |
| 7 | Linked geysers as a forecast (3.4) | 4 | 2 | 5 | 1 | 10 | **Build** (M4), kept small |
| 8 | Road routes between holes (3.10) | 3 | 2 | 5 | 0 | 10 | **Build**, on data already there |
| 9 | Content checks (3.7) | 1 | 3 | 5 | 0 | 9 | **Build** (M6), beside the plain-code check |
| 10 | Herds that remember (3.8) | 4 | 3 | 4 | 2 | 9 | **Build** (M7), after 1 to 7 |
| 11 | Ghost traces (3.12) | 3 | 1 | 5 | 0 | 9 | **Build**, array or graph |
| 12 | What if: choice against execution (3.12) | 4 | 3 | 4 | 2 | 9 | **Maybe**: first addition after launch |
| 13 | Personal find for the daily (3.11) | 2 | 3 | 5 | 1 | 9 | **Maybe**; the daily itself stays seeded code |
| 14 | Strokes gained by part of the game (3.14) | 3 | 1 | 5 | 1 | 8 | **Build** as a sum; feeds 6 and 12 |
| 15 | Wolves clear the meadow (3.9) | 3 | 2 | 4 | 2 | 7 | **Maybe**: one place on the course today |
| 16 | Dialogue rules in the graph (3.15) | 3 | 1 | 4 | 1 | 7 | **Skip**: TypeScript table |
| 17 | Shared rounds (3.16) | 2 | 2 | 3 | 2 | 5 | **Maybe** (M9), after launch |
| 18 | Rivals who remember (3.16) | 3 | 3 | 2 | 5 | 3 | **Skip**: patents, characters |
| 19 | Eruptions change the wind (3.16) | 2 | 0 | 3 | 4 | 1 | **Skip**: unsupported science |
| 20 | Language-model caddie (3.16) | 2 | 2 | 1 | 5 | 0 | **Skip**: key, server or gigabytes |

## 5. What to build, exactly

Statement names are those in `src/graph/queries.ts`. Every mechanic must still work, more quietly, if the engine is slow or fails to load.

**M5 "Why?"** Beside any odd thing (a herd out of place, a closed line, a geyser about to blow) is a small "Why?". Tap it: *"The Hayden bison left Hayden Valley for Midway Geyser Basin, because your ball landed among the bison, because of your 4-iron on Slow Water, today."* Tap the last line and the map draws that shot. Graph: `(:Herd)<-[:ABOUT]-(:Event)-[:CAUSED_BY*]->(:Shot)`. Statements `why`, `whyEruption`, `whyVent`, `findCause`. **Every change to the world must write its cause in the same transaction**, or "Why?" goes silent.

**M3 Field journal.** A find fills in its page and pencils in what it points at as a clue, not a name: *"Something hunts the cutthroat trout. Stay a hundred yards away. Look on Lookout."* The relation is the clue, the hole is the lead. A found place gains colour and a label on the park map. No hole is ever locked behind a find. Graph: `(:Player)-[:FOUND]->(:Feature)-[any science link]-(:Feature)-[:SEEN_AT]->(:Hole)`. Statements `find`, `frontier`. Every link carries a source; invented ones must be marked `source: 'game'` (one today).

**M8 Recap.** After the round, up to three lines and a map: *"Your 4-iron moved the Hayden bison. Next time, look for it on Prismatic."* *"From the same place where your 4-iron finished in the meadow on Tuesday, the driver finished on the fairway."* 13 patterns in `src/graph/sift.ts`, rarest first; one told in the last two rounds is skipped. Graph: whatever the round touched.

**Graph lens.** Backquote key, or "Look underneath" in the journal: the graph around the current thing, "how are these two connected?", and a read-only Cypher box. Limit variable-length patterns there (6 hops, a deadline), because one unbounded undirected `*` took 17 s in testing.

**M2 Lines of play.** On the tee, one to four lines on the yardage map: the safe one, the best expected score, the bold one, and one you have never tried, each with its club, places and expected strokes. If a herd grazes on a line or an eruption covers it, the line is struck out *with the reason* and the next best appears. "Wait" moves the clock and may reopen it. Graph: `PLAYS_TO` with `now` set to `null` while `by` contains something active. Statements `weigh`, `shut`, `linesFrom`, `linesIfOpen`, `fewest`. Two lines can carry the same name ("driver to the right side of the fairway"); add the second place to tell them apart.

**M1 Caddie.** At the ball: *"5-iron. 205 yards to the flag, playing 212. Your last six from here flew 205."* "Why?" opens those six shots. Below three shots it gives yardage only. With 23 shots of about zero it also says little, and that is right: the answer must change a choice. Advice goes in the order rules, then line, then habit. Graph: `(:Shot)-[:FROM]->(:Zone)-[:NEXT_TO]-`. Statements `shotsHere`, `shotsLike`, `clubForm`.

**M4 Linked geysers.** On Firehole (Upper Geyser Basin): *"Beehive's Indicator is running. Beehive follows a few minutes later."* A player who knows can wait or hurry. Steamboat and Cistern appear only as a journal pair: Steamboat's intervals are far too long to time a round by ([sites](yellowstone-sites.md), section 4). Spray crosses a line and shuts it; steam and drift follow the wind and never change it. Graph: `INDICATES {lagMin, lagMax, source}`. Statements `erupt`, `signs`. One published pair is enough. Do not invent more.

**M7 Wildlife that remembers.** A ball landing within 23 m of bison or elk, or 91 m of a bear or wolf ([NPS distances](https://www.nps.gov/yell/planyourvisit/safety.htm)), disturbs the group: free drop outside, one stroke if it landed among them, and the group moves to another ground of its species in season. It is still there at the start of the next round; after that the seed of the round places it again. Bison winter near warm ground ([NPS](https://www.nps.gov/yell/learn/nature/bison.htm)), so season moves them too. Statements `disturb`, `walkAway`, `moveOn`, `holdHerds`. **Animals only ever avoid. No leaders, no ranks, no grudges, no revenge** (section 6).

**M6 Checks.** `node tools/graph/validate.mjs` fails the build if any tee cannot reach its cup with any single geyser or herd closed, any journal entry cannot be reached from what a new player meets, or any science link has no source. The same statements run on the store the player gets.

**Roads.** Between holes the map shows the miles and the way: *"Lower Falls, 13.5 miles by Norris Junction and Canyon Village."* Statement `roads`.

**Ghosts and history.** Faint traces of your last rounds on the hole, their resting places from the graph (`traces`). Strokes gained weigh the clubs and lines (`clubForm`) and are not shown. Statistics only; plain code may do both.

**First "maybe" to build: what if.** After a hole, one line: *"The 8-iron on 2 was the wrong club by 0.2 strokes; the swing saved you 0.16."* Already one statement (3.12). It is held back because it is only as good as the stroke model, and a confident wrong lesson is worse than none.

### Where the graph runs

```
main thread   physics, render, input: typed arrays only
   |  message at a decision point, never awaited in a frame
worker        Relate WASM, one OPFS store, one writer
   |  small answers: advice, lines, closures, herd moves, pages, recap
main thread   copies them into arrays, then animates
```

| Moment | Read | Write (one transaction) |
|---|---|---|
| Arrive at a hole | lines, closures, herds, features, frontier | costs and closures of its strokes |
| Reach the ball | caddie, line | none |
| Ball at rest | none (the nearby check is plain code) | shot, disturbed herd, finds, causes |
| Hole out | none | card, then checkpoint |
| Round over | recap patterns, causes | recap, tallies, herds that move on |

- **World and history share one store**, because a statement reads one graph. Nodes from the content have fixed ids and are updated in place, so a save outlives a content release. (Here: 995 of 995 shots.)
- **Cap history.** Keep the newest 1,000 shots, and fold older ones into `(:Zone)-[:TALLY {n, ratio}]->(:Club)`. Reopening costs grow with size, and *Baldur's Gate 3* needed a hotfix for this kind of growth.
- **Never delete an event; add one.** Guerrilla found that undoing story steps was the part its quest graph did not support (3.7).
- Pass the clock in. `rand()` and `datetime()` in a statement make replays differ.
- If the store will not open (private window, second tab), play from memory and say plainly that the round will not be saved.
- If the engine traps, restart the worker and reopen; the round in progress stays on the main thread.

## 6. Limits and honest caveats

**What would make this wrong.**

- **A graph database is not required.** `Map`s and arrays would cover every *build* row, faster. What Relate gives is one place, one language and paths as answers, for 5.8 MB of download. If only M1, M2 and M4 ship, that is not worth it.
- **Young dependency.** Relate 1.7.x; I found no shipped game on it. Keep it behind one interface with a plain fallback. The earlier browser graph database, Kuzu, was archived in October 2025 ([The Register](https://www.theregister.com/2025/10/14/kuzudb_abandoned/)) after Apple agreed to buy its maker ([Waterloo](https://cs.uwaterloo.ca/news/waterloo-based-graph-database-start-up-kuzu-acquired-apple)).
- **No phone measured.** Not time, memory or iOS Safari storage. The 4 to 8 times factor is an assumption. Test on a real mid-range phone before fixing budgets.
- **The histories are synthetic.** A stand-in golfer's 34 rounds have realistic size but not a person's habits. Whether caddie advice *feels* right is untested.
- **Timings are from a busy shared machine** (load 17 to 26 on 4 cores). Medians vary by 5 times between runs; the best runs are stable.
- **The journal is thinly linked.** 112 links over 87 entries, and one `INDICATES` link. The journal is only as good as its links; more well-sourced ones help more than more code.

**Science the game must not get wrong.** "May" where the paper says "may" (bears and elk calves). No invented geyser links. Wolves and elk: behavioural effects of wolves are argued over in the literature the cited studies discuss, so describe where elk go, not what it does to the forest. Thermal ground is never playable and disturbing animals is always a loss.

**Nemesis patents (not legal advice).** At least three granted Warner Bros. patents, all listed as active:

| Patent | Listed expiry | Claim 1, in short |
|---|---|---|
| [US10926179B2](https://patents.google.com/patent/US10926179B2/en) | 2036-08-11 | An event with one character that **opposes** the avatar changes a **second** opposing one, and the change is shown |
| [US11660540B2](https://patents.google.com/patent/US11660540B2/en) | 2036-04-11 | The same without "is shown"; the second is then controlled by the change |
| [US12201908B2](https://patents.google.com/patent/US12201908B2/en) | 2036-03-25 | **Broader**: characters in a faction with a **hierarchy** need only "automatically interact" |

So "animals never attack" is not enough on its own. Keep all of these: animals avoid, never oppose; no rank or leader in any group; an event changes only the group it touched; no ladder of rivals. Dependent claims cover sending faction data to another player's game, so shared rounds must not carry grudges. See a lawyer before adding rivals or factions.

**Not confirmed.** A shipped client with a property-graph database (none found). How Crusader Kings 3 stores memories. Whether Baldur's Gate 3's "story databases" are Osiris databases (my reading; Larian did not use the word). How much of Rise of Industry 2 runs on TED. Civilization VI's SQLite (search extracts only). Whether Arccos keeps its data as a graph. Further Nemesis applications. What the Rules of Golf say about animals and thermal ground (the USGA page refused the request; see [yellowstone-sites.md](yellowstone-sites.md), section 7). Whether caddie, lines and closures together have a precedent: I found none. Zone sizes (15 to 25 m on fairways, about 5 m near greens), the prior of 8, the minimum of 3 and the 0.05 floor are ours, not sourced.

**Sources that would not open on 23 December.** The USGS page on Steamboat and Cistern timed out twice on the last check (it opened earlier that day). GitHub's pages return 403 through this machine's proxy; the linked READMEs were read through raw.githubusercontent.com. The Chess.com help page on reviewing a game returned 403, so it is not cited.

## 7. Sources

Linked beside each claim above. The main ones, by weight:

| Kind | Sources |
|---|---|
| Built and described by the maker | [Here Be Monsters on Neo4j](https://theburningmonk.com/2015/04/modelling-game-economy-with-neo4j/), [City of Gangsters](https://cdn.aaai.org/ojs/18912/18912-52-22678-1-2-20211004.pdf), [Osiris](https://docs.larian.game/Osiris_Overview), [Versu](https://www.cs.uky.edu/~sgware/reading/papers/evans2014versu.pdf), [Valve dialogue](https://cdn.fastly.steamstatic.com/apps/valve/2012/GDC2012_Ruskin_Elan_DynamicDialog.pdf), [EVE routes](https://developers.eveonline.com/docs/guides/route-calculation/), [Vintage Story](https://wiki.vintagestory.at/Modding:VCDBS_format) |
| Golf | [Broadie](https://business.columbia.edu/sites/default/files-efs/pubfiles/4996/assessing_golfer_performance.full.pdf), [Stauffer and Guillot](https://arxiv.org/pdf/2309.00485), [Arccos](https://www.arccosgolf.com/blogs/community/introducing-arccos-ai-strategy-beta) |
| Yellowstone | [Creel et al.](https://www.esapubs.org/bulletin/backissues/086-4/pdf_web/photo1_86_4.pdf), [Kohl et al.](https://qanr.usu.edu/wild/labs/macnulty-lab/files/kohl-et-al-2018.pdf), [cutthroat and lake trout](https://pmc.ncbi.nlm.nih.gov/articles/PMC6426464/), [USGS geysers](https://www.usgs.gov/observatories/yvo/news/complex-plumbing-systems-steamboat-geyser-and-cistern-spring), [NPS activity](https://www.nps.gov/yell/planyourvisit/geyser-activity.htm), [NPS safety](https://www.nps.gov/yell/planyourvisit/safety.htm); per-link sources in `content/park.json` |
| Vendor or press, unchecked | Neo4j, AWS, The Register and Zep pages, marked C or "vendor" above |
| Measured here | The statements in this file; [relate-capabilities.md](relate-capabilities.md) for browser figures |

### To run the blocks again

Load `public/graph/content.json` and a save with `rebuild()` from `src/graph/load.ts`, then write every hole's map with `holeSteps()`. `$round` is the newest round unless noted.

| Block | Parameters |
|---|---|
| caddie_from_here | zone `lamar/f10_-5`, ground `fairway` |
| lines_of_play | from `lamar/tee-white`, cup `lamar/cup` |
| geyser_signs | hole `upper-basin`, round |
| why | id `hayden-bison` |
| sift_moved_on | the newest round in which a herd moved |
| herd_moves_on | herd `hayden-bison`, the newest round that disturbed it, a new id, a high `seq` |
| food_web, roads | start `lake-trout`; from `norris` |
| daily_find | holes `hayden`, `lower-falls`, `washburn` |
| ghosts, what_if, dialogue | hole `lamar`, round; round; round |
| connect_two | a `grand-prismatic`, b `wolf` |
