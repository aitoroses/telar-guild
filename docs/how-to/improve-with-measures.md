# Improve with measures

Read a [vital sign](../learn/measures-and-health.md#queries-and-vital-signs) from [the trail](../learn/why-guild.md#three-layers), change one field in `telar.config.ts`, adopt the updated spec, and verify whether the [measure](../learn/measures-and-health.md#facts-provenance-and-measures) moved.

<a id="prerequisites"></a>

## What it assumes

- A checked team [configuration](../learn/configuration-and-seating.md) with an initialized installation home (see [Configure your team](configure-your-team.md)).
- Familiarity with [Measures and health](../learn/measures-and-health.md#queries-and-vital-signs) and [Project kinds and specificity](../learn/configuration-and-seating.md#project-kinds-and-specificity).
- `telar` on your `PATH`.

## 1. Read the current vital signs

Run `telar query vital-signs` from your team configuration directory to inspect every ready vital sign over your trail (or pass `--json` for the structured `telar.view/1` document):

```sh
telar query vital-signs --json
```

```json
{
  "format": "telar.view/1",
  "view": "vital-signs",
  "args": {},
  "count": 1,
  "total": 1,
  "limit": 50,
  "show": ["measure", "value", "case", "at"],
  "rows": [
    {
      "account": null,
      "at": 1796038000361,
      "case": "c-000001",
      "family": "arrives",
      "measure": "user-touches",
      "model": null,
      "project": "storefront",
      "repo": null,
      "role": "user",
      "runtime": null,
      "seat": null,
      "specVersion": "8afd89c94e4bfb94a82d3568b250253742c4f7f73d3617d5e0f3caba8c956402",
      "value": 0
    }
  ]
}
```

To read one measure or family on its own, filter the `vital-signs` [view](../learn/measures-and-health.md#queries-and-vital-signs) across its declared `family` and `measure` match columns with `--match`:

```sh
telar query vital-signs --match first-pass-rate
```

See [Vital-sign measures](../reference/measures.md) for every ready measure and row column.

## 2. Find the configuration lever

Look up the measure you want to move in [Team configuration](../reference/config.md). The **Measured by** column maps each configuration field to the vital signs that read it.

For example, `defaults.maxReopenRounds` drives the design, reading and merge reopen bounds in [outcome](../learn/work-and-roles.md#outcomes-and-orders) and is read by `first-pass-rate`, `reopen-rate`, and `review-rounds`.

## 3. Change one configuration field and check it

Edit one field in the [`GuildHostConfigInput`](../reference/exports.md#guildhostconfiginput) passed to [`guild.config`](../reference/exports.md#guild) in `telar.config.ts`. For example, set `defaults.maxReopenRounds` to `2` as shown in [Complete result](#complete-result).

Run `telar check` to verify admission, inspect the version delta against the trail, and compute the new `cases` hash:

```sh
telar check
```

```text
cases 8afd89c94e4bfb94a82d3568b250253742c4f7f73d3617d5e0f3caba8c956402 -> cccfb6f3ad0e70ee3475a5aef321c4a782c642ddffb5188288496e3d13d138b3
open cases: 1
CHECKED acme (2 scenarios, replay ok, cases cccfb6f3ad0e70ee3475a5aef321c4a782c642ddffb5188288496e3d13d138b3)
```

## 4. Let the host adopt the updated specification

Run one host pass (or let a running `telar host` complete its next pass) to auto-adopt the checked spec onto the trail:

```sh
telar host --once
```

New cases run on the adopted `specVersion`, and the host moves each open case that fits it ([Upgrade guild on an existing home](configure-your-team.md#7-upgrade-guild-on-an-existing-home)).

## 5. Run the same query again and compare

After new cases run on the adopted configuration, run `telar query vital-signs` (or `telar query vital-signs --match <name>`) again:

```sh
telar query vital-signs
```

Compare rows from the previous `specVersion` (`8afd89c9...`) against rows from the new `specVersion` (`cccfb6f3...`), or group by `model`, `account`, or `runtime` when your [seating](../learn/configuration-and-seating.md#seating-and-runners) runner reports who holds the seat (`seat-bound.holder`). Keep the change only when the target measure moves without regressing the other vital signs.

## Complete result

Here is the full `telar.config.ts` after setting `defaults.maxReopenRounds` to `2` via [`guild.config`](../reference/exports.md#guild):

<!-- x-release-please-start-version -->

```ts
import { guild } from "github:aitoroses/telar-guild@v0.75.21";

export default guild.config({
  name: "acme",
  defaults: { maxReopenRounds: 2 },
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
    },
  },
});
```

<!-- x-release-please-end -->
