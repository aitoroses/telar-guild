# T5 Design: Tracer Bullet — Conversation -> Outcome -> Closed

## 1. Goal and Binding Decisions

Model and execute the end-to-end tracer bullet in `telar-guild`: the User opens a `conversation` with the `chief-of-staff`, exchanges typed messages (recording understood context across seat rebinds), records standard or reserved decisions with unforgeable seat-derived authorization, orders a child `outcome` routed to the target project's `lead` seat with zero relays, handles lead escalation from an existing open outcome by opening a `conversation`, cannot close the conversation while an outcome is open, closes cleanly when outcomes are empty, closed, or cancelled, cascades cancellation from parent to children, and carries ritual context into the next ritual's view.

Covers User Stories 1–7. **Depends on `telar` T5a** (`telar/docs/design/t5a-engine.md`): T5 closes ONLY when all seven stories pass in the pinned Rust `telar scenario run` binary with mandatory SQLite replay and **zero** `--allow-unsupported` allowance (build log L22, F1).

Binding decisions implemented:

- **Seven roles; hub retired**: `telar-proto#29` decision 6; ADR 0004. Roles are `chief-of-staff`, `lead`, `builder`, `verifier`, `reviewer`, `architect`, `maintainer`, plus `user`.
- **Unforgeable authorization & four reserved classes (F2)**: `telar-proto#29` decision 6, 29; `telar-guild#1` story 7; `telar-proto#4`; ADR 0004. Authority is derived strictly by the engine from the authenticated `SeatId` — never from payload flags. Reserved classes (`money`, `credentials`, `people`, `irreversible`) declare `authorizedRoles: ["user"]`, `delegatedWhenAway: []`; `decide-as-user` declares `authorizedRoles: ["user"]`, `delegatedWhenAway: [{ role: "chief-of-staff", forRole: "user" }]`.
- **`conversation` protocol & closing/bound rules (F8, build log L20–L21)**: `telar-proto#29` decision 9; `telar-guild#1` stories 1–6; ADR 0008. States `open -> talking <-> waiting-on-you -> closing -> closed`; exchange bound from `ResolvedSettings.maxExchangesPerConversation` (default `50`, compiled into `cases`, `onLimit: "chief-of-staff"`); `finish` requires `children(protocol: "outcome", condition: "ended", allowEmpty: true)`.
- **Std-owned `Brief` and extensible `ack` subset (F15)**: `telar-proto#29` decisions 5, 60–62, 65; `telar-proto#28`; ADR 0003. `Brief` is owned by `telar-std` (`telar.std/brief/1`) with `recommendation.optionId ∈ options[*].id` checked at admission/runtime; T5 uses the extensible `{ kind: "none" }` ack subset without freezing a general ack contract.
- **Seat views with predecessor context and scoped routing (F12)**: `telar-proto#29` decision 53; `telar-proto#22`; ADR 0027. `chief-of-staff` uses `lineage` with `includePredecessor: true`; `lead` uses `lineage` with per-project seat scope; readings use `blind`; `user` and `maintainer` use `all`.
- **Outcome flow compatibility**: `telar-proto#29` decision 19; ADR 0009. Tracer-bullet `outcome` uses canonical `ordered -> closed` states plus `escalate` (`ordered -> ordered`, opening a `conversation` child/escalation).

## 2. Data Shapes

### Std `Brief` Reference, Guild `TypedRef`, and Extensible `NoAck` (`modules/messages`, F15)

`Brief` is owned by `telar-std` (`telar.std/brief/1`) and validated in Rust by `telar_std::brief::Brief::check`. `modules/messages` exposes the conforming TypeScript authoring schema (with the same `recommendation.optionId ∈ options[*].id` check) that compiles to `{ kind: "std-ref", std: "telar.std/brief/1" }` in `telar.spec/1`:

