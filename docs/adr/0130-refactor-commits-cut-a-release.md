# Refactor commits cut a release

2026-12-13 · outcome c-000618 · Amends [ADR 0076](0076-guild-owns-bb-its-roles-and-the-worktrees-and-the-home-repo-is-personal.md) §7 · Keeps [ADR 0127](0127-an-outcome-that-ships-no-code-closes-without-a-release.md) · Refs [telar#544](https://github.com/aitoroses/telar/issues/544).

release-please proposes a release PR only when the release notes for the commits since the last release are not empty, and a non-breaking commit enters the notes only when its changelog section is not hidden. guild's `release-please-config.json` set no `changelog-sections`, so release-please's defaults applied, and they hide `refactor`. A merged refactor outcome therefore waited in `release-waiting` ([ADR 0111](0111-an-outcome-waits-for-a-published-release-containing-its-merge-commit.md)) until an unrelated `feat` or `fix` commit cut a release.

- **Releasable types are `feat`, `fix`, `perf`, `revert` and `refactor`.** `release-please-config.json` lists `changelog-sections` explicitly: release-please's eleven defaults, in their order, with `refactor` visible under **Refactoring**. A custom list replaces the defaults wholesale, so every section is listed.
- **A non-breaking refactor bumps the patch, like a fix.** A breaking refactor bumps the minor on 0.x through `bump-minor-pre-major`, like any breaking commit.
- **Non-breaking `chore`, `docs`, `style`, `test`, `build` and `ci` commits never cut a release.** They stay hidden, so the docs-only path of [ADR 0127](0127-an-outcome-that-ships-no-code-closes-without-a-release.md) is unchanged.
- **A breaking commit of any type cuts a release, as before.** release-please keeps a breaking commit in the notes even when its section is hidden, so a breaking `docs` or `chore` commit still proposes a release and bumps the minor on 0.x.

## Why

The changelog section is release-please's own switch for which commits are user facing. Listing the sections changes one configuration key, adds no plugin and no `release-as` override, and keeps every other type as it was.

`tests/release-please-config.test.ts` proves the rule with release-please itself, not a copy of it ([ADR 0041](0041-guild-calls-the-pinned-telar-binary-and-never-re-implements-a-check.md)). It reads the repository's config through `Manifest.fromManifest` and builds the release PRs with `buildPullRequests`, over a stub GitHub that serves the config files, the last release and one commit, with no network. The `release-please` devDependency is pinned exactly to 17.6.0, the version `googleapis/release-please-action` locks at the commit telar's shared `release-pr.yml` pins (45996ed, v5.0.0). Whoever moves that action moves the devDependency with it, so the test runs the release-please the workflow runs.

## Consequences

- A merged non-breaking refactor outcome reaches `released` through the next patch release PR, with no unrelated commit.
- The changelog of a release now lists refactors under **Refactoring**.
- [ADR 0076](0076-guild-owns-bb-its-roles-and-the-worktrees-and-the-home-repo-is-personal.md) §7 is amended.

## Status

Accepted
