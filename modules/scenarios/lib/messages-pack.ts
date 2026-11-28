import { testConfig } from "../../config/index.ts";
import { caseRef } from "../../messages/index.ts";
import { storyScenario } from "./builder.ts";
import {
  TRACER_SPEND_BRIEF,
  TRACER_SPEND_BRIEF_MARKDOWN,
  TRACER_VALID_BRIEF,
  TRACER_VALID_BRIEF_MARKDOWN,
  type NamedScenarioFile,
} from "./tracer-fixtures.ts";
import { scenarioId, storyId } from "./types.ts";

const convData = (title: string, doneWhen: string) => ({
  protocol: "conversation",
  data: { kind: "subject", title, doneWhen, area: "core", notes: [] },
});
const askOp = { _tag: "AcceptScope", project: "demo-app", scopeId: "v2" } as const;
const spendOp = { _tag: "ApproveSpend", budgetRef: "infra-q4", maxUsd: 500 } as const;
const ask = (brief: unknown) => ({
  case: "$c1" as const,
  seat: "$cos" as const,
  payload: { _tag: "AskNonReserved", brief, operation: askOp },
});
const bareIdFix = (tok: string) =>
  `put "${tok}" in evidence as a typed ref { kind, id, title } and name it by its title`;
const expectField = (path: string, code: string, fix: string) => ({
  expect: {
    result: { ok: false, code: "INVALID_ANSWER_SHAPE", fields: [{ path, code, fix }] },
    states: { $c1: "talking" },
  },
});

