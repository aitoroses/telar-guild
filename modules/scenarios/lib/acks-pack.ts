import assert from "node:assert/strict";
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
import { ackMeasures, type TrailDb } from "../../queries/index.ts";
import { storyScenario } from "./builder.ts";
import { TRACER_VALID_BRIEF, type NamedScenarioFile } from "./tracer-fixtures.ts";
import { nonNegativeInt, scenarioId, storyId } from "./types.ts";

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

function assertStory44AckMeasures(trail: TrailDb): undefined {
  const rows = ackMeasures.run(trail);
  assert.equal(rows.length, 8, `expected 8 ack-measure rows, got ${rows.length}`);
  const messageIds = [...new Set(rows.map((r) => r.message))];
  assert.equal(messageIds.length, 2, "expected rows for two brief-returned messages");
  const [m1, m2] = messageIds;
  assert.ok(m1 !== undefined && m2 !== undefined);

  for (const row of rows) {
    assert.equal(row.role, "chief-of-staff");
    assert.equal(row.messageKind, "brief-returned");
    assert.equal(row.project, null);
    assert.equal(row.repo, null);
    assert.ok(row.specVersion.length > 0);
    assert.ok(row.case.length > 0);
    assert.ok(row.seat.length > 0);
    assert.ok(Number.isSafeInteger(row.atMs));
  }

  const pick = (message: string, model: string, measure: "time-to-read" | "time-to-ack") => {
    const found = rows.find(
      (r) => r.message === message && r.model === model && r.measure === measure,
    );
    assert.ok(found !== undefined, `missing row (${message}, ${model}, ${measure})`);
    return found;
  };

  const m1aRead = pick(m1, "model-a", "time-to-read");
  const m1aAck = pick(m1, "model-a", "time-to-ack");
  const m1bRead = pick(m1, "model-b", "time-to-read");
  const m1bAck = pick(m1, "model-b", "time-to-ack");
  assert.deepEqual([m1aRead.valueMs, m1bRead.valueMs], [90_000, null]);
  assert.deepEqual([m1aAck.valueMs, m1bAck.valueMs], [150_000, null]);
  assert.deepEqual(
    [m1aRead.attempts, m1aAck.attempts, m1bRead.attempts, m1bAck.attempts],
    [1, 1, 1, 1],
  );
  assert.equal(m1aRead.account, "acct-a");
  assert.equal(m1aRead.runtime, "rt-a");
  assert.equal(m1bRead.account, "acct-b");
  assert.equal(m1bRead.runtime, "rt-b");

  for (const [model, account, runtime] of [
    ["model-a", "acct-a", "rt-a"],
    ["model-b", "acct-b", "rt-b"],
  ] as const) {
    for (const measure of ["time-to-read", "time-to-ack"] as const) {
      const r = pick(m2, model, measure);
      assert.equal(r.account, account);
      assert.equal(r.runtime, runtime);
      assert.equal(r.attempts, 2);
      assert.equal(r.valueMs, null);
    }
  }
  return undefined;
}

