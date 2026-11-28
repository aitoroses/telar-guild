# Decide-away and reserved kinds

While the User is away, the chief of staff may decide a non-reserved question on the User's behalf. Money, credentials, external messages and irreversible actions are reserved, and only the User decides them. Fields that only a step may set are refused when a case opens.

## Sub-features

- `away-decide` covers the chief of staff resolving a non-reserved ask while the User is offline. The trail records `decide-as-user` on behalf of the User.
- `reserved-guard` covers `DecideSpend`, `DecideCredential`, `DecideExternalMessage`, `DecideIrreversible`, and a reserved `ResolveDecision` from the chief of staff. Each is refused with `UNAUTHORIZED_CLASS`.
- `user-reserved` covers the User resolving the money ask, which records class `money` by the User.
- `open-guard` covers opening a case with a step-only field, which is refused with `FORBIDDEN_INITIAL_FIELD`.
- `shape-guard` covers wrong-role and wrong-shape answers, which are refused with `WRONG_ROLE` and `INVALID_ANSWER_SHAPE`.

## How to get to it (user POV)

- The User goes offline. This is a `role-availability` input, and the trail records it as `role-availability-changed` with `available:false`.
- The chief of staff answers a `waiting-on-you-answer` shape on a conversation.
- In verification, the generated scenario `07-story-7-decide-away-and-reserved-guard.scenario.json` scripts those inputs.

## Driving it with verify.sh

Preconditions:

- `$V doctor` prints zero `FAIL` lines (every check line starts with `OK`).
- `$V gen` has run, and `E=$($V evidence)` is set.

- **Drive.** Run `$V drive .telar/verify/scenarios/core/07-story-7-decide-away-and-reserved-guard.scenario.json`. The transcript shows `PASSED … (guild/story-7-decide-away-and-reserved-guard, 21 steps, replay ok)` and `REPLAY_OK … 2 cases, 26 entries`.
- **Refusals are expected.** Run `jq -r '.steps[] | select(.expect.result.ok==false) | (.input.payload._tag // .input.kind) + " " + .expect.result.code' $E/guild-story-7-decide-away-and-reserved-guard/scenario.json`. It lists three `FORBIDDEN_INITIAL_FIELD`, one `WRONG_ROLE`, two `INVALID_ANSWER_SHAPE`, and five `UNAUTHORIZED_CLASS`.
- **Authorizations.** Run `jq -c 'select(.kind=="authorization-recorded") | .payload | {by_role,class,on_behalf_of}' $E/guild-story-7-decide-away-and-reserved-guard/facts.jsonl`. It shows exactly two facts: `chief-of-staff` with class `decide-as-user` on behalf of `user`, and `user` with class `money`. No reserved class by `chief-of-staff` appears.
- **Away came first.** In the same file, `role-availability-changed` with `available:false` has a lower `seq` than the chief of staff's `authorization-recorded`.

## Gotchas

- A refused answer writes nothing to the trail. If the scenario passes and the trail has only the two authorizations, every refusal held. Do not look for refusal facts.
- The scenario titles name "four reserved classes", but five steps expect `UNAUTHORIZED_CLASS`. The fifth is the chief of staff's `ResolveDecision` on the money ask.
