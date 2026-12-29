# Architecture decision records

This directory is a [Relate Markdown vault](https://relatedb.ai/docs/guides/storage/obsidian-vault/). The [README](../../README.md) shows how the game fits together and [design.md](../design.md) what it wants to be. The notes here explain why, what each choice costs, and which source files, tests and documents bear it out.

The format follows the [Agent Memory ADR vault](https://github.com/neo4j-labs/agent-memory/tree/v1.0-graphrag-gds/docs/adr), as the sister game Glacier Rush uses it. The numbering and the decisions belong to Grand Loop.

## Decision index

| ID                  | Area         | Decision                                                                   |
| ------------------- | ------------ | -------------------------------------------------------------------------- |
| [0001](ADR/0001.md) | Distribution | Static files, no back end, two run-time libraries                          |
| [0002](ADR/0002.md) | Interface    | One game for phone and desktop                                             |
| [0003](ADR/0003.md) | Terrain      | Ground from the 1 m elevation survey and imagery                           |
| [0004](ADR/0004.md) | Rendering    | three.js, with models made in Blender                                      |
| [0005](ADR/0005.md) | Graph        | The park and the player's history in Relate, on the device                 |
| [0006](ADR/0006.md) | Map          | Maps in the manner of Tom Patterson                                        |
| [0007](ADR/0007.md) | Content      | The game says that golf in the park is fiction                             |
| [0008](ADR/0008.md) | Course       | Thermal ground is out of play, and the park's safety rules are local rules |
| [0009](ADR/0009.md) | Content      | No hole on Obsidian Cliff or at Mud Volcano                                |
| [0010](ADR/0010.md) | Terrain      | A 1,024 m square for each hole, inside coarser rings                       |
| [0011](ADR/0011.md) | Terrain      | One height field for the picture and the ball                              |
| [0012](ADR/0012.md) | Terrain      | Every tree where the lidar found it                                        |
| [0013](ADR/0013.md) | Terrain      | Surfaces read from the survey data                                         |
| [0014](ADR/0014.md) | Rendering    | Light and sky baked for one hour at each hole                              |
| [0015](ADR/0015.md) | Course       | One design file and one pipeline for every hole                            |
| [0016](ADR/0016.md) | Course       | Eighteen holes at famous places                                            |
| [0017](ADR/0017.md) | Rendering    | WebGL 2 for now                                                            |
| [0018](ADR/0018.md) | Rendering    | Three quality levels, a governor, and a step down after a crash            |
| [0019](ADR/0019.md) | Simulation   | Ball flight fitted to measured shots, in the air of the hole               |
| [0020](ADR/0020.md) | Simulation   | Every chance from the seed, on a trail clock                               |
| [0021](ADR/0021.md) | Simulation   | Wind carries the steam; an eruption makes no wind                          |
| [0022](ADR/0022.md) | Interface    | One swing gesture on both devices, with two other ways beside it           |
| [0023](ADR/0023.md) | Interface    | A round is plain data, and survives without storage                        |
| [0024](ADR/0024.md) | Graph        | One worker, one writer: OPFS, then IndexedDB, then memory                  |
| [0025](ADR/0025.md) | Graph        | Ask the graph at decision points only, and never wait for it               |
| [0026](ADR/0026.md) | Graph        | Park and history in one store, with ids that last                          |
| [0027](ADR/0027.md) | Graph        | The cause is written with the change                                       |
| [0028](ADR/0028.md) | Graph        | A limit for the history, with old rounds folded into tallies               |
| [0029](ADR/0029.md) | Graph        | Strokes worked out at build time, closed at play time                      |
| [0030](ADR/0030.md) | Graph        | One find points to the next, and nothing is locked                         |
| [0031](ADR/0031.md) | Graph        | A caddie that speaks from the player's own strokes                         |
| [0032](ADR/0032.md) | Content      | Every fact and link has a source                                           |
| [0033](ADR/0033.md) | Wildlife     | Herds keep away; they have no leaders and bear no grudges                  |
| [0034](ADR/0034.md) | Wildlife     | Herds placed by the seed, with one line always open                        |
| [0035](ADR/0035.md) | Rendering    | Every model built by script                                                |
| [0036](ADR/0036.md) | Animation    | One captured swing for both golfers, with club and hands solved            |
| [0037](ADR/0037.md) | Map          | Map plates painted offline, lettering drawn live                           |
| [0038](ADR/0038.md) | Map          | Colour on the park map where the player has been                           |
| [0039](ADR/0039.md) | Audio        | The place from field recordings, the ball from synthesis                   |
| [0040](ADR/0040.md) | Distribution | Pipeline results in the repository, their sources outside                  |
| [0041](ADR/0041.md) | Distribution | Loaded in stages, and playable without a missing part                      |
| [0042](ADR/0042.md) | Distribution | A packed copy for hosts that serve only web formats                        |
| [0043](ADR/0043.md) | Distribution | Published on Vercel                                                        |
| [0044](ADR/0044.md) | Distribution | A mark of its contents in the name of every data file                      |
| [0045](ADR/0045.md) | Distribution | Decision records in a Relate Markdown vault                                |
| [0046](ADR/0046.md) | Graph        | What the graph advises is tried in the simulation first                    |
| [0047](ADR/0047.md) | Content      | Only material that is free for a public game, credited in the game         |
| [0048](ADR/0048.md) | Distribution | Apache 2.0 for the code, their own terms for everything else               |
| [0049](ADR/0049.md) | Interface    | A round is a list of holes, and the nines are names |
| [0050](ADR/0050.md) | Map          | Crowded marks stand apart, each tied to its place |
| [0051](ADR/0051.md) | Content      | A second text wherever the first holds a measure |
| [0052](ADR/0052.md) | Graph        | Legs of the journey that can only be walked |
| [0053](ADR/0053.md) | Content      | A find is a place or a thing, never a Tribe |
| [0054](ADR/0054.md) | Graph        | The zones of a hole are loaded on arrival |
| [0055](ADR/0055.md) | Wildlife     | One share of closed lines for the course, and animals where a page names them |
| [0056](ADR/0056.md) | Rendering    | The sight of a hole has the first seconds and a place in the picture |
| [0057](ADR/0057.md) | Rendering    | The lens flies with a ball that falls a long way |
| [0058](ADR/0058.md) | Course       | Posts for landings nobody sees, and an exact list of what is hidden |
| [0059](ADR/0059.md) | Simulation   | Ground for every free drop |
| [0060](ADR/0060.md) | Terrain      | A tee on a slope is a timber deck, and the deck is ground |
| [0061](ADR/0061.md) | Course       | A hole routed for the sight of its place, at the hour of its light |
| [0062](ADR/0062.md) | Terrain      | Trees taken away one by one where they block |
| [0063](ADR/0063.md) | Terrain      | Trees nobody sees singly stand in handfuls |
| [0064](ADR/0064.md) | Terrain      | Fallen trunks from the photograph, met by the ball |
| [0065](ADR/0065.md) | Rendering    | Leaves coloured by the date, groves loaded only where they grow |
| [0066](ADR/0066.md) | Rendering    | White water and waves in the shader of the ground |
| [0067](ADR/0067.md) | Rendering    | A thin fall in pieces, along a way worked out from the rock |
| [0068](ADR/0068.md) | Simulation   | One eruption that waits for the player |
| [0069](ADR/0069.md) | Rendering    | A look into the hot pools one stands beside |
| [0070](ADR/0070.md) | Audio        | The wash of the lake, computed |
| [0071](ADR/0071.md) | Terrain      | What people built, as it stands today |
| [0072](ADR/0072.md) | Terrain      | Needles of rock where the lidar left a stump |
| [0073](ADR/0073.md) | Rendering    | Rock laid on cliffs as seen from the front|
| [0074](ADR/0074.md) | Terrain      | A survey of its own for one near mountain |
| [0075](ADR/0075.md) | Simulation   | A caddie who weighs what a miss costs |
| [0076](ADR/0076.md) | Terrain      | Water for a creek where the survey saw only its bed |
| [0077](ADR/0077.md) | Rendering    | One plane that says how wet a meadow is |
| [0078](ADR/0078.md) | Rendering    | Geysers that throw their water, after a table of habits |
| [0079](ADR/0079.md) | Simulation   | A caddie who thinks in slices between two pictures |
| [0080](ADR/0080.md) | Simulation   | A canyon named in the design, and a drop where play goes on |
| [0081](ADR/0081.md) | Interface    | The next hole offered first, the last one kept for the end |
| [0082](ADR/0082.md) | Graph        | Strokes from high tees flown in the build, and no places where no ball stays |
| [0083](ADR/0083.md) | Rendering    | Every material within sixteen textures |
| [0084](ADR/0084.md) | Interface    | Levels that hide something, and every aid a setting |
| [0085](ADR/0085.md) | Simulation   | Fat, thin, toe and heel, and words that follow the ball |
| [0086](ADR/0086.md) | Simulation   | A bad lie drawn from a range |
| [0087](ADR/0087.md) | Distribution | What was played opens without a network, and the game can be installed |
| [0088](ADR/0088.md) | Distribution | The public site counts visits through its own host, and nothing of the game |

`status` tracks review (`proposed`, `accepted`, `rejected` or `superseded`). `availability` tracks the code (`planned`, `implemented` or `historical`). A record stays a proposal until a maintainer reviews it, also when the game already works that way. The records accepted on 23 December 2026 are those that the owner's own requests decided. In these the owner chose the thing itself; how it is carried out is this project's reading and as open to review as a proposal. Use current source and tests to establish behaviour.

Figures are those of December 2026. Where a figure depends on the number of holes it was counted with eighteen, or the sentence names the first nine. They show the size of a thing and need no update when a hole is added. What has to be counted anew stands under Consequences.

## Areas

| Area           | What belongs to it                                                                   |
| -------------- | ------------------------------------------------------------------------------------ |
| `distribution` | What is built, hosted, cached and loaded, and what the repository holds              |
| `terrain`      | Ground, trees, water and skyline, from the survey data to the files the game reads   |
| `course`       | Where the holes are, how one is designed, and the rules of play                      |
| `rendering`    | Light, sky, detail, quality levels, and how models are made                          |
| `simulation`   | Ball flight, lies, wind, clock and chance                                            |
| `graph`        | What Relate stores, when it is asked, and the features that live on its answers      |
| `map`          | The park map and the hole maps                                                       |
| `interface`    | Swing, controls, screens, and rounds that can be put aside                           |
| `animation`    | How the golfers move                                                                 |
| `wildlife`     | Where animals stand and what they do                                                 |
| `audio`        | Everything the player hears                                                          |
| `content`      | What the game says about the real park, what it leaves alone, and whose work it uses |

## Query the graph

Read the [numbered notes](ADR/) directly or use the [Relate CLI](https://github.com/relatedb/relate); the queries here were run with version 1.7.0. From the repository root, run `relate --version`. Read-only queries on a fresh checkout need no server and no import. The [ontology](ontology.yaml) maps each quoted four-digit `name` to an `ADR` node and each relationship in the frontmatter to an outgoing edge.

List the decisions, then read one note as a whole. Keep the inner double quotes in the ID parameter, or the leading zeros are lost.

```sh
relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  'MATCH (a:ADR) RETURN a.name, a.title, a.status, a.availability ORDER BY a.name LIMIT 100'

relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  --param 'id="0025"' 'MATCH (a:ADR {name: $id}) RETURN a.title, a.status, a.availability, a.body'
```

Find the graph records that the code already follows, and the notes that refer to the choice of Relate. The second query follows the incoming links of ADR 0005.

```sh
relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  'MATCH (a:ADR {area: "graph", availability: "implemented"}) RETURN a.name, a.title ORDER BY a.name LIMIT 30'

relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  'MATCH (a:ADR)-[r]->(b:ADR {name: "0005"}) RETURN a.name, a.title, type(r) ORDER BY a.name LIMIT 30'
```

Follow a decision down to everything it rests on, and count the relationships by type.

```sh
relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  'MATCH (a:ADR {name: "0025"})-[:DEPENDS_ON|REFINES*1..6]->(b:ADR) RETURN DISTINCT b.name, b.title ORDER BY b.name LIMIT 30'

relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  'MATCH (a:ADR)-[r]->(b:ADR) RETURN type(r) AS link, count(*) AS total ORDER BY link'
```

Find the decisions that govern a source file. Each note lists repository paths under `governs`, taken from its evidence.

```sh
relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  --param 'file="src/graph/engine.ts"' 'MATCH (a:ADR) WHERE $file IN a.governs RETURN a.name, a.title ORDER BY a.name LIMIT 20'
```

List what waits for review.

```sh
relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  'MATCH (a:ADR {status: "proposed"}) RETURN a.area, a.name, a.title, a.availability ORDER BY a.area, a.name LIMIT 100'
```

## Add a record

1. Read the relevant decisions and check the current source. Use a record for a lasting design choice or a change to a shared contract. Describe routine fixes in the pull request.
2. Choose the next four-digit ID above the highest numbered file in [ADR/](ADR/). Keep the same ID in the filename, quoted `name`, heading and index. Never recycle an ID.
3. Create `ADR/NNNN.md` using the format below. Replace the placeholders and use an existing area where possible. Leave out relationship keys that do not apply. Include both the typed link for Relate and the ordinary relative link for GitHub.
4. Write the rationale, the trade-offs and the links to evidence. Update the index and run the checks below. Edit the Markdown directly, with no writable session open on the vault.

```markdown
---
type: ADR
name: '0000'
title: 'Short decision in the imperative'
status: proposed
area: terrain
availability: planned
governs:
  - src/course/heightfield.ts
DEPENDS_ON:
  - '[[ADR/0001]]'
---

# ADR 0000 — Short decision in the imperative

## Context

What constraint led to this decision?

## Decision

What contract or approach should the project adopt?

## Reason

Why does it fit?

## Consequences

What must stay consistent? What costs or limitations follow?

## Alternatives considered

What else was looked at, and why was it left? Leave the section out when there was nothing.

## Evidence

[Height field](../../../src/course/heightfield.ts) · [ADR 0001](0001.md)
```

## Review and replace

- `DEPENDS_ON` points to a prerequisite. `REFINES` adds detail to a decision that still applies. `SUPERSEDES` points from a replacement to the earlier record.
- Start with `status: proposed`. Record a maintainer's acceptance or rejection with `decided: "YYYY-MM-DD"` and `decided_by: maintainer`, update the reason and link the review if there is one. Use `"not recorded"` for unknown historical dates or deciders. Omit both fields for proposals.
- Only a maintainer accepts. Code that has shipped, or a test that passes, changes `availability` and never `status`.
- When a replacement is accepted, mark the earlier record `superseded`, keeping its original ID, decision metadata and body. For a partial change, name the rule that is replaced and the rules that still apply.
- Update `availability` independently when a change ships or retires. A proposal may already be implemented.

## Verify

Run `npx vitest run tests/adr.test.ts` for local checks of metadata, targets, the index and documentation links. Run the relevant read-only queries again. The following query should return no decisions missing a reason.

```sh
relate query --database docs/adr --snapshot-format markdown --read-only --mode jsonl \
  'MATCH (a:ADR) WHERE a.status <> "proposed" AND NOT (a.body =~ "(?ms).*^## Reason[ \\t]*\\n\\s*[^#\\s].*") RETURN a.name, a.title ORDER BY a.name LIMIT 100'
```

Keep only Markdown and `ontology.yaml` in the vault. Local Relate state, generated indexes, logs and locks stay out of Git.
