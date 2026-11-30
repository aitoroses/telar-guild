# Messages, the Brief and send hooks

Every person-read text renders from a Brief via telar's `brief/2`, bare ids are refused by `prose/1` with a typed-ref fix, debt instructions come from answer-schema annotations, and a team's `sendHook` gates messages via `hook:guild.send`. telar's own `draft`, `check` and `answer` verbs are tested in telar.

## Sub-features

- `brief-renders` (Story 8): Brief renders to Markdown with titled evidence links.
- `bare-id-refused` (Story 9): bare ids and scheme tokens fail with `validator:telar.std/prose/1`; evidence-title newlines fail with `validator:telar.std/brief/2`.
- `schema-instructions` (Story 40): open debts carry field descriptions, audiences, limits, and variants.
- `field-fixes` (Story 41): an invalid answer is refused field by field, and the fixed answer is recorded.
- `send-hook` (Story 39): `hook:guild.send` records `message-withheld` for the reviewer and `message-delivered` for the lead.
- `clarity-gate` (Story 42): an unclear Brief returns via `brief-returned` with the clarity rationale; a resubmitted Brief clears through a new `clarity` child and enforces `pendingDecisionClass`.

## How to get to it (user POV)

- The scenarios are built in `modules/scenarios/lib/tracer-pack.ts` (Stories 8 and 9) and `messages-pack.ts` (Stories 40, 41, 39 and 42), and the installation's `test` returns them.

## Driving it with verify.sh

Preconditions: `$V doctor` prints zero `FAIL` lines, and `$V gate` has run with `E=$($V evidence)` set.

- **Stories 8 and 9.** `PASSED test 11 (guild/story-8-brief-renders, 10 steps, replay ok)` and `PASSED test 12 (guild/story-9-bare-id-refused, 9 steps, replay ok)`. Story 8's message expects the rendered Markdown from `tracer-fixtures.ts`, including `- [Migrate integration tests to v2](telar:pr/42)`, and a `message-delivered` fact.
- **Stories 40 and 41.** `PASSED test 13 (guild/story-40-instructions-from-schema, 6 steps, replay ok)` and `PASSED test 14 (guild/story-41-field-by-field-fixes, 9 steps, replay ok)`.
- **Story 39.** `PASSED test 15 (guild/story-39-send-hook-withholds, 15 steps, replay ok)`. The scenario's first step, `guild.config-check`, hands its team configuration and send hook to the installation. In `messages-pack.ts` the reviewer's step expects a `message-withheld` fact and `absent: [{ kind: "message-delivered", seat_id: "$reviewer" }]`, and the lead's step expects `message-delivered` with `seat_id: "$lead"`.
- **Story 42.** `PASSED test 16 (guild/story-42-unclear-brief-returns, 15 steps, replay ok)`: `brief-returned` reaches `chief-of-staff`, resubmission opens a new `clarity` child, and `pendingDecisionClass` refuses `$cos` with `UNAUTHORIZED_CLASS`.

## Gotchas

- A team send hook takes effect only after the scenario's first `guild.config-check` step. Before it, `hook:guild.send` applies only guild's built-in policy.
- Stdout carries frames only; team hook Effect logs write to stderr.
