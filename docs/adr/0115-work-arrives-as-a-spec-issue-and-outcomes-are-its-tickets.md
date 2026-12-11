# Work arrives as a spec issue and outcomes are its tickets

User, 2026-12-11 · supersedes [ADR 0066](0066-decisions-live-in-adrs-and-work-lives-in-issues.md) for where work lives; its rule that an ADR is the single source for each decision stands.

- **A spec issue is the input.** A feature starts as one GitHub issue in the repo it mostly binds, written with the `to-spec` skill: problem, solution, user stories, implementation decisions, testing decisions, out of scope, and the parts with their done-when. The User approves it; then it carries `ready-for-agent`. It is the only GitHub text that describes the work.
- **Outcomes are the tickets.** The chief of staff opens an outcome that cites the issue. The lead shapes it with the `to-tickets` method into vertical slices (expand–contract for a change that fans across the code). Each slice is an outcome: its `doneWhen` is the part's done-when copied from the spec, and its `after` names the outcomes it waits for. No issue is opened per ticket.
- **The done-when is frozen in the outcome.** A change to it reopens the outcome with the reason; the spec issue is not edited to match.
- **PRs cite, they do not close.** A PR writes `Refs #N`, never a closing keyword. The chief of staff closes the spec issue when its last outcome closes (seen in production, or released for a project that is not production-ready), with what shipped, the ADRs it produced and its cost. An abandoned or superseded spec is closed as not planned, with the reason and a link.
- **What lasts goes to an ADR** in the PR that implements it ([ADR 0038](0038-the-architecture-lives-in-the-repos-as-a-glossary-and-adrs.md)).
- **No machine in GitHub text.** Issues, PRs, comments and commits name no machine, as repo files already do ([ADR 0002](0002-the-way-of-working-a-teams-configuration-and-the-trail-are-three-layers.md)): say the installation or the host.

## Why

Work lived in three places at once: a map issue, story issues and the trail's cases. Only the cases carried what was verified (done-when, readings, cost). When an installation's trail was reset, nine story issues and four PRs were left with no owner and nobody noticed, and the repos' truth lists still pointed at an issue number that is a release PR. The `to-tickets` fields map onto the outcome's own (`doneWhen`, `after`), so one home for work costs nothing.

## Consequences

- Open GitHub issues are specs (or bugs from outside); work state is read with `telar cases` and `telar status`, never from issues.
- `docs/agents/` tells the `to-spec` and `to-tickets` skills where to publish.
- telar's [ADR 0039](https://github.com/aitoroses/telar/blob/main/docs/adr/0039-decisions-live-in-adrs-and-work-lives-in-issues.md) is superseded the same way.

## Status

Accepted
