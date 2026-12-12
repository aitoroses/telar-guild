import { HOUR_MS } from "telar/std";
import { testConfig } from "../../config/index.ts";
import { BRIEF_ORIGIN_DENY_REASON } from "../../protocols/index.ts";
import {
  DESIGN_SIZE_EVIDENCE,
  LARGE_DESIGN,
  bindChild,
  bindChildOn,
  cheapSeat,
  outcomeConfig,
} from "./outcome-template.ts";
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

const SPEND_OP = { _tag: "ApproveSpend", budgetRef: "infra-q4", maxUsd: 500 } as const;
const CRED_OP = { _tag: "GrantCredential", secretRef: "env:PROD_KEY", target: "ci" } as const;
const PEOPLE_OP = {
  _tag: "SendExternalMessage",
  recipientRef: "ext:partner",
  channel: "email",
} as const;
const IRREV_OP = { _tag: "RemoveContract", contractRef: "ctr-9" } as const;
const NON_RESERVED_OP = { _tag: "SetPriority", project: "alpha", level: "high" } as const;

const USER_MSG_REF = {
  kind: "user-message",
  id: "msg-user-188",
  title: "User approved in conversation",
} as const;

const CONV_DATA = {
  kind: "subject",
  title: "Issue 188 zero user debt",
  doneWhen: "Chief of staff handles every ask and ack",
  area: "alpha",
  notes: [],
} as const;

const cfg = outcomeConfig([{ id: "alpha" }]);

