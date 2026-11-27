# T5 Design: Tracer Bullet — Conversation -> Outcome -> Closed

## 1. Goal and Binding Decisions

Model and execute the end-to-end tracer bullet in `telar-guild`: the User opens a `conversation` with `chief-of-staff`, exchanges typed notes preserved across fresh seat rebinds, records decisions whose authorization class comes strictly from the outstanding debt or typed operation (never prose), orders a child `outcome` routed to the target project's scoped `lead` seat carrying the recorded governing decisions with zero relays, escalates from an open `outcome` by opening a normal `conversation` that prevents the parent outcome from closing early, refuses conversation close with open children while closing cleanly for zero/closed/cancelled children, cascades parent cancellation, resolves exhausted loop bounds from every bounded state (including `closing`), and reads prior ritual context through lineage views.

Covers User Stories 1–7. **Depends on `telar` T5a** (`telar/docs/design/t5a-engine.md`): T5 closes ONLY when all seven stories pass in pinned `telar scenario run scenarios/core/` with mandatory restart replay and zero `--allow-unsupported` allowance (build log L22, F1).

Binding decisions implemented:

- **Seven roles + `user`; hub retired**: `telar-proto#29` decision 6; ADR 0004.
- **Unforgeable debt/operation-derived authorization (F2)**: decisions 6, 29; Story 7; `telar-proto#4`. Authority derives from authenticated `SeatId`; class derives strictly from the outstanding debt (`pendingDecisionClass` via `classFromCaseField`) or typed operation step (`Fixed(class)`), never from prose.
- **`conversation` protocol, per-scope compiled bounds, and payable bound resolution (F8, F9, build log L20–L21)**: ADR 0008. States `open -> talking <-> waiting-on-you -> closing -> closed`; `maxExchangesPerConversation` (default `50`, `onLimit: "chief-of-staff"`) projected into `cases` via `bound.byField` keyed by `area` (pinned to `casesHash`); `BoundResolution` (`Hold` | `Abort`) payable from every bounded state including `closing`; `finish` requires `children(condition: "ended", allowEmpty: true)` (guarding all child protocols).
- **Universal no-open-child closure invariant (F17)**: both `conversation.finish` and `outcome.complete` enforce `children(condition: "ended", allowEmpty: true)` backed by the engine's unconditional `CaseClosed` guard.
- **Std `Brief` via generic validator seam + portable `StdTypedRef` + extensible `NoAck` (F15)**: `telar-proto#28`; decision 60. `Brief` compiles with `validator: "telar.std/brief/1"` validated by `telar-std` at the runner boundary; `StdTypedRef.kind` accepts any non-empty string (`pr`, `commit`, `case`, `project`, `repo`, ...); T5 uses `{ kind: "none" }` ack.

## 2. Data Shapes

### Portable `StdTypedRef`, `StdBrief`, and `NoAck` (`modules/messages`, F15)

```ts
import * as Schema from "effect/Schema";

// Portable wire mirror of telar-std's StdTypedRef (accepts ANY non-empty kind: "case", "project", "repo", "pr", ...):
export const StdTypedRefSchema = Schema.Struct({
  kind: Schema.NonEmptyString,
  id: Schema.NonEmptyString,
  title: Schema.NonEmptyString,
});
export type StdTypedRef = typeof StdTypedRefSchema.Type;

// Guild convenience constructors (never narrowing StdTypedRefSchema):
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

// Compiles to a full TypeSchema::Struct carrying `validator: "telar.std/brief/1"` (validated by telar-std at runner boundary):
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

### Typed Operations and Debt-Driven Decision Answers (`modules/messages`, F2)

No answer carries caller-claimed authority, and no free-text field selects an authorization class:

```ts
export const DecisionClassSchema = Schema.Literals([
  "decide-as-user",
  "money",
  "credentials",
  "people",
  "irreversible",
]);
export type DecisionClass = typeof DecisionClassSchema.Type;

// `exchange` (talking -> talking): NEVER records a decision.
export const ConversationExchangeSchema = Schema.Union([
  Schema.TaggedStruct("Note", {
    understood: Schema.NonEmptyString,
    openQuestions: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  }),
  Schema.TaggedStruct("Reply", {
    summary: Schema.NonEmptyString,
    understood: Schema.NonEmptyString,
  }),
]);

// `ask-user` (talking -> waiting-on-you): pins `pendingDecisionClass` on the case debt itself.
export const AskAnswerSchema = Schema.TaggedStruct("Ask", {
  brief: StdBriefSchema,
  decisionClass: DecisionClassSchema,
});

