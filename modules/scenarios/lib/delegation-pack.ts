import { testConfig } from "../../config/index.ts";
import { bindChildOn } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

const ARGS = { instance: "telar", case: "c-000012", failStates: ["escalated", "waiting-on-you"] };
const DEL = {
  _tag: "Delegate",
  targetInstance: "telar",
  targetCase: "c-000012",
  title: "Ship v0.13.0",
  summary: "Wake home when telar/c-000012 closes",
} as const;
const CONV = {
  protocol: "conversation",
  data: { kind: "subject", area: "core", title: "Release", doneWhen: "Done", notes: [] },
} as const;
const debts = (variants: readonly [string, ...string[]]) => ({
  "chief-of-staff": { shape: "delegation-answer", variants },
  user: { shape: "delegation-answer", variants },
});
const checkEv = (ok: boolean) => ({
  kind: "check" as const,
  check: "instance.case",
  args: ARGS,
  ok,
});
const msgRec = (caseId: string, kind: string) => ({
  kind: "message-recorded" as const,
  case_id: caseId,
  message_kind: kind,
  to_role: "chief-of-staff",
});
const rejected = {
  expect: {
    states: { $c1: "talking" },
    world: { awaitedChecks: [] },
    trail: {
      scope: "step" as const,
      contains: [msgRec("$c1", "delegation-rejected")],
      absent: [{ kind: "case-opened" as const, protocol: "delegation" }],
    },
  },
};

// oxfmt-ignore
export function buildDelegationScenarios(): readonly NamedScenarioFile[] {
  const origin = { kind: "compiled-from-config" as const, config: testConfig({ federation: true }) };
  const start = (id: string, title: string) =>
    storyScenario({ id: scenarioId(id), title, stories: [storyId("story-1")], origin })
      .open("$c1", CONV)
      .bindSeat("$cos", { binding: "all", role: "chief-of-staff" });

  const completes = start(
    "guild/delegation-completes-on-remote-close",
    "Delegate opens tracking child and emits durable delegation-completed message on remote close",
  )
    .answer({ case: "$c1", seat: "$cos", payload: DEL }, {
      bind: { $d1: bindChildOn("$c1", "delegation", "chief-of-staff") },
      expect: {
        states: { $c1: "talking", $d1: "tracking" },
        caseData: { $d1: { targetInstance: "telar", targetCase: "c-000012", title: DEL.title } },
        debts: { $d1: debts(["CloseDelegation"]) },
        world: { awaitedChecks: [{ check: "instance.case", args: ARGS }] },
        trail: { scope: "step", absent: [msgRec("$d1", "delegation-completed")] },
      },
    })
    .worldEvent(checkEv(true), {
      bind: { $doneMsg: { kind: "message", messageKind: "delegation-completed", case: "$d1" } },
      expect: {
        states: { $c1: "talking", $d1: "done" },
        world: { awaitedChecks: [] },
        trail: { scope: "step", contains: [msgRec("$d1", "delegation-completed"), { kind: "message-delivered", message: "$doneMsg", seat_id: "$cos", attempt: 1 }] },
      },
    })
    .answer({ case: "$c1", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Done" } }, { expect: { states: { $c1: "closed", $d1: "done" } } })
    .build();

  const attention = start(
    "guild/delegation-attention-resume-and-close",
    "Remote failState moves delegation to attention, ResumeTracking resumes, and close notifies",
  )
    .answer({ case: "$c1", seat: "$cos", payload: DEL }, { bind: { $d1: bindChildOn("$c1", "delegation", "chief-of-staff") }, expect: { states: { $d1: "tracking" } } })
    .worldEvent(checkEv(false), { expect: { states: { $d1: "attention" }, world: { awaitedChecks: [] }, debts: { $d1: debts(["CloseDelegation", "ResumeTracking"]) } } })
    .answer({ case: "$d1", seat: "$cos", payload: { _tag: "ResumeTracking" } }, { expect: { states: { $d1: "tracking" }, debts: { $d1: debts(["CloseDelegation"]) }, world: { awaitedChecks: [{ check: "instance.case", args: ARGS }] } } })
    .worldEvent(checkEv(true), { expect: { states: { $d1: "done" }, trail: { scope: "step", contains: [msgRec("$d1", "delegation-completed")] } } })
    .build();

  const earlyAndInvalid = start(
    "guild/delegation-early-close",
    "Invalid Delegate targets are rejected without a child and CloseDelegation exits early",
  )
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer({ case: "$c1", seat: "$cos", payload: { ...DEL, targetInstance: "Bad_Name" } }, rejected)
    .answer({ case: "$c1", seat: "$cos", payload: { ...DEL, targetCase: "not-a-case" } }, rejected)
    .answer({ case: "$c1", seat: "$user", payload: DEL }, { bind: { $d1: bindChildOn("$c1", "delegation", "chief-of-staff") }, expect: { states: { $d1: "tracking" } } })
    .answer({ case: "$d1", seat: "$cos", payload: { _tag: "CloseDelegation", resolution: "Superseded" } }, { expect: { states: { $d1: "done" }, caseData: { $d1: { resolution: "Superseded" } }, world: { awaitedChecks: [] } } })
    .answer({ case: "$c1", seat: "$cos", payload: DEL }, { bind: { $d2: bindChildOn("$c1", "delegation", "chief-of-staff") }, expect: { states: { $d2: "tracking" } } })
    .worldEvent(checkEv(false), { expect: { states: { $d2: "attention" } } })
    .answer({ case: "$d2", seat: "$user", payload: { _tag: "CloseDelegation", resolution: "Cancelled" } }, { expect: { states: { $d2: "done" }, caseData: { $d2: { resolution: "Cancelled" } } } })
    .build();

  return [
    { fileName: "92-delegation-completes-on-remote-close.scenario.json", scenario: completes },
    { fileName: "93-delegation-attention-resume-and-close.scenario.json", scenario: attention },
    { fileName: "94-delegation-early-close.scenario.json", scenario: earlyAndInvalid },
  ];
}
