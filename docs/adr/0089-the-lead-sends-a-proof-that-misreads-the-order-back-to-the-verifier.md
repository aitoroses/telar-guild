# The lead sends a proof that misreads the order back to the verifier

2026-12-06 · Relayed from the telar maintainer (2026-12-06, the consult and proof gaps found by guild outcome 13). Amends [ADR 0081](0081-the-verifier-proves-on-the-outcome-before-the-build.md).

While an outcome is `building`, the lead can send its proof back to the verifier:

- **One lead step.** `reprove` moves the outcome from `building` to `proving`. It needs the lead's `Reprove` answer, an existing proof and no open escalation. A proof exists only where `go` entered `proving`, on `readers: "full"` with a `new-shape` design, so `Reprove` is refused on an outcome whose `go` skipped proving.
- **Typed findings.** `Reprove` carries at least one finding. Each finding names the proof check or scenario it disputes in `proof`, quotes the words of the order (`doneWhen`, `approvalTerms`, `invariants` or `outOfScope`) it contradicts in `order`, and says how the proof misreads them in `detail`. The step records the findings on the outcome as `proofFindings`.
- **The verifier rewrites, still blind.** The existing `proof-ready` step returns the outcome to `building` with the new `proofScenarios` and `proofChecks`. The verifier rewrites only what `proofFindings` name, from the order and never from the builder's code. When a finding is wrong against the order, the verifier keeps the disputed check or scenario and says why in its optional `reply`. `proof-ready` records the scenarios and checks on the outcome as before, and the next readings carry both beside `proofFindings`, so the disagreement reaches the lead. The reason sits on the disputed item, not on the proof answer, because the pinned telar refuses to copy an answer field the payload leaves out.
- **Once per outcome.** `reprove` is bounded to one use. A second `Reprove` is refused with `BOUND_REACHED`, and the lead owes `LoopEscalation`: the `reprove-loop-escalation` step moves the outcome to `escalated` with `escalatedFrom: "building"`. The chief of staff or the User answers it with `GrantExtraDesignReopen`, which now also accepts an escalation from `building`, or with `EndEscalation`.
- **The builder's rule does not change.** The builder never edits the verifier's proof.

## Why

On guild outcome 13 the proof misread the order while the outcome was building. The only way out of `building` was a result, and the builder must not edit the proof, so the builder applied the lead's proof edit in its own commit and labelled it for the verifier. The proof belongs to its writer, so a misread proof returns to the verifier. A second dispute over the same proof means the order itself is unclear, which is a redesign, so it escalates instead of looping. Reusing `GrantExtraDesignReopen` avoids a new resolution variant.

## Consequences

- A proof can change after the build starts, at most once per outcome without an escalation.
- Nothing checks that a finding names a check or scenario that exists on the current proof.
- A proof cannot be sent back from `reading`, `merging` or any other state.

## Status

Amended

## Amended

Successor: [ADR 0092](0092-the-lead-stops-an-outcome-that-cannot-finish-building.md).

`GrantExtraReopen` also answers an escalation from `building` and resumes the build, and the lead can `Stop` an outcome in `building`.

Successor: [ADR 0103](0103-a-debt-with-no-moving-variant-is-standing.md).

`reprove` and `reprove-loop-escalation` are optional: the lead owes neither while the builder works, and still answers `Reprove` or, past the bound, `LoopEscalation`.
