# Guild declares queries and telar runs them

User, 2026-11-29 · Q8.

Guild follows [telar ADR 0038](https://github.com/aitoroses/telar/blob/e56fbc639f231719afd097aa004b8eb1c9b94e20/docs/adr/0038-telar-runs-the-queries-an-installation-declares.md).

An installation declares named queries. Each declaration supplies SQL and an
Effect schema for the returned rows, following
[telar-proto#30](https://github.com/aitoroses/telar-proto/issues/30). Telar runs
the SQL read-only through the files power
([telar ADR 0017](https://github.com/aitoroses/telar/blob/main/docs/adr/0017-the-trail-store-is-its-own-crate-reached-through-the-files-power.md)).
The installation's query module decodes the returned rows with its Effect
schema in QuickJS. A renamed fact field that produces an invalid row fails
at decode.

Telar publishes the queryable trail schema as `telar.trail/1`. Installations
write SQL against that contract. As with `telar.show/1` in
[telar ADR 0036](https://github.com/aitoroses/telar/blob/main/docs/adr/0036-a-trail-shows-each-seat-and-its-host-only-what-the-engine-queries-return.md),
additions keep the current version. Removing or renaming a published table
or field requires a new version.

Test queries against trails from real scenario runs, as in [ADR 0014](0014-the-trail-is-the-one-truth-and-queries-are-plain-sql-with-effect-schema.md). [telar#131](https://github.com/aitoroses/telar/issues/131) tracks implementation.

## Status

Amended

## Amended

Successor: [ADR 0110](0110-guild-declares-views-display-briefs-and-show-v2.md)
