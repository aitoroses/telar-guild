# Count completed deliveries for Retro and Garden

2026-12-21. Refs #202 and #206. Extends
[ADR 0143](0143-retro-and-garden.md).

## Decision

Enable either investigation with `true`. Suggest Retro every five completed
outcomes per project. Suggest Garden every ten per repository. Five gives
Retro several decisions to compare. Ten gives Garden a longer view of
how contributors use the same code. These are starting points. Adjust
either with `{ everyOutcomes: n }` where n is a positive integer.

Count a successful root once, even when several parts touch the same repo.
Count it for each repo it touched. Use the area's adopted policy against
the recorded history. A successful full investigation moves its own
window to the start of that run, preserving work delivered during it.
Skip active investigations and keep a targeted Retro out of that count.

Retro includes interviews. Ask when a participant can explain a decision
the record leaves unclear. Keep the existing checks on consent, isolation
and evidence. A team can still disable interviews explicitly.

## Consequences

The chief sees at most one suggestion per project for Retro and one per
repository for Garden. Missed intervals never create a backlog. Garden
chooses its focus from the repository. Existing explicit schedules retain
their cadence. Manual requests remain possible at any time.

The chief checks on normal passes. Suggestions grant no runtime access,
spend or approval. Keep the existing manual seats and approval policy.
An area pinned by an open child retains its previous schedule until it moves.

## Status

Accepted
