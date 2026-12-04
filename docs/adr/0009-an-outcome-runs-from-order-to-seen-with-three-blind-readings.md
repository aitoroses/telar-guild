# An outcome runs from order to seen, with three blind readings

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 19, 20 and 46.

On 2026-11-27 the User chose this flow for the `outcome` protocol:

ordered → designing → shaped → (go) → building, with the proof written beside it from the order → result → required blind readings in parallel → one answer from the lead → merging → released → seen → closing → closed, plus one thing to prune.

- The three readings are the architect on shape, the verifier running the proof, and the reviewer trying to break it. Whoever builds never judges their own work, and the verifier writes the proof from the order, not from the code.
- The lead gives "go" unless the action's class needs the User.
- Closing is a small health round: nothing measured may get worse ([ADR 0012](0012-each-repo-keeps-its-ideal-and-nothing-measured-may-get-worse.md)).
- **Bound:** at most two reopen rounds. A third goes to a conversation with the chief of staff, so loops end (decision 20).
  - 2026-11-29 (D20, C3, [ADR 0059](0059-architect-design-review-resumes-after-p4.md)): Each reading loop has its own bound: design reopens and result reopens, at most two each.
- **Pruning is in the flow** (decision 46). Each outcome's design states what it removes or simplifies. The order template asks for subtraction with the same weight as tests. The reviewer checks that every test is justified. Close prunes one thing.

## Why pruning is part of every outcome

In operator, pruning fell from 0.22 to 0.09 deleted lines per added line, and tests grew faster than product code. Asking for subtraction in every order puts it in the work.

## Size

Use the size judgment in [ADR 0063](0063-releases-use-github-and-pr-size-is-a-judgment.md).

The merge and seen steps have their own ADRs: [0010](0010-a-merge-needs-green-ci-and-three-readings-on-the-same-head.md) and [0011](0011-seen-in-production-is-a-production-check-or-a-judgment-with-evidence.md).

## Readings sized to the change

2026-11-28 · lessons from building Milestone A: [telar#22](https://github.com/aitoroses/telar/pull/22).

On 2026-11-28 the maintainer, on the User's order to learn from the build, chose that a change which adds or changes no boundary, state or contract gets one reading, the reviewer's. A change that adds or changes any of them gets the three. The design declares whether any of the three changes and explains the scope in its summary and plan. The architect checks the declaration during the [design reading](0059-architect-design-review-resumes-after-p4.md) and reopens the design if the declaration is wrong. The accepted declaration determines the result readings. The verifier still writes the proof from the order. A 28-line CLI flag ([telar#22](https://github.com/aitoroses/telar/pull/22)) would otherwise take the same three readings as a 10,000-line engine. The reviewer is the one kept because its reading broke acceptance criteria that the proof passed.

## Findings carry a reproduction

2026-11-28 · lessons from building Milestone A: [telar#19](https://github.com/aitoroses/telar/pull/19).

On 2026-11-28 the maintainer chose that each finding of a reading carries a runnable reproduction, stored with the outcome. The next round reruns every stored reproduction first, and each reading then reads only what changed since the last round. At close, the proof's scenarios join the repo's regression set. On the last round of the first engine slice, three short readings of the change alone found two regressions ([telar#19](https://github.com/aitoroses/telar/pull/19)).

## Status

Amended

## Amended

Successor: [ADR 0077](0077-the-architect-designs-the-lead-says-go-and-one-reviewer-reads.md).

The successor makes one reviewer reading the default and the proof and three readings opt-in.

Successor: [ADR 0081](0081-the-verifier-proves-on-the-outcome-before-the-build.md).

The successor moves the proof onto the outcome, written while it is proving, before the build.
