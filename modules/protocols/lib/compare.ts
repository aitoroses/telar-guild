import { check, contract, t, type Check, type StructContract, type TypeDef } from "telar/spec";
import * as B from "./builder.ts";
import type { ArgValue, CheckDecl, CheckId, NeedDecl, TypeSchema } from "./types.ts";

const COMPARE_EVALUATOR = B.validatorId("telar.std/compare/1");
const ORDER_OPS = ["eq", "ne", "lt", "le", "gt", "ge"] as const;
const EQ_OPS = ["eq", "ne"] as const;

export type OrderCompareOp = (typeof ORDER_OPS)[number];
export type EqCompareOp = (typeof EQ_OPS)[number];

export const COMPARE_NUMBER_CHECK: CheckId = B.checkId("guild.compare-number");
export const COMPARE_BOOL_CHECK: CheckId = B.checkId("guild.compare-bool");
export const COMPARE_STRING_CHECK: CheckId = B.checkId("guild.compare-string");

export const COMPARE_SCHEMAS: Readonly<Record<string, TypeSchema>> = Object.freeze({
  "compare-number-args": B.structSchema({
    left: { schema: B.numberSchema({ integer: true, min: B.finiteNumber(0) }) },
    op: { schema: B.enumSchema(ORDER_OPS) },
    right: { schema: B.numberSchema({ integer: true, min: B.finiteNumber(0) }) },
  }),
  "compare-bool-args": B.structSchema({
    left: { schema: B.booleanSchema() },
    op: { schema: B.enumSchema(EQ_OPS) },
    right: { schema: B.booleanSchema() },
  }),
  "compare-string-args": B.structSchema({
    left: { schema: B.stringSchema({ nonEmpty: true }) },
    op: { schema: B.enumSchema(EQ_OPS) },
    right: { schema: B.stringSchema({ nonEmpty: true }) },
  }),
});

export const COMPARE_CHECKS: Readonly<Record<string, CheckDecl>> = Object.freeze({
  [COMPARE_NUMBER_CHECK]: B.checkDecl(B.schemaName("compare-number-args"), COMPARE_EVALUATOR),
  [COMPARE_BOOL_CHECK]: B.checkDecl(B.schemaName("compare-bool-args"), COMPARE_EVALUATOR),
  [COMPARE_STRING_CHECK]: B.checkDecl(B.schemaName("compare-string-args"), COMPARE_EVALUATOR),
});

export const compareNumberNeed = (left: ArgValue, op: OrderCompareOp, right: ArgValue): NeedDecl =>
  B.checkNeed(COMPARE_NUMBER_CHECK, { left, op: B.literalArg(op), right });

export const compareStringNeed = (left: ArgValue, op: EqCompareOp, right: ArgValue): NeedDecl =>
  B.checkNeed(COMPARE_STRING_CHECK, { left, op: B.literalArg(op), right });

type CompareCheck<Value, Op> = Check<
  CheckId,
  StructContract<
    string,
    {
      readonly left: TypeDef<Value>;
      readonly op: TypeDef<Op>;
      readonly right: TypeDef<Value>;
    }
  >
>;

const number = t.int({ min: 0 });
const boolean = t.boolean();
const text = t.string({ nonEmpty: true });
const numberArgs = contract("compare-number-args", {
  left: number,
  op: t.enum(ORDER_OPS),
  right: number,
});
const boolArgs = contract("compare-bool-args", {
  left: boolean,
  op: t.enum(EQ_OPS),
  right: boolean,
});
const stringArgs = contract("compare-string-args", { left: text, op: t.enum(EQ_OPS), right: text });

export const compareNumber: CompareCheck<number, OrderCompareOp> = check(COMPARE_NUMBER_CHECK, {
  input: numberArgs,
  evaluator: COMPARE_EVALUATOR,
});
export const compareBool: CompareCheck<boolean, EqCompareOp> = check(COMPARE_BOOL_CHECK, {
  input: boolArgs,
  evaluator: COMPARE_EVALUATOR,
});
export const compareString: CompareCheck<string, EqCompareOp> = check(COMPARE_STRING_CHECK, {
  input: stringArgs,
  evaluator: COMPARE_EVALUATOR,
});
