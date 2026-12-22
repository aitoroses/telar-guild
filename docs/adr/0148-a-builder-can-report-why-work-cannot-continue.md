# A builder can report why work cannot continue

2026-12-22 · Extends [the lead's Stop](0092-the-lead-stops-an-outcome-that-cannot-finish-building.md).

## Context

A measurement missed a condition agreed before the build. The builder removed the probes and reported the unchanged base as `Built`. A reader reviewed that revision and requested changes. The lead had to escalate to avoid repeating an experiment that was already over.

The lead can stop a build but owes no action while the builder works. A consultation returns control to the builder. Advice to stop therefore left the builder with the same unanswered request for a result.

## Decision

A builder can answer `CannotBuild` in `building`. The question names the unmet requirement. At least one decision records why work cannot proceed and what the builder observed. The answer uses the same escalation and subsequent choices as the lead's `Stop`. An open escalation blocks both routes. The chief or User retains the decision to close or resume the attempt.

## Consequences

The report records no new revision and opens no reading. A resumed build still owes its result and the original review requirements. Use `Ask` for a choice that can unblock the work and `AlreadyMet` when the default branch satisfies the order. A line count alone cannot identify an absent change. A file mode change, for example, can have zero added and deleted lines.

## Status

Accepted
