# No builder starts without a reviewed design

2026-11-27 · build log, planning decisions.

On 2026-11-27 the User chose that no builder starts from a blank page. The architect designs each slice first, and a reviewer reads the design cold before any builder starts. [ADR 0059](0059-architect-design-review-resumes-after-p4.md) records the P4 exception. The ADRs and the glossary pass a decision-by-decision audit and a cold-reader test before they merge ([ADR 0038](0038-the-architecture-lives-in-the-repos-as-a-glossary-and-adrs.md)).

The maintainer, running the build on the User's handover, then set the bar by which design rounds converge. A finding blocks only if a faithful builder would build something wrong, something that cannot be proved, or something that contradicts a decision. Every other finding becomes a note for the builder in the ticket.

## Why

A builder without a design invents one, and the reviewer then judges the invention. The bar was added after a second design round closed five findings and opened five new ones: a fresh, deeper read with no bar does not converge.

## What the review checks

2026-11-28 · lessons from building Milestone A: [telar#4](https://github.com/aitoroses/telar/pull/4), [telar#6](https://github.com/aitoroses/telar/pull/6), [telar#29](https://github.com/aitoroses/telar/pull/29), [telar#30](https://github.com/aitoroses/telar/pull/30), [telar#46](https://github.com/aitoroses/telar/pull/46), [telar-guild#44](https://github.com/aitoroses/telar-guild/pull/44).

On 2026-11-28 the maintainer, on the User's order to learn from the build, set what a design must show before a builder starts. Keep the design in the issue or PR. Cite the stories and ADRs it covers. Include the data shapes, module map, PR sizes, first failing tests, exclusions, and binding builder requirements. The review checks:

- **One decode path per boundary.** Each boundary where outside data becomes a type names its one source of truth and its one decode path. The published schema checks or generates the types, or the types generate the schema, and never both by hand. In the first engine slice, a JSON Schema validator and a hand-written decoder were both written and drifted apart ([telar#4](https://github.com/aitoroses/telar/pull/4)).
- **Each claimed invariant is visible in the type sketch.** Non-empty text, a check id the spec declares, or an integer from one conversion is a type the builder makes unrepresentable when broken, not a validation repeated in places. Most bugs the readings found in the first engine slice were classes a type could have ruled out ([telar#29](https://github.com/aitoroses/telar/pull/29), [telar#30](https://github.com/aitoroses/telar/pull/30), [telar#46](https://github.com/aitoroses/telar/pull/46)).
- **Every planned PR builds and proves alone** on what the earlier PRs provide, and every cross-repo contract has one owner. The first review of the Milestone B designs found plans whose first PR could not compile alone, and contracts with two owners ([telar-guild#44](https://github.com/aitoroses/telar-guild/pull/44)).

## Findings feed the design

A reviewer names which of its findings a type could have prevented, and the design takes the answer. A defect class found twice gets one type that all code must use, enforced by a lint or a seam check rather than another sentence.

## Convergence after two rounds

After two review rounds, a finding that remains and is local to one ticket becomes a binding builder requirement, with a test named for it in the design. Only a finding that crosses tickets or changes a contract still holds the builder. The Milestone B design review went from 12 to 7 to 3 blocking findings, and the last three were details of a type sketch, closed as compile-fail tests ([telar-guild#44](https://github.com/aitoroses/telar-guild/pull/44)).

## Status

Amended

## Amended

Successor: [ADR 0059](0059-architect-design-review-resumes-after-p4.md).
Successor: [ADR 0077](0077-the-architect-designs-the-lead-says-go-and-one-reviewer-reads.md).

The successor records the P4 exception and the architect review required afterwards.

ADR 0077 has the architect write the design and the lead read it before the go.
