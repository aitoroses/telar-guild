import { testConfig } from "../../config/index.ts";
import { bindChildOn } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

const DELEGATE_ARGS = {
  instance: "telar",
  case: "c-000012",
  failStates: ["escalated", "waiting-on-you"],
} as const;

const DELEGATE_PAYLOAD = {
  _tag: "Delegate",
  targetInstance: "telar",
  targetCase: "c-000012",
  title: "Ship v0.13.0",
  summary: "Wake home when telar/c-000012 closes so downstream updates can start",
} as const;

const CONV_OPEN = {
  protocol: "conversation",
  data: {
    kind: "subject",
    area: "core",
    title: "Cross-project release",
    doneWhen: "Delegated work completes",
    notes: [],
  },
} as const;

export function buildDelegationScenarios(): readonly NamedScenarioFile[] {
  const cfg = testConfig({ federation: true });
  const origin = { kind: "compiled-from-config" as const, config: cfg };

  const completesOnRemoteClose = storyScenario({
    id: scenarioId("guild/delegation-completes-on-remote-close"),
    title:
      "Delegate opens tracking child with no active debts and closes automatically when remote case closes",
    stories: [storyId("story-1")],
    origin,
  })
    .open("$c1", CONV_OPEN)
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      { case: "$c1", seat: "$cos", payload: DELEGATE_PAYLOAD },
      {
        bind: { $d1: bindChildOn("$c1", "delegation", "chief-of-staff") },
        expect: {
          states: { $c1: "talking", $d1: "tracking" },
          caseData: {
            $d1: {
              targetInstance: "telar",
              targetCase: "c-000012",
              title: "Ship v0.13.0",
              summary: DELEGATE_PAYLOAD.summary,
            },
          },
          debts: {
            $d1: {
              "chief-of-staff": { shape: "delegation-answer", variants: ["CloseDelegation"] },
              user: { shape: "delegation-answer", variants: ["CloseDelegation"] },
            },
          },
          world: { awaitedChecks: [{ check: "instance.case", args: DELEGATE_ARGS }] },
        },
      },
    )
    .worldEvent(
      { kind: "check", check: "instance.case", args: DELEGATE_ARGS, ok: true },
      {
        expect: {
          states: { $c1: "talking", $d1: "done" },
          world: { awaitedChecks: [] },
        },
      },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Delegation finished" },
      },
      { expect: { states: { $c1: "closed", $d1: "done" } } },
    )
    .build();

  const attentionThenResume = storyScenario({
    id: scenarioId("guild/delegation-attention-resume-and-close"),
    title:
      "Remote failState moves delegation to attention, ResumeTracking resumes tracking, and remote close completes it",
    stories: [storyId("story-1")],
    origin,
  })
    .open("$c1", CONV_OPEN)
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      { case: "$c1", seat: "$cos", payload: DELEGATE_PAYLOAD },
      {
        bind: { $d1: bindChildOn("$c1", "delegation", "chief-of-staff") },
        expect: { states: { $d1: "tracking" } },
      },
    )
    .worldEvent(
      { kind: "check", check: "instance.case", args: DELEGATE_ARGS, ok: false },
      {
        expect: {
          states: { $d1: "attention" },
          world: { awaitedChecks: [] },
          debts: {
            $d1: {
              "chief-of-staff": {
                shape: "delegation-answer",
                variants: ["CloseDelegation", "ResumeTracking"],
              },
              user: {
                shape: "delegation-answer",
                variants: ["CloseDelegation", "ResumeTracking"],
              },
            },
          },
        },
      },
    )
    .answer(
      { case: "$d1", seat: "$cos", payload: { _tag: "ResumeTracking" } },
      {
        expect: {
          states: { $d1: "tracking" },
          debts: {
            $d1: {
              "chief-of-staff": { shape: "delegation-answer", variants: ["CloseDelegation"] },
              user: { shape: "delegation-answer", variants: ["CloseDelegation"] },
            },
          },
          world: { awaitedChecks: [{ check: "instance.case", args: DELEGATE_ARGS }] },
        },
      },
    )
    .worldEvent(
      { kind: "check", check: "instance.case", args: DELEGATE_ARGS, ok: true },
      { expect: { states: { $d1: "done" } } },
    )
    .build();

  const earlyClose = storyScenario({
    id: scenarioId("guild/delegation-early-close"),
    title: "CloseDelegation exits early from tracking or attention and records resolution",
    stories: [storyId("story-1")],
    origin,
  })
    .open("$c1", CONV_OPEN)
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      { case: "$c1", seat: "$user", payload: DELEGATE_PAYLOAD },
      {
        bind: { $d1: bindChildOn("$c1", "delegation", "chief-of-staff") },
        expect: { states: { $d1: "tracking" } },
      },
    )
    .answer(
      {
        case: "$d1",
        seat: "$cos",
        payload: { _tag: "CloseDelegation", resolution: "Superseded by direct change" },
      },
      {
        expect: {
          states: { $d1: "done" },
          caseData: { $d1: { resolution: "Superseded by direct change" } },
          world: { awaitedChecks: [] },
        },
      },
    )
    .answer(
      { case: "$c1", seat: "$cos", payload: DELEGATE_PAYLOAD },
      {
        bind: { $d2: bindChildOn("$c1", "delegation", "chief-of-staff") },
        expect: { states: { $d2: "tracking" } },
      },
    )
    .worldEvent(
      { kind: "check", check: "instance.case", args: DELEGATE_ARGS, ok: false },
      { expect: { states: { $d2: "attention" } } },
    )
    .answer(
      {
        case: "$d2",
        seat: "$user",
        payload: { _tag: "CloseDelegation", resolution: "Cancelled on user request" },
      },
      {
        expect: {
          states: { $d2: "done" },
          caseData: { $d2: { resolution: "Cancelled on user request" } },
        },
      },
    )
    .build();

  return [
    {
      fileName: "92-delegation-completes-on-remote-close.scenario.json",
      scenario: completesOnRemoteClose,
    },
    {
      fileName: "93-delegation-attention-resume-and-close.scenario.json",
      scenario: attentionThenResume,
    },
    { fileName: "94-delegation-early-close.scenario.json", scenario: earlyClose },
  ];
}
