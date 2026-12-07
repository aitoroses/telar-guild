import {
  FINDING,
  REOPEN_BREAK,
  bindChild,
  driveToBuilding,
  driveToReading,
  outcomeConfig,
} from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "no dialogs: the runner redirects every provider question to Ask, and the
// dialog-to-consult relay is removed" (c-000481), written from the order and the decisions on its
// trail, before any build. A seat writes Ask itself, so Ask and Withdraw name no provider dialog.
// The asker withdraws by an explicit Withdraw, and the consult then waits on its owner, who
// closes it: nothing ends it by watching its parent. After a reading's Reopen and the lead's
// Reopen, the builder's view carries the outcome's priorFindings and the reading's findings.

const question = {
  id: "q1",
  prompt: "Speed up the slow guide script, or raise its test timeout?",
  options: [
    { label: "Speed up the script", detail: "Shorten what the slow test runs" },
    { label: "Raise the timeout", detail: "Give the slow test a longer limit" },
  ],
  multiSelect: false,
};
const ASK = { _tag: "Ask", questions: [question] } as const;
const WITHDRAW = { _tag: "Withdraw", resolution: "Settled by the default answer rule" } as const;
const answers = [{ questionId: "q1", choice: ["Speed up the script"] }];
const CONSULT_DEBT = { architect: { shape: "consult-answer" } } as const;

export function buildNoDialogsProofScenarios(): readonly NamedScenarioFile[] {
  const askAndWithdraw = driveToBuilding({
    id: "guild/story-12-ask-names-no-dialog-and-withdraw-is-explicit",
    title:
      "Story 12: a builder's Ask names no dialog and opens a consult the architect owes; the builder's explicit Withdraw returns the outcome, the consult stays owed until the architect closes it, and a later Ask is answered",
    stories: ["story-12"],
    config: outcomeConfig([{ id: "rho" }]),
    project: "rho",
  })
    .answer(
      { case: "$o1", seat: "$builder", payload: ASK },
      {
        bind: { $c1: bindChild("consult") },
        expect: {
          states: { $o1: "consulting", $c1: "asked" },
          debts: { $c1: CONSULT_DEBT },
          seatDebts: { $architect: [{ case: "$c1", shape: "consult-answer" }] },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: WITHDRAW },
      {
        expect: {
          states: { $o1: "building", $c1: "asked" },
          debts: { $c1: CONSULT_DEBT },
        },
      },
    )
    .answer(
      {
        case: "$c1",
        seat: "$architect",
        payload: { _tag: "Close", reason: "The builder withdrew the question", decisions: [] },
      },
      { expect: { states: { $o1: "building", $c1: "withdrawn" }, debts: { $c1: {} } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: ASK },
      { bind: { $c2: bindChild("consult") }, expect: { states: { $c2: "asked" } } },
    )
    .answer(
      { case: "$c2", seat: "$architect", payload: { _tag: "Answer", answers, decisions: [] } },
      { expect: { states: { $c2: "answered", $o1: "building" } } },
    )
    .build();

  const reopenSeenByBuilder = driveToReading({
    id: "guild/story-15-builder-view-carries-reopen-findings",
    title:
      "Story 15: after a reading's Reopen and the lead's Reopen, the builder's view carries the outcome's prior findings and the reading's findings",
    stories: ["story-15"],
    config: outcomeConfig([{ id: "sigma" }]),
    project: "sigma",
  })
    .bindSeat("$rev_r", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer({ case: "$r_rev", seat: "$rev_r", payload: REOPEN_BREAK })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
      },
      {
        expect: {
          states: { $o1: "building" },
          views: {
            $builder: {
              visibleCases: ["$o1", "$r_rev"],
              caseData: {
                $o1: { priorFindings: [FINDING] },
                $r_rev: { findings: [FINDING] },
              },
            },
          },
        },
      },
    )
    .build();

  return [
    {
      fileName: "481-story-12-ask-names-no-dialog-and-withdraw-is-explicit.scenario.json",
      scenario: askAndWithdraw,
    },
    {
      fileName: "482-story-15-builder-view-carries-reopen-findings.scenario.json",
      scenario: reopenSeenByBuilder,
    },
  ];
}
