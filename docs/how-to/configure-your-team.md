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

```ts
import { guild as installation } from "../telar-guild/installation/installation.mjs";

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
          ciAccess: { _tag: "Token", secretRef: "gh_token" },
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

`ciAccess` says how `ci.green` reads GitHub checks for the repo. `Token` names a key in the installation's `secrets.json` (`~/.config/telar/<name>/secrets.json`). That key holds a fine-grained GitHub token: read-only, limited to the listed repos, with Checks: read, Commit statuses: read and Metadata: read. Do not use a classic `repo` token. The api.github.com grant also allows PUT (std's githubMerge), and telar offers a granted secret to every method on that origin, so a token with write access would let std's GitHub pieces write with it: keep it read-only. For a public repo, write `ciAccess: { _tag: "Public" }`. Without a token, GitHub answers private repos with 404 and allows 60 requests an hour per IP.

## 3. Check the configuration

Run `telar update` to pin the configuration's imports in `telar.lock`, then `telar check` to type-check `telar.config.ts`, run guild's admission, verify the compiled spec, and replay guild's pack scenarios on a fake world. `telar check` verifies the lock but never writes it, so run `telar update` again whenever the imports change:

```sh
telar update
telar check
```

```text
CHECKED acme (2 scenarios, replay ok, cases 12e6dec697b4c70ba3b13ac590e5517caebfc87215372147449b13492518c49c)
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
  "seats": [],
  "stuckSeats": [],
  "unreadSeats": [],
  "unseatedDebts": [
    {
      "case": "c-000001",
      "role": "area",
      "shape": "area-answer",
      "variants": ["OpenTopic"],
      "waiting": true
    },
    {
      "case": "c-000001",
      "role": "chief-of-staff",
      "shape": "area-answer",
      "variants": ["OpenTopic"],
      "waiting": true
    },
    {
      "case": "c-000001",
      "role": "user",
      "shape": "area-answer",
      "variants": ["CloseArea", "OpenTopic"],
      "waiting": true
    },
    {
      "case": "c-000002",
      "role": "chief-of-staff",
      "shape": "talking-answer",
      "variants": [
        "AskCredential",
        "AskExternalMessage",
        "AskIrreversible",
        "AskNonReserved",
        "AskSpend",
        "CloseRequest",
        "Note",
        "Order",
        "Reply"
      ],
      "waiting": true
    },
    {
      "case": "c-000002",
      "role": "user",
      "shape": "talking-answer",
      "variants": [
        "CloseRequest",
        "DecideCredential",
        "DecideExternalMessage",
        "DecideIrreversible",
        "DecideNonReserved",
        "DecideSpend"
      ],
      "waiting": true
    }
  ],
  "view": "host"
}
```

Replay the trail from the installation home to confirm every stored fact is valid:

```sh
telar replay
```

```text
REPLAY_OK acme (/Users/.../.local/share/telar/acme/trail.sqlite): 2 cases, 3 entries
```

## 6. Inspect a seat view

When every initial role has `manual: true`, `telar status` leaves `seats` empty. Once a runner seats a role, `telar status` lists it under `seats` (for example `{"role": "area", "seat": "s-000001"}`).

Set `TELAR_SEAT=<installation>/<seat>` to read a bound seat's debts, cases, messages, and brief:

```sh
TELAR_SEAT=acme/s-000001 telar show
```

Passing only the seat id without the installation name (`TELAR_SEAT=s-000001`) fails with `INVALID_SEAT` because `telar show` expects `<installation>/<seat>`.

## 7. Upgrade guild on an existing home

`telar adopt` requires an active governing-class seat (`decide-as-user`, bound with `binding: "all"`) on the trail. If `telar status` does not list a `user` seat under `seats` (which is the case after the all-manual walk above), seat `user` with a runner and `binding: "all"` while still on the old guild version, then run one host pass so `telar` binds the seat:

```ts
  seating: {
    roles: {
      area: { manual: true },
      user: { manual: false, binding: "all", runner: "guild/runner/bb/1" },
      "chief-of-staff": { manual: true },
    },
  },
```

```sh
telar host --once
```

Confirm `telar status` now lists the `user` seat under `seats`.

Then change the guild version in `telar.config.ts` (for example from `@v0.1.0` to `@v0.2.0`), update the lock, check the configuration, adopt the new spec, and run the host pass:

```sh
telar update
telar check
telar adopt
telar host --once
```

Without `telar adopt`, the trail stays on its previously adopted spec version, and new entries in `initialCases` open under that old version instead of the new one. If the new guild release introduces a protocol the old version did not define (such as `area`), `telar host --once` refuses with `INITIAL_CASE_REFUSED`.

When more than one eligible `decide-as-user` seat is active on the trail, select one with `TELAR_SEAT=<installation>/<seat> telar adopt`. Open cases finish on the spec version they started on. New cases run on the adopted version.

## Next steps

- Look up every configuration field, its refusal, and the measures that read it in [Team configuration](../reference/config.md).
- Read vital signs and tune a configuration field in [Improve with measures](improve-with-measures.md).
- Inspect the vital-sign catalog in [Vital-sign measures](../reference/measures.md).
