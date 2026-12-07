<!-- Generated from modules/queries/lib/catalog.ts by scripts/build-measures-doc.sh. Do not edit by hand. -->

# Vital-sign measures

Every vital sign is a named read-only SQL query over `telar.trail/1` decoded with `MeasureRowSchema` ([ADR 0015](../adr/0015-measures-are-long-format-rows-with-fixed-dimensions-and-a-catalog.md), [ADR 0021](../adr/0021-vital-signs-are-named-queries-one-family-per-goal.md), [ADR 0065](../adr/0065-guild-declares-queries-and-telar-runs-them.md)). Learn the model in [Facts, provenance, and measures](../learn/measures-and-health.md#facts-provenance-and-measures) and [Queries and vital signs](../learn/measures-and-health.md#queries-and-vital-signs). See [Exports](exports.md#guild) for the installation surface, [Team configuration](config.md) for config levers, and [Improve with measures](../how-to/improve-with-measures.md) for the measure loop.

Run all ready vital signs together from a team configuration directory:

```sh
telar query vital-signs
```

Run one measure query on its own with `telar query <name>` (for example `telar query wait-by-role` or `telar query ack-measures`).

The installation also declares telar/std's case queries as they are: `telar query cases`, `telar query case-story <case>` and `telar query case-spend <case>`, which reports one case's spend by share, role and seat.

`telar query decisions` lists every decision on the trail a seat can see, one row per decision: `ts`, `case`, `role`, `id`, `decision`, `why`, `evidence` and `supersedes` ([Decisions](../learn/work-and-roles.md#decisions)).

## Row shape

Every vital-signs row has the same fourteen columns. Unknown dimensions are `null`, never guessed or coerced to zero.

| Field         | Type           | Source                                                                                              |
| ------------- | -------------- | --------------------------------------------------------------------------------------------------- |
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

| Family       | Measure              | Unit   | Kind     | Aggregations         | Read from                                                                                                                                                                                       | Config lever                                                                                             | Query                |
| ------------ | -------------------- | ------ | -------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------- |
| Works        | `first-pass-rate`    | ratio  | gauge    | avg                  | reading child cases and their verdict                                                                                                                                                           | `seating.<role>`, `defaults.maxReopenRounds`                                                             | `first-pass-rate`    |
| Works        | `reopen-rate`        | ratio  | gauge    | avg                  | `step-taken` reading to building, accepted or merging                                                                                                                                           | `seating.<role>`, `defaults.maxReopenRounds`, `projects[].overrides.maxReopenRounds`                     | `reopen-rate`        |
| Works        | `estimate-ratio`     | ratio  | gauge    | p50, p90             | `outcome-design` estimatedLines and `outcome-build-result` prodChangedLines, or changedLines on older trails (the PR's diff at head against its base, not this round's)                         | `seating.builder`                                                                                        | `estimate-ratio`     |
| Converges    | `lines-pruned`       | lines  | counter  | sum                  | `removedLines` in `outcome-build-result` answers (the PR's total diff at head against its base, not this round's)                                                                               | `seating.builder`, `initialCases[].subtraction`                                                          | `lines-pruned`       |
| Converges    | `measures-regressed` | count  | counter  | sum                  | the last `evidence.readings` on an outcome's `health.no-regression` against the last one another outcome shipped before it on that repo, by each measure's `better` as of the outcome's opening | `projects[].repos[].measures`, `projects[].repos[].measureCommand`, `defaults.allowNoRegressionOverride` | `measures-regressed` |
| Arrives      | `order-to-seen`      | ms     | duration | p50, p90             | `case-opened` to `step-taken` into `seen`                                                                                                                                                       | `projects[].repos[].productionCheck`, `projects[].productionReady`, `seating.<role>`                     | `order-to-seen`      |
| Arrives      | `seen-share`         | ratio  | gauge    | avg                  | closed outcomes with `seenBy != 'none'` reaching `step-taken` into `seen`                                                                                                                       | `projects[].repos[].productionCheck`, `projects[].productionReady`                                       | `seen-share`         |
| Arrives      | `wait-by-role`       | ms     | duration | p50, max             | prior `step-taken` or `case-opened` to `answer-recorded` by role                                                                                                                                | `seating.<role>`                                                                                         | `wait-by-role`       |
| Arrives      | `time-to-read`       | ms     | duration | count, p50, p90, max | `message-delivered` to `message-read` (`ack-measures`)                                                                                                                                          | `seating.<role>`, pending: message ack policy (protocol config)                                          | `ack-measures`       |
| Arrives      | `time-to-ack`        | ms     | duration | count, p50, p90, max | `message-delivered` to `message-acked` (`ack-measures`)                                                                                                                                         | `seating.<role>`, pending: message ack policy (protocol config)                                          | `ack-measures`       |
| Arrives      | `user-touches`       | count  | counter  | sum                  | user `answer-recorded`, `message-recorded` and `message-acked` in outcome tree                                                                                                                  | `defaults.maxExchangesPerConversation`, `defaults.allowNoRegressionOverride`                             | `user-touches`       |
| Costs little | `usd`                | usd    | counter  | sum                  | `work-recorded` readings, under the seat's key as of the work (`keyKind`, `key`); `case` is set only for a case key                                                                             | `seating.<role>`, `accounts[].cap`, `defaults.spendCapUsd`                                               | `work-readings`      |
| Costs little | `tokens-input`       | tokens | counter  | sum                  | `work-recorded` readings, under the seat's key as of the work (`keyKind`, `key`); `case` is set only for a case key                                                                             | `seating.<role>`, `accounts[].cap`, `defaults.spendCapUsd`                                               | `work-readings`      |
| Costs little | `tokens-output`      | tokens | counter  | sum                  | `work-recorded` readings, under the seat's key as of the work (`keyKind`, `key`); `case` is set only for a case key                                                                             | `seating.<role>`, `accounts[].cap`, `defaults.spendCapUsd`                                               | `work-readings`      |
| Costs little | `tokens-cache-read`  | tokens | counter  | sum                  | `work-recorded` readings, under the seat's key as of the work (`keyKind`, `key`); `case` is set only for a case key                                                                             | `seating.<role>`, `accounts[].cap`, `defaults.spendCapUsd`                                               | `work-readings`      |
| Costs little | `tokens-cache-write` | tokens | counter  | sum                  | `work-recorded` readings, under the seat's key as of the work (`keyKind`, `key`); `case` is set only for a case key                                                                             | `seating.<role>`, `accounts[].cap`, `defaults.spendCapUsd`                                               | `work-readings`      |
| Costs little | `review-rounds`      | count  | counter  | sum                  | reading child cases grouped by round                                                                                                                                                            | `seating.<role>`, `defaults.maxReopenRounds`                                                             | `review-rounds`      |
| Costs little | `idle-wakes`         | count  | counter  | sum                  | `work-recorded` with no `answer-recorded`, `message-read` or `message-acked` by its seat between its `started_at` and `ended_at`                                                                | `seating.<role>`, pending: host pollIntervalMs                                                           | `idle-wakes`         |
| Costs little | `ci-duration`        | ms     | duration | p50                  | `evidence.durationMs` on `ci.green` `check-observed`: from the first start to the last completion across the required runs                                                                      | `projects[].repos[].ci.requiredChecks`                                                                   | `ci-duration`        |

## Not ready yet

| Family    | Measure             | Unit  | Kind    | Aggregations | Read from                                | Config lever                                                                                       | Waiting on                                                   |
| --------- | ------------------- | ----- | ------- | ------------ | ---------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Works     | `escaped-defects`   | count | counter | sum          | defect case referencing a closed outcome | `seating.<role>`                                                                                   | waits for telar N5 (cases.closed)                            |
| Converges | `distance-to-ideal` | score | gauge   | last         | repo ideal measures as observer readings | `projects[].repos[].idealPath`, `projects[].repos[].measures`, `projects[].repos[].measureCommand` | needs telar F3 observer evidence and guild#14 ideal measures |
