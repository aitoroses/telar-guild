import { stepIdOf } from "telar/scenario";
import {
  areaId,
  kindId,
  projectId,
  repoId,
  testConfig,
  testConfigInput,
  type AdmittedGuildConfig,
  type ProjectDraft,
} from "../../config/index.ts";
import { guildInstallation } from "../../protocols/index.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import { buildTracerEdgeProofs } from "./tracer-bounds-brief.ts";
import {
  CLARITY_CLEAR_ANSWER,
  TRACER_VALID_BRIEF,
  type NamedScenarioFile,
} from "./tracer-fixtures.ts";
import { buildTracerStories3And4 } from "./tracer-stories-3-4.ts";
import { buildTracerStories5And6 } from "./tracer-stories-5-6.ts";
import { buildTracerStory7 } from "./tracer-story-7.ts";

function mkTracerProject(name: "alpha" | "beta", maxEx?: number): ProjectDraft {
  return {
    id: projectId(name),
    area: areaId(name),
    kinds: [kindId("service")],
    repos: [
      {
        id: repoId(`${name}-svc`),
        remote: `git@example.invalid:team/${name}-svc.git`,
        defaultBranch: "main",
        idealPath: "docs/ideal.md",
        ci: { _tag: "Checks", requiredChecks: ["ci"] },
        ciAccess: { _tag: "Public" },
        productionCheck: {
          _tag: "Endpoint",
          url: `https://${name}.example.invalid/health`,
          expectStatus: 200,
          versionField: "sha",
        },
      },
    ],
    doneWhen: `${name} service passes checks and is observed live`,
    productionReady: true,
    ...(maxEx !== undefined ? { overrides: { maxExchangesPerConversation: maxEx } } : {}),
  };
}

function tracerConfig(): AdmittedGuildConfig {
  const base = testConfigInput();
  return testConfig({
    accounts: base.accounts.map((a) =>
      a.allowedAreas ? { ...a, allowedAreas: [areaId("alpha"), areaId("beta")] } : a,
    ),
    areas: [
      { id: areaId("alpha"), overrides: { maxExchangesPerConversation: 2 } },
      { id: areaId("beta"), overrides: { maxExchangesPerConversation: 50 } },
    ],
    projects: [mkTracerProject("alpha", 5), mkTracerProject("beta")],
  });
}

