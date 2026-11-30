<!-- Generated from modules/queries/lib/catalog.ts by scripts/build-measures-doc.sh. Do not edit by hand. -->

# Vital-sign measures

Every vital sign is a named read-only SQL query over `telar.trail/1` decoded with `MeasureRowSchema` ([ADR 0015](../adr/0015-measures-are-long-format-rows-with-fixed-dimensions-and-a-catalog.md), [ADR 0021](../adr/0021-vital-signs-are-named-queries-one-family-per-goal.md), [ADR 0065](../adr/0065-guild-declares-queries-and-telar-runs-them.md)).

Run all ready vital signs together from a team configuration directory:

```sh
telar show vital-signs
```

Run one measure query on its own with `telar show <query>` (for example `telar show wait-by-role` or `telar show ack-measures`).

## Row shape

Every vital-signs row has the same twelve columns. Unknown dimensions are `null`, never guessed or coerced to zero.

| Field         | Type           | Source                                                         |
| ------------- | -------------- | -------------------------------------------------------------- |
| `measure`     | string         | Catalog measure name (`[a-z][a-z0-9-]*`)                       |
| `value`       | number \| null | Measured value in the catalog unit; `null` means n/a, never 0  |
| `at`          | integer        | Engine clock timestamp in Unix milliseconds                    |
| `case`        | string         | Case id the row belongs to                                     |
| `project`     | string \| null | Project id from the case or its enclosing outcome              |
| `repo`        | string \| null | Repository id from case data or its enclosing outcome          |
| `role`        | string \| null | Guild role that acted, or `null` for outcome-wide rows         |
| `seat`        | string \| null | Seat id that acted, or `null` when no single seat owns the row |
| `model`       | string \| null | Seat `model` label from `seat-bound`; `null` until telar F1    |
| `account`     | string \| null | Seat `account` label from `seat-bound`; `null` until telar F1  |
| `runtime`     | string \| null | Seat `runtime` label from `seat-bound`; `null` until telar F1  |
| `specVersion` | string         | SHA-256 `spec_version` of the fact that produced the row       |

## Ready measures

| Family       | Measure           | Unit  | Kind     | Aggregations         | Read from                                                                                                                                | Config lever                                                                         | Query             |
| ------------ | ----------------- | ----- | -------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------- |
| Works        | `first-pass-rate` | ratio | gauge    | avg                  | reading child cases and their verdict                                                                                                    | `seating.<role>`, `defaults.maxReopenRounds`                                         | `first-pass-rate` |
| Works        | `reopen-rate`     | ratio | gauge    | avg                  | `step-taken` reading to building or merging                                                                                              | `seating.<role>`, `defaults.maxReopenRounds`, `projects[].overrides.maxReopenRounds` | `reopen-rate`     |
| Works        | `estimate-ratio`  | ratio | gauge    | p50, p90             | `outcome-design` estimatedLines and `outcome-build-result` changedLines (the PR's total diff at head against its base, not this round's) | `seating.builder`                                                                    | `estimate-ratio`  |
| Converges    | `lines-pruned`    | lines | counter  | sum                  | `removedLines` in `outcome-build-result` answers (the PR's total diff at head against its base, not this round's)                        | `seating.builder`, `initialCases[].subtraction`                                      | `lines-pruned`    |
| Arrives      | `order-to-seen`   | ms    | duration | p50, p90             | `case-opened` to `step-taken` into `seen`                                                                                                | `projects[].repos[].productionCheck`, `projects[].productionReady`, `seating.<role>` | `order-to-seen`   |
| Arrives      | `seen-share`      | ratio | gauge    | avg                  | closed outcomes with `seenBy != 'none'` reaching `step-taken` into `seen`                                                                | `projects[].repos[].productionCheck`, `projects[].productionReady`                   | `seen-share`      |
| Arrives      | `wait-by-role`    | ms    | duration | p50, max             | prior `step-taken` or `case-opened` to `answer-recorded` by role                                                                         | `seating.<role>`                                                                     | `wait-by-role`    |
| Arrives      | `time-to-read`    | ms    | duration | count, p50, p90, max | `message-delivered` to `message-read` (`ack-measures`)                                                                                   | `seating.<role>`, pending: message ack policy (protocol config)                      | `ack-measures`    |
| Arrives      | `time-to-ack`     | ms    | duration | count, p50, p90, max | `message-delivered` to `message-acked` (`ack-measures`)                                                                                  | `seating.<role>`, pending: message ack policy (protocol config)                      | `ack-measures`    |
| Arrives      | `user-touches`    | count | counter  | sum                  | user `answer-recorded`, `message-recorded` and `message-acked` in outcome tree                                                           | `defaults.maxExchangesPerConversation`, `defaults.allowNoRegressionOverride`         | `user-touches`    |
| Costs little | `review-rounds`   | count | counter  | sum                  | reading child cases grouped by round                                                                                                     | `seating.<role>`, `defaults.maxReopenRounds`                                         | `review-rounds`   |

