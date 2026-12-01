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

Replace `telar.config.ts` with your team name, at least one area, a project, an opening conversation in `initialCases`, and your role seating. Keep the import path that `telar init` wrote.

The configuration below sets `manual: true` on `area`, `user`, and `chief-of-staff` so you can run a host pass without an external runner installed. To run seats automatically with `bb` or Claude Code, configure `seating` for your runner instead (see [Team configuration](../reference/config.md)).

<!-- x-release-please-start-version -->

```ts
import { "guild" as installation } from "github:aitoroses/telar-guild@v0.4.0";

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
CHECKED acme (2 scenarios, replay ok, cases 47e07f2faa67509deb281507c485cf10d679f571c651f02689353b415ea6493f)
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
REPLAY_OK acme (/Users/.../.local/share/telar/acme/trail.sqlite): 2 cases, 10 entries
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

When you change the guild version in `telar.config.ts` (for example from `@v0.3.0` to `@v0.3.1`) on a team that already has a trail, update the lock, check the configuration, and adopt the new spec before running `telar host --once`:

```sh
telar update
telar check
telar adopt
telar host --once
```

Without `telar adopt`, `telar host --once` refuses with `ADOPT_NEEDED` instead of opening new entries in `initialCases` under the old spec version.

`telar adopt` uses the active `user` seat (`decide-as-user`). When more than one eligible seat is active on the trail, pass `--seat <seat>` (see `telar status`) or set `TELAR_SEAT=<installation>/<seat>`. Open cases finish on the spec version they started on. New cases run on the adopted version.

Upgrading from a `telar 0.1.0` guild release (`v0.2.1` or earlier) to `telar 0.2.0`: upgrade `telar` to `0.2.0` and bump `telar.config.ts` together (dropping any removed `ciAccess` or `accounts[].secretRef` fields), because `telar 0.2.0` refuses `v0.2.1`'s declarations (`CONFIG_TYPES`: `SeatBindingChoice` was removed in `0.2.0`). If the trail was created under `telar 0.1.0` with `user: { manual: true }`, `telar 0.1.0` did not bind manual seats, so `telar adopt` refuses with `ADOPTION_REFUSED` (`no active governing-class seat`). Back up `~/.local/share/telar/<name>` and `~/.config/telar/<name>`, move them aside, and run `telar host --once` to start a `telar 0.2.0` home (which binds the manual seats so subsequent guild upgrades adopt in place).

If an older configuration still sets `seating.options.environment`, delete it; each seat gets its own directory.

## Next steps

- Look up every configuration field, its refusal, and the measures that read it in [Team configuration](../reference/config.md).
- Read vital signs and tune a configuration field in [Improve with measures](improve-with-measures.md).
- Inspect the vital-sign catalog in [Vital-sign measures](../reference/measures.md).