```ts
import * as Schema from "effect/Schema";

export const GuildTypedRefSchema = Schema.Struct({
  kind: Schema.Literals(["case", "project", "repo"]),
  id: Schema.NonEmptyString,
  title: Schema.NonEmptyString,
});
export type GuildTypedRef = typeof GuildTypedRefSchema.Type;

export const StdBriefOptionSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  label: Schema.NonEmptyString,
  consequence: Schema.NonEmptyString,
});

// Conforming TS authoring mirror of telar-std's `telar.std/brief/1`;
// compiles to `{ kind: "std-ref", std: "telar.std/brief/1" }`.
export const StdBriefSchema = Schema.Struct({
  headline: Schema.NonEmptyString,
  context: Schema.NonEmptyString,
  ask: Schema.NonEmptyString,
  options: Schema.NonEmptyArray(StdBriefOptionSchema),
  recommendation: Schema.Struct({
    optionId: Schema.NonEmptyString,
    reason: Schema.NonEmptyString,
  }),
  evidence: Schema.Array(GuildTypedRefSchema),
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

// Milestone A ack subset: extensible tagged object without freezing future custom ack shapes or miss policies (F15).
export const NoAckSchema = Schema.Struct({
  kind: Schema.Literal("none"),
});
export type NoAck = typeof NoAckSchema.Type;
```

### Unforgeable Typed Answers (`modules/messages`, F2)

`DecisionAuthoritySchema` and `confirmedNonReserved` are **removed completely**. No answer schema carries caller-claimed authority:

```ts
export const ReservedClassSchema = Schema.Literals([
  "money",
  "credentials",
  "people",
  "irreversible",
]);
export type ReservedClass = typeof ReservedClassSchema.Type;

// Allowed on `exchange` (talking -> talking): NEVER records a decision.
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
export type ConversationExchange = typeof ConversationExchangeSchema.Type;

// Allowed ONLY on `decide-standard` (requires authorization("decide-as-user")).
export const DecideStandardSchema = Schema.TaggedStruct("DecideStandard", {
  decision: Schema.NonEmptyString,
  rationale: Schema.NonEmptyString,
});
export type DecideStandard = typeof DecideStandardSchema.Type;

// Allowed ONLY on `decide-reserved` (requires user seat + authorization(reservedClass)).
export const DecideReservedSchema = Schema.TaggedStruct("DecideReserved", {
  decision: Schema.NonEmptyString,
  rationale: Schema.NonEmptyString,
  reservedClass: ReservedClassSchema,
});
export type DecideReserved = typeof DecideReservedSchema.Type;

export const OrderAnswerSchema = Schema.TaggedStruct("Order", {
  project: Schema.NonEmptyString,
  title: Schema.NonEmptyString,
  doneWhen: Schema.NonEmptyString,
  subtraction: Schema.optionalKey(Schema.NonEmptyString),
  context: Schema.NonEmptyString,
});
export type OrderAnswer = typeof OrderAnswerSchema.Type;

export const AskAnswerSchema = Schema.TaggedStruct("Ask", {
  brief: StdBriefSchema,
});
export type AskAnswer = typeof AskAnswerSchema.Type;

export const UserReplySchema = Schema.TaggedStruct("UserReply", {
  reply: Schema.NonEmptyString,
});
export type UserReply = typeof UserReplySchema.Type;

export const CloseRequestSchema = Schema.TaggedStruct("CloseRequest", {
  reason: Schema.NonEmptyString,
});
export type CloseRequest = typeof CloseRequestSchema.Type;

export const ReopenRequestSchema = Schema.TaggedStruct("Reopen", {
  reason: Schema.NonEmptyString,
});
export type ReopenRequest = typeof ReopenRequestSchema.Type;

export const OutcomeResultSchema = Schema.TaggedStruct("OutcomeResult", {
  summary: Schema.NonEmptyString,
});
export type OutcomeResult = typeof OutcomeResultSchema.Type;

export const LeadEscalationSchema = Schema.TaggedStruct("LeadEscalation", {
  title: Schema.NonEmptyString,
  doneWhen: Schema.NonEmptyString,
  area: Schema.NonEmptyString,
  brief: StdBriefSchema,
});
export type LeadEscalation = typeof LeadEscalationSchema.Type;
```

### Logic-Less Message Kind Definition (`modules/messages`)

```ts
export interface MessageKindDef<S extends Schema.Top> {
  readonly kind: string;
  readonly schema: S;
  readonly template: string;
  readonly ack: NoAck;
}
```

`defineMessageKind` parses `{{field}}` tokens at definition time, rejecting any expression syntax (dots, operators, conditionals) and any placeholder absent from `schema` (Decision 5, ADR 0003). `telar-core::protocol` repeats this check during `telar.spec/1` admission.