## Not ready yet

| Family       | Measure              | Unit   | Kind     | Aggregations | Read from                                          | Config lever                                                                                             | Waiting on                                                               |
| ------------ | -------------------- | ------ | -------- | ------------ | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Works        | `escaped-defects`    | count  | counter  | sum          | defect case referencing a closed outcome           | `seating.<role>`                                                                                         | needs a guild field on defect cases naming the closed outcome it escaped |
| Converges    | `measures-regressed` | count  | counter  | sum          | `health.no-regression` readings before and after   | `projects[].repos[].measures`, `projects[].repos[].measureCommand`, `defaults.allowNoRegressionOverride` | needs telar F3 observer evidence on health.no-regression                 |
| Converges    | `distance-to-ideal`  | score  | gauge    | last         | repo ideal measures as observer readings           | `projects[].repos[].idealPath`, `projects[].repos[].measures`, `projects[].repos[].measureCommand`       | needs telar F3 observer evidence and guild#14 ideal measures             |
| Costs little | `usd`                | usd    | counter  | sum          | `work-recorded` readings attributed to cases       | `seating.<role>`, `accounts[].cap`, `defaults.spendCapUsd`                                               | needs telar F1 seat labels and F2 work-recorded                          |
| Costs little | `tokens-input`       | tokens | counter  | sum          | `work-recorded` readings attributed to cases       | `seating.<role>`, `accounts[].cap`, `defaults.spendCapUsd`                                               | needs telar F1 seat labels and F2 work-recorded                          |
| Costs little | `tokens-output`      | tokens | counter  | sum          | `work-recorded` readings attributed to cases       | `seating.<role>`, `accounts[].cap`, `defaults.spendCapUsd`                                               | needs telar F1 seat labels and F2 work-recorded                          |
| Costs little | `tokens-cache-read`  | tokens | counter  | sum          | `work-recorded` readings attributed to cases       | `seating.<role>`, `accounts[].cap`, `defaults.spendCapUsd`                                               | needs telar F1 seat labels and F2 work-recorded                          |
| Costs little | `tokens-cache-write` | tokens | counter  | sum          | `work-recorded` readings attributed to cases       | `seating.<role>`, `accounts[].cap`, `defaults.spendCapUsd`                                               | needs telar F1 seat labels and F2 work-recorded                          |
| Costs little | `idle-wakes`         | count  | counter  | sum          | `work-recorded` with no act in its window          | `seating.<role>`, pending: host pollIntervalMs                                                           | needs telar F2 work-recorded                                             |
| Costs little | `ci-duration`        | ms     | duration | p50          | `durationMs` in `check-observed` observer evidence | `projects[].repos[].ci.requiredChecks`                                                                   | needs telar F3 observer evidence durationMs                              |
