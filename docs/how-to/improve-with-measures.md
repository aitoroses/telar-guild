# Improve with measures

This guide shows how to read a vital sign from the trail, change one field in `telar.config.ts`, adopt the new spec, and read the same query again to see whether the measure moved ([ADR 0013](../adr/0013-the-garden-is-a-measured-loop-of-bounded-proposals.md), [ADR 0021](../adr/0021-vital-signs-are-named-queries-one-family-per-goal.md)).

## Prerequisites

- A checked team configuration directory with an initialized installation home (see [Configure your team](configure-your-team.md)).
- `telar` on your `PATH`.

## 1. Read the current vital signs

Run `telar query vital-signs` from your team configuration directory to query every ready vital sign over your trail:

```sh
telar query vital-signs
```

```json
{
  "query": "vital-signs",
  "rows": [
    {
      "account": null,
      "at": 1796038000361,
      "case": "c-000001",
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

To read one measure on its own, pass its query name instead:

```sh
telar query first-pass-rate
```

```json
{ "query": "first-pass-rate", "rows": [] }
```

Every row carries `specVersion` plus the dimensions `project`, `repo`, `role`, `seat`, `model`, `account`, and `runtime`. Unknown dimensions appear as `null`, never `0`. See [Vital-sign measures](../reference/measures.md) for every ready query and row field.

## 2. Find the configuration lever

Look up the measure you want to move in [Team configuration](../reference/config.md). The **Measured by** column maps each configuration field to the vital signs that read it.

For example, `defaults.maxReopenRounds` drives the design and build reopen bounds in `outcome` and is read by `first-pass-rate`, `reopen-rate`, and `review-rounds`.

## 3. Change one configuration field and check it

Edit one field in `telar.config.ts`. For example, tighten `defaults.maxReopenRounds` from `2` to `1`:

```ts
  defaults: { maxReopenRounds: 1 },
```

Run `telar check` to verify admission and compute the new `cases` hash:

```sh
telar check
```

```text
CHECKED acme (2 scenarios, replay ok, cases cccfb6f3ad0e70ee3475a5aef321c4a782c642ddffb5188288496e3d13d138b3)
```

## 4. Adopt the updated specification

Adopt the new spec version onto the existing trail with an active governing-class seat (`decide-as-user`):

```sh
TELAR_SEAT=acme/<seat-id> telar adopt
```

If no governing-class seat is bound on the trail yet, `telar adopt` refuses with:

```json
{
  "code": "ADOPTION_REFUSED",
  "fix": "bind a governing-class seat or set TELAR_SEAT=<name>/<seat>",
  "message": "no active governing-class seat found on the trail"
}
```

Open cases finish on the spec version they started on. New cases run on the adopted `specVersion`.

## 5. Run the same query again and compare

After new cases run on the adopted configuration, run `telar query vital-signs` (or the single-measure query) again:

```sh
telar query vital-signs
```

Compare rows from the previous `specVersion` (`8afd89c9...`) against rows from the new `specVersion` (`cccfb6f3...`), or group by `model`, `account`, or `runtime` when your runner reports who holds the seat (`seat-bound.holder`). Keep the change only when the target measure moves without regressing the other vital signs.
