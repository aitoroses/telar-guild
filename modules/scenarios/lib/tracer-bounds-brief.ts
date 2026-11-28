import { AskBriefMessageKind } from "../../messages/index.ts";
import { scenario } from "./builder.ts";
import { TRACER_SPEC_REL, TRACER_VALID_BRIEF, type NamedScenarioFile } from "./tracer-pack.ts";
import { scenarioId } from "./types.ts";

export function buildTracerEdgeProofs(): readonly NamedScenarioFile[] {
  const renderedValidBrief = AskBriefMessageKind.template.render({ brief: TRACER_VALID_BRIEF });

  const boundsScenario = scenario({
    id: scenarioId("guild/per-scope-bounds-and-closing-limit"),
    title:
      "Shared exchanges budget with area overrides (alpha=2, beta=50), closing limit, and non-abort Hold",
    spec: TRACER_SPEC_REL,
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$a1", {
      protocol: "conversation",
      data: {
        kind: "subject",
        title: "Alpha closing limit",
        doneWhen: "Closes via Hold",
        area: "alpha",
        notes: [],
      },
    })
    .open("$a2", {
      protocol: "conversation",
      data: {
        kind: "subject",
        title: "Alpha talking limit",
        doneWhen: "Closes via Hold",
        area: "alpha",
        notes: [],
      },
    })
    .open("$b1", {
      protocol: "conversation",
      data: {
        kind: "subject",
        title: "Beta high limit",
        doneWhen: "Passes 3 exchanges",
        area: "beta",
        notes: [],
      },
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .bindSeat("$lead_alpha", { binding: "scope", role: "lead", scope: "alpha" })
    .answer(
      {
        case: "$a1",
        seat: "$cos",
        payload: { _tag: "Order", project: "alpha", title: "Alpha child", doneWhen: "Child done" },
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
      { expect: { states: { $a1: "waiting-on-you" } } },
    )
    .answer(
      {
        case: "$a1",
        seat: "$user",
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
      {
        expect: {
          result: { ok: false, code: "BOUND_REACHED" },
          debts: {
            $a1: { "chief-of-staff": { shape: "bound-resolution", reason: "bound-reached" } },
          },
        },
      },
    )
    .answer(
      {
        case: "$a1",
        seat: "$cos",
        payload: { _tag: "Hold", rationale: "Wait for child outcome to close" },
      },
      {
        expect: {
          states: { $a1: "closing" },
          trail: { scope: "step", contains: [{ kind: "bound-resolved", resolution: "hold" }] },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead_alpha",
        payload: { _tag: "OutcomeResult", summary: "Alpha child finished" },
      },
      {
        expect: {
          states: { $o1: "closed", $a1: "closed" },
          phases: { $o1: "closed", $a1: "closed" },
        },
      },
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
      { expect: { states: { $a2: "waiting-on-you" } } },
    )
    .answer(
      {
        case: "$a2",
        seat: "$user",
        payload: { _tag: "ResolveDecision", outcome: "approve", rationale: "Free resolve exit" },
      },
      { expect: { states: { $a2: "talking" } } },
    )
    .answer(
      {
        case: "$a2",
        seat: "$cos",
        payload: { _tag: "Note", understood: "Exchange 3 exceeds alpha=2" },
      },
      {
        expect: {
          result: { ok: false, code: "BOUND_REACHED" },
          debts: {
            $a2: { "chief-of-staff": { shape: "bound-resolution", reason: "bound-reached" } },
          },
        },
      },
    )
    .answer(
      { case: "$a2", seat: "$cos", payload: { _tag: "Hold", rationale: "Close without abort" } },
      {
        expect: {
          trail: { scope: "step", contains: [{ kind: "bound-resolved", resolution: "hold" }] },
        },
      },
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
    spec: TRACER_SPEC_REL,
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$c1", {
      protocol: "conversation",
      data: {
        kind: "subject",
        title: "Brief parity",
        doneWhen: "Valid brief emitted",
        area: "beta",
        notes: [],
      },
    })
    .bindSeat("$cos", { binding: "case", role: "chief-of-staff", case: "$c1" })
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "AskNonReserved",
          brief: badOptionBrief,
          operation: { _tag: "AcceptScope", project: "beta", scopeId: "v2" },
        },
      },
      { expect: { result: { ok: false, code: "INVALID_ANSWER_SHAPE" } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "AskNonReserved",
          brief: dupOptionBrief,
          operation: { _tag: "AcceptScope", project: "beta", scopeId: "v2" },
        },
      },
      { expect: { result: { ok: false, code: "INVALID_ANSWER_SHAPE" } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "AskNonReserved",
          brief: TRACER_VALID_BRIEF,
          operation: { _tag: "AcceptScope", project: "beta", scopeId: "v2" },
        },
      },
      {
        expect: {
          states: { $c1: "waiting-on-you" },
          trail: {
            scope: "step",
            contains: [
              {
                kind: "message-recorded",
                message_kind: "ask-brief",
                to_role: "user",
                rendered: renderedValidBrief,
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
