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

Retro and Garden default to manual seats. To [automate investigations](../how-to/run-retro-and-garden.md#automate-investigations), explicitly seat either on `guild/runner/investigation/1`. The analyst receives selected evidence and returns findings. Ordinary development runtimes inherit authority these roles cannot use.

<details>
<summary>Seating versus the priority role</summary>

Seating declares which model and effort belong in a role. It is not an account lease. While running, the machine's **priority role** leases accounts to seats, moves a seat when quota runs out, and arbitrates competing requests.

</details>

See [Guild seat runtime and surface](../reference/runners.md) for what the runtime does on each turn and the grants guild derives from seating.

When a seat stalls, Telar sends a `stuck-notice` to the chief of staff. If the chief stalls, Guild routes the notice to the owning `area` seat. Telar tries another eligible role if the case has no area. Guild rejects these notices for Retro and Garden because their workers can only answer their own investigations.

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
import { guild } from "github:aitoroses/telar-guild@v0.75.13";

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

Before ordering work, identify what the installation assigns and what each check owns. Build targets, caches and retained evidence use assigned measured storage, including in child processes. If the task requires a separate allocation, verify it before starting. A writable directory alone cannot prove assignment.

For temporary fixtures, check how the repository creates, isolates and removes them. A short-lived socket directory or a private input generated and removed by a documentation check can have a different lifetime from a build cache. Keep the existing check intact. Never redirect a build to temporary storage. If the brief or installation restricts even temporary paths, verify those paths too or stop the affected step.

Registration can proceed without a root file. In that case, workers can investigate and the team can order a preparation change based on the repository's scripts, CI and documentation. Land it before product edits. If a local check is clear despite a documentation gap, record the gap and continue. If an essential instruction is missing or conflicts with the brief, stop the affected step and report the evidence. Workers apply this rule even when their tools do not load instructions automatically.

### Cargo build targets

A Cargo build writes its compiler output to its target directory, and its intermediates to its build directory, which is the target directory unless `build.build-dir` or `CARGO_BUILD_BUILD_DIR` moves it. Output under a temporary directory or a scratch checkout escapes the installation's disk measurement, and sharing one target directory across concurrent seats causes binary collisions.

Guild owns opt-in per-seat placement under `roots/cache`, Telar owns tool-agnostic disk measurement and future reclamation, and each repository keeps its own Cargo commands and preflight checks in its [working instructions](#repository-instructions). Guild does not intercept Cargo or guess a project's language.

#### Opt-in per-seat allocation (`projects[].cargoProofCache`)

Set `cargoProofCache: true` on a project in `telar.config.ts` (see [`projects[].cargoProofCache`](../reference/config.md#projects)). When absent or `false`, behavior and adopted rules stay unchanged.

For an opted-in project `P`, [`guild/runtime/acp/1`](../reference/runners.md#guildruntimeacp1) derives and provisions one isolated subtree per eligible proof seat (`builder`, `verifier`, `reviewer`, `architect`) on every eligible start (new or resumed session, retry, failover, or predecessor continuation):

- Target directory (`CARGO_TARGET_DIR`): `R = <roots/cache>/P/cargo-target-<seat>`, matching Telar's F2 `ended-seat` declaration template (`P/cargo-target-{seat}`) with canonical six- or seven-digit seat ids.
- Intermediate build directory (`CARGO_BUILD_BUILD_DIR`): `R/intermediates`.
- Reserved empty subdirectories under the same parent `R`: `R/darwin-check` (for local Apple lint, setting both variables to `R/darwin-check`), `R/isolated`, `R/isolated/intermediates`, and `R/isolated/darwin-check` (for separate checkouts).
- Each reserved directory carries a standard `CACHEDIR.TAG` with Guild's project and seat ownership comment. Guild checks every prefix for writability and symlinks before writing and refuses pre-existing unowned, mismatched, or linked paths without adopting or retagging them.
- Each selected turn appends a short allocation receipt naming the assigned absolute paths so a worker can detect a stripped or redirected environment independently of `env`. `telar attach` reuses the same derivation via `read` and `roots` only without allocating. Non-proof roles, manual seats, disabled or legacy projects, admission, idle passes, and seat `end` touch no cache path.

#### Prerequisites and opt-in steps

1. Upgrade the installation to a Guild release that includes `projects[].cargoProofCache` (`telar update`).
2. Remove static `CARGO_TARGET_DIR`, `CARGO_BUILD_BUILD_DIR`, and `CARGO_BUILD_TARGET_DIR` entries from proof-role profile `cfg.env`; both admission and runtime start refuse them when `cargoProofCache: true`.
3. Seat every automated proof role (`builder`, `verifier`, `reviewer`, `architect`) on [`guild/runtime/acp/1`](../reference/runners.md#guildruntimeacp1) profiles (including every fallback profile), or set `manual: true`.
4. Ensure reserved paths under `<roots/cache>/P/cargo-target-<seat>` are clean (no symlinks and no pre-existing unowned directories).
5. Keep repository preflight checks in `AGENTS.md` verifying both effective physical paths via `cargo metadata --offline --no-deps --format-version 1` equal the assigned pair before each build, including subprocesses, fixtures, `R/darwin-check`, and `R/isolated`.
6. Set `cargoProofCache: true` on the project, run `telar check`, confirm adopted rules and `telar status --json` disk readings, and verify one real worker turn resolves `target_directory` and `build_directory` to its assigned `R` and `R/intermediates`.

#### Disk budget before F2.5 reclamation

Measurement is not disposal: each seat subtree under `roots/cache` is counted once against `diskBudgetBytes` in `telar status --json`, and nothing in this release deletes ended-seat output (`disposableCaches` stays unset because Telar v6.48.3 refuses nonempty declarations with `DISPOSABLE_CACHES_INACTIVE`). As a planning example, one warmed Rust workspace target can use 8–9 GiB per seat, plus cross-target builds (`R/darwin-check`) and retained ended-seat trees until F2.5 activates reclamation. Cap concurrent builds with [`slots.build`](../reference/config.md#top-level-settings), verify headroom before opting in, monitor cumulative growth in `telar status --json`, and defer opt-in if usage is unverified or near budget.

#### Rollback and remaining limitations

To roll back, drain active proof seats, set `cargoProofCache: false` (or remove the field), restore prior safe settings, run `telar check`, and let the host adopt the updated rules; existing bytes under `roots/cache` stay untouched.

Remaining limitations:

- Manual seats and non-proof roles are outside automatic provisioning.
- Guild grants do not expand an adapter's own filesystem sandbox; if an adapter cannot preserve both environment variables or write to its assigned seat subtree, stop the affected build and report the exact blocker rather than widening cache permissions or falling back.
- Repository scripts or skills that override `CARGO_TARGET_DIR` or `--target-dir` (such as `$PWD/target`) must be updated in their owning repository; Guild does not intercept Cargo.
- Ended-seat reclamation remains inactive until Telar F2.5 is enabled and confirmed by the F2 ownership and rollout owners.

Configuration and seating put a team into motion. Next, [Measures and health](measures-and-health.md) explains how guild measures every run from the trail and keeps repositories healthy.
