# T7 Design: Judgments and Ladders

## 1. Goal and Binding Decisions

guild asks closed questions and answers them with ladders of seats, cheapest first. Each answer is a fact, and a later override is the truth that measures accuracy. The policy between seats is replaceable, and a second answer kind (score) is written in user land. Stories 32, 33, 34 and 36, plus the accuracy query of story 35.

Depends on T6 PR 1 (`PersonText`), telar T7a (computed checks, seat labels, `$seat`, `digestOf`, typed judgment input, the judgment-kind seam, `NO_DECISION`) and telar T8a (`fromPredecessor`, for PR 4). PR 4 also needs `defineQuery`, moved forward from T10 (Q1). The [README](README.md#order) gives the pin of each PR.

- Every need is a check, an answer or an authorization. A judgment is an answer with a closed shape, and Jev is a seat, not a role ([ADR 0018](../adr/0018-every-need-is-a-check-a-judgment-or-an-authorization.md)).
- Questions are versioned templates with a one-line description per option ([ADR 0018](../adr/0018-every-need-is-a-check-a-judgment-or-an-authorization.md)). The version is the content hash of the question, so it cannot drift from the text.
- Ladders start with conservative thresholds and calibrate on guild's corrections ([ADR 0019](../adr/0019-ladders-start-conservative-and-calibrate-on-guilds-own-corrections.md)).
- guild never re-implements a telar check ([ADR 0041](../adr/0041-guild-calls-the-pinned-telar-binary-and-never-re-implements-a-check.md)). The ladder policy runs in telar-std. guild's majority and score policies run in guild's stdio plugin, through the same contract.

## 2. Data Shapes (`modules/judgments`)

```ts
const OptionId = Schema.NonEmptyString.pipe(Schema.brand("OptionId"));
const OneLine = PersonText.pipe(Schema.check(Schema.isMaxLength(120))); // PersonText from T6
const Probability = Schema.Finite.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 1 })));
const Usd = Schema.Finite.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));

interface QuestionDef<O extends string, I> {
  readonly id: QuestionId; // branded, kebab-case
  readonly text: PersonText;
  readonly input: Schema.Codec<I>; // lowered to the judgment protocol's `input` field: a Brief, a Design plan, a head
  readonly options: readonly [OptionDef<O>, OptionDef<O>, ...OptionDef<O>[]]; // at least two options
  readonly requiresEvidence: boolean;
  readonly onSettle?: Partial<Record<O, readonly EffectDecl[]>>; // run on settling at o; may read $field.lastRationale
}
interface OptionDef<O extends string> {
  readonly id: O;
  readonly description: OneLine;
}
declare const QuestionBrand: unique symbol;
interface Question<O extends string, I> extends QuestionDef<O, I> {
  readonly version: QuestionVersion; // sha256(canonicalJcs(def with input lowered))
  readonly [QuestionBrand]: true; // not exported: only defineQuestion builds a Question
}
declare function defineQuestion<const O extends string, I>(def: QuestionDef<O, I>): Question<O, I>; // refuses duplicate option ids

interface Rung {
  readonly role: GuildRole;
  readonly label: RungLabel; // required on every rung, the last included: telar's seatLabel needs one
  readonly threshold: Probability;
}
interface FinalRung {
  readonly role: GuildRole;
  readonly label: RungLabel; // the User's rung is labelled "user"
} // no threshold: it always settles
declare const MajorityBrand: unique symbol;
type Policy =
  | { readonly _tag: "Ladder"; readonly rungs: readonly Rung[]; readonly last: FinalRung } // telar.std/ladder/1
  | {
      readonly _tag: "Majority";
      readonly seats: readonly [Rung, Rung, ...Rung[]];
      readonly last: FinalRung;
      readonly quorum: number;
      readonly [MajorityBrand]: true; // only majority() builds it
    }; // guild.majority: an answer is a vote when its probability is at or above its rung's threshold
// Refuses quorum outside floor(n/2)+1 ..= n, with n = seats.length.
declare function majority(
  seats: readonly [Rung, Rung, ...Rung[]],
  last: FinalRung,
  quorum: number,
): Policy;

// The answer shape every rung pays, generated per question:
// { option: Literals(question.options), probability, cost, rationale: PersonText, evidence?: NonEmptyArray(StdTypedRef) }
// `evidence` is required exactly when question.requiresEvidence.
declare function judgmentAnswerSchema<O extends string, I>(
  q: Question<O, I>,
): Schema.Codec<JudgmentAnswer<O>>;

// User land: a score, the second answer kind, on telar's judgment-kind seam (T7a §2)
interface ScoreDef<I> {
  readonly id: QuestionId;
  readonly text: PersonText;
  readonly input: Schema.Codec<I>;
  readonly scale?: { readonly min: number; readonly max: number }; // integers, min < max; optional so kind-score-3 (unbounded) holds
  readonly rungs: readonly [FinalRung, ...FinalRung[]]; // a score has no thresholds
  readonly last: FinalRung;
  readonly spread: number;
}
// Answer: { score: Int in scale, cost, rationale: PersonText }; record: [score]. guild.score decides, in this order:
// at the last rung, "decided"; with at least 2 answers and max - min <= spread, "agreed"; otherwise "continue".
// One answer never agrees with itself. The value is the answers, read by queries.
```

Each answer fact is the flat `JudgmentAnswerRecord` of T7a: the common fields plus the kind's `record` fields (`option` and `probability` for a choice, `score` for a score), emitted by one `record-data` value map. `judgmentProtocol(q, policy, { rationale })` takes the rationale schema as a parameter, `PersonText` by default; the vector test passes each vector's own plain string schema.

Each question declares its input type, so a `design-size` judgment admits a Design plan, `clarity` a Brief and `seen` a head with evidence, and telar refuses any other shape at open. A `Question` and a `Majority` policy carry an unexported brand, so `compile-fail.test.ts` proves an object literal of either does not type-check.

The questions guild ships in Milestone B are `design-size` (T8, input: the plan), `result-size` (T8, input: the head), `clarity` (T6), `seen` (T8, `requiresEvidence: true`) and `triage` (T8). Their ladders start conservative. The defaults are thresholds of 0.9 on the cheap rung and 0.8 on the strong rung, and the User is the last rung, except for `clarity`, whose last rung is the strong rung.

**Overrides.** `judgmentProtocol(q, policy)` generates the question's override protocol `<q>-override` in the same call and from the same policy, so the two cannot disagree on rungs. It has `predecessorField: "judgment"` and `predecessorProtocol` the question's judgment protocol, whose open data is pinned to `q.id` and `q.version`. Its engine-managed fields come from the closed judgment case through T8a's `fromPredecessor`: `settled` and `settledRungIndex` (the settling rung's index, recorded by every settle step). Its start state `routing` is a deciding state with one exit per rung `k` below the last: `compare(settledRungIndex eq k)` leads to `overriding-k`. In `overriding-k` there is one answer step per distinct role among the rungs above `k`, with `seatLabel { rung, values: <the labels of those rungs with that role> }` and the answer `{ option: Literals(q.options), rationale: PersonText }`. So each `(state, role)` has one step, as telar's admission requires, two higher rungs of one role share it, only a seat of a higher rung can pay, and the option set is the question's own. An override of a case that settled at the last rung has no exit from `routing` and is refused at open with `NO_DECISION`. A judgment case closes when it settles, so the override follows it as a new case. Several overrides may follow one judgment; the latest closed one is the truth.

