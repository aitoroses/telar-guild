# A team writes `telar.config.ts`

User, 2026-11-29 · telar ADR 0042 and 0043.

Guild follows [telar ADR 0042](https://github.com/aitoroses/telar/blob/24326552bc262905d6ec4a58de57161ea447741c/docs/adr/0042-a-team-writes-telar-config-ts-and-telar-locks-and-homes-the-installation.md) and [telar ADR 0043](https://github.com/aitoroses/telar/blob/24326552bc262905d6ec4a58de57161ea447741c/docs/adr/0043-the-cli-has-one-verb-per-act-and-takes-its-context-from-the-configuration.md), and amends [ADR 0064](0064-guild-declares-a-specification-for-telar.md).

A team writes only `telar.config.ts`, which imports guild from its GitHub Release. telar locks it and runs it ([telar ADR 0042](https://github.com/aitoroses/telar/blob/24326552bc262905d6ec4a58de57161ea447741c/docs/adr/0042-a-team-writes-telar-config-ts-and-telar-locks-and-homes-the-installation.md)). The team's commands are telar's ([telar ADR 0043](https://github.com/aitoroses/telar/blob/24326552bc262905d6ec4a58de57161ea447741c/docs/adr/0043-the-cli-has-one-verb-per-act-and-takes-its-context-from-the-configuration.md)).

## Status

Accepted
