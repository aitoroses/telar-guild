# The chief of staff can withdraw an outcome before building

2026-12-08 · outcome c-000663 (design f-024599, go f-024622, consult c-000706 / lead decision f-026568), from a mistakenly ordered outcome (c-000659) that had no way to cancel before building without waiting for a full architect design and running a shaped escalation.

When an outcome was ordered by mistake, nobody could end it while it sat in `ordered`, `designing`, or `shaped` (except `AbandonParts` by the lead in `ordered`). The chief of staff had to wait for the architect to finish designing and then ask the lead to escalate from `shaped`, spending a full design round on work nobody wanted.

- **Optional `Withdraw` before building.** A dedicated contract `outcome-withdraw` (`{ _tag: "Withdraw", reason }`, non-empty engineering text) is answered by `[user, chiefOfStaff]` on three optional steps: `withdraw-ordered`, `withdraw-designing`, and `withdraw-shaped`. Because the steps are optional, neither role owes a debt on normal outcomes and `checkTurns` ([ADR 0103](0103-a-debt-with-no-moving-variant-is-standing.md)) is satisfied.
- **Atomic `cancelChildren`, guarded against independent escalation orders.** `withdraw-ordered` and `withdraw-designing` transition directly to final state `withdrawn`, record `reason` in `abandonedReason`, and run telar 3.1.0's `cancelChildren({ reason: fromAnswer("reason") })` effect so any open descendant (such as a leftover `consult` in `asked` or `lead-asked`) ends as `cancelled` in one atomic batch. `withdraw-shaped` transitions to the system state `withdrawing` (clearing lead debt immediately and recording `abandonedReason`), and `finish-withdraw` transitions `withdrawing -> withdrawn` with `cancelChildren` once every open `escalation` child whose optional `orderedProject` matches `project` has ended. Because `escalation` stamps `orderedProject = project` only when `Order` opens an independent outcome inside that escalation:
  - When no open escalation placed an independent `Order`, `finish-withdraw` fires in the same atomic batch as `withdraw-shaped`, cancelling open escalations (`phase: "cancelled"`) and closing the outcome `withdrawn` immediately.
  - When an open escalation did place an independent `Order` (even for another project), `finish-withdraw` waits in `withdrawing` so `cancelChildren` never cancels the independent outcome; once the escalation closes after its ordered outcome finishes, `finish-withdraw` fires automatically and closes the outcome `withdrawn`.
- **Zero `parentField` needs on children.** Neither `consult` nor `escalation` adds any `parentField` cascade step, and `reading` adds no marker field. Leaving `consult` and `escalation` free of `parentField` needs preserves `waiting: true` and host wakes on every open child debt ([ADR 0096](0096-every-question-is-an-ask-and-the-runner-redirects-every-dialog.md)).
- **From `building` onward is unchanged.** `Withdraw` is not offered in `design-size-judging`, `building`, or any later state; once building starts, the existing `Stop` / `LoopEscalation` / `EndEscalation` path applies.
- **No new required data fields.** `orderedProject` on `escalation` is optional, so existing open cases on live trails adopt the release without pinning or upcaster changes ([ADR 0100](0100-guild-declares-an-upcaster-for-each-data-shape-change.md), [ADR 0106](0106-escalation-and-consult-upcasters-and-upcaster-ci-check.md)).

## Why

An earlier guild-only design put `parentField` cascade steps on `escalation` and `consult`. That brought back the wake stall fixed by [ADR 0096](0096-every-question-is-an-ask-and-the-runner-redirects-every-dialog.md): telar's `case_waits_on` treats any unmet `parentField` need on an open child as waiting on the parent whenever the parent's current state does not wait on that child (for example, `outcome` in `building` after a builder withdraws a consult), marking the child's owner debt `waiting: false` so `host_runner` never wakes the owner. Adding the generic `cancel-children` step effect in telar 3.1.0 (PR #458) solves child cancellation with zero `parentField` needs on children ([ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)). Routing only `withdraw-shaped` through `withdrawing` guarded by `orderedProject` keeps `cancelChildren`'s recursive cancellation from destroying unrelated independent outcomes ordered inside an escalation, while preserving immediate atomic cancellation for every other open escalation and consult.

## Consequences

- Withdrawing an outcome from `ordered`, `designing`, or `shaped` clears any open architect or lead debt immediately and ends it `withdrawn`, cancelling open escalations (that placed no independent `Order`) and open consults (in any state including `asked` and `lead-asked`) in the same transition.
- If a `shaped` outcome has an open escalation that ordered an independent outcome via `Order`, withdrawal pauses in `withdrawing` without cancelling that independent outcome; once the escalation closes after its independent outcome finishes, `finish-withdraw` completes `withdrawn` automatically.
- Because `withdrawn` is a final state, any outcome waiting on the withdrawn outcome via `after` or `Await` unblocks automatically once `withdrawn` is reached.
- Consults and escalations keep zero `parentField` needs, so after a builder, verifier, or reviewer withdraws an `Ask`, the consult's owner debt stays `waiting: true` and is woken by the host to `Close` it.
- Outcomes already in `building`, `escalated`, or later states keep their existing escalation path and refuse `Withdraw`.
- Proven by `guild/story-12-withdraw-from-designing-clears-the-architect-debt`, `guild/story-23-withdraw-from-ordered-ends-the-held-part`, `guild/story-23-withdrawn-prerequisite-unblocks-the-waiting-outcome`, `guild/story-12-withdraw-from-shaped-ends-its-open-escalation`, `guild/story-12-withdraw-is-refused-from-building`, `guild/story-12-outcome-withdraw-ends-open-consult`, `guild/story-12-outcome-withdraw-ends-awaiting-escalation-and-unblocks-await`, `guild/story-12-outcome-withdraw-preserves-independent-escalation-order`, and the pinned-host wake test in `tests/consult-owner-told-proof.test.ts`.

## Amended

Successor: [ADR 0111](0111-withdraw-ends-an-outcome-from-every-pre-merge-state-and-closes-its-prs.md)

## Status

Amended
