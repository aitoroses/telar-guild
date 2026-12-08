# A debt with no moving variant is standing

2026-12-08 · outcome c-000616 (design f-022612, go f-022632), the maintainer's rule on the User's word. Amends [ADR 0089](0089-the-lead-sends-a-proof-that-misreads-the-order-back-to-the-verifier.md), [ADR 0092](0092-the-lead-stops-an-outcome-that-cannot-finish-building.md) and [ADR 0094](0094-a-refused-merge-leaves-merge-requested-through-a-reopen.md).

A debt is waiting only if one of its variants is a step the case needs to move on. A debt whose variants are all disputes, escalations or stops comes from optional steps, which telar opens no debt for: no wake, no stuck seat, and the answer is still accepted ([ADR 0095](0095-standing-conversation-and-area-steps-owe-nothing.md)).

- **Every state has one turn.** Each open state of a guild protocol has one turn holder: the roles whose answers move it, or the host when only an observation, a child's end or a guard moves it. A required answer step, one telar opens a debt for, comes only from the turn holder. Any other answer from that state is optional.
- **`guildInstallation` checks it.** `checkTurns` reads every guild-authored protocol (`area`, `conversation`, `escalation`, `delegation`, `hold`, `outcome`, `consult`). An open state with no declared turn is refused. A state declared `"system"` refuses any required answer step. A state declared with roles refuses a required step that none of those roles answers. `guildInstallation` throws one error listing every violation, so `telar check`, `telar test` and the installation build refuse the installation.
- **Every turn is declared, never inferred.** `GUILD_TURNS` names the turn of every open state. An inferred turn would come from the steps being checked, so a step that lost its `optional` flag would make its own role the turn holder and pass. `"system"` covers both the states the host moves (`hold.holding`, `delegation.tracking`, the `opening` and `checking-*` states) and the standing ones (`area.open`, `conversation.talking`). An escalation's `talking` is the chief of staff's, because the lead's outcome waits on it. `OUTCOME_TURNS` is a record over the outcome's open states, so a new state does not compile until it names its turn. `merging` has an automatic CI-failure exit and still waits on the lead's `Merge`, so a turn cannot be read from the steps alone. The consult's `asked` is the architect's or the lead's, because its `owner` field seats one of them.
- **Five lead steps become optional.** `reprove` and `reprove-loop-escalation` from `building` (the builder moves it), and `LeadEscalation` from `consulting` (the consult's end moves it), `main-checking` (CI on the merge commit moves it) and `seen-checking` (the seen check moves it).
- **`merge-requested` stays the lead's.** When GitHub reports the head not merged, the lead's `Reopen` is the step that moves the outcome ([ADR 0094](0094-a-refused-merge-leaves-merge-requested-through-a-reopen.md)), so its debt stays owed.

## Why

During every build the lead owed `outcome-lead-answer` with the single variant `Reprove`. The host woke the lead, the lead had nothing to dispute, it was woken again, and the nudge rule marked it stuck. That cost two paid wakes and a false alarm per build.

c-000421 fixed the same symptom for `Stop` by setting `optional` on `stop-building` alone ([ADR 0092](0092-the-lead-stops-an-outcome-that-cannot-finish-building.md)). `optional` was an unchecked flag on each step, and that fix's proof reached `building` without `proving`, where `Reprove` opens no debt, so the gap passed unseen. A check over every state removes the reliance on remembering the flag.

Leaving the escalations from `main-checking` and `seen-checking` owed was weighed and rejected: no seat answers there, so a debt only wakes the lead to wait. `telar status` already lists the checks the host awaits.

## Consequences

- While an outcome is in `building`, `awaiting`, `consulting`, `main-checking` or `seen-checking`, the lead has no debt on it. The lead can still answer `Reprove`, `LoopEscalation`, `Stop` and `LeadEscalation` there, with the same needs, bounds and effects.
- A new step a role other than the turn holder answers fails installation admission until it is optional. A new state of a guild protocol fails admission until it declares its turn, and a new outcome state fails to compile until it does.
- `optional` stays an explicit flag on each step. The check enforces it and does not derive it.
- The `telar/std` protocols (`reading`, judgments, `missed-ack`) are not checked: guild does not author them.

## Status

Accepted
