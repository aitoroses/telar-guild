# T9 Design: Acks

## 1. Goal and Binding Decisions

Each message kind guild ships declares its ack, a deadline and a miss policy. A missed ack fires its policy exactly once per attempt. Time to read and time to ack are measures with the fixed dimensions. Stories 43 and 44.

Depends on telar T9a (ack declarations, read and ack facts, deadlines, miss actions), T6 PR 4 (`brief-returned`) and, for PR 3, `defineQuery` (Q1) and every other Milestone B PR, because it switches the gate. The [README](README.md#order) gives the pin of each PR.

- The ack is declared and programmable: none, read, std's `Ack` (understood, will-do, or cannot with a reason), or a shape of its own, with `within` and `onMiss`. std's default wakes the seat once more, then opens a case for the responsible role ([ADR 0031](../adr/0031-each-message-kind-declares-its-ack.md)).
- Measures have fixed dimensions: case, project, repo, role, seat, model, account and spec version ([ADR 0015](../adr/0015-measures-are-long-format-rows-with-fixed-dimensions-and-a-catalog.md)). ADR 0031 adds runtime for these two. A dimension the trail does not hold is n/a, never zero.

## 2. Data Shapes (`modules/messages`)

```ts
const DurationMs = Schema.Int.pipe(
  Schema.check(Schema.isGreaterThan(0)),
  Schema.brand("DurationMs"),
);

// Mirrors telar's wire field for field (T9a §2): { kind: "open", protocol, forRole, dataMap }
export type MessageArg = { readonly $message: "id" | "kind" | "toRole" | "case" };
export type MissAction =
  | { readonly _tag: "Redeliver" }
  | {
      readonly _tag: "Open";
      readonly protocol: ProtocolName;
      readonly forRole: GuildRole;
      readonly dataMap: Readonly<Record<string, MessageArg | { readonly $literal: unknown }>>;
    };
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
  {
    _tag: "Open",
    protocol: "missed-ack",
    forRole: responsible,
    dataMap: {
      message: { $message: "id" },
      messageKind: { $message: "kind" },
      toRole: { $message: "toRole" },
    },
  },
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

`missed-ack` protocol: `open → handling → closed`. Its `openData` is `{ message, messageKind, toRole }`, exactly the keys of `defaultMissPolicy`'s `dataMap`. telar refuses at admission a `dataMap` key outside the target's `openData` or a required `openData` key the map leaves out. The responsible role answers `Handled { note: PersonText }`. It has no loop, and its seat has the default view.

Measures (`modules/queries`, on `defineQuery`, Q1) are long-format rows (ADR 0015), one per measure, message and seat that received it:

```ts
const AckMeasureRow = Schema.Struct({
  measure: Schema.Literals(["time-to-read", "time-to-ack"]),
  message: NE, // the message's fact id: with seat and measure, the row's key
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
  atMs: Schema.Int, // the first delivery to this seat
  attempts: Schema.Int, // deliveries to this seat up to the read or ack, or up to now
  valueMs: Schema.NullOr(Schema.Int), // null: not read, not acked, or no ack of this kind declared
});
export const ackMeasures = defineQuery({
  name: "ack-measures",
  version: 1,
  row: AckMeasureRow,
  sql: "...",
});

// The catalog entries for these two measures (ADR 0015), checked against T10.1's MeasureCatalogEntry
export const ACK_MEASURE_CATALOG = [
  {
    name: "time-to-read",
    unit: "ms",
    kind: "duration",
    aggregations: ["count", "p50", "p90", "max"],
  },
  {
    name: "time-to-ack",
    unit: "ms",
    kind: "duration",
    aggregations: ["count", "p50", "p90", "max"],
  },
] as const satisfies readonly MeasureCatalogEntry[];
```

A duration runs from the first `message-delivered` to that seat to its `message-read` or `message-acked`, so a redelivery adds to `attempts`, not a second row. A withheld message has no row for that seat.

## 3. Module Map

```text
modules/messages/lib/ack.ts        AckDecl, MissPolicy, DurationMs, defaultMissPolicy
modules/messages/lib/template.ts   defineMessageKind takes AckDecl (the hardcoded NoAck goes)
modules/protocols/lib/builder.ts   messageDecl.ack and protocol.acks lowering
modules/protocols/lib/missed-ack.ts  the missed-ack protocol
modules/queries/lib/acks.ts        ackMeasures, ACK_MEASURE_CATALOG
modules/scenarios/lib/acks-pack.ts stories 43, 44
```

## 4. Boundaries

| Boundary               | Single source of truth                                                          | Single decode path                                                                                                                                                                          | Conformance test                                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Ack declaration → spec | `AckDecl` in `defineMessageKind`                                                | The builder lowers it to `messageDecl.ack` or `protocol.acks` and never emits `"ack"` in `spec.schemas` (`telar` reserves `schemas.ack`). No second copy                                    | `compile.test.ts`: lowered JSON passes pinned `telar check scenario`; `within: 0` cannot be built (type) and is refused by telar (fixture) |
| `Ack` answers          | telar's built-in `ack` shape (`builtin_ack_schema()`) and `std-ack-parity.json` | telar's `check_answer` (live, replay, and `telar draft`/`check`/`answer`, including on closed cases)                                                                                        | Scenario: `Cannot` without `reason` refused at `/reason`                                                                                   |
| Timing rows            | The trail                                                                       | `defineQuery` decodes each row once with `AckMeasureRow`, joining `message-delivered` (excluding `message-withheld`, guaranteed present on every T6a+ case by the per-case delivery marker) | Story 44's query proof on its own scenario's trail (README). A changed fact name fails it                                                  |
| Miss open data         | telar's `MissAction::Open.dataMap`                                              | The builder lowers `dataMap` as written (validated by telar against both `target.openData` and required unsourced `target.data_schema` fields). No second mapping                           | `compile.test.ts`: telar refuses a `dataMap` without `toRole` and one with an extra key                                                    |

## 5. Invariants as Types

| Type                                          | Invariant shown in the sketch                                                                                                        | Failure it rules out                        |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| `AckDecl` union                               | `none` has no deadline. `read` and `answer` always have `within` and `onMiss`                                                        | A deadline nobody handles                   |
| `MissPolicy` non-empty tuple                  | At least one action                                                                                                                  | A miss that does nothing                    |
| `DurationMs` branded positive integer         | A positive safe integer. `5000.0` and `5000` are one JavaScript number, so lexical integerness is telar's, checked on the wire token | A zero or fractional deadline               |
| `defineMessageKind.ack` required              | Every kind decides its ack                                                                                                           | Acks left at a hidden default               |
| `AckMeasureRow` nullable dimensions and value | Missing data is null; the key is `(measure, message, seat)`                                                                          | n/a reported as zero, two rows for one wait |

Threat model: honest mistakes. A runtime that reports `read` falsely is trusted.

## 6. Cross-Repo Contracts

| Contract                                                                                   | Owner                                                        | Here                              |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------ | --------------------------------- |
| `messageDecl.ack`, `protocol.acks`, built-in `ack`, `std-ack.md` default policy            | telar (T9a)                                                  | `AckDecl`, `defaultMissPolicy`    |
| `message-read`, `message-acked`, `ack-missed`, `message-delivered`, `clock-advanced` facts | telar (T9a, T6a)                                             | `ackMeasures` SQL                 |
| `MissAction::Open.dataMap` and `$message` args                                             | telar (T9a)                                                  | `MissAction`, `defaultMissPolicy` |
| `MeasureCatalogEntry`, the one catalog type                                                | guild (T10.1, in Milestone B)                                | `ACK_MEASURE_CATALOG`             |
| Seat labels `runtime`, `model`, `account`                                                  | guild (this ticket) names the keys. telar (T7a) carries them | scenarios now, seating in T12     |

## 7. Size Plan

About 1,700 changed lines in 3 PRs. Generated files: none committed.

| PR  | Scope                                                                                                                                                                    | Est. lines | Proof on its own                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------: | ---------------------------------------------------------------------------------------------------- |
| 1   | `AckDecl`, `defineMessageKind`, builder lowering with `dataMap`; acks on `ask-brief` and `brief-returned`; `missed-ack` protocol                                         |       ~700 | Compile tests; T5 and T6 scenarios green with the new acks (reads added where a deadline would pass) |
| 2   | Scenarios: read before the deadline, then no miss; two misses then silence; `Ack` answer met; `Cannot` met and recorded; a read by a seat the gate withheld from refused |       ~700 | Story 43 in pinned `telar scenario run` with replay                                                  |
| 3   | `ackMeasures` and its catalog entries; story 44's scenario and query proof; the gate switched to `--require-milestone B` (the last PR of Milestone B)                    |       ~450 | Story 44 credited by its query proof; `just stories` requires B                                      |

## 8. First Failing Tests

1. `guild/story-43-miss-fires-once`: `ask-brief` at t=0, clock to 4 h + 1 ms gives one `ack-missed` attempt 1 and a redelivery, clock to 8 h + 2 ms gives attempt 2 and one `missed-ack` case whose data is `{ message: <the message's id>, messageKind: "ask-brief", toRole: "user" }`, clock to 24 h gives nothing new (PR 2).
2. `guild/story-43-read-prevents-miss` (PR 2).
3. `guild/story-43-withheld-read-refused`: a `read` from a seat whose delivery was withheld is refused with `MESSAGE_NOT_DELIVERED`, and the miss still fires (PR 2).
4. `guild/story-44-ack-measures`: the scenario runs the shipped path. The chief of staff submits an unclear Brief, the clarity judgment settles `missing` and closes, and its `brief-returned` (ack `answer`) reaches two chief-of-staff seats with different `model` and `account` labels. The ack debt is listed for both seats although the clarity case is closed. Seat A reads after 90 s and acks `Understood` after 150 s. The ack is message-level (T9a), so seat B's rows are `time-to-read` null and `time-to-ack` null, and after the deadline passes no `ack-missed` is recorded for that message. The chief of staff then submits a second unclear Brief; its clarity case closes, its `brief-returned` goes unanswered, and at 1 h + 1 ms `ack-missed` attempt 1 redelivers it to both seats, whose rows show `attempts: 2`. The rows are `time-to-read` `[90000, null]` and `time-to-ack` `[150000, null]`, each with its message, seat and every fixed dimension (PR 3).

## 9. Out of Scope

- Returning a `Cannot` to its sender as a debt (Q3 in the [README](README.md)).
- Alerts on slow reads (T13). Notifications to the User's channels (story 10, Q2).
- Settings resolution of acks by repo, project and area. Acks resolve kind → protocol here, as ADR 0031 states.
