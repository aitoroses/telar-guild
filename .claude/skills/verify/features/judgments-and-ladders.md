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
- In verification, the judgment packs (`judgments-pack.ts`, `judgments-override-pack.ts`, `judgments-config-pack.ts`) build Stories 32 to 36, and the installation's `test` returns them.

## Driving it with verify.sh

Preconditions: `$V doctor` prints zero `FAIL` lines, and `$V gate` has run with `E=$($V evidence)` set.

- **Answer facts and ladder.** `PASSED test 20 (guild/story-32-answer-fact-fields, 9 steps, replay ok)`, and for Story 33 tests 17 to 19: `guild/story-33-ladder-climbs`, `guild/story-33-ladder-stops-at-cheap-rung` and `guild/story-33-unlabelled-seat-refused`.
- **Override and accuracy.** `PASSED test 21 (guild/story-35-override-authority, 28 steps, replay ok)` with `PROVED test 21 (guild/story-35-override-authority): judgment-accuracy`, and `PASSED test 22 (guild/story-35-unrelated-case, 30 steps, replay ok)` with `PROVED test 22 (guild/story-35-unrelated-case): judgment-accuracy-unrelated-case`. `PASSED test 23 (guild/story-35-single-rung-override-refused, 3 steps, replay ok)` covers the one-rung refusal.
- **Majority and score.** `PASSED test 24 (guild/story-34-majority-replaces-ladder, 6 steps, replay ok)`, `PASSED test 25 (guild/story-36-score-settles-on-disagreement, 9 steps, replay ok)` and `PASSED test 26 (guild/story-36-score-agrees-within-spread, 7 steps, replay ok)`. Their `guild.majority` and `guild.score` checks are fills of the guild installation.

## Gotchas

- Stories 34 and 36 need the guild installation's `guild.*` check fills. Without them a step is `UNSUPPORTED`, which fails the gate.
- The override protocol exists only when the policy has two or more seats. Opening `release-ready-override` against a one-rung spec fails `telar check scenario` with `unknown identifier`.
