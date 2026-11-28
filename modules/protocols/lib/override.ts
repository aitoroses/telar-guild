import * as Schema from "effect/Schema";
import { PersonText } from "../../messages/index.ts";
import * as B from "./builder.ts";
import type { JudgmentProtocol } from "./judgment.ts";
import { lowerEffectSchema } from "./lower-schema.ts";
import { policySeats, type Policy } from "./policy.ts";
import type { JudgmentSchemaOptions, Question } from "./question.ts";
import type * as T from "./types.ts";

export type OverrideFragment = Omit<JudgmentProtocol, "roles">;

const THEN = "then" as const;
const NE = B.stringSchema({ nonEmpty: true });
const RUNG_INDEX = B.numberSchema({ integer: true, min: B.finiteNumber(0) });
const OPS = B.enumSchema(["eq", "ne", "lt", "le", "gt", "ge"]);
const COMPARE = B.validatorId("telar.std/compare/1");
const field = (schema: T.TypeSchema): T.StructFieldDecl => ({ schema });
const fromJudgment = (name: string): T.EngineManagedFieldPolicy => ({
  fromPredecessor: name,
  allowFromParentEffect: false,
});

const overriding = (k: number) => B.stateName(`overriding-${k}`);

export function judgmentOverride<O extends string, I, R extends string>(
  q: Question<O, I>,
  policy: Policy<R>,
  options?: Pick<JudgmentSchemaOptions, "rationale">,
): OverrideFragment | undefined {
  const seats = policySeats(policy);
  if (seats.length < 2) return undefined;
  const p = B.protocolName(`${q.id}-override`);
  const name = (suffix: string) => B.schemaName(`${p}-${suffix}`);
  const rungCheck = B.checkId(`${p}.rung`);
  const ids = q.options.map((o) => o.id);
  const rationale = options?.rationale ?? PersonText;
  const answer = Schema.Struct({
    option: Schema.Literals(ids).pipe(
      Schema.annotate({
        description: "Option id that replaces the settled option",
        telarAudience: "agent",
      }),
    ),
    rationale: rationale.pipe(
      Schema.annotate({ description: "Why this option replaces the settled one" }),
    ),
  });
  const option = B.enumSchema([q.options[0].id, ...ids.slice(1)]);
  const openFields = { judgment: field(NE) };
  const routing = B.stateName("routing");
  const overridden = B.stateName("overridden");
  const below = seats.slice(0, -1).map((_, k) => k);
  const steps: T.StepDecl[] = [];
  for (const k of below) {
    steps.push(
      B.stepDecl({
        name: B.stepName(`route-${k}`),
        from: routing,
        to: overriding(k),
        needs: [
          B.checkNeed(rungCheck, {
            left: B.fieldArg("settledRungIndex"),
            op: B.literalArg("eq"),
            right: B.literalArg(k),
          }),
        ],
      }),
    );
  }
  for (const k of below) {
    const higher = new Map<string, string[]>();
    for (const seat of seats.slice(k + 1)) {
      const labels = higher.get(seat.role) ?? [];
      higher.set(seat.role, [...labels, seat.label]);
    }
    for (const [role, labels] of higher) {
      const [l0, ...lRest] = labels;
      if (l0 === undefined) continue;
      steps.push(
        B.stepDecl({
          name: B.stepName(`override-${k}-${role}`),
          from: overriding(k),
          to: overridden,
          needs: [
            B.answerNeed([B.roleName(role)], name("answer"), undefined, {
              key: "rung",
              values: [l0, ...lRest],
            }),
          ],
          [THEN]: [
            {
              kind: "record-data",
              mode: "set",
              targetField: "option",
              value: B.answerArg("option"),
            },
            {
              kind: "record-data",
              mode: "set",
              targetField: "rationale",
              value: B.answerArg("rationale"),
            },
          ],
        }),
      );
    }
  }
  const [first, ...rest] = steps;
  const [k0, ...kRest] = below.map(overriding);
  if (first === undefined || k0 === undefined) return undefined;
  return {
    checks: {
      [rungCheck]: B.checkDecl(name("rung-args"), COMPARE),
    },
    protocols: {
      [p]: B.protocolDecl({
        states: [routing, k0, ...kRest, overridden],
        start: routing,
        final: [overridden],
        data: name("data"),
        openData: name("open"),
        predecessorField: "judgment",
        predecessorProtocol: B.protocolName(q.id),
        engineManagedFields: {
          settled: fromJudgment("settled"),
          settledRungIndex: fromJudgment("settledRungIndex"),
        },
        steps: [first, ...rest],
      }),
    },
    schemas: {
      [name("answer")]: lowerEffectSchema(answer),
      [name("data")]: B.structSchema({
        ...openFields,
        settled: field(option),
        settledRungIndex: field(RUNG_INDEX),
        option: { schema: option, optional: true },
        rationale: { schema: lowerEffectSchema(rationale), optional: true },
      }),
      [name("open")]: B.structSchema(openFields),
      [name("rung-args")]: B.structSchema({
        left: field(RUNG_INDEX),
        op: field(OPS),
        right: field(RUNG_INDEX),
      }),
    },
  };
}
