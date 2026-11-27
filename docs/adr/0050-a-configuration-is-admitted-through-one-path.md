# A configuration is admitted through one path

2026-11-27 · build log, design decisions for the configuration; [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 41 and 44.

On 2026-11-27 the maintainer, running the build on the User's (Aitor) handover, chose one public entry point, `admitGuildConfig(raw)`, through which every raw configuration is admitted. The scenario for story 49 and a team's CI call the same path.

- Each project in a raw configuration may be a draft: its kinds plus overrides. Each draft is composed once ([ADR 0044](0044-composed-project-kinds-merge-their-lists-and-a-projects-own-list-replaces.md)).
- The presets' repo defaults (recipes, CI, production check, measures) are projected onto each resolved repo. A field set on the repo replaces the preset's default.
- Each resolved repo names its ideal explicitly (`idealPath`).
- Validation runs in two stages of partial admission. The first decodes each section on its own and collects every schema error with its path, without stopping at the first. The second checks across sections: areas exist, providers have accounts, and a production-ready project has a repo with a production check ([ADR 0043](0043-a-project-is-production-ready-when-one-of-its-repos-has-a-production-check.md)).

A raw configuration with three errors then reports all three, and the composition a team runs is the composition its CI checks.
