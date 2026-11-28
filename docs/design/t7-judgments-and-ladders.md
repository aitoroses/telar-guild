# T7 Design: Judgments and Ladders

## 1. Goal and Binding Decisions

guild asks closed questions and answers them with ladders of seats, cheapest first. Each answer is a fact, and a later override is the truth that measures accuracy. The policy between seats is replaceable, and a second answer kind (score) is written in user land. Stories 32, 33, 34 and 36, plus the accuracy query of story 35.

Depends on telar T7a (computed checks, seat labels, `$seat`, `digestOf`, std judgment contract). It also needs `defineQuery` for PR 4 (open question Q1 in the [README](README.md)).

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

interface QuestionDef<O extends string> {
  readonly id: QuestionId; // branded, kebab-case
  readonly text: PersonText;
  readonly options: readonly [OptionDef<O>, OptionDef<O>, ...OptionDef<O>[]]; // at least two options
  readonly requiresEvidence: boolean;
  readonly onSettle?: Partial<Record<O, readonly EffectDecl[]>>; // run on settling at o; may read $field.lastRationale
}
interface OptionDef<O extends string> {
  readonly id: O;
  readonly description: OneLine;
}
interface Question<O extends string> extends QuestionDef<O> {
  readonly version: QuestionVersion; // sha256(canonicalJcs(def)); only defineQuestion builds it
}
declare function defineQuestion<const O extends string>(def: QuestionDef<O>): Question<O>; // refuses duplicate option ids

interface Rung {
  readonly role: GuildRole;
  readonly label: RungLabel;
  readonly threshold: Probability;
}
interface FinalRung {
  readonly role: GuildRole;
  readonly label?: RungLabel;
} // no threshold: it always settles
type Policy =
  | { readonly _tag: "Ladder"; readonly rungs: readonly Rung[]; readonly last: FinalRung } // telar.std/ladder/1
  | {
      readonly _tag: "Majority";
      readonly seats: readonly [Rung, Rung, ...Rung[]];
      readonly last: FinalRung;
      readonly quorum: PositiveInt;
    }; // guild.majority

// The answer shape every rung pays, generated per question:
// { option: Literals(question.options), probability, cost, rationale: PersonText, evidence?: NonEmptyArray(StdTypedRef) }
// `evidence` is required exactly when question.requiresEvidence.
declare function judgmentAnswerSchema<O extends string>(
  q: Question<O>,
): Schema.Codec<JudgmentAnswer<O>>;

