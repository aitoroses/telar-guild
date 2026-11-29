# Built-in Brief origin gate runs before the team send hook

2026-11-29 · amends [ADR 0020](0020-what-text-may-leave-is-a-programmable-hook.md); implements [ADR 0029](0029-every-text-a-person-reads-is-a-brief.md) and telar `t6a-send-origin.md` §5.

On 2026-11-29 the maintainer amended [ADR 0020](0020-what-text-may-leave-is-a-programmable-hook.md) so guild enforces one built-in origin gate before running a team's configured send hook: any `Message` addressed to `user` must originate from an approved clarity step (`conversation` + `Step("brief-clear")`).

## Why

[ADR 0020](0020-what-text-may-leave-is-a-programmable-hook.md) left all send rules to a team's configuration hook, with no built-in limits. [ADR 0029](0029-every-text-a-person-reads-is-a-brief.md) requires every text a person reads to be a Brief that cleared its clarity judgment before reaching the User. Without a built-in gate in guild, a direct `message` send to `user` bypasses the clarity judgment even when a team defines no send hook or defines a permissive one.

## Decision

1. **Built-in gate runs first.** Guild evaluates its built-in origin policy before resolving or calling the team's `config.sendHook`. A built-in `Deny` wins unconditionally; a team hook can only tighten it, never bypass it.
2. **Every installation declares `hooks.send`.** `guildInstallation` emits `hooks.send = "guild.send"` unconditionally, so every guild installation runs with the guild plugin at run time even when no team `sendHook` is configured. When the built-in gate allows a send and no team hook is configured, the policy defaults to `Allow`.
3. **Missing origin is denied.** A `Message` to `user` whose `origin` field is absent (for example from an older trail format) is treated as unknown and denied.

## Consequences

- Team-specific data policies still live exclusively in `config.sendHook`, unchanged from [ADR 0020](0020-what-text-may-leave-is-a-programmable-hook.md).
- Any future guild step that emits a message to `user` must be added to the policy's approved step list, checked by the compiled-spec parity test in `modules/protocols/tests/guild-spec.test.ts`.

## Status

Superseded

## Superseded

Successor: [ADR 0058](0058-the-team-send-hook-owns-send-policy.md).

The successor restores [ADR 0020](0020-what-text-may-leave-is-a-programmable-hook.md).
