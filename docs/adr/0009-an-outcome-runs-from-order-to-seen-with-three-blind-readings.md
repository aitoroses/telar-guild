# An outcome runs from order to seen, with three blind readings

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 19, 20 and 46.

On 2026-11-27 the User (Aitor) chose this flow for the `outcome` protocol:

ordered → designing → shaped → (go) → building, with the proof written beside it from the order → result → three blind readings in parallel → one answer from the lead → merging → released → seen → closing → closed, plus one thing to prune.

- The three readings are the architect on shape, the verifier running the proof, and the reviewer trying to break it. Whoever builds never judges their own work, and the verifier writes the proof from the order, not from the code.
- The lead gives "go" unless the action's class needs the User.
- Closing is a small health round: nothing measured may get worse ([ADR 0012](0012-each-repo-keeps-its-ideal-and-nothing-measured-may-get-worse.md)).
- **Bound:** at most two reopen rounds. A third goes to a conversation with the chief of staff, so loops end (decision 20).
- **Pruning is in the flow** (decision 46). Each outcome's design states what it removes or simplifies. The order template asks for subtraction with the same weight as tests. The reviewer checks that every test is justified. Close prunes one thing.

## Why pruning is part of every outcome

In operator, pruning fell from 0.22 to 0.09 deleted lines per added line, and tests grew faster than product code. Asking for subtraction in every order puts it in the work.

## Size

Decision 22's note left the size of a change (Q20) open until judgment and Jev were modeled. It was decided later: a change above 1,000 changed lines triggers a judgment on whether to split it ([ADR 0051](0051-a-change-above-1000-lines-is-judged-for-a-split.md)).

The merge and seen steps have their own ADRs: [0010](0010-a-merge-needs-green-ci-and-three-readings-on-the-same-head.md) and [0011](0011-seen-in-production-is-a-production-check-or-a-judgment-with-evidence.md).