**Accuracy.** A prediction is one recorded answer at rung `k` whose probability is at or above rung `k`'s threshold. It is labelled when its judgment has at least one closed override, and its truth is the latest override's option. Accuracy per question, version and rung is correct labelled predictions over labelled predictions. Unlabelled predictions are counted separately as `unlabelled`, never as correct.

## 3. Module Map

```text
modules/protocols/lib/question.ts   QuestionDef, defineQuestion, judgmentAnswerSchema, version hash (canonicalJcs of the lowered definition)
modules/protocols/lib/policy.ts     Rung, FinalRung, Policy union, ladder(), majority()
modules/protocols/lib/score.ts      ScoreDef, defineScore and its answer schema
modules/protocols/lib/judgment.ts   judgmentProtocol(q, policy) with its override, per telar's std judgment contract
modules/protocols/tests/            judgments.test.ts, compile-fail.test.ts
modules/queries/                    owned by T10 (Q1): judgmentAccuracy is defined here, in queries/lib/judgments.ts
scripts/guild-config-plugin.ts     T4's plugin gains fills check:guild.majority and check:guild.score
```

The judgment files live in `modules/protocols`, not in a module of their own. The version hashes the lowered input and `onSettle` holds `EffectDecl`s, and both come from `protocols`. The conversation and outcome protocols open judgments with a question's version, so `protocols` also needs the questions. A separate module on either side of `protocols` would make a cycle.

## 4. Boundaries

