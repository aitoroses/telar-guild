---
name: verify
description: Drive telar-guild the way a team uses it, through the pinned telar binary. Build the pinned telar, generate the installation's scenarios from source (admitGuildConfig → guildInstallation → scenario builders, or configScenarioPack on a team configuration), run each one with a fresh SQLite trail and a replay, and keep the transcript and trail facts as evidence. Use it to prove a change to a protocol, message kind, configuration rule or the stdio guild-config plugin, to check the Milestone A gate (just scenarios, just stories), or when a scenario fails and you need its trail.
---

# Verify telar-guild

guild has no server or UI. A user of guild is a team: it writes a configuration, guild admits it and compiles an installation, and the pinned telar binary runs scenarios against that installation and writes a trail. This skill drives that path from the real start and reads the trail.

Every command below runs from the root of a guild checkout. The helper is [`scripts/verify.sh`](scripts/verify.sh). Call it as `.claude/skills/verify/scripts/verify.sh <command>`. The examples write `V=.claude/skills/verify/scripts/verify.sh` first.

## Launch

```sh
V=.claude/skills/verify/scripts/verify.sh
$V launch
```

`launch` does four things:

1. It makes `.telar/src` a private detached git worktree of the telar clone at the commit in `telar-pin.json`, when `.telar/src` is missing. The clone defaults to `../telar`. Set `TELAR_REPO=<path>` to use another clone. It records that it created the worktree, so `cleanup --checkout` removes only its own worktree.
2. It runs `pnpm install --frozen-lockfile` when `node_modules` is missing.
3. It builds telar with `resolvePinnedTelarBin()` (which resolves the private pinned checkout through `resolvePinnedTelarCheckout()` in `modules/primitives`), the same path CI and `just scenarios` use: `cargo build --locked` in the pinned checkout, then a `--version` check against the pin. A cold build in a fresh checkout took 23 s on this machine.
4. It starts a run and prints `READY bin=<path> pin=<commit> evidence=<dir>`.

Ready means the line `READY` printed. `TELAR_BIN` must be unset, because guild refuses a prebuilt binary. `TELAR_CHECKOUT` must also be unset, so `resolvePinnedTelarCheckout()` uses this checkout's private `.telar/src`.

## Doctor

```sh
$V doctor
```

This is read-only. Run it first whenever something looks wrong. Every check line must start with `OK` (followed by a final `INFO` line with the run id and evidence path):

- `.telar/src` is at the pinned commit and has no tracked changes.
- The binary reports `telar <pin.version>` and is newer than the checkout's `Cargo.lock`.
- `node_modules` is installed.
- `TELAR_BIN` and `TELAR_CHECKOUT` are unset.

A `FAIL` line names what to fix. Rerun `launch` after you advance the pin or change the checkout.

## Drive

Generate the scenarios from source, then drive them:

```sh
$V gen                          # GENERATED_SCENARIO_PACKS + configScenarioPack(testConfigInput())
$V gen path/to/team-config.json # configScenarioPack on a team's own raw configuration
$V drive .telar/verify/scenarios/core/05-story-5-refuse-close-with-open-outcome.scenario.json
$V drive scenarios/config/03-measure-na-never-zero.scenario.json
$V gate                         # just scenarios && just stories (Milestone A gate)
```