### `conversation` and `outcome` Protocols (`modules/protocols`)

```ts
export const ConversationKindSchema = Schema.Literals(["subject", "person", "ritual"]);
export type ConversationKind = typeof ConversationKindSchema.Type;

export const ConversationStateSchema = Schema.Literals([
  "open",
  "talking",
  "waiting-on-you",
  "closing",
  "closed",
]);
export type ConversationState = typeof ConversationStateSchema.Type;

export const ConversationDataSchema = Schema.Struct({
  kind: ConversationKindSchema,
  title: Schema.NonEmptyString,
  doneWhen: Schema.NonEmptyString,
  area: Schema.NonEmptyString,
  notes: Schema.Array(Schema.NonEmptyString),
  decisions: Schema.Array(Schema.NonEmptyString),
  previousCase: Schema.optionalKey(Schema.NonEmptyString),
});
export type ConversationData = typeof ConversationDataSchema.Type;

export const OutcomeStateSchema = Schema.Literals(["ordered", "closed"]);
export type OutcomeState = typeof OutcomeStateSchema.Type;

export const OutcomeDataSchema = Schema.Struct({
  project: Schema.NonEmptyString,
  title: Schema.NonEmptyString,
  doneWhen: Schema.NonEmptyString,
  context: Schema.NonEmptyString,
  summary: Schema.optionalKey(Schema.NonEmptyString),
});
export type OutcomeData = typeof OutcomeDataSchema.Type;
```

### `conversation` State Transitions (`predecessorField: "previousCase"`, `children: ["outcome"]`)

All bounds come from `ResolvedSettings.maxExchangesPerConversation` (default `50`), compiled into `cases` (never `roster`, F9), with `onLimit: "chief-of-staff"` (build log L21, F8):

| Step                        | From -> To                    | Needs                                                                                                                                          | Effects (`then`)                                                             | Bound                                                    |
| --------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------- |
| `start`                     | `open` -> `talking`           | none (automatic on open)                                                                                                                       | none                                                                         | —                                                        |
| `exchange`                  | `talking` -> `talking`        | `answer([chief-of-staff], ConversationExchange[Note \| Reply])`                                                                                | `record-data(append, notes, understood)`                                     | `maxExchangesPerConversation`, `onLimit: chief-of-staff` |
| `decide-standard`           | `talking` -> `talking`        | `answer([user, chief-of-staff], DecideStandard)` + `authorization(class: "decide-as-user")`                                                    | `record-data(append, decisions, decision)`                                   | `maxExchangesPerConversation`, `onLimit: chief-of-staff` |
| `decide-reserved`           | `talking` -> `talking`        | `answer([user], DecideReserved)` + `authorization(classFromAnswerField: "reservedClass", allowed: [money, credentials, people, irreversible])` | `record-data(append, decisions, decision)`                                   | `maxExchangesPerConversation`, `onLimit: chief-of-staff` |
| `order-outcome`             | `talking` -> `talking`        | `answer([chief-of-staff], Order)`                                                                                                              | `open-child(outcome, forRole: lead, seatScopeFromField: "project", dataMap)` | `maxExchangesPerConversation`, `onLimit: chief-of-staff` |
| `ask-user`                  | `talking` -> `waiting-on-you` | `answer([chief-of-staff], Ask)`                                                                                                                | `emit-message(ask-brief, toRole: user)`                                      | —                                                        |
| `user-answers`              | `waiting-on-you` -> `talking` | `answer([user], UserReply)`                                                                                                                    | `record-data(append, notes, reply)`                                          | `maxExchangesPerConversation`, `onLimit: chief-of-staff` |
| `decide-standard-away`      | `waiting-on-you` -> `talking` | `answer([user, chief-of-staff], DecideStandard)` + `authorization(class: "decide-as-user")`                                                    | `record-data(append, decisions, decision)`                                   | `maxExchangesPerConversation`, `onLimit: chief-of-staff` |
| `decide-reserved-from-wait` | `waiting-on-you` -> `talking` | `answer([user], DecideReserved)` + `authorization(classFromAnswerField: "reservedClass", allowed: [money, credentials, people, irreversible])` | `record-data(append, decisions, decision)`                                   | `maxExchangesPerConversation`, `onLimit: chief-of-staff` |
| `begin-close`               | `talking` -> `closing`        | `answer([user, chief-of-staff], CloseRequest)`                                                                                                 | none                                                                         | —                                                        |
| `reopen-close`              | `closing` -> `talking`        | `answer([user, chief-of-staff], Reopen)`                                                                                                       | none                                                                         | `maxExchangesPerConversation`, `onLimit: chief-of-staff` |
| `finish`                    | `closing` -> `closed`         | `children(protocol: "outcome", condition: "ended", allowEmpty: true)`                                                                          | none                                                                         | —                                                        |

