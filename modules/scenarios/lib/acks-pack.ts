import assert from "node:assert/strict";
import * as Schema from "effect/Schema";
import {
  areaId,
  projectId,
  repoRelativePath,
  testConfig,
  testConfigInput,
  type AdmittedGuildConfig,
} from "../../config/index.ts";
import { HOUR_MS } from "../../messages/index.ts";
import { SEAT_LABEL_KEYS, guildInstallation } from "../../protocols/index.ts";
import { ackMeasures, defineQuery, type AckMeasureRow, type TrailDb } from "../../queries/index.ts";
import {
  PROOF_REF,
  SMALL_DESIGN,
  bindChild,
  READY_SHAPE,
  buildResult,
  outcomeConfig,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import { TRACER_VALID_BRIEF, type NamedScenarioFile } from "./tracer-fixtures.ts";

const ASK_PAYLOAD = {
  _tag: "AskNonReserved",
  brief: TRACER_VALID_BRIEF,
  operation: { _tag: "AcceptScope", project: "demo-app", scopeId: "v2" },
} as const;
const CONV_DATA = {
  kind: "subject",
  title: "Ack check",
  doneWhen: "Ack policy verified",
  area: "core",
  notes: [],
} as const;

function startConv(config: AdmittedGuildConfig, id: string, title: string) {
  return storyScenario({
    id: scenarioId(id),
    title,
    stories: [storyId("story-43")],
    origin: { kind: "compiled-from-config", config },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$c1", { protocol: "conversation", data: CONV_DATA })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$user", { binding: "all", role: "user" });
}

function clearAskBrief(
  config: AdmittedGuildConfig,
  id: string,
  title: string,
  verifyEmit: boolean,
) {
  return startConv(config, id, title)
    .answer(
      { case: "$c1", seat: "$cos", payload: ASK_PAYLOAD },
      {
        id: "ask-brief",
        bind: { $cl1: { kind: "case", protocol: "clarity", parent: "$c1", index: -1 } },
      },
    )
    .bindSeat("$rev1", {
      binding: "case",
      role: "reviewer",
      case: "$cl1",
      labels: { rung: "cheap" },
    })
    .answer(
      {
        case: "$cl1",
        seat: "$rev1",
        payload: { option: "yes", probability: 0.95, cost: 0.001, rationale: "Clear brief" },
      },
      {
        id: "clarity-yes",
        bind: { $m1: { kind: "message", messageKind: "ask-brief", case: "$c1" } },
        ...(verifyEmit
          ? {
              expect: {
                states: { $cl1: "settled-yes", $c1: "waiting-on-you" },
                trail: {
                  scope: "step" as const,
                  contains: [
                    {
                      kind: "message-recorded",
                      case_id: "$c1",
                      message_kind: "ask-brief",
                      to_role: "user",
                    },
                    { kind: "message-delivered", message: "$m1", seat_id: "$user", attempt: 1 },
                  ],
                },
              },
            }
          : {}),
      },
    );
}

const Story44FactsQuery = defineQuery({
  name: "story-44-trail-facts",
  version: 1,
  sql: `SELECT seq, id, kind, case_id, spec_version, at_ms, payload
        FROM facts
        WHERE kind IN ('case-opened', 'seat-bound', 'message-recorded', 'message-delivered')
        ORDER BY seq ASC`,
  row: Schema.Struct({
    seq: Schema.Int,
    id: Schema.NonEmptyString,
    kind: Schema.NonEmptyString,
    case_id: Schema.NullOr(Schema.NonEmptyString),
    spec_version: Schema.NonEmptyString,
    at_ms: Schema.Int,
    payload: Schema.NonEmptyString,
  }),
});

const EXPECTED_ROW_KEYS = [
  "account",
  "atMs",
  "attempts",
  "case",
  "measure",
  "message",
  "messageKind",
  "model",
  "project",
  "repo",
  "role",
  "runtime",
  "seat",
  "specVersion",
  "valueMs",
] as const;

const parseJsonObj = (raw: string): Readonly<Record<string, unknown>> =>
  Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(JSON.parse(raw));
const strField = (obj: Readonly<Record<string, unknown>>, key: string): string => {
  const val = obj[key];
  return typeof val === "string" ? val : "";
};

const isAllBinding = Schema.is(Schema.Struct({ kind: Schema.Literal("all") }));

function assertStory44AckMeasures(trail: TrailDb): undefined {
  const facts = Story44FactsQuery.run(trail);
  const casesByProtocol = new Map<string, string[]>();
  const seatIdByKey = new Map<string, string>();
  const recorded: {
    readonly id: string;
    readonly caseId: string;
    readonly specVersion: string;
    readonly messageKind: string;
  }[] = [];
  const firstDeliveryAt = new Map<string, number>();

  for (const fact of facts) {
    const payload = parseJsonObj(fact.payload);
    if (fact.kind === "case-opened" && fact.case_id !== null) {
      const protocol = strField(payload, "protocol");
      const list = casesByProtocol.get(protocol) ?? [];
      list.push(fact.case_id);
      casesByProtocol.set(protocol, list);
    } else if (fact.kind === "seat-bound") {
      const seatId = strField(payload, "seat_id");
      const role = strField(payload, "role");
      const labels = payload["labels"];
      const model =
        typeof labels === "object" &&
        labels !== null &&
        typeof Reflect.get(labels, "model") === "string"
          ? String(Reflect.get(labels, "model"))
          : "";
      if (role !== "architect" || isAllBinding(payload["binding"])) {
        seatIdByKey.set(`${role}:${model}`, seatId);
      }
    } else if (fact.kind === "message-recorded" && fact.case_id !== null) {
      recorded.push({
        id: fact.id,
        caseId: fact.case_id,
        specVersion: fact.spec_version,
        messageKind: strField(payload, "message_kind"),
      });
    } else if (fact.kind === "message-delivered") {
      const key = `${strField(payload, "message")}:${strField(payload, "seat_id")}`;
      if (!firstDeliveryAt.has(key)) firstDeliveryAt.set(key, fact.at_ms);
    }
  }

  const clarityCases = casesByProtocol.get("clarity") ?? [];
  const outcomeCases = casesByProtocol.get("outcome") ?? [];
  assert.equal(clarityCases.length, 2, "expected 2 clarity cases");
  assert.equal(outcomeCases.length, 1, "expected 1 outcome case");
  assert.equal(recorded.length, 3, "expected 3 message-recorded facts");
  const [cl1, cl2] = clarityCases;
  const [o1] = outcomeCases;
  const [m1, m2, m3] = recorded;
  const cosA = seatIdByKey.get("chief-of-staff:model-a");
  const cosB = seatIdByKey.get("chief-of-staff:model-b");
  const arch = seatIdByKey.get("architect:");
  assert.ok(
    cl1 !== undefined &&
      cl2 !== undefined &&
      o1 !== undefined &&
      m1 !== undefined &&
      m2 !== undefined &&
      m3 !== undefined &&
      cosA !== undefined &&
      cosB !== undefined &&
      arch !== undefined,
  );
  assert.equal(m1.caseId, cl1);
  assert.equal(m2.caseId, cl2);
  assert.equal(m3.caseId, o1);

  const deliveryAt = (message: string, seat: string): number => {
    const at = firstDeliveryAt.get(`${message}:${seat}`);
    assert.ok(at !== undefined, `missing message-delivered for (${message}, ${seat})`);
    return at;
  };

  const makePair = (
    msg: (typeof recorded)[number],
    dims: {
      readonly project: string | null;
      readonly repo: string | null;
      readonly role: AckMeasureRow["role"];
      readonly seat: string;
      readonly model: string | null;
      readonly account: string | null;
      readonly runtime: string | null;
      readonly attempts: number;
      readonly readMs: number | null;
      readonly ackMs: number | null;
    },
  ): readonly AckMeasureRow[] => {
    const base = {
      message: msg.id,
      case: msg.caseId,
      project: dims.project,
      repo: dims.repo,
      role: dims.role,
      seat: dims.seat,
      model: dims.model,
      account: dims.account,
      runtime: dims.runtime,
      specVersion: msg.specVersion,
      messageKind: msg.messageKind,
      atMs: deliveryAt(msg.id, dims.seat),
      attempts: dims.attempts,
    };
    return [
      { ...base, measure: "time-to-ack", valueMs: dims.ackMs },
      { ...base, measure: "time-to-read", valueMs: dims.readMs },
    ];
  };

  const expected: readonly AckMeasureRow[] = [
    ...makePair(m1, {
      project: null,
      repo: null,
      role: "chief-of-staff",
      seat: cosA,
      model: "model-a",
      account: "acct-a",
      runtime: "rt-a",
      attempts: 1,
      readMs: 90_000,
      ackMs: 150_000,
    }),
    ...makePair(m1, {
      project: null,
      repo: null,
      role: "chief-of-staff",
      seat: cosB,
      model: "model-b",
      account: "acct-b",
      runtime: "rt-b",
      attempts: 1,
      readMs: null,
      ackMs: null,
    }),
    ...makePair(m2, {
      project: null,
      repo: null,
      role: "chief-of-staff",
      seat: cosA,
      model: "model-a",
      account: "acct-a",
      runtime: "rt-a",
      attempts: 2,
      readMs: null,
      ackMs: null,
    }),
    ...makePair(m2, {
      project: null,
      repo: null,
      role: "chief-of-staff",
      seat: cosB,
      model: "model-b",
      account: "acct-b",
      runtime: "rt-b",
      attempts: 2,
      readMs: null,
      ackMs: null,
    }),
    ...makePair(m3, {
      project: "beta",
      repo: "beta-svc",
      role: "architect",
      seat: arch,
      model: null,
      account: null,
      runtime: null,
      attempts: 1,
      readMs: 2_345,
      ackMs: null,
    }),
  ].toSorted(
    (a, b) =>
      a.atMs - b.atMs ||
      a.message.localeCompare(b.message) ||
      a.seat.localeCompare(b.seat) ||
      a.measure.localeCompare(b.measure),
  );

  const rows = ackMeasures.run(trail);
  assert.equal(
    rows.length,
    expected.length,
    `expected ${expected.length} rows, got ${rows.length}`,
  );
  for (const row of rows) {
    assert.deepEqual(Object.keys(row).toSorted(), [...EXPECTED_ROW_KEYS]);
  }
  assert.deepEqual(rows, expected);
  return undefined;
}

function buildStory44AckMeasures(config: AdmittedGuildConfig) {
  const labelsA = {
    [SEAT_LABEL_KEYS.runtime]: "rt-a",
    [SEAT_LABEL_KEYS.model]: "model-a",
    [SEAT_LABEL_KEYS.account]: "acct-a",
  } as const;
  const labelsB = {
    [SEAT_LABEL_KEYS.runtime]: "rt-b",
    [SEAT_LABEL_KEYS.model]: "model-b",
    [SEAT_LABEL_KEYS.account]: "acct-b",
  } as const;
  const betaAskPayload = {
    _tag: "AskNonReserved",
    brief: TRACER_VALID_BRIEF,
    operation: { _tag: "AcceptScope", project: "beta", scopeId: "v2" },
  } as const;

  return storyScenario({
    id: scenarioId("guild/story-44-ack-measures"),
    title:
      "Story 44: time-to-read and time-to-ack measured with every fixed dimension including project and repo",
    stories: [storyId("story-44")],
    origin: {
      kind: "compiled-from-config",
      config,
      seatLabels: {
        "chief-of-staff": {
          [SEAT_LABEL_KEYS.runtime]: ["rt-a", "rt-b"],
          [SEAT_LABEL_KEYS.model]: ["model-a", "model-b"],
          [SEAT_LABEL_KEYS.account]: ["acct-a", "acct-b"],
        },
      },
    },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$c1", { protocol: "conversation", data: { ...CONV_DATA, area: "beta" } })
    .bindSeat("$cos_a", { binding: "all", role: "chief-of-staff", labels: labelsA })
    .bindSeat("$cos_b", { binding: "all", role: "chief-of-staff", labels: labelsB })
    .answer(
      { case: "$c1", seat: "$cos_a", payload: betaAskPayload },
      {
        id: "ask-unclear-1",
        bind: { $cl1: { kind: "case", protocol: "clarity", parent: "$c1", index: -1 } },
      },
    )
    .bindSeat("$rev1", {
      binding: "case",
      role: "reviewer",
      case: "$cl1",
      labels: { rung: "cheap" },
    })
    .answer(
      {
        case: "$cl1",
        seat: "$rev1",
        payload: {
          option: "missing",
          probability: 0.95,
          cost: 0.001,
          rationale: "Missing evidence",
        },
      },
      {
        id: "settle-missing-1",
        bind: { $m1: { kind: "message", messageKind: "brief-returned", case: "$cl1" } },
        expect: {
          phases: { $cl1: "closed" },
          seatDebts: {
            $cos_a: [
              { case: "$c1", shape: "talking-answer" },
              { case: "$cl1", shape: "ack" },
            ],
            $cos_b: [
              { case: "$c1", shape: "talking-answer" },
              { case: "$cl1", shape: "ack" },
            ],
          },
        },
      },
    )
    .clock({ advanceMs: 90_000 }, { id: "clock-90s" })
    .read({ seat: "$cos_a", message: "$m1" }, { id: "cos-a-reads-m1" })
    .clock({ advanceMs: 60_000 }, { id: "clock-150s" })
    .answer(
      { case: "$cl1", seat: "$cos_a", message: "$m1", payload: { _tag: "Understood" } },
      { id: "cos-a-acks-m1", expect: { debts: { $cl1: {} } } },
    )
    .clock(
      { advanceMs: HOUR_MS },
      {
        id: "clock-past-m1-deadline",
        expect: { trail: { scope: "step", absent: [{ kind: "ack-missed", message: "$m1" }] } },
      },
    )
    .answer(
      { case: "$c1", seat: "$cos_a", payload: betaAskPayload },
      {
        id: "ask-unclear-2",
        bind: { $cl2: { kind: "case", protocol: "clarity", parent: "$c1", index: -1 } },
      },
    )
    .bindSeat("$rev2", {
      binding: "case",
      role: "reviewer",
      case: "$cl2",
      labels: { rung: "cheap" },
    })
    .answer(
      {
        case: "$cl2",
        seat: "$rev2",
        payload: { option: "missing", probability: 0.95, cost: 0.001, rationale: "Still missing" },
      },
      {
        id: "settle-missing-2",
        bind: { $m2: { kind: "message", messageKind: "brief-returned", case: "$cl2" } },
        expect: { phases: { $cl2: "closed" } },
      },
    )
    .clock(
      { advanceMs: HOUR_MS + 1 },
      {
        id: "clock-m2-miss-1",
        expect: {
          trail: {
            scope: "step",
            contains: [
              { kind: "ack-missed", message: "$m2", attempt: 1, action: "redeliver" },
              { kind: "message-delivered", message: "$m2", seat_id: "$cos_a", attempt: 2 },
              { kind: "message-delivered", message: "$m2", seat_id: "$cos_b", attempt: 2 },
            ],
          },
        },
      },
    )
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: "beta",
        data: {
          project: "beta",
          title: "Beta ack dimensions",
          doneWhen: "Checks green",
          subtraction: "Remove legacy path",
        },
      },
      { id: "open-beta-outcome", expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$lead", { binding: "scope", role: "lead", scope: "beta" })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .bindSeat("$arch", { binding: "all", role: "architect" })
    .answer(
      { case: "$o1", seat: "$builder", payload: { ...SMALL_DESIGN } },
      {
        id: "outcome-design",
        bind: { $design: bindChild("reading", "architect") },
        expect: { states: { $o1: "design-review" } },
      },
    )
    .bindSeat("$design_arch", { binding: "case", role: "architect", case: "$design" })
    .answer(
      { case: "$design", seat: "$design_arch", payload: READY_SHAPE },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go" } },
      {
        id: "outcome-go",
        bind: { $proof: bindChild("proof") },
        expect: { states: { $o1: "building", $proof: "writing" } },
      },
    )
    .bindSeat("$ver_proof", { binding: "case", role: "verifier", case: "$proof" })
    .answer(
      { case: "$proof", seat: "$ver_proof", payload: { scenarios: [PROOF_REF] } },
      { id: "outcome-proof", expect: { states: { $proof: "written" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("beta-svc", "head-a") },
      { id: "outcome-result", expect: { states: { $o1: "reading" } } },
    )
    .message(
      {
        case: "$o1",
        seat: "$cos_a",
        toRole: "architect",
        messageKind: "ask-brief",
        payload: { brief: TRACER_VALID_BRIEF },
      },
      {
        id: "send-outcome-ask-brief",
        bind: { $m3: { kind: "message", messageKind: "ask-brief", case: "$o1" } },
      },
    )
    .clock({ advanceMs: 2_345 }, { id: "clock-outcome-read" })
    .read({ seat: "$arch", message: "$m3" }, { id: "arch-reads-m3" })
    .build();
}

const ReadFactsQuery = defineQuery({
  name: "ack-rewind-read-facts",
  version: 1,
  sql: "SELECT seq, at_ms FROM facts WHERE kind = 'message-read' ORDER BY seq ASC",
  row: Schema.Struct({ seq: Schema.Int, at_ms: Schema.Int }),
});

function assertClockRewindAckMeasures(trail: TrailDb): undefined {
  const reads = ReadFactsQuery.run(trail);
  assert.equal(reads.length, 2, `expected 2 message-read facts, got ${reads.length}`);
  const [firstRead, secondRead] = reads;
  assert.ok(firstRead !== undefined && secondRead !== undefined);
  assert.ok(
    firstRead.seq < secondRead.seq && secondRead.at_ms < firstRead.at_ms,
    "expected second read to have higher seq and earlier timestamp after clock rewind",
  );

  const rows = ackMeasures.run(trail);
  const readRow = rows.find((r) => r.measure === "time-to-read");
  const ackRow = rows.find((r) => r.measure === "time-to-ack");
  assert.ok(readRow !== undefined && ackRow !== undefined);
  assert.equal(readRow.valueMs, 90_000);
  assert.equal(readRow.attempts, 1);
  assert.equal(ackRow.valueMs, 150_000);
  assert.equal(ackRow.attempts, 1);
  return undefined;
}

function buildStory44ClockRewind(config: AdmittedGuildConfig) {
  const labelsA = {
    [SEAT_LABEL_KEYS.runtime]: "rt-a",
    [SEAT_LABEL_KEYS.model]: "model-a",
    [SEAT_LABEL_KEYS.account]: "acct-a",
  } as const;
  return storyScenario({
    id: scenarioId("guild/story-44-clock-rewind-first-read"),
    title: "Story 44: time-to-read uses the first message-read by seq even after clock rewind",
    stories: [storyId("story-44")],
    origin: {
      kind: "compiled-from-config",
      config,
      seatLabels: {
        "chief-of-staff": {
          [SEAT_LABEL_KEYS.runtime]: ["rt-a"],
          [SEAT_LABEL_KEYS.model]: ["model-a"],
          [SEAT_LABEL_KEYS.account]: ["acct-a"],
        },
      },
    },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$c1", { protocol: "conversation", data: CONV_DATA })
    .bindSeat("$cos_a", { binding: "all", role: "chief-of-staff", labels: labelsA })
    .answer(
      { case: "$c1", seat: "$cos_a", payload: ASK_PAYLOAD },
      {
        id: "ask-unclear-1",
        bind: { $cl1: { kind: "case", protocol: "clarity", parent: "$c1", index: -1 } },
      },
    )
    .bindSeat("$rev1", {
      binding: "case",
      role: "reviewer",
      case: "$cl1",
      labels: { rung: "cheap" },
    })
    .answer(
      {
        case: "$cl1",
        seat: "$rev1",
        payload: {
          option: "missing",
          probability: 0.95,
          cost: 0.001,
          rationale: "Missing evidence",
        },
      },
      {
        id: "settle-missing-1",
        bind: { $m1: { kind: "message", messageKind: "brief-returned", case: "$cl1" } },
      },
    )
    .clock({ advanceMs: 90_000 }, { id: "clock-90s" })
    .read({ seat: "$cos_a", message: "$m1" }, { id: "cos-a-reads-m1-first" })
    .clock({ at: "2026-01-01T00:00:30Z" }, { id: "clock-rewind-30s" })
    .read({ seat: "$cos_a", message: "$m1" }, { id: "cos-a-reads-m1-rewound" })
    .clock({ at: "2026-01-01T00:01:30Z" }, { id: "clock-restore-90s" })
    .clock({ advanceMs: 60_000 }, { id: "clock-150s" })
    .answer(
      { case: "$cl1", seat: "$cos_a", message: "$m1", payload: { _tag: "Understood" } },
      { id: "cos-a-acks-m1" },
    )
    .build();
}

export function buildAckScenarios(): readonly NamedScenarioFile[] {
  const cfg = testConfig();
  const fourH = 4 * HOUR_MS;
  const fourH1 = 4 * HOUR_MS + 1;
  const twoH = 2 * HOUR_MS;

  const readPreventsMiss = clearAskBrief(
    cfg,
    "guild/story-43-read-prevents-miss",
    "Story 43: reading ask-brief before the 4 h deadline records message-read and prevents misses",
    true,
  )
    .clock({ advanceMs: twoH }, { id: "clock-before-4h" })
    .read(
      { seat: "$user", message: "$m1" },
      {
        id: "user-reads-in-time",
        expect: {
          trail: {
            scope: "step",
            sequence: [{ kind: "message-read", message: "$m1", seat_id: "$user" }],
          },
        },
      },
    )
    .clock(
      { advanceMs: 24 * HOUR_MS },
      {
        id: "clock-after-read-24h",
        expect: {
          trail: {
            scope: "all",
            counts: [
              { match: { kind: "message-read", message: "$m1" }, equals: 1 },
              { match: { kind: "ack-missed" }, equals: 0 },
            ],
            absent: [{ kind: "ack-missed" }],
          },
        },
      },
    )
    .build();

  const missFiresOnce = clearAskBrief(
    cfg,
    "guild/story-43-miss-fires-once",
    "Story 43: missed ask-brief redelivers at 4 h, opens missed-ack at 8 h, then stays silent",
    false,
  )
    .clock(
      { advanceMs: fourH },
      {
        id: "clock-at-exact-4h",
        expect: { trail: { scope: "step", absent: [{ kind: "ack-missed" }] } },
      },
    )
    .clock(
      { advanceMs: 1 },
      {
        id: "clock-miss-1",
        expect: {
          trail: {
            scope: "step",
            sequence: [
              { kind: "clock-advanced" },
              { kind: "ack-missed", message: "$m1", attempt: 1, action: "redeliver" },
              { kind: "message-delivered", message: "$m1", seat_id: "$user", attempt: 2 },
            ],
          },
        },
      },
    )
    .clock(
      { advanceMs: fourH1 },
      {
        id: "clock-miss-2",
        bind: { $ma: { kind: "case", protocol: "missed-ack" } },
        expect: {
          states: { $ma: "handling" },
          data: { $ma: { message: "$m1", messageKind: "ask-brief", toRole: "user" } },
          trail: {
            scope: "step",
            sequence: [
              { kind: "clock-advanced" },
              { kind: "ack-missed", message: "$m1", attempt: 2, action: "open" },
              { kind: "case-opened", protocol: "missed-ack", for_role: "chief-of-staff" },
            ],
          },
        },
      },
    )
    .clock(
      { advanceMs: 24 * HOUR_MS - (8 * HOUR_MS + 2) },
      {
        id: "clock-silence-24h",
        expect: {
          trail: {
            scope: "all",
            counts: [
              { match: { kind: "ack-missed", message: "$m1" }, equals: 2 },
              { match: { kind: "case-opened", protocol: "missed-ack" }, equals: 1 },
            ],
            absent: [{ kind: "ack-missed", attempt: 3 }],
          },
        },
      },
    )
    .answer(
      { case: "$ma", seat: "$cos", payload: { _tag: "Handled", note: "Followed up directly" } },
      {
        id: "handle-missed-ack",
        expect: {
          states: { $ma: "closed" },
          phases: { $ma: "closed" },
          data: { $ma: { note: "Followed up directly" } },
        },
      },
    )
    .build();

  const ackAnswer = startConv(
    cfg,
    "guild/story-43-ack-answer",
    "Story 43: brief-returned ack accepts WillDo and Cannot with reason on closed clarity cases and refuses Cannot without reason",
  )
    .answer(
      { case: "$c1", seat: "$cos", payload: ASK_PAYLOAD },
      {
        id: "ask-unclear-1",
        bind: { $cl1: { kind: "case", protocol: "clarity", parent: "$c1", index: -1 } },
      },
    )
    .bindSeat("$rev1", {
      binding: "case",
      role: "reviewer",
      case: "$cl1",
      labels: { rung: "cheap" },
    })
    .answer(
      {
        case: "$cl1",
        seat: "$rev1",
        payload: {
          option: "missing",
          probability: 0.95,
          cost: 0.001,
          rationale: "Missing rollback",
        },
      },
      {
        id: "settle-missing-1",
        bind: { $m1: { kind: "message", messageKind: "brief-returned", case: "$cl1" } },
        expect: {
          phases: { $cl1: "closed" },
          debts: { $cl1: { "chief-of-staff": { message: "$m1", shape: "ack" } } },
        },
      },
    )
    .answer(
      { case: "$cl1", seat: "$cos", message: "$m1", payload: { _tag: "Cannot" } },
      {
        id: "ack-cannot-missing-reason",
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/reason", code: "missing" }],
          },
        },
      },
    )
    .answer(
      { case: "$cl1", seat: "$cos", message: "$m1", payload: { _tag: "WillDo" } },
      {
        id: "ack-will-do",
        expect: {
          phases: { $cl1: "closed" },
          debts: { $cl1: {} },
          trail: {
            scope: "step",
            sequence: [
              { kind: "message-acked", message: "$m1", seat_id: "$cos", role: "chief-of-staff" },
            ],
          },
        },
      },
    )
    .answer(
      { case: "$cl1", seat: "$cos", message: "$m1", payload: { _tag: "Understood" } },
      { id: "ack-duplicate-refused", expect: { result: { ok: false, code: "DEBT_NOT_OPEN" } } },
    )
    .clock(
      { advanceMs: twoH },
      {
        id: "clock-after-will-do",
        expect: { trail: { scope: "step", absent: [{ kind: "ack-missed" }] } },
      },
    )
    .answer(
      { case: "$c1", seat: "$cos", payload: ASK_PAYLOAD },
      {
        id: "ask-unclear-2",
        bind: { $cl2: { kind: "case", protocol: "clarity", parent: "$c1", index: -1 } },
      },
    )
    .bindSeat("$rev2", {
      binding: "case",
      role: "reviewer",
      case: "$cl2",
      labels: { rung: "cheap" },
    })
    .answer(
      {
        case: "$cl2",
        seat: "$rev2",
        payload: { option: "missing", probability: 0.95, cost: 0.001, rationale: "Missing cost" },
      },
      {
        id: "settle-missing-2",
        bind: { $m2: { kind: "message", messageKind: "brief-returned", case: "$cl2" } },
        expect: {
          phases: { $cl2: "closed" },
          debts: { $cl2: { "chief-of-staff": { message: "$m2", shape: "ack" } } },
        },
      },
    )
    .answer(
      {
        case: "$cl2",
        seat: "$cos",
        message: "$m2",
        payload: { _tag: "Cannot", reason: "Budget numbers pending finance" },
      },
      {
        id: "ack-cannot-with-reason",
        expect: {
          debts: { $cl2: {} },
          trail: {
            scope: "step",
            sequence: [
              {
                kind: "message-acked",
                message: "$m2",
                seat_id: "$cos",
                role: "chief-of-staff",
                payload: { _tag: "Cannot", reason: "Budget numbers pending finance" },
              },
            ],
          },
        },
      },
    )
    .clock(
      { advanceMs: twoH },
      {
        id: "clock-after-cannot",
        expect: {
          trail: {
            scope: "all",
            counts: [
              { match: { kind: "message-acked" }, equals: 2 },
              { match: { kind: "ack-missed" }, equals: 0 },
            ],
          },
        },
      },
    )
    .build();

  const base = testConfigInput();
  const baseProj = base.projects[0];
  if (baseProj === undefined) throw new Error("testConfigInput missing default project");
  const hookConfig = testConfig({
    sendHook: {
      module: repoRelativePath("scenarios/config/lead-only-send-hook.ts"),
      export: "restrictBetaToLead",
    },
    accounts: base.accounts.map((a) =>
      a.allowedAreas ? { ...a, allowedAreas: [areaId("beta")] } : a,
    ),
    areas: [{ id: areaId("beta") }],
    projects: [
      { ...baseProj, id: projectId("beta"), area: areaId("beta"), doneWhen: "Beta passes checks" },
    ],
  });

  const withheldReadRefused = storyScenario({
    id: scenarioId("guild/story-43-withheld-read-refused"),
    title:
      "Story 43: read from a withheld seat is refused with MESSAGE_NOT_DELIVERED and a withheld message runs no miss",
    stories: [storyId("story-43")],
    origin: { kind: "plugin-config", config: hookConfig, spec: guildInstallation(hookConfig).spec },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$o1", {
      protocol: "outcome",
      scope: "beta",
      data: {
        project: "beta",
        title: "Beta release",
        doneWhen: "Beta verified",
        subtraction: "Drop legacy beta handler",
      },
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$reviewer", { binding: "case", role: "reviewer", case: "$o1" })
    .message(
      {
        case: "$o1",
        seat: "$cos",
        toRole: "reviewer",
        messageKind: "ask-brief",
        payload: { brief: TRACER_VALID_BRIEF },
      },
      {
        id: "send-withheld-ask-brief",
        bind: { $m1: { kind: "message", messageKind: "ask-brief", case: "$o1" } },
        expect: {
          seatDebts: { $reviewer: [] },
          trail: {
            scope: "step",
            contains: [{ kind: "message-withheld", message: "$m1", seat_id: "$reviewer" }],
            absent: [{ kind: "message-delivered", message: "$m1" }],
          },
        },
      },
    )
    .read(
      { seat: "$cos", message: "$m1" },
      { id: "read-wrong-role", expect: { result: { ok: false, code: "WRONG_ROLE" } } },
    )
    .read(
      { seat: "$reviewer", message: "$m1" },
      {
        id: "read-withheld-refused",
        expect: { result: { ok: false, code: "MESSAGE_NOT_DELIVERED" } },
      },
    )
    .clock(
      { advanceMs: fourH1 },
      {
        id: "no-miss-after-withheld",
        expect: {
          seatDebts: { $reviewer: [] },
          trail: {
            scope: "all",
            absent: [{ kind: "message-read" }, { kind: "ack-missed" }],
            counts: [{ match: { kind: "ack-missed", message: "$m1" }, equals: 0 }],
          },
        },
      },
    )
    .build();

  const story44Config = outcomeConfig([{ id: "beta" }]);

  return [
    { fileName: "51-story-43-read-prevents-miss.scenario.json", scenario: readPreventsMiss },
    { fileName: "52-story-43-miss-fires-once.scenario.json", scenario: missFiresOnce },
    { fileName: "53-story-43-ack-answer.scenario.json", scenario: ackAnswer },
    {
      fileName: "54-story-43-withheld-read-refused.scenario.json",
      partition: "config",
      scenario: withheldReadRefused,
    },
    {
      fileName: "55-story-44-ack-measures.scenario.json",
      scenario: buildStory44AckMeasures(story44Config),
      queryProofs: [{ name: "ack-measures", assert: assertStory44AckMeasures }],
    },
    {
      fileName: "56-story-44-clock-rewind-first-read.scenario.json",
      scenario: buildStory44ClockRewind(cfg),
      queryProofs: [{ name: "ack-measures-clock-rewind", assert: assertClockRewindAckMeasures }],
    },
  ];
}