- `gen` writes `.telar/verify/scenarios/core/` and `.telar/verify/scenarios/config/`. It materializes every pack in `GENERATED_SCENARIO_PACKS` under its partition (`modules/scenarios/index.ts`), the same exported list `scripts/run-suite.ts` uses at run time. Each generated scenario embeds its compiled spec inline, so `gen` writes no `guild.spec.jcs` file. Generated core scenarios live only in TypeScript builders and are not committed under `scenarios/core/`; `scripts/run-suite.ts` refuses committed core files that duplicate a generated scenario id. Config also gets `configScenarioPack(raw)`, and `gen` prints `admitGuildConfig: admitted` or each admission error with its fix.
- `drive <file>...` runs, for each file, `telar check scenario`, then `telar scenario run --trail <fresh sqlite>`, then `telar scenario replay <trail>`. It stops at the first command that fails. A scenario with a `guild.config-check` step, a `guild.*` computed check such as `guild.majority` or `guild.score` in its spec, or `spec.hooks.send` gets `--plugin guild --exec node --arg scripts/guild-config-plugin.ts`, plus `--arg --config --arg <config.json>` whenever the scenario carries an admitted `config` so `hook:guild.send` works without a prior `guild.config-check` step. Fresh-process `telar draft` or `telar check` against a trail with `hooks.send` needs the same `--plugin` and `--arg --config --arg <path>` flags. Replay never loads the plugin. Exit 0 means all three passed. Exit 1 means a check or expectation failed, and the transcript names the step. Exit 2 from `scenario run` means a step or hook needed a plugin that was not passed.
- `gate` runs `just scenarios` and then `just stories`. Both materialize `GENERATED_SCENARIO_PACKS` into a temporary git-ignored `.telar/run-*` directory, add committed `scenarios/core/*.scenario.json` and `scenarios/config/*.scenario.json`, and remove the run directory and trails on exit. `just stories` requires every Milestone A story to be covered by a scenario that passed with replay in the same run. Today the gate prints `Story coverage: 21/64`.

The journeys, with their exact commands and the trail facts that prove them, are in the [feature map](features/README.md).

## Evidence

Each run writes to `${GUILD_VERIFY_EVIDENCE:-$HOME/.local/state/guild-verify}/<run-id>/`. The run id is `<UTC timestamp>-<guild short sha>`. The evidence is outside the checkout, so it survives `cleanup` and the removal of the worktree.

- `gen.txt` holds the admission result.
- `<scenario-id>/scenario.json` is the exact scenario that was driven.
- `<scenario-id>/transcript.txt` holds each command and its stdout and stderr: `VALID`, `PASSED … replay ok` or `FAILED … steps[i] …`, and `REPLAY_OK … N cases, M entries`.
- `<scenario-id>/trail.sqlite` is the trail. It is append-only.
- `<scenario-id>/facts.jsonl` holds one trail fact per line, with the payload decoded: `{seq, kind, case_id, source, method, payload}`.
- `<scenario-id>/fact-kinds.txt` counts the facts of each kind.
- `gate.txt` holds the gate output and the story coverage.

Proof standards:

- A `PASSED` line alone does not prove a journey. Read the facts that show the effect, as each feature file names them. For example, check that `child-ended` comes before the conversation's `finish` step.
- A rejected input writes no fact. Its proof is the scenario's `expect.result.code`, which shows in the transcript as a passing step, together with the absence of the fact it would have written.
- Drive the scenarios that `gen` produced, or the committed ones. Never edit a scenario to make it pass. For a negative control, change one expectation in a copy and give it a new `id`. It must exit 1 with `FAILED … expected …`.
- Use the real plugin. Do not stub the stdio guild-config plugin.

## Cleanup

```sh
$V cleanup              # removes .telar/verify (generated scenarios, run state)
$V cleanup --checkout   # also removes .telar/src if launch created it
```

`cleanup` never touches the evidence directory. It kills nothing, because every telar and plugin process exits with its command. Two checkouts can drive at the same time, because each has its own `.telar/src`, run state and run id. Two runs in one checkout share `.telar/verify`, so do not drive one checkout from two agents.

## Helpers

- [`scripts/verify.sh`](scripts/verify.sh) provides `launch`, `doctor`, `gen [team-config.json]`, `drive <scenario.json>...`, `gate` and `cleanup [--checkout]`.
- [`scripts/gen.ts`](scripts/gen.ts) is called by `gen`. Run it by hand as `node .claude/skills/verify/scripts/gen.ts <outDir> [team-config.json]`.
