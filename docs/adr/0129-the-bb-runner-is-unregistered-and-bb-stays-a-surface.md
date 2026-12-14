# The bb runner is unregistered and bb stays a surface

2026-12-13 · outcome c-000566 · Amends [ADR 0072](0072-guild-ships-adapters-for-tools-std-does-not-ship.md) · Step 3 of [ADR 0128](0128-the-bb-runner-is-retired-in-steps.md) · Refs [telar#544](https://github.com/aitoroses/telar/issues/544).

[ADR 0072](0072-guild-ships-adapters-for-tools-std-does-not-ship.md) registered `guild/runner/bb/1` as guild's default runner. Since the cutover proof of [telar#656](https://github.com/aitoroses/telar/pull/656), every automated role runs on the `guild/runtime/acp/1` runtime, and the bb runner is a second way to run a seat that nothing needs.

- **The runner is gone.** guild registers no runner of its own: `GUILD_RUNNERS` holds only `telar.std/runner/claude-code/1`. `modules/world/runners/bb.ts`, `bb-show.ts` and `bb-interactions.ts` are deleted, with `BbOptions`, the bb runner's section of `docs/reference/runners.md`, and every process grant that named a `bb` executable, `telar show` or the transcript collector.
- **The default seating seats no automated role.** `DEFAULT_GUILD_SEATING` keeps `user: { manual: true }`, the manual investigation seats and `onStuckRole: "chief-of-staff"`, and names no runner. `telar check` refuses a configuration that leaves a role the work needs without a seat (`UNKNOWN_RUNNER`), so a team seats every role it uses on `guild/runtime/acp/1` profiles, a runner or `manual: true`, and nothing reroutes a role to another.
- **The old id is refused by name.** `"guild/runner/bb/1"` at `seating.runner` or `seating.roles.<role>.runner` fails admission with `RETIRED_RUNNER`, through `admitGuildConfig` and through the host admission, with a fix that names `guild/runtime/acp/1` profiles, `manual: true` and the bb surface.
- **bb stays a surface.** `guild/surface/bb/1` keeps its inbox and attach, unchanged.
- **Old trails replay.** A trail whose seats ran on the bb runner still replays.

## Operator access

2026-12-14. The User prefers the terminal as the primary route. A team can run and resume its seats without bb. The optional bb terminal surface above serves existing terminal users. Native bb access means a thread with history and a composer under [telar ADR 0086](https://github.com/aitoroses/telar/blob/main/docs/adr/0086-attach-opens-the-existing-conversation-in-the-chosen-interface.md). It stays pending until the client and host meet [the conversation contract](https://github.com/aitoroses/telar/blob/main/docs/adr/0087-native-conversation-surface-contract.md).

## Why

The runtime carries the seat's environment (worktree, preface, end), so the runner's only remaining job was driving `bb` threads, which no role uses. A named refusal tells a stale team configuration exactly what to change. A silent default would instead route every unseated role through a runtime the team never configured.

## Consequences

- A team that relied on the default runner must seat each automated role on `guild/runtime/acp/1` profiles, or mark it `manual: true`. This is a breaking release.
- The remaining `runners/bb-*` modules are removed in later parts of [telar#544](https://github.com/aitoroses/telar/issues/544), as [ADR 0128](0128-the-bb-runner-is-retired-in-steps.md) plans.
- [ADR 0072](0072-guild-ships-adapters-for-tools-std-does-not-ship.md) is amended.

## Status

Accepted
