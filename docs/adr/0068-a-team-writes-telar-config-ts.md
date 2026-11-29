# A team writes `telar.config.ts`

User, 2026-11-29 · ADR 0037 amendment (`api-design.md` v2).

Guild follows [telar ADR 0042](https://github.com/aitoroses/telar/blob/main/docs/adr/0042-a-team-writes-telar-config-ts-and-telar-locks-and-homes-the-installation.md) and [telar ADR 0043](https://github.com/aitoroses/telar/blob/main/docs/adr/0043-the-cli-has-one-verb-per-act-and-takes-its-context-from-the-configuration.md), and amends [ADR 0064](0064-guild-declares-a-specification-for-telar.md).

A team writes only `telar.config.ts`, which imports guild from its GitHub Release. telar locks it and runs it ([telar ADR 0042](https://github.com/aitoroses/telar/blob/main/docs/adr/0042-a-team-writes-telar-config-ts-and-telar-locks-and-homes-the-installation.md)). The team's commands are telar's ([telar ADR 0043](https://github.com/aitoroses/telar/blob/main/docs/adr/0043-the-cli-has-one-verb-per-act-and-takes-its-context-from-the-configuration.md)).

## Status

Accepted
