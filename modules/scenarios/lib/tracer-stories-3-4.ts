import type { AdmittedGuildConfig } from "../../config/index.ts";
import {
  SMALL_DESIGN,
  READY_BREAK,
  READY_PROOF,
  READY_SHAPE,
  bindChild,
  bindChildOn,
  cheapSeat,
  driveOutcomeToClosing,
  driveToReading,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import {
  CLARITY_CLEAR_ANSWER,
  TRACER_VALID_BRIEF,
  TRACER_VALID_BRIEF_MARKDOWN,
  type NamedScenarioFile,
} from "./tracer-fixtures.ts";

export function buildTracerStories3And4(cfg: AdmittedGuildConfig): readonly NamedScenarioFile[] {
  const origin = { kind: "compiled-from-config" as const, config: cfg };

  const story3Pre = storyScenario({
    id: scenarioId("guild/story-3-order-to-lead-no-relay"),
    title: "Story 3: decision reaches scoped project lead as a debt with no relay",
    stories: [storyId("story-3"), storyId("story-21")],
    origin,
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$c1", {
      protocol: "conversation",
      data: {
        kind: "subject",
        title: "Ship v2 API",
        doneWhen: "v2 API delivered by beta lead",
        area: "beta",
        notes: [],
      },
    })
    .open("$o_other", {
      protocol: "outcome",
      scope: "alpha",
      data: {
        project: "alpha",
        title: "Unrelated task",
        doneWhen: "Done",
        subtraction: "Remove old job",
      },
    })
    .bindSeat("$user", { binding: "all", role: "user" })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$lead_alpha", { binding: "field", role: "lead", field: "scope", value: "alpha" })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "scope", value: "beta" })
    .bindSeat("$lead_other", { binding: "case", role: "lead", case: "$o_other" })
    .bindSeat("$b_other", { binding: "case", role: "builder", case: "$o_other" })
    .answer(
      { case: "$o_other", seat: "$b_other", payload: { ...SMALL_DESIGN } },
      { bind: { $other_design: bindChildOn("$o_other", "reading", "architect") } },
    )
    .bindSeat("$other_arch", { binding: "case", role: "architect", case: "$other_design" })
    .answer({ case: "$other_design", seat: "$other_arch", payload: READY_SHAPE })
    .answer({
      case: "$c1",
      seat: "$user",
      payload: {
        _tag: "DecideNonReserved",
        operation: { _tag: "AcceptScope", project: "beta", scopeId: "v2-api" },
        outcome: "approve",
        rationale: "v2 API scope approved",
      },
    })
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "Order",
          project: "btea",
          title: "Ship v2",
          doneWhen: "tests green",
          subtraction: "Remove v1 shim",
          escapes: [],
        },
      },
      {
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/project", code: "not-in-enum" }],
          },
          trail: { scope: "step", absent: [{ kind: "case-opened" }] },
        },
      },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "Order",
          project: "beta",
          title: "Ship v2",
          doneWhen: "tests green",
          subtraction: "Remove v1 shim",
          escapes: [],
        },
      },
      {
        bind: {
          $o1: bindChildOn("$c1", "outcome"),
          $m_order: { kind: "message", messageKind: "conversation-answered", case: "$c1" },
        },
        expect: {
          states: { $o1: "designing" },
          trail: { scope: "step", absent: [{ kind: "message-delivered" }] },
        },
      },
    )
    .clock(
      { advanceMs: 8 * 60 * 60 * 1000 + 1 },
      {
        expect: {
          debts: {
            $c1: {
              "chief-of-staff": { shape: "talking-answer" },
              user: { shape: "talking-answer" },
            },
          },
          trail: {
            scope: "all",
            absent: [
              { kind: "message-delivered", message: "$m_order" },
              { kind: "ack-missed", message: "$m_order" },
              { kind: "case-opened", protocol: "missed-ack" },
            ],
          },
        },
      },
    )
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .answer(
      { case: "$o1", seat: "$builder", payload: { ...SMALL_DESIGN } },
      { bind: { $design: bindChild("reading", "architect") } },
    )
    .bindSeat("$architect", { binding: "case", role: "architect", case: "$design" })
    .answer(
      { case: "$design", seat: "$architect", payload: READY_SHAPE },
      {
        expect: {
          states: { $o1: "shaped" },
          seatDebts: {
            $lead: [{ case: "$o1", shape: "outcome-lead-answer" }],
            $lead_alpha: [{ case: "$o_other", shape: "outcome-lead-answer" }],
          },
          views: {
            $lead: {
              visibleCases: ["$o1"],
              caseData: {
                $o1: {
                  governingDecisions: [
                    {
                      operation: { _tag: "AcceptScope", project: "beta", scopeId: "v2-api" },
                      outcome: "approve",
                      rationale: "v2 API scope approved",
                      class: "decide-as-user",
                    },
                  ],
                },
              },
            },
          },
          trail: { scope: "step", absent: [{ kind: "message-recorded" }] },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead_alpha", payload: { _tag: "Go" } },
      { expect: { result: { ok: false, code: "SEAT_NOT_ELIGIBLE" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead_other", payload: { _tag: "Go" } },
      { expect: { result: { ok: false, code: "SEAT_NOT_ELIGIBLE" } } },
    )
    .answer(
      { case: "$c1", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Waiting on beta" } },
      { expect: { states: { $c1: "closing" }, phases: { $c1: "open" } } },
    );

  const story3 = driveOutcomeToClosing(story3Pre, "beta", "head-s3", "shaped")
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Close", prune: "Removed v1 shim" } },
      {
        expect: {
          states: { $o1: "closed" },
          phases: { $o1: "closed" },
          trail: {
            scope: "step",
            contains: [{ kind: "child-ended", outcome: "closed" }],
          },
        },
      },
    )
    .build();

  const story4Pre = storyScenario({
    id: scenarioId("guild/story-4-lead-question-via-conversation"),
    title: "Story 4: lead escalates via child conversation with Brief and unified user debt",
    stories: [storyId("story-4")],
    origin,
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$o1", {
      protocol: "outcome",
      scope: "alpha",
      data: {
        project: "alpha",
        title: "Drop v1 endpoint",
        doneWhen: "v1 decision executed",
        subtraction: "Remove v1 endpoint handler",
      },
    })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "scope", value: "alpha" })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" });

  const story4 = driveOutcomeToClosing(story4Pre, "alpha", "head-s4", "designing")
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LeadEscalation",
          title: "Drop v1?",
          doneWhen: "User decides on v1",
          area: "beta",
          question: "Should we drop v1?",
        },
      },
      { bind: { $c_esc: bindChild("conversation") } },
    )
    .bindSeat(
      "$cos_esc",
      { binding: "case", role: "chief-of-staff", case: "$c_esc" },
      {
        expect: {
          views: {
            $cos_esc: {
              visibleCases: ["$c_esc", "$o1"],
              caseData: { $c_esc: { escalationQuestion: "Should we drop v1?", notes: [] } },
            },
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Close", prune: "Premature" } },
      { expect: { result: { ok: false, code: "OPEN_CHILDREN_REMAIN" } } },
    )
    .answer(
      {
        case: "$c_esc",
        seat: "$cos_esc",
        payload: {
          _tag: "AskNonReserved",
          brief: TRACER_VALID_BRIEF,
          operation: { _tag: "AcceptScope", project: "alpha", scopeId: "drop-v1" },
        },
      },
      {
        bind: { $cl1: { kind: "case", protocol: "clarity", parent: "$c_esc", index: -1 } },
        expect: { states: { $c_esc: "checking-brief" } },
      },
    )
    .bindSeat("$clarity", cheapSeat("$cl1"))
    .answer(
      { case: "$cl1", seat: "$clarity", payload: CLARITY_CLEAR_ANSWER },
      {
        expect: {
          states: { $c_esc: "waiting-on-you" },
          debts: {
            $c_esc: {
              user: { shape: "waiting-on-you-answer", variants: ["ResolveDecision", "UserReply"] },
            },
            $o1: { lead: { shape: "outcome-lead-answer", variants: ["LeadEscalation"] } },
          },
          trail: {
            scope: "step",
            contains: [
              {
                kind: "message-recorded",
                message_kind: "ask-brief",
                to_role: "user",
                rendered: TRACER_VALID_BRIEF_MARKDOWN,
              },
            ],
          },
        },
      },
    )
    .answer(
      { case: "$c_esc", seat: "$user", payload: { _tag: "UserReply", reply: "Drop v1 now" } },
      { expect: { states: { $c_esc: "talking" } } },
    )
    .answer(
      { case: "$c_esc", seat: "$cos_esc", payload: { _tag: "CloseRequest", reason: "Answered" } },
      { expect: { states: { $c_esc: "closed" }, phases: { $c_esc: "closed" } } },
    )
    .worldEvent({
      kind: "check",
      check: "health.no-regression",
      args: { repo: "alpha-svc", head: "head-s4" },
      ok: true,
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Close", prune: "Dropped v1 endpoint" } },
      { expect: { states: { $o1: "closed" }, phases: { $o1: "closed" } } },
    )
    .build();

  const escalationReply = driveToReading({
    id: "guild/story-3-escalation-reply-wakes-lead",
    title: "Story 3: a chief-of-staff Reply on a lead's escalation reaches that lead as a message",
    stories: ["story-3"],
    config: cfg,
    project: "beta",
  })
    .bindSeat("$arch_r", { binding: "case", role: "architect", case: "$r_arch" })
    .bindSeat("$ver_r", { binding: "case", role: "verifier", case: "$r_ver" })
    .bindSeat("$rev_r", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer({ case: "$r_arch", seat: "$arch_r", payload: READY_SHAPE })
    .answer({ case: "$r_ver", seat: "$ver_r", payload: READY_PROOF })
    .answer({ case: "$r_rev", seat: "$rev_r", payload: READY_BREAK })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LeadEscalation",
          title: "Accept with the open follow-up?",
          doneWhen: "Chief of staff answers",
          area: "beta",
          question: "Accept now and track the follow-up separately?",
        },
      },
      {
        bind: { $esc: bindChild("conversation") },
        expect: {
          states: { $o1: "reading", $esc: "talking" },
          data: { $esc: { project: "beta" } },
        },
      },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: {
          _tag: "Reply",
          summary: "Accept now",
          understood: "Accept now and open the follow-up as its own outcome",
        },
      },
      {
        bind: {
          $answered: { kind: "message", messageKind: "conversation-answered", case: "$esc" },
        },
        expect: {
          states: { $esc: "talking", $o1: "reading" },
          trail: {
            scope: "step",
            contains: [
              {
                kind: "message-recorded",
                case_id: "$esc",
                message_kind: "conversation-answered",
                to_role: "lead",
                rendered:
                  "Accept with the open follow-up?: Accept now and open the follow-up as its own outcome",
              },
              { kind: "message-delivered", message: "$answered", seat_id: "$lead", attempt: 1 },
            ],
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept" } },
      { expect: { states: { $o1: "merging" } } },
    )
    .build();

  return [
    { fileName: "03-story-3-order-to-lead-no-relay.scenario.json", scenario: story3 },
    {
      fileName: "62-story-3-escalation-reply-wakes-lead.scenario.json",
      scenario: escalationReply,
    },
    { fileName: "04-story-4-lead-question-via-conversation.scenario.json", scenario: story4 },
  ];
}
