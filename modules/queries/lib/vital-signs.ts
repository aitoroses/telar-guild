import * as Schema from "effect/Schema";
import { defineView, type NoViewArgs, type View } from "telar/spec";
import { ARRIVES_MEASURE_SQLS } from "./arrives.ts";
import { MeasureRowSchema, compactSql, type MeasureRow } from "./catalog.ts";
import { CONVERGES_MEASURE_SQLS } from "./converges.ts";
import { COSTS_MEASURE_SQLS } from "./costs.ts";
import { WORKS_MEASURE_SQLS } from "./works.ts";

const ALL_MEASURE_SQLS: readonly string[] = [
  ...WORKS_MEASURE_SQLS,
  ...CONVERGES_MEASURE_SQLS,
  ...ARRIVES_MEASURE_SQLS,
  ...COSTS_MEASURE_SQLS,
];

const VITAL_SIGNS_SQL: string = compactSql(
  `${ALL_MEASURE_SQLS.map((sql) => `SELECT * FROM (${sql})`).join(" UNION ALL ")} ORDER BY measure, at, "case", role, seat, value`,
);

export const vitalSigns: View<MeasureRow, NoViewArgs> = defineView({
  name: "vital-signs",
  summary: "Guild vital-sign measures across works, converges, arrives and costs",
  sql: VITAL_SIGNS_SQL,
  row: Schema.toStandardSchemaV1(MeasureRowSchema),
  columns: {
    family: "text",
    measure: "title",
    value: "count",
    at: "time",
    case: "case",
    project: "enum",
    repo: "enum",
    role: "role",
    seat: "id",
    keyKind: "enum",
    key: "text",
    model: "enum",
    account: "enum",
    runtime: "enum",
    specVersion: "id",
  },
  show: ["measure", "value", "case", "at"],
  match: ["family", "measure"],
  limit: 50,
  empty: "no vital-sign measures recorded yet",
  next: ["telar cases --all"],
  examples: [
    "telar query vital-signs",
    "telar query vital-signs --match arrives",
    "telar query vital-signs --match wait-by-role --fields family,measure,value,role,at",
  ],
});