// `resolve-pending-decision` (waiting-on-you -> talking): class comes strictly from case.pendingDecisionClass!
export const ResolveDecisionSchema = Schema.TaggedStruct("ResolveDecision", {
  decision: Schema.NonEmptyString,
  rationale: Schema.NonEmptyString,
});

// Direct typed operations on `talking -> talking`, each statically bound by the protocol to its class:
export const NonReservedDecisionOpSchema = Schema.TaggedStruct("RecordNonReservedDecision", {
  op: Schema.Literals(["scope", "schedule", "priority"]),
  decision: Schema.NonEmptyString,
  rationale: Schema.NonEmptyString,
});

export const AuthorizeSpendSchema = Schema.TaggedStruct("AuthorizeSpend", {
  decision: Schema.NonEmptyString,
  rationale: Schema.NonEmptyString,
});

export const AuthorizeCredentialSchema = Schema.TaggedStruct("AuthorizeCredential", {
  decision: Schema.NonEmptyString,
  rationale: Schema.NonEmptyString,
});

export const AuthorizeExternalMessageSchema = Schema.TaggedStruct("AuthorizeExternalMessage", {
  decision: Schema.NonEmptyString,
  rationale: Schema.NonEmptyString,
});

export const AuthorizeIrreversibleSchema = Schema.TaggedStruct("AuthorizeIrreversible", {
  decision: Schema.NonEmptyString,
  rationale: Schema.NonEmptyString,
});

export const OrderAnswerSchema = Schema.TaggedStruct("Order", {
  project: Schema.NonEmptyString,
  title: Schema.NonEmptyString,
  doneWhen: Schema.NonEmptyString,
  subtraction: Schema.optionalKey(Schema.NonEmptyString),
});

export const UserReplySchema = Schema.TaggedStruct("UserReply", { reply: Schema.NonEmptyString });
export const CloseRequestSchema = Schema.TaggedStruct("CloseRequest", {
  reason: Schema.NonEmptyString,
});
export const ReopenRequestSchema = Schema.TaggedStruct("Reopen", { reason: Schema.NonEmptyString });
export const BoundResolutionSchema = Schema.Union([
  Schema.TaggedStruct("Hold", { rationale: Schema.NonEmptyString }),
  Schema.TaggedStruct("Abort", { reason: Schema.NonEmptyString }),
]);
export const OutcomeResultSchema = Schema.TaggedStruct("OutcomeResult", {
  summary: Schema.NonEmptyString,
});
export const LeadEscalationSchema = Schema.TaggedStruct("LeadEscalation", {
  title: Schema.NonEmptyString,
  doneWhen: Schema.NonEmptyString,
  area: Schema.NonEmptyString,
  question: Schema.NonEmptyString,
});
```

### `conversation` and `outcome` Case Data (`modules/protocols`)

```ts
export const ConversationDataSchema = Schema.Struct({
  kind: Schema.Literals(["subject", "person", "ritual"]),
  title: Schema.NonEmptyString,
  doneWhen: Schema.NonEmptyString,
  area: Schema.NonEmptyString,
  notes: Schema.Array(Schema.NonEmptyString),
  decisions: Schema.Array(Schema.NonEmptyString),
  pendingDecisionClass: Schema.optionalKey(DecisionClassSchema),
  previousCase: Schema.optionalKey(Schema.NonEmptyString),
});

