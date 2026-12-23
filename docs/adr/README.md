# Architecture decision records

This directory is a [Relate Markdown vault](https://relatedb.ai/docs/guides/storage/obsidian-vault/). The [README](../../README.md) shows how the game fits together and [design.md](../design.md) what it wants to be. The notes here explain why, what each choice costs, and which source files, tests and documents bear it out.

The format follows the [Agent Memory ADR vault](https://github.com/neo4j-labs/agent-memory/tree/v1.0-graphrag-gds/docs/adr), as the sister game Glacier Rush uses it. The numbering and the decisions belong to Grand Loop.

## Decision index

| ID                  | Area         | Decision                                                     |
| ------------------- | ------------ | ------------------------------------------------------------ |
| [0001](ADR/0001.md) | Distribution | Static files, no back end, two run-time libraries            |
| [0005](ADR/0005.md) | Graph        | The park and the player's history in Relate, on the device   |
| [0025](ADR/0025.md) | Graph        | Ask the graph at decision points only, and never wait for it |

`status` tracks review (`proposed`, `accepted`, `rejected` or `superseded`). `availability` tracks the code (`planned`, `implemented` or `historical`). A record stays a proposal until a maintainer reviews it, also when the game already works that way. The records accepted on 23 December 2026 are those that the owner's own requests decided. Use current source and tests to establish behaviour.

## Areas

| Area           | What belongs to it                                                                 |
| -------------- | ---------------------------------------------------------------------------------- |
| `distribution` | What is built, hosted, cached and loaded, and what the repository holds            |
| `terrain`      | Ground, trees, water and skyline, from the survey data to the files the game reads |
| `course`       | Where the holes are, how one is designed, and the rules of play                    |
| `rendering`    | Light, sky, detail, quality levels, and how models are made                        |
| `simulation`   | Ball flight, lies, wind, clock and chance                                          |
| `graph`        | What Relate stores, when it is asked, and the features that live on its answers    |
| `map`          | The park map and the hole maps                                                     |
| `interface`    | Swing, controls, screens, and rounds that can be put aside                         |
| `animation`    | How the golfers move                                                               |
| `wildlife`     | Where animals stand and what they do                                               |
| `audio`        | Everything the player hears                                                        |
| `content`      | What the game says about the real park, and what it leaves alone                   |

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