export function buildMessagesScenarios(): readonly NamedScenarioFile[] {
  const origin = { kind: "compiled-from-config" as const, config: testConfig() };
  const story8 = storyScenario({
    id: scenarioId("guild/story-8-brief-renders"),
    title: "Story 8: Brief renders from structured fields as Markdown with refs as titled links",
    stories: [storyId("story-8")],
    origin,
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$c1", convData("Brief render proof", "User sees rendered Markdown brief"))
    .bindSeat("$cos", { binding: "case", role: "chief-of-staff", case: "$c1" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(ask(TRACER_VALID_BRIEF), {
      expect: {
        states: { $c1: "waiting-on-you" },
        trail: {
          scope: "step",
          contains: [
            {
              kind: "message-recorded",
              message_kind: "ask-brief",
              to_role: "user",
              rendered: TRACER_VALID_BRIEF_MARKDOWN,
            },
            { kind: "message-delivered", case_id: "$c1", seat_id: "$user", attempt: 1 },
          ],
        },
      },
    })
    .answer(
      { case: "$c1", seat: "$user", payload: { _tag: "UserReply", reply: "Drop v1 now" } },
      { expect: { states: { $c1: "talking" } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: { _tag: "AskSpend", brief: TRACER_SPEND_BRIEF, operation: spendOp },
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
                rendered: TRACER_SPEND_BRIEF_MARKDOWN,
              },
            ],
          },
        },
      },
    )
    .build();

  const story9 = storyScenario({
    id: scenarioId("guild/story-9-bare-id-refused"),
    title: "Story 9: bare ids and scheme tokens in Brief or PersonText are refused with fixes",
    stories: [storyId("story-9")],
    origin,
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$c1", convData("Bare id guard", "Only typed refs carry ids"))
    .bindSeat("$cos", { binding: "case", role: "chief-of-staff", case: "$c1" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      ask({ ...TRACER_VALID_BRIEF, context: "Blocked on c-000004 before launch." }),
      expectField("/brief/context", "validator:telar.std/prose/1", bareIdFix("c-000004")),
    )
    .answer(
      ask({ ...TRACER_VALID_BRIEF, evidence: [caseRef("c-000004", "c-000004")] }),
      expectField("/brief/evidence/0/title", "validator:telar.std/prose/1", bareIdFix("c-000004")),
    )
    .answer(
      ask({ ...TRACER_VALID_BRIEF, evidence: [caseRef("c-000004", "Build\nstatus")] }),
      expectField(
        "/brief/evidence/0/title",
        "validator:telar.std/brief/2",
        "write the evidence title on one line, with no line breaks or control characters",
      ),
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "Order",
          project: "demo-app",
          title: "Drop legacy shim",
          doneWhen: "Shim removed",
          subtraction: "Drop legacy pr:42 shim",
        },
      },
      expectField("/subtraction", "validator:telar.std/prose/1", bareIdFix("pr:42")),
    )
    .answer(
      ask({
        ...TRACER_VALID_BRIEF,
        context: "Waiting on the release blocker review before shipping.",
        evidence: [caseRef("c-000004", "Release blocker review")],
      }),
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
                rendered: { $contains: "- [Release blocker review](telar:case/c-000004)" },
              },
            ],
          },
        },
      },
    )
    .build();

  const story40 = storyScenario({
    id: scenarioId("guild/story-40-instructions-from-schema"),
    title: "Story 40: open debt instructions are derived from the owed answer schema annotations",
    stories: [storyId("story-40")],
    origin,
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$c1", convData("Schema instructions", "Debts carry descriptions and audiences"), {
      states: { $c1: "talking" },
      debts: {
        $c1: {
          "chief-of-staff": {
            shape: "talking-answer",
            instructions: {
              fields: [
                {
                  path: "/brief/headline",
                  description: "What happened, in one line",
                  kind: "string",
                  required: true,
                  audience: "person",
                },
                {
                  path: "/brief/context",
                  description: "Why it matters, with no id outside evidence",
                  kind: "string",
                  required: true,
                  audience: "person",
                },
                {
                  path: "/subtraction",
                  description: "What this outcome removes or simplifies",
                  kind: "string",
                  required: false,
                  audience: "person",
                },
                {
                  path: "/understood",
                  description: "What the chief of staff understood from the conversation",
                  kind: "string",
                  required: true,
                  audience: "agent",
                },
              ],
            },
          },
          user: {
            shape: "talking-answer",
            variants: [
              "CloseRequest",
              "DecideCredential",
              "DecideExternalMessage",
              "DecideIrreversible",
              "DecideNonReserved",
              "DecideSpend",
            ],
            instructions: {
              fields: [
                {
                  path: "/reason",
                  description: "Why the conversation is ready to close",
                  kind: "string",
                  required: true,
                  audience: "agent",
                },
              ],
            },
          },
        },
      },
    })
    .bindSeat("$cos", { binding: "case", role: "chief-of-staff", case: "$c1" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(ask(TRACER_VALID_BRIEF), {
      expect: {
        states: { $c1: "waiting-on-you" },
        debts: {
          $c1: {
            user: {
              shape: "waiting-on-you-answer",
              variants: ["ResolveDecision", "UserReply"],
              instructions: {
                fields: [
                  {
                    path: "/reply",
                    description: "The User's reply to the pending question",
                    kind: "string",
                    required: true,
                    audience: "agent",
                  },
                  {
                    path: "/rationale",
                    description: "Reason for approving or rejecting the pending operation",
                    kind: "string",
                    required: true,
                    audience: "agent",
                  },
                ],
              },
            },
            "chief-of-staff": {
              shape: "waiting-on-you-answer",
              variants: ["ResolveDecision"],
              instructions: {
                fields: [
                  {
                    path: "/rationale",
                    description: "Reason for approving or rejecting the pending operation",
                    kind: "string",
                    required: true,
                    audience: "agent",
                  },
                ],
              },
            },
          },
        },
      },
    })
    .build();

  const story41 = storyScenario({
    id: scenarioId("guild/story-41-field-by-field-fixes"),
    title:
      "Story 41: invalid answers return only the failing fields with fixes and pass once fixed",
    stories: [storyId("story-41")],
    origin,
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$c1", convData("Field fixes", "Failing fields are reported precisely"))
    .bindSeat("$cos", { binding: "case", role: "chief-of-staff", case: "$c1" })
    .answer(ask({ ...TRACER_VALID_BRIEF, headline: "x".repeat(81) }), {
      expect: {
        result: {
          ok: false,
          code: "INVALID_ANSWER_SHAPE",
          fields: [{ path: "/brief/headline", code: "too-long" }],
        },
        states: { $c1: "talking" },
      },
    })
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: { _tag: "Order", project: "demo-app", title: "Missing doneWhen" },
      },
      {
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/doneWhen", code: "missing" }],
          },
          states: { $c1: "talking" },
        },
      },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Done", extraKey: true },
      },
      {
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/extraKey", code: "unknown-field" }],
          },
          states: { $c1: "talking" },
        },
      },
    )
    .answer(
      { case: "$c1", seat: "$cos", payload: { _tag: "BogusVariant" } },
      {
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/_tag", code: "wrong-variant" }],
          },
          states: { $c1: "talking" },
        },
      },
    )
    .answer(ask(TRACER_VALID_BRIEF), {
      expect: { states: { $c1: "waiting-on-you" } },
    })
    .build();

  return [
    { fileName: "10-story-8-brief-renders.scenario.json", scenario: story8 },
    { fileName: "11-story-9-bare-id-refused.scenario.json", scenario: story9 },
    { fileName: "12-story-40-instructions-from-schema.scenario.json", scenario: story40 },
    { fileName: "13-story-41-field-by-field-fixes.scenario.json", scenario: story41 },
  ];
}