function buildStory44AckMeasures(config: AdmittedGuildConfig) {
  const n = nonNegativeInt;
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

  return storyScenario({
    id: scenarioId("guild/story-44-ack-measures"),
    title: "Story 44: time-to-read and time-to-ack measured per runtime, model, and account",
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
    .open("$c1", { protocol: "conversation", data: CONV_DATA })
    .bindSeat("$cos_a", { binding: "all", role: "chief-of-staff", labels: labelsA })
    .bindSeat("$cos_b", { binding: "all", role: "chief-of-staff", labels: labelsB })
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
    .clock({ advanceMs: n(90_000) }, undefined, { id: "clock-90s" })
    .read({ seat: "$cos_a", message: "$m1" }, undefined, { id: "cos-a-reads-m1" })
    .clock({ advanceMs: n(60_000) }, undefined, { id: "clock-150s" })
    .answer(
      { case: "$cl1", seat: "$cos_a", message: "$m1", payload: { _tag: "Understood" } },
      { id: "cos-a-acks-m1", expect: { debts: { $cl1: {} } } },
    )
    .clock(
      { advanceMs: n(HOUR_MS) },
      { trail: { scope: "step", absent: [{ kind: "ack-missed", message: "$m1" }] } },
      { id: "clock-past-m1-deadline" },
    )
    .answer(
      { case: "$c1", seat: "$cos_a", payload: ASK_PAYLOAD },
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
      { advanceMs: n(HOUR_MS + 1) },
      {
        trail: {
          scope: "step",
          contains: [
            { kind: "ack-missed", message: "$m2", attempt: 1, action: "redeliver" },
            { kind: "message-delivered", message: "$m2", seat_id: "$cos_a", attempt: 2 },
            { kind: "message-delivered", message: "$m2", seat_id: "$cos_b", attempt: 2 },
          ],
        },
      },
      { id: "clock-m2-miss-1" },
    )
    .build();
}

export function buildAckScenarios(): readonly NamedScenarioFile[] {
  const cfg = testConfig();
  const n = nonNegativeInt;
  const fourH = n(4 * HOUR_MS);
  const fourH1 = n(4 * HOUR_MS + 1);
  const twoH = n(2 * HOUR_MS);

  const readPreventsMiss = clearAskBrief(
    cfg,
    "guild/story-43-read-prevents-miss",
    "Story 43: reading ask-brief before the 4 h deadline records message-read and prevents misses",
    true,
  )
    .clock({ advanceMs: twoH }, undefined, { id: "clock-before-4h" })
    .read(
      { seat: "$user", message: "$m1" },
      {
        trail: {
          scope: "step",
          sequence: [{ kind: "message-read", message: "$m1", seat_id: "$user" }],
        },
      },
      { id: "user-reads-in-time" },
    )
    .clock(
      { advanceMs: n(24 * HOUR_MS) },
      {
        trail: {
          scope: "all",
          counts: [
            { match: { kind: "message-read", message: "$m1" }, equals: n(1) },
            { match: { kind: "ack-missed" }, equals: n(0) },
          ],
          absent: [{ kind: "ack-missed" }],
        },
      },
      { id: "clock-after-read-24h" },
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
      { trail: { scope: "step", absent: [{ kind: "ack-missed" }] } },
      { id: "clock-at-exact-4h" },
    )
    .clock(
      { advanceMs: n(1) },
      {
        trail: {
          scope: "step",
          sequence: [
            { kind: "clock-advanced" },
            { kind: "ack-missed", message: "$m1", attempt: 1, action: "redeliver" },
            { kind: "message-delivered", message: "$m1", seat_id: "$user", attempt: 2 },
          ],
        },
      },
      { id: "clock-miss-1" },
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
      { advanceMs: n(24 * HOUR_MS - (8 * HOUR_MS + 2)) },
      {
        trail: {
          scope: "all",
          counts: [
            { match: { kind: "ack-missed", message: "$m1" }, equals: n(2) },
            { match: { kind: "case-opened", protocol: "missed-ack" }, equals: n(1) },
          ],
          absent: [{ kind: "ack-missed", attempt: 3 }],
        },
      },
      { id: "clock-silence-24h" },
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
      { trail: { scope: "step", absent: [{ kind: "ack-missed" }] } },
      { id: "clock-after-will-do" },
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
        trail: {
          scope: "all",
          counts: [
            { match: { kind: "message-acked" }, equals: n(2) },
            { match: { kind: "ack-missed" }, equals: n(0) },
          ],
        },
      },
      { id: "clock-after-cannot" },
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
    areas: [{ id: areaId("beta"), folder: "areas/beta" }],
    projects: [
      { ...baseProj, id: projectId("beta"), area: areaId("beta"), doneWhen: "Beta passes checks" },
    ],
  });

  const withheldReadRefused = storyScenario({
    id: scenarioId("guild/story-43-withheld-read-refused"),
    title:
      "Story 43: read from a withheld seat is refused with MESSAGE_NOT_DELIVERED and the miss still fires",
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
      { result: { ok: false, code: "WRONG_ROLE" } },
      { id: "read-wrong-role" },
    )
    .read(
      { seat: "$reviewer", message: "$m1" },
      { result: { ok: false, code: "MESSAGE_NOT_DELIVERED" } },
      { id: "read-withheld-refused" },
    )
    .clock(
      { advanceMs: fourH1 },
      {
        trail: {
          scope: "all",
          absent: [{ kind: "message-read" }],
          counts: [
            {
              match: { kind: "ack-missed", message: "$m1", attempt: 1, action: "redeliver" },
              equals: n(1),
            },
          ],
        },
      },
      { id: "miss-fires-after-withheld" },
    )
    .build();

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
      scenario: buildStory44AckMeasures(cfg),
      queryProofs: [{ name: "ack-measures", assert: assertStory44AckMeasures }],
    },
  ];
}
