# Configuration resolution and n/a

A team's configuration is admitted only through `admitGuildConfig`. In scenarios, guild's configuration code runs as the stdio guild-config plugin, which fills `input:guild.config-check` steps. The plugin resolves projects, repos, kinds and areas, and it reads measures. A measure that a repo does not declare reads as n/a and never as zero.

## Sub-features

- `cfg-multi-repo` covers a production-ready project with two repos, where both repos resolve (Story 48).
- `cfg-kinds` covers composed kinds, which merge their lists with duplicates removed, while a project's or repo's own list replaces them (Story 49).
- `cfg-na` covers an undeclared measure: `null` reads as `NotApplicable`, `0` is refused with `UndeclaredMeasureForRepo`, and a declared measure accepts `0` (Story 50).
- `cfg-areas` covers areas that group projects, with settings whose origin is the area, and an unknown area reported with its fix (Story 51).
- `cfg-multi-error` covers partial admission, which reports `schema` and `semantic` (Stage 1 and Stage 2) errors together in one pass.
- `cfg-team-pack` covers `configScenarioPack(raw)`, which turns a team's own raw configuration into one scenario that admits it and resolves every project and repo.

## How to get to it (user POV)

- A team writes its `telar-guild-config` raw JSON (format `telar-guild.config/1`) and runs `$V admit path/to/config.json`. It prints `admitGuildConfig: admitted` or each error with its stage, path, code and fix.
- The Story 48 to 51 scenarios and the admission refusals are built in `modules/scenarios/lib/config-pack.ts` and `config-admission-pack.ts`, and the installation's `test` returns them.

## Driving it with verify.sh

Preconditions: `$V doctor` prints zero `FAIL` lines, and `$V gate` has run with `E=$($V evidence)` set.

- **n/a never zero.** `PASSED test 60 (config/measure-na-never-zero, 3 steps, replay ok)`. Its three steps expect `guild.measure-result` to be `{ ok: true, reading: { _tag: "NotApplicable" } }`, then an error with `code: "UndeclaredMeasureForRepo"`, then `{ _tag: "Value", amount: 0, unit: "warnings" }`.
- **Stories 48, 49 and 51, and multi-error.** `PASSED test 58 (config/multi-repo-project, 2 steps, replay ok)`, `PASSED test 59 (config/composable-kinds, 2 steps, replay ok)`, `PASSED test 61 (config/area-grouping, 3 steps, replay ok)` and `PASSED test 62 (config/invalid-multi-error, 1 steps, replay ok)`. Their steps expect `guild.resolved-project`, `guild.resolved-repo` or `guild.config-errors`.
- **Admission refusals.** `PASSED test 63 (config/unknown-protocol-refused, 3 steps, replay ok)` expects `UnknownProtocol` and `MissingOutcomeProtocol`. `PASSED test 64 (config/invalid-account-cap-refused, 1 steps, replay ok)` expects a `schema` `InvalidValue` at `accounts.0.cap` and three `MissingProviderAccount` errors.
- **Team pack.** `PASSED test 65 (config/team-config-pack, 3 steps, replay ok)` is `configScenarioPack(testConfig())`: one admission step and one step per project and repo pair, each expecting `"guild.config-errors": []`.
- **A team's own configuration.** `$V admit <file with an unknown top-level key>` prints `admitGuildConfig: 1 error(s)` and `schema bogus UnexpectedField: Remove "bogus"; …`, and exits 1. That failure is the report to the team, and it is not a bug in guild.

## Gotchas

- The `input:guild.config-check` fill exists only in the guild installation. `telar test` loads it from `installation/telar.config.ts`.
- Config scenarios open no cases, so their proof is the `guild.*` extensions their steps expect.
