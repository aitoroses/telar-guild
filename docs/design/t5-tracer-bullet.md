# T5 Design: Tracer Bullet — Conversation -> Outcome -> Closed

> Update ([ADR 0051](../adr/0051-a-change-above-1000-lines-is-judged-for-a-split.md#generated-files-count-apart), garden M-A): generated core scenarios are not committed under `scenarios/core/` and `tracer-bullet.test.ts` is gone. At run time, `scripts/run-suite.ts` materializes `GENERATED_SCENARIO_PACKS` into a git-ignored `.telar/run-*` directory, runs and replays them in pinned `telar`, and deletes the directory on exit.

## 1. Goal and Binding Decisions

Model and execute the end-to-end tracer bullet in `telar-guild`: the User opens a `conversation` with `chief-of-staff`, exchanges typed notes preserved across fresh seat rebinds, proposes admitted typed operations whose authorization class the installation derives (never caller-chosen or prose-selected), orders a child `outcome` routed to the target project's scoped `lead` seat carrying the structured recorded decisions with zero relays, escalates from an open `outcome` by opening a normal `conversation` with a typed scalar `escalationQuestion` while blocking premature parent closure, refuses conversation close with open children while closing cleanly for zero/closed/cancelled children, cascades parent cancellation, resolves exhausted loop bounds from every bounded state (including `closing`), and reads prior ritual context through lineage views.

Covers User Stories 1–7. **Depends on `telar` T5a** (`telar/docs/design/t5a-engine.md`, merged with T4a so the pinned binary retains both T4a and T5a capabilities) and **`telar-guild` T4** (for the final Milestone A `11/64` story gate combining `scenarios/core/` and `scenarios/config/`). The tracer suite proves Stories 1–7 separately in `scenarios/core/`; T5 closes ONLY when both `scenarios/core/` (Stories 1–7) and `scenarios/config/` (Stories 48–51) pass in the pinned T4a+T5a `telar` binary with mandatory restart replay, zero `--allow-unsupported` allowance, and `check-stories.ts --require-milestone A` green at `11/64` (build log L22, F1).

Binding decisions implemented:

- **Seven roles + `user`; hub retired**: `telar-proto#29` decision 6; ADR 0004.
- **Installation-derived authorization from admitted typed operations (F2)**: decisions 6, 29; Story 7; `telar-proto#4`. Every pending decision debt is built from a closed admitted operation whose class is derived statically by the installation (`AskSpend` -> `$literal("money")`, `AskNonReserved` -> `$literal("decide-as-user")`, etc.). `ResolveDecision` supplies only `outcome: "approve" | "reject"` and `rationale` about that pending operation — never a new operative decision or caller-chosen class.
- **Single debt per `(case, role)` with declared answer unions (F21)**: `waiting-on-you` exposes ONE `WaitingOnYouAnswer` union (`UserReply | ResolveDecision`), and `talking` exposes ONE `TalkingAnswer` union — guaranteeing exact 1-to-1 parity between debt enumeration and answer payment.
- **`conversation` protocol, per-scope compiled bounds, and payable bound resolution (F8, F9, build log L20–L21)**: ADR 0008. States `open -> talking <-> waiting-on-you -> closing -> closed`; `maxExchangesPerConversation` (default `50`, `onLimit: "chief-of-staff"`) projected into `cases` via `bound.byField` keyed by `area`; `BoundResolution` (`Hold` | `Abort`) payable from every bounded state including `closing`; universal `no_open_children` closure guard (F17).
- **Std `Brief` via generic validator seam + portable `StdTypedRef` + extensible `NoAck` (F15)**: `Brief` compiles with `validator: "telar.std/brief/1"` validated by `telar-std` at the runner boundary; `StdTypedRef.kind` accepts any non-empty string (`pr`, `case`, `project`, `repo`, ...); T5 uses `{ kind: "none" }` ack.

## 2. Data Shapes

### Portable `StdTypedRef`, `StdBrief`, and `NoAck` (`modules/messages`, F15)

```ts
import * as Schema from "effect/Schema";

export const StdTypedRefSchema = Schema.Struct({
  kind: Schema.NonEmptyString,
  id: Schema.NonEmptyString,
  title: Schema.NonEmptyString,
});
export type StdTypedRef = typeof StdTypedRefSchema.Type;

export const caseRef = (id: string, title: string): StdTypedRef => ({ kind: "case", id, title });
export const projectRef = (id: string, title: string): StdTypedRef => ({
  kind: "project",
  id,
  title,
});
export const repoRef = (id: string, title: string): StdTypedRef => ({ kind: "repo", id, title });

export const StdBriefOptionSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  label: Schema.NonEmptyString,
  consequence: Schema.NonEmptyString,
});

// Compiles to a full TypeSchema::Struct carrying `validator: "telar.std/brief/1"`:
export const StdBriefSchema = Schema.Struct({
  headline: Schema.NonEmptyString,
  context: Schema.NonEmptyString,
  ask: Schema.NonEmptyString,
  options: Schema.NonEmptyArray(StdBriefOptionSchema),
  recommendation: Schema.Struct({
    optionId: Schema.NonEmptyString,
    reason: Schema.NonEmptyString,
  }),
  evidence: Schema.Array(StdTypedRefSchema),
  urgency: Schema.Literals(["low", "normal", "blocking"]),
}).pipe(
  Schema.check(
    Schema.makeFilter(
      (b) => {
        const ids = new Set(b.options.map((o) => o.id));
        return ids.size === b.options.length && ids.has(b.recommendation.optionId);
      },
      { identifier: "StdBriefOptionIntegrity" },
    ),
  ),
);
export type StdBrief = typeof StdBriefSchema.Type;

export const NoAckSchema = Schema.Struct({ kind: Schema.Literal("none") });
export type NoAck = typeof NoAckSchema.Type;
```

### Admitted Typed Operations and Unified State Answer Unions (`modules/messages`, F2, F21)

Neither `Ask` nor `ResolveDecision` accepts a caller-chosen class or free-text operative decision. The installation derives the authorization class strictly from the admitted operation type:

```ts
export const DecisionClassSchema = Schema.Literals([
  "decide-as-user",
  "money",
  "credentials",
  "people",
  "irreversible",
]);
export type DecisionClass = typeof DecisionClassSchema.Type;

// Closed non-reserved operations (installation ALWAYS derives class "decide-as-user"):
export const NonReservedOperationSchema = Schema.Union([
  Schema.TaggedStruct("SetPriority", {
    project: Schema.NonEmptyString,
    level: Schema.Literals(["low", "normal", "high"]),
  }),
  Schema.TaggedStruct("ScheduleWindow", {
    project: Schema.NonEmptyString,
    window: Schema.Literals(["now", "next", "later"]),
  }),
  Schema.TaggedStruct("AcceptScope", {
    project: Schema.NonEmptyString,
    scopeId: Schema.NonEmptyString,
  }),
]);
export type NonReservedOperation = typeof NonReservedOperationSchema.Type;

// Closed reserved operations (installation ALWAYS derives the matching reserved class):
export const ApproveSpendOpSchema = Schema.TaggedStruct("ApproveSpend", {
  budgetRef: Schema.NonEmptyString,
  maxUsd: Schema.Finite.pipe(Schema.check(Schema.isGreaterThan(0))),
});
export const GrantCredentialOpSchema = Schema.TaggedStruct("GrantCredential", {
  secretRef: Schema.NonEmptyString,
  target: Schema.NonEmptyString,
});
export const SendExternalMessageOpSchema = Schema.TaggedStruct("SendExternalMessage", {
  recipientRef: Schema.NonEmptyString,
  channel: Schema.NonEmptyString,
});
export const RemoveContractOpSchema = Schema.TaggedStruct("RemoveContract", {
  contractRef: Schema.NonEmptyString,
});

export const PendingOperationSchema = Schema.Union([
  NonReservedOperationSchema,
  ApproveSpendOpSchema,
  GrantCredentialOpSchema,
  SendExternalMessageOpSchema,
  RemoveContractOpSchema,
]);
export type PendingOperation = typeof PendingOperationSchema.Type;

export const DecisionOutcomeSchema = Schema.Literals(["approve", "reject"]);

export const RecordedDecisionSchema = Schema.Struct({
  operation: PendingOperationSchema,
  outcome: DecisionOutcomeSchema,
  rationale: Schema.NonEmptyString,
  class: DecisionClassSchema,
});
export type RecordedDecision = typeof RecordedDecisionSchema.Type;

// Single declared answer union for `talking` (F21):
export const TalkingAnswerSchema = Schema.Union([
  Schema.TaggedStruct("Note", {
    understood: Schema.NonEmptyString,
    openQuestions: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  }),
  Schema.TaggedStruct("Reply", {
    summary: Schema.NonEmptyString,
    understood: Schema.NonEmptyString,
  }),
  Schema.TaggedStruct("Order", {
    project: Schema.NonEmptyString,
    title: Schema.NonEmptyString,
    doneWhen: Schema.NonEmptyString,
    subtraction: Schema.optionalKey(Schema.NonEmptyString),
  }),
  Schema.TaggedStruct("AskNonReserved", {
    brief: StdBriefSchema,
    operation: NonReservedOperationSchema,
  }),
  Schema.TaggedStruct("AskSpend", {
    brief: StdBriefSchema,
    operation: ApproveSpendOpSchema,
  }),
  Schema.TaggedStruct("AskCredential", {
    brief: StdBriefSchema,
    operation: GrantCredentialOpSchema,
  }),
  Schema.TaggedStruct("AskExternalMessage", {
    brief: StdBriefSchema,
    operation: SendExternalMessageOpSchema,
  }),
  Schema.TaggedStruct("AskIrreversible", {
    brief: StdBriefSchema,
    operation: RemoveContractOpSchema,
  }),
  Schema.TaggedStruct("DecideNonReserved", {
    operation: NonReservedOperationSchema,
    outcome: DecisionOutcomeSchema,
    rationale: Schema.NonEmptyString,
  }),
  Schema.TaggedStruct("DecideSpend", {
    operation: ApproveSpendOpSchema,
    outcome: DecisionOutcomeSchema,
    rationale: Schema.NonEmptyString,
  }),
  Schema.TaggedStruct("DecideCredential", {
    operation: GrantCredentialOpSchema,
    outcome: DecisionOutcomeSchema,
    rationale: Schema.NonEmptyString,
  }),
  Schema.TaggedStruct("DecideExternalMessage", {
    operation: SendExternalMessageOpSchema,
    outcome: DecisionOutcomeSchema,
    rationale: Schema.NonEmptyString,
  }),
  Schema.TaggedStruct("DecideIrreversible", {
    operation: RemoveContractOpSchema,
    outcome: DecisionOutcomeSchema,
    rationale: Schema.NonEmptyString,
  }),
  Schema.TaggedStruct("CloseRequest", {
    reason: Schema.NonEmptyString,
  }),
]);

// Single declared answer union for `waiting-on-you` (F21):
export const WaitingOnYouAnswerSchema = Schema.Union([
  Schema.TaggedStruct("UserReply", {
    reply: Schema.NonEmptyString,
  }),
  Schema.TaggedStruct("ResolveDecision", {
    outcome: DecisionOutcomeSchema,
    rationale: Schema.NonEmptyString,
  }),
]);

export const ReopenRequestSchema = Schema.TaggedStruct("Reopen", { reason: Schema.NonEmptyString });
export const BoundResolutionSchema = Schema.Union([
  Schema.TaggedStruct("Hold", { rationale: Schema.NonEmptyString }),
  Schema.TaggedStruct("Abort", { reason: Schema.NonEmptyString }),
]);
export const OutcomeAnswerSchema = Schema.Union([
  Schema.TaggedStruct("OutcomeResult", { summary: Schema.NonEmptyString }),
  Schema.TaggedStruct("LeadEscalation", {
    title: Schema.NonEmptyString,
    doneWhen: Schema.NonEmptyString,
    area: Schema.NonEmptyString,
    question: Schema.NonEmptyString,
  }),
]);
```

### `conversation` and `outcome` Case Data vs Caller `openData` (`modules/protocols`, F2, F12)

Protocols explicitly separate **caller-initializable `openData`** from **`engineManagedFields`** (enforced live and on replay by T5a; standalone `open` rejects any engine-managed field with `FORBIDDEN_INITIAL_FIELD`):

```ts
// Caller-initializable fields on standalone `open` for `conversation` (compiled as protocol.openData):
export const ConversationOpenDataSchema = Schema.Struct({
  kind: Schema.Literals(["subject", "person", "ritual"]),
  title: Schema.NonEmptyString,
  doneWhen: Schema.NonEmptyString,
  area: Schema.NonEmptyString,
  notes: Schema.Array(Schema.NonEmptyString),
  previousCase: Schema.optionalKey(Schema.NonEmptyString),
});

// Full runtime `conversation` data (protocol.data); engineManagedFields:
//   decisions: { default: [], allowFromParentEffect: false }
//   pendingOperation: { allowFromParentEffect: false }
//   pendingDecisionClass: { allowFromParentEffect: false }
//   escalationQuestion: { allowFromParentEffect: true }
export const ConversationDataSchema = Schema.Struct({
  kind: Schema.Literals(["subject", "person", "ritual"]),
  title: Schema.NonEmptyString,
  doneWhen: Schema.NonEmptyString,
  area: Schema.NonEmptyString,
  escalationQuestion: Schema.optionalKey(Schema.NonEmptyString), // set only by outcome.escalate open-child (F12)
  notes: Schema.Array(Schema.NonEmptyString),
  decisions: Schema.Array(RecordedDecisionSchema), // engine-managed; defaults to []
  pendingOperation: Schema.optionalKey(PendingOperationSchema), // engine-managed
  pendingDecisionClass: Schema.optionalKey(DecisionClassSchema), // engine-managed
  previousCase: Schema.optionalKey(Schema.NonEmptyString),
});

// Caller-initializable fields on standalone `open` for `outcome` (compiled as protocol.openData):
export const OutcomeOpenDataSchema = Schema.Struct({
  project: Schema.NonEmptyString,
  title: Schema.NonEmptyString,
  doneWhen: Schema.NonEmptyString,
});

// Full runtime `outcome` data (protocol.data); engineManagedFields:
//   governingDecisions: { default: [], allowFromParentEffect: true }
//   summary: { allowFromParentEffect: false }
export const OutcomeDataSchema = Schema.Struct({
  project: Schema.NonEmptyString,
  title: Schema.NonEmptyString,
  doneWhen: Schema.NonEmptyString,
  governingDecisions: Schema.Array(RecordedDecisionSchema), // defaults to [] on standalone open; populated only by checked order-outcome open-child
  summary: Schema.optionalKey(Schema.NonEmptyString), // engine-managed
});
```

### `conversation` Transitions (`predecessorField: "previousCase"`, `children: ["outcome"]`)

`conversation` declares **one shared protocol-level budget** `bounds: { exchanges: { max: defaults.maxExchangesPerConversation, byField: { field: "area", values: areaOverrides }, onLimit: "chief-of-staff" } }` compiled strictly into `cases` (ADR 0046, F9). Every exchange/loop-entering transition (`exchange`, `decide-*`, `order-outcome`, `ask-*`, `reopen-close`) references `bound: { ref: "exchanges" }` so all of them share **one** conversation exchange counter; both exits from `waiting-on-you` (`user-answers`, `resolve-pending-decision`) plus `start`, `begin-close`, and `finish` are unbounded (free). Charging the budget on the ask (entering `waiting-on-you`) and keeping both exits from `waiting-on-you` free ensures every cycle passes at least one `exchanges`-counted transition while making it impossible to strand a conversation in `waiting-on-you` or prevent non-abort completion at the limit (even after `Hold`). All `talking` steps use `shape: "talking-answer"` and all `waiting-on-you` steps use `shape: "waiting-on-you-answer"` (F21). `ask-brief` declares payload schema `{ brief: StdBriefSchema }`, every `ask-*` step passes the checked `brief` explicitly via `emit-message(ask-brief, toRole: user, payloadMap: { brief: $answer.brief })`, and `parseLogicLessTemplate` renders `{{field}}` placeholders identically to Rust `ParsedTemplate` (strings verbatim, scalars as JSON, structured values such as `{{brief}}` via RFC 8785 `canonicalJcs`):

| Step                                                                | From -> To                    | Needs                                                                                                                                                                                                         | Effects (`then`)                                                                                                                                                                                                             | Bound                  |
| ------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `start`                                                             | `open` -> `talking`           | none (automatic)                                                                                                                                                                                              | none                                                                                                                                                                                                                         | —                      |
| `exchange`                                                          | `talking` -> `talking`        | `answer([chief-of-staff], talking-answer, [Note, Reply])`                                                                                                                                                     | `record-data(append, notes, fromAnswerField: understood)`                                                                                                                                                                    | `{ ref: "exchanges" }` |
| `decide-non-reserved`                                               | `talking` -> `talking`        | `answer([user, chief-of-staff], talking-answer, [DecideNonReserved])` + `authorization(class: "decide-as-user")`                                                                                              | `record-data(append, decisions, valueMap: { operation: $answer.operation, outcome: $answer.outcome, rationale: $answer.rationale, class: $literal("decide-as-user") })`                                                      | `{ ref: "exchanges" }` |
| `decide-money`                                                      | `talking` -> `talking`        | `answer([user, chief-of-staff], talking-answer, [DecideSpend])` + `authorization(class: "money")`                                                                                                             | `record-data(append, decisions, valueMap: { ..., class: $literal("money") })`                                                                                                                                                | `{ ref: "exchanges" }` |
| `decide-credentials` / `decide-people` / `decide-irreversible`      | `talking` -> `talking`        | `answer([user, chief-of-staff], talking-answer, [DecideCredential \| DecideExternalMessage \| DecideIrreversible])` + matching reserved `authorization(class)`                                                | `record-data(append, decisions, valueMap: { ..., class: $literal(<reserved>) })`                                                                                                                                             | `{ ref: "exchanges" }` |
| `order-outcome`                                                     | `talking` -> `talking`        | `answer([chief-of-staff], talking-answer, [Order])`                                                                                                                                                           | `open-child(outcome, forRole: lead, seatScopeFromField: "project", dataMap: { project: $answer.project, title: $answer.title, doneWhen: $answer.doneWhen, governingDecisions: $field.decisions })`                           | `{ ref: "exchanges" }` |
| `ask-non-reserved`                                                  | `talking` -> `waiting-on-you` | `answer([chief-of-staff], talking-answer, [AskNonReserved])`                                                                                                                                                  | `record-data(set, pendingOperation, value: $answer.operation)` + `record-data(set, pendingDecisionClass, value: $literal("decide-as-user"))` + `emit-message(ask-brief, toRole: user, payloadMap: { brief: $answer.brief })` | `{ ref: "exchanges" }` |
| `ask-money` / `ask-credentials` / `ask-people` / `ask-irreversible` | `talking` -> `waiting-on-you` | `answer([chief-of-staff], talking-answer, [AskSpend \| AskCredential \| AskExternalMessage \| AskIrreversible])`                                                                                              | `record-data(set, pendingOperation, value: $answer.operation)` + `record-data(set, pendingDecisionClass, value: $literal(<reserved>))` + `emit-message(ask-brief, toRole: user, payloadMap: { brief: $answer.brief })`       | `{ ref: "exchanges" }` |
| `user-answers`                                                      | `waiting-on-you` -> `talking` | `answer([user], waiting-on-you-answer, [UserReply])`                                                                                                                                                          | `record-data(append, notes, fromAnswerField: reply)`                                                                                                                                                                         | —                      |
| `resolve-pending-decision`                                          | `waiting-on-you` -> `talking` | `answer([user, chief-of-staff], waiting-on-you-answer, [ResolveDecision])` + `authorization(classFromCaseField: "pendingDecisionClass", allowed: [decide-as-user, money, credentials, people, irreversible])` | `record-data(append, decisions, valueMap: { operation: $field.pendingOperation, outcome: $answer.outcome, rationale: $answer.rationale, class: $field.pendingDecisionClass })`                                               | —                      |
| `begin-close`                                                       | `talking` -> `closing`        | `answer([user, chief-of-staff], talking-answer, [CloseRequest])`                                                                                                                                              | none                                                                                                                                                                                                                         | —                      |
| `reopen-close`                                                      | `closing` -> `talking`        | `answer([user, chief-of-staff], reopen-request)`                                                                                                                                                              | none                                                                                                                                                                                                                         | `{ ref: "exchanges" }` |
| `finish`                                                            | `closing` -> `closed`         | `children(condition: "ended", allowEmpty: true)` (all child protocols, F17)                                                                                                                                   | none                                                                                                                                                                                                                         | —                      |

### Tracer-Bullet `outcome` Transitions (`children: ["conversation"]`, F12, F17)

All `ordered` steps use `shape: "outcome-answer"` (F21):

| Step       | From -> To             | Needs                                                                                                | Effects (`then`)                                                                                                                                                                                                                                                  | Bound                         |
| ---------- | ---------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `escalate` | `ordered` -> `ordered` | `answer([lead], outcome-answer, [LeadEscalation])`                                                   | `open-child(conversation, forRole: chief-of-staff, dataMap: { kind: $literal("subject"), title: $answer.title, doneWhen: $answer.doneWhen, area: $answer.area, escalationQuestion: $answer.question, notes: $literal([]) })` (engine initializes `decisions: []`) | project-scoped `maxExchanges` |
| `complete` | `ordered` -> `closed`  | `answer([lead], outcome-answer, [OutcomeResult])` + `children(condition: "ended", allowEmpty: true)` | `record-data(set, summary, fromAnswerField: summary)`                                                                                                                                                                                                             | —                             |

## 3. Module Map

```text
telar-guild/modules/
├── messages/
│   ├── index.ts                 # Public surface: StdTypedRef, helpers, StdBrief, NoAck, PendingOperation, RecordedDecision, TalkingAnswer, WaitingOnYouAnswer, OutcomeAnswer, defineMessageKind
│   ├── lib/
│   │   ├── refs.ts              # Portable StdTypedRef + caseRef/projectRef/repoRef helpers
│   │   ├── brief.ts             # StdBrief schema emitting validator: "telar.std/brief/1"
│   │   ├── template.ts          # Logic-less {{field}} parser & renderer
│   │   └── kinds.ts             # Closed PendingOperation schemas, TalkingAnswer, WaitingOnYouAnswer, OutcomeAnswer, BoundResolution
│   └── tests/
│       └── messages.test.ts     # Logic-less template, shared std-brief-parity.json ("pr" ref + bad optionId)
├── protocols/
│   ├── index.ts                 # Adds: roles, classes, conversation, outcome (tracer), guildInstallation
│   ├── lib/
│   │   ├── roles.ts             # 7 roles + user with ADR 0027 defaults
│   │   ├── classes.ts           # 4 reserved classes + decide-as-user + work
│   │   ├── conversation.ts      # conversation protocol with operation-derived classes, unified answer unions, area-scoped bound.byField
│   │   ├── outcome.ts           # outcome protocol with scalar escalationQuestion open-child & open-child completion guard
│   │   └── guild.ts             # guildInstallation(config) projecting resolved area/project bounds into cases and seating/caps/grants into roster
│   └── tests/
│       └── guild-spec.test.ts   # Two different area bounds in one spec, model edit preserves casesHash, bound edit changes casesHash
└── scenarios/
    └── tests/
        └── tracer-bullet.test.ts # Emits Stories 1-7 + edge proofs to scenarios/core/, runs pinned `telar scenario run scenarios/core/`, activates Milestone A story gate
```

## 4. Test Seam and T5's First Scenarios (`scenarios/core/`)

Every scenario starts from `testConfig()`, links its `StoryId`, and passes pinned `telar scenario run scenarios/core/` (exit `0`, mandatory restart replay, zero `--allow-unsupported`):

1. **Story 1 (`guild/story-1-conversation-context`, `stories: ["story-1"]`)**: User opens a `subject` conversation; exchanges replies with `chief-of-staff`; closes with zero children (`allowEmpty: true` -> `closed`); `notes` and `decisions` preserved through replay.
2. **Story 2 (`guild/story-2-understood-handover`, `stories: ["story-2"]`, F12)**: `chief-of-staff` seat `$cos1` records two exchanges (`Note`); host executes `close-seat $cos1` and `bind-seat` (`binding: "case"`) -> `$cos2`; asserts `expect.views["$cos2"].caseData["$c1"].notes` contains both notes in order (live and after replay).
3. **Story 3 (`guild/story-3-order-to-lead-no-relay`, `stories: ["story-3"]`, F12, F16)**: Two projects (`alpha`, `beta`) with scope-bound leads (`$lead_alpha`, `$lead_beta`) plus a case-bound lead on an unrelated outcome `$o_other`. User records `DecideNonReserved { operation: { _tag: "AcceptScope", project: "beta", scopeId: "v2-api" }, outcome: "approve", rationale: "..." }`; `chief-of-staff` submits `Order { project: "beta", title: "Ship v2", doneWhen: "tests green" }`. Asserts:
   - Child `$o1` opens with `scope: "beta"` and `governingDecisions` containing the structured `RecordedDecision` (`operation: AcceptScope`, `outcome: "approve"`, `class: "decide-as-user"`).
   - `seatDebts["$lead_beta"]` lists `$o1`; `seatDebts["$lead_alpha"]` is `[]`; zero relay messages in trail.
   - `$lead_alpha` (wrong scope) and `$lead_other` (wrong case) fail with `SEAT_NOT_ELIGIBLE`.
   - `expect.views["$lead_beta"].caseData["$o1"].governingDecisions` exposes the structured decision; `$lead_beta` pays `OutcomeResult`; `$o1` closes; parent closes cleanly via `ChildEnded { Closed }`.
4. **Story 4 (`guild/story-4-lead-question-via-conversation`, `stories: ["story-4"]`, F12, F17, F21)**: Starts from existing open `outcome` `$o1` (`scope: "alpha"`) with `$lead_alpha` seated. `$lead_alpha` submits `LeadEscalation { title, doneWhen, area, question: "Should we drop v1?" }`, opening child `conversation` `$c_esc` at normal `start` (`open -> talking`). Asserts:
   - `$cos_esc` bound to `$c_esc` sees `expect.views["$cos_esc"].caseData["$c_esc"].escalationQuestion == "Should we drop v1?"` and `notes == []` **before** sending `Ask` (F12).
   - `$lead_alpha` attempting `OutcomeResult` on `$o1` while `$c_esc` is open is refused (`OPEN_CHILDREN_REMAIN`, F17).
   - `$cos_esc` answers `AskNonReserved { brief, operation: { _tag: "AcceptScope", project: "alpha", scopeId: "drop-v1" } }` on `$c_esc` -> `waiting-on-you` + `ask-brief` message to `user` carrying the checked `brief` payload; assert the recorded `message-recorded` fact's exact `rendered` output (not just message existence).
   - Exact debt assertion (F21): `debts["$c_esc"].user` is ONE debt `{ shape: "waiting-on-you-answer", variants: ["ResolveDecision", "UserReply"] }`, while `debts["$o1"]` has ZERO `user` debt.
   - User pays `UserReply` -> discharges the `waiting-on-you-answer` debt cleanly (moves to `talking`), `$c_esc` closes -> `$lead_alpha` now completes `$o1` to `closed`.
5. **Story 5 (`guild/story-5-refuse-close-with-open-outcome`, `stories: ["story-5"]`, F8)**: Tests open child blocking `closing -> closed`, closed child completing parent, cancelled child (`ordered`, `Cancelled`) completing parent via `ChildEnded { Cancelled }`, and parent cancellation cascading atomically to open child.
6. **Story 6 (`guild/story-6-ritual-series`, `stories: ["story-6"]`, F12)**: Closed ritual `$r1` with notes and decisions -> `$r2` opens with `previousCase: "$r1"` -> `$cos_r2` view exposes `$r1` in `visibleCases` and reads `$r1`'s `notes` and `decisions`.
7. **Story 7 (`guild/story-7-decide-away-and-reserved-guard`, `stories: ["story-7"]`, F2, F21)**: Tests all eight cases cleanly (respecting BN3):
   - Standalone `open` on `conversation` attempting to seed `decisions` with a forged `ApproveSpend` approval (or `pendingOperation`/`pendingDecisionClass`) -> refused (`FORBIDDEN_INITIAL_FIELD`, zero facts emitted).
   - Standalone `open` on `outcome` attempting to seed `governingDecisions` with a forged `ApproveSpend` approval -> refused (`FORBIDDEN_INITIAL_FIELD`, zero facts emitted; Story 3 remains the positive proof that an authorized decision flows via the checked `order-outcome` effect).
   - Case-bound `$lead_on_c1` (`binding: "case", role: "lead", case: "$c1"`) submitting `Note` on `$c1` -> `WRONG_ROLE`.
   - `chief-of-staff` attempting to submit reserved `ApproveSpend` inside the delegated `AskNonReserved` or `DecideNonReserved` path -> refused (`INVALID_ANSWER_SHAPE`, zero authorized decision recorded).
   - `chief-of-staff` asks `AskSpend { brief, operation: { _tag: "ApproveSpend", budgetRef: "infra-q4", maxUsd: 500 } }` on `$c1` -> pins `pendingDecisionClass: "money"`; host sets `role-availability(user, false)`; `chief-of-staff` submits `ResolveDecision { outcome: "approve", rationale: "..." }` -> `UNAUTHORIZED_CLASS` (state stays `waiting-on-you`, debt `{ shape: "waiting-on-you-answer", variants: ["ResolveDecision", "UserReply"] }` remains open).
   - On a second conversation `$c2` in `talking` while User is away, `chief-of-staff` submits direct `DecideSpend` -> `UNAUTHORIZED_CLASS`.
   - On `$c2`, `chief-of-staff` asks `AskNonReserved { brief, operation: { _tag: "SetPriority", project: "alpha", level: "high" } }` -> pins `pendingDecisionClass: "decide-as-user"`; while User is away, `chief-of-staff` submits `ResolveDecision { outcome: "approve", rationale: "..." }` -> succeeds (`waiting-on-you -> talking`), discharges `waiting-on-you-answer`, and records `AuthorizationRecorded { class: "decide-as-user", by_role: "chief-of-staff", on_behalf_of: "user" }` + structured `RecordedDecision`.
   - Authenticated `user` seat submits `ResolveDecision { outcome: "approve", rationale: "..." }` on `$c1`'s `ApproveSpend` debt -> succeeds, discharges `waiting-on-you-answer`, and records `AuthorizationRecorded { class: "money", by_role: "user" }` + structured `RecordedDecision`.
8. **Shared-budget per-scope bounds (mixed variants + `closing` limit) + Brief parity (`scenarios/core/`, F8, F9, F15)**:
   - **`guild/per-scope-bounds-and-closing-limit`**: one installation with `area alpha = 2` and `area beta = 50`:
     - `alpha` case A seeds child `$o1` before exhaustion via `order-outcome` (unit `1/2`), spends unit `2/2` on `ask-non-reserved` (entering `waiting-on-you` at the limit), exits `waiting-on-you` freely via `user-answers` (`UserReply`, counter stays `2/2`), enters `closing` freely via `begin-close` with open child `$o1`, and attempts `reopen-close` -> **refused with `BOUND_REACHED`** across mixed exchange variants -> `chief-of-staff` pays `BoundResolution::Hold` -> `$o1` closes -> parent finishes cleanly to `closed` (non-abort completion at the limit);
     - `alpha` case B spends unit `1/2` on `exchange` (`Note`), spends unit `2/2` on `ask-non-reserved`, exits `waiting-on-you` freely via `resolve-pending-decision` (counter stays `2/2`), attempts a next `exchange` -> **refused with `BOUND_REACHED`** -> `chief-of-staff` pays `BoundResolution::Hold` -> `begin-close` -> `finish` -> `closed` (non-abort completion from `talking` at the limit);
     - `beta` passes exchange 3 cleanly (`beta = 50`).
   - **`guild/brief-validator-parity`**: `AskNonReserved` with invalid `recommendation.optionId` fails with `INVALID_ANSWER_SHAPE`; `AskNonReserved` with `StdTypedRef { kind: "pr", ... }` succeeds and emits an `ask-brief` message with asserted `rendered` text.

## 5. What T5 Keeps Out

- No full `outcome` pipeline (`designing`, `shaped`, `building`, blind readings, CI merge gate, `seen` belong to T6+).
- No live execution of `ApproveSpend` or other world actions (T5 proves typed operation classification and authorization recording only).
- No live LLM seating, `bb` client, desk panels, clarity judgment (Story 42), or notification/custom-ack delivery (Story 10).
- No `hub`, `notice`, `callback`, `tell`, `wake`, `card`, or `lane` words anywhere in code or messages (ADR 0004, ADR 0006).

## 6. Builder Notes

- **BN3:** Use a case-bound lead seat (`binding: "case", role: "lead", case: "$c1"`) on the tested conversation for the `WRONG_ROLE` example in Story 7 (a scope-bound `$lead_alpha` would fail the earlier eligibility check before reaching role precedence). Use a distinct conversation (`$c2`) or return to `talking` before testing `DecideSpend`, since no `DecideSpend` edge leaves `waiting-on-you`.
- **N6 (`GuildRole` scope, `StdBrief` refinement, `ask-brief` payload & rendered assertion):** `GuildRole` constrains `RoleName` declarations, not `StepName`. `StdBriefSchema` is an Effect schema refinement (decoded with `{ onExcessProperty: "error" }`), not an opaque TS wrapper; keep `Brief` field shape and option integrity explicit via `telarValidator: "telar.std/brief/1"` and shared `std-brief-parity.json` fixtures. Ensure every `ask-*` step passes the checked `brief` explicitly via `payloadMap` into `emit-message(ask-brief, ...)` and assert the recorded `rendered` output in Story 4 and `brief-validator-parity`.
- Exact `template` wording for `ask-brief` and other T5 message kinds (using only `{{field}}` placeholders checked by `defineMessageKind`) is settled inside T5 with `messages.test.ts`.
- Enabling `--require-milestone A` in `justfile` happens in T5 PR 4 (after T4 has merged `scenarios/config/` and `scripts/guild-config-plugin.ts`), consuming the combined passing `RunReport` from both `scenarios/core/` (Stories 1–7) and `scenarios/config/` (Stories 48–51) through the pinned T4a+T5a `telar` binary.

## 7. Boundaries

Every Effect 4 schema, template, configuration projection, and cross-repo wire fixture has one source of truth so TypeScript definitions and compiled `telar.spec/1` JSON cannot drift.

| Boundary                                                                      | Outside data / cross-repo seam                                                                                                                             | Single source of truth                                                                                                                                                                                    | Single decode / compile path                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Conformance test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Effect 4 schemas -> `telar.spec/1` `TypeSchema`**                           | Message, answer, operation, and case-data schemas lowered into `telar.spec/1` JSON                                                                         | Effect 4 Schemas in `modules/messages` and `modules/protocols` (never a second hand-written `TypeSchema` copy) + `telar.spec.v1.schema.json` (with `exclusiveMin`/`exclusiveMax` on `TypeSchema::Number`) | One pure `lowerEffectSchema(schema)` compiler in `modules/protocols` walks Effect 4's `Schema.AST` with exact supported rules: `String` (`nonEmpty`, `brand`; reject regex/maxLength), `Number` (`Finite` required; `isInt` -> `integer`, `isGreaterThanOrEqualTo` -> `min`, `isLessThanOrEqualTo` -> `max`, `isGreaterThan` -> `exclusiveMin`, `isLessThan` -> `exclusiveMax`, `brand`; reject other numeric filters), `Boolean`, `Literal` (`string \| number \| boolean`), `Literals` -> `enum`, `Array` (`nonEmpty`), `Struct` (`optionalKey` -> `optional: true`; custom `Schema.makeFilter` requires explicit `telarValidator: ValidatorId`), `Union` (recursively flattens nested `Union` members such as `NonReservedOperationSchema` inside `PendingOperationSchema`, requires every leaf to be a `_tag`-discriminated `Struct` with unique `_tag` values -> `{ kind: "union", tag: "_tag", variants }`), and `Ref`. Any unsupported AST node or unannotated filter throws loudly. TS parity decoding uses `{ onExcessProperty: "error" }` to match Rust's unknown-field rejection. | `lower-schema.test.ts` compiles every T5 schema through `lowerEffectSchema` -> `compileSpec` -> pinned T4a+T5a `telar check scenario`, and proves **runtime** TS/Rust parity through **`telar scenario run`** (not just `check scenario`) at: `ApproveSpend.maxUsd = 0` (rejected by both), smallest accepted positive value (`Number.MIN_VALUE` and `0.01`, accepted by both), nested `NonReservedOperation` variants (`SetPriority`, `ScheduleWindow`, `AcceptScope`) inside `PendingOperation`, unknown extra key on `ResolveDecision` (rejected by both), and unsupported-filter compile refusal. |
| **`StdBrief` parity (`"telar.std/brief/1"`)**                                 | `Brief` payloads validated in TS (`StdBriefSchema`) and in Rust (`telar-std::brief::BriefValidator`)                                                       | `StdBriefSchema` (annotated with `telarValidator: "telar.std/brief/1"`, decoded with `{ onExcessProperty: "error" }`) + shared `telar/docs/design/examples/std-brief-parity.json` fixture                 | `lowerEffectSchema` emits `validator: "telar.std/brief/1"` on the lowered `StdBrief` struct. `StdBriefSchema` is the sole TS decoder; `telar-std::brief::BriefValidator` enforces the identical option-ID uniqueness and recommendation-membership checks in Rust.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `messages.test.ts` runs every case of `std-brief-parity.json` through `StdBriefSchema` (`{ onExcessProperty: "error" }`), and `guild/brief-validator-parity` exercises the same valid (`"pr"` ref) and invalid (`recommendation.optionId`) payloads in pinned `telar scenario run` (proving runtime validation, not just admission).                                                                                                                                                                                                                                                                  |
| **Logic-less message templates**                                              | `template` strings paired with message payload schemas in `defineMessageKind`                                                                              | `defineMessageKind({ name, payloadSchema, template, ack })` in `modules/messages`                                                                                                                         | `parseLogicLessTemplate(template, payloadSchema)` parses `{{field}}` placeholders once, rejects logic syntax (`{{#...}}`), unclosed braces, or undeclared field names, and produces both the TS renderer and the `telar.spec/1` `MessageDecl`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `messages.test.ts` testing valid rendering, undeclared `{{missing}}` rejection, logic-tag rejection, and unclosed-brace rejection, plus pinned `telar scenario run` asserting recorded `ask-brief` `rendered` output.                                                                                                                                                                                                                                                                                                                                                                                 |
| **`AdmittedGuildConfig` -> `CompiledSpec` (`guildInstallation`)**             | Resolved area/project bounds and operational seating/caps entering `telar.spec/1`                                                                          | `AdmittedGuildConfig` from T4's `admitGuildConfig`                                                                                                                                                        | `guildInstallation(config: AdmittedGuildConfig)` is the sole projection: resolves area/project `maxExchangesPerConversation` into `cases` (`protocol.bounds.exchanges` with `byField`), and projects `seating`, `accounts[*].cap`, `spendCapUsd`, and `grants` into `roster`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `guild-spec.test.ts` proving seating-only edits change `rosterHash` while preserving `casesHash`, bound-only edits change `casesHash` while preserving `rosterHash`, and the compiled spec passes pinned `telar check scenario`.                                                                                                                                                                                                                                                                                                                                                                      |
| **Compiled tracer scenarios (`scenarios/core/`) & combined Milestone A gate** | Stories 1–7 (`scenarios/core/`) and T4 Stories 48–51 (`scenarios/config/`) executed in pinned T4a+T5a `telar scenario run` and gated by `check-stories.ts` | `telar.scenario.v1.schema.json` + merged T4a+T5a `telar` binary (`telar-pin.json`) + T3 `STORY_INVENTORY`                                                                                                 | `ScenarioBuilder` emits `scenarios/core/` checked and executed exclusively by pinned `telar scenario run` (no plugins, mandatory replay, zero `--allow-unsupported`). `scripts/run-scenarios.ts` runs both `scenarios/core/` (no plugins) and T4's `scenarios/config/` (`--plugin guild`) into one combined `RunReport`, and `scripts/check-stories.ts --require-milestone A` credits only `status: "passed"` entries from that real combined run (no synthetic reports, no skipped plugin runs).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `tracer-bullet.test.ts` proves Stories 1–7 (7/64 core stories) + mixed-variant bound exhaustion + `Brief` parity via the 9 `scenarios/core/` files. The CI Milestone A gate (`scripts/run-scenarios.ts` -> `scripts/check-stories.ts --require-milestone A`, depending on T4) proves `11/64` Milestone A stories (1–7 from `core/` + 48–51 from `config/`) exit `0`.                                                                                                                                                                                                                                  |

## 8. Invariants as Types

Types prevent retired role names, forged classes, delegated reserved classes, and drift between caller `openData` and `engineManagedFields`:

| Type                                                               | Owner               | Invariants enforced at construction                                                                                                                                                                                                                                                                                                        | Unrepresentable failure class                                                                                                      |
| ------------------------------------------------------------------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `GuildRole`                                                        | `modules/protocols` | Closed literal union of the 7 guild roles + `"user"` (constrains `RoleName` declarations; retired vocabulary in step/state names is checked by lint/spec tests)                                                                                                                                                                            | Retired role words (`hub`, `conductor`, `topic`, `lane`, `card`) in role declarations                                              |
| `NonReservedClass` vs `ReservedClass`                              | `modules/protocols` | `NonReservedClass = "decide-as-user"`; `ReservedClass = "money" \| "credentials" \| "people" \| "irreversible"`; `defineReservedClass` accepts no `delegatedWhenAway` argument                                                                                                                                                             | Accidentally granting away-delegation to a reserved class                                                                          |
| `PendingOperation` & typed `Ask*` / `Decide*` variants             | `modules/messages`  | Closed union of admitted operations (nested `NonReservedOperationSchema` flattened by `lowerEffectSchema`); each `Ask*`/`Decide*` variant narrows `operation` to its exact subtype (`AskSpend` -> `ApproveSpendOp`, `AskNonReserved` -> `NonReservedOperation`); exhaustive `operationClass(op)` maps every variant to its `DecisionClass` | Routing a reserved operation through a non-reserved step or letting a caller supply an arbitrary class string                      |
| `ResolveDecision`                                                  | `modules/messages`  | Carries only `{ _tag: "ResolveDecision", outcome: "approve" \| "reject", rationale: NonEmptyString }` — zero `operation` or `class` field, decoded with `{ onExcessProperty: "error" }`                                                                                                                                                    | Responder rewriting the pending operation, choosing its authorization class, or smuggling extra fields                             |
| `ProtocolFieldTable` (`openData` + `engineManagedFields` + `data`) | `modules/protocols` | One declaration table per protocol tagging each field `{ owner: "caller" }` or `{ owner: "engine", default?, allowFromParentEffect }`, deriving `ConversationOpenData`/`ConversationData`/`engineManagedFields` and `OutcomeOpenData`/`OutcomeData`/`engineManagedFields` together                                                         | Drift between `openData`, `data`, and `engineManagedFields`, or accidentally exposing an engine-managed field to standalone `open` |
| `TalkingAnswer`, `WaitingOnYouAnswer`, `OutcomeAnswer`             | `modules/messages`  | Single closed tagged union per `(state, role)` with disjoint `_tag` variants                                                                                                                                                                                                                                                               | Competing debt shapes on one state/role or mismatch between debt enumeration and payment                                           |
| `ParsedMessageTemplate<Payload>`                                   | `modules/messages`  | Parsed placeholder tokens checked against `keyof Payload & string` at compile time and runtime                                                                                                                                                                                                                                             | Undeclared `{{field}}` placeholders or template logic                                                                              |
| `StdBriefSchema`                                                   | `modules/messages`  | Effect schema refinement enforcing non-empty `options`, unique `options[*].id`, `recommendation.optionId` in `options`, excess-property rejection (`{ onExcessProperty: "error" }`), and `telarValidator: "telar.std/brief/1"` (verified against `std-brief-parity.json`; not claimed as an opaque TS type)                                | Invalid Brief accepted at TS decode or compiled without its `telar-std` validator ID                                               |
| `NoAck`                                                            | `modules/messages`  | `{ readonly kind: "none" }` tagged object                                                                                                                                                                                                                                                                                                  | Freezing acks as a bare boolean                                                                                                    |

## 9. Size Plan

Estimated total: **~3,450 changed lines** across **4 dependency-ordered PRs**, each at most 1,000 changed lines and independently green on `just check`:

| PR    | Scope                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Est. changed lines | Independent proof (`just check`)                                                                                                                                                                                                                                |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1** | Advance `telar-pin.json` and CI provisioning to the merged `telar` commit carrying **both T4a and T5a** (retaining `--plugin` support for `scenarios/config/` alongside T5a admission, `exclusiveMin`/`exclusiveMax`, shared `protocol.bounds`, and `telar-std/brief/1`); extend `modules/protocols` `TypeSchema` AST with `exclusiveMin`/`exclusiveMax`; `modules/messages` (`refs.ts`, `brief.ts`, `template.ts`, `kinds.ts`, `index.ts`); `modules/protocols` `lowerEffectSchema` compiler (exact rules including `exclusiveMin`/`exclusiveMax` and recursive nested-union flattening); `messages.test.ts` (`std-brief-parity.json` + `bound-resolution-parity.json`); and `lower-schema.test.ts` | ~900               | Template, Brief/BoundResolution parity, and **runtime** TS/Rust parity via pinned `telar scenario run` (at `maxUsd = 0`, smallest positive float, nested `NonReservedOperation` variants, unknown key on `ResolveDecision`, and invalid `Brief`) green          |
| **2** | Extend `modules/protocols` protocol/step builders and `cases` emission with `protocol.bounds` and `step.bound: { ref }`; `modules/protocols` (`roles.ts`, `classes.ts`, `conversation.ts` using shared `protocol.bounds.exchanges` + explicit `ask-brief` `payloadMap`, `outcome.ts`, `guild.ts` `guildInstallation(AdmittedGuildConfig)`, `index.ts`) + `guild-spec.test.ts`                                                                                                                                                                                                                                                                                                                        | ~900               | `casesHash`/`rosterHash` separation, shared `bounds.exchanges` with two-area `byField`, and pinned `telar check scenario` green                                                                                                                                 |
| **3** | `scenarios/core/` Stories 1–4 (`story-1-conversation-context`, `story-2-understood-handover`, `story-3-order-to-lead-no-relay`, `story-4-lead-question-via-conversation` asserting `ask-brief` `rendered` output) + test harness                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ~750               | Stories 1–4 pass pinned `telar scenario run` with mandatory replay and zero `--allow-unsupported`                                                                                                                                                               |
| **4** | `scenarios/core/` Stories 5–7 + `per-scope-bounds-and-closing-limit` (proving mixed-variant exhaustion across `order-outcome` + `ask-*` + `reopen-close` and `exchange` + `ask-*` with free `waiting-on-you` exits and non-abort completion at the limit) + `brief-validator-parity`, plus (with T4 merged) enabling `--require-milestone A` in `justfile` / CI consuming the combined passing manifest of `scenarios/core/` and `scenarios/config/`                                                                                                                                                                                                                                                 | ~900               | `tracer-bullet.test.ts` proves Stories 1–7 (9 `scenarios/core/` files); combined `run-scenarios.ts` (core + T4 config plugin) -> `check-stories.ts --require-milestone A` passes `11/64` Milestone A stories with zero synthetic reports or skipped plugin runs |

## 10. Decided Cross-Slice Contracts

- **OQ2 (Decided, shared with `telar` T5a):** `bound-resolution` uses the published built-in wire shape `{ "_tag": "Hold", "rationale": "<non-empty>" }` | `{ "_tag": "Abort", "reason": "<non-empty>" }` (solely for `shape: "bound-resolution"`, without reserving `Hold`/`Abort` globally) verified by a shared parity fixture alongside `std-brief-parity.json`, `Fact::BoundResolved` stores `note: NonEmptyString`, and `debtExpect.reason` / `seatDebts[*].reason` in `telar.scenario.v1.schema.json` is a closed enum (currently `["bound-reached"]`, not a literal) so future debt reasons extend without a format change.
- **F7/F8/F13 Schema Contracts (Decided, shared with `telar` T5a PR 1):** `TypeSchema::Number` optional `exclusiveMin`/`exclusiveMax` (preserving `ApproveSpend.maxUsd > 0` exactly) and `protocol.bounds` + `step.bound: { ref }` (encoding one shared `exchanges` budget across all conversation exchange transitions per ADR 0046) enter `telar-guild` here in T5 when its pin advances to T5a, keeping T3 strictly on the T2 wire contract.
