import * as Schema from "effect/Schema";
import { defineView, type View, type ViewArg } from "telar/spec";
import { compactSql } from "./catalog.ts";

interface DeliveryReviewRow {
  readonly part: string;
  readonly attempts: number;
  readonly rounds: number;
  readonly rejected: number;
  readonly interrupted: number;
  readonly extraReopenUsed: string;
  readonly interruptedRound: string;
}

const row: Schema.Decoder<DeliveryReviewRow> = Schema.Struct({
  part: Schema.NonEmptyString,
  attempts: Schema.Int,
  rounds: Schema.Int,
  rejected: Schema.Int,
  interrupted: Schema.Int,
  extraReopenUsed: Schema.NonEmptyString,
  interruptedRound: Schema.NonEmptyString,
});

// Counts span replacements. A one-use grant or interruption belongs only to
// the requested outcome. Absence of a historical field is not proof of eligibility.
const sql = compactSql(`
WITH links AS MATERIALIZED (
  SELECT DISTINCT original.id AS part, successor.id AS attempt
  FROM cases parent
  CROSS JOIN json_each(parent.data, '$.partReplacements') pair
  CROSS JOIN cases original ON original.id = json_extract(pair.value, '$.part')
    AND original.parent = parent.id AND original.protocol = 'outcome'
  CROSS JOIN cases successor ON successor.id = json_extract(pair.value, '$.by')
    AND successor.protocol = 'outcome'
    AND json_extract(successor.data, '$.project') = json_extract(original.data, '$.project')
  WHERE parent.protocol = 'outcome'
),
roots AS (
  SELECT part FROM links WHERE attempt = :case
  UNION
  SELECT id FROM cases WHERE id = :case AND protocol = 'outcome'
    AND NOT EXISTS (SELECT 1 FROM links WHERE attempt = :case)
),
attempts AS (
  SELECT part, part AS attempt FROM roots
  UNION
  SELECT part, attempt FROM links JOIN roots USING (part)
),
rounds AS (
  SELECT a.part, a.attempt, json_extract(r.data, '$.round') AS round,
    MAX(r.state = 'reopen') AS rejected, MAX(r.state = 'interrupted') AS interrupted
  FROM attempts a LEFT JOIN cases r ON r.parent = a.attempt AND r.protocol = 'reading'
  GROUP BY a.part, a.attempt, json_extract(r.data, '$.round')
)
SELECT part, COUNT(DISTINCT attempt) AS attempts, COUNT(round) AS rounds,
       COALESCE(SUM(rejected), 0) AS rejected, COALESCE(SUM(interrupted), 0) AS interrupted,
       COALESCE(json_extract(current.data, '$.extraReopenUsed'), 'unknown') AS extraReopenUsed,
       COALESCE(json_extract(current.data, '$.interruptedRound'), 'unknown') AS interruptedRound
FROM rounds CROSS JOIN cases current ON current.id = :case GROUP BY part ORDER BY part
`);

export const deliveryReviews: View<DeliveryReviewRow, { readonly case: ViewArg<string> }> =
  defineView({
    name: "delivery-reviews",
    summary: "Review rounds across a part and its recorded replacement outcomes",
    args: {
      case: {
        schema: Schema.toStandardSchemaV1(Schema.NonEmptyString),
        completes: "case",
        description: "original or replacement outcome id",
      },
    },
    sql,
    row: Schema.toStandardSchemaV1(row),
    columns: {
      part: "id",
      attempts: "count",
      rounds: "count",
      rejected: "count",
      interrupted: "count",
      extraReopenUsed: "text",
      interruptedRound: "text",
    },
    show: ["part", "attempts", "rounds", "rejected"],
    empty: "no visible outcome for this case",
    examples: ["telar query delivery-reviews c-000001"],
  });
