# Measures and health

Running agents without measurement hides slow reviews, rising spend, and creeping code decay. guild derives every number from [the trail](why-guild.md#three-layers) so changes to [configuration and seating](configuration-and-seating.md) can be judged by evidence.

## Facts, provenance, and measures

Ad-hoc log scraping breaks when formats drift and cannot prove where a number came from. Guessing zero for missing data also skews averages across different [project kinds](configuration-and-seating.md#project-kinds-and-specificity).

- A **fact** is one typed entry in the trail. Every fact carries **provenance**: its source, ref, and method (where it came from, what it points to, and how it was recorded).
- A **measure** is one long-format row: a catalog `measure` name, a `value`, a timestamp `at`, the `specVersion`, and fixed dimensions (`case`, `project`, `repo`, `role`, `seat`, `keyKind`, `key`, `model`, `account`, `runtime`). A measure a repo does not produce is `null` (n/a), never `0`.
- The **measure catalog** declares each measure's name, unit, kind (`counter`, `gauge`, or `duration`), valid aggregations, trail source, and configuration levers.

<details>
<summary>External tables</summary>

An **external table** is data a [source](needs-and-messages.md#reactions-alerts-and-sources) plugin declares and reads from outside the trail. Queries materialize and join it on demand rather than copying outside systems into the trail.

</details>

Uniform facts and long-format measures let one query compare behavior across models, accounts, and spec versions.

## Queries and vital signs

Raw SQL facts are hard to read one table at a time. A team needs standard questions that answer whether guild is paying for itself.

A **view** (run with `telar query`) is a named, versioned, read-only SQL view over the trail whose rows are decoded by an Effect Schema and rendered by telar using declared column roles (`telar.view/1`). **Vital signs** live in guild's `vital-signs` view across four goal families (filterable across `family` and `measure` with `--match <text>`):

- **Works**: whether outcomes pass readings on the first try, stay close to design estimates, and avoid escaped defects.
- **Converges**: whether outcomes remove code and keep declared repo measures from regressing.
- **Arrives**: how fast outcomes move from order to seen in production, how long seats take to answer, read, and acknowledge messages, and how often the User must step in.
- **Costs little**: how much spend, tokens, reading passes, idle wakes, and CI time each outcome consumes.

Run all ready vital signs from a team configuration directory:

```sh
telar query vital-signs
```

A **target** is a programmable value a measure may be steered toward. See [Vital-sign measures](../reference/measures.md#ready-measures) for every ready measure, waiting measure, and row field, and [Improve with measures](../how-to/improve-with-measures.md) to tune one configuration field against them.

<details>
<summary>Chart views and the Desk</summary>

A **chart view** pairs a query with a chart kind for clients to render. The **Desk** is guild's User interface, where every action answers a debt or opens a case. **Panels** describe trees of typed **pieces** that a client's **renderer** draws.

</details>

Vital signs measure guild itself. Separate checks measure each repository's code.

## Ideal, health, and the garden

Shipping fast while tests slow down or lint warnings climb quietly degrades a repository. Without explicit checks, quality erodes one commit at a time.

- A repo's **ideal** lives in the repo at `idealPath` (typically `docs/ideal.md`), with one check per measurable sentence.
- **Health** measures how far a repo is from its ideal. Closing an [outcome](work-and-roles.md#outcomes-and-orders) checks `health.no-regression` against the repo's declared `measures` and `measureCommand`, so nothing measured gets worse unless explicitly overridden.
- The **garden** is a repo's code seen as a whole that is measured and tended. **Gardening** turns health-round observations into bounded, ranked proposals for the lead, kept separate from product outcomes.

<!-- x-release-please-start-version -->

```ts
import { guild } from "github:aitoroses/telar-guild@v0.39.0";

export default guild.config({
  name: "acme",
  projects: [
    {
      id: "storefront",
      kinds: ["library"],
      repos: [
        {
          id: "storefront",
          remote: "https://github.com/acme/storefront.git",
          defaultBranch: "main",
          idealPath: "docs/ideal.md",
          measures: [
            { id: "lint-warnings", unit: "warnings", better: "lower" },
            { id: "typecheck-duration", unit: "ms", better: "lower" },
          ],
          measureCommand: ["just", "measure"],
        },
      ],
      doneWhen: "Checks and measures pass without regression",
      productionReady: false,
    },
  ],
});
```

<!-- x-release-please-end -->

Measuring repository health prevents drift across outcomes.

## Pruning and rounds

Adding features without removing obsolete code bloats both repositories and guild itself. Changing five settings at once also makes it impossible to tell which change helped.

- To **prune** is to remove or simplify code inside an outcome. Every outcome's order and design name what the change removes, and closing prunes one thing.
- A **correction** is a classified fact recording that the User reopened, declined, overrode, or rejected something.
- A **round** is the `maintainer`'s improvement case: measure vital signs and corrections, diagnose one cause, propose one candidate change, test it by replay, adopt or reject it, and prune one thing.

<details>
<summary>Moving an existing project with a pilot</summary>

A **pilot** moves one real project to guild whole, with a way back, and compares its vital signs against its earlier numbers rather than running a parallel process.

</details>

You now have the full model of guild. Continue to [Exports](../reference/exports.md) and [Team configuration](../reference/config.md) when editing `telar.config.ts`, or run the measure loop in [Improve with measures](../how-to/improve-with-measures.md).
