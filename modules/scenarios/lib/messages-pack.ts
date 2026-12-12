import {
  areaId,
  projectId,
  repoRelativePath,
  testConfig,
  testConfigInput,
} from "../../config/index.ts";
import { HOUR_MS } from "telar/std";
import { caseRef } from "../../messages/index.ts";
import { BRIEF_ORIGIN_DENY_REASON, guildInstallation } from "../../protocols/index.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import {
  CLARITY_CLEAR_ANSWER,
  TRACER_SPEND_BRIEF,
  TRACER_SPEND_BRIEF_MARKDOWN,
  TRACER_VALID_BRIEF,
  TRACER_VALID_BRIEF_MARKDOWN,
  type NamedScenarioFile,
} from "./tracer-fixtures.ts";

const convData = (title: string, doneWhen: string) => ({
  protocol: "conversation",
  data: { kind: "subject", title, doneWhen, area: "core", notes: [] },
});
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
        {
          kind: "message-recorded",
          message_kind: "ask-brief",
          to_role: "chief-of-staff",
          rendered,
        },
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
      .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
      .bindSeat("$user", { binding: "all", role: "user" });

  const delivered = [{ kind: "message-delivered", case_id: "$c1", seat_id: "$cos", attempt: 1 }];
  const s8Title = "Story 8: Brief renders from structured fields as Markdown with titled links";
  const story8 = start("guild/story-8-brief-renders", s8Title, "story-8")
    .answer(ask(TRACER_VALID_BRIEF), {
      bind: { $cl1: { kind: "case", protocol: "clarity", parent: "$c1", index: -1 } },
      expect: { states: { $c1: "checking-brief" } },
    })
    .bindSeat("$rev1", {
      binding: "case",
      role: "reviewer",
      case: "$cl1",
      labels: { rung: "cheap" },
    })
    .answer(
      { case: "$cl1", seat: "$rev1", payload: CLARITY_CLEAR_ANSWER },
      msg(TRACER_VALID_BRIEF_MARKDOWN, delivered),
    )
    .answer(
      { case: "$c1", seat: "$cos", payload: { _tag: "UserReply", reply: "Drop v1 now" } },
      { expect: { states: { $c1: "talking" } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: { _tag: "AskSpend", brief: TRACER_SPEND_BRIEF, operation: SPEND },
      },
      {
        bind: { $cl2: { kind: "case", protocol: "clarity", parent: "$c1", index: -1 } },
        expect: { states: { $c1: "checking-brief" } },
      },
    )
    .bindSeat("$rev2", {
      binding: "case",
      role: "reviewer",
      case: "$cl2",
      labels: { rung: "cheap" },
    })
    .answer(
      { case: "$cl2", seat: "$rev2", payload: CLARITY_CLEAR_ANSWER },
      msg(TRACER_SPEND_BRIEF_MARKDOWN),
    )
    .build();

  const oneLine = "write the evidence title on one line, with no line breaks or control characters";
  const s9Title = "Story 9: bare ids and scheme tokens in a Brief are refused";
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
    .answer(
      brief({
        context: "Waiting on the release blocker review before shipping.",
        evidence: [caseRef("c-000004", "Release blocker review")],
      }),
      {
        bind: { $cl1: { kind: "case", protocol: "clarity", parent: "$c1", index: -1 } },
        expect: { states: { $c1: "checking-brief" } },
      },
    )
    .bindSeat("$rev1", {
      binding: "case",
      role: "reviewer",
      case: "$cl1",
      labels: { rung: "cheap" },
    })
    .answer(
      { case: "$cl1", seat: "$rev1", payload: CLARITY_CLEAR_ANSWER },
      msg({ $contains: "- [Release blocker review](telar:case/c-000004)" }),
    )
    .build();

  const story40 = storyScenario({
    id: scenarioId("guild/story-40-instructions-from-schema"),
    title: "Story 40: open debt instructions are derived from the owed answer schema annotations",
    stories: [storyId("story-40")],
    origin,
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$conv", convData("Schema instructions", "Debts carry descriptions and audiences"))
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: "demo-app" })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: "demo-app",
    })
    .answer(
      {
        case: "$conv",
        seat: "$cos",
        payload: {
          _tag: "Order",
          project: "demo-app",
          title: "Schema instructions outcome",
          doneWhen: "Instructions verified",
          subtraction: "Remove old schema docs",
          decisions: [],
        },
      },
      { bind: { $o1: { kind: "case", protocol: "outcome", parent: "$conv", index: -1 } } },
    )
    .answer({
      case: "$o1",
      seat: "$architect",
      payload: {
        _tag: "Design",
        summary: "Minimal design for escalation instructions check",
        removes: "None",
        plan: [{ title: "Step 1", estLines: 20 }],
        estimatedLines: 20,
        sizeReference: {
          pr: { kind: "pull-request", id: "1", title: "Small ref" },
          prodLines: 20,
          sameKind: "Small change",
        },
        changeKind: "same-shape",
        invariants: ["Keeps schema annotations"],
        outOfScope: [],
        decisions: [],
      },
    })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LeadEscalation",
          title: "Schema instructions",
          doneWhen: "Debts carry descriptions and audiences",
          area: "default",
          question: "Check escalation instructions",
        },
      },
      {
        bind: { $c1: { kind: "case", protocol: "escalation", parent: "$o1", index: -1 } },
        expect: {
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
                      required: true,
                      audience: "agent",
                    },
                    {
                      path: "/understood",
                      description: "What the chief of staff understood from the conversation",
                      kind: "string",
                      required: true,
                      audience: "agent",
                    },
                    {
                      path: "/reason",
                      description:
                        "Final answer or rationale closing this conversation (on an escalation, delivered to the lead as the answer)",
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
      },
    )
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(ask(TRACER_VALID_BRIEF), {
      bind: { $cl1: { kind: "case", protocol: "clarity", parent: "$c1", index: -1 } },
      expect: { states: { $c1: "checking-brief" } },
    })
    .bindSeat("$rev1", {
      binding: "case",
      role: "reviewer",
      case: "$cl1",
      labels: { rung: "cheap" },
    })
    .answer(
      { case: "$cl1", seat: "$rev1", payload: CLARITY_CLEAR_ANSWER },
      {
        expect: {
          states: { $c1: "waiting-on-you" },
          debts: {
            $c1: {
              "chief-of-staff": {
                shape: "waiting-on-you-answer",
                variants: ["ResolveDecision", "UserReply"],
                instructions: {
                  fields: [
                    {
                      path: "/reply",
                      description:
                        "The User's reply to the pending question, recorded by the chief of staff",
                      kind: "string",
                      required: true,
                      audience: "agent",
                    },
                    {
                      path: "/decisions",
                      description: "Decisions this answer makes, each recorded on this case",
                      kind: "array",
                      required: true,
                      audience: "agent",
                    },
                  ],
                },
              },
            },
          },
        },
      },
    )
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
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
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
        payload: {
          _tag: "Order",
          decisions: [],
          project: "demo-app",
          title: "Missing doneWhen",
          subtraction: "Remove old route",
        },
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
      bind: { $cl1: { kind: "case", protocol: "clarity", parent: "$c1", index: -1 } },
      expect: { states: { $c1: "checking-brief" } },
    })
    .bindSeat("$rev1", {
      binding: "case",
      role: "reviewer",
      case: "$cl1",
      labels: { rung: "cheap" },
    })
    .answer(
      { case: "$cl1", seat: "$rev1", payload: CLARITY_CLEAR_ANSWER },
      { expect: { states: { $c1: "waiting-on-you" } } },
    )
    .build();

  const baseInput = testConfigInput();
  const [baseProj] = baseInput.projects;
  if (baseProj === undefined) throw new Error("testConfigInput missing default project");
  const hookConfig = testConfig({
    sendHook: {
      module: repoRelativePath("scenarios/config/lead-only-send-hook.ts"),
      export: "restrictBetaToLead",
    },
    accounts: baseInput.accounts.map((a) =>
      a.allowedAreas ? { ...a, allowedAreas: [areaId("alpha"), areaId("beta")] } : a,
    ),
    areas: [{ id: areaId("alpha") }, { id: areaId("beta") }],
    projects: [
      { ...baseProj, id: projectId("beta"), area: areaId("beta"), doneWhen: "Beta passes checks" },
    ],
  });

  const story39 = storyScenario({
    id: scenarioId("guild/story-39-send-hook-withholds"),
    title:
      "Story 39: send hook enforces beta policy and withholds direct ask-brief to user while delivering clarity-approved Brief",
    stories: [storyId("story-39")],
    origin: { kind: "plugin-config", config: hookConfig, spec: guildInstallation(hookConfig) },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .extension(
      { kind: "guild.config-check" },
      { id: "load-team-config", expect: { extensions: { "guild.config-errors": [] } } },
    )
    .open("$o1", {
      protocol: "outcome",
      scope: "beta",
      data: {
        project: "beta",
        title: "Beta release",
        doneWhen: "Beta verified",
        subtraction: "Drop legacy beta handler",
      },
    })
    .open("$c1", {
      protocol: "conversation",
      data: {
        kind: "subject",
        title: "Alpha decision",
        doneWhen: "User decides from a clear Brief",
        area: "alpha",
        notes: [],
      },
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: "beta" })
    .bindSeat("$reviewer", { binding: "case", role: "reviewer", case: "$o1" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .message(
      {
        case: "$o1",
        seat: "$cos",
        toRole: "reviewer",
        messageKind: "ask-brief",
        payload: { brief: TRACER_VALID_BRIEF },
      },
      {
        expect: {
          trail: {
            scope: "step",
            contains: [
              {
                kind: "message-withheld",
                case_id: "$o1",
                seat_id: "$reviewer",
                attempt: 1,
                reason: "beta project text may only reach lead seats",
              },
            ],
            absent: [{ kind: "message-delivered", seat_id: "$reviewer" }],
          },
        },
      },
    )
    .message(
      {
        case: "$o1",
        seat: "$cos",
        toRole: "lead",
        messageKind: "ask-brief",
        payload: { brief: TRACER_VALID_BRIEF },
      },
      {
        id: "direct-brief-to-lead",
        bind: { $mLead: { kind: "message", messageKind: "ask-brief", case: "$o1" } },
        expect: {
          trail: {
            scope: "step",
            contains: [{ kind: "message-delivered", case_id: "$o1", seat_id: "$lead", attempt: 1 }],
            absent: [{ kind: "message-withheld", seat_id: "$lead" }],
          },
        },
      },
    )
    .message(
      {
        case: "$c1",
        seat: "$cos",
        toRole: "user",
        messageKind: "ask-brief",
        payload: { brief: TRACER_VALID_BRIEF },
      },
      {
        id: "direct-brief-to-user",
        bind: { $mDirect: { kind: "message", messageKind: "ask-brief", case: "$c1" } },
        expect: {
          result: { ok: true },
          seatDebts: { $user: [] },
          trail: {
            scope: "step",
            contains: [
              {
                kind: "message-recorded",
                case_id: "$c1",
                message_kind: "ask-brief",
                to_role: "user",
              },
              {
                kind: "message-withheld",
                case_id: "$c1",
                message: "$mDirect",
                seat_id: "$user",
                attempt: 1,
                reason: BRIEF_ORIGIN_DENY_REASON,
              },
            ],
            absent: [{ kind: "message-delivered", message: "$mDirect" }],
          },
        },
      },
    )
    .read(
      { seat: "$user", message: "$mDirect" },
      {
        id: "direct-brief-read-refused",
        expect: { result: { ok: false, code: "MESSAGE_NOT_DELIVERED" } },
      },
    )
    .clock(
      { advanceMs: 4 * HOUR_MS + 1 },
      {
        id: "direct-brief-no-miss",
        expect: {
          seatDebts: { $user: [] },
          trail: {
            scope: "step",
            contains: [{ kind: "ack-missed", message: "$mLead", attempt: 1, action: "redeliver" }],
            absent: [
              { kind: "ack-missed", message: "$mDirect" },
              { kind: "message-delivered", message: "$mDirect" },
              { kind: "message-withheld", message: "$mDirect" },
            ],
          },
        },
      },
    )
    .answer(ask(TRACER_VALID_BRIEF), {
      id: "clarity-ask-brief",
      bind: { $cl1: { kind: "case", protocol: "clarity", parent: "$c1", index: -1 } },
      expect: { states: { $c1: "checking-brief" } },
    })
    .bindSeat("$revClarity", {
      binding: "case",
      role: "reviewer",
      case: "$cl1",
      labels: { rung: "cheap" },
    })
    .answer(
      { case: "$cl1", seat: "$revClarity", payload: CLARITY_CLEAR_ANSWER },
      {
        id: "clarity-approved-delivers-to-chief",
        expect: {
          states: { $c1: "waiting-on-you" },
          trail: {
            scope: "step",
            contains: [
              {
                kind: "message-recorded",
                case_id: "$c1",
                message_kind: "ask-brief",
                to_role: "chief-of-staff",
                rendered: TRACER_VALID_BRIEF_MARKDOWN,
              },
              { kind: "message-delivered", case_id: "$c1", seat_id: "$cos", attempt: 1 },
            ],
            absent: [{ kind: "message-withheld", seat_id: "$cos" }],
          },
        },
      },
    )
    .build();

  const spendAsk = {
    case: "$c1" as const,
    seat: "$cos" as const,
    payload: { _tag: "AskSpend", brief: TRACER_SPEND_BRIEF, operation: SPEND },
  };
  const missingMsg = "Missing rollback plan and monthly cap context";
  const story42 = start(
    "guild/story-42-unclear-brief-returns",
    "Story 42: unclear Brief returns with missing rationale; resubmitted Brief clears and enforces pendingDecisionClass",
    "story-42",
  )
    .answer(spendAsk, {
      bind: { $cl1: { kind: "case", protocol: "clarity", parent: "$c1", index: -1 } },
      expect: {
        states: { $c1: "checking-brief", $cl1: "asking-0" },
        data: { $c1: { pendingBrief: TRACER_SPEND_BRIEF }, $cl1: { input: TRACER_SPEND_BRIEF } },
        seatDebts: { $user: [] },
        trail: { scope: "step", absent: [{ kind: "message-recorded", message_kind: "ask-brief" }] },
      },
    })
    .bindSeat("$rev1", {
      binding: "case",
      role: "reviewer",
      case: "$cl1",
      labels: { rung: "cheap" },
    })
    .answer(
      {
        case: "$cl1",
        seat: "$rev1",
        payload: { option: "missing", probability: 0.95, cost: 0.001, rationale: "x".repeat(2001) },
      },
      {
        note: "a rationale longer than brief-returned.missing is refused at answer",
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/rationale", code: "too-long" }],
          },
          states: { $cl1: "asking-0", $c1: "checking-brief" },
        },
      },
    )
    .answer(
      {
        case: "$cl1",
        seat: "$rev1",
        payload: { option: "missing", probability: 0.95, cost: 0.001, rationale: missingMsg },
      },
      {
        expect: {
          states: { $cl1: "settled-missing", $c1: "talking" },
          phases: { $cl1: "closed", $c1: "open" },
          seatDebts: { $user: [] },
          trail: {
            scope: "step",
            contains: [
              {
                kind: "message-recorded",
                case_id: "$cl1",
                message_kind: "brief-returned",
                to_role: "chief-of-staff",
                rendered: missingMsg,
              },
              { kind: "message-delivered", case_id: "$cl1", seat_id: "$cos", attempt: 1 },
            ],
            absent: [{ kind: "message-recorded", message_kind: "ask-brief" }],
          },
        },
      },
    )
    .answer(spendAsk, {
      note: "resubmit the exact same Brief; pendingAsk matches only the new clarity child",
      bind: { $cl2: { kind: "case", protocol: "clarity", parent: "$c1", index: -1 } },
      expect: {
        states: { $c1: "checking-brief", $cl2: "asking-0" },
        data: { $c1: { pendingBrief: TRACER_SPEND_BRIEF }, $cl2: { input: TRACER_SPEND_BRIEF } },
      },
    })
    .bindSeat("$rev2", {
      binding: "case",
      role: "reviewer",
      case: "$cl2",
      labels: { rung: "cheap" },
    })
    .bindSeat("$strong", {
      binding: "case",
      role: "reviewer",
      case: "$cl2",
      labels: { rung: "strong" },
    })
    .answer(
      {
        case: "$cl2",
        seat: "$rev2",
        payload: { option: "yes", probability: 0.6, cost: 0.001, rationale: "Unsure, escalate" },
      },
      { expect: { states: { $cl2: "asking-1", $c1: "checking-brief" } } },
    )
    .answer(
      {
        case: "$cl2",
        seat: "$strong",
        payload: { option: "yes", probability: 0.9, cost: 0.02, rationale: "Clear for the User" },
      },
      {
        expect: {
          states: { $cl2: "settled-yes", $c1: "waiting-on-you" },
          phases: { $cl2: "closed" },
          seatDebts: { $user: [] },
          debts: {
            $c1: {
              "chief-of-staff": {
                shape: "waiting-on-you-answer",
                variants: ["ResolveDecision", "UserReply"],
              },
            },
          },
          trail: {
            scope: "step",
            contains: [
              {
                kind: "message-recorded",
                case_id: "$c1",
                message_kind: "ask-brief",
                to_role: "chief-of-staff",
                rendered: TRACER_SPEND_BRIEF_MARKDOWN,
              },
            ],
          },
        },
      },
    )
    .roleAvailability({ role: "user", available: false, reason: "offline" })
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "ResolveDecision",
          outcome: "approve",
          decisions: [{ decision: "Approve the operation", why: "Cannot pay money", evidence: [] }],
        },
      },
      {
        expect: {
          result: { ok: false, code: "MISSING_AUTHORIZATION_EVIDENCE" },
          states: { $c1: "waiting-on-you" },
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
              why: "Approved Q4 spend",
              evidence: [
                { kind: "user-message", id: "msg-spend-42", title: "User approved Q4 spend" },
              ],
            },
          ],
        },
      },
      {
        expect: {
          states: { $c1: "talking" },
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

  const word = { brief: TRACER_VALID_BRIEF };
  const wordToLead = storyScenario({
    id: scenarioId("messages-pack/maintainer-word-reaches-lead"),
    title:
      "Story 43: a manual maintainer's word reaches the lead on an outcome and moves no case nor debt",
    stories: [storyId("story-43")],
    origin,
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: "demo-app",
        data: {
          project: "demo-app",
          title: "Word to the lead",
          doneWhen: "Checks green",
          subtraction: "Remove legacy path",
        },
      },
      { id: "open-outcome", expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$maintainer", { binding: "all", role: "maintainer" })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: "demo-app" })
    .message(
      { case: "$o1", seat: "$maintainer", toRole: "lead", messageKind: "word", payload: word },
      {
        id: "maintainer-word-to-lead",
        bind: { $mWord: { kind: "message", messageKind: "word", case: "$o1" } },
        expect: {
          result: { ok: true },
          states: { $o1: "designing" },
          seatDebts: { $lead: [] },
          trail: {
            scope: "step",
            contains: [
              {
                kind: "message-recorded",
                case_id: "$o1",
                message_kind: "word",
                to_role: "lead",
                rendered: TRACER_VALID_BRIEF_MARKDOWN,
              },
              { kind: "message-delivered", message: "$mWord", seat_id: "$lead", attempt: 1 },
            ],
            absent: [{ kind: "message-withheld", message: "$mWord" }],
          },
        },
      },
    )
    .clock(
      { advanceMs: 24 * HOUR_MS },
      {
        id: "word-runs-no-miss",
        expect: {
          states: { $o1: "designing" },
          trail: { scope: "step", absent: [{ kind: "ack-missed", message: "$mWord" }] },
        },
      },
    )
    .read({ seat: "$lead", message: "$mWord" }, { id: "lead-reads-word" })
    .build();

  const wordToUser = start(
    "messages-pack/word-to-user-refused",
    "Story 39: a word addressed to the user is withheld by the send policy",
    "story-39",
  )
    .bindSeat("$maintainer", { binding: "all", role: "maintainer" })
    .message(
      { case: "$c1", seat: "$maintainer", toRole: "user", messageKind: "word", payload: word },
      {
        id: "word-to-user-withheld",
        bind: { $mWord: { kind: "message", messageKind: "word", case: "$c1" } },
        expect: {
          states: { $c1: "talking" },
          trail: {
            scope: "step",
            contains: [
              {
                kind: "message-withheld",
                message: "$mWord",
                seat_id: "$user",
                attempt: 1,
                reason: BRIEF_ORIGIN_DENY_REASON,
              },
            ],
            absent: [{ kind: "message-delivered", message: "$mWord" }],
          },
        },
      },
    )
    .read(
      { seat: "$user", message: "$mWord" },
      { id: "word-read-refused", expect: { result: { ok: false, code: "MESSAGE_NOT_DELIVERED" } } },
    )
    .build();

  return [
    { fileName: "10-story-8-brief-renders.scenario.json", scenario: story8 },
    { fileName: "11-story-9-bare-id-refused.scenario.json", scenario: story9 },
    { fileName: "12-story-40-instructions-from-schema.scenario.json", scenario: story40 },
    { fileName: "13-story-41-field-by-field-fixes.scenario.json", scenario: story41 },
    {
      fileName: "14-story-39-send-hook-withholds.scenario.json",
      partition: "config",
      scenario: story39,
    },
    { fileName: "15-story-42-unclear-brief-returns.scenario.json", scenario: story42 },
    { fileName: "16-maintainer-word-reaches-lead.scenario.json", scenario: wordToLead },
    { fileName: "17-word-to-user-refused.scenario.json", scenario: wordToUser },
  ];
}
