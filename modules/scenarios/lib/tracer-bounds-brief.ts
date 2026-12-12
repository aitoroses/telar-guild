import { scenario } from "telar/scenario";
import type { TelarSpecV1 } from "../../protocols/index.ts";
import { scenarioId } from "./stories.ts";
import {
  CLARITY_CLEAR_ANSWER,
  TRACER_VALID_BRIEF,
  TRACER_VALID_BRIEF_MARKDOWN,
  type NamedScenarioFile,
} from "./tracer-fixtures.ts";

const convData = (title: string, doneWhen: string, area: string) => ({
  protocol: "conversation",
  data: { kind: "subject", title, doneWhen, area, notes: [] },
});
const boundErr = { ok: false, code: "BOUND_REACHED" } as const;
const boundDebt = {
  "chief-of-staff": { shape: "bound-resolution", reason: "bound-reached" },
} as const;
const holdTrail = {
  scope: "step" as const,
  contains: [{ kind: "bound-resolved", resolution: "hold" }],
};

export function buildTracerEdgeProofs(spec: TelarSpecV1): readonly NamedScenarioFile[] {
  const betaAskOp = { _tag: "AcceptScope", project: "beta", scopeId: "v2" } as const;
  const invalidShape = { expect: { result: { ok: false, code: "INVALID_ANSWER_SHAPE" } as const } };

  const boundsScenario = scenario({
    id: scenarioId("guild/per-scope-bounds-and-closing-limit"),
    title:
      "Shared exchanges budget with area overrides (alpha=2, beta=50), closing limit, and non-abort Hold",
    spec,
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$a1", convData("Alpha closing limit", "Closes via Hold", "alpha"))
    .open("$a2", convData("Alpha talking limit", "Closes via Hold", "alpha"))
    .open("$b1", convData("Beta high limit", "Passes 3 exchanges", "beta"))
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .bindSeat("$lead_alpha", { binding: "field", role: "lead", field: "project", value: "alpha" })
    .answer(
      {
        case: "$a1",
        seat: "$cos",
        payload: {
          _tag: "Order",
          decisions: [],
          project: "alpha",
          title: "Alpha child",
          doneWhen: "Child done",
          subtraction: "Remove alpha stub",
        },
      },
      { bind: { $o1: { kind: "case", protocol: "outcome", parent: "$a1", scope: "alpha" } } },
    )
    .answer(
      {
        case: "$a1",
        seat: "$cos",
        payload: {
          _tag: "AskNonReserved",
          brief: TRACER_VALID_BRIEF,
          operation: { _tag: "AcceptScope", project: "alpha", scopeId: "s1" },
        },
      },
      {
        bind: { $cl1: { kind: "case", protocol: "clarity", parent: "$a1", index: -1 } },
        expect: { states: { $a1: "checking-brief" } },
      },
    )
    .bindSeat("$clarity1", {
      binding: "case",
      role: "reviewer",
      case: "$cl1",
      labels: { rung: "cheap" },
    })
    .answer(
      { case: "$cl1", seat: "$clarity1", payload: CLARITY_CLEAR_ANSWER },
      { expect: { states: { $a1: "waiting-on-you" } } },
    )
    .answer(
      {
        case: "$a1",
        seat: "$cos",
        payload: { _tag: "UserReply", reply: "Free exit from waiting-on-you" },
      },
      { expect: { states: { $a1: "talking" } } },
    )
    .answer(
      {
        case: "$a1",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Enter closing freely" },
      },
      { expect: { states: { $a1: "closing" }, phases: { $a1: "open" } } },
    )
    .answer(
      {
        case: "$a1",
        seat: "$cos",
        payload: { _tag: "Reopen", reason: "Attempt reopen past limit" },
      },
      { expect: { result: boundErr, debts: { $a1: boundDebt } } },
    )
    .answer(
      {
        case: "$a1",
        seat: "$cos",
        payload: { _tag: "Hold", rationale: "Wait for child outcome to close" },
      },
      { expect: { states: { $a1: "closing" }, trail: holdTrail } },
    )
    .cancel(
      { case: "$o1", reason: "Alpha child ended" },
      { expect: { phases: { $o1: "cancelled", $a1: "closed" }, states: { $a1: "closed" } } },
    )
    .answer({ case: "$a2", seat: "$cos", payload: { _tag: "Note", understood: "Exchange 1 of 2" } })
    .answer(
      {
        case: "$a2",
        seat: "$cos",
        payload: {
          _tag: "AskNonReserved",
          brief: TRACER_VALID_BRIEF,
          operation: { _tag: "SetPriority", project: "alpha", level: "high" },
        },
      },
      {
        bind: { $cl2: { kind: "case", protocol: "clarity", parent: "$a2", index: -1 } },
        expect: { states: { $a2: "checking-brief" } },
      },
    )
    .bindSeat("$clarity2", {
      binding: "case",
      role: "reviewer",
      case: "$cl2",
      labels: { rung: "cheap" },
    })
    .answer(
      { case: "$cl2", seat: "$clarity2", payload: CLARITY_CLEAR_ANSWER },
      { expect: { states: { $a2: "waiting-on-you" } } },
    )
    .answer(
      {
        case: "$a2",
        seat: "$cos",
        payload: {
          _tag: "ResolveDecision",
          outcome: "approve",
          decisions: [
            { decision: "Approve the operation", why: "Free resolve exit", evidence: [] },
          ],
        },
      },
      { expect: { states: { $a2: "talking" } } },
    )
    .answer(
      {
        case: "$a2",
        seat: "$cos",
        payload: { _tag: "Note", understood: "Exchange 3 exceeds alpha=2" },
      },
      { expect: { result: boundErr, debts: { $a2: boundDebt } } },
    )
    .answer(
      { case: "$a2", seat: "$cos", payload: { _tag: "Hold", rationale: "Close without abort" } },
      { expect: { trail: holdTrail } },
    )
    .answer(
      { case: "$a2", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Done at limit" } },
      { expect: { states: { $a2: "closed" }, phases: { $a2: "closed" } } },
    )
    .answer({ case: "$b1", seat: "$cos", payload: { _tag: "Note", understood: "Beta exchange 1" } })
    .answer({ case: "$b1", seat: "$cos", payload: { _tag: "Note", understood: "Beta exchange 2" } })
    .answer(
      { case: "$b1", seat: "$cos", payload: { _tag: "Note", understood: "Beta exchange 3" } },
      {
        expect: {
          data: { $b1: { notes: ["Beta exchange 1", "Beta exchange 2", "Beta exchange 3"] } },
        },
      },
    )
    .answer(
      { case: "$b1", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Beta done" } },
      { expect: { states: { $b1: "closed" }, phases: { $b1: "closed" } } },
    )
    .build();

  const badOptionBrief = {
    ...TRACER_VALID_BRIEF,
    recommendation: { optionId: "missing-option", reason: "Not declared in options" },
  };
  const dupOptionBrief = {
    ...TRACER_VALID_BRIEF,
    options: [
      { id: "dup", label: "First", consequence: "One" },
      { id: "dup", label: "Second", consequence: "Two" },
    ],
    recommendation: { optionId: "dup", reason: "Ambiguous id" },
  };

  const briefParity = scenario({
    id: scenarioId("guild/brief-validator-parity"),
    title: "Brief validator parity: rejects bad optionId/duplicates and renders valid pr-ref Brief",
    spec,
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$c1", convData("Brief parity", "Valid brief emitted", "beta"))
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: { _tag: "AskNonReserved", brief: badOptionBrief, operation: betaAskOp },
      },
      invalidShape,
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: { _tag: "AskNonReserved", brief: dupOptionBrief, operation: betaAskOp },
      },
      invalidShape,
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: { _tag: "AskNonReserved", brief: TRACER_VALID_BRIEF, operation: betaAskOp },
      },
      {
        bind: { $cl1: { kind: "case", protocol: "clarity", parent: "$c1", index: -1 } },
        expect: { states: { $c1: "checking-brief" } },
      },
    )
    .bindSeat("$clarity", {
      binding: "case",
      role: "reviewer",
      case: "$cl1",
      labels: { rung: "cheap" },
    })
    .answer(
      { case: "$cl1", seat: "$clarity", payload: CLARITY_CLEAR_ANSWER },
      {
        expect: {
          states: { $c1: "waiting-on-you" },
          trail: {
            scope: "step",
            contains: [
              {
                kind: "message-recorded",
                message_kind: "ask-brief",
                to_role: "chief-of-staff",
                rendered: TRACER_VALID_BRIEF_MARKDOWN,
              },
            ],
          },
        },
      },
    )
    .build();

  return [
    { fileName: "08-per-scope-bounds-and-closing-limit.scenario.json", scenario: boundsScenario },
    { fileName: "09-brief-validator-parity.scenario.json", scenario: briefParity },
  ];
}
