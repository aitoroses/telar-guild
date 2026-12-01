# Every guarantee states its threat model

2026-11-28 · lessons from building Milestone A: [telar-guild#26](https://github.com/aitoroses/telar-guild/pull/26), [telar-guild#29](https://github.com/aitoroses/telar-guild/pull/29).

On 2026-11-28 the maintainer, on the User's order to learn from the build, chose that each guarantee guild makes with a type, a lint or a seam check states its threat model: what it protects against. guild's type and lint guarantees protect against honest mistakes in guild and team code. Code written on purpose to get around a check is out of scope. Readers get the threat model in their brief, and a finding outside it is a note, not a block.

## Why

The last correctness round on the configuration slice found three ways to defeat the guarantee that every configuration is admitted through one path ([ADR 0050](0050-a-configuration-is-admitted-through-one-path.md)): proxies, prototype reflection and dynamic imports built from constants. All three were code written to get around the check. Closing them in-process would take an isolation guild does not have there, and each round would find the next way. Without a stated threat model, review rounds do not converge.

## Consequences

- Each design's invariants end with their threat model ([ADR 0047](0047-no-builder-starts-without-a-reviewed-design.md)).
- A guarantee that must hold against tampering, such as a reserved class or the merge gate, is held by the engine or a power, not by a type ([ADR 0054](0054-a-rule-that-matters-is-held-by-a-power.md)).

## Status

Accepted
