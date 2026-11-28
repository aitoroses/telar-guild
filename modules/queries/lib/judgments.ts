import * as Schema from "effect/Schema";
import { defineQuery, type TrailQuery } from "./query.ts";

const Count = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));

export const JudgmentAccuracyRowSchema: Schema.Struct<{
  readonly question: Schema.NonEmptyString;
  readonly questionVersion: Schema.NonEmptyString;
  readonly rung: Schema.Int;
  readonly labelled: Schema.Int;
  readonly correct: Schema.Int;
  readonly unlabelled: Schema.Int;
  readonly accuracy: Schema.NullOr<Schema.Finite>;
}> = Schema.Struct({
  question: Schema.NonEmptyString,
  questionVersion: Schema.NonEmptyString,
  rung: Count,
  labelled: Count,
  correct: Count,
  unlabelled: Count,
  accuracy: Schema.NullOr(Schema.Finite),
});
export type JudgmentAccuracyRow = typeof JudgmentAccuracyRowSchema.Type;

const SQL = `
WITH answers AS (
  SELECT f.case_id AS judgment,
         json_extract(f.payload, '$.value.question') AS question,
         json_extract(f.payload, '$.value.questionVersion') AS questionVersion,
         json_extract(f.payload, '$.value.rung') AS rung,
         json_extract(f.payload, '$.value.option') AS option,
         json_extract(f.payload, '$.value.probability') AS probability
  FROM facts f
  WHERE f.kind = 'case-data-recorded'
    AND json_extract(f.payload, '$.field') = 'answers'
    AND json_extract(f.payload, '$.mode') = 'append'
    AND json_extract(f.payload, '$.value.probability') IS NOT NULL
),
predictions AS (
  SELECT a.* FROM answers a
  WHERE a.probability >= (
    SELECT json_extract(c.payload, '$.args.params.thresholds[' || a.rung || ']')
    FROM facts c
    WHERE c.kind = 'check-observed' AND c.case_id = a.judgment
      AND json_extract(c.payload, '$.check') = a.question || '.policy'
    LIMIT 1
  )
),
overrides AS (
  SELECT json_extract(o.payload, '$.data.judgment') AS judgment,
         json_extract(o.payload, '$.protocol') AS protocol,
         closed.seq AS closedSeq,
         (SELECT json_extract(d.payload, '$.value') FROM facts d
          WHERE d.case_id = o.case_id AND d.kind = 'case-data-recorded'
            AND json_extract(d.payload, '$.field') = 'option'
          ORDER BY d.seq DESC LIMIT 1) AS truth
  FROM facts o
  JOIN facts closed ON closed.case_id = o.case_id AND closed.kind = 'case-closed'
  WHERE o.kind = 'case-opened' AND json_extract(o.payload, '$.data.judgment') IS NOT NULL
),
latest AS (
  SELECT o.judgment, o.protocol, o.truth FROM overrides o
  WHERE o.closedSeq = (
    SELECT MAX(x.closedSeq) FROM overrides x
    WHERE x.judgment = o.judgment AND x.protocol = o.protocol
  )
),
labelled AS (
  SELECT p.question, p.questionVersion, p.rung, p.option, l.truth
  FROM predictions p
  LEFT JOIN latest l ON l.judgment = p.judgment AND l.protocol = p.question || '-override'
)
SELECT question, questionVersion, rung,
       SUM(truth IS NOT NULL) AS labelled,
       SUM(truth IS NOT NULL AND truth = option) AS correct,
       SUM(truth IS NULL) AS unlabelled,
       CASE WHEN SUM(truth IS NOT NULL) = 0 THEN NULL
            ELSE 1.0 * SUM(truth IS NOT NULL AND truth = option) / SUM(truth IS NOT NULL) END
         AS accuracy
FROM labelled
GROUP BY question, questionVersion, rung
ORDER BY question, questionVersion, rung
`;

export const judgmentAccuracy: TrailQuery<JudgmentAccuracyRow> = defineQuery({
  name: "judgment-accuracy",
  version: 1,
  row: JudgmentAccuracyRowSchema,
  sql: SQL,
});