### Tracer-Bullet `outcome` State Transitions (`children: ["conversation"]`)

| Step       | From -> To             | Needs                            | Effects (`then`)                                                                                                                                           | Bound                                                    |
| ---------- | ---------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `escalate` | `ordered` -> `ordered` | `answer([lead], LeadEscalation)` | `open-child(conversation, forRole: chief-of-staff, initialState: "waiting-on-you", dataMap)` + `emit-message(ask-brief, toRole: user)` on new conversation | `maxExchangesPerConversation`, `onLimit: chief-of-staff` |
| `complete` | `ordered` -> `closed`  | `answer([lead], OutcomeResult)`  | `record-data(set, summary, summary)`                                                                                                                       | —                                                        |

### Authorization Classes (`modules/protocols/lib/classes.ts`)

| Class            | `authorizedRoles`                    | `delegatedWhenAway`                             | Purpose                                                     |
| ---------------- | ------------------------------------ | ----------------------------------------------- | ----------------------------------------------------------- |
| `money`          | `["user"]`                           | `[]`                                            | Reserved: spending, billing, accounts                       |
| `credentials`    | `["user"]`                           | `[]`                                            | Reserved: secrets, tokens, permissions                      |
| `people`         | `["user"]`                           | `[]`                                            | Reserved: messages/actions reaching external people         |
| `irreversible`   | `["user"]`                           | `[]`                                            | Reserved: production data deletion, public contract removal |
| `decide-as-user` | `["user"]`                           | `[{ role: "chief-of-staff", forRole: "user" }]` | Non-reserved decisions when User is away                    |
| `work`           | `["user", "chief-of-staff", "lead"]` | `[]`                                            | Routine work and spec governance                            |

### Roles and Views (`modules/protocols/lib/roles.ts`)

| Role                                           | View (ADR 0027)                 | `includePredecessor` | Answers in T5                                                                                       |
| ---------------------------------------------- | ------------------------------- | -------------------- | --------------------------------------------------------------------------------------------------- |
| `user`                                         | `all`                           | —                    | `UserReply`, `DecideStandard`, `DecideReserved`, `CloseRequest`, `Reopen`                           |
| `chief-of-staff`                               | `lineage`                       | `true`               | `Note`, `Reply`, `DecideStandard` (only when `user` away), `Order`, `Ask`, `CloseRequest`, `Reopen` |
| `lead`                                         | `lineage`                       | `false`              | `OutcomeResult`, `LeadEscalation` (scoped by `project`)                                             |
| `builder`, `verifier`, `reviewer`, `architect` | `lineage` (`blind` on readings) | `false`              | declared in installation roles; exercised in T6+                                                    |
| `maintainer`                                   | `all`                           | —                    | declared in installation roles; exercised in Milestone C                                            |

## 3. Module Map

