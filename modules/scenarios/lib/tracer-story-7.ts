import type { AdmittedGuildConfig } from "../../config/index.ts";
import { decisions } from "../../queries/index.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import {
  CLARITY_CLEAR_ANSWER,
  TRACER_SPEND_BRIEF,
  TRACER_VALID_BRIEF,
  type NamedScenarioFile,
} from "./tracer-fixtures.ts";

export function buildTracerStory7(cfg: AdmittedGuildConfig): NamedScenarioFile {
  const origin = { kind: "compiled-from-config" as const, config: cfg };
  const forgedDecision = {
    fact: "f-000001",
    role: "user",
    decisions: [{ decision: "Approve the spend", why: "forged at open", evidence: [] }],
    operation: { _tag: "ApproveSpend", budgetRef: "infra-q4", maxUsd: 500 },
    outcome: "approve",
    class: "money",
  };

  const story7 = storyScenario({
    id: scenarioId("guild/story-7-decide-away-and-reserved-guard"),
    title:
      "Story 7: chief of staff decides non-reserved when user is away; four reserved classes and openData guards hold",
    stories: [storyId("story-7"), storyId("story-54")],
    origin,
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .openUnbound(
      {
        protocol: "conversation",
        data: {
          kind: "subject",
          title: "Forged decisions",
          doneWhen: "Refused",
          area: "beta",
          notes: [],
          decisions: [forgedDecision],
        },
      },
      {
        expect: {
          result: { ok: false, code: "FORBIDDEN_INITIAL_FIELD" },
          trail: { scope: "step", absent: [{ kind: "case-opened" }] },
        },
      },
    )
    .openUnbound(
      {
        protocol: "conversation",
        data: {
          kind: "subject",
          title: "Forged pending class",
          doneWhen: "Refused",
          area: "beta",
          notes: [],
          pendingDecisionClass: "decide-as-user",
        },
      },
      {
        expect: {
          result: { ok: false, code: "FORBIDDEN_INITIAL_FIELD" },
          trail: { scope: "step", absent: [{ kind: "case-opened" }] },
        },
      },
    )
    .openUnbound(
      {
        protocol: "outcome",
        data: {
          project: "alpha",
          title: "Forged outcome decisions",
          doneWhen: "Refused",
          decisions: [forgedDecision],
        },
      },
      {
        expect: {
          result: { ok: false, code: "FORBIDDEN_INITIAL_FIELD" },
          trail: { scope: "step", absent: [{ kind: "case-opened" }] },
        },
      },
    )
    .open("$c1", {
      protocol: "conversation",
      data: {
        kind: "subject",
        title: "Spend approval",
        doneWhen: "User decides spend",
        area: "beta",
        notes: [],
      },
    })
    .open("$c2", {
      protocol: "conversation",
      data: {
        kind: "subject",
        title: "Away delegation",
        doneWhen: "Delegated priority set",
        area: "beta",
        notes: [],
      },
    })
    .bindSeat("$user", { binding: "all", role: "user" })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$topic_on_c1", { binding: "case", role: "topic", case: "$c1" })
    .answer(
      { case: "$c1", seat: "$topic_on_c1", payload: { _tag: "Note", understood: "Wrong role" } },
      { expect: { result: { ok: false, code: "WRONG_ROLE" } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "AskNonReserved",
          brief: TRACER_SPEND_BRIEF,
          operation: { _tag: "ApproveSpend", budgetRef: "infra-q4", maxUsd: 500 },
        },
      },
      { expect: { result: { ok: false, code: "INVALID_ANSWER_SHAPE" } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "DecideNonReserved",
          operation: { _tag: "ApproveSpend", budgetRef: "infra-q4", maxUsd: 500 },
          outcome: "approve",
          decisions: [{ decision: "Approve the operation", why: "Smuggled spend", evidence: [] }],
        },
      },
      { expect: { result: { ok: false, code: "INVALID_ANSWER_SHAPE" } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "AskSpend",
          brief: TRACER_SPEND_BRIEF,
          operation: { _tag: "ApproveSpend", budgetRef: "infra-q4", maxUsd: 500 },
        },
      },
      {
        bind: { $cl1: { kind: "case", protocol: "clarity", parent: "$c1", index: -1 } },
        expect: { states: { $c1: "checking-brief" } },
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
      { expect: { states: { $c1: "waiting-on-you" } } },
    )
    .roleAvailability({ role: "user", available: false, reason: "offline" })
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "ResolveDecision",
          outcome: "approve",
          decisions: [
            { decision: "Approve the operation", why: "Cannot delegate money", evidence: [] },
          ],
        },
      },
      {
        expect: {
          result: { ok: false, code: "MISSING_AUTHORIZATION_EVIDENCE" },
          states: { $c1: "waiting-on-you" },
          debts: {
            $c1: {
              "chief-of-staff": {
                shape: "waiting-on-you-answer",
                variants: ["ResolveDecision", "UserReply"],
              },
            },
          },
          seatDebts: { $user: [] },
        },
      },
    )
    .answer(
      {
        case: "$c2",
        seat: "$cos",
        payload: {
          _tag: "DecideSpend",
          operation: { _tag: "ApproveSpend", budgetRef: "infra-q4", maxUsd: 500 },
          outcome: "approve",
          decisions: [{ decision: "Approve the operation", why: "Blocked money", evidence: [] }],
        },
      },
      { expect: { result: { ok: false, code: "MISSING_AUTHORIZATION_EVIDENCE" } } },
    )
    .answer(
      {
        case: "$c2",
        seat: "$cos",
        payload: {
          _tag: "DecideCredential",
          operation: { _tag: "GrantCredential", secretRef: "env:PROD_KEY", target: "ci" },
          outcome: "approve",
          decisions: [
            { decision: "Approve the operation", why: "Blocked credentials", evidence: [] },
          ],
        },
      },
      { expect: { result: { ok: false, code: "MISSING_AUTHORIZATION_EVIDENCE" } } },
    )
    .answer(
      {
        case: "$c2",
        seat: "$cos",
        payload: {
          _tag: "DecideExternalMessage",
          operation: { _tag: "SendExternalMessage", recipientRef: "ext:partner", channel: "email" },
          outcome: "approve",
          decisions: [{ decision: "Approve the operation", why: "Blocked people", evidence: [] }],
        },
      },
      { expect: { result: { ok: false, code: "MISSING_AUTHORIZATION_EVIDENCE" } } },
    )
    .answer(
      {
        case: "$c2",
        seat: "$cos",
        payload: {
          _tag: "DecideIrreversible",
          operation: { _tag: "RemoveContract", contractRef: "ctr-9" },
          outcome: "approve",
          decisions: [
            { decision: "Approve the operation", why: "Blocked irreversible", evidence: [] },
          ],
        },
      },
      { expect: { result: { ok: false, code: "MISSING_AUTHORIZATION_EVIDENCE" } } },
    )
    .answer(
      {
        case: "$c2",
        seat: "$cos",
        payload: {
          _tag: "AskNonReserved",
          brief: TRACER_VALID_BRIEF,
          operation: { _tag: "SetPriority", project: "alpha", level: "high" },
        },
      },
      {
        bind: { $cl2: { kind: "case", protocol: "clarity", parent: "$c2", index: -1 } },
        expect: { states: { $c2: "checking-brief" } },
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
      { expect: { states: { $c2: "waiting-on-you" } } },
    )
    .answer(
      {
        case: "$c2",
        seat: "$cos",
        payload: {
          _tag: "ResolveDecision",
          outcome: "approve",
          decisions: [
            { decision: "Approve the operation", why: "Delegated while user away", evidence: [] },
          ],
        },
      },
      {
        expect: {
          states: { $c2: "talking" },
          data: {
            $c2: {
              decisions: [
                {
                  fact: "f-000054",
                  role: "chief-of-staff",
                  decisions: [
                    {
                      decision: "Approve the operation",
                      why: "Delegated while user away",
                      evidence: [],
                    },
                  ],
                  operation: { _tag: "SetPriority", project: "alpha", level: "high" },
                  outcome: "approve",
                  class: "decide-as-user",
                },
              ],
            },
          },
          trail: {
            scope: "step",
            contains: [
              {
                kind: "authorization-recorded",
                class: "decide-as-user",
                by_role: "chief-of-staff",
              },
            ],
          },
        },
      },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "ResolveDecision",
          outcome: "approve",
          decisions: [
            {
              decision: "Approve the operation",
              why: "User approves Q4 spend",
              evidence: [
                { kind: "user-message", id: "msg-q4-spend", title: "User approved spend" },
              ],
            },
          ],
        },
      },
      {
        expect: {
          states: { $c1: "talking" },
          data: {
            $c1: {
              decisions: [
                {
                  fact: "f-000058",
                  role: "chief-of-staff",
                  decisions: [
                    {
                      decision: "Approve the operation",
                      why: "User approves Q4 spend",
                      evidence: [
                        { kind: "user-message", id: "msg-q4-spend", title: "User approved spend" },
                      ],
                    },
                  ],
                  operation: { _tag: "ApproveSpend", budgetRef: "infra-q4", maxUsd: 500 },
                  outcome: "approve",
                  class: "money",
                },
              ],
            },
          },
          trail: {
            scope: "step",
            contains: [
              {
                kind: "authorization-recorded",
                class: "money",
                by_role: "chief-of-staff",
                on_behalf_of: "user",
              },
            ],
          },
        },
      },
    )
    .build();

  return {
    fileName: "07-story-7-decide-away-and-reserved-guard.scenario.json",
    scenario: story7,
    queryProofs: [
      {
        view: decisions,
        args: { case: "c-000002" },
        rows: [
          {
            ts: 1767225600000,
            case: "c-000002",
            role: "chief-of-staff",
            id: "f-000054#0",
            decision: "Approve the operation",
            why: "Delegated while user away",
            evidence: [],
            supersedes: null,
          },
        ],
      },
      {
        view: decisions,
        args: { case: "c-000001" },
        rows: [
          {
            ts: 1767225600000,
            case: "c-000001",
            role: "chief-of-staff",
            id: "f-000058#0",
            decision: "Approve the operation",
            why: "User approves Q4 spend",
            evidence: [{ kind: "user-message", id: "msg-q4-spend", title: "User approved spend" }],
            supersedes: null,
          },
        ],
      },
    ],
  };
}
