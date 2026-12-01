import type { AdmittedGuildConfig } from "../../config/index.ts";
import { escapedDefects } from "../../queries/index.ts";
import { measureTable } from "./measure-table.ts";
import {
  LARGE_DESIGN,
  bindChildOn,
  cheapSeat,
  driveOutcome,
  judgeAnswer,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

const outcomeData = (title: string) => ({
  project: "alpha",
  title,
  doneWhen: "Checks green and observed",
  subtraction: "Remove superseded code path",
});

const order = (title: string, escapes: readonly string[]) => ({
  _tag: "Order",
  project: "alpha",
  title,
  doneWhen: "The defect no longer reproduces",
  subtraction: "Remove the defective branch",
  escapes,
});

const closed = (head: string) =>
  ({
    lead: "$lead",
    prefix: head,
    project: "alpha",
    head,
    from: "designing",
    to: "closed",
  }) as const;

/**
 * c-000001 closes, c-000002 is still open when a defect names it, c-000003 ends abandoned and
 * c-000004 is cancelled. Each defect is ordered from the conversation c-000005.
 */
export function buildEscapedDefectsScenario(
  config: AdmittedGuildConfig,
  specVersion: string,
): NamedScenarioFile {
  const opened = storyScenario({
    id: scenarioId("guild/story-55-escaped-defects"),
    title:
      "Story 55: a defect outcome starts once every outcome it escaped has ended, and escaped-defects counts only the closed ones",
    stories: [storyId("story-55")],
    origin: { kind: "compiled-from-config", config },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$o1", { protocol: "outcome", scope: "alpha", data: outcomeData("Shipped outcome") })
    .open("$o4", { protocol: "outcome", scope: "alpha", data: outcomeData("Open outcome") })
    .open("$o5", { protocol: "outcome", scope: "alpha", data: outcomeData("Abandoned outcome") })
    .open("$o6", { protocol: "outcome", scope: "alpha", data: outcomeData("Cancelled outcome") })
    .open("$c", {
      protocol: "conversation",
      data: {
        kind: "subject",
        title: "Defect intake",
        doneWhen: "Defects ordered",
        area: "alpha",
        notes: [],
      },
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "scope", value: "alpha" });

  const afterA = driveOutcome(opened, { case: "$o1", ...closed("head-1") })
    .clock({ advanceMs: 1_000 })
    .answer(
      { case: "$c", seat: "$cos", payload: order("Fix escaped from o1", ["c-000001"]) },
      { bind: { $o2: bindChildOn("$c", "outcome") }, expect: { states: { $o2: "designing" } } },
    );

  const waitingB = afterA
    .clock({ advanceMs: 1_000 })
    .answer(
      { case: "$c", seat: "$cos", payload: order("Fix escaped from o4", ["c-000002"]) },
      { bind: { $o3: bindChildOn("$c", "outcome") }, expect: { states: { $o3: "ordered" } } },
    )
    .clock({ advanceMs: 1_000 });

  const afterC = driveOutcome(waitingB, { case: "$o4", ...closed("head-4") })
    .clock({ advanceMs: 1_000 })
    .answer(
      { case: "$c", seat: "$cos", payload: order("Fix with a wrong reference", ["c-nope"]) },
      {
        bind: { $o7: bindChildOn("$c", "outcome") },
        expect: { states: { $o3: "designing", $o7: "ordered" } },
      },
    )
    .answer(
      { case: "$o7", seat: "$lead", payload: { _tag: "Escapes", escapes: ["c-000001"] } },
      { expect: { states: { $o7: "designing" }, data: { $o7: { escapes: ["c-000001"] } } } },
    );

  const afterD = afterC
    .bindSeat("$b5", { binding: "case", role: "builder", case: "$o5" })
    .answer(
      { case: "$o5", seat: "$b5", payload: { ...LARGE_DESIGN } },
      { bind: { $ds5: bindChildOn("$o5", "design-size") } },
    )
    .bindSeat("$ds5_cheap", cheapSeat("$ds5"))
    .answer(
      { case: "$ds5", seat: "$ds5_cheap", payload: judgeAnswer("split") },
      { expect: { states: { $o5: "splitting" } } },
    )
    .answer(
      {
        case: "$o5",
        seat: "$lead",
        payload: { _tag: "SplitPart", title: "Only part", doneWhen: "Part closed" },
      },
      { bind: { $p5: bindChildOn("$o5", "outcome") } },
    )
    .answer({ case: "$o5", seat: "$lead", payload: { _tag: "SplitDone" } })
    .cancel({ case: "$p5", reason: "Part superseded" })
    .answer(
      { case: "$o5", seat: "$lead", payload: { _tag: "AbandonParts", reason: "Part cancelled" } },
      { expect: { states: { $o5: "abandoned" } } },
    )
    .answer(
      { case: "$c", seat: "$cos", payload: order("Fix escaped from abandoned", ["c-000003"]) },
      { bind: { $o8: bindChildOn("$c", "outcome") }, expect: { states: { $o8: "designing" } } },
    );

  const afterE = afterD
    .cancel({ case: "$o6", reason: "Scope dropped" }, { expect: { phases: { $o6: "cancelled" } } })
    .answer(
      { case: "$c", seat: "$cos", payload: order("Fix escaped from cancelled", ["c-000004"]) },
      { bind: { $o9: bindChildOn("$c", "outcome") }, expect: { states: { $o9: "designing" } } },
    );

  return {
    fileName: "57-story-55-escaped-defects.scenario.json",
    scenario: afterE.build(),
    queryProofs: [
      {
        query: escapedDefects,
        rows: measureTable(
          specVersion,
          `
          escaped-defects  1  1767225601000  c-000001  alpha  alpha-svc  -  -  -  -  -  -  -
          escaped-defects  1  1767225603000  c-000002  alpha  alpha-svc  -  -  -  -  -  -  -
          escaped-defects  1  1767225604000  c-000001  alpha  alpha-svc  -  -  -  -  -  -  -
          `,
        ),
      },
    ],
  };
}
