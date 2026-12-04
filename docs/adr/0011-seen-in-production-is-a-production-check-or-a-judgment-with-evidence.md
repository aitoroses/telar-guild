# Seen in production is a production check or a judgment with evidence

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 22.

On 2026-11-27 the User chose that "released" and "seen in production" are different states of an outcome, and that the need between them is met in one of two ways:

- the project's **production check**: a version or health endpoint, or a log query; or
- an agent's judgment that ran the check and brings back evidence.

A project with neither is not production-ready. Its outcomes end at released, with an explicit decision that says so. When the check or the judgment holds, "arrived" is a fact of the trail.

For a project with several repos, one live production check is enough ([ADR 0043](0043-a-project-is-production-ready-when-one-of-its-repos-has-a-production-check.md)).

## Status

Amended

## Amended

Successor: [ADR 0079](0079-an-outcome-on-a-repo-with-no-measure-closes-by-itself-at-released.md).

The successor closes an outcome at released without an explicit decision when its repo declares no `measureCommand` and the outcome has no seen check.