export function buildTracerScenarios(): readonly NamedScenarioFile[] {
  const cfg = tracerConfig();
  const origin = { kind: "compiled-from-config" as const, config: cfg };

  const story1 = storyScenario({
    id: scenarioId("guild/story-1-conversation-context"),
    title:
      "Story 1: conversation states open -> talking <-> waiting-on-you -> closing -> closed with scripted seat",
    stories: [storyId("story-1")],
    origin,
  })
    .world({
      clockStart: "2026-01-01T00:00:00Z",
      seats: {
        user: [
          {
            onCase: "$c1",
            onShape: "waiting-on-you-answer",
            payload: { _tag: "UserReply", reply: "Ship v2 after green CI" },
          },
        ],
      },
    })
    .open(
      "$c1",
      {
        protocol: "conversation",
        data: {
          kind: "subject",
          title: "Launch readiness",
          doneWhen: "Agreed release plan recorded",
          area: "beta",
          notes: [],
        },
      },
      {
        expect: {
          states: { $c1: "talking" },
          phases: { $c1: "open" },
          trail: {
            scope: "step",
            contains: [{ kind: "step-taken", step: "start", from: "open", to: "talking" }],
          },
        },
      },
    )
    .bindSeat("$cos", { binding: "case", role: "chief-of-staff", case: "$c1" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "Reply",
          summary: "Checked release checklist",
          understood: "Release checklist reviewed",
        },
      },
      {
        expect: {
          states: { $c1: "talking" },
          data: { $c1: { notes: ["Release checklist reviewed"] } },
        },
      },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "AskNonReserved",
          brief: TRACER_VALID_BRIEF,
          operation: { _tag: "ScheduleWindow", project: "beta", window: "now" },
        },
      },
      {
        bind: { $cl1: { kind: "case", protocol: "clarity", parent: "$c1", index: -1 } },
        expect: { states: { $c1: "checking-brief" } },
      },
    )
    .bindSeat("$clarity", {
      binding: "case",
      role: "reviewer",
      case: "$cl1",
      labels: { rung: "cheap" },
    })
    .answer(
      { case: "$cl1", seat: "$clarity", payload: CLARITY_CLEAR_ANSWER },
      {
        note: "clarity clears and scripted user seat replies immediately on waiting-on-you-answer",
        expect: {
          states: { $c1: "talking" },
          data: { $c1: { notes: ["Release checklist reviewed", "Ship v2 after green CI"] } },
          trail: {
            scope: "step",
            sequence: [
              {
                kind: "step-taken",
                step: "brief-clear",
                from: "checking-brief",
                to: "waiting-on-you",
              },
              { kind: "step-taken", step: "user-answers", from: "waiting-on-you", to: "talking" },
            ],
          },
        },
      },
    )
    .answer(
      {
        case: "$c1",
        seat: "$user",
        payload: {
          _tag: "DecideNonReserved",
          operation: { _tag: "ScheduleWindow", project: "beta", window: "now" },
          outcome: "approve",
          rationale: "Ready to proceed",
        },
      },
      { expect: { states: { $c1: "talking" } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Pure discussion finished" },
      },
      {
        expect: {
          states: { $c1: "closed" },
          phases: { $c1: "closed" },
          data: {
            $c1: {
              notes: ["Release checklist reviewed", "Ship v2 after green CI"],
              decisions: [{ outcome: "approve", class: "decide-as-user" }],
            },
          },
          trail: {
            scope: "step",
            sequence: [
              { kind: "step-taken", step: "begin-close", from: "talking", to: "closing" },
              { kind: "step-taken", step: "finish", from: "closing", to: "closed" },
            ],
          },
        },
      },
    )
    .build();

  const story2 = storyScenario({
    id: scenarioId("guild/story-2-understood-handover"),
    title: "Story 2: chief of staff records understood notes and a fresh seat continues from them",
    stories: [storyId("story-2")],
    origin,
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$c1", {
      protocol: "conversation",
      data: {
        kind: "subject",
        title: "Architecture handover",
        doneWhen: "Fresh seat continues cleanly",
        area: "beta",
        notes: [],
      },
    })
    .bindSeat("$cos1", { binding: "case", role: "chief-of-staff", case: "$c1" })
    .answer({
      case: "$c1",
      seat: "$cos1",
      payload: { _tag: "Note", understood: "Keep SQLite trail append-only" },
    })
    .answer({
      case: "$c1",
      seat: "$cos1",
      payload: {
        _tag: "Note",
        understood: "Route decisions via debts without relays",
        openQuestions: ["Confirm deploy window"],
      },
    })
    .closeSeat("$cos1")
    .bindSeat(
      "$cos2",
      { binding: "case", role: "chief-of-staff", case: "$c1" },
      {
        expect: {
          seatDebts: { $cos2: [{ case: "$c1", shape: "talking-answer" }] },
          views: {
            $cos2: {
              visibleCases: ["$c1"],
              caseData: {
                $c1: {
                  notes: [
                    "Keep SQLite trail append-only",
                    "Route decisions via debts without relays",
                  ],
                },
              },
            },
          },
        },
      },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos1",
        payload: { _tag: "Reply", summary: "Still here", understood: "Old seat answers" },
      },
      { expect: { result: { ok: false, code: "SEAT_CLOSED" }, states: { $c1: "talking" } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos2",
        payload: {
          _tag: "Reply",
          summary: "Continuing from previous seat",
          understood: "Deploy window confirmed",
        },
      },
      {
        expect: {
          data: {
            $c1: {
              notes: [
                "Keep SQLite trail append-only",
                "Route decisions via debts without relays",
                "Deploy window confirmed",
              ],
            },
          },
        },
      },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos2",
        payload: { _tag: "CloseRequest", reason: "Handover complete" },
      },
      { expect: { states: { $c1: "closed" }, phases: { $c1: "closed" } } },
    )
    .build();
  const moveIdx = story2.steps.findIndex((s) => stepIdOf(s) === "bind-cos2");
  const [moveFirst, ...moveRest] = moveIdx >= 0 ? story2.steps.slice(0, moveIdx + 1) : [];
  if (moveFirst === undefined) throw new Error('Scenario has no step with id "bind-cos2"');
  const story2Move = {
    ...story2,
    id: scenarioId("guild/story-2-debt-moves-on-handover"),
    title: "Story 2: the open debt moves to the fresh seat, live and on replay",
    steps: [moveFirst, ...moveRest] as const,
  };

  return [
    { fileName: "01-story-1-conversation-context.scenario.json", scenario: story1 },
    { fileName: "02-story-2-understood-handover.scenario.json", scenario: story2 },
    { fileName: "02-story-2-debt-moves-on-handover.scenario.json", scenario: story2Move },
    ...buildTracerStories3And4(cfg),
    ...buildTracerStories5And6(cfg),
    buildTracerStory7(cfg),
    ...buildTracerEdgeProofs(guildInstallation(cfg)),
  ];
}
