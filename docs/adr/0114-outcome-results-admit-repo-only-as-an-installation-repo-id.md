# Outcome results admit repo only as an installation repo id

2026-12-10 · outcome c-001148 (escalation c-001161).

`Built` and `AlreadyMet` answers and all four `repo-head-*` check input schemas accept `repo` only as one of the installation's configured `repos[].id` values, and earlier non-id values are not migrated:

- **Closed `repos[].id` enum on `outcome-build-result` and `repo-head-*` checks.** `OutcomeConfigProjection` projects the installation's sorted unique `repos[].id` values. `outcomeResultAnswer(repoIds)` constrains `Built.repo` and `AlreadyMet.repo`, and `outcomeChecks` constrains `repo` in `repoHead`, `repoHeadRelease`, `repoHeadProdSize`, and `repoHeadCi`, to `t.enum(repoIds)` when the installation declares at least one repository — matching `Order.project` in `modules/protocols/lib/conversation-contracts.ts`. Zero-project configurations declaring no repositories fall back to a non-empty string so they continue to admit and compile cleanly.
- **Refusal at admission with no observer fallback.** Any new `Built` or `AlreadyMet` answer whose `repo` is an `owner/name` string or any value outside `repos[].id` is refused by telar at admission with an error naming the allowed repository ids. The outcome stays in `building`, no `result.prod-size` check opens, and GitHub observers add no second `owner/name` lookup path ([ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)).
- **Earlier values are not migrated.** `outcomeFields.repo` stays optional non-empty text and `guild/upcaster/outcome/1` does not migrate earlier non-id `repo` values on historical or pre-upgrade outcomes. An upcaster is a pure function of case data and trail facts ([ADR 0100](0100-guild-declares-an-upcaster-for-each-data-shape-change.md)) without access to installation configuration, and no open outcome on live trails carries an `owner/name` repo value. Any hypothetical pre-upgrade open outcome still holding a non-id value when entering a `repo-head-*` gate stays pinned rather than silently migrating through process-global configuration.

## Why

Free-text `repo` on `Built` and `AlreadyMet` let a builder submit `owner/name` instead of the configured `repos[].id`. That value passed answer admission and later failed in `result.prod-size` with `INVALID_OBSERVER_PARAMS`. Constraining `repo` to `t.enum(repoIds)` at admission stops invalid values before any gate runs and keeps `repos[].id` as the single repository identifier across answers and checks.

Migrating legacy `owner/name` strings inside `guild/upcaster/outcome/1` would require reading installation configuration outside `(data, facts)`, violating [ADR 0100](0100-guild-declares-an-upcaster-for-each-data-shape-change.md), and could not route unmapped values uniformly across GitHub and non-GitHub installations. Refusing non-id values on new answers while leaving earlier values unmigrated avoids unsound global state and unneeded migration code.

## Consequences

- Builders see the allowed `repos[].id` values in `telar answer` drafts and admission errors; `owner/name` and unknown repo strings are refused before any gate runs.
- All four `repo-head-*` check input schemas reject non-id `repo` values.
- Earlier non-id `repo` values recorded before this change are not migrated by `guild/upcaster/outcome/1`; open outcomes carrying valid `repos[].id` values adopt without pinning.
- Proven by scenarios `guild/story-17-built-with-owner-name-repo-is-refused` and `guild/story-17-already-met-with-owner-name-repo-is-refused`, spec tests in `modules/protocols/tests/guild-spec.test.ts`, and the live host admission gate test in `tests/host.test.ts`.

## Status

Accepted
