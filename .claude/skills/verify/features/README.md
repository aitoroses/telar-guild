# telar-guild verification map

This directory is the maintained source for verifying what telar-guild does for a team. Read this index before you verify, then use the matching feature file as the recipe. Every journey runs through the pinned telar binary on an installation compiled from an admitted configuration.

## Baseline preconditions

- Run `$V launch`, with `V=.claude/skills/verify/scripts/verify.sh`, from the guild checkout root. Then run `$V doctor` and require every check line to start with `OK` (zero `FAIL` lines).
- Run `$V gate` and set `E=$($V evidence)`. `$E/gate.txt` holds every scenario's result line.
- Never pass `TELAR_BIN` or `TELAR_CHECKOUT`. Only the binary that `launch` built from the private pinned `.telar/src` checkout counts.

## Running conventions

- Every journey runs as a scenario the installation's `test` returns (`SCENARIO_PACKS` in `installation/entry.ts`). Its TypeScript builder admits a configuration and embeds the compiled installation inline. `telar test` runs it inside `installation/`, where telar loads the guild installation as the `guild` plugin.
- `telar test` keeps no trail files. Read what a journey proves from its scenario's `expect` blocks in the pack source, and from its named trail proofs, which `telar test` checks on the trail.
- Never edit a scenario to make it pass.

## Proof and skip reporting

- Each proof is the scenario's `PASSED test <n> (<id>, <steps> steps, replay ok)` line in `$E/gate.txt`, plus its `PROVED` lines where the feature file names a proof, plus the expectations the feature file quotes from the source.
- A refused input writes no fact. Prove a refusal with the step's `expect.result.code` in the passing scenario, and with its `trail.absent` expectation where it has one.
- Record the scenario id, the test number and the evidence path with every claim.
- If a journey cannot run, report the command and the unmet precondition. Do not report a journey as verified through a different journey.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph. It then has four H2 sections in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with verify.sh`, and `Gotchas`.

## Features

- [Conversation to outcome to close](./conversation-to-close.md) covers Stories 1 to 5: states, understood notes and handover, an order reaching a lead with no relay, a lead's question through a conversation, and close refused while an outcome is open.
- [Decide-away and reserved kinds](./decide-away-reserved.md) covers Story 7: the chief of staff decides a non-reserved question while the User is away, and the four reserved classes stay with the User.
- [Configuration resolution and n/a](./config-resolution.md) covers Stories 48 to 51, admission refusals and the team configuration pack through the guild installation's `input:guild.config-check` fill.
- [Judgments and ladders](./judgments-and-ladders.md) covers Stories 32 to 36: answer facts, the ladder, majority, overrides and the accuracy query, and the score kind through the guild installation's fills.
- [Messages, the Brief and send hooks](./messages-and-brief.md) covers Stories 8, 9, 39, 40, 41 and 42: Brief Markdown rendering, bare-id refusals, schema-derived debt instructions, field-by-field fixes, `hook:guild.send`, and the clarity gate.
- [Milestone A gate](./milestone-gate.md) covers `telar test` and the story coverage test, plus rituals (Story 6), exchange bounds and Brief parity.
