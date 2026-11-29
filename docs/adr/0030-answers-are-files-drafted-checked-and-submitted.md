# Answers are files, drafted, checked and submitted

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 62.

On 2026-11-27 the User (Aitor) chose that answers are files:

1. `telar draft <debt>` writes the answer's file;
2. its author edits it;
3. `telar check <file>` reports errors field by field, each with its fix;
4. `telar answer <file>` submits it, and the boundary validates it again.

On failure the file stays, and only what failed is fixed.

In the spec's story 41 this is how an agent answers, fixing only what failed instead of rewriting. In the desk, panel forms are generated from the same answer schema ([ADR 0025](0025-panels-describe-and-clients-render.md)). The instructions for the file come from the answer's schema ([ADR 0003](0003-each-message-kind-is-a-schema-and-a-logic-less-template.md)).

## Status

Accepted