// User land: a score, the second answer kind
interface ScoreDef {
  readonly id: QuestionId;
  readonly text: PersonText;
  readonly scale: { min: number; max: number };
  readonly seats: readonly [Rung, ...Rung[]];
  readonly spread: number;
} // settle when max - min <= spread
```

The questions guild ships in Milestone B are `size` (T8), `clarity` (T6), `seen` (T8, `requiresEvidence: true`) and `triage` (T8). Their ladders start conservative. The defaults are thresholds of 0.9 on the cheap rung and 0.8 on the strong rung, and the User is the last rung, except for `clarity`, whose last rung is the strong rung.

Overrides: a `judgment-override` protocol (`open → overriding → closed`). It is opened with `predecessorField: "judgment"` naming the closed judgment case, and is answered by a seat of a higher rung or the User with `{ option, rationale }`. A judgment case closes when it settles. The override follows it as a new case, because a closed case stays closed.

## 3. Module Map

```text
modules/judgments/          new, below protocols, above messages
├── index.ts               defineQuestion, Rung, FinalRung, Policy, ladder(), majority(), defineScore, judgmentAnswerSchema, GUILD_QUESTIONS
├── lib/question.ts        QuestionDef, version hash (canonicalJcs and sha256 from the DAG base)
├── lib/policy.ts          Policy union, ladder(), majority()
├── lib/score.ts           ScoreDef and its answer schema
└── tests/judgments.test.ts
modules/protocols/lib/judgment.ts   judgmentProtocol(q, policy) and overrideProtocol(): ProtocolDecl, per telar's std judgment contract
modules/queries/                    owned by T10 (Q1): judgmentAccuracy is defined here, in queries/lib/judgments.ts
scripts/guild-config-plugin.ts     T4's plugin gains fills check:guild.majority and check:guild.score
```

## 4. Boundaries

| Boundary                      | Single source of truth                           | Single decode path                                                                                     | Conformance test                                                                                                                 |
| ----------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| Question and policy → spec    | `defineQuestion`, `Policy`                       | `judgmentProtocol` lowers through `lowerEffectSchema` and the builder. No second hand-written protocol | `judgment-vectors.test.ts`: for each input in telar's `std-judgment-vectors.json`, the generator's JCS and hash equal the vector |
| Rung answers (live)           | `judgmentAnswerSchema(q)` lowered into the spec  | telar's `check_answer` (T6a). guild decodes nothing at run time                                        | Scenario: a probability of 1.2 is refused with field `/probability`                                                              |
| Majority and score evaluation | `modules/judgments/lib/policy.ts` and `score.ts` | The plugin decodes `call.args` with one Effect Schema per evaluator and answers `{ holds, evidence }`  | Plugin unit test plus a scenario that replays without the plugin                                                                 |
| Accuracy                      | The trail                                        | `defineQuery` over facts (Q1)                                                                          | Query test on the trail of the ladder scenario (PR 4)                                                                            |

## 5. Invariants as Types

| Type                                      | Invariant shown in the sketch                                                    | Failure it rules out                                             |
| ----------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `Question.version`                        | Built only by `defineQuestion` from the definition's hash                        | Text changed while the version stayed                            |
| `options: [O, O, ...O[]]` with unique ids | At least two options. `defineQuestion` refuses duplicates                        | A question with one answer, or an ambiguous option               |
| `FinalRung` has no `threshold`            | The last rung always settles                                                     | A ladder that runs out of rungs unsettled                        |
| `Rung.label: RungLabel`                   | Each rung is a labelled seat, enforced by telar's `seatLabel`                    | Jev answering the strong rung                                    |
| `judgmentAnswerSchema(q)`                 | `option` is `Literals(q.options)`. `evidence` is required iff `requiresEvidence` | An answer outside the question, a seen judgment without evidence |
| `Policy` union                            | `Majority.quorum` is a positive integer with at least two seats                  | A majority of one                                                |

Threat model: honest mistakes in guild's code and configuration. A seat that answers a confident but wrong option is what calibration measures, not something the type stops.

## 6. Cross-Repo Contracts

| Contract                                                    | Owner                                                                              | Here                                           |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------- |
| std judgment contract and `std-judgment-vectors.json`       | telar (T7a)                                                                        | `judgmentProtocol` conforms, proved by vectors |
| `check:guild.majority`, `check:guild.score` args and answer | telar owns the stdio fill (T7a). guild owns these two evaluators' argument schemas | `scripts/guild-config-plugin.ts`               |
| `judgmentAccuracy` query row                                | guild (this ticket), on T10's `defineQuery`                                        | Read by the maintainer's round later (T16)     |

## 7. Size Plan

About 2,500 changed lines in 4 PRs, each at most 1,000 and green on `just check` alone. Generated files: compiled specs and scenario JSON are generated at run time (lesson 18), so they are not committed or counted.

| PR  | Scope                                                                                                                                                                                                                                                                  | Est. lines | Proof on its own                                                              |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------: | ----------------------------------------------------------------------------- |
| 1   | Advance the pin to T7a; lowering of `seatLabel`, `$seat`, `digestOf`, computed `checks`; `bindSeat` with `labels`; `modules/judgments` (question, policy, answer schema); `judgmentProtocol`; vector test                                                              |       ~850 | Vector parity; `telar check scenario` on a generated judgment spec            |
| 2   | Scenarios: ladder with a scripted fake classifier climbing to the strong rung and stopping there; stopping at the cheap rung; a rung answer from a seat without its label refused; answer facts hold question, version, input hash, seat, option, probability and cost |       ~650 | Stories 32, 33 pass in pinned `telar scenario run` with replay                |
| 3   | User land: `majority()` and `defineScore` with their plugin evaluators; scenarios in `scenarios/config/` (they need the plugin)                                                                                                                                        |       ~650 | Stories 34, 36 pass with `--plugin guild`, and replay passes without it       |
| 4   | `overrideProtocol`; `judgmentAccuracy` query on `defineQuery`: per question, version and rung, the share of settled answers at or above threshold whose option equals the truth (the override when there is one)                                                       |       ~400 | Query test on the trail of PR 2's scenario plus an override; story 35's query |

## 8. First Failing Tests

1. `judgment-vectors.test.ts`: the generator equals telar's vectors (PR 1).
2. `guild/story-33-ladder-climbs`: a classifier with probability 0.6 under a 0.9 threshold escalates, the strong rung answers 0.85 over 0.8 and settles, and the User owes nothing (PR 2).
3. `guild/story-32-answer-fact-fields`: the `case-data-recorded` for `answers` holds all seven fields (PR 2).
4. `guild/story-34-majority-replaces-ladder`: the same question with `majority({ quorum: 2 })` settles after two agreeing seats (PR 3).
5. `judgment-accuracy.test.ts`: two settled cases, one overridden, give accuracy 0.5 for that rung (PR 4).

## 9. Out of Scope

- The alert on a drop in accuracy (story 35's alert, T13). Tuning thresholds from data (the maintainer's round, T16).
- Seating ladders on real models and accounts (T12). Milestone B seats are scripted.
- Recording a correction fact for every override. Corrections are T16's ([ADR 0022](../adr/0022-corrections-are-classified-facts.md)).
