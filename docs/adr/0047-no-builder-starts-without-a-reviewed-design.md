# No builder starts without a reviewed design

2026-11-27 · build log, planning decisions.

On 2026-11-27 the User (Aitor) chose that no builder starts from a blank page. The architect designs each slice first, and a reviewer reads the design cold before any builder starts. The ADRs and the glossary pass a decision-by-decision audit and a cold-reader test before they merge ([ADR 0038](0038-the-architecture-lives-in-the-repos-as-a-glossary-and-adrs.md)).

The maintainer, running the build on the User's handover, then set the bar by which design rounds converge. A finding blocks only if a faithful builder would build something wrong, something that cannot be proved, or something that contradicts a decision. Every other finding becomes a note for the builder in the ticket.

## Why

A builder without a design invents one, and the reviewer then judges the invention. The bar was added after a second design round closed five findings and opened five new ones: a fresh, deeper read with no bar does not converge.
