# An outcome on a repo with no measure closes by itself at released

2026-12-04 · User decision (2026-12-04, the approved First-Pass Quality and Low-Cost Wave). Amends [ADR 0011](0011-seen-in-production-is-a-production-check-or-a-judgment-with-evidence.md).

On 2026-12-04 the User approved the First-Pass Quality and Low-Cost Wave, which asks that an outcome on a repo with nothing to observe or measure closes by itself once released. This amends one clause of [ADR 0011](0011-seen-in-production-is-a-production-check-or-a-judgment-with-evidence.md), which ends every outcome of a project that is not production-ready at released with an explicit decision:

- **No measure, no decision.** When the outcome has no seen check (`seenBy` is `"none"`) and its repo declares no `measureCommand`, the `auto-close-released` step moves the outcome from released to closed once all its children have ended. It records a fixed `endAtReleasedReason` and `prune: "none"`. The lead answers neither `EndAtReleased` nor `Close`.
- **A measure keeps the decision.** When the repo declares a `measureCommand`, the lead still answers `EndAtReleased`, and `Close` still waits for the check that no measure regressed.
- **One way per repo.** `auto-close-released` exists only when the installation has a repo without a `measureCommand`, and `end-at-released` refuses those repos, so each outcome has exactly one way to end at released.

## Why

On a repo with no production check and no measure, the explicit decision carried no evidence: the lead's `EndAtReleased` and `Close` restated that nothing could be observed, and cost two turns on every outcome. The trail already records the merge, the absent check and the ended children, so the step itself is the record.

## Consequences

- An outcome that removed code on such a repo records what it removed in its `removes` and `subtraction` fields at order time, not in `prune` at close.
- A team that wants the explicit decision back on a repo declares a `measureCommand` for it.

## Status

Amended

## Amended

Successor: [ADR 0111](0111-an-outcome-waits-for-a-published-release-containing-its-merge-commit.md)

Auto-close at `released` now runs only after `release-waiting` passes `release.published` (or skips it for non-GitHub repos, repos setting `releases: false`, or `AlreadyMet` results).
