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

**Seating** (`seating` of type [`Seating`](../reference/exports.md#seating)) configures what sits in each [role](work-and-roles.md#roles), kept apart from protocol rules. Each role entry ([`RoleSeating`](../reference/exports.md#roleseating)) sets one of:

- `manual: true` for a human-driven seat.
- A `profile`, or an ordered failover list of `profiles`, on the [`guild/runtime/acp/1`](../reference/runners.md#guildruntimeacp1) runtime, with `mode: "turn"`, or `mode: "live"` for a role that talks with people, such as `chief-of-staff`.
- The [`GuildRunnerChoice`](../reference/exports.md#guildrunnerchoice) `telar.std/runner/claude-code/1`, a headless Claude Code seat for a role that does not talk with people.

Guild's default seating seats no automated role, and no other role takes an unseated role's work: `telar check` refuses a configuration that leaves a role the work needs without a seat, with `UNKNOWN_RUNNER`. The bb runner `guild/runner/bb/1` was removed ([ADR 0129](../adr/0129-the-bb-runner-is-unregistered-and-bb-stays-a-surface.md)), and admission refuses a seating that names it with `RETIRED_RUNNER`. bb stays available as the [`guild/surface/bb/1`](../reference/runners.md#guildsurfacebb1) inbox and attach surface.

The `retro` and `gardener` seats require manual operation. Guild refuses a runner or runtime for them because neither can isolate an experiment from host credentials and the original checkout.

<details>
<summary>Seating versus the priority role</summary>

Seating declares which model and effort belong in a role. It is not an account lease. While running, the machine's **priority role** leases accounts to seats, moves a seat when quota runs out, and arbitrates competing requests.

</details>

See [Guild seat runtime and surface](../reference/runners.md) for what the runtime does on each turn and the grants guild derives from seating.

Default guild seating also declares `onStuckRole: "chief-of-staff"`, so when a case exceeds telar's stuck-nudge threshold the host notifies the chief of staff instead of leaving the stalled case silent.

## Concurrency slots

Running too many builds at once saturates machine resources and multiplies merge conflicts. Set optional `slots.build` (a positive integer) in [`GuildHostConfigInput`](../reference/exports.md#guildhostconfiginput) to cap how many outcomes concurrently occupy `proving`, `building`, or `consulting`. Excess outcomes wait in `going` in FIFO order, and reopened outcomes wait in `reopening` and enter the next free slot ahead of new work. Omitting `slots.build` leaves concurrent builds unlimited. See [`slots.build`](../reference/config.md#top-level-settings).

## Account pools and routing rules

Teams with multiple model accounts need hard area boundaries, and a role on ACP profiles needs to fail over to its next profile when an account hits a rate limit.

- An **account pool** (`accounts[]`) declares each account's `id`, `provider`, utilization `cap`, optional `defaultModel`, `defaultEffort`, `providerOptions`, `allowedAreas` and `enabled` flag.
- A **routing rule** (`routing[]`) pairs a `match` scope (`area`, `project`, `topicKind`, `role`) with a `prefer` target and an ordered `fallback` chain. Rules resolve deterministically by specificity (`project` > `area` > `topicKind` > `role`). An optional `maxEstimatedLines` bound in `match` routes a seat by the size of its case's design, so small builds can run on a cheaper model; see [`routing[].match.maxEstimatedLines`](../reference/config.md#routing). Admission refuses routes that point an area or project at an account outside its `allowedAreas`.
- A role seated on `guild/runtime/acp/1` profiles in [`machine.roles`](../reference/config.md#top-level-settings) runs on the profiles its matching rule orders, and admission refuses a rule whose accounts give such a role no compatible model. When the ACP runtime reports a turn `limited`, the seat moves to the role's next profile.

## Federation

Product installations stay isolated by default (`federation: false`). Setting `federation: true` in [`GuildHostConfigInput`](../reference/exports.md#guildhostconfiginput) opts a hub installation into cross-instance oversight: it grants read-only `instances: ["*"]` on `telar.std`, wires `telar.std/observe/instance-case/1`, and enables `Delegate` (`delegation` child cases) on [conversations](work-and-roles.md#conversations-and-topics). See [Team configuration](../reference/config.md#top-level-settings) for field details.

## Workspaces and caches

Running several project seats in one checkout corrupts branches and build artifacts. Rebuilding large dependency trees from scratch on every seat worktree wastes time.

Each project seat runs inside its own **workspace**: an isolated git worktree prepared by guild with `telar/std` `gitWorkspace` under a telar-granted root and deleted when the seat ends.

To share build caches across worktrees without dirtying git status, configure `workspaceCacheFiles` with [`WorkspaceCacheFile`](../reference/exports.md#workspacecachefile) entries. guild writes each file under `roots/workspaces/<path>` and expands `{{cache}}` to `<roots/cache>/<repo.id>`:

<!-- x-release-please-start-version -->

```ts
import { guild } from "github:aitoroses/telar-guild@v0.63.13";

export default guild.config({
  name: "acme",
  defaults: { readers: "reviewer", maxReopenRounds: 1 },
  accounts: [
    {
      id: "primary",
      provider: "anthropic",
      cap: 0.8,
      allowedAreas: ["acme"],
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
    roles: {
      user: { manual: true },
      "chief-of-staff": { manual: true },
      lead: { manual: true },
      architect: { manual: true },
      verifier: { manual: true },
      reviewer: { manual: true },
      builder: {
        mode: "turn",
        profile: {
          runtime: "guild/runtime/acp/1",
          account: "primary",
          cfg: { executable: "claude-agent-acp", model: "opus" },
        },
      },
    },
  },
});
```

<!-- x-release-please-end -->

### Repository instructions

Each repository's root `AGENTS.md` is the starting point for contributors. Point to setup, the verification command, required evidence, local decisions and troubleshooting. Use directory instructions to narrow the scope in a monorepo. Keep private paths in the installation. A contributor should be able to follow the same procedure outside Guild.

Builders, verifiers, reviewers and architects read the instructions at the revision they work on. The [ACP runtime](../reference/runners.md#guildruntimeacp1) reminds them on fresh and resumed turns. Manual workers follow the same role guide. The role and the brief still determine authority and required evidence.

Registration can proceed without a root file. In that case, workers can investigate and the team can order a preparation change based on the repository's scripts, CI and documentation. Land it before product edits. If a local check is clear despite a documentation gap, record the gap and continue. If an essential instruction is missing or conflicts with the brief, stop the affected step and report the evidence. Workers apply this rule even when their tools do not load instructions automatically.

### Cargo build targets

A Cargo build writes its compiler output to its target directory, and its intermediates to its build directory, which is the target directory unless `build.build-dir` or `CARGO_BUILD_BUILD_DIR` moves it. Output under a temporary directory or a scratch checkout escapes the installation's disk measurement, and nothing reclaims it.

Before upgrading from a version that put Cargo instructions in worker prompts, move the procedure into each affected repository's [working instructions](#repository-instructions) and standard checks. Check both directories before compiling, including in subprocesses and fixtures. Wait on a busy target and stop if a path is unverified. Report the command, effective paths and allocation needed. Check an isolated proof separately. Guild does not intercept Cargo.

To give seats targets inside the disk budget:

1. Reserve one directory per seated role under the installation's `roots/cache`, for example `<roots/cache>/engine/target-builder` and `<roots/cache>/engine/target-reviewer`. Reserve a separate directory for each proof that needs isolation or another target triple, for example `<roots/cache>/engine/target-proof`. Two roles never share a directory.
2. In your private configuration, set `CARGO_TARGET_DIR` to the absolute path in each role's profile `cfg.env`. `{{cache}}` in `workspaceCacheFiles` expands per repo only, so a cache file cannot give each role its own target. Seats on one profile share its target and wait on Cargo's lock in turn. Leave `CARGO_BUILD_BUILD_DIR` and `build.build-dir` unset so intermediates stay in the target; to separate them, set `CARGO_BUILD_BUILD_DIR` in the same `cfg.env` to another directory under that role's reservation, for example `<roots/cache>/engine/build-builder`.
3. Run `telar check` on the changed configuration. Confirm each directory is writable by the seat's user and has headroom. In a seat's worktree, run `cargo metadata --offline --no-deps --format-version 1` with the same environment and `--config` values as the real build command. It shows `target_directory` and `build_directory`, and both must sit under `roots/cache`. `cargo metadata` sees only its own invocation: it does not see a `--target-dir` passed to the build, or a wrapper or script that changes the environment, so a seat reads those from the real command first. Then compare `telar status --json` disk readings before and after one build.
4. When a seat reports a missing or conflicting target or build directory, provision the directory or fix the profile or repo Cargo config, then let the seat retry.

Measurement is not disposal: a directory under `roots/cache` counts against the disk budget, and nothing in this setup deletes it. Reclaiming output that no seat uses is separate opt-in work.

Configuration and seating put a team into motion. Next, [Measures and health](measures-and-health.md) explains how guild measures every run from the trail and keeps repositories healthy.
