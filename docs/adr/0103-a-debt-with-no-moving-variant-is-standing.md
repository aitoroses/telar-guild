# A debt with no moving variant is standing

2026-12-08 · outcome c-000616 (design f-022612, go f-022632), the maintainer's rule on the User's word. Amends [ADR 0089](0089-the-lead-sends-a-proof-that-misreads-the-order-back-to-the-verifier.md), [ADR 0092](0092-the-lead-stops-an-outcome-that-cannot-finish-building.md) and [ADR 0094](0094-a-refused-merge-leaves-merge-requested-through-a-reopen.md).

A debt is waiting only if one of its variants is a step the case needs to move on. A debt whose variants are all disputes, escalations or stops comes from optional steps, which telar opens no debt for: no wake, no stuck seat, and the answer is still accepted ([ADR 0095](0095-standing-conversation-and-area-steps-owe-nothing.md)).

- **Every state has one turn.** Each open state of a guild protocol has one turn holder: the roles whose answers move it, or the host when only an observation, a child's end or a guard moves it. A required answer step, one telar opens a debt for, comes only from the turn holder. Any other answer from that state is optional.
- **`guildInstallation` checks it.** `checkTurns` reads every guild-authored protocol (`area`, `conversation`, `escalation`, `delegation`, `hold`, `outcome`, `consult`). For a state declared `"system"` it refuses any required answer step. For a state declared with roles it refuses a required step none of those roles answers. For an undeclared state it refuses required steps that share no role. `guildInstallation` throws one error listing every violation, so `telar check` and `telar test` refuse the installation.
- **The outcome declares every state.** `OUTCOME_TURNS` is a record over the outcome's open states, so a new state does not compile until it names its turn. `merging` has an automatic CI-failure exit and still waits on the lead's `Merge`, so the turn cannot be read from the steps alone. The consult declares `asked` as the architect's or the lead's, because its `owner` field seats one of them. Every other guild state is inferred.
- **Five lead steps become optional.** `reprove` and `reprove-loop-escalation` from `building` (the builder moves it), and `LeadEscalation` from `consulting` (the consult's end moves it), `main-checking` (CI on the merge commit moves it) and `seen-checking` (the seen check moves it).
- **`merge-requested` stays the lead's.** When GitHub reports the head not merged, the lead's `Reopen` is the step that moves the outcome ([ADR 0094](0094-a-refused-merge-leaves-merge-requested-through-a-reopen.md)), so its debt stays owed.

## Why

During every build the lead owed `outcome-lead-answer` with the single variant `Reprove`. The host woke the lead, the lead had nothing to dispute, it was woken again, and the nudge rule marked it stuck. That cost two paid wakes and a false alarm per build.

c-000421 fixed the same symptom for `Stop` by setting `optional` on `stop-building` alone ([ADR 0092](0092-the-lead-stops-an-outcome-that-cannot-finish-building.md)). `optional` was an unchecked flag on each step, and that fix's proof reached `building` without `proving`, where `Reprove` opens no debt, so the gap passed unseen. A check over every state removes the reliance on remembering the flag.

Leaving the escalations from `main-checking` and `seen-checking` owed was weighed and rejected: no seat answers there, so a debt only wakes the lead to wait. `telar status` already lists the checks the host awaits.

## Consequences

- While an outcome is in `building`, `awaiting`, `consulting`, `main-checking` or `seen-checking`, the lead has no debt on it. The lead can still answer `Reprove`, `LoopEscalation`, `Stop` and `LeadEscalation` there, with the same needs, bounds and effects.
- A new step a role other than the turn holder answers fails installation admission until it is optional, and a new outcome state fails to compile until it declares its turn.
- `optional` stays an explicit flag on each step. The check enforces it and does not derive it.
- The `telar/std` protocols (`reading`, judgments, `missed-ack`) are not checked: guild does not author them.

## Status

Accepted
