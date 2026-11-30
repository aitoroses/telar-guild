# telar-guild verification map

This directory is the maintained source for verifying what telar-guild does for a team. Read this index before you drive, then use the matching feature file as the recipe. Every journey runs through the pinned telar binary on an installation compiled from an admitted configuration.

## Baseline preconditions

- Run `$V launch`, with `V=.claude/skills/verify/scripts/verify.sh`, from the guild checkout root. Then run `$V doctor` and require every check line to start with `OK` (zero `FAIL` lines).
- Run `$V gen` before you drive the generated scenarios under `.telar/verify/scenarios/`. Commands that name a file under `scenarios/` drive the committed scenarios.
- Set `E=$($V evidence)` to get the run's evidence directory. Each drive writes `$E/<scenario-id with / as ->/`.
- Never pass `TELAR_BIN` or `TELAR_CHECKOUT`. Only the binary that `launch` built from the private pinned `.telar/src` checkout counts.

## Driving conventions

- Drive the generated scenarios for core journeys. They come from `SCENARIO_PACKS` in `installation/entry.ts`, whose TypeScript builders admit a configuration and embed the compiled installation inline in each scenario.
- Config journeys run the committed `scenarios/config/*.scenario.json` files, or `configScenarioPack` output from `$V gen [team-config.json]`. `drive` runs inside `installation/`, where telar loads the guild installation as the `guild` plugin.
- Query the trail with `jq` on `$E/<id>/facts.jsonl`. Use `sqlite3 $E/<id>/trail.sqlite` only for reads.
- Never edit a scenario to make it pass. A negative control is a copy with a new `id` and one changed expectation, and it must exit 1.

## Proof and skip reporting

- Each proof shows the transcript lines `VALID`, `PASSED … replay ok` and `REPLAY_OK`, together with the facts that each feature file names.
- A refused input writes no fact. Prove a refusal with the step's `expect.result.code` in the passing scenario, together with the absence of the fact the input would have written.
- Record the scenario id and the evidence path with every claim.
- If a journey cannot run, report the command and the unmet precondition. Do not report a journey as verified through a different journey.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph. It then has four H2 sections in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with verify.sh`, and `Gotchas`.

## Features

- [Conversation to outcome to close](./conversation-to-close.md) covers Stories 1 to 5: states, understood notes and handover, an order reaching a lead with no relay, a lead's question through a conversation, and close refused while an outcome is open.
- [Decide-away and reserved kinds](./decide-away-reserved.md) covers Story 7: the chief of staff decides a non-reserved question while the User is away, and the four reserved classes stay with the User.
- [Configuration resolution and n/a](./config-resolution.md) covers Stories 48 to 51 and the team configuration pack through the stdio guild-config plugin.
- [Judgments and ladders](./judgments-and-ladders.md) covers Stories 32 to 36: answer facts, the ladder, majority, overrides and the accuracy query, and the score kind through the stdio guild plugin.
- [Messages, the Brief, draft/check/answer, and send hooks](./messages-and-brief.md) covers Stories 8, 9, 39, 40 and 41: Brief Markdown rendering, bare-id refusals, schema-derived debt instructions, draft/check/answer on a real trail, and `hook:guild.send` with `--config`.
- [Milestone A gate](./milestone-gate.md) covers `telar test` and the story coverage test, plus rituals (Story 6), exchange bounds and Brief parity.
