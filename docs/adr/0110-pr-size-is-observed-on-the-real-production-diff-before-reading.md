# PR size is observed on the real production diff before reading

2026-12-09 · Amends [ADR 0080](0080-pr-size-counts-production-lines.md).

On 2026-12-09 four oversized PRs (`#479` at 3,691 production lines, `#483` at 3,539, `#484` at 3,684, and `#491` at 4,202) entered reading because `result-sizing` exempted `outcomeTier == "part"` and trusted builder-reported `prodChangedLines`, while `#488` had 112 production lines. Meanwhile, design estimates and `design-size` judgments could pass without anchoring to a real merged PR.

- **One shared production-path classifier.** `modules/world/prod-diff.ts` exports `MAX_PROD_LINES = 1000`, `parseGitattributesGenerated`, `isProductionPath`, and `evaluatePrProdSize`. It excludes `tests`/`test`/`__tests__` directories, `*.test.*`/`*.spec.*`/`*_test.*`/`*-test.*` files, `scenarios/**`, `*.scenario.json`, `docs/**`, `*.md`, lockfiles (`*.lock`, `*-lock.yaml`, `*-lock.yml`, `*-lock.json`, `npm-shrinkwrap.json`, `go.sum`), and unambiguous root `.gitattributes` `linguist-generated`/`linguist-generated=true` exclusions (ASCII patterns without quotes, escapes, character classes, or non-segment `**`, with no wildcard exclusion on non-ASCII paths and no later non-true `linguist-generated` assignment or nested ancestor `.gitattributes` touching `linguist-generated` on the path; anything ambiguous counts as production). `PROD_LINES_COMMAND` adds `':(top,exclude,glob)**/*-test.*'` and `':(top,exclude,glob)**/*-lock.yml'` to stay in lockstep.
- **Observed `result.prod-size` check before reading.** Every `Built` non-`move` outcome—both `root` and `part`—is checked by `result.prod-size` (`guild/observe/github-pr-prod-size/1`) against `min(approvedDesignSize, 1,000)` real production lines before any reading opens. The observer pins the PR's `head.sha`, `base.sha`, and `base.ref` via `GET /commits/{head}/pulls` before and after file collection and returns unobservable if the revision or base changes in flight. Non-GitHub repos enforce `prodChangedLines <= min(approvedDesignSize, 1,000)`. `AlreadyMet` results and `changeKind: "move"` bypass size checking.
- **Refusal into `size-refused` with stacked-parts guidance.** When observed production lines exceed `min(approvedDesignSize, 1,000)`, `result.prod-size` fails with an error naming the PR, production line and file counts, limit, and directing a split into stacked parts (`<= 1,000` production lines each, target 600–800) before reading. The outcome transitions `result-sizing -> size-refused` (lead-owned, zero reading cases opened). From `size-refused`, the lead can split a root outcome with `SplitPart`, reopen the build with `Reopen` (persisting the lead's repair findings in `data.sizeFindings` without touching `priorFindings`, against a dedicated `size-reopens` bound of max 2, spending zero `readingReopens`), or escalate via `LoopEscalation` / `Stop` / `LeadEscalation`.
- **Delete `result-size` judgment.** `result-size` and `result-size-override` are deleted ([ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)); an oversized built PR is refused before reading rather than judged reviewable after the fact.
- **Merged-PR citation in `Design` and `design-size`.** `Design` requires `sizeReference: { pr, prodLines, sameKind }` (stored as an optional field on `outcome` data so live trails stay upcaster-compatible), and `design-size` sets `evidenceRequired: true` with rationale requiring a merged PR of the same kind and its real production lines.
- **Always grant `guild` GitHub API `GET` access.** `roster.grants.guild.network` always attaches the GitHub API `GET` grant with `secrets: ["env:GH_TOKEN", "env:GITHUB_TOKEN"]` on HTTPS or loopback HTTP, even when all roles are manual. The observer tries `env:GH_TOKEN`, falls back to `env:GITHUB_TOKEN` on `SECRET_NOT_FOUND`, and falls back to unauthenticated `GET` for public repos (throwing `GITHUB_AUTH_REQUIRED` on 401/404).

## Why

Checking a builder-reported number only on root outcomes let multi-thousand-line split parts burn full reading and reopen rounds. Observing the real GitHub PR file list against a hard 1,000-line production cap before any reading opens catches overruns immediately with zero reading cost, while grounding `Design` and `design-size` in real merged PRs prevents speculative estimates.

## Consequences

- `size-judging`, `result-size`, and `result-size-override` are removed.
- Any `Built` non-`move` outcome (root or part) over `min(approvedDesignSize, 1,000)` production lines stops in `size-refused` before reading opens.
- `Design` answers without `sizeReference` and `design-size` rulings without evidence are rejected.
- [ADR 0080](0080-pr-size-counts-production-lines.md) is amended.

## Amended

Successor: [ADR 0113](0113-github-observers-use-host-token-and-surface-gate-errors.md)

## Status

Amended
