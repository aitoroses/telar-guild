# A withdrawn part counts only through a recorded closed replacement

2026-12-13 · outcome c-000629 · Keeps [ADR 0041](0041-guild-calls-the-pinned-telar-binary-and-never-re-implements-a-check.md) and [ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md) · Refs [telar#544](https://github.com/aitoroses/telar/issues/544).

A split parent closes through `parts-done`, which needs every part closed. When the chief of staff withdraws a part and its work is re-ordered as an outcome outside the parent, the work is delivered, yet the withdrawn part blocks `parts-done` forever. The only exit was `AbandonParts`, which records delivered work as abandoned. Part 9's six withdrawn parts were all re-ordered and closed this way.

- **The lead records the link with `ReplacePart` on the split parent.** In `waiting-parts`, the answer's `replacement` names the withdrawn `part` and the outcome `by` that delivered it, and the answer carries at least one decision. The step appends `replacement` to the parent's `partReplacements` field and records the decision on the parent with the same `replacement`, so the recorded decision names both cases whatever its evidence says. One `part-replacement` struct types both, so the checked pair and the recorded one cannot disagree. `ReplacePart` shares the `lead-decides` bound with `Decide`.
- **The pinned telar checks the link.** `parts-done` needs `childrenEndedIn(outcome, "closed", { allowEmpty: false, replacements: partReplacements })`. telar 6.41.0 counts a cancelled part as closed only when a pair names it and its `by` is an outcome closed in `closed` ([telar ADR 0083](https://github.com/aitoroses/telar/blob/main/docs/adr/0083-a-split-parent-counts-a-cancelled-part-only-through-a-named-closed-replacement.md)). guild re-implements nothing.
- **No chains.** `by` names the outcome that closed. A `by` that was itself withdrawn never counts, even when another pair names it as a `part`. The decision's evidence cites any outcome withdrawn along the way.
- **Without a closed replacement, nothing changes.** A withdrawn part with no pair, or whose `by` is open or withdrawn, still refuses `parts-done`, and `AbandonParts` stays the exit for work that was not delivered.

## Why

The link must sit on the parent. Part 9's replacements are already closed, and an order cannot be edited after it opens, so a `replaces` field on the replacement's order could not link them. One form keeps one way ([ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)).

guild cannot check the link alone. telar's children need fails on any cancelled child, `casesEnded` counts a cancelled case as ended, and no guild need can read a case outside the parent's children. A TypeScript check would re-implement a telar check ([ADR 0041](0041-guild-calls-the-pinned-telar-binary-and-never-re-implements-a-check.md)), so the seam went into telar first and guild pins it.

The decision names both cases through a typed field the step fills, not through its evidence. telar's effects resolve answer refs one level deep, so a step cannot write the pair into `evidence`, and installations cannot add their own answer validators yet. A field the step writes from the answer always holds the pair, and `decisionRecord` already carries step-filled optional fields (`operation`, `outcome`, `class`).

## Consequences

- A split parent whose withdrawn parts were delivered elsewhere closes as `closed`, not `abandoned`.
- Outcomes written before this ADR read `partReplacements` as `[]` through the outcome upcaster.
- Story 23's scenarios prove a closed replacement passes, and that a missing, open or withdrawn replacement refuses.

## Status

Accepted
