# Decisions are typed answer fields recorded on their own case

2026-12-05 · User decision (2026-12-05, the production-ready design D, outcome 7).

A decision is a typed field of the answer that makes it, and it is recorded once, on the case where it was answered:

- **One type.** `Decision {decision, why, evidence, supersedes?}`. `evidence` holds typed refs, and `supersedes` names the id of the decision it replaces. A decision's id is `<answer fact id>#<index>`. The trail fixes it, so no seat stores it or keeps a counter.
- **The answers that judge carry it.** The architect's design, the lead's `Go`, `ReopenDesign`, `Accept`, `Reopen`, `Merge`, `SplitPart`, `EndAtReleased` and the new `Decide`, the builder's `Built`, and the chief of staff's `Order` carry a `decisions` array. The chief of staff's `Decide*` and `ResolveDecision` carry one with at least one decision, in place of `rationale`. Readers and `AlreadyMet` carry none: a reader's verdict is findings, and its view stays blind ([ADR 0009](0009-an-outcome-runs-from-order-to-seen-with-three-blind-readings.md), [ADR 0027](0027-a-seat-sees-its-case-its-parents-and-its-children.md)).
- **One record per answer, on its own case.** Each of those steps appends one `DecisionRecord {fact, role, decisions, operation?, outcome?, class?}` to the `decisions` field of the case it answers. A conversation's records keep the operation, outcome and class they authorize. `RecordedDecision` and its `rationale` are gone.
- **Read through the lineage.** A `lineage` view shows its ancestors' data, so `telar show` prints every decision of the seat's lineage. `governingDecisions`, the copy an `Order` made onto its outcome and every split part inherited, is deleted. This replaces the copy rule in [ADR 0008](0008-the-user-talks-to-guild-through-conversations-with-the-chief-of-staff.md).
- **Siblings go through the lead.** The lineage view excludes siblings. When a part's `Built.decisions` binds later parts, the lead records it on the parent with `Decide`, a self-loop on `parts-open` and `waiting-parts` bounded at 20. Every part then reads it as its parent's decision.
- **A guild query.** `decisions` is a guild query, one row per decision, with the columns `ts`, `case`, `role`, `id`, `decision`, `why`, `evidence` and `supersedes`, filtered by the seat's view. It reads the old `{operation, outcome, rationale, class}` records too: `rationale` becomes `why`, and the id is the same batch's answer fact with `#0`. An old record's `role` comes from the answering seat's binding, so it is null in a view that no longer holds that binding because the seat closed.

## Why

A copy is taken once. A decision the User made after an `Order` never reached the outcome it opened, and a part opened after a lead's decision inherited only what its parent was given. Deviations lived in `Built.summary` prose that no query reads, and seats read `decisions.tsv` outside the trail. A record on the case that decided it, read through the lineage, reaches every seat below it as soon as it is written, and nothing can drift from it.

`decisions` is required and `[]` is allowed. telar 0.16.0 has no default for an answer field, and an effect that reads a missing answer field fails. So every listed answer appends a record, even an empty one.

## Consequences

- Open cases keep their spec version ([telar ADR 0008](https://github.com/aitoroses/telar/blob/main/docs/adr/0008-a-version-is-a-content-hash-and-open-cases-end-on-theirs.md)) and keep writing the old shape until they are succeeded after the release. The query reads both shapes for that reason.
- Each listed answer adds one record to `telar show`, empty or not. Showing only records that are not empty and decisions nothing supersedes is the named follow-up, decided on the measured brief size.
- `supersedes` is not checked against existing ids.
- `area-architect` gets no steps. Its decisions reach the trail through the chief of staff's `Order` or `Decide`, with evidence that points to the design.

## Status

Accepted