```text
telar-guild/modules/
├── messages/
│   ├── index.ts                 # Public surface: GuildTypedRef, StdBrief, NoAck, defineMessageKind, renderTemplate, T5 answer/message schemas
│   ├── lib/
│   │   ├── refs.ts              # GuildTypedRef schema + bare-id detector
│   │   ├── brief.ts             # Conforming TS mirror of telar.std/brief/1 with optionId integrity check
│   │   ├── template.ts          # Logic-less {{field}} parser & renderer (validated against schema keys)
│   │   └── kinds.ts             # ConversationExchange, DecideStandard, DecideReserved, Order, Ask, UserReply, CloseRequest, Reopen, OutcomeResult, LeadEscalation
│   └── tests/
│       └── messages.test.ts     # Logic-less template validation, StdBrief invalid optionId rejection, bare-id rejection
├── protocols/
│   ├── index.ts                 # Adds: roles, classes, conversation, outcome (tracer), guildInstallation
│   ├── lib/
│   │   ├── roles.ts             # Seven roles + user, with ADR 0027 view policies & includePredecessor
│   │   ├── classes.ts           # Four reserved classes (empty delegatedWhenAway) + decide-as-user + work
│   │   ├── conversation.ts      # conversation protocol (unforgeable DecideStandard/DecideReserved, allowEmpty: true, onLimit: chief-of-staff)
│   │   ├── outcome.ts           # Tracer-bullet outcome protocol (ordered -> closed + escalate)
│   │   └── guild.ts             # Assembles guildInstallation(config) splitting cases (bounds/protocols) vs roster (seating/caps/grants)
│   └── tests/
│       └── guild-spec.test.ts   # Compiles guildInstallation to telar.spec/1; verifies casesHash unchanged on model edit and changed on maxExchanges edit
└── scenarios/
    └── tests/
        └── tracer-bullet.test.ts # Compiles & runs Stories 1-7 + edge proofs via pinned `telar scenario run` (replay, zero --allow-unsupported) + enables Milestone A story gate
```

## 4. Contracts Between `telar-guild` and `telar`

1. **Blocked by `telar` T5a (F1, L22)**: T5 scenarios compile to `telar.spec/1` + `telar.scenario/1` and execute end-to-end in the pinned Rust `telar` binary built by T5a:
   - `telar check scenario` exits `0`.
   - `telar scenario run` exits `0` with mandatory restart SQLite replay and **no `--allow-unsupported` flag**.
   - `check-stories.ts --require-milestone A` activates in `just check` at T5 merge, asserting 100% coverage of Milestone A stories (Stories 1–7, 48–51) and printing `11/64`.
2. **Std `Brief` contract (F15)**: `Ask` and `LeadEscalation` reference `{ kind: "std-ref", std: "telar.std/brief/1" }` so Rust's `telar-std::brief::Brief::check` enforces option uniqueness and `recommendation.optionId ∈ options[*].id` at runtime.

## 5. Test Seam and T5's First Scenarios (Stories 1–7 + Edge Proofs)

Every scenario starts from `testConfig()` (Decision 72), links its `StoryId`, and passes pinned `telar scenario run` with mandatory SQLite replay:

1. **Story 1 (`guild/story-1-conversation-context`, `stories: ["story-1"]`)**: User opens a `subject` conversation with `title`, `doneWhen`, and `area`; exchanges replies with `chief-of-staff`; closes with **zero child outcomes** (`allowEmpty: true` -> reaches `closed` immediately); `notes` and `decisions` preserved in trail and replay.
2. **Story 2 (`guild/story-2-understood-handover`, `stories: ["story-2"]`, F12)**: `chief-of-staff` seat `$cos1` records **two** separate exchanges (`Note { understood: "first" }`, `Note { understood: "second" }`); engine executes `close-seat $cos1` and `bind-seat` for fresh `$cos2`; asserts `expect.views["$cos2"].caseData["$c1"].notes` contains BOTH notes in order (live and after replay).
3. **Story 3 (`guild/story-3-order-to-lead-no-relay`, `stories: ["story-3"]`, F12)**: Config has **two projects** (`alpha` and `beta`) with separate bound lead seats (`$lead_alpha` scoped to `alpha`, `$lead_beta` scoped to `beta`). In a conversation, User records a `DecideStandard` and `chief-of-staff` answers with `Order { project: "beta", ... }`. Asserts: child `$o1` opens with `project: "beta"`, `seatDebts["$lead_beta"]` contains `$o1`'s `OutcomeResult` debt while `seatDebts["$lead_alpha"]` is `[]`, zero relay messages appear in the trail, `$lead_beta` pays `OutcomeResult`, `$o1` closes, and parent sees `ChildEnded { Closed }` and closes cleanly.
4. **Story 4 (`guild/story-4-lead-question-via-conversation`, `stories: ["story-4"]`, F12)**: Starts from an **existing open `outcome` `$o1`** with `$lead_alpha` seated. `$lead_alpha` submits `LeadEscalation { title, doneWhen, area, brief }` on `$o1`, triggering `$o1`'s `escalate` step which opens a `conversation` `$c_esc` in `waiting-on-you` and emits `ask-brief` to `user`. Asserts: `debts["$c_esc"].user` has `UserReply`, `debts["$o1"]` has **no** `user` debt, and no loose debt reaches `user` outside `$c_esc`.
5. **Story 5 (`guild/story-5-refuse-close-with-open-outcome`, `stories: ["story-5"]`, F8)**: Exercises ALL child-closing and cancellation outcomes:
   - Conversation enters `closing` while child `$o1` is `ordered` (`Open`) -> stays `closing`.
   - Child `$o1` closes (`Closed`) -> parent automatically moves `closing -> closed`.
   - Second conversation `$c2` with child `$o2` enters `closing`; `$o2` is cancelled (`Cancelled`, still state `ordered`) -> `ChildEnded { Cancelled }` moves `$c2` to `closed` (never stranded).
   - Third conversation `$c3` with open child `$o3` is cancelled -> atomic cascading cancel sets BOTH `$o3` and `$c3` to `Cancelled` with zero open debts on `$o3`.
