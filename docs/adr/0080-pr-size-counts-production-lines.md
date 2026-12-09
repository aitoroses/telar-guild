# PR size counts production lines

2026-12-04 · User decision (2026-12-04, the approved First-Pass Quality and Low-Cost Wave). Amends [ADR 0051](0051-a-change-above-1000-lines-is-judged-for-a-split.md) and [ADR 0063](0063-releases-use-github-and-pr-size-is-a-judgment.md).

On 2026-12-04 the User approved the First-Pass Quality and Low-Cost Wave, which asks that a pull request's size count only production code. This amends what [ADR 0051](0051-a-change-above-1000-lines-is-judged-for-a-split.md) and [ADR 0063](0063-releases-use-github-and-pr-size-is-a-judgment.md) count against the 1,000-line soft limit:

- **One command counts.** Production lines are the additions + deletions this command prints, with `<base>` the PR base. Tests, scenarios, docs, Markdown, lockfiles and files a repo marks `linguist-generated` or `linguist-generated=true` in `.gitattributes` do not count. Every pathspec carries `top`, so the count is the same from any directory of the repository.

  ```sh
  git diff --shortstat <base>...HEAD -- ':(top)' ':(top,exclude,attr:linguist-generated)' ':(top,exclude,attr:linguist-generated=true)' ':(top,exclude,glob)**/tests/**' ':(top,exclude,glob)**/test/**' ':(top,exclude,glob)**/__tests__/**' ':(top,exclude,glob)**/*.test.*' ':(top,exclude,glob)**/*.spec.*' ':(top,exclude,glob)**/*_test.*' ':(top,exclude,glob)**/scenarios/**' ':(top,exclude,glob)**/*.scenario.json' ':(top,exclude,glob)docs/**' ':(top,exclude,glob)**/*.md' ':(top,exclude,glob)**/*.lock' ':(top,exclude,glob)**/*-lock.yaml' ':(top,exclude,glob)**/*-lock.json' ':(top,exclude,glob)**/npm-shrinkwrap.json' ':(top,exclude,glob)**/go.sum'
  ```

- **The design and the result use it.** The architect's `estimatedLines` counts production lines. The builder's `Built` answer reports `prodChangedLines` from this command, and `totalChangedLines` and `removedLines` from the same `git diff --shortstat` with no pathspec.
- **One bound.** Design sizing and result sizing both compare against `approvedDesignSize`, 1,000 by default and raised to the estimate when a design above it is judged reviewable as one. `sizeLimit` and `changedLines` are gone.
- **No padding.** Because tests never count, a reviewer may flag a test that guards no behavior as `padding`.

## Why

Tests, scenarios, docs and generated files made a change look larger than the code a reader must review, so well-tested changes opened size judgments and splits that bought nothing. A second bound beside `approvedDesignSize` let a result fail the size check after its design had been judged reviewable at that size.

## Consequences

- Each PR aims at 600-800 production lines, with at most 1,000 lines in any one file.
- `estimate-ratio` reads `prodChangedLines`, and `changedLines` on trails recorded before this decision.
- The `Built` answer also carries `realStartCheck`, the command the builder ran from the real start and what it showed.

## Amended

Successor: [ADR 0110](0110-pr-size-is-observed-on-the-real-production-diff-before-reading.md)

## Status

Amended
