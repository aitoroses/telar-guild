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
- In verification, `guild/story-7-decide-away-and-reserved-guard` in `modules/scenarios/lib/tracer-story-7.ts` scripts those inputs.

## Driving it with verify.sh

Preconditions: `$V doctor` prints zero `FAIL` lines, and `$V gate` has run with `E=$($V evidence)` set.

- **Run.** `$E/gate.txt` has `PASSED test 8 (guild/story-7-decide-away-and-reserved-guard, 25 steps, replay ok)`.
- **Refusals are expected.** The scenario's refused steps expect `FORBIDDEN_INITIAL_FIELD`, `WRONG_ROLE`, `INVALID_ANSWER_SHAPE` and `UNAUTHORIZED_CLASS` in `expect.result.code`. `rg -c 'UNAUTHORIZED_CLASS|FORBIDDEN_INITIAL_FIELD|WRONG_ROLE|INVALID_ANSWER_SHAPE' modules/scenarios/lib/tracer-story-7.ts` counts 11.
- **Authorizations.** The accepted answers expect `authorization-recorded` for `chief-of-staff` with class `decide-as-user` on behalf of `user`, and for `user` with class `money`, after the `role-availability` input.

## Gotchas

- A refused answer writes nothing to the trail. If the scenario passes, every refusal held. Do not look for refusal facts.
- The scenario titles name "four reserved classes", but five steps expect `UNAUTHORIZED_CLASS`. The fifth is the chief of staff's `ResolveDecision` on the money ask.
