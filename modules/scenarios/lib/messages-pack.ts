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

const PROSE = "validator:telar.std/prose/1";
const BRIEF = "validator:telar.std/brief/2";
const OP = { _tag: "AcceptScope", project: "demo-app", scopeId: "v2" } as const;
const SPEND = { _tag: "ApproveSpend", budgetRef: "infra-q4", maxUsd: 500 } as const;
const ask = (brief: unknown) => ({
  case: "$c1" as const,
  seat: "$cos" as const,
  payload: { _tag: "AskNonReserved", brief, operation: OP },
});
const brief = (patch: Readonly<Record<string, unknown>>) =>
  ask({ ...TRACER_VALID_BRIEF, ...patch });
const fix = (t: string) =>
  `put "${t}" in evidence as a typed ref { kind, id, title } and name it by its title`;
const bad = (path: string, code: string, f: string) => ({
  expect: {
    result: { ok: false as const, code: "INVALID_ANSWER_SHAPE", fields: [{ path, code, fix: f }] },
    states: { $c1: "talking" },
  },
});
const msg = (rendered: unknown, extra: readonly Readonly<Record<string, unknown>>[] = []) => ({
  expect: {
    states: { $c1: "waiting-on-you" },
    trail: {
      scope: "step" as const,
      contains: [
        { kind: "message-recorded", message_kind: "ask-brief", to_role: "user", rendered },
        ...extra,
      ],
    },
  },
});

export function buildMessagesScenarios(): readonly NamedScenarioFile[] {
  const origin = { kind: "compiled-from-config" as const, config: testConfig() };
  const start = (id: string, title: string, story: string) =>
    storyScenario({ id: scenarioId(id), title, stories: [storyId(story)], origin })
      .world({ clockStart: "2026-01-01T00:00:00Z" })
      .open("$c1", {
        protocol: "conversation",
        data: { kind: "subject", title, doneWhen: "Done", area: "core", notes: [] },
      })
      .bindSeat("$cos", { binding: "case", role: "chief-of-staff", case: "$c1" })
      .bindSeat("$user", { binding: "all", role: "user" });

  const delivered = [{ kind: "message-delivered", case_id: "$c1", seat_id: "$user", attempt: 1 }];
  const s8Title = "Story 8: Brief renders from structured fields as Markdown with titled links";
  const story8 = start("guild/story-8-brief-renders", s8Title, "story-8")
    .answer(ask(TRACER_VALID_BRIEF), msg(TRACER_VALID_BRIEF_MARKDOWN, delivered))
    .answer(
      { case: "$c1", seat: "$user", payload: { _tag: "UserReply", reply: "Drop v1 now" } },
      { expect: { states: { $c1: "talking" } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: { _tag: "AskSpend", brief: TRACER_SPEND_BRIEF, operation: SPEND },
      },
      msg(TRACER_SPEND_BRIEF_MARKDOWN),
    )
    .build();

  const oneLine = "write the evidence title on one line, with no line breaks or control characters";
  const order = {
    _tag: "Order",
    project: "demo-app",
    title: "Drop shim",
    doneWhen: "Done",
    subtraction: "Drop legacy pr:42 shim",
  };
  const s9Title = "Story 9: bare ids and scheme tokens in Brief or PersonText are refused";
  const story9 = start("guild/story-9-bare-id-refused", s9Title, "story-9")
    .answer(
      brief({ context: "Blocked on c-000004 before launch." }),
      bad("/brief/context", PROSE, fix("c-000004")),
    )
    .answer(
      brief({ evidence: [caseRef("c-000004", "c-000004")] }),
      bad("/brief/evidence/0/title", PROSE, fix("c-000004")),
    )
    .answer(
      brief({ evidence: [caseRef("c-000004", "Build\nstatus")] }),
      bad("/brief/evidence/0/title", BRIEF, oneLine),
    )
    .answer({ case: "$c1", seat: "$cos", payload: order }, bad("/subtraction", PROSE, fix("pr:42")))
    .answer(
      brief({
        context: "Waiting on the release blocker review before shipping.",
        evidence: [caseRef("c-000004", "Release blocker review")],
      }),
      msg({ $contains: "- [Release blocker review](telar:case/c-000004)" }),
    )
    .build();

  return [
    { fileName: "10-story-8-brief-renders.scenario.json", scenario: story8 },
    { fileName: "11-story-9-bare-id-refused.scenario.json", scenario: story9 },
  ];
}
