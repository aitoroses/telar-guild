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
import type { StdBrief } from "../../messages/index.ts";
import { guildInstallation, type CompiledSpec } from "../../protocols/index.ts";
import { storyScenario } from "./builder.ts";
import { buildTracerEdgeProofs } from "./tracer-bounds-brief.ts";
import { buildTracerStories3And4 } from "./tracer-stories-3-4.ts";
import { buildTracerStories5And6 } from "./tracer-stories-5-6.ts";
import { buildTracerStory7 } from "./tracer-story-7.ts";
import { scenarioId, storyId, type ScenarioV1 } from "./types.ts";

export const TRACER_SPEC_REL = "./guild.spec.jcs" as const;

export const TRACER_VALID_BRIEF: StdBrief = Object.freeze<StdBrief>({
  headline: "Drop legacy v1 endpoint before launch",
  context: "Two integration suites still target v1 while v2 is green across all repos.",
  ask: "Approve dropping v1 now or keep a 30-day shim?",
  options: [
    { id: "drop-v1", label: "Drop v1 now", consequence: "Removes shim maintenance immediately." },
    { id: "keep-shim", label: "Keep 30-day shim", consequence: "Delays cleanup by one cycle." },
  ],
  recommendation: { optionId: "drop-v1", reason: "Zero live traffic on v1 for 14 days." },
  evidence: [{ kind: "pr", id: "42", title: "Migrate integration tests to v2" }],
  urgency: "normal",
});

export const TRACER_SPEND_BRIEF: StdBrief = Object.freeze<StdBrief>({
  headline: "Approve Q4 infrastructure spend",
  context: "Staging cluster hits memory ceiling under load tests.",
  ask: "Authorize $500 monthly increase?",
  options: [
    { id: "approve", label: "Approve increase", consequence: "Adds $500/mo to infra budget." },
  ],
  recommendation: { optionId: "approve", reason: "Unblocks release verification." },
  evidence: [],
  urgency: "blocking",
});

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

export function tracerConfig(): AdmittedGuildConfig {
  const base = testConfigInput();
  return testConfig({
    accounts: base.accounts.map((a) =>
      a.allowedAreas ? { ...a, allowedAreas: [areaId("alpha"), areaId("beta")] } : a,
    ),
    areas: [
      { id: areaId("alpha"), folder: "areas/alpha", overrides: { maxExchangesPerConversation: 2 } },
      { id: areaId("beta"), folder: "areas/beta", overrides: { maxExchangesPerConversation: 50 } },
    ],
    projects: [mkTracerProject("alpha", 5), mkTracerProject("beta")],
  });
}

export function tracerCompiledSpec(): CompiledSpec {
  return guildInstallation(tracerConfig());
}

export interface NamedScenarioFile {
  readonly fileName: string;
  readonly scenario: ScenarioV1;
}

export function buildTracerScenarios(): readonly NamedScenarioFile[] {
  const cfg = tracerConfig();
  const origin = { kind: "compiled-from-config" as const, config: cfg, spec: TRACER_SPEC_REL };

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
        states: { $c1: "talking" },
        phases: { $c1: "open" },
        trail: {
          scope: "step",
          contains: [{ kind: "step-taken", step: "start", from: "open", to: "talking" }],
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
        note: "scripted user seat replies immediately on waiting-on-you-answer",
        expect: {
          states: { $c1: "talking" },
          data: { $c1: { notes: ["Release checklist reviewed", "Ship v2 after green CI"] } },
          trail: {
            scope: "step",
            sequence: [
              {
                kind: "step-taken",
                step: "ask-non-reserved",
                from: "talking",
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

  return [
    { fileName: "01-story-1-conversation-context.scenario.json", scenario: story1 },
    { fileName: "02-story-2-understood-handover.scenario.json", scenario: story2 },
    ...buildTracerStories3And4(cfg),
    ...buildTracerStories5And6(cfg),
    buildTracerStory7(cfg),
    ...buildTracerEdgeProofs(),
  ];
}
