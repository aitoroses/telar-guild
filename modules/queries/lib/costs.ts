import type { Query } from "telar/spec";
import {
  TRAIL_DIMENSION_CTES,
  seatAsOf,
  combineMeasureQueries,
  defineMeasureQuery,
  type MeasureRow,
} from "./catalog.ts";

export const reviewRounds: Query<MeasureRow> = defineMeasureQuery(
  "review-rounds",
  `WITH RECURSIVE ${TRAIL_DIMENSION_CTES},
  rounds AS (
    SELECT json_extract(r.payload, '$.parent') AS outcome_id,
           json_extract(r.payload, '$.data.round') AS round_id,
           MAX(r.at_ms) AS at_ms, MAX(r.seq) AS max_seq
    FROM facts r
    WHERE r.kind = 'case-opened' AND json_extract(r.payload, '$.protocol') = 'reading'
    GROUP BY outcome_id, round_id
  ),
  by_outcome AS (
    SELECT rr.outcome_id, COUNT(*) AS rounds, MAX(rr.at_ms) AS at_ms, MAX(rr.max_seq) AS last_seq,
           COUNT(DISTINCT json_extract(ans.payload, '$.seat_id')) AS distinct_seats,
           MAX(json_extract(ans.payload, '$.seat_id')) AS only_seat, MAX(ans.seq) AS only_seq
    FROM rounds rr LEFT JOIN facts ans ON ans.id = rr.round_id AND ans.kind = 'answer-recorded'
    GROUP BY rr.outcome_id
  )
  SELECT 'review-rounds' AS measure, bo.rounds AS value, bo.at_ms AS at, bo.outcome_id AS "case",
         cd.project, cd.repo,
         CASE WHEN bo.distinct_seats = 1 THEN s.role ELSE NULL END AS role,
         CASE WHEN bo.distinct_seats = 1 THEN bo.only_seat ELSE NULL END AS seat,
         CASE WHEN bo.distinct_seats = 1 THEN s.model ELSE NULL END AS model,
         CASE WHEN bo.distinct_seats = 1 THEN s.account ELSE NULL END AS account,
         CASE WHEN bo.distinct_seats = 1 THEN s.runtime ELSE NULL END AS runtime,
         lf.spec_version AS specVersion
  FROM by_outcome bo
  JOIN facts lf ON lf.seq = bo.last_seq
  LEFT JOIN case_dims cd ON cd.case_id = bo.outcome_id
  LEFT JOIN seats s ON ${seatAsOf("s", "bo.only_seat", "bo.only_seq")}
  ORDER BY at, "case"`,
);

export const costsMeasures: Query<MeasureRow> = combineMeasureQueries("vital-signs-costs", [
  reviewRounds,
]);
