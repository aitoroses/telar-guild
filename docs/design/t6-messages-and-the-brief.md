# T6 Design: Messages and the Brief

## 1. Goal and Binding Decisions

Every text a person reads is a Brief with typed refs and no bare id. An agent's instructions come from the schema of the answer it owes. Answers are files: draft, check, answer. A Brief passes the clarity judgment before it reaches the User, and a hook in the configuration decides what text may reach which seat. Stories 8, 9, 39, 40, 41 and 42.

Depends on telar T6a (field problems, annotations, prose and Brief validators, delivery and the send gate, draft/check/answer). PR 4 also needs T7 PR 2 (judgments), telar T7a (`$cause`) and telar T8a (`children.where`). The [README](README.md#order) gives the pin of each PR.

- A message kind is an Effect Schema plus a logic-less template, and data goes in fields ([ADR 0003](../adr/0003-each-message-kind-is-a-schema-and-a-logic-less-template.md)).
- A Brief has a headline, context, the ask, options each with its consequence, a recommendation with its reason, evidence as typed refs, and urgency. Ids appear only as typed refs, and a clarity judgment runs before the User ([ADR 0029](../adr/0029-every-text-a-person-reads-is-a-brief.md)).
- Answers are files, and the boundary validates them again ([ADR 0030](../adr/0030-answers-are-files-drafted-checked-and-submitted.md)).
- What text may leave is a programmable hook in the configuration, with no built-in limits ([ADR 0020](../adr/0020-what-text-may-leave-is-a-programmable-hook.md)).
- guild never re-implements a check ([ADR 0041](../adr/0041-guild-calls-the-pinned-telar-binary-and-never-re-implements-a-check.md)). The bare-id rule and field problems run in telar. guild's schemas only declare which strings a person reads.

## 2. Data Shapes

`modules/messages`:

```ts
// A string a person reads outside a Brief. Lowered with validator "telar.std/prose/1" and audience "person".
export const PersonText = Schema.NonEmptyString.pipe(
  Schema.brand("PersonText"),
  Schema.annotate({ telarValidator: "telar.std/prose/1", telarAudience: "person" }),
);
export const personText = (max: number, description: string) =>
  PersonText.pipe(Schema.check(maxScalarLength(max)), Schema.annotate({ description }));

// A string inside a Brief. telar.std/brief/2 runs prose/1 on it, so it carries no validator of its own.
const briefText = (max: number, description: string) =>
  Schema.NonEmptyString.pipe(
    Schema.check(maxScalarLength(max)),
    Schema.annotate({ description, telarAudience: "person" }),
  );

// T5's StdBrief with phone-sized limits, under telar.std/brief/2.
export const BriefSchema = Schema.Struct({
  headline: briefText(80, "What happened, in one line"),
  context: briefText(600, "Why it matters, with no id outside evidence"),
  ask: briefText(140, "What is needed from the reader"),
  options: Schema.NonEmptyArray(
    Schema.Struct({
      id: OptionId,
      label: briefText(40, "The option, in a few words"),
      consequence: briefText(200, "What happens if this option is chosen"),
    }),
  ),
  recommendation: Schema.Struct({ optionId: OptionId, reason: briefText(200, "Why this option") }),
  evidence: Schema.Array(StdTypedRefSchema), // brief/2 runs prose/1 on each title, the link's visible label
  urgency: Schema.Literals(["low", "normal", "blocking"]),
}).pipe(Schema.annotate({ telarValidator: "telar.std/brief/2" }));
```

One enforcement path for text a person reads: inside a Brief, telar's `brief/2` checks every text field and every evidence title with `prose/1`. Outside a Brief, the field is `PersonText`. `lowerEffectSchema` refuses a string node in a message kind's payload that has no `audience` annotation, so a new person-read field cannot be a plain string by accident. Ids and refs are annotated `audience: "agent"`.

The `StdBriefOptionIntegrity` filter in T5 re-implements `brief/1` in TypeScript. It is deleted, and the rule lives once in telar. `lowerEffectSchema` gains `maxLength`, string `validator`, and `description`, `examples` and `audience` on every node. An unannotated custom filter still throws.

`modules/config` (team configuration):

```ts
// A module the team writes. guild ships none, and with no hook nothing is gated.
export const SendHookRefSchema = Schema.Struct({
  module: RepoRelativePath,
  export: Schema.NonEmptyString,
});
// In GuildConfigSchema: sendHook: Schema.optionalKey(SendHookRefSchema)

// The team's API: what a hook author writes against.
export type SendHook = (input: SendHookInput) => Effect.Effect<SendVerdict>;
export type SendHookInput = {
  readonly subject:
    | { readonly _tag: "Message"; readonly messageKind: string }
    | { readonly _tag: "Draft"; readonly shape: string };
  readonly case: {
    readonly id: string;
    readonly protocol: string;
    readonly project?: string;
    readonly scope?: string;
  };
  readonly toRole: GuildRole;
  readonly seat: {
    readonly id: string;
    readonly role: GuildRole;
    readonly labels: Readonly<Record<string, string>>;
  };
  readonly rendered: string;
};
export type SendVerdict =
  | { readonly _tag: "Allow" }
  | { readonly _tag: "Deny"; readonly reason: string };

// The wire: telar's hook:<ns>.send args and verdict (T6a §2), owned by telar.
// modules/config/lib/send-hook-wire.ts holds SendHookArgsWire and SendVerdictWire, the only codecs the plugin uses.
// toTeam(args): SendHookInput and toWire(verdict) are the only mappings between the two.
// Note on `rendered`: for `subject._tag === "Message"`, telar sends template-rendered Markdown;
// for `subject._tag === "Draft"`, telar sends the draft file JSON text.
```

`guildInstallation(config)` emits `hooks.send: "guild.send"` exactly when `config.sendHook` is set. That decides whether telar asks the plugin.

`modules/protocols` (`conversation`, story 42): every `ask-*` step now goes `talking → checking-brief`. It keeps T5's writes of `pendingOperation` and `pendingDecisionClass`, records `pendingBrief = $answer.brief` and `pendingAsk = $cause.fact` (the id of the answer fact, unique in the trail, from T7a), and opens a `clarity` judgment child with `input: $answer.brief` and `subject: $cause.fact`. Then:

| Step            | From → To                         | Needs                                                                                                        | Effects                                                                                                                                                                                                              |
| --------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `brief-clear`   | `checking-brief → waiting-on-you` | `children(protocol: judgment:clarity, condition: ended-in, state: settled-yes, where: subject = pendingAsk)` | `emit-message(ask-brief, toRole: user, payloadMap: { brief: $field.pendingBrief })`                                                                                                                                  |
| `brief-unclear` | `checking-brief → talking`        | the same, with `state: settled-missing`                                                                      | none. The `clarity` question's `onSettle.missing` emits `brief-returned { missing: $field.lastRationale }` (`missing: PersonText`) to `chief-of-staff` on the clarity case, which the chief of staff sees as a child |

Telar delivers `brief-returned` only to seats eligible on the clarity case, so the writer's seat is bound `all`, as the chief of staff's role view is. A writer bound to the conversation alone sees the child but receives nothing, and Story 42 asserts the delivery to the writer.

Each ask has its own `pendingAsk`, so a retry with the same Brief opens a new child, and only that child decides. The judgment's `inputHash` stays in the answer facts for accuracy, not for matching. Whether `brief-returned` must be a full Brief depends on whether a person may hold the chief of staff's seat (Q5 in the [README](README.md)). Until then its one text field is `PersonText`.

The ask is bounded by `exchanges` as in T5, so a writer who keeps sending unclear Briefs reaches the bound.

## 3. Module Map

```text
modules/messages/lib/brief.ts      PersonText, personText, BriefSchema (brief/2); StdBriefOptionIntegrity deleted
modules/messages/lib/kinds.ts      brief-returned kind; Ask* variants use BriefSchema
modules/config/lib/schema.ts       sendHook, SendHookInput, SendVerdict
modules/config/lib/send-hook-wire.ts  SendHookArgsWire, SendVerdictWire, toTeam, toWire
modules/protocols/lib/lower-schema.ts  maxLength, string validator, annotations
modules/protocols/lib/conversation.ts  checking-brief state and steps
modules/protocols/lib/guild.ts     hooks.send projection; clarity judgment protocol
scripts/guild-config-plugin.ts     fills hook:guild.send: decodes the wire args, calls the team's hook, encodes the wire verdict
modules/scenarios/lib/messages-pack.ts  stories 8, 9, 39, 40, 41, 42
```

## 4. Boundaries

| Boundary                          | Single source of truth                                                                                                                | Single decode path                                                                                                                                                                                                                                                                                             | Conformance test                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Message and answer schemas → spec | Effect Schemas in `modules/messages`                                                                                                  | `lowerEffectSchema` only                                                                                                                                                                                                                                                                                       | `lower-schema.test.ts`: `maxLength`, string validator and annotations lower exactly; telar's `std-prose-parity.json` and `std-brief-parity.json` pass through pinned `telar scenario run`                                                                                                                                                                                                                             |
| Answer payloads                   | The lowered spec                                                                                                                      | telar's `check_answer`, through `telar scenario run`, `telar check` or `telar answer`                                                                                                                                                                                                                          | Scenario `expectError.fields` exact; CLI test (PR 2)                                                                                                                                                                                                                                                                                                                                                                  |
| Send hook call                    | telar's `hook:<ns>.send` vectors `examples/std-send-hook-vectors.json` (and `telar.stdio.v1.schema.json` once send-hook `$defs` land) | `SendHookArgsWire` decodes args once with `{ onExcessProperty: "error" }`; `SendVerdictWire` encodes the verdict once. The team API never touches the wire. Launch the plugin with `--arg --config --arg <path>` so `hook:guild.send` has the admitted configuration without a prior `guild.config-check` step | `send-hook-wire.test.ts` decodes every vector's args (comparing every mapped field including seat labels) and encodes every vector's verdict byte for byte; story 39 runs both legs through the real plugin; running a scenario with `hooks.send` without `--plugin` exits 2 (`UNSUPPORTED`), and `telar draft`/`check` without `--plugin` (or with a plugin omitting `hook:guild.send`) fails with `PLUGIN_REQUIRED` |
| Team hook module                  | `config.sendHook` (admitted by `admitGuildConfig`)                                                                                    | The plugin imports `module` and reads `export`, once per run. A missing export fails the call with `error`                                                                                                                                                                                                     | Admission test for the reference; plugin test for a missing export                                                                                                                                                                                                                                                                                                                                                    |

## 5. Invariants as Types

| Type                                                                 | Invariant shown in the sketch                                                                                                                                   | Failure it rules out                                                  |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `PersonText` brand                                                   | A field typed `PersonText` lowers with `prose/1` and `audience: person`. It does not stop a new field from being a plain string; the `audience` rule below does | A `PersonText` field that skips the bare-id rule                      |
| `personText(max, description)`                                       | Every Brief field has a length limit and a description                                                                                                          | A Brief that does not fit a phone, an instruction with no description |
| `BriefSchema` under `brief/2`                                        | Every text field and evidence title passes `prose/1` in telar                                                                                                   | A bare id reaching the User, in prose or as a link's label            |
| `SendVerdictWire` `{ allow: false, reason }` with non-empty `reason` | A denial says why, on the wire telar reads                                                                                                                      | A silent withhold, or a deny telar cannot decode                      |
| String nodes in a message payload carry `audience`                   | `lowerEffectSchema` throws on a string with none                                                                                                                | A new person-read field left as a plain string                        |
| `hooks.send` emitted iff `sendHook` is set                           | One place decides whether text is gated                                                                                                                         | A configured hook that telar never calls                              |
| `checking-brief` is the only way into `waiting-on-you`               | No `ask-*` step targets `waiting-on-you` directly (spec test)                                                                                                   | A Brief reaching the User unjudged                                    |

Threat model: honest mistakes. A team hook that allows everything is the team's choice.

## 6. Cross-Repo Contracts

| Contract                                                                     | Owner                          | Here                                                                                               |
| ---------------------------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------- |
| Annotations, `maxLength`, string `validator`, `prose/1`, `brief/2`, fixtures | telar (T6a)                    | `lowerEffectSchema`, `BriefSchema`                                                                 |
| `telar.draft/1`, `telar draft`/`check`/`answer`                              | telar (T6a)                    | PR 2 tests                                                                                         |
| `hook:<ns>.send` args, verdict and vectors                                   | telar (T6a)                    | `SendHookArgsWire`, `SendVerdictWire` only. `SendHookInput` and `SendVerdict` are guild's team API |
| `$cause.fact`, judgment `subject`                                            | telar (T7a)                    | `conversation` story 42 steps                                                                      |
| `children.where`, `ended-in`                                                 | telar (T8a)                    | `conversation` story 42 steps                                                                      |
| `clarity` question                                                           | guild (T7's `GUILD_QUESTIONS`) | `conversation`                                                                                     |

## 7. Size Plan

About 2,600 changed lines in 4 PRs. Generated files: none committed ([ADR 0051](../adr/0051-a-change-above-1000-lines-is-judged-for-a-split.md#generated-files-count-apart)).

| PR  | Scope                                                                                                                                                                                                     | Est. lines | Proof on its own                                                                                                                                                   |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `PersonText`, `BriefSchema` on `brief/2`, delete `StdBriefOptionIntegrity`; lowering of `maxLength`, string validator, annotations, the `audience` rule; T5 scenarios regenerated (rendered text changes) |       ~800 | Stories 8 and 9: a Brief renders from data with refs as titled links; a bare id in `context` or in an evidence title is refused with its field and its fix         |
| 2   | Annotations on every answer schema guild ships; scenarios expecting `fields`; a test running pinned `telar draft`, `check` and `answer` on a scenario trail (`--trail`), then `telar scenario replay`     |       ~650 | Stories 40, 41: instructions list each field's description and limit; check returns only the failing field                                                         |
| 3   | `sendHook` in the configuration; `hooks.send` projection; wire codecs and plugin fill; a fixture hook denying a project's text to any role other than `lead`; story 39 marked B in the inventory (Q2)     |       ~650 | Story 39 in `scenarios/config/`: `message-withheld` with the reason for the reviewer's seat, `message-delivered` for the lead's; a draft denied in a fresh process |
| 4   | `checking-brief`, the `clarity` judgment wiring, `brief-returned`; Stories 4 and 7 updated through the scenario template                                                                                  |       ~600 | Story 42: an unclear Brief returns, the same Brief resubmitted clears, and the User's decision then pays the right class                                           |

Each PR's guild and telar prerequisites and its pin are in the [README](README.md#order).

## 8. First Failing Tests

1. `guild/story-9-bare-id-refused`: `AskNonReserved` whose `context` says "see c-000004" fails with exactly `{ path: "/brief/context", code: "validator:telar.std/prose/1", fix: <telar's fix naming the typed ref> }`, and one whose evidence title is `c-000004` fails at `/brief/evidence/0/title` with `code: "validator:telar.std/prose/1"`; an evidence title containing a newline fails at `/brief/evidence/0/title` with `code: "validator:telar.std/brief/2"` (the inline-text title check) (PR 1). For standalone `PersonText` fields, `code` is `"validator:telar.std/prose/1"`, which refuses any bare RFC 3986 scheme token (`scheme:`) as well as bare ids.
2. `guild/story-8-brief-renders`: the recorded `ask-brief` `rendered` equals the expected Markdown (PR 1). On the T6.1 pin bump, T5 tracer scenarios tolerate the per-case `case-opened` delivery marker and `message-delivered` facts emitted on every T6a+ case even when `hooks.send` is absent.
3. `draft-check-answer.test.ts`: a draft with one over-long `headline` gets exactly one problem; `telar check` rehearses staging and rollback identically to `telar answer` (catching step precondition/variant refusals without mutating the SQLite trail, and requiring `--plugin` whenever the trail's pinned spec declares `hooks.send` or plugin `check:` points) (PR 2).
4. `guild/story-39-send-hook-withholds`: the reviewer's seat gets `message-withheld` with the hook's reason and the lead's seat gets `message-delivered`. Running the scenario without `--plugin guild` exits 2 with `UNSUPPORTED` (naming `spec.hooks.send [hook:guild.send]`), and running with a plugin omitting `hook:guild.send` fails. In a fresh process on a trail where the reviewer holds an open debt (shown on a probe spec until T8 adds reviewer debts to `outcome`), `telar draft` and `telar check` fail with `PLUGIN_REQUIRED` without `--plugin guild` (or with a plugin omitting `hook:guild.send`); with `--plugin guild --exec node --arg scripts/guild-config-plugin.ts --arg --config --arg <config.json>`, `telar draft` for the reviewer's seat exits with `SEND_DENIED` and writes no file, and for the lead's seat writes the draft (PR 3).
5. `guild/story-42-unclear-brief-returns`: an unclear Brief goes back with `missing`, the chief of staff submits the same Brief, the second clarity child settles `yes`, the User owes the decision, and `ResolveDecision` is admitted under the recorded `pendingDecisionClass` (PR 4).

## 9. Out of Scope

- Where draft files live (T11 workspaces). Panel forms from answer schemas (T17).
- Gating text other than messages and drafts, such as panel views (T17).
- Notifications to the User's channels (story 10, Q2 in the [README](README.md)).
