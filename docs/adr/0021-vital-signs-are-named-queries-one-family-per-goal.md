# Vital signs are named queries, one family per goal

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 34.

On 2026-11-27 the User chose to measure whether guild pays for itself with **vital signs**: named queries, one family for each of guild's goals.

- **Works:** the proof passes the first time; escaped defects.
- **Converges:** distance to the ideal; measures that got worse; prunes done.
- **Arrives:** time from order to seen in production; the share of outcomes that reach seen; the User's touches per outcome.
- **Costs little:** money and tokens per outcome; wakes with no act; review rounds; the User's attention.

The feedback loop of every project is measured too: build, lint, typecheck and test durations, and CI workflow durations.

Each measure can have a **target** to steer toward, and gardening follows poteto's principles (decision 34), which `telar-guild` ships as its principles catalog. Both are programmable.

## 2026-11-30 catalog

2026-11-30 · User approval; [telar-guild#8](https://github.com/aitoroses/telar-guild/issues/8).

All 16 vital-sign measures live in `modules/queries/lib/{catalog,works,converges,arrives,costs}.ts`, are reached together via `telar show vital-signs`, and generate [docs/reference/measures.md](../reference/measures.md). Ten were read from facts telar already wrote. Since telar F1–F3 ([W54](https://github.com/aitoroses/telar/issues/205)), thirteen are ready, and three are n/a (marked not ready in the catalog).

| Family       | Measure                                                                           | Unit · kind · aggregations           | Read from                                    | Ready                                                          |
| ------------ | --------------------------------------------------------------------------------- | ------------------------------------ | -------------------------------------------- | -------------------------------------------------------------- |
| works        | `first-pass-rate`: first result reading accepted                                  | ratio · gauge · avg                  | reading child cases and their verdict        | now                                                            |
| works        | `reopen-rate`: reading sent back to building                                      | ratio · gauge · avg                  | `step-taken` reading to building or merging  | now                                                            |
| works        | `estimate-ratio`: changed lines over estimated lines                              | ratio · gauge · p50, p90             | design and result answers                    | now                                                            |
| works        | `escaped-defects`                                                                 | count · counter · sum                | defect case naming the closed outcome        | needs a guild field                                            |
| converges    | `lines-pruned`                                                                    | lines · counter · sum                | `removedLines` in result answers             | now                                                            |
| converges    | `measures-regressed`                                                              | count · counter · sum                | `health.no-regression` readings              | needs a direction (`better`: lower or higher) on repo measures |
| converges    | `distance-to-ideal`                                                               | score · gauge · last                 | repo ideal measures as readings              | needs F3 + guild#14                                            |
| arrives      | `order-to-seen`                                                                   | ms · duration · p50, p90             | `case-opened` to `step-taken` into `seen`    | now                                                            |
| arrives      | `seen-share`                                                                      | ratio · gauge · avg                  | closed outcomes reaching `seen`              | now                                                            |
| arrives      | `wait-by-role`: from a role's turn to its answer                                  | ms · duration · p50, max             | `step-taken` or `case-opened` to answer      | now                                                            |
| arrives      | `time-to-read`, `time-to-ack`                                                     | ms · duration · count, p50, p90, max | message facts (`ack-measures`)               | now (`ack-measures`)                                           |
| arrives      | `user-touches` per outcome                                                        | count · counter · sum                | User answers, messages and acks in case tree | now                                                            |
| costs little | `usd`, `tokens-input`, `tokens-output`, `tokens-cache-read`, `tokens-cache-write` | usd, tokens · counter · sum          | `work-recorded`, under the seat's key        | now                                                            |
| costs little | `review-rounds` per outcome                                                       | count · counter · sum                | reading child cases grouped by round         | now                                                            |
| costs little | `idle-wakes`                                                                      | count · counter · sum                | `work-recorded` with no act in its window    | now                                                            |
| costs little | `ci-duration`                                                                     | ms · duration · p50                  | `evidence.durationMs` on `ci.green`          | now                                                            |

## Status

Amended

## Amended

Successor: [ADR 0110](0110-guild-declares-views-display-briefs-and-show-v2.md)
