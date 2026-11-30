# A rule that matters is held by a power

2026-11-28 · lessons from building Milestone A: [telar#19](https://github.com/aitoroses/telar/pull/19), [telar#28](https://github.com/aitoroses/telar/pull/28); [telar ADR 0013](https://github.com/aitoroses/telar/blob/main/docs/adr/0013-plugins-get-the-four-powers-only-through-grants.md).

On 2026-11-28 the maintainer, on the User's order to learn from the build, chose that a rule whose breach costs a round is held by the power that performs the action, not by a sentence in a brief. Three rules move into the git power and its grants:

- **Pushed history is never rewritten.** The git power refuses a non-fast-forward push. A builder force-pushed a PR stack despite a written rule against it.
- **A reading pins its head.** While readings are open on a result, the builder's seat holds no push grant on its branch, and the head moves only after the lead's answer. A builder pushed a new head while readings ran on the old one ([telar#19](https://github.com/aitoroses/telar/pull/19)). The protocol half, each reading copying the head when it opens, is in [T8 design at the time](https://github.com/aitoroses/telar-guild/blob/67e0173/docs/design/t8-the-full-outcome.md#5-invariants-as-types).
- **Merge checks its own gate.** The merge action refuses unless every required check on the head is green and the readings name that head ([ADR 0010](0010-a-merge-needs-green-ci-and-three-readings-on-the-same-head.md)). A PR was merged with one CI job still pending, after the check list was read by eye ([telar#28](https://github.com/aitoroses/telar/pull/28)).

## Why

Each breach was found after its cost was paid, although the rule was written down. A refused call cannot be misread or skipped. The alternative, a reviewer checking the rule after the fact, finds the breach one round late.

## Consequences

- The git power is a world plugin with grants ([ADR 0017](0017-alerts-and-automations-are-reactions.md)), built in T12 with these refusals and their scenarios.
- Briefs stop restating these rules.
- 2026-11-30: no guild grant holds the push rules any more. Since [telar#250](https://github.com/aitoroses/telar/pull/250), std actions take only `roster.grants["telar.std"]`, so the per-seat `builder` push grant was read by nothing, and guild deleted it with `grants.builderPushBranches`. "A reading pins its head" stays in git-push's `openReadingHeads` check, and "merge checks its own gate" stays in github-merge, but no seat holds a push grant, so no step can push. Push policy returns once, in telar N6's gitPush port, as a `telar.std` process grant with `argsPrefix`.

## Status

Accepted
