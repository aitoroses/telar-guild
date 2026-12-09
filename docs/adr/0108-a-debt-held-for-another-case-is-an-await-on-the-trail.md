# A debt held for another case is an Await on the trail, for every debt shape

2026-12-08 · outcome c-000783 (design f-028650, go f-028673), from decision f-028544#0 extending [ADR 0098](0098-a-builder-that-waits-on-another-case-answers-await.md) and [ADR 0105](0105-a-consult-or-escalation-that-waits-on-another-case-answers-await.md) to every remaining owed work debt shape in guild.

Earlier ADRs added `Await` to builder results, consults, and escalations, but a lead, architect, verifier, reviewer, or chief of staff holding any other owed work debt until another case ended still had no on-trail wait. Holding the debt verbally in a seat's thread left the debt owed, so the host woke the seat early, marked it stuck, and never woke it when the awaited case closed.

- **One shared await helper ([ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)).** `modules/protocols/lib/await.ts` exports `awaitFields` (`awaits`, `awaitReason`), `awaitVariant`, `awaitVariantWithDecisions`, and `awaitSteps`, replacing duplicated `Await` fields, variant shapes, and step definitions across `outcome`, `reading`, `delegation`, `consult`, and `escalation`.
- **Every owed outcome debt accepts `Await` through one `awaiting` state.** `outcome` adds `awaitFrom`, an engine enum over all 16 role-owed states in `OUTCOME_TURNS` (`designing`, `proving`, `building`, `escalated`, and all 12 lead-owed states) defaulting to `"building"`.
  - `outcome-design` becomes a tagged union (`Design | Await` with `decisions`), matching every other guild work answer shape so `telar answer` handles `Design` and `Await` uniformly without a shape flag.
  - `proof-written`, `outcome-lead-answer` (with `decisions`), and `outcome-escalation-resolution` each gain `Await`.
  - Every one of the 16 origins shares `bound("awaits", { max: 10, onLimit: lead })`, guards on `noOpenEscalation`, records `awaitFrom`, and returns via `casesEnded({ field: awaits })` + `awaitFrom == <origin>` (keeping step names `await`/`awaited` for `building`).
  - `awaiting` stays a `"system"` turn ([ADR 0103](0103-a-debt-with-no-moving-variant-is-standing.md)). Existing `stop-awaiting` is scoped to `awaitFrom == "building"`. A new optional escape hatch `cancel-await` (`awaiting -> awaiting`, answered by `[lead, user, chiefOfStaff]` with `CancelAwait { reason }`, bounded at 10) clears `awaits` to `[]` so `awaited-<awaitFrom>` immediately returns the outcome to the exact state it left. Optional `withdraw-awaiting` (`awaiting -> withdrawing`, answered by `[user, chiefOfStaff]` using `Withdraw { reason }` on `outcome-lead-answer` so `(awaiting, user)` and `(awaiting, chief-of-staff)` keep one shape beside `CancelAwait`, guarded by `awaitFrom == "designing" || awaitFrom == "shaped"`) preserves direct pre-build withdrawal ([ADR 0107](0107-the-chief-of-staff-can-withdraw-an-outcome-before-building.md)) without restoring the architect's or lead's debt, clearing `awaits` and applying the same `finish-withdraw` child-cancellation rules while refusing `Withdraw` for waits entered from `proving`, `building`, or later states.
- **Reading and delegation accept `Await`.**
  - `reading` adds `...awaitFields`, adds `Await` to `shape-reading`, `proof-reading`, and `break-reading`, adds `awaiting-architect`, `awaiting-verifier`, and `awaiting-reviewer` states, wires `awaitSteps` (shared `bound("awaits", { max: 10, onLimit: lead })`), and adds an optional `lead` `reading-abandon` escape hatch from each `awaiting-*` state clearing `awaits`.
  - `delegation` adds `...awaitFields`, adds `Await` to `delegation-answer`, adds `awaiting` (`DELEGATION_TURNS.awaiting = "system"`), wires `awaitSteps` from `attention` (`[user, chiefOfStaff]`, `bound("awaits", { max: 10, onLimit: chiefOfStaff })`), and adds an optional `close-delegation-awaiting` escape hatch clearing `awaits`.
- **Upcasters and query compatibility ([ADR 0100](0100-guild-declares-an-upcaster-for-each-data-shape-change.md), [ADR 0106](0106-escalation-and-consult-upcasters-and-upcaster-ci-check.md)).** `outcomeUpcaster` defaults missing `awaitFrom` to `"building"`, so any live outcome already in `awaiting` wakes back to `building`. New `readingUpcaster` (`guild/upcaster/reading/1`) and `delegationUpcaster` (`guild/upcaster/delegation/1`) default missing `awaits` to `[]`. `estimate-ratio` filters `outcome-design` facts on `json_extract(d.payload, '$.payload.estimatedLines') IS NOT NULL`, preserving both historical untagged and new `Design`-tagged designs while ignoring `Await` answers.
- **Out of scope.** Standard `telar/std` judgment ladders (`clarity`, `design-size`, `result-size`, `seen`, and overrides), `missed-ack`, `reading-abandon`, root conversation `talking` (already standing; uses `Hold`), and `area` `open` (already standing).

## Why

Reusing `outcome`'s single `awaiting` state with `awaitFrom` follows `consulting` + `consultFrom` and `escalated` + `escalatedFrom` instead of multiplying 16 separate awaiting states. Making `CancelAwait` clear `awaits` in a self-loop lets the existing `awaited-<origin>` automatic steps return to any of the 16 origins without duplicating return transitions. Converting `outcome-design` to a tagged union keeps every owed work debt shape uniform for `telar show` and `telar answer`.

## Consequences

- Every owed work debt across `outcome`, `reading`, `delegation`, `consult`, and `escalation` can be parked on the trail with `Await`, owes nothing while awaiting, and returns automatically to the state and role it left once every awaited case ends.
- Every awaiting state has an optional escape hatch (`CancelAwait` and building-scoped `Stop` on `outcome`, `reading-abandon` on `reading`, `CloseDelegation` on `delegation`, `Close` on `consult`, `CloseRequest` on `escalation`) so an un-endable wait is never stranded.
- Architects answer `outcome-design` with `{ _tag: "Design", ... }` or `{ _tag: "Await", cases, reason, decisions }`.
- Existing open `outcome`, `reading`, and `delegation` cases upcast cleanly on release adoption without pinning.
- Proven by `guild/story-12-lead-await-wakes-lead-when-sibling-ends`, `guild/story-12-lead-await-returns-to-reading`, `guild/story-15-cancel-await-leaves-an-unendable-wait`, `guild/story-12-architect-await-wakes-architect-when-sibling-ends`, `guild/story-12-verifier-await-wakes-verifier-when-sibling-ends`, `guild/story-12-reading-await-wakes-reviewer-when-sibling-ends`, `guild/story-12-delegation-await-wakes-chief-of-staff-when-case-ends`, `guild/story-12-withdraw-from-awaiting-matches-prebuild-rules`, plus escalated `Await`, upcaster tests, and `estimate-ratio` proof tests.

## Status

Superseded

## Superseded

Successor: [ADR 0109](0109-guild-on-the-ideal-experience-escalation-target-build-slot-and-generic-wait.md).

`modules/protocols/lib/await.ts`, per-shape `Await`/`CancelAwait` variants, and all `awaiting*` states were deleted in favor of telar's generic `telar wait`.
