# Configuration and seating

A team turns guild's rules into a live installation by writing `telar.config.ts` and passing a [`GuildHostConfigInput`](../reference/exports.md#guildhostconfiginput) to [`guild.config`](../reference/exports.md#guild). Every option is admitted before the host runs.

## Project kinds and specificity

Repeating recipes, CI checks, and [production checks](work-and-roles.md#released-seen-and-production-checks) for every [project](why-guild.md#areas-projects-and-repos) creates drift across repositories. Settings also vary by scope: one repo may need a different spend cap or reopen bound than the rest of the area.

A **project kind** is a composable preset for projects. guild ships five built-in kinds: `service`, `library`, `cli`, `docs`, and `monorepo`. Entries in `projects[].kinds` compose left to right before explicit project or repo fields override them. A project's `protocols` list governs **triage**: choosing which permitted protocol a piece of work follows.

Scoped settings (`maxReopenRounds`, `readers`, `maxExchangesPerConversation`, `allowNoRegressionOverride`, `spendCapUsd`) resolve by **specificity**, from narrowest to broadest:

1. `projects[].repos[].overrides`
2. `projects[].overrides`
3. `areas[].overrides`
4. `defaults` (and guild's built-in defaults)

See [Team configuration](../reference/config.md#built-in-project-kinds) for every kind's defaults and every scoped setting.

## Openings

Scripted demos and automated benchmarks need a repeatable way to start cases on first run without duplicating them on later host passes.

An **opening** is an entry in `initialCases`: either a [conversation](work-and-roles.md#conversations-and-topics) `{ area, title, question }` or an [outcome](work-and-roles.md#outcomes-and-orders) `{ project, title, doneWhen, subtraction }`. [`guild.config`](../reference/exports.md#guild) translates each opening into an [`OpeningInput`](../reference/exports.md#openinginput) alongside one area case per declared area. Admission refuses any opening that names an undeclared area or project, and `telar host` opens each entry once, keyed by its content. Daily teams omit `initialCases` and talk directly to `chief-of-staff`.

## Seating and runners

Binding a role's model or runner directly inside protocol rules would force protocol changes whenever a team switches tools or models.

**Seating** (`seating` of type [`Seating`](../reference/exports.md#seating)) configures which runner and options sit in each [role](work-and-roles.md#roles), kept apart from protocol rules. Each role entry ([`RoleSeating`](../reference/exports.md#roleseating)) sets `manual: true` for human-driven seats or selects a [`GuildRunnerChoice`](../reference/exports.md#guildrunnerchoice):

- `guild/runner/bb/1` (default), configured with [`BbOptions`](../reference/exports.md#bboptions) to drive `bb` threads.
- `telar.std/runner/claude-code/1` for direct Claude Code seats.

The `retro` and `gardener` seats require manual operation. Guild refuses runner overrides because the runner cannot isolate an experiment from host credentials and the original checkout.

<details>
<summary>Seating versus the priority role</summary>

Seating declares which model and effort belong in a role. It is not an account lease. While running, the machine's **priority role** leases accounts to seats, moves a seat when quota runs out, and arbitrates competing requests.

</details>

See [Guild seat runners](../reference/runners.md) for every [`BbOptions`](../reference/exports.md#bboptions) field and derived grant.

Default guild seating also declares `onStuckRole: "chief-of-staff"`, so when a case exceeds telar's stuck-nudge threshold the host notifies the chief of staff instead of leaving the stalled case silent.

## Concurrency slots

Running too many builds at once saturates machine resources and multiplies merge conflicts. Set optional `slots.build` (a positive integer) in [`GuildHostConfigInput`](../reference/exports.md#guildhostconfiginput) to cap how many outcomes concurrently occupy `proving`, `building`, or `consulting`. Excess outcomes wait in `going` in FIFO order, and reopened outcomes wait in `reopening` and enter the next free slot ahead of new work. Omitting `slots.build` leaves concurrent builds unlimited. See [`slots.build`](../reference/config.md#top-level-settings).

## Account pools and routing rules

Teams with multiple model accounts need hard area boundaries and automatic failover when an account hits a rate limit.

- An **account pool** (`accounts[]`) declares each account's `id`, `provider`, utilization `cap`, optional `defaultModel`, `defaultEffort`, `providerOptions`, `allowedAreas`, `enabled` flag, and `cacheTtlMs`.
- A seat keeps one thread. An account's `cacheTtlMs` is how long its provider keeps a prompt cache. When a routed seat's last turn ended at least that long ago and the provider supports compaction, the runner compacts the seat's thread before the wake, because resuming the full context would pay for all of it again. If a provider reports that it does not support compaction or refuses compaction, the runner falls back to a plain wake on the same thread and skips compaction for that seat until it moves to another provider. An account without `cacheTtlMs` never compacts a seat for being idle. A model or effort change updates the thread in place. Only an account change moves the seat to a new thread with the same title, and `telar status` counts those moves. The runner never stops a seat's thread for being idle, so work the seat started in the background keeps running.
- The first prompt after a compaction or a move names every finding still pending on the seat's debts, so the seat acts on them without the context that held them.
- A wake marked `continuing` keeps its context even past `cacheTtlMs`. telar marks a wake `continuing` when the seat ended its last turn still owing, so a seat that owes work keeps its thread and any background work it started.
- A **routing rule** (`routing[]`) pairs a `match` scope (`area`, `project`, `topicKind`, `role`) with a `prefer` target and an ordered `fallback` chain. Rules resolve deterministically by specificity (`project` > `area` > `topicKind` > `role`). An optional `maxEstimatedLines` bound in `match` routes a seat by the size of its case's design, so small builds can run on a cheaper model; see [`routing[].match.maxEstimatedLines`](../reference/config.md#routing). Admission refuses routes that point an area or project at an account outside its `allowedAreas`.

## Federation

Product installations stay isolated by default (`federation: false`). Setting `federation: true` in [`GuildHostConfigInput`](../reference/exports.md#guildhostconfiginput) opts a hub installation into cross-instance oversight: it grants read-only `instances: ["*"]` on `telar.std`, wires `telar.std/observe/instance-case/1`, and enables `Delegate` (`delegation` child cases) on [conversations](work-and-roles.md#conversations-and-topics). See [Team configuration](../reference/config.md#top-level-settings) for field details.

## Workspaces and caches

Running several project seats in one checkout corrupts branches and build artifacts. Rebuilding large dependency trees from scratch on every seat worktree wastes time.

Each project seat runs inside its own **workspace**: an isolated git worktree prepared by guild with `telar/std` `gitWorkspace` under a telar-granted root and deleted when the seat ends.

To share build caches across worktrees without dirtying git status, configure `workspaceCacheFiles` with [`WorkspaceCacheFile`](../reference/exports.md#workspacecachefile) entries. guild writes each file under `roots/workspaces/<path>` and expands `{{cache}}` to `<roots/cache>/<repo.id>`:

<!-- x-release-please-start-version -->

```ts
import { guild } from "github:aitoroses/telar-guild@v0.57.10";

export default guild.config({
  name: "acme",
  defaults: { readers: "reviewer", maxReopenRounds: 1 },
  accounts: [
    {
      id: "primary",
      provider: "anthropic",
      cap: 0.8,
      allowedAreas: ["acme"],
      cacheTtlMs: 3_600_000,
    },
    { id: "backup", provider: "anthropic", cap: 0.8, allowedAreas: ["acme"] },
  ],
  routing: [
    {
      match: { area: "acme", role: "builder" },
      prefer: { account: "primary", model: "claude-opus-4-6", effort: "high" },
      fallback: [{ account: "backup", model: "claude-sonnet-4-6", effort: "medium" }],
    },
  ],
  projects: [
    {
      id: "engine",
      kinds: ["cli"],
      repos: [
        {
          id: "engine",
          remote: "https://github.com/acme/engine.git",
          defaultBranch: "main",
          idealPath: "docs/ideal.md",
          workspaceCacheFiles: [
            {
              path: ".tool-cache.json",
              content: '{"dir":"{{cache}}/tool"}\n',
            },
          ],
        },
      ],
      doneWhen: "All checks pass in CI",
      productionReady: false,
    },
  ],
  seating: {
    runner: "guild/runner/bb/1",
    roles: {
      user: { manual: true },
    },
  },
});
```

<!-- x-release-please-end -->

Configuration and seating put a team into motion. Next, [Measures and health](measures-and-health.md) explains how guild measures every run from the trail and keeps repositories healthy.
