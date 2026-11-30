# Judgments and ladders

guild asks a closed question and answers it with a ladder of seats, cheapest first. Each answer is a fact naming the question, its version, the input and the seat. A later override by a higher rung is the truth that the `judgment-accuracy` query measures. Majority and score are policies in user land, filled by guild's stdio plugin. This covers Stories 32 to 36.

## Sub-features

- `answer-facts` (Story 32) covers each rung's answer as a `case-data-recorded` fact on `answers`, with `question`, `questionVersion`, `inputHash`, `seat`, `rung`, `option`, `probability` and `cost`. Open data that names another question or version is refused with `INVALID_CASE_DATA`.
- `ladder` (Story 33) covers escalation below a rung's threshold and settling at the first confident seat. A seat without the rung's label is refused with `WRONG_SEAT_LABEL`.
- `majority` (Story 34) covers `guild.majority` replacing the ladder on the same contract.
- `override` (Story 35) covers `<question>-override`, generated with its judgment from one policy. Only a seat of a higher rung may override, and the latest closed override is the truth. An override of a case settled at the last rung is refused with `NO_DECISION`. A one-rung judgment has no override protocol.
- `score` (Story 36) covers the score kind and `guild.score`: agreement within the spread, or the last rung decides.

## How to get to it (user POV)

- A team installs a question with `judgmentProtocol(question, policy)` or `scoreProtocol(score)`, then opens a case with `judgmentOpenData(question, input)`.
- Seats bound with a `rung` label answer in order. The case closes when it settles.
- In verification, `$V gen` writes Stories 32, 33 and 35 under `.telar/verify/scenarios/core/` (`20-` to `25-`) and Stories 34 and 36 under `.telar/verify/scenarios/config/` (`20-` to `22-`).

## Driving it with verify.sh

Preconditions:

- `$V doctor` prints zero `FAIL` lines (every check line starts with `OK`).
- `$V gen` has run, and `E=$($V evidence)` is set.

- **Drive.** Run `$V drive .telar/verify/scenarios/core/2[0-5]-*.scenario.json .telar/verify/scenarios/config/2[0-2]-*.scenario.json`. Each transcript shows `PASSED … replay ok` and `REPLAY_OK`. Story 35's override authority shows `27 steps` and `7 cases, 95 entries`.
- **Plugin.** Stories 34 and 36 need the `guild` plugin for their `guild.*` computed checks. `drive` runs inside `installation/`, where telar loads it. Replay runs without it.
- **Answer fact.** Run `jq -c 'select(.kind=="case-data-recorded" and .payload.field=="answers") | .payload.value' $E/guild-story-35-single-rung-override-refused/facts.jsonl`. It shows one answer at `rung` 0 with `option` `ready`, `probability` 0.7 and the question's `questionVersion`.
- **Accuracy.** `telar test` runs Story 35's `judgment-accuracy` trail proof on the same trail. Rung 0 has 1 labelled, 0 correct and 1 unlabelled. Rung 1 has 1 labelled and 1 correct.

## Gotchas

- Do not drive Stories 34 and 36 with `telar scenario run` outside `installation/`. Without the `guild` plugin it exits 2 with `UNSUPPORTED … evaluator guild.majority is not registered`.
- The override protocol exists only when the policy has two or more seats. Opening `release-ready-override` against a one-rung spec fails `telar check scenario` with `unknown identifier`.
