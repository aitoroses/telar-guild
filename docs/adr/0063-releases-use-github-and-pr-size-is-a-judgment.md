# Releases use GitHub and PR size is a judgment

User, 2026-11-29 · C8.

Publish packages through GitHub Releases. Keep `npm` out of the release path.

Treat 1,000 changed lines as a soft limit. Above it, judge whether the change can be reviewed as one or should be split, as in [ADR 0051](0051-a-change-above-1000-lines-is-judged-for-a-split.md).

## Status

Amended

## Amended

Successor: [ADR 0080](0080-pr-size-counts-production-lines.md).

The successor counts only production lines against the soft limit.
