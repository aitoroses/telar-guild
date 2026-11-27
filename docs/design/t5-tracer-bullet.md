# T5 Design: Tracer Bullet — Conversation -> Outcome -> Closed

## 1. Goal and Binding Decisions

Model the end-to-end tracer bullet in `telar-guild`: the User opens a `conversation` with the `chief-of-staff`, exchanges typed messages (recording understood context), makes a decision or asks the chief of staff to decide when away (excluding the four reserved classes), orders a child `outcome` for a project's `lead`, cannot close the conversation while the outcome is open, and closes the conversation once the child outcome closes and reports through the trail with no relays. Covers User Stories 1–7.

Binding decisions implemented:

- **Seven roles; hub retired**: `telar-proto#29` decision 6; ADR 0004. Roles are `chief-of-staff`, `lead`, `builder`, `verifier`, `reviewer`, `architect`, `maintainer` (plus the installation's `user` role). Hub's four jobs move to `conversation`, debts, machine priority, and `decide-as-user` class.
- **Four reserved classes vs `decide-as-user`**: `telar-proto#29` decision 6; `telar-guild#1` story 7; ADR 0004. `money`, `credentials`, `people`, and `irreversible` always require `user`; `decide-as-user` covers non-reserved decisions when the User is away.
- **`conversation` protocol**: `telar-proto#29` decision 9; `telar-guild#1` stories 1–6; ADR 0008. States `open -> talking <-> waiting-on-you -> closing -> closed`; data `kind`, `title`, `doneWhen`, `area`, `notes`, `decisions` (plus `previousCase` for ritual chains); chief of staff responds with five typed verbs (`note`, `decide`, `order`, `ask`, `reply`); cannot close with open children.
- **Typed messages + logic-less templates + Brief + typed refs**: `telar-proto#29` decisions 5, 60–62, 65; `telar-proto#28`; ADR 0003. Every message kind is an Effect Schema plus a logic-less template (`{{field}}` only, no expressions) and declared ack policy.
- **Seat views by role**: `telar-proto#29` decision 53; `telar-proto#22`; ADR 0027. Default `lineage` (case, parents, children); readings `blind` (case, parent); `user` and `maintainer` `all`.
- **Outcome flow compatibility**: `telar-proto#29` decision 19; ADR 0009. Tracer-bullet `outcome` uses the canonical start (`ordered`) and final (`closed`) states so T6 adds intermediate steps without breaking T5 scenarios.

## 2. Data Shapes

### Typed References, Brief, and Messages (`modules/messages`)

```ts
import * as Schema from "effect/Schema";

export const TypedRefSchema = Schema.Union([
  Schema.TaggedStruct("CaseRef", { id: Schema.NonEmptyString, title: Schema.NonEmptyString }),
  Schema.TaggedStruct("ProjectRef", { id: Schema.NonEmptyString, title: Schema.NonEmptyString }),
  Schema.TaggedStruct("RepoRef", { id: Schema.NonEmptyString, title: Schema.NonEmptyString }),
]);
export type TypedRef = typeof TypedRefSchema.Type;

export const BriefOptionSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  label: Schema.NonEmptyString,
  consequence: Schema.NonEmptyString,
});

export const BriefSchema = Schema.Struct({
  headline: Schema.NonEmptyString,
  context: Schema.NonEmptyString,
  ask: Schema.NonEmptyString,
  options: Schema.NonEmptyArray(BriefOptionSchema),
  recommendation: Schema.Struct({
    optionId: Schema.NonEmptyString,
    reason: Schema.NonEmptyString,
  }),
  evidence: Schema.Array(TypedRefSchema),
  urgency: Schema.Literals(["low", "normal", "blocking"]),
});
export type Brief = typeof BriefSchema.Type;

export const AckPolicySchema = Schema.Struct({
  kind: Schema.Literals(["none", "read", "ack"]),
  withinMs: Schema.optionalKey(Schema.Int.pipe(Schema.check(Schema.isGreaterThan(0)))),
});
export type AckPolicy = typeof AckPolicySchema.Type;
```

### Chief of Staff's Five Typed Verbs (`modules/messages`)

```ts
export const ReservedClassSchema = Schema.Literals([
  "money",
  "credentials",
  "people",
  "irreversible",
]);
export type ReservedClass = typeof ReservedClassSchema.Type;

export const DecisionAuthoritySchema = Schema.Union([
  Schema.TaggedStruct("User", {}),
  Schema.TaggedStruct("ChiefAsUser", {
    awayReason: Schema.NonEmptyString,
    confirmedNonReserved: Schema.Literal(true),
  }),
]);

export const ChiefResponseSchema = Schema.Union([
  Schema.TaggedStruct("Note", {
    understood: Schema.NonEmptyString,
    openQuestions: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  }),
  Schema.TaggedStruct("Decide", {
    decision: Schema.NonEmptyString,
    rationale: Schema.NonEmptyString,
    authority: DecisionAuthoritySchema,
    reservedClass: Schema.optionalKey(ReservedClassSchema),
  }),
  Schema.TaggedStruct("Order", {
    project: Schema.NonEmptyString,
    title: Schema.NonEmptyString,
    doneWhen: Schema.NonEmptyString,
    subtraction: Schema.optionalKey(Schema.NonEmptyString),
    context: Schema.NonEmptyString,
  }),
  Schema.TaggedStruct("Ask", {
    brief: BriefSchema,
  }),
  Schema.TaggedStruct("Reply", {
    summary: Schema.NonEmptyString,
    understood: Schema.NonEmptyString,
  }),
]);
export type ChiefResponse = typeof ChiefResponseSchema.Type;
```

Notice the type invariant on `Decide`: `ChiefAsUser` cannot authorize any decision tagged with a `reservedClass`; the protocol enforces this structurally by routing reserved decisions through the `user` authorization class, making delegation of `money`, `credentials`, `people`, or `irreversible` impossible (Story 7).

### Logic-Less Message Kind Definition (`modules/messages`)

```ts
export interface MessageKindDef<S extends Schema.Top> {
  readonly kind: string;
  readonly schema: S;
  readonly template: string;
  readonly ack: AckPolicy;
}
```

`defineMessageKind` parses `{{placeholder}}` tokens in `template` at definition time, rejecting any expression syntax (dots, operators, conditionals) and rejecting any placeholder not declared as a field on `schema` (Decision 5, ADR 0003).

### Conversation and Tracer-Bullet Outcome Protocols (`modules/protocols`)

```ts
import * as Schema from "effect/Schema";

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

### `conversation` State Transitions

| Step              | From -> To                    | Needs                                                                             | Effects                                               | Bound                                          |
| ----------------- | ----------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------- |
| start             | `open` -> `talking`           | none (opened by `user`, ritual trigger, or `chief-of-staff` on `lead` escalation) | none                                                  | —                                              |
| exchange          | `talking` -> `talking`        | `answer(chief-of-staff, ChiefResponse[Note \| Decide \| Reply])`                  | append note/decision to case data                     | `maxExchangesPerConversation`, `onLimit: user` |
| order child       | `talking` -> `talking`        | `answer(chief-of-staff, ChiefResponse[Order])`                                    | `open-child(outcome, forRole: lead, view: lineage)`   | `maxExchangesPerConversation`, `onLimit: user` |
| ask user          | `talking` -> `waiting-on-you` | `answer(chief-of-staff, ChiefResponse[Ask])`                                      | emit `Ask` message to `user`                          | —                                              |
| user answers      | `waiting-on-you` -> `talking` | `answer(user, UserReply)`                                                         | record answer in trail                                | `maxExchangesPerConversation`, `onLimit: user` |
| decide away       | `waiting-on-you` -> `talking` | `authorization(decide-as-user)` + `answer(chief-of-staff, ChiefResponse[Decide])` | record delegated decision (refused if reserved class) | `maxExchangesPerConversation`, `onLimit: user` |
| begin close       | `talking` -> `closing`        | `answer(user \| chief-of-staff, CloseRequest)`                                    | none                                                  | —                                              |
| reopen from close | `closing` -> `talking`        | `answer(user \| chief-of-staff, Reopen)`                                          | none                                                  | `maxExchangesPerConversation`, `onLimit: user` |
| finish            | `closing` -> `closed`         | `children(outcome, "closed")` (or zero child outcomes)                            | none                                                  | —                                              |

### Roles and Views (`modules/protocols`)

| Role                                           | View (ADR 0027)                 | Answers in T5                                                                 |
| ---------------------------------------------- | ------------------------------- | ----------------------------------------------------------------------------- |
| `user`                                         | `all`                           | `UserReply`, `CloseRequest`, authorization of reserved classes                |
| `chief-of-staff`                               | `lineage`                       | `ChiefResponse` (`Note`, `Decide`, `Order`, `Ask`, `Reply`), `decide-as-user` |
| `lead`                                         | `lineage`                       | `OutcomeResult`, `LeadEscalation` (opens/routes into `conversation`)          |
| `builder`, `verifier`, `reviewer`, `architect` | `lineage` (`blind` on readings) | declared in installation roles; exercised in T6+                              |
| `maintainer`                                   | `all`                           | declared in installation roles; exercised in Milestone C                      |

## 3. Module Map

```text
telar-guild/modules/
├── messages/
│   ├── index.ts                 # Public surface: TypedRef, Brief, AckPolicy, defineMessageKind, renderTemplate, T5 message kinds
│   ├── lib/
│   │   ├── refs.ts              # TypedRef schemas + bare-id detector
│   │   ├── brief.ts             # Brief schema (Decision 60)
│   │   ├── template.ts          # Logic-less {{field}} parser & renderer (validated against schema keys)
│   │   └── kinds.ts             # UserMessage, UserReply, ChiefResponse, LeadEscalation, OutcomeResult, CloseRequest
│   └── tests/
│       └── messages.test.ts     # Logic-less template validation, schema rejection, bare-id rejection
├── protocols/
│   ├── index.ts                 # Adds: roles, classes, conversation, outcome (tracer), guildInstallation
│   ├── lib/
│   │   ├── roles.ts             # Seven roles + user, with ADR 0027 view policies
│   │   ├── classes.ts           # Four reserved classes + decide-as-user + work
│   │   ├── conversation.ts      # conversation protocol definition
│   │   ├── outcome.ts           # Tracer-bullet outcome protocol (ordered -> closed)
│   │   └── guild.ts             # Assembles guildInstallation and compiles to telar.spec/1
│   └── tests/
│       └── guild-spec.test.ts   # Compiles guildInstallation to telar.spec/1; graph sound & bounded
└── scenarios/
    └── tests/
        └── tracer-bullet.test.ts # Stories 1–7 authored via T3 kit, checked by checkScenario + story coverage
```

## 4. Contracts Between `telar-guild` and `telar`

1. **`guild.spec.json` (`telar.spec/1`)**: `compileSpec(guildInstallation(config))` compiles `conversation`, `outcome`, roles (with `view`), classes (`money`, `credentials`, `people`, `irreversible`, `decide-as-user`, `work`), and message kinds into canonical `telar.spec/1` JSON.
2. **Engine surface required by T5 scenarios**:
   - T5 scenarios emit valid `telar.scenario/1` JSON using core inputs `open`, `message`, `answer`, `clock`, `cancel` and symbolic child-case bindings (`bind: { o1: { kind: "case", protocol: "outcome", parent: "$c1" } }`).
   - Against T2's minimal Rust engine, T5 scenarios validate cleanly against `telar.scenario.v1.schema.json` and report honest `UNSUPPORTED` for `answer`/`message`/child-case inputs until the next engine slice implements them — proving zero silent mismatches between guild's authoring and telar's engine.
   - Scripted seats (`world.seats` or explicit step `answer` inputs) drive `user`, `chief-of-staff`, and `lead` deterministically with zero LLM calls.

## 5. Test Seam and T5's First Scenarios (Stories 1–7)

One scenario per story (every scenario starts from `testConfig()` per Decision 72 and links its `StoryId` per `telar-proto#16`):

1. **`guild/story-1-conversation-context`** (`stories: ["story-1"]`): User opens a `subject` conversation with `title`, `doneWhen`, and `area`; exchanges replies with `chief-of-staff`; reaches `closed` with `notes` and `decisions` preserved in the trail.
2. **`guild/story-2-understood-handover`** (`stories: ["story-2"]`): `chief-of-staff` answers with `Note { understood }` after an exchange; replay verifies a fresh seat reading the trail recovers the recorded understanding with no hand-written state file.
3. **`guild/story-3-order-to-lead-no-relay`** (`stories: ["story-3"]`): `chief-of-staff` answers with `Order { project, title, doneWhen }` inside a conversation; engine opens child `outcome` for `lead` (bound as `$o1`); `lead` pays `OutcomeResult` and closes `$o1`; parent conversation sees child closed through the trail alone and closes cleanly.
4. **`guild/story-4-lead-question-via-conversation`** (`stories: ["story-4"]`): `lead` sends `LeadEscalation`; `chief-of-staff` opens a `conversation` and asks `user` via `Ask { brief }` (`talking -> waiting-on-you`); no loose direct debt reaches `user` outside a conversation.
5. **`guild/story-5-refuse-close-with-open-outcome`** (`stories: ["story-5"]`): conversation enters `closing` while child `$o1` is still `ordered`; closing step cannot fire (stays `closing`) until `$o1` reaches `closed`, then advances to `closed`.
6. **`guild/story-6-ritual-series`** (`stories: ["story-6"]`): ritual conversation `$r1` closes with notes/decisions; next ritual case `$r2` opens with `kind: "ritual"` and `previousCase: "$r1"`, linking the series in the trail.
7. **`guild/story-7-decide-away-and-reserved-guard`** (`stories: ["story-7"]`): while User is away, `chief-of-staff` decides a non-reserved question via `decide-as-user` (`waiting-on-you -> talking` succeeds); a decision tagged with `money` (reserved class) is refused without `user` authorization.

## 6. What T5 Removes or Keeps Out

- No full `outcome` pipeline yet (`designing`, `shaped`, `building`, three blind readings, CI merge gate, `seen`, no-regression health round belong to T6+).
- No live LLM seating, `bb` client, or desk panels (seats are scripted in scenarios).
- No clarity judgment on `Brief` ("can someone with no context decide from this alone?" — Story 42) or notification delivery (Story 10).
- No `hub`, `notice`, `callback`, `tell`, `wake`, `card`, or `lane` words anywhere in code or messages (retired by ADR 0004 and ADR 0006).

## 7. Open Questions

1. **Q1 (Closing a conversation with zero child outcomes):** ADR 0008 says a conversation cannot close while it has open children. When a pure discussion conversation opens zero outcomes, should `children(outcome, "closed")` evaluate vacuously true (`all_children_closed`)?
   - **Recommendation:** Define `children(protocol, state)` with an explicit `allowEmpty: boolean` flag (default `false` for readings where at least one child must exist, `true` for conversation closing where zero open children means all children are closed).
2. **Q2 (Default bound on `conversation` exchanges):** `telar/GLOSSARY.md` requires every cycle to pass a bound (`talking <-> waiting-on-you`, `talking -> talking`). Decisions 1–84 set the reopen bound for `outcome` (2), but do not name a default exchange bound for `conversation`.
   - **Recommendation:** Put `maxExchangesPerConversation` in `ResolvedSettings` (T4) with a generous guild default (for example, `50`, `onLimit: user`), so loops remain formally bounded without interrupting normal conversations.
3. **Q3 (Engine support for T5 execution):** T2's Rust engine implements only check-gated steps, whereas T5 scenarios use `answer`, `message`, `authorization`, and child cases.
   - **Recommendation:** Confirm whether T5 closes when all 7 scenarios compile to valid `telar.scenario/1` JSON passing `telar check scenario` (and reporting expected `UNSUPPORTED` on T2's engine), or whether an engine ticket T2b (`answer` + `message` + child cases in `telar-core`) runs alongside T5 so the tracer bullet executes green end-to-end in Rust within Milestone A.
