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

<!-- x-release-please-start-version -->

```ts
import { guild } from "github:aitoroses/telar-guild@v0.75.39";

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

## Retro and Garden

Every contributor puts new code in the right module. Does the module boundary make the choice obvious, or does each contributor have to ask the same question?

**Retro improves the decisions agents make.** It starts with real work in one project. Which clues did the builder use to choose the module? Which ones were missing? Retro can ask the participant and check the answer against the code and the record at that revision.

A full Retro looks back to the start of the last completed full Retro. A targeted Retro examines one outcome or one recorded turn on it and leaves that window intact. For example, Retro can inspect a finished review while the builder prepares a fix. The next project review can reuse its report.

**Garden reduces the decisions agents need to make.** It starts with one repository. If three modules offer the same operation, the gardener can try exposing it through one public API. In an isolated copy, the gardener checks that existing callers still work and that a new caller has one obvious place to start.

Either investigation can start on its own. Garden needs no prior incident. Neither needs an ideal document.

## Improvements

A promising test still leaves two questions. Should the team adopt it? Did it help?

A clean investigation ends immediately. Otherwise the chief of staff reviews the proposals in a [ritual](work-and-roles.md#conversations-and-topics). A declined proposal keeps its reason. A deferred or accepted proposal gets an **improvement** case. A deferral returns to the chief when the named cases end. Acceptance starts an ordinary [outcome](work-and-roles.md#outcomes-and-orders).

After delivery the chief compares the result with the proposal's baseline and criterion. Later Retros contribute observations from comparable outcomes. The chief can distinguish a benefit, an ineffective change and a regression. A regression can justify a new proposal to reverse the change. Insufficient evidence leaves the question open. See [Run Retro and Garden](../how-to/run-retro-and-garden.md).

## Pruning and rounds

Adding features without removing obsolete code bloats both repositories and guild itself. Changing five settings at once also makes it impossible to tell which change helped.

- To **prune** is to remove or simplify code inside an outcome. Every outcome's order and design name what the change removes, and closing prunes one thing.
- A **correction** is a classified fact recording that the User reopened, declined, overrode, or rejected something.
- Earlier designs called a cycle of measurement and change a _round_. [Improvements](#improvements) track each adopted change separately.

<details>
<summary>Moving an existing project with a pilot</summary>

A **pilot** moves one real project to guild whole, with a way back, and compares its vital signs against its earlier numbers rather than running a parallel process.

</details>

You now have the full model of guild. Continue to [Exports](../reference/exports.md) and [Team configuration](../reference/config.md) when editing `telar.config.ts`, or run the measure loop in [Improve with measures](../how-to/improve-with-measures.md).
