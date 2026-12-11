# A seat sees its case, its parents and its children

2026-11-27 · the User's design record, decision 53; the User's design record.

On 2026-11-27 the User chose that what a seat sees is declared by its role in the protocol, and set by the installation, not the core ([telar ADR 0014](https://github.com/aitoroses/telar/blob/main/docs/adr/0014-a-seats-view-is-declared-by-the-installation.md)). guild's defaults:

- by default, a seat sees its case, its parents and its children;
- readings are blind: their own case and its parent;
- the User and the maintainer see everything.

Panels run with the seat's view ([ADR 0025](0025-panels-describe-and-clients-render.md)), so what a client shows never exceeds what its seat may see.

## Status

Accepted
