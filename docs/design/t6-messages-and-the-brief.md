# T6 Design: Messages and the Brief

## 1. Goal and Binding Decisions

Every text a person reads is a Brief with typed refs and no bare id. An agent's instructions come from the schema of the answer it owes. Answers are files: draft, check, answer. A Brief passes the clarity judgment before it reaches the User, and a hook in the configuration decides what text may reach which seat. Stories 8, 9, 39, 40, 41 and 42.

Depends on telar T6a (field problems, annotations, prose and Brief validators, delivery and the send gate, draft/check/answer). PR 4 also needs T7 PR 2 (judgments) and telar T8a (`children.where`).

- A message kind is an Effect Schema plus a logic-less template, and data goes in fields ([ADR 0003](../adr/0003-each-message-kind-is-a-schema-and-a-logic-less-template.md)).
- A Brief has a headline, context, the ask, options each with its consequence, a recommendation with its reason, evidence as typed refs, and urgency. Ids appear only as typed refs, and a clarity judgment runs before the User ([ADR 0029](../adr/0029-every-text-a-person-reads-is-a-brief.md)).
- Answers are files, and the boundary validates them again ([ADR 0030](../adr/0030-answers-are-files-drafted-checked-and-submitted.md)).
- What text may leave is a programmable hook in the configuration, with no built-in limits ([ADR 0020](../adr/0020-what-text-may-leave-is-a-programmable-hook.md)).
- guild never re-implements a check ([ADR 0041](../adr/0041-guild-calls-the-pinned-telar-binary-and-never-re-implements-a-check.md)). The bare-id rule and field problems run in telar. guild's schemas only declare which strings a person reads.

## 2. Data Shapes

`modules/messages`:

```ts
// A string a person reads. Lowered with validator "telar.std/prose/1" and audience "person".
export const PersonText = Schema.NonEmptyString.pipe(
  Schema.brand("PersonText"),
  Schema.annotate({ telarValidator: "telar.std/prose/1", telarAudience: "person" }),
);
export const personText = (max: number, description: string) =>
  PersonText.pipe(Schema.check(Schema.isMaxLength(max)), Schema.annotate({ description }));

// T5's StdBrief, now on PersonText with phone-sized limits, under telar.std/brief/2.
export const BriefSchema = Schema.Struct({
  headline: personText(80, "What happened, in one line"),
  context: personText(600, "Why it matters, with no id outside evidence"),
  ask: personText(140, "What is needed from the reader"),
  options: Schema.NonEmptyArray(
    Schema.Struct({
      id: OptionId,
      label: personText(40, "The option, in a few words"),
      consequence: personText(200, "What happens if this option is chosen"),
    }),
  ),
  recommendation: Schema.Struct({ optionId: OptionId, reason: personText(200, "Why this option") }),
  evidence: Schema.Array(StdTypedRefSchema),
  urgency: Schema.Literals(["low", "normal", "blocking"]),
}).pipe(Schema.annotate({ telarValidator: "telar.std/brief/2" }));
```

The `StdBriefOptionIntegrity` filter in T5 re-implements `brief/1` in TypeScript. It is deleted, and the rule lives once in telar. `lowerEffectSchema` gains `maxLength`, string `validator`, and `description`, `examples` and `audience` on every node. An unannotated custom filter still throws.

`modules/config` (team configuration):

```ts
// A module the team writes. guild ships none, and with no hook nothing is gated.
export const SendHookRefSchema = Schema.Struct({
  module: RepoRelativePath,
  export: Schema.NonEmptyString,
});
// In GuildConfigSchema: sendHook: Schema.optionalKey(SendHookRefSchema)

// The hook's contract, decoded at the plugin boundary:
export const SendHookInput = Schema.Struct({
  kind: Schema.Literals(["message", "draft"]),
  case: Schema.Struct({
    id: NE,
    protocol: NE,
    project: Schema.optionalKey(NE),
    scope: Schema.optionalKey(NE),
  }),
  toRole: GuildRoleSchema,
  seat: Schema.Struct({ id: NE, role: GuildRoleSchema, labels: Schema.Record(NE, NE) }),
  messageKind: Schema.optionalKey(NE),
  rendered: Schema.String,
});
export type SendHook = (input: SendHookInput) => Effect.Effect<SendVerdict>;
export const SendVerdict = Schema.Union([
  Schema.TaggedStruct("Allow", {}),
  Schema.TaggedStruct("Deny", { reason: Schema.NonEmptyString }),
]);
```