export const OutcomeDataSchema = Schema.Struct({
  project: Schema.NonEmptyString,
  title: Schema.NonEmptyString,
  doneWhen: Schema.NonEmptyString,
  governingDecisions: Schema.Array(Schema.NonEmptyString), // copied from parent conversation.decisions via $field!
  summary: Schema.optionalKey(Schema.NonEmptyString),
});
```

### `conversation` Transitions (`predecessorField: "previousCase"`, `children: ["outcome"]`)

All bounded steps share `bound: { max: defaults.maxExchangesPerConversation, byField: { field: "area", values: areaOverrides }, onLimit: "chief-of-staff" }` compiled strictly into `cases` (F9). Exhausting any bound exposes `BoundResolution` (`Hold` | `Abort`) to `chief-of-staff` from that state, including `closing` (F8):

| Step                       | From -> To                    | Needs                                                                                                                                                                                | Effects (`then`)                                                                                                                                                                                   | Bound                      |
| -------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `start`                    | `open` -> `talking`           | none (automatic)                                                                                                                                                                     | none                                                                                                                                                                                               | —                          |
| `exchange`                 | `talking` -> `talking`        | `answer([chief-of-staff], ConversationExchange[Note \| Reply])`                                                                                                                      | `record-data(append, notes, understood)`                                                                                                                                                           | area-scoped `maxExchanges` |
| `decide-non-reserved`      | `talking` -> `talking`        | `answer([user, chief-of-staff], RecordNonReservedDecision)` + `authorization(class: "decide-as-user")`                                                                               | `record-data(append, decisions, decision)`                                                                                                                                                         | area-scoped `maxExchanges` |
| `decide-money`             | `talking` -> `talking`        | `answer([user, chief-of-staff], AuthorizeSpend)` + `authorization(class: "money")`                                                                                                   | `record-data(append, decisions, decision)`                                                                                                                                                         | area-scoped `maxExchanges` |
| `decide-credentials`       | `talking` -> `talking`        | `answer([user, chief-of-staff], AuthorizeCredential)` + `authorization(class: "credentials")`                                                                                        | `record-data(append, decisions, decision)`                                                                                                                                                         | area-scoped `maxExchanges` |
| `decide-people`            | `talking` -> `talking`        | `answer([user, chief-of-staff], AuthorizeExternalMessage)` + `authorization(class: "people")`                                                                                        | `record-data(append, decisions, decision)`                                                                                                                                                         | area-scoped `maxExchanges` |
| `decide-irreversible`      | `talking` -> `talking`        | `answer([user, chief-of-staff], AuthorizeIrreversible)` + `authorization(class: "irreversible")`                                                                                     | `record-data(append, decisions, decision)`                                                                                                                                                         | area-scoped `maxExchanges` |
| `order-outcome`            | `talking` -> `talking`        | `answer([chief-of-staff], Order)`                                                                                                                                                    | `open-child(outcome, forRole: lead, seatScopeFromField: "project", dataMap: { project: $answer.project, title: $answer.title, doneWhen: $answer.doneWhen, governingDecisions: $field.decisions })` | area-scoped `maxExchanges` |
| `ask-user`                 | `talking` -> `waiting-on-you` | `answer([chief-of-staff], Ask)`                                                                                                                                                      | `record-data(set, pendingDecisionClass, decisionClass)` + `emit-message(ask-brief, toRole: user)`                                                                                                  | —                          |
| `user-answers`             | `waiting-on-you` -> `talking` | `answer([user], UserReply)`                                                                                                                                                          | `record-data(append, notes, reply)`                                                                                                                                                                | area-scoped `maxExchanges` |
| `resolve-pending-decision` | `waiting-on-you` -> `talking` | `answer([user, chief-of-staff], ResolveDecision)` + `authorization(classFromCaseField: "pendingDecisionClass", allowed: [decide-as-user, money, credentials, people, irreversible])` | `record-data(append, decisions, decision)`                                                                                                                                                         | area-scoped `maxExchanges` |
| `begin-close`              | `talking` -> `closing`        | `answer([user, chief-of-staff], CloseRequest)`                                                                                                                                       | none                                                                                                                                                                                               | —                          |
| `reopen-close`             | `closing` -> `talking`        | `answer([user, chief-of-staff], Reopen)`                                                                                                                                             | none                                                                                                                                                                                               | area-scoped `maxExchanges` |
| `finish`                   | `closing` -> `closed`         | `children(condition: "ended", allowEmpty: true)` (guards ALL child protocols, F17)                                                                                                   | none                                                                                                                                                                                               | —                          |

### Tracer-Bullet `outcome` Transitions (`children: ["conversation"]`)

| Step       | From -> To             | Needs                                                                                                                                         | Effects (`then`)                                                                                                                                                                                                                              | Bound                         |
| ---------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `escalate` | `ordered` -> `ordered` | `answer([lead], LeadEscalation)`                                                                                                              | `open-child(conversation, forRole: chief-of-staff, dataMap: { kind: "subject", title: $answer.title, doneWhen: $answer.doneWhen, area: $answer.area, notes: [$answer.question], decisions: [] })` (opens at normal `start` -> `talking`, F12) | project-scoped `maxExchanges` |
| `complete` | `ordered` -> `closed`  | `answer([lead], OutcomeResult)` + `children(condition: "ended", allowEmpty: true)` (refuses close while escalation conversation is open, F17) | `record-data(set, summary, summary)`                                                                                                                                                                                                          | —                             |

### Authorization Classes and Roles (`modules/protocols`)

- **Classes**: `money`, `credentials`, `people`, `irreversible` declare `authorizedRoles: ["user"]`, `delegatedWhenAway: []`. `decide-as-user` declares `authorizedRoles: ["user"]`, `delegatedWhenAway: [{ role: "chief-of-staff", forRole: "user" }]`. `work` declares `authorizedRoles: ["user", "chief-of-staff", "lead"]`.
- **Roles & per-protocol views (F20)**: Installation defaults — `user`/`maintainer`: `all`; `chief-of-staff`: `lineage` (`includePredecessor: true`); `lead`/`builder`/`verifier`/`reviewer`/`architect`: `lineage`. Reading protocols in T6+ override `architect`/`reviewer`/`verifier` via `protocol.roleViews: { architect: { view: "blind" } }` without inventing extra roles.

## 3. Module Map

```text
telar-guild/modules/
├── messages/
│   ├── index.ts                 # Public surface: StdTypedRef, helpers, StdBrief, NoAck, defineMessageKind, renderTemplate, T5 schemas
│   ├── lib/
│   │   ├── refs.ts              # Portable StdTypedRef + caseRef/projectRef/repoRef helpers
│   │   ├── brief.ts             # StdBrief schema emitting validator: "telar.std/brief/1" + optionId integrity check
│   │   ├── template.ts          # Logic-less {{field}} parser & renderer
│   │   └── kinds.ts             # ConversationExchange, Ask, ResolveDecision, typed decision ops, Order, BoundResolution, OutcomeResult, LeadEscalation
│   └── tests/
│       └── messages.test.ts     # Logic-less template, shared std-brief-parity.json ("pr" ref + bad optionId)
├── protocols/
│   ├── index.ts                 # Adds: roles, classes, conversation, outcome (tracer), guildInstallation
│   ├── lib/
│   │   ├── roles.ts             # 7 roles + user with ADR 0027 defaults
│   │   ├── classes.ts           # 4 reserved classes + decide-as-user + work
│   │   ├── conversation.ts      # conversation protocol with area-scoped bound.byField & debt-driven authorization
│   │   ├── outcome.ts           # outcome protocol with normal-start escalate & open-child completion guard
│   │   └── guild.ts             # guildInstallation(config) projecting resolved area/project bounds into cases and seating/caps/grants into roster
│   └── tests/
│       └── guild-spec.test.ts   # Verifies two different area bounds in one spec, model edit keeps casesHash identical, bound edit changes casesHash
└── scenarios/
    └── tests/
        └── tracer-bullet.test.ts # Emits Stories 1-7 + edge proofs to scenarios/core/, runs pinned `telar scenario run scenarios/core/`, activates Milestone A story gate
