import { bindChild, driveToBuilding, outcomeConfig } from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// A seat writes Ask itself (ADR 0096). The owner's answer is recorded on the consult, a question
// the asker withdrew stays owed until its owner closes it, and a question still asked stays owed.

const question = {
  id: "q1",
  prompt: "Speed up the slow guide script, or raise its test timeout?",
  options: [
    { label: "Speed up the script", detail: "Shorten what the slow test runs" },
    { label: "Raise the timeout", detail: "Give the slow test a longer limit" },
  ],
  multiSelect: false,
};
const ASK = { _tag: "Ask", questions: [question] };
const WITHDRAW = { _tag: "Withdraw", resolution: "Settled by the default answer rule" };
const CLOSE = { _tag: "Close", reason: "The builder withdrew the question", decisions: [] };
const answers = [{ questionId: "q1", choice: ["Speed up the script"], text: "Keep the limit" }];

export function buildOutcomeConsultScenarios(): readonly NamedScenarioFile[] {
  const project = "omicron";
  const scenario = driveToBuilding({
    id: "guild/story-12-consult-answered-closed-and-open",
    title:
      "Story 12: the architect's answer to a builder's question is recorded on its consult, a question the builder withdrew is closed by the architect, and a question still asked stays owed",
    stories: ["story-12"],
    config: outcomeConfig([{ id: project }]),
    project,
  })
    .answer(
      { case: "$o1", seat: "$builder", payload: ASK },
      { bind: { $c1: bindChild("consult") }, expect: { states: { $c1: "asked" } } },
    )
    .answer(
      { case: "$c1", seat: "$architect", payload: { _tag: "Answer", answers, decisions: [] } },
      { expect: { states: { $c1: "answered", $o1: "building" }, data: { $c1: { answers } } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: ASK },
      { bind: { $c3: bindChild("consult") } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: WITHDRAW },
      { expect: { states: { $c3: "asked", $o1: "building" } } },
    )
    .answer(
      { case: "$c3", seat: "$architect", payload: CLOSE },
      { expect: { states: { $c3: "withdrawn", $o1: "building" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: ASK },
      {
        bind: { $c2: bindChild("consult") },
        expect: {
          states: { $c2: "asked" },
          debts: { $c2: { architect: { shape: "consult-answer" } } },
        },
      },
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
      { case: "$o1", seat: "$builder", payload: ASK },
      { bind: { $c1: bindChild("consult") } },
    )
    .answer({ case: "$o1", seat: "$builder", payload: WITHDRAW })
    .answer(
      { case: "$o1", seat: "$builder", payload: ASK },
      { bind: { $c2: bindChild("consult") } },
    )
    .answer(
      { case: "$c2", seat: "$architect", payload: { _tag: "Answer", answers, decisions: [] } },
      { expect: { states: { $c1: "asked", $c2: "answered", $o1: "building" } } },
    )
    .answer(
      { case: "$c1", seat: "$architect", payload: CLOSE },
      { expect: { states: { $c1: "withdrawn", $o1: "building" } } },
    )
    .build();
  return [
    {
      fileName: "120-story-12-newer-consult-returns-after-older-withdrawn.scenario.json",
      scenario: newerFirst,
    },
    {
      fileName: "119-story-12-consult-answered-closed-and-open.scenario.json",
      scenario,
    },
  ];
}
