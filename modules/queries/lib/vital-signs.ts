import * as Schema from "effect/Schema";
import { defineView, type NoViewArgs, type View } from "telar/spec";
import { ARRIVES_SELECTS } from "./arrives.ts";
import { MeasureRowSchema, TRAIL_DIMENSION_CTES, compactSql, type MeasureRow } from "./catalog.ts";
import { CONVERGES_SELECTS } from "./converges.ts";
import { COSTS_SELECTS } from "./costs.ts";
import { WORKS_SELECTS } from "./works.ts";

const ALL_SELECTS: readonly string[] = [
  ...WORKS_SELECTS,
  ...CONVERGES_SELECTS,
  ...ARRIVES_SELECTS,
  ...COSTS_SELECTS,
];

const VITAL_SIGNS_SQL: string = compactSql(
  `WITH RECURSIVE ${TRAIL_DIMENSION_CTES} ${ALL_SELECTS.map((sql) => `SELECT * FROM (${sql})`).join(" UNION ALL ")} ORDER BY measure, at, "case", role, seat, value`,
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