6. **Story 6 (`guild/story-6-ritual-series`, `stories: ["story-6"]`, F12)**: Ritual conversation `$r1` records notes and a decision and reaches `closed`. Next ritual `$r2` opens with `kind: "ritual"` and `previousCase: "$r1"`; fresh seat `$cos_r2` binds to `$r2`; asserts `expect.views["$cos_r2"].visibleCases` includes `$r1` AND `expect.views["$cos_r2"].caseData["$r1"]` exposes `$r1`'s recorded `notes` and `decisions`.
7. **Story 7 (`guild/story-7-decide-away-and-reserved-guard`, `stories: ["story-7"]`, F2)**: Exercises all four authorization proofs:
   - Forged `{ _tag: "Note", understood: "...", authority: { _tag: "User" } }` or `DecideStandard` sent by `chief-of-staff` while User is present -> refused (`INVALID_ANSWER_SHAPE` / `UNAUTHORIZED_CLASS`), zero trail mutation.
   - `role-availability(user, available: false)`: `chief-of-staff` submits `DecideReserved { reservedClass: "money", ... }` while User is away -> refused (`UNAUTHORIZED_CLASS`), case stays `waiting-on-you`.
   - `chief-of-staff` submits `DecideStandard` while User is away -> succeeds (`waiting-on-you -> talking`), trail records `AuthorizationRecorded { class: "decide-as-user", by_role: "chief-of-staff", on_behalf_of: "user" }`.
   - Authenticated `user` seat submits `DecideReserved { reservedClass: "money", ... }` -> succeeds, trail records `AuthorizationRecorded { class: "money", by_role: "user" }`.
8. **Additional Milestone A proofs (F8, F15)**:
   - **`guild/conversation-exchange-bound`**: config override `maxExchangesPerConversation: 2` (compiled into `cases`) stops on the 3rd exchange with `BOUND_REACHED`, opens limit debt on `chief-of-staff`, and closes cleanly.
   - **`guild/brief-invalid-option-rejected`**: `Ask` carrying a `StdBrief` whose `recommendation.optionId` is not in `options` is refused at runtime (`INVALID_ANSWER_SHAPE`).

## 6. What T5 Removes or Keeps Out

- No full `outcome` pipeline yet (`designing`, `shaped`, `building`, three blind readings, CI merge gate, `seen`, no-regression health round belong to T6+).
- No live LLM seating, `bb` client, or desk panels.
- No clarity judgment on `Brief` (Story 42) or notification delivery / custom ack miss policies (Story 10).
- No `hub`, `notice`, `callback`, `tell`, `wake`, `card`, or `lane` words anywhere in code or messages (ADR 0004, ADR 0006).

## 7. Resolved Decisions (Formerly Open Questions)

1. **Q1 (Closing with zero child outcomes)**: Decided (build log L20, F8) — `children(protocol: "outcome", condition: "ended", allowEmpty: true)` handles zero, closed, and cancelled children cleanly.
2. **Q2 (Conversation exchange bound)**: Decided (build log L21, F8, F9) — `maxExchangesPerConversation` lives in settings (default `50`), compiles into `cases` (not `roster`), and assigns `onLimit: "chief-of-staff"`.
3. **Q3 (Engine support for T5 execution)**: Decided (build log L22, F1) — `telar` ticket T5a implements the engine surface blocking T5; T5 closes only when all 7 stories pass in pinned `telar scenario run` with replay and zero `--allow-unsupported`.
