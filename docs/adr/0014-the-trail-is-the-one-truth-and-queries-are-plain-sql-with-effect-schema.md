# The trail is the one truth, and queries are plain SQL with an Effect Schema

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 14 and 27; [telar-proto#30](https://github.com/aitoroses/telar-proto/issues/30).

On 2026-11-27 the User (Aitor) chose that the trail is the one truth: SQLite, append-only, with every fact typed. It is the truth for what happened in cases; case state, health and decisions are read from it. A case's drafts live in its workspace and logs in the installation's state ([ADR 0035](0035-one-home-per-kind-of-state-and-nobody-writes-state-by-hand.md)). Data that lives elsewhere is joined on demand, not copied ([ADR 0016](0016-facts-carry-provenance-and-external-tables-are-joined-not-copied.md)).

Queries have names and versions. The generic ones live in `telar-guild/queries/`, and a team's own in its configuration. Queries are held to the same quality as the code: a module with one public surface, tests beside it, and seams held.

The original implementation used `defineQuery` over `node:sqlite`. [ADR 0065](0065-guild-declares-queries-and-telar-runs-them.md) defines the current declaration and execution split.

## Considered options

- **Drizzle.** Rejected: it duplicates the trail's schema in a second definition, and a renamed fact field returns wrong values silently.
- **Effect SQL.** Rejected for now: it is twice the weight, and its packages were unstable in Effect 4.1.7. Moving to it later is mechanical.

With plain SQL and a decoding schema, a renamed fact field fails at decode.

## Later refinement

telar-proto#30 put a fixture-backed test beside each query. The spec (written afterwards) requires that queries be tested on trails produced by real protocol runs, never on hand-written fixtures, so a renamed fact fails both the scenario that emits it and every query that reads it. The later rule wins: a query's fixture is a trail produced by a scenario.

## Status

Amended

## Amended

Successor: [ADR 0065](0065-guild-declares-queries-and-telar-runs-them.md).

The successor replaces the guild-side runner and its `node:sqlite` dependency.
