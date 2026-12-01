# Configure your team

This guide walks you through creating a team configuration repository for guild, validating it with `telar check`, and running your first host pass.

## Prerequisites

- Install the `telar` binary on your `PATH`.
- Clone `aitoroses/telar-guild` next to your team directory, or choose a published release tag (`github:aitoroses/telar-guild@<tag>`).

## 1. Initialize the team directory

Create an empty directory for your team configuration and initialize it against guild's installation bundle:

```sh
mkdir acme-team
cd acme-team
telar init ../telar-guild/installation/installation.mjs
```

```text
INITIALIZED telar.config.ts
```

For a published release, run `telar init github:aitoroses/telar-guild@<tag>` instead.

`telar init` writes three files in the directory: `telar.config.ts`, `telar.lock`, and `tsconfig.json` (plus `.telar/types/` for editor type-checking).

## 2. Write `telar.config.ts`

Replace `telar.config.ts` with your team name, at least one area, a project, and your role seating. Keep the import path that `telar init` wrote. Daily teams omit `initialCases` and talk directly to `chief-of-staff` in `bb`; `initialCases` is optional for scripted demos or automated benchmarks.

The walkthrough below includes one opening conversation in `initialCases` and sets `manual: true` on `area`, `user`, and `chief-of-staff` so you can run a host pass and inspect a conversation case without an external runner installed. To run seats automatically with `bb` or Claude Code, omit `initialCases` and configure `seating` for your runner instead (see [Team configuration](../reference/config.md)).

<!-- x-release-please-start-version -->

```ts
import { "guild" as installation } from "github:aitoroses/telar-guild@v0.5.0";

export default installation.config({
  name: "acme",
  areas: [{ id: "web" }],
  projects: [
    {
      id: "storefront",
      area: "web",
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
  initialCases: [
    {
      area: "web",
      title: "Getting started",
      question: "What should we ship first?",
    },
  ],
  seating: {
    roles: {
      area: { manual: true },
      user: { manual: true },
      "chief-of-staff": { manual: true },
    },
  },
});
```

<!-- x-release-please-end -->

Private GitHub repositories need no token configuration. `ci.green` uses `GH_TOKEN`, `GITHUB_TOKEN`, or `gh auth login` automatically.

## 3. Check the configuration

Run `telar update` to pin the configuration's imports in `telar.lock`, then `telar check` to type-check `telar.config.ts`, run guild's admission, verify the compiled spec, and replay guild's pack scenarios on a fake world. `telar check` verifies the lock but never writes it, so run `telar update` again whenever the imports change:

```sh
telar update
telar check
```

```text
CHECKED acme (2 scenarios, replay ok, cases a24e81057268ba4b7a59dc4c4e0492eef483fe557e79171737cdb972df62705f)
```

If a field breaks admission, `telar check` prints the field path, the reason, and a fix. For example, setting `area: "mobile"` on the initial conversation produces:

```json
{
  "code": "CHECK_FAILED",
  "fix": "Fix the configuration or the installation and run telar check.",
  "message": "initialCases[0].area: Conversation \"Getting started\" opens in undeclared area \"mobile\" (Use one of the declared areas: web)"
}
```

## 4. Run the first host pass

Run one host pass to create the installation home (`~/.local/share/telar/acme/trail.sqlite` and `~/.config/telar/acme/host.json`) and open the cases listed in `initialCases`:

```sh
telar host --once
```

A host pass prints nothing on success. Read what it did with `telar status` (step 5).

If you omit `manual: true` and `bb` is not on your `PATH`, `telar host --once` refuses with `RUNNER_NOT_FOUND`:

```json
{
  "code": "RUNNER_NOT_FOUND",
  "fix": "Install bb on PATH or configure a different seating.runner (or manual: true on each role).",
  "message": "runner executable \"bb\" was not found"
}
```

Running `telar host --once` again does not duplicate cases. Each entry in `initialCases` opens once, keyed by its content.

## 5. Inspect the host view and replay the trail

Read the host view without running a host pass:

