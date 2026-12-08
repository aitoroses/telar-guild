import { bindChild, driveToBuilding, outcomeConfig } from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// An escalation that awaits a case that can never end, here itself, has a way out (ADR 0105): the
// chief of staff's CloseRequest closes it from awaiting, even when Await spent the last exchange,
// and the outcome goes on. The close step is optional, so awaiting stays owed by no one.

const PROJECT = "alpha";
const cfg = outcomeConfig([{ id: PROJECT }], { maxExchangesPerConversation: 1 });

const ANSWER = {
  _tag: "Answer",
  answers: [{ questionId: "q1", choice: ["Speed up the script"] }],
  decisions: [],
} as const;

export function buildEscalationAwaitCloseScenarios(): readonly NamedScenarioFile[] {
  const releasesSelfAwait = driveToBuilding({
    id: "guild/story-12-escalation-closes-a-wait-that-cannot-end",
    title:
      "Story 12: a chief of staff whose escalation awaits itself on its last exchange closes it from awaiting with CloseRequest, and the outcome goes on",
    stories: ["story-12"],
    config: cfg,
    project: PROJECT,
  })
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: {
          _tag: "Ask",
          questions: [
            {
              id: "q1",
              prompt: "Speed up the slow guide script, or raise its test timeout?",
              options: [
                { label: "Speed up the script", detail: "Shorten what the slow test runs" },
                { label: "Raise the timeout", detail: "Give the slow test a longer limit" },
              ],
              multiSelect: false,
            },
          ],
        },
      },
      { bind: { $c1: bindChild("consult") }, expect: { states: { $o1: "consulting" } } },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LeadEscalation",
          title: "Release decision for the User",
          doneWhen: "The User has decided",
          area: PROJECT,
          question: "Which release should the consult wait for?",
        },
      },
      { bind: { $esc: bindChild("escalation") }, expect: { states: { $esc: "talking" } } },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "Await", cases: ["$esc"], reason: "Waiting on the wrong case" },
      },
      { expect: { states: { $esc: "awaiting" }, debts: { $esc: {} }, seatDebts: { $cos: [] } } },
    )
    // Await spent the one exchange: a Reply is past the bound, and CloseRequest still closes.
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "Reply", summary: "Still waiting", understood: "Still waiting" },
      },
      { expect: { result: { ok: false }, states: { $esc: "awaiting" } } },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "The wait can never end" },
      },
      {
        expect: {
          states: { $esc: "closed" },
          data: { $esc: { awaits: [] } },
          seatDebts: { $cos: [] },
        },
      },
    )
    .answer(
      { case: "$c1", seat: "$architect", payload: ANSWER },
      { expect: { states: { $c1: "answered", $o1: "building" } } },
    )
    .build();

  return [
    {
      fileName: "escalation-await-closes-a-wait-that-cannot-end.scenario.json",
      scenario: releasesSelfAwait,
    },
  ];
}
