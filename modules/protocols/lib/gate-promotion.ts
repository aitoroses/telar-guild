import {
  answer,
  contract,
  engine,
  fields,
  fromAnswer,
  guide,
  literal,
  protocol,
  set,
  step,
  t,
  type AnyProtocol,
  type AnyUnionType,
  type Contract,
  type TypeDef,
} from "telar/spec";
import { ENGINEERING_TEXT_MAX, engineeringText } from "telar/std";
import type { GatePromotionAnswer } from "../../messages/index.ts";
import {
  DECISIONS_SECTION,
  decisionRecord,
  decisionsField,
  promotionDecisions,
  recordDecisions,
} from "./decisions.ts";
import { architect } from "./roles.ts";
import type { Turn } from "./turns.ts";

export const GATE_PROMOTION_PROTOCOL_NAME = "gate-promotion";

const nonEmpty: TypeDef<string> = t.string({ nonEmpty: true });

export const gatePromotionAnswer: Contract<
  "gate-promotion-answer",
  AnyUnionType,
  GatePromotionAnswer,
  GatePromotionAnswer["_tag"]
> = contract(
  "gate-promotion-answer",
  t.union(
    {
      Promote: {
        decisions: promotionDecisions,
      },
      KeepAdvisory: {
        reason: engineeringText(
          ENGINEERING_TEXT_MAX,
          "Why this check stays advisory instead of being promoted",
        ),
        decisions: decisionsField,
      },
    },
    {
      description:
        "Architect verdict on whether to promote an advisory check to gating (with real-pass evidence) or keep it advisory",
      audience: "agent",
    },
  ),
);

const data = fields({
  project: nonEmpty,
  check: nonEmpty,
  title: nonEmpty,
  rationale: nonEmpty,
  decisions: engine(t.array(decisionRecord), {
    default: [],
    allowFromParentEffect: false,
  }),
  verdict: engine(t.optional(t.enum(["promoted", "kept-advisory"])), {
    allowFromParentEffect: false,
  }),
  reason: engine(t.optional(nonEmpty), { allowFromParentEffect: false }),
});

/** The project architect evaluates whether an advisory check has enough real passes to gate (ADR 0116). */
export const GATE_PROMOTION_TURNS: Readonly<Record<string, Turn>> = {
  reviewing: ["architect"],
};

export function gatePromotionProtocol(): AnyProtocol {
  return protocol(GATE_PROMOTION_PROTOCOL_NAME, {
    states: ["reviewing", "promoted", "kept-advisory"],
    start: "reviewing",
    final: ["promoted", "kept-advisory"],
    data,
    display: {
      title: guide`${data.title}`,
      fields: [data.project, data.check, data.rationale, data.verdict, data.reason],
      sections: [DECISIONS_SECTION],
    },
    guide: guide`Evaluates whether an advisory guild check has enough real passing evidence to be promoted to a gating check.`,
    steps: [
      step("promote", {
        from: "reviewing",
        to: "promoted",
        needs: [answer(architect, gatePromotionAnswer, ["Promote"])],
        then: [set(data.verdict, literal("promoted")), recordDecisions(data.decisions)],
        guide: guide`Promote the advisory check only after real passes; record a decision citing at least one typed evidence ref to real passing work.`,
      }),
      step("keep-advisory", {
        from: "reviewing",
        to: "kept-advisory",
        needs: [answer(architect, gatePromotionAnswer, ["KeepAdvisory"])],
        then: [
          set(data.verdict, literal("kept-advisory")),
          set(data.reason, fromAnswer("reason")),
          recordDecisions(data.decisions),
        ],
        guide: guide`Keep the check advisory and explain what real passes or fixes are still needed before promotion.`,
      }),
    ],
  });
}
