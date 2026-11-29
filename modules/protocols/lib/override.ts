import {
  answer,
  check,
  contract,
  engine,
  fields,
  fromAnswer,
  protocol,
  protocolRef,
  role,
  set,
  step,
  t,
} from "telar/spec";
import { EngineeringText } from "../../messages/index.ts";
import { rungIndex } from "./judgment.ts";
import type { JudgmentProtocol } from "./judgment-types.ts";
import { effectType } from "./lower-schema.ts";
import { policySeats, type Policy } from "./policy.ts";
import type { JudgmentSchemaOptions, Question } from "./question.ts";
import { compileProtocolFragment, withoutStoragePolicies } from "./telar-spec-fragment.ts";

type OverrideFragment = Pick<JudgmentProtocol, "protocols" | "schemas">;

const compareRung = check("guild.compare-number", {
  input: contract("compare-number-args", {
    left: rungIndex,
    op: t.enum(["eq", "ne", "lt", "le", "gt", "ge"]),
    right: rungIndex,
  }),
  evaluator: "telar.std/compare/1",
});
const overriding = (k: number) => `overriding-${k}`;

export function judgmentOverride<O extends string, I, R extends string>(
  q: Question<O, I>,
  policy: Policy<R>,
  options?: Pick<JudgmentSchemaOptions, "rationale">,
): OverrideFragment | undefined {
  const seats = policySeats(policy);
  const [first, second] = seats;
  if (first === undefined || second === undefined) return undefined;
  const name = `${q.id}-override`;
  const ids = [q.options[0].id, ...q.options.slice(1).map(({ id }) => id)] as const;
  const rationale = options?.rationale ?? EngineeringText;
  const option = t.enum(ids);
  const shape = contract(`${name}-answer`, {
    option: t.enum(ids, {
      description: "Option id that replaces the settled option",
      audience: "agent",
    }),
    rationale: effectType(
      rationale.annotate({ description: "Why this option replaces the settled one" }),
    ),
  });
  const data = fields({
    judgment: t.string({ nonEmpty: true }),
    settled: engine.fromPredecessor(option, "settled"),
    settledRungIndex: engine.fromPredecessor(rungIndex, "settledRungIndex"),
    option: engine(t.optional(option), { allowFromParentEffect: true }),
    rationale: engine(t.optional(effectType(rationale)), { allowFromParentEffect: true }),
  });
  const below = seats.slice(0, -1);
  const route = (k: number) =>
    step(`route-${k}`, {
      from: "routing",
      to: overriding(k),
      needs: [compareRung({ left: data.settledRungIndex, op: "eq", right: k })],
    });
  const routes = below.slice(1).map((_, k) => route(k + 1));
  const overrides = below.flatMap((_, k) => {
    const higher = new Map<string, [string, ...string[]]>();
    for (const seat of seats.slice(k + 1)) {
      const labels = higher.get(seat.role);
      if (labels === undefined) higher.set(seat.role, [seat.label]);
      else labels.push(seat.label);
    }
    return [...higher].map(([seatRole, labels]) =>
      step(`override-${k}-${seatRole}`, {
        from: overriding(k),
        to: "overridden",
        needs: [
          answer(role(seatRole, { view: "all", seatLabels: { rung: labels } }), shape, {
            seatLabel: { key: "rung", values: labels },
          }),
        ],
        then: [
          set(data.option, fromAnswer("option")),
          set(data.rationale, fromAnswer("rationale")),
        ],
      }),
    );
  });
  const override = protocol(name, {
    states: ["routing", overriding(0), ...routes.map(({ to }) => to), "overridden"],
    start: "routing",
    final: ["overridden"],
    predecessor: { field: data.judgment, protocol: protocolRef(q.id) },
    data,
    openDataName: `${name}-open`,
    steps: [route(0), ...routes, ...overrides],
  });
  const { protocols, schemas } = compileProtocolFragment(override, [
    first.role,
    ...new Set(
      seats
        .slice(1)
        .map((seat) => seat.role)
        .filter((seatRole) => seatRole !== first.role),
    ),
  ]);
  const decl = protocols[name];
  if (decl === undefined) throw new Error(`${name}: missing compiled protocol`);
  const { "compare-number-args": _compare, ...localSchemas } = schemas;
  return {
    protocols: { [name]: withoutStoragePolicies(decl, [data.option, data.rationale]) },
    schemas: localSchemas,
  };
}
