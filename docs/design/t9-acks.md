# T9 Design: Acks

## 1. Goal and Binding Decisions

Each message kind guild ships declares its ack, a deadline and a miss policy. A missed ack fires its policy exactly once per attempt. Time to read and time to ack are measures with the fixed dimensions. Stories 43 and 44.

Depends on telar T9a (ack declarations, read and ack facts, deadlines, miss actions) and T6 (delivery facts, the message kinds). PR 3 needs `defineQuery` (Q1 in the [README](README.md)).

- The ack is declared and programmable: none, read, std's `Ack` (understood, will-do, or cannot with a reason), or a shape of its own, with `within` and `onMiss`. std's default wakes the seat once more, then opens a case for the responsible role ([ADR 0031](../adr/0031-each-message-kind-declares-its-ack.md)).
- Measures have fixed dimensions: case, project, repo, role, seat, model, account and spec version ([ADR 0015](../adr/0015-measures-are-long-format-rows-with-fixed-dimensions-and-a-catalog.md)). ADR 0031 adds runtime for these two. A dimension the trail does not hold is n/a, never zero.

## 2. Data Shapes (`modules/messages`)

```ts
const DurationMs = Schema.Int.pipe(
  Schema.check(Schema.isGreaterThan(0)),
  Schema.brand("DurationMs"),
);

export type MissAction =
  | { readonly _tag: "Redeliver" }
  | { readonly _tag: "Open"; readonly protocol: ProtocolName; readonly forRole: GuildRole };
export type MissPolicy = readonly [MissAction, ...MissAction[]];

export type AckDecl =
  | { readonly kind: "none" }
  | { readonly kind: "read"; readonly within: DurationMs; readonly onMiss: MissPolicy }
  | {
      readonly kind: "answer";
      readonly shape: "ack" | SchemaRef;
      readonly within: DurationMs;
      readonly onMiss: MissPolicy;
    };

// std's default, built to telar's std-ack contract
export const defaultMissPolicy = (responsible: GuildRole): MissPolicy => [
  { _tag: "Redeliver" },
  { _tag: "Open", protocol: "missed-ack", forRole: responsible },
];

export function defineMessageKind<P>(def: {
  readonly name: MessageKindName;
  readonly payload: Schema.Codec<P>;
  readonly template: LogicLessTemplate<P>;
  readonly ack: AckDecl; // required: no kind ships without deciding it
}): MessageKind<P>;
```

T5 hardcodes `{ kind: "none" }` in `defineMessageKind` and in `messageDecl`. Both become `AckDecl`, lowered to `messageDecl.ack`. A protocol may override per kind (`protocol.acks`), and the protocol's value wins.

| Kind                                     | Ack          | Within | onMiss                                |
| ---------------------------------------- | ------------ | ------ | ------------------------------------- |
| `ask-brief` (to the User)                | read         | 4 h    | `defaultMissPolicy("chief-of-staff")` |
| `brief-returned` (to the chief of staff) | answer `ack` | 1 h    | `defaultMissPolicy("chief-of-staff")` |

These values are guild's defaults, chosen conservative. They are tuned with the timing measures.

`missed-ack` protocol: `open → handling → closed`. Its data is `{ message, messageKind, toRole }`, filled from the miss. The responsible role answers `Handled { note: PersonText }`. It has no loop, and its seat has the default view.

Measures (`modules/queries`, on `defineQuery`, Q1):

```ts
// One row per (message, seat that received it). n/a is null, never 0.
const AckTimingRow = Schema.Struct({
  case: NE,
  project: Schema.NullOr(NE),
  repo: Schema.NullOr(NE),
  role: GuildRoleSchema,
  seat: NE,
  model: Schema.NullOr(NE),
  account: Schema.NullOr(NE),
  runtime: Schema.NullOr(NE),
  specVersion: NE,
  messageKind: NE,
  sentAtMs: Schema.Int,
  readMs: Schema.NullOr(Schema.Int),
  ackMs: Schema.NullOr(Schema.Int), // null: not read / not acked / no ack declared
});
export const timeToRead = defineQuery({
  name: "time-to-read",
  version: 1,
  row: AckTimingRow,
  sql: "...",
});
export const timeToAck = defineQuery({
  name: "time-to-ack",
  version: 1,
  row: AckTimingRow,
  sql: "...",
});
```

`model`, `account` and `runtime` come from the seat's labels on `seat-bound` (telar T7a, T9a). Scenarios set them. Seating fills them for real seats in T12. `repo` is null until a message carries one.

## 3. Module Map

