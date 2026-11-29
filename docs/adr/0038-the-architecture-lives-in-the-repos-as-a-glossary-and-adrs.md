# The architecture lives in the repos, as a glossary and ADRs

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 82.

On 2026-11-27 the User (Aitor) chose to move the architecture and its decisions out of the issue where they were taken and into the repos, in the form of mattpocock/cookout:

- `GLOSSARY.md`: each term with the dated decision that approved it, plus an _Avoid_ line. A term without the User's decision is marked proposed.
- Many small prose ADRs under `docs/adr/`, one decision each, saying what was chosen over what and why. Only decisions that are hard to reverse, would surprise a reader without context, or were a real trade-off get one.
- A short `AGENTS.md` whose rules each link their ADR, with pointers that say when to read.

telar-guild holds guild's decisions, and telar holds the engine's. The spec ([telar-guild#1](https://github.com/aitoroses/telar-guild/issues/1)) points to ADRs, not to the issue. The issue stays as the record of how the decisions were reached.

## Consequences

Before the first build slice, a cold reader with access to the repos alone must answer questions about the decisions correctly.

## Where decisions and work live

User, 2026-11-29 · repository cleanup order.

An ADR in the repo it binds is the single source for each decision. Open work lives in an issue that names its roadmap item. Under `docs/`, ADRs, schemas, and test vectors carry decisions or contracts. Keep designs in their issue or PR and use git history for designs of closed tickets.

## Status

Accepted
