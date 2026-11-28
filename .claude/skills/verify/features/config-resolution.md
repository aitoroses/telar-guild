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

- A team writes its `telar-guild-config` raw JSON (format `telar-guild.config/1`) and runs `$V gen path/to/config.json`. `gen` prints `admitGuildConfig: admitted` or each error with its fix. Then the team drives `.telar/verify/scenarios/config/config-team-config-pack.scenario.json`, or `config-team-config-validation.scenario.json` when admission failed.
- The committed Story 48 to 51 scenarios are under `scenarios/config/`.

## Driving it with verify.sh

Preconditions:

- `$V doctor` prints zero `FAIL` lines (every check line starts with `OK`), and `E=$($V evidence)` is set.
- `node` is on `PATH`, because the plugin runs as `node scripts/guild-config-plugin.ts` from the checkout root.

- **n/a never zero.** Run `$V drive scenarios/config/03-measure-na-never-zero.scenario.json`. The transcript shows `telar scenario run … --plugin guild --exec node --arg scripts/guild-config-plugin.ts --` and `PASSED … replay ok`. Run `jq -c '.payload.extensions["guild.measure-result"]' $E/config-measure-na-never-zero/facts.jsonl`. It shows three readings in order: `{"ok":true,"reading":{"_tag":"NotApplicable",…}}`, then `{"ok":false,"error":{"code":"UndeclaredMeasureForRepo",…}}`, then `{"ok":true,"reading":{"_tag":"Value","amount":0,…}}`.
- **Stories 48, 49 and 51, and multi-error.** Run `$V drive scenarios/config/0{1,2,4,5}-*.scenario.json`. Each prints `PASSED … replay ok`. The `extension-observed` facts carry `guild.resolved-project`, `guild.resolved-repo` or `guild.config-errors`.
- **Team pack.** Run `$V gen` with no argument, which uses `testConfigInput()`, or with a team file. Then run `$V drive .telar/verify/scenarios/config/config-team-config-pack.scenario.json`. It shows one `extension-observed` fact for admission and one for each project and repo pair, each with `"guild.config-errors":[]`.
- **Invalid team configuration.** Run `$V gen <file with an unknown top-level key>`. It prints `admitGuildConfig: 1 error(s)` with `UnexpectedField`, and the pack's scenario `config/team-config-validation` expects zero errors. Driving it exits 1. That failure is the report to the team, and it is not a bug in guild.

## Gotchas

- Without the plugin, `scenario run` exits 2 (unsupported). `drive` adds the plugin only when a step has `guild.config-check`. A plugin failure shows on stderr in the transcript.
- Replay reads the plugin's recorded output and does not start the plugin. `REPLAY_OK … 0 cases` is normal here, because config scenarios open no cases.
- The committed `06-team-config-pack.scenario.json` has 1 step. The `gen` pack for `testConfigInput()` has 3 steps, because it comes from a different configuration.
- Committed `scenarios/config/*.scenario.json` files reference `"spec": "./spec.json"` relative to their directory, so drive them in place. Generated `configScenarioPack` files embed their spec inline.
