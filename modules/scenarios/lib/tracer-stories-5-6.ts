import type { AdmittedGuildConfig } from "../../config/index.ts";
import { storyScenario } from "./builder.ts";
import {
  SMALL_DESIGN,
  bindChildOn,
  cheapSeat,
  driveShapedToClosing,
  judgeAnswer,
} from "./outcome-template.ts";
import { type NamedScenarioFile } from "./tracer-fixtures.ts";
import { scenarioId, storyId } from "./types.ts";

const latestTriageJudge = { kind: "case", protocol: "triage-judgment", index: -1 } as const;

export function buildTracerStories5And6(cfg: AdmittedGuildConfig): readonly NamedScenarioFile[] {
  const origin = { kind: "compiled-from-config" as const, config: cfg };

  const story5Pre = storyScenario({
    id: scenarioId("guild/story-5-refuse-close-with-open-outcome"),
    title:
      "Story 5: conversation refuses close while outcome is open; handles closed, cancelled, and cascading cancel",
    stories: [storyId("story-5")],
    origin,
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$c1", {
      protocol: "conversation",
      data: {
        kind: "subject",
        title: "Close on child closed",
        doneWhen: "Outcome closed",
        area: "beta",
        notes: [],
      },
    })
    .open("$c2", {
      protocol: "conversation",
      data: {
        kind: "subject",
        title: "Close on child cancelled",
        doneWhen: "Outcome cancelled",
        area: "beta",
        notes: [],
      },
    })
    .open("$c3", {
      protocol: "conversation",
      data: {
        kind: "subject",
        title: "Parent cancel cascade",
        doneWhen: "Cancelled together",
        area: "beta",
        notes: [],
      },
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$arch", { binding: "all", role: "architect" })
    .bindSeat("$lead", { binding: "scope", role: "lead", scope: "beta" })
    .answer(
      {
        case: "$c2",
        seat: "$cos",
        payload: {
          _tag: "Order",
          project: "beta",
          title: "Work 2",
          doneWhen: "Done 2",
          subtraction: "Remove old path 2",
        },
      },
      { bind: { $t2: bindChildOn("$c2", "triage") } },
    )
    .answer(
      { case: "$c2", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Wait on child 2" } },
      { expect: { states: { $c2: "closing" }, phases: { $c2: "open", $t2: "open" } } },
    )
    .cancel(
      { case: "$t2", reason: "Scope dropped" },
      {
        states: { $t2: "judging", $c2: "closed" },
        phases: { $t2: "cancelled", $c2: "closed" },
        trail: {
          scope: "step",
          contains: [
            {
              kind: "child-ended",
              parent_case_id: "$c2",
              child_case_id: "$t2",
              outcome: "cancelled",
            },
          ],
        },
      },
    )
    .answer(
      {
        case: "$c3",
        seat: "$cos",
        payload: {
          _tag: "Order",
          project: "beta",
          title: "Work 3",
          doneWhen: "Done 3",
          subtraction: "Remove old path 3",
        },
      },
      { bind: { $t3: bindChildOn("$c3", "triage") } },
    )
    .cancel(
      { case: "$c3", reason: "Conversation aborted" },
      { phases: { $c3: "cancelled", $t3: "cancelled" } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "Order",
          project: "beta",
          title: "Work 1",
          doneWhen: "Done 1",
          subtraction: "Remove old path 1",
        },
      },
      { bind: { $t1: bindChildOn("$c1", "triage"), $tj1: latestTriageJudge } },
    )
    .bindSeat("$rtj1", cheapSeat("$tj1"))
    .answer(
      { case: "$tj1", seat: "$rtj1", payload: judgeAnswer("full") },
      { bind: { $o1: bindChildOn("$t1", "outcome") } },
    )
    .answer(
      { case: "$c1", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Try close early" } },
      { expect: { states: { $c1: "closing" }, phases: { $c1: "open", $t1: "open", $o1: "open" } } },
    )
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .answer({ case: "$o1", seat: "$builder", payload: { ...SMALL_DESIGN } });

  const story5 = driveShapedToClosing(story5Pre, "beta", "head-s5")
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Close", prune: "Finished 1" } },
      {
        expect: {
          states: { $o1: "closed" },
          phases: { $o1: "closed" },
          trail: { scope: "step", contains: [{ kind: "child-ended", outcome: "closed" }] },
        },
      },
    )
    .build();

  const story6 = storyScenario({
    id: scenarioId("guild/story-6-ritual-series"),
    title:
      "Story 6: ritual cases form a linked series exposing closed predecessor context through lineage view",
    stories: [storyId("story-6")],
    origin,
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$unrelated", {
      protocol: "conversation",
      data: {
        kind: "subject",
        title: "Unrelated subject",
        doneWhen: "Separate",
        area: "beta",
        notes: [],
      },
    })
    .open("$r1", {
      protocol: "conversation",
      data: {
        kind: "ritual",
        title: "Weekly review 1",
        doneWhen: "Week 1 reviewed",
        area: "beta",
        notes: [],
      },
    })
    .bindSeat("$user", { binding: "all", role: "user" })
    .bindSeat("$cos_r1", { binding: "case", role: "chief-of-staff", case: "$r1" })
    .answer({
      case: "$r1",
      seat: "$cos_r1",
      payload: { _tag: "Note", understood: "CI latency dropped to 40s" },
    })
    .answer({
      case: "$r1",
      seat: "$user",
      payload: {
        _tag: "DecideNonReserved",
        operation: { _tag: "SetPriority", project: "beta", level: "high" },
        outcome: "approve",
        rationale: "Prioritize beta reliability",
      },
    })
    .answer(
      {
        case: "$r1",
        seat: "$cos_r1",
        payload: { _tag: "CloseRequest", reason: "Week 1 complete" },
      },
      { expect: { states: { $r1: "closed" }, phases: { $r1: "closed" } } },
    )
    .open("$r2", {
      protocol: "conversation",
      data: {
        kind: "ritual",
        title: "Weekly review 2",
        doneWhen: "Week 2 reviewed",
        area: "beta",
        notes: [],
        previousCase: "$r1",
      },
    })
    .bindSeat(
      "$cos_r2",
      { binding: "case", role: "chief-of-staff", case: "$r2" },
      {
        views: {
          $cos_r2: {
            visibleCases: ["$r1", "$r2"],
            hiddenCases: ["$unrelated"],
            caseData: {
              $r1: {
                notes: ["CI latency dropped to 40s"],
                decisions: [
                  {
                    operation: { _tag: "SetPriority", project: "beta", level: "high" },
                    outcome: "approve",
                    rationale: "Prioritize beta reliability",
                    class: "decide-as-user",
                  },
                ],
              },
            },
          },
        },
      },
    )
    .answer(
      {
        case: "$r2",
        seat: "$cos_r2",
        payload: { _tag: "CloseRequest", reason: "Week 2 complete" },
      },
      { expect: { states: { $r2: "closed" }, phases: { $r2: "closed" } } },
    )
    .build();

  return [
    { fileName: "05-story-5-refuse-close-with-open-outcome.scenario.json", scenario: story5 },
    { fileName: "06-story-6-ritual-series.scenario.json", scenario: story6 },
  ];
}