function baseConv(id: string, title: string, stories: readonly [string, ...string[]]) {
  const [s0, ...rest] = stories.map(storyId);
  if (s0 === undefined) throw new Error(`${id}: missing stories`);
  return storyScenario({
    id: scenarioId(id),
    title,
    stories: [s0, ...rest],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$c1", { protocol: "conversation", data: CONV_DATA })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$user", { binding: "all", role: "user" });
}

export function buildUserZeroDebtProofScenarios(): readonly NamedScenarioFile[] {
  const userSeatOwesNothing = storyScenario({
    id: scenarioId("guild/issue-188-user-seat-owes-nothing"),
    title:
      "A fresh installation run through the scenarios never leaves a debt on the user seat, in any protocol state, bound limit, judgment ladder rung or ack-bearing message",
    stories: [storyId("story-7"), storyId("story-33"), storyId("story-43")],
    origin: { kind: "compiled-from-config", config: testConfig({ federation: true }) },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$a", { protocol: "area", data: { area: "core" } })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff", labels: { rung: "chief" } })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      {
        case: "$a",
        seat: "$cos",
        payload: {
          _tag: "OpenTopic",
          kind: "subject",
          title: "Zero user debt walkthrough",
          doneWhen: "All states visited with zero user debts",
          first: "Run the walkthrough",
        },
      },
      {
        bind: { $c1: bindChildOn("$a", "conversation", "topic") },
        expect: { states: { $a: "open", $c1: "talking" }, seatDebts: { $user: [] } },
      },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "Order",
          project: "demo-app",
          title: "Oversized design climbs ladder to chief",
          doneWhen: "Design ladder settles on chief-of-staff",
          subtraction: "Remove user ladder rung",
          decisions: [],
        },
      },
      {
        bind: { $o1: bindChildOn("$c1", "outcome") },
        expect: { states: { $o1: "designing" }, seatDebts: { $user: [] } },
      },
    )
    .bindSeat("$arch", { binding: "field", role: "architect", field: "project", value: "demo-app" })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: "demo-app" })
    .answer(
      { case: "$o1", seat: "$arch", payload: { _tag: "Design", ...LARGE_DESIGN } },
      {
        bind: { $ds: bindChild("design-size") },
        expect: {
          states: { $o1: "design-size-judging", $ds: "asking-0" },
          seatDebts: { $user: [] },
        },
      },
    )
    .bindSeat("$cheap", cheapSeat("$ds"))
    .bindSeat("$strong", {
      binding: "case",
      role: "reviewer",
      case: "$ds",
      labels: { rung: "strong" },
    })
    .answer(
      {
        case: "$ds",
        seat: "$cheap",
        payload: {
          option: "one",
          probability: 0.5,
          cost: 0.001,
          rationale: "Unsure at cheap rung",
          evidence: DESIGN_SIZE_EVIDENCE,
        },
      },
      { expect: { states: { $ds: "asking-1" }, seatDebts: { $user: [] } } },
    )
    .answer(
      {
        case: "$ds",
        seat: "$strong",
        payload: {
          option: "one",
          probability: 0.5,
          cost: 0.01,
          rationale: "Unsure at strong rung",
          evidence: DESIGN_SIZE_EVIDENCE,
        },
      },
      {
        expect: {
          states: { $ds: "asking-2" },
          seatDebts: { $user: [], $cos: [{ case: "$ds", shape: "design-size-answer" }] },
        },
      },
    )
    .answer(
      {
        case: "$ds",
        seat: "$cos",
        payload: {
          option: "one",
          probability: 1,
          cost: 0,
          rationale: "Chief of staff settles top rung",
          evidence: DESIGN_SIZE_EVIDENCE,
        },
      },
      { expect: { states: { $ds: "settled-one", $o1: "shaped" }, seatDebts: { $user: [] } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: { _tag: "AskSpend", brief: TRACER_SPEND_BRIEF, operation: SPEND_OP },
      },
      {
        bind: { $cl: bindChildOn("$c1", "clarity") },
        expect: { states: { $c1: "checking-brief" }, seatDebts: { $user: [] } },
      },
    )
    .bindSeat("$revCl", cheapSeat("$cl"))
    .answer(
      { case: "$cl", seat: "$revCl", payload: CLARITY_CLEAR_ANSWER },
      {
        bind: { $mAsk: { kind: "message", messageKind: "ask-brief", case: "$c1" } },
        expect: {
          states: { $c1: "waiting-on-you" },
          seatDebts: {
            $user: [],
            $cos: [{ case: "$c1", shape: "waiting-on-you-answer" }],
          },
        },
      },
    )
    .read({ seat: "$cos", message: "$mAsk" }, { expect: { seatDebts: { $user: [] } } })
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "ResolveDecision",
          outcome: "approve",
          decisions: [
            { decision: "Approve spend", why: "User confirmed", evidence: [USER_MSG_REF] },
          ],
        },
      },
      { expect: { states: { $c1: "talking" }, seatDebts: { $user: [] } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Waiting on outcome" },
      },
      {
        expect: {
          states: { $c1: "closing" },
          debts: { $c1: { "chief-of-staff": { shape: "reopen-request" } } },
          seatDebts: { $user: [] },
        },
      },
    )
    .build();

  const reservedAskReachesChief = baseConv(
    "guild/issue-188-reserved-ask-reaches-chief",
    "A reserved-class ask reaches the chief of staff, and the chief records the user's answer with the user's message as evidence, attribution and message link on the trail",
    ["story-7", "story-8"],
  )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: { _tag: "AskSpend", brief: TRACER_SPEND_BRIEF, operation: SPEND_OP },
      },
      {
        bind: { $cl: bindChildOn("$c1", "clarity") },
        expect: { states: { $c1: "checking-brief" }, seatDebts: { $user: [] } },
      },
    )
    .bindSeat("$rev", cheapSeat("$cl"))
    .answer(
      { case: "$cl", seat: "$rev", payload: CLARITY_CLEAR_ANSWER },
      {
        bind: { $m1: { kind: "message", messageKind: "ask-brief", case: "$c1" } },
        expect: {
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
              { kind: "message-delivered", message: "$m1", seat_id: "$cos", attempt: 1 },
            ],
          },
        },
      },
    )
    .read({ seat: "$cos", message: "$m1" })
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "ResolveDecision",
          outcome: "approve",
          decisions: [
            {
              decision: "Approve Q4 infrastructure spend",
              why: "User approved in direct conversation",
              evidence: [USER_MSG_REF],
            },
          ],
        },
      },
      {
        expect: {
          states: { $c1: "talking" },
          seatDebts: { $user: [] },
          trail: {
            scope: "step",
            contains: [
              {
                kind: "authorization-recorded",
                class: "money",
                by_role: "chief-of-staff",
                on_behalf_of: "user",
                evidence: [{ kind: "user-message", id: "msg-user-188" }],
              },
            ],
          },
        },
      },
    )
    .build();

  const reservedNeedsUserMessage = baseConv(
    "guild/issue-188-reserved-decision-needs-user-message",
    "A reserved-class decision recorded by the chief of staff is refused without a user-message evidence reference and admitted with one",
    ["story-7"],
  )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "DecideSpend",
          operation: SPEND_OP,
          outcome: "approve",
          decisions: [{ decision: "Approve spend", why: "No evidence", evidence: [] }],
        },
      },
      {
        expect: {
          result: { ok: false, code: "MISSING_AUTHORIZATION_EVIDENCE" },
          seatDebts: { $user: [] },
        },
      },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "DecideCredential",
          operation: CRED_OP,
          outcome: "approve",
          decisions: [
            {
              decision: "Grant credential",
              why: "Wrong evidence kind",
              evidence: [{ kind: "pr", id: "42", title: "PR is not a user message" }],
            },
          ],
        },
      },
      { expect: { result: { ok: false, code: "MISSING_AUTHORIZATION_EVIDENCE" } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "DecideExternalMessage",
          operation: PEOPLE_OP,
          outcome: "approve",
          decisions: [{ decision: "Send email", why: "Missing user message", evidence: [] }],
        },
      },
      { expect: { result: { ok: false, code: "MISSING_AUTHORIZATION_EVIDENCE" } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "DecideIrreversible",
          operation: IRREV_OP,
          outcome: "approve",
          decisions: [{ decision: "Remove contract", why: "Missing user message", evidence: [] }],
        },
      },
      { expect: { result: { ok: false, code: "MISSING_AUTHORIZATION_EVIDENCE" } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "DecideSpend",
          operation: SPEND_OP,
          outcome: "approve",
          decisions: [
            { decision: "Approve spend", why: "User approved", evidence: [USER_MSG_REF] },
          ],
        },
      },
      {
        expect: {
          states: { $c1: "talking" },
          seatDebts: { $user: [] },
          trail: {
            scope: "step",
            contains: [
              {
                kind: "authorization-recorded",
                class: "money",
                by_role: "chief-of-staff",
                on_behalf_of: "user",
                evidence: [{ kind: "user-message", id: "msg-user-188" }],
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
          _tag: "DecideCredential",
          operation: CRED_OP,
          outcome: "approve",
          decisions: [
            { decision: "Grant credential", why: "User approved", evidence: [USER_MSG_REF] },
          ],
        },
      },
      {
        expect: {
          trail: {
            scope: "step",
            contains: [
              {
                kind: "authorization-recorded",
                class: "credentials",
                by_role: "chief-of-staff",
                on_behalf_of: "user",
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
          _tag: "DecideExternalMessage",
          operation: PEOPLE_OP,
          outcome: "approve",
          decisions: [
            { decision: "Send external message", why: "User approved", evidence: [USER_MSG_REF] },
          ],
        },
      },
      {
        expect: {
          trail: {
            scope: "step",
            contains: [
              {
                kind: "authorization-recorded",
                class: "people",
                by_role: "chief-of-staff",
                on_behalf_of: "user",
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
          _tag: "DecideIrreversible",
          operation: IRREV_OP,
          outcome: "approve",
          decisions: [
            { decision: "Remove contract", why: "User approved", evidence: [USER_MSG_REF] },
          ],
        },
      },
      {
        expect: {
          trail: {
            scope: "step",
            contains: [
              {
                kind: "authorization-recorded",
                class: "irreversible",
                by_role: "chief-of-staff",
                on_behalf_of: "user",
              },
            ],
          },
        },
      },
    )
    .build();

  const nonReservedChiefAuthorized = baseConv(
    "guild/issue-188-non-reserved-decision-chief-authorized",
    "A non-reserved user-level decision is authorized directly for the chief of staff, without the user marked away and without a user debt",
    ["story-7"],
  )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "DecideNonReserved",
          operation: NON_RESERVED_OP,
          outcome: "approve",
          decisions: [
            { decision: "Set alpha priority high", why: "Chief decides directly", evidence: [] },
          ],
        },
      },
      {
        expect: {
          states: { $c1: "talking" },
          seatDebts: { $user: [] },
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
          _tag: "AskNonReserved",
          brief: TRACER_VALID_BRIEF,
          operation: NON_RESERVED_OP,
        },
      },
      { bind: { $cl: bindChildOn("$c1", "clarity") } },
    )
    .bindSeat("$rev", cheapSeat("$cl"))
    .answer(
      { case: "$cl", seat: "$rev", payload: CLARITY_CLEAR_ANSWER },
      { expect: { states: { $c1: "waiting-on-you" }, seatDebts: { $user: [] } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "ResolveDecision",
          outcome: "approve",
          decisions: [
            { decision: "Resolve non-reserved directly", why: "Chief decides", evidence: [] },
          ],
        },
      },
      {
        expect: {
          states: { $c1: "talking" },
          seatDebts: { $user: [] },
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
    .build();

  const decidedAskAckPaidByChief = baseConv(
    "guild/issue-188-decided-ask-ack-paid-by-chief",
    "The read acknowledgement of an ask that is already decided is owed by the chief of staff, never by the user",
    ["story-43"],
  )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: { _tag: "AskSpend", brief: TRACER_SPEND_BRIEF, operation: SPEND_OP },
      },
      { bind: { $cl: bindChildOn("$c1", "clarity") } },
    )
    .bindSeat("$rev", cheapSeat("$cl"))
    .answer(
      { case: "$cl", seat: "$rev", payload: CLARITY_CLEAR_ANSWER },
      {
        bind: { $m1: { kind: "message", messageKind: "ask-brief", case: "$c1" } },
        expect: {
          states: { $c1: "waiting-on-you" },
          seatDebts: { $user: [] },
          trail: {
            scope: "step",
            contains: [
              {
                kind: "message-recorded",
                case_id: "$c1",
                message_kind: "ask-brief",
                to_role: "chief-of-staff",
              },
              { kind: "message-delivered", message: "$m1", seat_id: "$cos", attempt: 1 },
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
              decision: "Approve Q4 spend already decided in chat",
              why: "User already confirmed elsewhere",
              evidence: [USER_MSG_REF],
            },
          ],
        },
      },
      { expect: { states: { $c1: "talking" }, seatDebts: { $user: [] } } },
    )
    .read(
      { seat: "$user", message: "$m1" },
      { expect: { result: { ok: false, code: "WRONG_ROLE" }, seatDebts: { $user: [] } } },
    )
    .read(
      { seat: "$cos", message: "$m1" },
      {
        expect: {
          seatDebts: { $user: [] },
          trail: {
            scope: "step",
            sequence: [{ kind: "message-read", message: "$m1", seat_id: "$cos" }],
          },
        },
      },
    )
    .clock(
      { advanceMs: 24 * HOUR_MS },
      {
        expect: {
          seatDebts: { $user: [] },
          trail: { scope: "all", absent: [{ kind: "ack-missed", message: "$m1" }] },
        },
      },
    )
    .build();

  const askBriefGoesToChief = baseConv(
    "guild/issue-188-ask-brief-goes-to-chief",
    "A clarity-checked ask brief goes to the chief of staff, and the send hook refuses an ask brief that skips the clarity step",
    ["story-39", "story-42"],
  )
    .message(
      {
        case: "$c1",
        seat: "$cos",
        toRole: "chief-of-staff",
        messageKind: "ask-brief",
        payload: { brief: TRACER_VALID_BRIEF },
      },
      {
        bind: { $mBypassChief: { kind: "message", messageKind: "ask-brief", case: "$c1" } },
        expect: {
          seatDebts: { $user: [] },
          trail: {
            scope: "step",
            contains: [
              {
                kind: "message-withheld",
                message: "$mBypassChief",
                seat_id: "$cos",
                attempt: 1,
                reason: BRIEF_ORIGIN_DENY_REASON,
              },
            ],
            absent: [{ kind: "message-delivered", message: "$mBypassChief" }],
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
        bind: { $mBypassUser: { kind: "message", messageKind: "ask-brief", case: "$c1" } },
        expect: {
          seatDebts: { $user: [] },
          trail: {
            scope: "step",
            contains: [
              {
                kind: "message-withheld",
                message: "$mBypassUser",
                seat_id: "$user",
                attempt: 1,
                reason: BRIEF_ORIGIN_DENY_REASON,
              },
            ],
            absent: [{ kind: "message-delivered", message: "$mBypassUser" }],
          },
        },
      },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: { _tag: "AskNonReserved", brief: TRACER_VALID_BRIEF, operation: NON_RESERVED_OP },
      },
      { bind: { $cl: bindChildOn("$c1", "clarity") } },
    )
    .bindSeat("$rev", cheapSeat("$cl"))
    .answer(
      { case: "$cl", seat: "$rev", payload: CLARITY_CLEAR_ANSWER },
      {
        bind: { $mClear: { kind: "message", messageKind: "ask-brief", case: "$c1" } },
        expect: {
          states: { $c1: "waiting-on-you" },
          seatDebts: { $user: [] },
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
              { kind: "message-delivered", message: "$mClear", seat_id: "$cos", attempt: 1 },
            ],
            absent: [{ kind: "message-withheld", message: "$mClear" }],
          },
        },
      },
    )
    .build();

  return [
    { fileName: "issue-188-user-seat-owes-nothing.scenario.json", scenario: userSeatOwesNothing },
    {
      fileName: "issue-188-reserved-ask-reaches-chief.scenario.json",
      scenario: reservedAskReachesChief,
    },
    {
      fileName: "issue-188-reserved-decision-needs-user-message.scenario.json",
      scenario: reservedNeedsUserMessage,
    },
    {
      fileName: "issue-188-non-reserved-decision-chief-authorized.scenario.json",
      scenario: nonReservedChiefAuthorized,
    },
    {
      fileName: "issue-188-decided-ask-ack-paid-by-chief.scenario.json",
      scenario: decidedAskAckPaidByChief,
    },
    {
      fileName: "issue-188-ask-brief-goes-to-chief.scenario.json",
      scenario: askBriefGoesToChief,
    },
  ];
}
