# The build goes in vertical slices, each green in telar's runner

2026-11-27 · build log, planning decisions.

On 2026-11-27 the User (Aitor) approved the build as tickets cut as vertical slices, each crossing engine and installation, rather than layers built one after another. The maintainer, running the build on the User's handover, then chose that each slice is green end to end in telar's runner. When a guild slice needs something the engine lacks, that engine part is its own ticket in telar, and it blocks the guild part. guild's tracer bullet of stories 1 to 7 is blocked by T5a, which gives the engine answers, messages, debts, child cases and scripted seats. The first configuration slice used the stdio hook ([ADR 0048](0048-guilds-configuration-code-runs-in-scenarios-as-a-stdio-plugin.md)).

The engine then grows with what guild asks of it, and a slice that only compiles proves nothing.

## Status

Amended

## Amended

Successor: [ADR 0061](0061-scenarios-precede-their-slices.md).

The successor makes scenario-first precedence explicit for each story.
