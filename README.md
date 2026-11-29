# telar-guild

A way of working for teams of people and agents that design, build and ship software, written as an installation of [telar](https://github.com/aitoroses/telar). It encodes how the work is done and names no one. Each team brings its own configuration (`telar-guild-config`).

This repository is being rebuilt from its spec: [Spec: guild, redesigned as operator's successor](https://github.com/aitoroses/telar-guild/issues/1). The earlier discovery work is tagged `v0-discovery`.

## Stand-in host for P4, replaced by telar host ([telar#126](https://github.com/aitoroses/telar/issues/126))

1. In a fresh guild worktree, run `pnpm install --frozen-lockfile` from the worktree root.
2. Open an order with `node scripts/pilot-host.ts order <order.json>`.
3. Advance the run with `node scripts/pilot-host.ts tick`.