`guildInstallation(config)` emits `hooks.send: "guild.send"` exactly when `config.sendHook` is set. That decides whether telar asks the plugin.

`modules/protocols` (`conversation`, story 42): every `ask-*` step now goes `talking → checking-brief`. It records `pendingBrief` (whose engine-managed `pendingBriefHash` is `digestOf: pendingBrief`) and opens a `clarity` judgment child with `input: $answer.brief`. Then:

| Step            | From → To                         | Needs                                                                                                                | Effects                                                                                                                                                                                        |
| --------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `brief-clear`   | `checking-brief → waiting-on-you` | `children(protocol: judgment:clarity, condition: ended-in, state: settled-yes, where: inputHash = pendingBriefHash)` | `emit-message(ask-brief, toRole: user, payloadMap: { brief: $field.pendingBrief })`                                                                                                            |
| `brief-unclear` | `checking-brief → talking`        | the same, with `state: settled-missing`                                                                              | none. The `clarity` question's `onSettle.missing` emits `brief-returned { rationale: $field.lastRationale }` to `chief-of-staff` on the clarity case, which the chief of staff sees as a child |

The ask is bounded by `exchanges` as in T5, so a writer who keeps sending unclear Briefs reaches the bound.

## 3. Module Map

```text
modules/messages/lib/brief.ts      PersonText, personText, BriefSchema (brief/2); StdBriefOptionIntegrity deleted
modules/messages/lib/kinds.ts      brief-returned kind; Ask* variants use BriefSchema
modules/config/lib/schema.ts       sendHook, SendHookInput, SendVerdict
modules/protocols/lib/lower-schema.ts  maxLength, string validator, annotations
modules/protocols/lib/conversation.ts  checking-brief state and steps
modules/protocols/lib/guild.ts     hooks.send projection; clarity judgment protocol
scripts/guild-config-plugin.ts     fills hook:guild.send: decodes SendHookInput, loads the team's hook, encodes SendVerdict
modules/scenarios/lib/messages-pack.ts  stories 8, 9, 39, 40, 41, 42
```

## 4. Boundaries

| Boundary                          | Single source of truth                                                                     | Single decode path                                                                                         | Conformance test                                                                                                                                                                          |
| --------------------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Message and answer schemas → spec | Effect Schemas in `modules/messages`                                                       | `lowerEffectSchema` only                                                                                   | `lower-schema.test.ts`: `maxLength`, string validator and annotations lower exactly; telar's `std-prose-parity.json` and `std-brief-parity.json` pass through pinned `telar scenario run` |
| Answer payloads                   | The lowered spec                                                                           | telar's `check_answer`, through `telar scenario run`, `telar check` or `telar answer`                      | Scenario `expectError.fields` exact; CLI test (PR 2)                                                                                                                                      |
| Send hook call                    | `SendHookInput` and `SendVerdict` above, checked against telar's `hook:<ns>.send` contract | The plugin decodes args once with `{ onExcessProperty: "error" }` and encodes the verdict once             | Plugin test; scenario in `scenarios/config/`                                                                                                                                              |
| Team hook module                  | `config.sendHook` (admitted by `admitGuildConfig`)                                         | The plugin imports `module` and reads `export`, once per run. A missing export fails the call with `error` | Admission test for the reference; plugin test for a missing export                                                                                                                        |

## 5. Invariants as Types

