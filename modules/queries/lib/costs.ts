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
         CASE WHEN bo.distinct_seats = 1 THEN s.key_kind ELSE NULL END AS keyKind,
         CASE WHEN bo.distinct_seats = 1 THEN s.seat_key ELSE NULL END AS "key",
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

const isoMs = (path: string): string =>
  `CAST(ROUND((julianday(json_extract(w.payload, '${path}')) - 2440587.5) * 86400000) AS INTEGER)`;

const WORK_CTES = `
  work AS (
    SELECT w.seq, w.at_ms, w.spec_version, json_extract(w.payload, '$.seat_id') AS seat_id,
           json_extract(w.payload, '$.work_id') AS work_id,
           COALESCE(
             json_extract(w.payload, '$.evidence.readings'),
             json_extract(w.payload, '$.readings')
           ) AS readings,
           ${isoMs("$.started_at")} AS started_ms, ${isoMs("$.ended_at")} AS ended_ms
    FROM facts w WHERE w.kind = 'work-recorded'
  ),
  work_rows AS (
    SELECT wk.*, s.role, s.key_kind, s.seat_key, s.model, s.account, s.runtime,
           CASE WHEN s.key_kind = 'case' THEN COALESCE(co.outcome_id, s.seat_key) END AS case_id
    FROM work wk
    LEFT JOIN seats s ON ${seatAsOf("s", "wk.seat_id", "wk.seq")}
    LEFT JOIN case_outcome co ON s.key_kind = 'case' AND co.case_id = s.seat_key
  )`;

const WORK_DIMENSIONS = `wr.at_ms AS at, wr.case_id AS "case", cd.project, cd.repo, wr.role,
  wr.seat_id AS seat, wr.key_kind AS keyKind, wr.seat_key AS "key", wr.model, wr.account,
  wr.runtime, wr.spec_version AS specVersion`;

export const workReadings: Query<MeasureRow> = defineMeasureQuery(
  "work-readings",
  `WITH RECURSIVE ${TRAIL_DIMENSION_CTES}, ${WORK_CTES},
  reading_measures(reading, measure) AS (
    VALUES ('usd', 'usd'), ('tokens.input', 'tokens-input'), ('tokens.output', 'tokens-output'),
           ('tokens.cacheRead', 'tokens-cache-read'), ('tokens.cacheWrite', 'tokens-cache-write')
  )
  SELECT rm.measure, json_extract(wr.readings, '$."' || rm.reading || '"') AS value, ${WORK_DIMENSIONS}
  FROM work_rows wr
  CROSS JOIN reading_measures rm
  LEFT JOIN case_dims cd ON cd.case_id = wr.case_id
  WHERE json_extract(wr.readings, '$."' || rm.reading || '"') IS NOT NULL
  ORDER BY at, "case", seat, measure`,
);

export const idleWakes: Query<MeasureRow> = defineMeasureQuery(
  "idle-wakes",
  `WITH RECURSIVE ${TRAIL_DIMENSION_CTES}, ${WORK_CTES}
  SELECT 'idle-wakes' AS measure, 1 AS value, ${WORK_DIMENSIONS}
  FROM work_rows wr
  LEFT JOIN case_dims cd ON cd.case_id = wr.case_id
  WHERE COALESCE(wr.work_id, '') NOT LIKE '%:cost:%'
    AND NOT EXISTS (
      SELECT 1 FROM facts a
      WHERE a.kind IN ('answer-recorded', 'message-read', 'message-acked')
        AND json_extract(a.payload, '$.seat_id') = wr.seat_id
        AND a.at_ms BETWEEN wr.started_ms AND wr.ended_ms
    )
  ORDER BY at, "case", seat`,
);

export const ciDuration: Query<MeasureRow> = defineMeasureQuery(
  "ci-duration",
  `WITH RECURSIVE ${TRAIL_DIMENSION_CTES},
  observed AS (
    SELECT c.at_ms, c.spec_version, COALESCE(co.outcome_id, c.case_id) AS case_id,
           json_extract(c.payload, '$.args.repo') AS repo,
           json_extract(c.payload, '$.evidence.durationMs') AS duration_ms
    FROM facts c LEFT JOIN case_outcome co ON co.case_id = c.case_id
    WHERE c.kind = 'check-observed' AND json_extract(c.payload, '$.check') = 'ci.green'
      AND json_extract(c.payload, '$.evidence.durationMs') IS NOT NULL
  )
  SELECT 'ci-duration' AS measure, o.duration_ms AS value, o.at_ms AS at, o.case_id AS "case",
         cd.project, COALESCE(o.repo, cd.repo) AS repo,
         NULL AS role, NULL AS seat, NULL AS keyKind, NULL AS "key", NULL AS model, NULL AS account,
         NULL AS runtime, o.spec_version AS specVersion
  FROM observed o
  LEFT JOIN case_dims cd ON cd.case_id = o.case_id
  ORDER BY at, "case"`,
);

export const costsMeasures: Query<MeasureRow> = combineMeasureQueries("vital-signs-costs", [
  workReadings,
  reviewRounds,
  idleWakes,
  ciDuration,
]);
