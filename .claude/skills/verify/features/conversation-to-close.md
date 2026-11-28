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
- In verification, the generated scenarios `01` to `05` under `.telar/verify/scenarios/core/` script those answers.

## Driving it with verify.sh

Preconditions:

- `$V doctor` prints zero `FAIL` lines (every check line starts with `OK`).
- `$V gen` has run, and `E=$($V evidence)` is set.

- **States.** Run `$V drive .telar/verify/scenarios/core/01-story-1-conversation-context.scenario.json`. The transcript shows `PASSED … (guild/story-1-conversation-context, 7 steps, replay ok)`. Run `jq -c 'select(.kind=="step-taken") | [.payload.from,.payload.step,.payload.to]' $E/guild-story-1-conversation-context/facts.jsonl`. It lists the path from `open` to `closed`.
- **Handover.** Drive `02-story-2-understood-handover.scenario.json`. Run `jq -c 'select(.kind=="case-data-recorded" and .payload.field=="notes") | .payload.value' $E/guild-story-2-understood-handover/facts.jsonl`. It lists the notes. Run `jq -c 'select(.kind=="seat-bound") | .payload.seat_id' …`. It shows two `chief-of-staff` seats, `s-000001` and then `s-000002`, and the second seat answers after the notes.
- **Order to lead.** Drive `03-story-3-order-to-lead-no-relay.scenario.json`. Run `jq -c 'select(.kind=="case-opened" and .payload.protocol=="outcome" and .payload.origin.kind=="child-effect") | {scope:.payload.scope, for:.payload.for_role, gov:.payload.data.governingDecisions}' $E/guild-story-3-order-to-lead-no-relay/facts.jsonl`. It shows scope `beta`, `for_role` `lead`, and the User's `AcceptScope` decision in `governingDecisions`.
- **Lead question.** Drive `04-story-4-lead-question-via-conversation.scenario.json`. The facts show a `LeadEscalation` answer on the outcome, then a `case-opened` conversation for `chief-of-staff` with `escalationQuestion`, then a `message-recorded` with `message_kind` `ask-brief`, then the User's `UserReply`.
- **Close guard.** Drive `05-story-5-refuse-close-with-open-outcome.scenario.json`. Run `jq -c 'select(.case_id=="c-000001" or .kind=="child-ended") | [.seq,.kind,.payload.step // .payload.outcome // ""]' $E/guild-story-5-refuse-close-with-open-outcome/facts.jsonl`. The `begin-close` step to `closing` comes before `child-ended closed`, and `finish` to `closed` comes after it. Case `c-000003` ends with `case-cancelled` "Conversation aborted" after its child.
- **Negative control.** Run `jq '.id="guild/negative-control-story-5" | .steps[6].expect.states["$c1"]="closed"' .telar/verify/scenarios/core/05-story-5-refuse-close-with-open-outcome.scenario.json > .telar/verify/scenarios/core/zz-negative.scenario.json`, then drive the copy. It exits 1 with `steps[6] states.$c1: expected state closed, got closing`.

## Gotchas

- Generated core scenarios embed their compiled `spec` inline (`storyScenario` with `origin.kind === "compiled-from-config"`), so `.telar/verify/scenarios/core/` has no `guild.spec.jcs` file and generated core files are self-contained.
- Case ids such as `c-000001` are assigned in opening order for each trail. Read them from that trail's facts and do not carry them across scenarios.
- Story 5's refusal is not an error code. The close request is accepted into `closing`, and the guard is the missing `finish` until `child-ended`.
