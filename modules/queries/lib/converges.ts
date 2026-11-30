import type { Query } from "telar/spec";
import {
  TRAIL_DIMENSION_CTES,
  seatAsOf,
  combineMeasureQueries,
  defineMeasureQuery,
  type MeasureRow,
} from "./catalog.ts";

export const linesPruned: Query<MeasureRow> = defineMeasureQuery(
  "lines-pruned",
  `WITH RECURSIVE ${TRAIL_DIMENSION_CTES},
  latest_result AS (
    SELECT case_id, seq, at_ms, spec_version, seat_id, removed_lines, repo FROM (
      SELECT a.case_id, a.seq, a.at_ms, a.spec_version,
             json_extract(a.payload, '$.seat_id') AS seat_id,
             json_extract(a.payload, '$.payload.removedLines') AS removed_lines,
             json_extract(a.payload, '$.payload.repo') AS repo,
             ROW_NUMBER() OVER (PARTITION BY a.case_id ORDER BY a.seq DESC) AS rn
      FROM facts a
      WHERE a.kind = 'answer-recorded' AND json_extract(a.payload, '$.shape') = 'outcome-build-result'
    ) WHERE rn = 1 AND removed_lines IS NOT NULL
  )
  SELECT 'lines-pruned' AS measure, lr.removed_lines AS value, lr.at_ms AS at, lr.case_id AS "case",
         cd.project, COALESCE(lr.repo, cd.repo) AS repo, s.role, lr.seat_id AS seat, s.key_kind AS keyKind, s.seat_key AS "key", 
         s.model, s.account, s.runtime, lr.spec_version AS specVersion
  FROM latest_result lr
  LEFT JOIN case_dims cd ON cd.case_id = lr.case_id
  LEFT JOIN seats s ON ${seatAsOf("s", "lr.seat_id", "lr.seq")}
  ORDER BY at, "case"`,
);

export const convergesMeasures: Query<MeasureRow> = combineMeasureQueries("vital-signs-converges", [
  linesPruned,
]);
