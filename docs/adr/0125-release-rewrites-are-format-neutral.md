# Release rewrites are format-neutral

2026-12-13 · outcome c-000523; [telar#544](https://github.com/aitoroses/telar/issues/544). Builds on [ADR 0099](0099-guild-releases-through-telars-shared-release-workflow.md).

The release job runs release-please and merges the release PR in one run of telar's shared `release-pr.yml`, with no step between them that guild owns. release-please's generic updater (release-please 17.6.0, pinned by the shared workflow's release-please-action v5.0.0) replaces the first version on each marked line: a line marked `x-release-please-version`, and each line inside an `x-release-please-start-version` block, its `x-release-please-end` line included. When a version changes length, an embedded TypeScript line can cross oxfmt's 100-column width. The 0.58.0 release brought the `Seating` import in `docs/reference/exports.md` to exactly 100 columns joined, so main failed `just fmt-check`, and so did every pin PR branched from it. A person had to fix the formatting by hand after the release.

- **Every file release-please rewrites stays formatted at every version length.** Each `extra-files` entry in `release-please-config.json` is written so that rewriting its versions changes no line break, wrap or padding.
- **`check-docs` holds the rule as check `release-format`.** It rewrites each extra-file as release-please would, at `v0.0.0` and `v999.999.999`, formats the copies with oxfmt and the repo's `.oxfmtrc.json`, and compares each with the formatted source rewritten the same way. A mismatch is a finding at the first line that differs. Width and table-padding decisions grow with length, so the two probes cover every version length between them. Comparing formatted with formatted leaves an unformatted source to `fmt-check`.
- **Only what release-please does here is emulated,** with the same first-match rule: `generic` files with `start-version`/`end` blocks and the inline `x-release-please-version` marker, and `json` files with a `$.key(.key)*` jsonpath. Any other marker, extra-file type or jsonpath is a finding, so a new use of release-please is checked before it is relied on.
- **A doc that fails the probes is reshaped**, never skipped: split a long import, or move a version out of a padded table cell.

## Why

A format step in the release job would change telar's shared workflow. That workflow is outside guild, every guild release would need the toolchain and a push onto release-please's branch with `GITHUB_TOKEN`, and the `uses:` commit only moves by a manual PR (ADR 0099, amended). A check at PR time fails where the author can still fix the file, instead of on main after a release.

## Consequences

- `CHANGELOG.md` and `.release-please-manifest.json` are not extra-files. Both are oxfmt-ignored and owned by release-please.
- `check-docs` reads `extra-files` through one parser that serves both `examples` and `release-format`.

## Status

Accepted