```sh
telar status
```

```json
{
  "awaitedChecks": [],
  "endedSeats": [],
  "format": "telar.show/1",
  "hint": "No telar host is running. Start it with `telar host`, or run it under launchd, systemd, or cron (see docs/reference/host.md).",
  "hostRunning": false,
  "lastPassAt": 1700000000000,
  "nextDeadline": null,
  "openReceipts": [],
  "seats": [
    { "role": "area", "seat": "s-000001" },
    { "role": "chief-of-staff", "seat": "s-000002" },
    { "role": "user", "seat": "s-000003" }
  ],
  "stuckSeats": [],
  "unreadSeats": [],
  "unseatedDebts": [],
  "view": "host"
}
```

Replay the trail from the installation home to confirm every stored fact is valid:

```sh
telar replay
```

```text
REPLAY_OK acme (/Users/.../.local/share/telar/acme/trail.sqlite): 2 cases, 11 entries
```

## 6. Inspect a seat view

`telar host --once` binds a seat for each owing manual role, so `telar status` lists `area` (`s-000001`), `chief-of-staff` (`s-000002`), and `user` (`s-000003`) under `seats`.

Set `TELAR_SEAT=<installation>/<seat>` to read a bound seat's debts, cases, messages, and brief:

```sh
TELAR_SEAT=acme/s-000001 telar show
```

Passing only the seat id without the installation name (`TELAR_SEAT=s-000001`) fails with `INVALID_SEAT` because `telar show` expects `<installation>/<seat>`.

When more than one manual seat owes on a case (such as `chief-of-staff` and `user` on `c-000002`), `telar answer` refuses with `AMBIGUOUS_SEAT` unless you pass `--seat <seat>` (from `telar status`) or set `TELAR_SEAT=acme/<seat>`.

## 7. Upgrade guild on an existing home

When you change the guild version in `telar.config.ts` (for example from `@v0.5.0` to `@v0.5.1`) on a team that already has a trail, update the lock, check the configuration, and run a host pass:

```sh
telar update
telar check
telar host --once
```

`telar check` prints the `cases`, `roster`, and `rules` version delta against the existing trail and checks whether open cases are compatible with the new bindings, refusing with `ADOPTION_REFUSED` if not. `telar host --once` (or a running `telar host` on its next pass) auto-adopts compatible changes onto the trail. Open cases finish on the spec version they started on. New cases open on the adopted version.

### Upgrading from `v0.4.0` to `v0.5.0`

Upgrading from `v0.4.0` to `v0.5.0` cannot adopt in place on an existing `v0.4.0` home. `v0.5.0` changes `architect` from case-bound to project-bound, while an existing `v0.4.0` home keeps a long-lived open `area` case whose pinned `v0.4.0` spec can still reach `conversation` and `clarity` (where `architect` had no `project` field). Even with zero open judgments, overrides, or outcomes, `telar check` and `telar host` refuse in-place adoption with `ADOPTION_REFUSED` and leave the trail untouched rather than stranding any case.

To move from `v0.4.0` to `v0.5.0` while retaining the old trail:

1. Finish any open `v0.4.0` work and stop the running host.
2. Back up and move aside `~/.local/share/telar/<name>`, `~/.config/telar/<name>`, and `~/.local/state/telar/<name>` into an archive directory so `trail.sqlite` stays intact (or pick a new `name` in `telar.config.ts` to leave the old home untouched).
3. Update `telar.config.ts` to `@v0.5.0`, delete `seating.options.environment` if set (each seat gets its own directory), and start the clean `v0.5.0` home with `telar update`, `telar check`, and `telar host --once`.

Subsequent `v0.5.x` upgrades auto-adopt in place using the three commands at the top of this section.

## Next steps

- Look up every configuration field, its refusal, and the measures that read it in [Team configuration](../reference/config.md).
- Read vital signs and tune a configuration field in [Improve with measures](improve-with-measures.md).
- Inspect the vital-sign catalog in [Vital-sign measures](../reference/measures.md).
