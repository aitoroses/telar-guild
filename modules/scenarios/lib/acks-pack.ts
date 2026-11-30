import {
  areaId,
  projectId,
  repoRelativePath,
  testConfig,
  testConfigInput,
  type AdmittedGuildConfig,
} from "../../config/index.ts";
import { HOUR_MS } from "telar/std";
import { SEAT_LABEL_KEYS, guildInstallation } from "../../protocols/index.ts";
import { ackMeasures } from "../../queries/index.ts";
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

const ACK_MEASURE_COLUMNS = [
  "measure",
  "message",
  "case",
  "project",
  "repo",
  "role",
  "seat",
  "model",
  "account",
  "runtime",
  "messageKind",
  "atMs",
  "attempts",
  "valueMs",
] as const;

const ACK_MEASURES_SQL = `SELECT measure, message, "case", project, repo, role, seat, model, account, runtime, messageKind, atMs, attempts, valueMs FROM (${ackMeasures.sql})`;

type AckMeasureCells = readonly (string | number | null)[];

const ackRows = (cells: readonly AckMeasureCells[]) =>
  cells.map((row) =>
    Object.fromEntries(ACK_MEASURE_COLUMNS.map((key, i) => [key, row[i] ?? null])),
  );

const STORY_44_ACK_MEASURES = ackRows([
  [
    "time-to-ack",
    "f-000021",
    "c-000002",
    null,
    null,
    "chief-of-staff",
    "s-000001",
    "model-a",
    "acct-a",
    "rt-a",
    "brief-returned",
    1767225600000,
    1,
    150000,
  ],
  [
    "time-to-read",
    "f-000021",
    "c-000002",
    null,
    null,
    "chief-of-staff",
    "s-000001",
    "model-a",
    "acct-a",
    "rt-a",
    "brief-returned",
    1767225600000,
    1,
    90000,
  ],
  [
    "time-to-ack",
    "f-000021",
    "c-000002",
    null,
    null,
    "chief-of-staff",
    "s-000002",
    "model-b",
    "acct-b",
    "rt-b",
    "brief-returned",
    1767225600000,
    1,
    null,
  ],
  [
    "time-to-read",
    "f-000021",
    "c-000002",
    null,
    null,
    "chief-of-staff",
    "s-000002",
    "model-b",
    "acct-b",
    "rt-b",
    "brief-returned",
    1767225600000,
    1,
    null,
  ],
  [
    "time-to-ack",
    "f-000050",
    "c-000003",
    null,
    null,
    "chief-of-staff",
    "s-000001",
    "model-a",
    "acct-a",
    "rt-a",
    "brief-returned",
    1767229350000,
    2,
    null,
  ],
  [
    "time-to-read",
    "f-000050",
    "c-000003",
    null,
    null,
    "chief-of-staff",
    "s-000001",
    "model-a",
    "acct-a",
    "rt-a",
    "brief-returned",
    1767229350000,
    2,
    null,
  ],
  [
    "time-to-ack",
    "f-000050",
    "c-000003",
    null,
    null,
    "chief-of-staff",
    "s-000002",
    "model-b",
    "acct-b",
    "rt-b",
    "brief-returned",
    1767229350000,
    2,
    null,
  ],
  [
    "time-to-read",
    "f-000050",
    "c-000003",
    null,
    null,
    "chief-of-staff",
    "s-000002",
    "model-b",
    "acct-b",
    "rt-b",
    "brief-returned",
    1767229350000,
    2,
    null,
  ],
  [
    "time-to-ack",
    "f-000118",
    "c-000004",
    "beta",
    "beta-svc",
    "architect",
    "s-000007",
    null,
    null,
    null,
    "ask-brief",
    1767232950001,
    1,
    null,
  ],
  [
    "time-to-read",
    "f-000118",
    "c-000004",
    "beta",
    "beta-svc",
    "architect",
    "s-000007",
    null,
    null,
    null,
    "ask-brief",
    1767232950001,
    1,
    2345,
  ],
]);

const CLOCK_REWIND_ACK_MEASURES = ackRows([
  [
    "time-to-ack",
    "f-000020",
    "c-000002",
    null,
    null,
    "chief-of-staff",
    "s-000001",
    "model-a",
    "acct-a",
    "rt-a",
    "brief-returned",
    1767225600000,
    1,
    150000,
  ],
  [
    "time-to-read",
    "f-000020",
    "c-000002",
    null,
    null,
    "chief-of-staff",
    "s-000001",
    "model-a",
    "acct-a",
    "rt-a",
    "brief-returned",
    1767225600000,
    1,
    90000,
  ],
]);

const CLOCK_REWIND_READS = [
  { seq: 27, at_ms: 1767225690000 },
  { seq: 29, at_ms: 1767225630000 },
];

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
    origin: { kind: "plugin-config", config: hookConfig, spec: guildInstallation(hookConfig) },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .extension(
      { kind: "guild.config-check" },
      { id: "load-team-config", expect: { extensions: { "guild.config-errors": [] } } },
    )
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
      queryProofs: [{ name: "ack-measures-withheld", sql: ACK_MEASURES_SQL, rows: [] }],
    },
    {
      fileName: "55-story-44-ack-measures.scenario.json",
      scenario: buildStory44AckMeasures(story44Config),
      queryProofs: [{ name: "ack-measures", sql: ACK_MEASURES_SQL, rows: STORY_44_ACK_MEASURES }],
    },
    {
      fileName: "56-story-44-clock-rewind-first-read.scenario.json",
      scenario: buildStory44ClockRewind(cfg),
      queryProofs: [
        {
          name: "ack-measures-clock-rewind",
          sql: ACK_MEASURES_SQL,
          rows: CLOCK_REWIND_ACK_MEASURES,
        },
        {
          name: "message-reads-clock-rewind",
          sql: "SELECT seq, at_ms FROM facts WHERE kind = 'message-read' ORDER BY seq ASC",
          rows: CLOCK_REWIND_READS,
        },
      ],
    },
  ];
}
