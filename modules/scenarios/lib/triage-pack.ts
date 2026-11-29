import { storyScenario } from "./builder.ts";
import {
  LATEST_TRIAGE_JUDGE,
  bindChildOn,
  cheapSeat,
  driveOutcome,
  judgeAnswer,
  outcomeConfig,
} from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";
import { scenarioId, storyId } from "./types.ts";

const cosOrder = (project: string, title: string) => ({
  case: "$c1" as const,
  seat: "$cos" as const,
  payload: {
    _tag: "Order",
    project,
    title,
    doneWhen: `${title} done`,
    subtraction: "Drop old path",
  },
});
const lightAns = judgeAnswer("light");
const fullAns = judgeAnswer("full");

export function buildTriageScenarios(): readonly NamedScenarioFile[] {
  const cfg = outcomeConfig([
    { id: "both", protocols: ["outcome", "outcome-light"] },
    { id: "full-only", protocols: ["outcome"] },
    { id: "light-only", protocols: ["outcome-light"] },
  ]);

  const light = storyScenario({
    id: scenarioId("guild/story-21-triage-picks-allowed-protocol"),
    title:
      "Story 21: triage routes all four combinations of light/full judgment and allowed protocols",
    stories: [storyId("story-21")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$c1", {
      protocol: "conversation",
      data: {
        kind: "subject",
        title: "Triage routing",
        doneWhen: "All four rows verified",
        area: "both",
        notes: [],
      },
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$lead_both", { binding: "scope", role: "lead", scope: "both" })
    .answer(cosOrder("btoh", "Typo project"), {
      expect: {
        result: {
          ok: false,
          code: "INVALID_ANSWER_SHAPE",
          fields: [{ path: "/project", code: "not-in-enum" }],
        },
        trail: { scope: "step", absent: [{ kind: "case-opened" }] },
      },
    })
    .answer(cosOrder("both", "Row 1 light"), {
      bind: { $t1: bindChildOn("$c1", "triage"), $tj1: LATEST_TRIAGE_JUDGE },
    })
    .bindSeat("$r1", cheapSeat("$tj1"))
    .answer(
      { case: "$tj1", seat: "$r1", payload: lightAns },
      {
        bind: { $o1: bindChildOn("$t1", "outcome-light") },
        expect: { states: { $tj1: "settled-light", $t1: "running", $o1: "designing" } },
      },
    );

  const story21 = driveOutcome(light, {
    case: "$o1",
    lead: "$lead_both",
    prefix: "light",
    project: "both",
    head: "head-light",
    from: "designing",
    to: "building",
  })
    .answer(cosOrder("full-only", "Row 2 light"), {
      bind: { $t2: bindChildOn("$c1", "triage"), $tj2: LATEST_TRIAGE_JUDGE },
    })
    .bindSeat("$r2", cheapSeat("$tj2"))
    .answer(
      { case: "$tj2", seat: "$r2", payload: lightAns },
      {
        bind: { $o2: bindChildOn("$t2", "outcome") },
        expect: { states: { $tj2: "settled-light", $t2: "running", $o2: "designing" } },
      },
    )
    .answer(cosOrder("both", "Row 3 full"), {
      bind: { $t3: bindChildOn("$c1", "triage"), $tj3: LATEST_TRIAGE_JUDGE },
    })
    .bindSeat("$r3", cheapSeat("$tj3"))
    .answer(
      { case: "$tj3", seat: "$r3", payload: fullAns },
      {
        bind: { $o3: bindChildOn("$t3", "outcome") },
        expect: { states: { $tj3: "settled-full", $t3: "running", $o3: "designing" } },
      },
    )
    .answer(cosOrder("light-only", "Row 4 full"), {
      bind: { $t4: bindChildOn("$c1", "triage"), $tj4: LATEST_TRIAGE_JUDGE },
    })
    .bindSeat("$r4", cheapSeat("$tj4"))
    .answer(
      { case: "$tj4", seat: "$r4", payload: fullAns },
      {
        bind: { $esc4: bindChildOn("$t4", "conversation") },
        expect: {
          states: { $tj4: "settled-full", $t4: "running", $esc4: "talking" },
          data: {
            $esc4: {
              escalationQuestion:
                "Order triaged as full outcome for a project that only allows outcome-light",
            },
          },
        },
      },
    )
    .answer(
      {
        case: "$esc4",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Re-scoped to light" },
      },
      { expect: { states: { $esc4: "closed", $t4: "closed" } } },
    )
    .build();

  return [{ fileName: "48-story-21-triage.scenario.json", scenario: story21 }];
}
