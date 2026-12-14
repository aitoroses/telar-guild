# Keep one owner across reviewable changes

2026-12-14 · User decision. Amends [0051](0051-a-change-above-1000-lines-is-judged-for-a-split.md), [0080](0080-pr-size-counts-production-lines.md) and [0110](0110-pr-size-is-observed-on-the-real-production-diff-before-reading.md).

## Decision

A plan describes work within an outcome. Its steps can ship as stacked pull requests under one builder. The lead may split a root at design acceptance when the parts have independently verifiable results. Record why the parts need separate owners or delivery, and name real dependencies. A part cannot split again.

Estimates guide planning. The actual production diff is advisory evidence during review. A reviewer can request changes for a specific defect or explain what cannot be verified and why. A count alone never forces a split, a refusal or a new turn. Repository checks still apply.

## Why

The old cap prevented large changes from consuming review time, but forced a handoff even when every step shared one invariant. Focused pull requests let a reader inspect each change while one builder owns the whole result. Reviewers still check the combined behavior.

## Transition

Keep the recorded estimates and counts. Keep [the release exception](0127-an-outcome-that-ships-no-code-closes-without-a-release.md) conditional on the independent zero-production check. Previously opened parts retain their identity and dependencies. Cases in retired states finish that step on their recorded version before moving to a compatible state.

## Status

Accepted
