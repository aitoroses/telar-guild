# Configure your team

Initialize a team [configuration](../learn/why-guild.md#three-layers) directory, admit it with `telar check`, and run one host pass that opens your team's [area](../learn/why-guild.md#areas-projects-and-repos) case.

## Prerequisites

- Install the `telar` binary on your `PATH`.
- Clone `aitoroses/telar-guild` next to your team directory, or choose a published release tag (`github:aitoroses/telar-guild@<tag>`).

## 1. Initialize the team directory

Create an empty directory for your team [configuration](../learn/why-guild.md#three-layers) and initialize it against guild's installation bundle:

```sh
mkdir acme-team
cd acme-team
telar init ../telar-guild/installation/installation.mjs
```

```text
INITIALIZED telar.config.ts
```

For a published release, run `telar init github:aitoroses/telar-guild@<tag>` instead.

`telar init` writes `telar.config.ts`, `telar.lock`, and `tsconfig.json` (plus `.telar/types/` for editor type-checking).

## 2. Write `telar.config.ts`

Replace `telar.config.ts` with your team name, one [project](../learn/why-guild.md#areas-projects-and-repos), and your [seating](../learn/configuration-and-seating.md#seating-and-runners) by passing a [`GuildHostConfigInput`](../reference/exports.md#guildhostconfiginput) to [`guild.config`](../reference/exports.md#guild). Keep the import path that `telar init` wrote. Single-area teams omit `areas`, `project.area`, and [openings](../learn/configuration-and-seating.md#openings) (`initialCases`).

This example sets `manual: true` on every role the work needs, so `telar host --once` runs without an agent installed. To run seats automatically, seat each role on `guild/runtime/acp/1` profiles in [`Seating`](../reference/exports.md#seating) instead (see [Seating and runners](../learn/configuration-and-seating.md#seating-and-runners) and [Guild seat runtime and surface](../reference/runners.md)).

<!-- x-release-please-start-version -->

```ts
import { "guild" as installation } from "github:aitoroses/telar-guild@v0.75.61";

export default installation.config({
  name: "acme",
  projects: [
    {
      id: "storefront",
      kinds: ["service"],
      repos: [
        {
          id: "storefront",
          remote: "https://github.com/acme/storefront.git",
          defaultBranch: "main",
          idealPath: "docs/ideal.md",
        },
      ],
      doneWhen: "Checkout tests pass in CI",
      productionReady: false,
    },
  ],
  seating: {
    roles: {
      user: { manual: true },
      "chief-of-staff": { manual: true },
      lead: { manual: true },
      architect: { manual: true },
      builder: { manual: true },
      verifier: { manual: true },
      reviewer: { manual: true },
    },
  },
});
```

<!-- x-release-please-end -->

Private GitHub repositories need no token configuration. `ci.green` uses `GH_TOKEN`, `GITHUB_TOKEN`, or `gh auth login` automatically.

### Give a role shared capacity

Register the shared installation first and grant this team access to every account the role may use. Then add `machine` to [the team configuration](../reference/config.md) and remove that role from `seating.roles`. Other roles keep their existing seats.

Set `machine.name` to the registered installation name. Give each profile in `machine.profiles` a name, the runtime `guild/runtime/acp/1`, an account reference and a `cfg` with the ACP executable and any explicit model. The adapter receives the selected reference through `TELAR_ACCOUNT`. Keep credentials in the adapter's private store.

List the profile names under `machine.roles.builder` in preference order. Give adjacent profiles the same `group` when their runtime and settings are identical and spending policy may choose between their accounts. Each account can appear once per role.

An existing routing rule narrows and orders the role's choices for a turn. For a role-specific rule, every target must match a profile for that role. A rule without a role must offer at least one compatible target for each shared role it governs. A fallback can satisfy this requirement. If a target specifies a model, it must match the profile's model. Omit effort for this ACP runtime. Disabled accounts, accounts outside the case's allowed area and accounts in cooldown stay excluded on retry. For a seat with several cases the account must be eligible for all of them.

To review stalled builds, set `machine.stall` to positive millisecond intervals such as `{ warnAfterMs: 900000, reviewAfterMs: 1800000 }`. The builder must use shared capacity. Inspect `telar status` at the warning and check for progress or an intentional wait.

Once the review interval passes, stop the host and confirm the turn has exited and returned its lease. The chief can then answer `Suspend` with a reason on the building outcome. The suspended outcome keeps its workspace and releases its build slot. To continue, answer `Resume` with a reason. The outcome waits in `reopening` for normal slot admission.

### Resume a session in Rex or another terminal

Open a terminal on the machine running the host. Run these commands as the operator with `TELAR_SEAT` unset. Use `telar -i acme status` to find the case, then `telar -i acme case c-000001` with that case id to see which seat owes the next step. For example, if the architect occupies `s-000004`, run

```sh
telar attach acme/s-000004
```

On versions whose `telar attach --help` accepts a role, you can also run `telar attach acme/architect` or `telar attach acme/chief-of-staff`. If several active seats have that role, choose the id for the case you want.

Telar waits for the current turn to finish and opens the native program in the seat's working directory. Use `--now` only to cancel the current turn. While you control the seat, the host gives it no new turn and a second attach returns `SEAT_HELD`.

**Exit the native program to give the seat back.** Disconnecting from Rex can leave it running. After it exits, Telar releases the hold and the next turn can resume the same session. This works without bb.

The seat needs a session from a previous turn on [`guild/runtime/acp/1`](../reference/runners.md#guildruntimeacp1) and a `resumeCmd` that takes `{session}`. The example below configures the architect for terminal access. The optional `surfaces` line also enables the [bb terminal commands](#watch-and-attach-from-a-bb-terminal) below. Omit it if you only use Rex. The chief is manual in this example. Give it a resumable runtime profile too if you want to attach to it.

<!-- x-release-please-start-version -->

```ts
import { "guild" as installation } from "github:aitoroses/telar-guild@v0.75.61";

export default installation.config({
  name: "acme",
  surfaces: { "guild/surface/bb/1": {} },
  seating: {
    roles: {
      user: { manual: true },
      "chief-of-staff": { manual: true },
      lead: { manual: true },
      builder: { manual: true },
      verifier: { manual: true },
      reviewer: { manual: true },
      architect: {
        mode: "turn",
        profile: {
          runtime: "guild/runtime/acp/1",
          account: "primary",
          cfg: {
            executable: "claude-agent-acp",
            model: "opus",
            resumeCmd: ["claude", "--resume", "{session}"],
            transcriptDir: "/srv/acme/transcripts",
            pricing: { opus: { input: 15, output: 75 } },
          },
        },
      },
    },
  },
});
```

<!-- x-release-please-end -->

### Watch and attach from a bb terminal

The optional [`guild/surface/bb/1`](../reference/runners.md#guildsurfacebb1) runs inside a bb environment terminal. Its inbox lists seats that need attention and unanswered questions. It opens the native program in that terminal. Native chat threads and a composer in bb are still pending [telar#544](https://github.com/aitoroses/telar/issues/544).

With the optional `surfaces` line in place, watch the inbox in one terminal and attach in another. The architect still uses the default terminal unless you pass `--surface`.

```sh
telar -i acme status --surface guild/surface/bb/1 --watch
telar attach acme/s-000004 --surface guild/surface/bb/1
```

### Put a spec first

Use `OrderPart` with `specRef: "example/project#1"` when the chief opens a linked outcome. Split parts inherit that reference. Use `Order` for unrelated work.

On the root conversation, the chief can answer with `{"_tag":"Prioritize","target":"group:example/project#1","position":"first","reason":"Unblock the release"}`. The next eligible part takes the next available opening. The lead can give Go as soon as the work is ready.

Use `position: "before"` with a ranked target such as `before: "group:example/project#2"` for relative order. To make an exception for one outcome, target `case:c-000002`. For a temporary change, add `expiresAtMs` as a UTC timestamp in milliseconds. Use `position: "clear"` with the target and a reason when the work ships. Clearing a case exception restores the spec's order.

Run `telar query queue` to see occupants and waiters, then `telar query explain-work c-000002` to inspect one outcome. With `slots: { build: 3 }`, all three openings can serve ordinary work. With `slots: { build: { limit: 3, reserved: 1 } }`, at most two can serve ordinary work. The third may sit idle while no ranked work is ready.

## 3. Check the configuration

Run `telar check` to register the renamed team, type-check `telar.config.ts`, run guild's admission, verify the compiled spec, and replay guild's pack scenarios on a fake world. `telar check` verifies `telar.lock` written by `telar init` and never writes it, so run `telar update` whenever the imports change:

```sh
telar check
telar update
```

```text
CHECKED acme (2 scenarios, replay ok, cases 489883567fb83d9441ae62e8ae4fe89222616e1441b6f4f79058dc3884406a7f)
```

If a field breaks admission, `telar check` exits 1 and prints the field path, the reason, the refusal code, and a fix. For example, setting `area: "mobile"` on the project produces:

```text
error: projects[0].area: Project "storefront" references undeclared area "mobile" (Use one of the declared areas: acme) (CHECK_FAILED)
  try: Fix the configuration or the installation and run telar check.
```

`telar check` refuses a configuration that leaves a role the work needs without a seat. Guild seats no role by default, so remove `lead` from this example's seating and `telar check` exits 1 with:

```text
error: seating.roles.lead.runner: no runner configured (UNKNOWN_RUNNER)
  try: seat it with a runner, or set manual: true. Declared runners: "telar.std/runner/claude-code/1" (or declare `runners: [claudeCodeRunner]` from `telar/std` with `capabilities: ["process"]` and a `process` grant in `roster.grants`).
```

## 4. Run the first host pass

Run one host pass to create the installation home (`~/.local/share/telar/acme/trail.sqlite` and `~/.config/telar/acme/host.json`) and open the team's [area](../learn/why-guild.md#areas-projects-and-repos) case:

```sh
telar host --once
```

A host pass prints nothing on success. Read what it did with `telar status` (step 5).

Running `telar host --once` again does not duplicate cases. The area case and any [openings](../learn/configuration-and-seating.md#openings) (`initialCases`) each open once, keyed by their content.

## 5. Inspect the host view and replay the trail

Read the host view without running a host pass:

```sh
telar status --json
```

```json
{
  "format": "telar.status/2",
  "instances": [
    {
      "disk": {
        "budgetBytes": 53687091200,
        "overBudget": false,
        "shareBytes": 0,
        "stateBytes": 0,
        "totalBytes": 0
      },
      "host": "paused",
      "imports": ["<installation>"],
      "installName": "guild",
      "installVersion": "<installVersion>",
      "lastPassAgeMs": 0,
      "lastPassAt": 1700000000000,
      "name": "acme",
      "telarVersion": "6.3.0"
    }
  ],
  "multiInstance": false,
  "next": ["telar case <id>"],
  "running": [],
  "stuck": [],
  "waiting": [
    {
      "ageMs": 0,
      "case": "c-000001",
      "missing": "chief-of-staff to read area-opened",
      "protocol": "area",
      "sinceMs": 1700000000000,
      "state": "open",
      "title": "Area acme"
    }
  ],
  "yourTurn": []
}
```

The area case waits on the chief of staff reading `area-opened`, a notice that needs no answer, so nothing is your turn yet. That message is what brings the chief of staff to its first turn.

Replay [the trail](../learn/why-guild.md#three-layers) from the installation home to confirm every stored fact is valid:

```sh
telar replay
```

```text
REPLAY_OK acme (/Users/.../.local/share/telar/acme/trail.sqlite): 1 cases, 9 entries
```

## 6. Inspect a seat view

`telar host --once` binds a seat for each owing manual [role](../learn/work-and-roles.md#roles) (`chief-of-staff` as `s-000001`), and `telar case c-000001` shows what a case waits on. The `user` seat holds no debts and is not bound on a fresh installation ([ADR 0117](../adr/0117-the-user-seat-owes-nothing-and-the-chief-of-staff-answers-for-the-user.md)).

Set `TELAR_SEAT=<installation>/<seat>` to read a bound seat's compact `telar.show/2` view (debts, unread messages, and the role's declared brief, or `--json` for scripts), and use `telar case <id>` to inspect any visible case's declared display fields and recent decisions:

```sh
TELAR_SEAT=acme/s-000001 telar show
```

Passing only the seat id without the installation name (`TELAR_SEAT=s-000001`) fails with `INVALID_SEAT` because `telar show` expects `<installation>/<seat>`.

When more than one manual seat owes on a case (such as `area` and `chief-of-staff` on a multi-area team), `telar answer` refuses with `AMBIGUOUS_SEAT` unless you pass `--seat <seat>` (from `telar case <id>`) or set `TELAR_SEAT=acme/<seat>`.

### Send a word to a role

A person or outside agent with no seat reaches a role on a case with a `word`: one Brief that informs and wakes the role's seat and never moves the case. Send it with `telar send` as a manual role, such as `chief-of-staff`. telar binds that role's manual seat if it has none and refuses a role that a runner seats. Never reach a seat through a stored thread id: the seat's thread changes when its runner rotates it, and the word stays unread until the seat reads it.

Write the word to a file, for example `word.json`:

```json
{
  "to": "lead",
  "kind": "word",
  "payload": {
    "brief": {
      "headline": "Builder runs stopped overnight",
      "context": "The runner parked the builder while two test runs were still going.",
      "ask": "Restart the runs or reopen the build?",
      "options": [
        {
          "id": "restart",
          "label": "Restart the runs",
          "consequence": "The build resumes as it was."
        },
        { "id": "reopen", "label": "Reopen the build", "consequence": "The builder starts again." }
      ],
      "recommendation": { "optionId": "restart", "reason": "The edits are intact." },
      "evidence": [],
      "urgency": "normal"
    }
  }
}
```

Then send it to the case, adding `--dry-run` first to check it without writing:

```sh
telar send c-000002 word.json --as chief-of-staff
```

A `word` has no ack, so an unread word opens no `missed-ack` case. guild's send policy still withholds a word addressed to `user`: a Brief reaches the User only through its clarity step.

## 7. Upgrade guild on an existing home

To move a team that already has a trail to a new guild release (for example from `@v0.5.0` to `@v0.5.1`), upgrade telar first and change the guild import second (except when a telar major removes a `telar/std` export your current guild bundle imports; see [Upgrading to `telar 3.0.0`](#upgrading-to-telar-300)). The new bundle names the telar release it needs in `telarVersion`.

1. Leave the guild import in `telar.config.ts` and `telar.lock` unchanged. The binary upgrade checks each instance that is not paused against its current configuration and lock, and an import that no longer matches its lock refuses with `LOCK_STALE`.
2. In the team's directory, run `telar check` and make it print the `CHECKED` line from [step 3](#3-check-the-configuration). It checks the configuration in the current directory whether or not its instance is paused:

   ```sh
   telar check
   ```

   Do not rely on `telar check --all` for this. It skips a paused instance and reports it `"ok": true` with `"paused": true` without checking it. A team set up with this guide is still paused, so `telar check --all --json` prints this whatever its configuration holds:

   ```json
   {
     "instances": [
       { "instance": "acme", "ok": true, "paused": true },
       { "instance": "guild", "ok": true, "paused": true }
     ]
   }
   ```

   `telar upgrade` runs that same `telar check --all` with the new binary and refuses with `UPGRADE_CHECK_FAILED` when an instance that is not paused fails. It then replays every instance, paused or not.

   A team created with this guide can also keep one stale registration. `telar init` registers the instance under the name it writes, `name: "guild"`, and [step 2](#2-write-telarconfigts) renames the team. Find it with `telar status --all --json`: it appears under `instances` with `"name": "guild"`, `"host": "paused"`, and `"lastPassAt": null`. While it is paused, `telar check --all` skips it. Once it is resumed, `telar check --all` fails on it with `CONFIG_NAME_CHANGED: host.json names guild but telar.config.ts names acme`, and `telar upgrade` refuses. Retire only that instance. `telar retire` ends its seats and unregisters it, and keeps its trail:

   ```sh
   telar retire guild
   ```

   Never retire the instance your `telar.config.ts` names.

3. When `telarVersion` is newer than `telar --version`, install that telar release:

   ```sh
   telar upgrade <version>
   ```

   `telar upgrade` verifies the release, checks each instance that is not paused and replays every instance with the new binary, and only then swaps the binary in. A running host re-executes itself on its next pass.

   A telar older than `0.17.0` has no `upgrade` verb and prints its usage instead. Install that one release once with telar's install script, which checks the release's sha256, into the folder that holds your current `telar`. Stop the running host first, because it does not re-execute itself after this install. Then check every instance and replay the team's trail with the new binary:

   ```sh
   curl -fsSL https://github.com/aitoroses/telar/releases/download/v<version>/install.sh \
     | TELAR_VERSION=v<version> TELAR_INSTALL_DIR="$(dirname "$(command -v telar)")" sh
   telar --version
   telar check --all
   telar replay
   ```

   Every later release installs with `telar upgrade`.

4. Change the guild import in `telar.config.ts` to the new release. Then update the lock, check the configuration, and run a host pass (or start the host again):

```sh
telar update
telar check
telar host --once
```

`telar check` prints the `cases`, `roster`, and `rules` version delta against the existing trail and checks whether open cases are compatible with the new bindings, refusing with `ADOPTION_REFUSED` if not. `telar host --once` (or a running `telar host` on its next pass) auto-adopts compatible changes onto the trail. New cases open on the adopted version.

The same host pass moves each open case to the adopted version when its data, state and checks fit it. When a release changes the shape of a protocol's data, guild declares an upcaster that fills the new fields from the case's data and trail, so the case moves too ([ADR 0100](../adr/0100-guild-declares-an-upcaster-for-each-data-shape-change.md)). A case that cannot move stays on its version: `telar check` prints a `PINNED <case> <why>` line for it, and `telar status` lists it under `pinned cases` with the reason.

### Upgrading from per-shape `Await` to `telar wait`

Releases after [ADR 0109](../adr/0109-guild-on-the-ideal-experience-escalation-target-build-slot-and-generic-wait.md) remove guild's per-shape `Await` variants and `awaiting*` states in favor of telar's generic `telar wait`. Open cases already in states shared with the new release (such as `designing`, `building`, `asked`, or `talking`) adopt immediately with guild's upcasters stripping the retired `awaits`, `awaitReason`, and `awaitFrom` fields.

Any open case currently in a removed `awaiting*` state (`awaiting`, `lead-awaiting`, or `awaiting-*`) stays **pinned** on its opening spec across adoption because the new spec has no `awaiting*` state; `telar check` reports `PINNED <case>` and `telar status` lists it under `pinned cases`. Both upgrade paths are supported:

- **Adopt in place and let pinned waits settle:** upgrade as usual. Each pinned case keeps its legacy `awaits` state and settles on its pinned spec once every awaited case ends (or an authorized role cancels it with its legacy escape hatch, such as `CancelAwait` on an `outcome`). Once the case returns to a shared state such as `building`, the next `telar host` pass moves it onto the adopted spec and strips the retired await fields automatically.
- **Drain before upgrading (zero pinned cases):** before running `telar update` and `telar host --once`, wait for open `awaiting*` cases to settle or cancel their waits on the current release so every open case moves onto the new spec in one pass.

### Upgrading to `telar 3.0.0`

`telar 3.0.0` removes `caseSpend` and `caseStory` from `telar/std`, which guild `v0.32.0` and earlier import. Running `telar upgrade 3.0.0` while any non-paused instance still pins guild `v0.32.0` or earlier fails the upgrade preflight (`telar check --all`) with `CONFIG_EVALUATION: Could not find export caseSpend in module telar/std`.

To upgrade an existing `telar 2.0.0` home to `telar 3.0.0`, update the guild import and lock under `telar 2.0.0` first:

1. For every non-paused instance on this host, update the guild import in `telar.config.ts` to a guild release newer than `v0.32.0` (which drops `cases`, `caseStory`, and `caseSpend` and pins `telar 3.0.0`), then update the lock and check it while still on `telar 2.0.0`:

   ```sh
   telar update
   telar check
   ```

2. Run `telar upgrade 3.0.0`. Its preflight checks every non-paused instance and replays every trail with `3.0.0` before swapping the binary in.
3. Run `telar host --once` in each team directory (or let a running host re-execute on its next pass) to adopt the updated bundle onto the trail.

### Upgrading from `v0.4.0` to `v0.5.0`

Upgrading from `v0.4.0` to `v0.5.0` cannot adopt in place on an existing `v0.4.0` home. `v0.5.0` changes `architect` from case-bound to project-bound, while an existing `v0.4.0` home keeps a long-lived open `area` case whose pinned `v0.4.0` spec can still reach `conversation` and `clarity` (where `architect` had no `project` field). Even with zero open judgments, overrides, or outcomes, `telar check` and `telar host` refuse in-place adoption with `ADOPTION_REFUSED` and leave the trail untouched rather than stranding any case.

To move from `v0.4.0` to `v0.5.0` while retaining the old trail:

1. Finish any open `v0.4.0` work and stop the running host.
2. Back up and move aside `~/.local/share/telar/<name>`, `~/.config/telar/<name>`, and `~/.local/state/telar/<name>` into an archive directory so `trail.sqlite` stays intact (or pick a new `name` in `telar.config.ts` to leave the old home untouched).
3. Update `telar.config.ts` to `@v0.5.0`, delete `seating.options.environment` if set (each seat gets its own directory), and start the clean `v0.5.0` home with `telar update`, `telar check`, and `telar host --once`.

Subsequent `v0.5.x` upgrades auto-adopt in place with the steps at the top of this section.

## 8. Retire a trial installation

When you made this team only to try guild, or to check a change, end it with `telar retire` once you are done:

```sh
telar retire acme
```

`telar retire` ends every seat, unregisters the instance and keeps its trail.

## Next steps

- Learn how guild works from the beginning in [Why guild](../learn/why-guild.md).
- Look up every exported symbol in [Exports](../reference/exports.md) and every configuration field in [Team configuration](../reference/config.md).
- Read vital signs and tune a configuration field in [Improve with measures](improve-with-measures.md).
- Inspect the vital-sign catalog in [Vital-sign measures](../reference/measures.md).
