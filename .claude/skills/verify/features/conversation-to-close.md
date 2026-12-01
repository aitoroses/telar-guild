# Conversation to outcome to close

A conversation is a case that holds one of the User's subjects. It moves through `open`, `talking`, `waiting-on-you`, `closing` and `closed`. It can order an outcome that a project lead works on, and it cannot close while an outcome it ordered is still open.

## Sub-features

- `conv-states` covers the move from open to talking, then waiting-on-you and back, then closing and closed (Story 1).
- `conv-handover` covers the chief of staff appending understood notes, after which a fresh seat continues the case (Story 2).
- `conv-order-lead` covers a decision that reaches the scoped project lead as an outcome with governing decisions, with no relay (Story 3).
- `conv-lead-question` covers a lead's question that reaches the User only through a child conversation carrying a Brief (Story 4).
- `conv-close-guard` covers a close request that waits in `closing` until the outcome is closed or cancelled, and the cancel that cascades from a parent (Story 5).

## How to get to it (user POV)

- A team admits its configuration, and guild compiles the installation that telar runs. The User or a seat answers the case's shapes, for example `talking-answer` with `Order` or `CloseRequest`, or `waiting-on-you-answer` with `UserReply`.
- In verification, the scenarios in `modules/scenarios/lib/tracer-pack.ts` (Stories 1 and 2), `tracer-stories-3-4.ts` (Stories 3 and 4) and `tracer-stories-5-6.ts` (Story 5) script those answers.

## Driving it with verify.sh

Preconditions: `$V doctor` prints zero `FAIL` lines, and `$V gate` has run with `E=$($V evidence)` set.

- **States.** `$E/gate.txt` has `PASSED test 0 (guild/story-1-conversation-context, 9 steps, replay ok)`. Its steps' `expect.states` walk the conversation from `open` through `talking` and `waiting-on-you` to `closing` and `closed`.
- **Handover.** `PASSED test 1 (guild/story-2-understood-handover, 9 steps, replay ok)` and `PASSED test 2 (guild/story-2-debt-moves-on-handover, 6 steps, replay ok)`. A second `chief-of-staff` seat answers after the understood notes are appended.
- **Order to lead.** `PASSED test 3 (guild/story-3-order-to-lead-no-relay, 38 steps, replay ok)`. The child outcome opens in scope `beta` for `lead` with the User's decision in `governingDecisions`.
- **Lead question.** `PASSED test 5 (guild/story-4-lead-question-via-conversation, 32 steps, replay ok)`, with `PASSED test 4 (guild/story-3-escalation-reply-wakes-lead, 20 steps, replay ok)` for the reply waking the lead.
- **Close guard.** `PASSED test 6 (guild/story-5-refuse-close-with-open-outcome, 32 steps, replay ok)`. In `tracer-stories-5-6.ts` the close request expects `states: { $c1: "closing" }` with `phases: { $c1: "open", $o1: "open" }`, and `closed` comes only after the outcome expects `states: { $o1: "closed" }`.

## Gotchas

- Case ids such as `c-000001` are assigned in opening order for each trail. Scenarios refer to cases by alias, never by id.
- Story 5's refusal is not an error code. The close request is accepted into `closing`, and the guard is the missing `finish` until `child-ended`.
