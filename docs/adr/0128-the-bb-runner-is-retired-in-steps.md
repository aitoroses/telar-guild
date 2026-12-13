# The bb runner is retired in steps

2026-12-13 · outcome c-000581 · Amends [ADR 0088](0088-a-seat-rotates-only-when-idle-past-its-cache-lifetime.md), [ADR 0104](0104-a-seat-keeps-one-thread.md) and [ADR 0109](0109-guild-on-the-ideal-experience-escalation-target-build-slot-and-generic-wait.md) · Refs [telar#544](https://github.com/aitoroses/telar/issues/544).

A role seated on `guild/runtime/acp/1` profiles under `machine.roles` ([ADR 0119](0119-named-profiles-for-shared-turns.md)) is routed by `routing[]`, which orders its profiles through `hook:guild.profiles`, and it fails over when the ACP runtime reports `limited` and the seat moves to its next profile. `guild/runner/bb/1` still carried a second copy of that policy: routed wake chose an account from `rules.routing`, hot-switched accounts and providers, updated model and effort in place, compacted idle threads, and moved seats between threads. Two ways to route one seat is a defect ([ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)). Removing the bb runner in one change would exceed the 1,000-line cap on production lines per pull request, so it is retired in steps, each one a pull request that passes `just check` on its own:

1. **Routed wake goes (this step).** `guild/runner/bb/1` no longer reads `rules.routing`. A wake tells the seat's existing thread, or spawns a fresh one from `BbOptions`. Account selection, hot-switch, in-place model and effort updates, idle compaction and account moves are gone, together with the code and tests only they used.
2. **Poll failover goes.** Poll stops recording `failedAccounts` cooldowns. `bb-failover.ts`, `routing/index.ts` and `failoverCooldownMs` are deleted, and a proof of ACP profile failover replaces the bb failover tests.
3. **The runner is unregistered.** `guild/runner/bb/1` leaves guild's runners and seating, and the bb rotation, seat-thread, cursor and CLI modules are deleted after it.

`guild/surface/bb/1` stays: it attaches a terminal to a runtime seat and does not wake a role.

## Consequences

- A team that seats a role on `guild/runner/bb/1` and relies on `routing[]` to pick its account or model gets the `BbOptions` model and effort instead. To route that role, seat it on `guild/runtime/acp/1` profiles. `accounts[]` and `routing[]` are admitted as before.
- `accounts[].cacheTtlMs` is still admitted, but no runner reads it. A later step removes the field.
- The idle-compaction rule of [ADR 0088](0088-a-seat-rotates-only-when-idle-past-its-cache-lifetime.md) and [ADR 0104](0104-a-seat-keeps-one-thread.md) no longer applies, and neither do the in-place update and account move of ADR 0104. A seat keeps one thread, and the first prompt of a fresh thread still names every pending finding. The `ProviderCaps` type of [ADR 0109](0109-guild-on-the-ideal-experience-escalation-target-build-slot-and-generic-wait.md) is deleted with routed wake.
- From step 2, `BbOptions` refuses `failoverCooldownMs`, so a team configuration that still sets it fails admission until the key is removed. A bb seat neither fails over between accounts nor rotates its thread, and the thread-rotation code that routed wake left without a caller goes in step 2 too. ACP profile failover is unchanged.

## Status

Accepted