```

## 4. Test Seam and T5's First Scenarios (`scenarios/core/`)

Every scenario starts from `testConfig()`, links its `StoryId`, and passes pinned `telar scenario run scenarios/core/` (exit `0`, mandatory restart replay, zero `--allow-unsupported`):

1. **Story 1 (`guild/story-1-conversation-context`, `stories: ["story-1"]`)**: User opens a `subject` conversation; exchanges replies with `chief-of-staff`; closes with zero children (`allowEmpty: true` -> `closed`); `notes` and `decisions` preserved through replay.
2. **Story 2 (`guild/story-2-understood-handover`, `stories: ["story-2"]`, F12)**: `chief-of-staff` seat `$cos1` records two exchanges (`Note`); host executes `close-seat $cos1` and `bind-seat` (`binding: "case"`) -> `$cos2`; asserts `expect.views["$cos2"].caseData["$c1"].notes` contains both notes in order (live and after replay).
3. **Story 3 (`guild/story-3-order-to-lead-no-relay`, `stories: ["story-3"]`, F12, F16)**: Two projects (`alpha`, `beta`) with scope-bound leads (`$lead_alpha` `binding: "scope", scope: "alpha"`, `$lead_beta` `binding: "scope", scope: "beta"`) plus a case-bound lead on an unrelated outcome `$o_other`. User records `RecordNonReservedDecision { op: "scope", decision: "ship beta v2 API", rationale: "..." }`; `chief-of-staff` submits `Order { project: "beta", title: "Ship v2", doneWhen: "tests green" }` (without copying the decision text). Asserts:
   - Child `$o1` opens with `scope: "beta"` and `governingDecisions: ["ship beta v2 API"]` (automatically propagated from `$c1.data.decisions`).
   - `seatDebts["$lead_beta"]` lists `$o1`; `seatDebts["$lead_alpha"]` is `[]`; zero relay messages in trail.
   - `$lead_alpha` (wrong scope) and `$lead_other` (wrong case) submitting `OutcomeResult` on `$o1` BOTH fail with `SEAT_NOT_ELIGIBLE`.
   - `expect.views["$lead_beta"].caseData["$o1"].governingDecisions` includes `"ship beta v2 API"`.
   - `$lead_beta` pays `OutcomeResult`; `$o1` closes; parent receives `ChildEnded { Closed }` and closes cleanly.
4. **Story 4 (`guild/story-4-lead-question-via-conversation`, `stories: ["story-4"]`, F12, F17)**: Starts from existing open `outcome` `$o1` (`scope: "alpha"`) with `$lead_alpha` seated. `$lead_alpha` submits `LeadEscalation` on `$o1`, opening child `conversation` `$c_esc` at normal `start` (`open -> talking`). Asserts:
   - `$cos_esc` bound to `$c_esc` sees open debt on `$c_esc` (chief not skipped).
   - `$lead_alpha` attempting `OutcomeResult` on `$o1` while `$c_esc` is open is REFUSED (`OPEN_CHILDREN_REMAIN`, F17).
   - `$cos_esc` answers `Ask { brief, decisionClass: "decide-as-user" }` on `$c_esc` -> `waiting-on-you` + `ask-brief` message to `user`.
   - `debts["$c_esc"].user` has open debt while `debts["$o1"]` has ZERO `user` debt.
   - User answers `$c_esc`, `$c_esc` closes -> `$lead_alpha` now completes `$o1` to `closed`.
5. **Story 5 (`guild/story-5-refuse-close-with-open-outcome`, `stories: ["story-5"]`, F8)**: Tests open child blocking `closing -> closed`, closed child completing parent, cancelled child (`ordered`, `Cancelled`) completing parent via `ChildEnded { Cancelled }`, and parent cancellation cascading atomically to open child.
6. **Story 6 (`guild/story-6-ritual-series`, `stories: ["story-6"]`, F12)**: Closed ritual `$r1` with notes and decisions -> `$r2` opens with `previousCase: "$r1"` -> `$cos_r2` view exposes `$r1` in `visibleCases` and reads `$r1`'s `notes` and `decisions`.
7. **Story 7 (`guild/story-7-decide-away-and-reserved-guard`, `stories: ["story-7"]`, F2)**: Tests all five cases:
   - Wrong-role answer (`$lead_alpha` submitting `Note` on `$c1`) -> `WRONG_ROLE`.
   - `chief-of-staff` asks with `decisionClass: "money"` -> `waiting-on-you`; host sets `role-availability(user, false)`; `chief-of-staff` submits `ResolveDecision` -> `UNAUTHORIZED_CLASS` (state stays `waiting-on-you`).
   - `chief-of-staff` submits `AuthorizeSpend` (`money`) while User is away -> `UNAUTHORIZED_CLASS`.
   - On a second ask with `decisionClass: "decide-as-user"` while User is away, `chief-of-staff` submits `ResolveDecision` -> succeeds (`waiting-on-you -> talking`), trail records `AuthorizationRecorded { class: "decide-as-user", by_role: "chief-of-staff", on_behalf_of: "user" }`.
   - Authenticated `user` seat submits `ResolveDecision` on the `"money"` debt -> succeeds, trail records `AuthorizationRecorded { class: "money", by_role: "user" }`.
8. **Per-scope bounds + bound limit in `closing` + Brief parity (`scenarios/core/`, F8, F9, F15)**:
   - **`guild/per-scope-bounds-and-closing-limit`**: one installation with `area alpha = 2` and `area beta = 50`. Conversation in `alpha` with open child `$o1` exhausts `reopen-close` while in `closing` -> `BOUND_REACHED` -> `chief-of-staff` pays `BoundResolution::Hold` -> `$o1` closes -> parent closes cleanly; meanwhile conversation in `beta` passes exchange 3 without hitting limit.
   - **`guild/brief-validator-parity`**: `Ask` with invalid `recommendation.optionId` fails with `INVALID_ANSWER_SHAPE`; `Ask` with `StdTypedRef { kind: "pr", ... }` succeeds.

## 5. What T5 Keeps Out

- No full `outcome` pipeline (`designing`, `shaped`, `building`, blind readings, CI merge gate, `seen` belong to T6+).
- No live LLM seating, `bb` client, desk panels, clarity judgment (Story 42), or notification/custom-ack delivery (Story 10).
- No `hub`, `notice`, `callback`, `tell`, `wake`, `card`, or `lane` words anywhere in code or messages (ADR 0004, ADR 0006).

## 6. Builder Notes

- Exact `template` wording for `ask-brief` and other T5 message kinds (using only `{{field}}` placeholders checked by `defineMessageKind`) is settled inside T5 with `messages.test.ts`.
- Story 3's `governingDecisions` can carry `string[]` (from `conversation.decisions`) in Milestone A and enrich into structured decision records in Milestone B without changing the `$field` propagation mechanism.
- Enabling `--require-milestone A` in `justfile` happens in T5's commit once Stories 1–7 and 48–51 all pass in `scenarios/core/` and `scenarios/config/`.