| Boundary                      | Single source of truth                                                                                  | Single decode path                                                                                                                                                                                                                         | Conformance test                                                                                                                                                                                                                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Question and policy → spec    | `defineQuestion`, `Policy`                                                                              | `judgmentProtocol` lowers through `lowerEffectSchema` and the builder. No second hand-written protocol                                                                                                                                     | `judgment-vectors.test.ts`: for each input in telar's `std-judgment-vectors.json`, the generator's JCS and hash over `{ checks, protocols, roles, schemas }` equal the vector; `telar check scenario` refuses a tampered `telar.std/ladder/1` threshold count (`CheckEvaluator::admit_literals`) |
| Rung answers (live)           | `judgmentAnswerSchema(q)` lowered into the spec                                                         | telar's `check_answer` (T6a). guild decodes nothing at run time                                                                                                                                                                            | Scenario: a probability of 1.2 is refused with field `/probability`                                                                                                                                                                                                                              |
| Majority and score evaluation | `modules/judgments/lib/policy.ts`, `score.ts`, and `telar.stdio.v1.schema.json#/$defs/checkAnswerValue` | The plugin decodes `call.args` with one Effect Schema per evaluator and encodes `{ holds, evidence? }` through `CheckAnswerWireSchema` (`evidence` omitted or non-empty, never `""`), deterministic per `(evaluator, args)` within a batch | Plugin unit test plus a scenario run with `--plugin guild` that replays plugin-free (`select_step` re-run)                                                                                                                                                                                       |
| Accuracy                      | The trail                                                                                               | `defineQuery` over facts (Q1)                                                                                                                                                                                                              | Query test on the trail of the ladder scenario (PR 4)                                                                                                                                                                                                                                            |

## 5. Invariants as Types

| Type                                                                                                        | Invariant shown in the sketch                                                                             | Failure it rules out                                             |
| ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `Question` unexported brand                                                                                 | Only `defineQuestion` builds one, so `version` is the definition's hash (compile-fail test)               | Text changed while the version stayed                            |
| `QuestionDef.input` codec                                                                                   | The judgment protocol's `input` field has the question's type, admitted by telar at open                  | A size judgment opened on a Brief                                |
| `options: [O, O, ...O[]]` with unique ids                                                                   | At least two options. `defineQuestion` refuses duplicates                                                 | A question with one answer, or an ambiguous option               |
| `FinalRung` has no `threshold`                                                                              | The last rung always settles. telar refuses a batch where none settles (`NO_DECISION`)                    | A ladder that runs out of rungs unsettled                        |
| `Rung.label` and `FinalRung.label` required                                                                 | Every rung, the last included, is a labelled seat, enforced by telar's `seatLabel`                        | Jev answering the strong rung, or a last debt nobody can pay     |
| `judgmentAnswerSchema(q)`                                                                                   | `option` is `Literals(q.options)`. `evidence` is required iff `requiresEvidence`                          | An answer outside the question, a seen judgment without evidence |
| `Majority` brand, built by `majority()`                                                                     | At least two seats and `floor(n/2)+1 <= quorum <= n` (unit test of the refusals)                          | A majority of one, or a quorum no set of seats reaches           |
| `routing` exits by `settledRungIndex`; one step per `(overriding-k, role)` with the higher rungs' label set | Only a higher rung overrides, on the question's own options and version, and telar admits same-role rungs | A correction by the rung it corrects, or a spec telar refuses    |

Threat model: honest mistakes in guild's code and configuration. A seat that answers a confident but wrong option is what calibration measures, not something the type stops.

## 6. Cross-Repo Contracts

| Contract                                                    | Owner                                                                              | Here                                           |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------- |
| std judgment contract and `std-judgment-vectors.json`       | telar (T7a)                                                                        | `judgmentProtocol` conforms, proved by vectors |
| `check:guild.majority`, `check:guild.score` args and answer | telar owns the stdio fill (T7a). guild owns these two evaluators' argument schemas | `scripts/guild-config-plugin.ts`               |
| `judgmentAccuracy` query row                                | guild (this ticket), on T10's `defineQuery`                                        | Read by the maintainer's round later (T16)     |
| Judgment-kind seam (answer shape, outcomes, record map)     | telar (T7a)                                                                        | `defineScore`                                  |
| `fromPredecessor` managed fields                            | telar (T8a)                                                                        | `judgmentProtocol`'s override                  |

## 7. Size Plan

