import {
  areaId,
  projectId,
  repoRelativePath,
  testConfig,
  testConfigInput,
  type AdmittedGuildConfig,
} from "../../config/index.ts";
import { HOUR_MS } from "../../messages/index.ts";
import { guildInstallation } from "../../protocols/index.ts";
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
  ];
}
