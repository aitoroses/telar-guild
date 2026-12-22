# Notify the chief once per delivery window

2026-12-22. Refs #202 and #206. Extends [ADR 0145](0145-automate-investigations-with-a-bounded-runner.md).

## Decision

An idle chief can leave a due investigation untouched indefinitely. An installation may seat a manual, case-bound sender for a host service. Its only message goes to the chief on the area. A service checks for due work and serializes sends. The chief rechecks scope and capacity before opening an investigation.

Keep the delivery count and the record of a notification in the same view. Match the area, project, repo and mode after the last successful window opened. A recorded message suppresses further notifications for that window even after cancellation. A normal chief turn can still see the suggestion. No host service is required for teams that prefer normal turns only.

## Consequences

The sender holds no approval or delivery authority. A proposal requires current evidence. Compare earlier findings with the corrected build and the last review. Include decisions on past investigations to learn from declined proposals without recursively scheduling investigations of investigations.

Retro can record a comparable post-delivery sample. Resolve the delivery and sample in trusted code. Keep the assessment with the chief and require an independent trail ordering check before counting a sample.

## Status

Accepted