```text
modules/messages/lib/ack.ts        AckDecl, MissPolicy, DurationMs, defaultMissPolicy
modules/messages/lib/template.ts   defineMessageKind takes AckDecl (the hardcoded NoAck goes)
modules/protocols/lib/builder.ts   messageDecl.ack and protocol.acks lowering
modules/protocols/lib/missed-ack.ts  the missed-ack protocol
modules/queries/lib/acks.ts        timeToRead, timeToAck
modules/scenarios/lib/acks-pack.ts stories 43, 44
```

## 4. Boundaries

| Boundary               | Single source of truth                                 | Single decode path                                                            | Conformance test                                                                                                                           |
| ---------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Ack declaration → spec | `AckDecl` in `defineMessageKind`                       | The builder lowers it to `messageDecl.ack` or `protocol.acks`. No second copy | `compile.test.ts`: lowered JSON passes pinned `telar check scenario`; `within: 0` cannot be built (type) and is refused by telar (fixture) |
| `Ack` answers          | telar's built-in `ack` shape and `std-ack-parity.json` | telar's `check_answer`                                                        | Scenario: `Cannot` without `reason` refused at `/reason`                                                                                   |
| Timing rows            | The trail                                              | `defineQuery` decodes each row once with `AckTimingRow`                       | Query test on the trail of story 43's scenario. A changed fact name fails both                                                             |

## 5. Invariants as Types

| Type                                  | Invariant shown in the sketch                                                 | Failure it rules out               |
| ------------------------------------- | ----------------------------------------------------------------------------- | ---------------------------------- |
| `AckDecl` union                       | `none` has no deadline. `read` and `answer` always have `within` and `onMiss` | A deadline nobody handles          |
| `MissPolicy` non-empty tuple          | At least one action                                                           | A miss that does nothing           |
| `DurationMs` branded positive integer | Built from an integer, never a float                                          | `5000.0` read as a missing integer |
| `defineMessageKind.ack` required      | Every kind decides its ack                                                    | Acks left at a hidden default      |
| `AckTimingRow` nullable dimensions    | Missing data is null                                                          | n/a reported as zero               |

Threat model: honest mistakes. A runtime that reports `read` falsely is trusted.

## 6. Cross-Repo Contracts

| Contract                                                                        | Owner                                                        | Here                           |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------ |
| `messageDecl.ack`, `protocol.acks`, built-in `ack`, `std-ack.md` default policy | telar (T9a)                                                  | `AckDecl`, `defaultMissPolicy` |
| `message-read`, `message-acked`, `ack-missed`, `message-delivered` facts        | telar (T9a, T6a)                                             | `timeToRead`, `timeToAck` SQL  |
| Seat labels `runtime`, `model`, `account`                                       | guild (this ticket) names the keys. telar (T7a) carries them | scenarios now, seating in T12  |

## 7. Size Plan

About 1,700 changed lines in 3 PRs. Generated files: none committed.

| PR  | Scope                                                                                                                                                                                                   | Est. lines | Proof on its own                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------: | ---------------------------------------------------------------------------------------------------- |
| 1   | Pin to T9a; `AckDecl`, `defineMessageKind`, builder lowering; acks on `ask-brief` and `brief-returned`; `missed-ack` protocol                                                                           |       ~650 | Compile tests; T5 and T6 scenarios green with the new acks (reads added where a deadline would pass) |
| 2   | Scenarios: read before the deadline, then no miss; two misses then silence (redeliver, then a `missed-ack` case for the chief of staff, then nothing more); `Ack` answer met; `Cannot` met and recorded |       ~650 | Story 43 in pinned `telar scenario run` with replay                                                  |
| 3   | `timeToRead`, `timeToAck` on `defineQuery`; tests on story 43's trail with two seats labelled by model and account                                                                                      |       ~400 | Story 44: rows group by model and account, and an unread message has `readMs: null`                  |

## 8. First Failing Tests

1. `guild/story-43-miss-fires-once`: `ask-brief` at t=0, clock to 4 h + 1 ms gives one `ack-missed` attempt 1 and a redelivery, clock to 8 h + 2 ms gives attempt 2 and one `missed-ack` case, clock to 24 h gives nothing new (PR 2).
2. `guild/story-43-read-prevents-miss` (PR 2).
3. `time-to-read.test.ts`: two seats, one read after 90 s, one never; rows `[90000, null]` with their labels (PR 3).

## 9. Out of Scope

- Returning a `Cannot` to its sender as a debt (Q3 in the [README](README.md)).
- Alerts on slow reads (T13). Notifications to the User's channels (story 10, Q2).
- Settings resolution of acks by repo, project and area. Acks resolve kind → protocol here, as ADR 0031 states.
