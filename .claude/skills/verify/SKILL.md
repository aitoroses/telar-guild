---
name: verify
description: Drive telar-guild the way a team uses it, through the pinned telar binary. Build the pinned telar, run `telar test` on the installation (every scenario its `test` returns, each on a fresh trail with replay and its trail proofs) plus the story coverage test, and admit a team configuration with admitGuildConfig. Use it to prove a change to a protocol, message kind, configuration rule or the guild installation's fills, or to check the Milestone A gate.
---

# Verify telar-guild

guild has no server or UI. A user of guild is a team: it writes a configuration, guild admits it and compiles an installation, and the pinned telar binary runs the installation's scenarios with `telar test`. This skill runs that path from the real start.

Every command below runs from the root of a guild checkout. The helper is [`scripts/verify.sh`](scripts/verify.sh). Call it as `.claude/skills/verify/scripts/verify.sh <command>`. The examples write `V=.claude/skills/verify/scripts/verify.sh` first.

## Launch

```sh
V=.claude/skills/verify/scripts/verify.sh
$V launch
```

`launch` does three things:

1. It runs `pnpm install --frozen-lockfile` when `node_modules` is missing.
2. It resolves telar with `resolvePinnedTelarBin()` in `modules/primitives`, the same path CI and `just test` use. On the first run for a pin, it downloads the release asset for this machine with `gh release download`, checks its sha256 against `telar-pin.json`, and runs `gh attestation verify` against telar's `release.yml` at the pinned commit. Then it extracts the binary into `.telar/release/<version>/<target>/` and checks `--version`. Later runs reuse that verified binary.
3. It starts a run and prints `READY bin=<path> pin=<tag> evidence=<dir>`.

Ready means the line `READY` printed. `TELAR_BIN` must be unset, because verify runs only the verified release binary.

## Doctor

```sh
$V doctor
```

This is read-only. Run it first whenever something looks wrong. Every check line must start with `OK` (followed by a final `INFO` line with the run id and evidence path):

- The binary reports `telar <pin.version>` and has not changed since it was verified.
- `node_modules` is installed.
- `TELAR_BIN` is unset.

A `FAIL` line names what to fix. Rerun `launch` after you advance the pin.

## Run the scenarios

```sh
$V gate                         # telar test + the story coverage gate
$V admit                        # admitGuildConfig on testConfigInput()
$V admit path/to/team-config.json
```

- `gate` runs `just test-ci scenarios`, which is `telar test` in `installation/`. It runs every scenario that the installation's `test` returns (`SCENARIO_PACKS` in `installation/entry.ts`), each on a fresh in-memory trail with replay, with the guild installation loaded from `telar.config.ts` as the `guild` plugin, and it checks each trail proof's rows. Then it runs the story coverage test in `modules/scenarios/tests/stories.test.ts`, which requires every story up to Milestone B to be covered by those scenarios and their named proofs. At pin 5b66472 it prints `TESTED guild (69 scenarios, 7 trail proofs)` and the coverage test's `7 passed`.
- Each scenario prints one line, numbered in `SCENARIO_PACKS` order: `PASSED test <n> (<scenario id>, <steps> steps, replay ok)`. A trail proof prints `PROVED test <n> (<scenario id>): <proof name>`. A failure prints `FAILED test <n> (<scenario id>):` with the failing step and expectation, or `UNSUPPORTED test <n>` when a step needs a fill nobody provides, and the gate exits 1.
- `admit` runs `admitGuildConfig` on a team's raw configuration (format `telar-guild.config/1`), or on `testConfigInput()` with no argument. It prints `admitGuildConfig: admitted` (exit 0) or `admitGuildConfig: <n> error(s)` with one `<stage> <path> <code>: <fix>` line each (exit 1).

`telar test` keeps no trail files. What a journey proves is in its scenario's `expect` blocks and its named trail proofs, which the feature files quote. The journeys are in the [feature map](features/README.md).

## Evidence

Each run writes to `${GUILD_VERIFY_EVIDENCE:-$HOME/.local/state/guild-verify}/<run-id>/`. The run id is `<UTC timestamp>-<guild short sha>`. The evidence is outside the checkout, so it survives `cleanup`.

- `gate.txt` holds every `PASSED`, `PROVED` and `TESTED` line and the coverage test's output.
- `admit.txt` holds the last admission result.

Proof standards:

- A journey is proved by its scenario's `PASSED … replay ok` line in `gate.txt` together with the expectations in its source, which `telar test` checked: states, data, `trail.contains` and `trail.absent` facts, and `expect.result.code` for a refused input.
- A refused input writes no fact. Its proof is the step's `expect.result.code`, and where the scenario has one, a `trail.absent` expectation or a trail proof.
- Never edit a scenario to make it pass. A change to a pack needs `bash scripts/build-installation.sh` first, because `just test-ci scenarios` refuses a stale `installation/installation.mjs`.

## Cleanup

```sh
$V cleanup   # removes .telar/verify (run state)
```

`cleanup` never touches the evidence directory. It kills nothing, because every telar and plugin process exits with its command. Two checkouts can run at the same time, because each has its own run state and run id. Two runs in one checkout share `.telar/verify`, so do not run one checkout from two agents.

## Helpers

- [`scripts/verify.sh`](scripts/verify.sh) provides `launch`, `doctor`, `evidence`, `admit [team-config.json]`, `gate` and `cleanup`.
- [`scripts/admit.ts`](scripts/admit.ts) is called by `admit`. Run it by hand as `node .claude/skills/verify/scripts/admit.ts [team-config.json]`.
