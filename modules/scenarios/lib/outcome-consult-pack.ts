import { consultAnswer, consultState } from "../../world/index.ts";
import { bindChild, driveToBuilding, outcomeConfig } from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// The runner reads a consult's answer with consult-answer, by the dialog it relays. An answered
// consult gives its answers, and a consult still asked gives no row. consult-state gives the
// newest consult of a dialog in any state, so a consult its asker withdrew reads withdrawn and the
// runner asks its dialog again.

const question = {
  id: "q1",
  prompt: "Speed up the slow guide script, or raise its test timeout?",
  options: [
    { label: "Speed up the script", detail: "Shorten what the slow test runs" },
    { label: "Raise the timeout", detail: "Give the slow test a longer limit" },
  ],
  multiSelect: false,
};
const ask = (interaction: string) => ({ _tag: "Ask", interaction, questions: [question] });
const answers = [{ questionId: "q1", choice: ["Speed up the script"], text: "Keep the limit" }];

export function buildOutcomeConsultScenarios(): readonly NamedScenarioFile[] {
  const project = "omicron";
  const scenario = driveToBuilding({
    id: "guild/story-12-consult-answer-query",
    title:
      "Story 12: the architect's answer to a builder's relayed question is read back by its dialog, a question withdrawn early reads withdrawn, and a question still asked reads no answer",
    stories: ["story-12"],
    config: outcomeConfig([{ id: project }]),
    project,
  })
    .answer(
      { case: "$o1", seat: "$builder", payload: ask("pint_answered") },
      { bind: { $c1: bindChild("consult") }, expect: { states: { $c1: "asked" } } },
    )
    .answer(
      { case: "$c1", seat: "$architect", payload: { _tag: "Answer", answers, decisions: [] } },
      { expect: { states: { $c1: "answered", $o1: "building" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: ask("pint_closed") },
      { bind: { $c3: bindChild("consult") } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: {
          _tag: "Withdraw",
          interaction: "pint_closed",
          resolution: "Settled in the thread",
        },
      },
      { expect: { states: { $c3: "withdrawn", $o1: "building" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: ask("pint_open") },
      { bind: { $c2: bindChild("consult") }, expect: { states: { $c2: "asked" } } },
    )
    .build();
  const newerFirst = driveToBuilding({
    id: "guild/story-12-newer-consult-returns-after-older-withdrawn",
    title:
      "Story 12: after a withdrawn question, the answer to the newer one returns the outcome to building",
    stories: ["story-12"],
    config: outcomeConfig([{ id: "pi" }]),
    project: "pi",
  })
    .answer(
      { case: "$o1", seat: "$builder", payload: ask("pint_old") },
      { bind: { $c1: bindChild("consult") } },
    )
    .answer({
      case: "$o1",
      seat: "$builder",
      payload: { _tag: "Withdraw", interaction: "pint_old", resolution: "Answered in the thread" },
    })
    .answer(
      { case: "$o1", seat: "$builder", payload: ask("pint_new") },
      { bind: { $c2: bindChild("consult") } },
    )
    .answer(
      { case: "$c2", seat: "$architect", payload: { _tag: "Answer", answers, decisions: [] } },
      { expect: { states: { $c1: "withdrawn", $c2: "answered", $o1: "building" } } },
    )
    .build();
  return [
    {
      fileName: "120-story-12-newer-consult-returns-after-older-withdrawn.scenario.json",
      scenario: newerFirst,
    },
    {
      fileName: "119-story-12-consult-answer-query.scenario.json",
      scenario,
      queryProofs: [
        {
          query: consultAnswer,
          args: { interaction: "pint_answered" },
          rows: [{ case: "c-000002", answers }],
        },
        { query: consultAnswer, args: { interaction: "pint_open" }, rows: [] },
        {
          query: consultState,
          args: { interaction: "pint_answered" },
          rows: [{ case: "c-000002", state: "answered" }],
        },
        {
          query: consultState,
          args: { interaction: "pint_closed" },
          rows: [{ case: "c-000003", state: "withdrawn" }],
        },
        {
          query: consultState,
          args: { interaction: "pint_open" },
          rows: [{ case: "c-000004", state: "asked" }],
        },
      ],
    },
  ];
}