About 2,500 changed lines in 4 PRs, each at most 1,000 and green on `just check` alone. Generated files: compiled specs and scenario JSON are generated at run time ([ADR 0051](../adr/0051-a-change-above-1000-lines-is-judged-for-a-split.md#generated-files-count-apart)), so they are not committed or counted.

| PR  | Scope                                                                                                                                                                                                                                                                  | Est. lines | Proof on its own                                                                                                     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------: | -------------------------------------------------------------------------------------------------------------------- |
| 1   | At the cumulative pin of the [README](README.md#order); lowering of `seatLabel`, `$seat`, `digestOf`, computed `checks`; `bindSeat` with `labels`; `modules/judgments` (question, policy, answer schema); `judgmentProtocol`; vector test                              |       ~850 | Parity with the `choice-struct-3` and `choice-string-1` vectors; `telar check scenario` on a generated judgment spec |
| 2   | Scenarios: ladder with a scripted fake classifier climbing to the strong rung and stopping there; stopping at the cheap rung; a rung answer from a seat without its label refused; answer facts hold question, version, input hash, seat, option, probability and cost |       ~650 | Stories 32, 33 pass in pinned `telar scenario run` with replay                                                       |
| 3   | User land: `majority()` and `defineScore` with their plugin evaluators on the judgment-kind seam; parity with the `kind-score-3` vector; scenarios in `scenarios/config/` (they need the plugin)                                                                       |       ~700 | Stories 34, 36 pass with `--plugin guild`, and replay passes without it                                              |
| 4   | The override in `judgmentProtocol`; `judgmentAccuracy` query on `defineQuery`, as defined under Accuracy in §2; story 35 credited through the query proof of the story gate (README)                                                                                   |       ~500 | Story 35's scenario passes and its query proof holds in the same run                                                 |

## 8. First Failing Tests

1. `judgment-vectors.test.ts`: the generator, given each `choice` vector's rationale schema, equals `choice-struct-3` and `choice-string-1` (PR 1); `defineScore` equals `kind-score-3`, evaluator id `guild.score` included, and story 36 runs its settlement with the plugin (PR 3). guild's own annotated choice, with `PersonText` rationale, is first proved by the PR 2 scenarios at a pin holding T6a 1–3.
2. `guild/story-33-ladder-climbs`: a classifier with probability 0.6 under a 0.9 threshold escalates, the strong rung answers 0.85 over 0.8 and settles, and the User owes nothing (PR 2).
3. `guild/story-32-answer-fact-fields`: the `case-data-recorded` for `answers` holds the expected values of all fields: question, version, input hash, seat id, rung, option, probability and cost (PR 2).
4. `guild/story-33-unlabelled-seat-refused`: a seat of the right role without the rung's label is refused with `WRONG_SEAT_LABEL` (PR 2).
5. `guild/story-34-majority-replaces-ladder`: the same question with `majority(seats, last, 2)` settles after two agreeing seats; `majority(seats, last, 1)` and quorum 4 over three seats are refused at definition (PR 3).
6. `guild/story-36-score-settles-on-disagreement`: after the first rung scores 2, the case is in `asking-1` and the second rung owes a score; it scores 9 with spread 2, the last rung then owes and scores 5, and the case ends in `settled-decided`. Scores 4 and 5 end in `settled-agreed` at the second rung (PR 3).
7. `guild/story-35-override-authority`, on a four-rung ladder (cheap: `reviewer`; mid and strong: one `architect` role; last: `user`) whose spec telar admits: a case settled at rung 0 is overridden by the mid seat and, in a second override, by the strong seat; a case settled at rung 1 refuses the mid seat with `WRONG_SEAT_LABEL` and admits the strong one; an override of a case settled at the last rung is refused at open with `NO_DECISION`; of the two overrides on one case, the latest is truth (PR 4).
8. `judgment-accuracy.test.ts` on story 35's trail: one prediction contradicted by an override and one with no override give accuracy 0 over 1 labelled, with 1 unlabelled (PR 4).

## 9. Out of Scope

- The alert on a drop in accuracy (story 35's alert, T13). Tuning thresholds from data (the maintainer's round, T16).
- Seating ladders on real models and accounts (T12). Milestone B seats are scripted.
- Recording a correction fact for every override. Corrections are T16's ([ADR 0022](../adr/0022-corrections-are-classified-facts.md)).

## 10. Binding Builder Requirements

From design review round 3. Each is binding and proved by its named test.

| Requirement                                                                                                                                                                                                                                                                                         | Test                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A one-rung policy has no higher rung. No override protocol is generated for it, so the spec has none to open, because a `routing` state with no exit is a sink that telar admits rather than a `NO_DECISION`                                                                                        | `guild/story-35-single-rung-override-refused`, in the judgments pack: a closed one-rung judgment and its answer fact, and a spec with no `release-ready-override` (PR 4)                                                                                                                    |
| Role-owned open debts survive a seat move (conductor `m2648` class): whoever owes a decision is a role on a case, never a thread/seat. Closing seat `$cos1` and binding replacement seat `$cos2` while a debt is open moves the open debt to `$cos2`'s `seatDebts` and leaves `$cos1` unable to pay | `guild/story-2-understood-handover` (`modules/scenarios/lib/tracer-pack.ts`, PR 1): after `close-seat $cos1` + `bind-seat $cos2` with an open debt on the case, assert `$cos2`'s `seatDebts` hold the open debt (live and on replay), `$cos1` is refused `SEAT_CLOSED`, and `$cos2` pays it |
