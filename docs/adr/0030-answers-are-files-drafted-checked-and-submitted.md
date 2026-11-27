# Answers are files, drafted, checked and submitted

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 62.

On 2026-11-27 the User (Aitor) chose that an agent answers a debt through a file, over writing the answer inline in one attempt:

1. `telar draft <debt>` writes the answer's file;
2. the agent edits it;
3. `telar check <file>` reports errors field by field, each with its fix;
4. `telar answer <file>` submits it, and the boundary validates it again.

On failure the file stays, and only what failed is fixed.

## Why

An agent that gets one error for a whole answer rewrites all of it, and may break what was already right. Field-by-field errors on a file that persists turn a failed answer into a small edit. The instructions for the file come from the answer's schema ([ADR 0003](0003-each-message-kind-is-a-schema-and-a-logic-less-template.md)).
