import type { AdmittedGuildConfig } from "../../config/index.ts";
import { bindChildOn, driveOutcomeToClosing } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import { type NamedScenarioFile } from "./tracer-fixtures.ts";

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
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: "beta" })
    .answer(
      {
        case: "$c2",
        seat: "$cos",
        payload: {
          _tag: "Order",
          decisions: [],
          project: "beta",
          title: "Work 2",
          doneWhen: "Done 2",
          subtraction: "Remove old path 2",
        },
      },
      { bind: { $o2: bindChildOn("$c2", "outcome") } },
    )
    .answer(
      { case: "$c2", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Wait on child 2" } },
      { expect: { states: { $c2: "closing" }, phases: { $c2: "open", $o2: "open" } } },
    )
    .cancel(
      { case: "$o2", reason: "Scope dropped" },
      {
        expect: {
          states: { $o2: "designing", $c2: "closed" },
          phases: { $o2: "cancelled", $c2: "closed" },
          trail: {
            scope: "step",
            contains: [
              {
                kind: "child-ended",
                parent_case_id: "$c2",
                child_case_id: "$o2",
                outcome: "cancelled",
              },
            ],
          },
        },
      },
    )
    .answer(
      {
        case: "$c3",
        seat: "$cos",
        payload: {
          _tag: "Order",
          decisions: [],
          project: "beta",
          title: "Work 3",
          doneWhen: "Done 3",
          subtraction: "Remove old path 3",
        },
      },
      { bind: { $o3: bindChildOn("$c3", "outcome") } },
    )
    .cancel(
      { case: "$c3", reason: "Conversation aborted" },
      { expect: { phases: { $c3: "cancelled", $o3: "cancelled" } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "Order",
          decisions: [],
          project: "beta",
          title: "Work 1",
          doneWhen: "Done 1",
          subtraction: "Remove old path 1",
        },
      },
      { bind: { $o1: bindChildOn("$c1", "outcome") } },
    )
    .answer(
      { case: "$c1", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Try close early" } },
      { expect: { states: { $c1: "closing" }, phases: { $c1: "open", $o1: "open" } } },
    )
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" });

  const story5 = driveOutcomeToClosing(story5Pre, "beta", "head-s5", "designing")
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
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer({
      case: "$r1",
      seat: "$cos",
      payload: { _tag: "Note", understood: "CI latency dropped to 40s" },
    })
    .answer({
      case: "$r1",
      seat: "$cos",
      payload: {
        _tag: "DecideNonReserved",
        operation: { _tag: "SetPriority", project: "beta", level: "high" },
        outcome: "approve",
        decisions: [
          { decision: "Approve the operation", why: "Prioritize beta reliability", evidence: [] },
        ],
      },
    })
    .answer(
      {
        case: "$r1",
        seat: "$cos",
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
      "$topic_r2",
      { binding: "case", role: "topic", case: "$r2" },
      {
        expect: {
          views: {
            $cos: {
              visibleCases: ["$unrelated", "$r1", "$r2"],
            },
            $topic_r2: {
              visibleCases: ["$r1", "$r2"],
              hiddenCases: ["$unrelated"],
              caseData: {
                $r1: {
                  notes: ["CI latency dropped to 40s"],
                  decisions: [
                    {
                      fact: "f-000011",
                      role: "chief-of-staff",
                      decisions: [
                        {
                          decision: "Approve the operation",
                          why: "Prioritize beta reliability",
                          evidence: [],
                        },
                      ],
                      operation: { _tag: "SetPriority", project: "beta", level: "high" },
                      outcome: "approve",
                      class: "decide-as-user",
                    },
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
        case: "$r2",
        seat: "$cos",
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