| Type                                                   | Invariant shown in the sketch                                               | Failure it rules out                                                  |
| ------------------------------------------------------ | --------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `PersonText` brand                                     | Every person-read string carries `telar.std/prose/1` and `audience: person` | A text field that skips the bare-id rule                              |
| `personText(max, description)`                         | Every Brief field has a length limit and a description                      | A Brief that does not fit a phone, an instruction with no description |
| `BriefSchema.evidence: StdTypedRef[]`                  | Refs are typed. Prose cannot hold an id (telar refuses it)                  | A bare id reaching the User                                           |
| `SendVerdict.Deny.reason: NonEmptyString`              | A denial says why                                                           | A silent withhold                                                     |
| `hooks.send` emitted iff `sendHook` is set             | One place decides whether text is gated                                     | A configured hook that telar never calls                              |
| `checking-brief` is the only way into `waiting-on-you` | No `ask-*` step targets `waiting-on-you` directly (spec test)               | A Brief reaching the User unjudged                                    |

Threat model: honest mistakes. A team hook that allows everything is the team's choice.

## 6. Cross-Repo Contracts

| Contract                                                                     | Owner                          | Here                                                                                                       |
| ---------------------------------------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Annotations, `maxLength`, string `validator`, `prose/1`, `brief/2`, fixtures | telar (T6a)                    | `lowerEffectSchema`, `BriefSchema`                                                                         |
| `telar.draft/1`, `telar draft`/`check`/`answer`                              | telar (T6a)                    | PR 2 tests                                                                                                 |
| `hook:<ns>.send` input and verdict                                           | telar (T6a)                    | `SendHookInput`, `SendVerdict` mirror it field for field, proved by the plugin test against telar's schema |
| `children.where`, `ended-in`                                                 | telar (T8a)                    | `conversation` story 42 steps                                                                              |
| `clarity` question                                                           | guild (T7's `GUILD_QUESTIONS`) | `conversation`                                                                                             |

## 7. Size Plan

About 2,600 changed lines in 4 PRs. Generated files: none committed (lesson 18).

| PR  | Scope                                                                                                                                                                                                 | Est. lines | Proof on its own                                                                                                                                |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------: | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Pin to T6a; `PersonText`, `BriefSchema` on `brief/2`, delete `StdBriefOptionIntegrity`; lowering of `maxLength`, string validator, annotations; T5 scenarios regenerated (rendered text changes)      |       ~800 | Stories 8 and 9: a Brief renders from data with refs as titled links; a bare id in `context` is refused with field `/brief/context` and its fix |
| 2   | Annotations on every answer schema guild ships; scenarios expecting `fields`; a test running pinned `telar draft`, `check` and `answer` on a scenario trail (`--trail`), then `telar scenario replay` |       ~650 | Stories 40, 41: instructions list each field's description and limit; check returns only the failing field                                      |
| 3   | `sendHook` in the configuration; `hooks.send` projection; plugin fill; a fixture hook denying a project's text to any role other than `lead`                                                          |       ~600 | Story 39 in `scenarios/config/`: `message-withheld` with the reason for the reviewer's seat, `message-delivered` for the lead's                 |
| 4   | `checking-brief`, the `clarity` judgment wiring, `brief-returned`; Stories 4 and 7 updated through the scenario template                                                                              |       ~550 | Story 42: an unclear Brief returns to the chief of staff with the rationale, and a clear one reaches the User                                   |

PR 4 waits for T7 PR 2 and telar T8a. PRs 1 to 3 need only T6a.

## 8. First Failing Tests

1. `guild/story-9-bare-id-refused`: `AskNonReserved` whose `context` says "see c-000004" fails with `{ path: "/brief/context", code: "validator" }` (PR 1).
2. `guild/story-8-brief-renders`: the recorded `ask-brief` `rendered` equals the expected Markdown (PR 1).
3. `draft-check-answer.test.ts`: a draft with one over-long `headline` gets exactly one problem (PR 2).
4. `guild/story-39-send-hook-withholds` (PR 3).
5. `guild/story-42-unclear-brief-returns` (PR 4).

## 9. Out of Scope

- Where draft files live (T11 workspaces). Panel forms from answer schemas (T17).
- Gating text other than messages and drafts, such as panel views (T17).
- Notifications to the User's channels (story 10, Q2 in the [README](README.md)).
