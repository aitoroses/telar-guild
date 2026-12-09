<!-- Generated from modules/queries/lib/catalog.ts by scripts/build-measures-doc.sh. Do not edit by hand. -->

# Vital-sign measures

Every vital sign is a read-only SQL view over `telar.trail/1` decoded with `MeasureRowSchema` ([ADR 0015](../adr/0015-measures-are-long-format-rows-with-fixed-dimensions-and-a-catalog.md), [ADR 0021](../adr/0021-vital-signs-are-named-queries-one-family-per-goal.md), [ADR 0065](../adr/0065-guild-declares-queries-and-telar-runs-them.md)). Learn the model in [Facts, provenance, and measures](../learn/measures-and-health.md#facts-provenance-and-measures) and [Queries and vital signs](../learn/measures-and-health.md#queries-and-vital-signs). See [Exports](exports.md#guild) for the installation surface, [Team configuration](config.md) for config levers, and [Improve with measures](../how-to/improve-with-measures.md) for the measure loop.

Run all ready vital signs together from a team configuration directory:

```sh
telar query vital-signs
```

Filter by family or measure with `--match` (for example `telar query vital-signs --match arrives` or `telar query vital-signs --match wait-by-role`).

To inspect one case's state, cost, or trail narrative, run `telar case <id>` or `telar case <id> --story`.

`telar query decisions <case>` lists decisions on a case a seat can see, newest first (default limit 50; pass `--limit 0` for all rows and `--json` for untruncated values), one row per decision: `ts`, `case`, `role`, `id`, `decision`, `why`, `evidence` and `supersedes` ([Decisions](../learn/work-and-roles.md#decisions)).

## Row shape

Every vital-signs row has the same fifteen columns. Unknown dimensions are `null`, never guessed or coerced to zero.

| Field         | Type           | Source                                                                                              |
| ------------- | -------------- | --------------------------------------------------------------------------------------------------- |
| `family`      | string         | Catalog measure family (`works`, `converges`, `arrives` or `costs`)                                 |
| `measure`     | string         | Catalog measure name (`[a-z][a-z0-9-]*`)                                                            |
| `value`       | number \| null | Measured value in the catalog unit; `null` means n/a, never 0                                       |
| `at`          | integer        | Engine clock timestamp in Unix milliseconds                                                         |
| `case`        | string \| null | Case id the row belongs to (the enclosing outcome for work); `null` when the row belongs to no case |
| `project`     | string \| null | Project id from the case or its enclosing outcome                                                   |
| `repo`        | string \| null | Repository id from case data or its enclosing outcome                                               |
| `role`        | string \| null | Guild role that acted, or `null` for outcome-wide rows                                              |
| `seat`        | string \| null | Seat id that acted, or `null` when no single seat owns the row                                      |
| `keyKind`     | string \| null | Kind of the seat's key as of the act: `case`, `field`, `ancestor` or `all`                          |
| `key`         | string \| null | The seat's key: the case id, `<field>=<value>` or the ancestor case id; `null` for `all`            |
| `model`       | string \| null | `model` in the seat's `seat-bound` holder as of the act                                             |
| `account`     | string \| null | `account` in the seat's `seat-bound` holder as of the act                                           |
| `runtime`     | string \| null | `runtime` in the seat's `seat-bound` holder as of the act                                           |
| `specVersion` | string         | SHA-256 `spec_version` of the fact that produced the row                                            |

## Ready measures

| Family       | Measure              | Unit   | Kind     | Aggregations         | Read from                                                                                                                                                                                       | Config lever                                                                                             | View          |
| ------------ | -------------------- | ------ | -------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------- |
| Works        | `first-pass-rate`    | ratio  | gauge    | avg                  | reading child cases and their verdict                                                                                                                                                           | `seating.<role>`, `defaults.maxReopenRounds`                                                             | `vital-signs` |
| Works        | `reopen-rate`        | ratio  | gauge    | avg                  | `step-taken` reading to building, reopening, accepted or merging                                                                                                                                | `seating.<role>`, `defaults.maxReopenRounds`, `projects[].overrides.maxReopenRounds`                     | `vital-signs` |
| Works        | `estimate-ratio`     | ratio  | gauge    | p50, p90             | `outcome-design` estimatedLines and `outcome-build-result` prodChangedLines, or changedLines on older trails (the PR's diff at head against its base, not this round's)                         | `seating.builder`                                                                                        | `vital-signs` |
| Converges    | `lines-pruned`       | lines  | counter  | sum                  | `removedLines` in `outcome-build-result` answers (the PR's total diff at head against its base, not this round's)                                                                               | `seating.builder`, `initialCases[].subtraction`                                                          | `vital-signs` |
| Converges    | `measures-regressed` | count  | counter  | sum                  | the last `evidence.readings` on an outcome's `health.no-regression` against the last one another outcome shipped before it on that repo, by each measure's `better` as of the outcome's opening | `projects[].repos[].measures`, `projects[].repos[].measureCommand`, `defaults.allowNoRegressionOverride` | `vital-signs` |
| Arrives      | `order-to-seen`      | ms     | duration | p50, p90             | `case-opened` to `step-taken` into `seen`                                                                                                                                                       | `projects[].repos[].productionCheck`, `projects[].productionReady`, `seating.<role>`                     | `vital-signs` |
| Arrives      | `seen-share`         | ratio  | gauge    | avg                  | closed outcomes with `seenBy != 'none'` reaching `step-taken` into `seen`                                                                                                                       | `projects[].repos[].productionCheck`, `projects[].productionReady`                                       | `vital-signs` |
| Arrives      | `wait-by-role`       | ms     | duration | p50, max             | prior `step-taken` or `case-opened` to `answer-recorded` by role                                                                                                                                | `seating.<role>`                                                                                         | `vital-signs` |
| Arrives      | `time-to-read`       | ms     | duration | count, p50, p90, max | `message-delivered` to `message-read`                                                                                                                                                           | `seating.<role>`, pending: message ack policy (protocol config)                                          | `vital-signs` |
| Arrives      | `time-to-ack`        | ms     | duration | count, p50, p90, max | `message-delivered` to `message-acked`                                                                                                                                                          | `seating.<role>`, pending: message ack policy (protocol config)                                          | `vital-signs` |
| Arrives      | `user-touches`       | count  | counter  | sum                  | user `answer-recorded`, `message-recorded` and `message-acked` in outcome tree                                                                                                                  | `defaults.maxExchangesPerConversation`, `defaults.allowNoRegressionOverride`                             | `vital-signs` |
| Costs little | `usd`                | usd    | counter  | sum                  | `work-recorded` readings, under the seat's key as of the work (`keyKind`, `key`); `case` is set only for a case key                                                                             | `seating.<role>`, `accounts[].cap`, `defaults.spendCapUsd`                                               | `vital-signs` |
| Costs little | `tokens-input`       | tokens | counter  | sum                  | `work-recorded` readings, under the seat's key as of the work (`keyKind`, `key`); `case` is set only for a case key                                                                             | `seating.<role>`, `accounts[].cap`, `defaults.spendCapUsd`                                               | `vital-signs` |
| Costs little | `tokens-output`      | tokens | counter  | sum                  | `work-recorded` readings, under the seat's key as of the work (`keyKind`, `key`); `case` is set only for a case key                                                                             | `seating.<role>`, `accounts[].cap`, `defaults.spendCapUsd`                                               | `vital-signs` |
| Costs little | `tokens-cache-read`  | tokens | counter  | sum                  | `work-recorded` readings, under the seat's key as of the work (`keyKind`, `key`); `case` is set only for a case key                                                                             | `seating.<role>`, `accounts[].cap`, `defaults.spendCapUsd`                                               | `vital-signs` |
| Costs little | `tokens-cache-write` | tokens | counter  | sum                  | `work-recorded` readings, under the seat's key as of the work (`keyKind`, `key`); `case` is set only for a case key                                                                             | `seating.<role>`, `accounts[].cap`, `defaults.spendCapUsd`                                               | `vital-signs` |
| Costs little | `review-rounds`      | count  | counter  | sum                  | reading child cases grouped by round                                                                                                                                                            | `seating.<role>`, `defaults.maxReopenRounds`                                                             | `vital-signs` |
| Costs little | `idle-wakes`         | count  | counter  | sum                  | `work-recorded` with no `answer-recorded`, `message-read` or `message-acked` by its seat between its `started_at` and `ended_at`                                                                | `seating.<role>`, pending: host pollIntervalMs                                                           | `vital-signs` |
| Costs little | `ci-duration`        | ms     | duration | p50                  | `evidence.durationMs` on `ci.green` `check-observed`: from the first start to the last completion across the required runs                                                                      | `projects[].repos[].ci.requiredChecks`                                                                   | `vital-signs` |

## Not ready yet

| Family    | Measure             | Unit  | Kind    | Aggregations | Read from                                | Config lever                                                                                       | Waiting on                                                   |
| --------- | ------------------- | ----- | ------- | ------------ | ---------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Works     | `escaped-defects`   | count | counter | sum          | defect case referencing a closed outcome | `seating.<role>`                                                                                   | waits for telar N5 (cases.closed)                            |
| Converges | `distance-to-ideal` | score | gauge   | last         | repo ideal measures as observer readings | `projects[].repos[].idealPath`, `projects[].repos[].measures`, `projects[].repos[].measureCommand` | needs telar F3 observer evidence and guild#14 ideal measures |
