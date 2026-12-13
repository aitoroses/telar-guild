import { compactSql, seatAsOf, withDimensions } from "./catalog.ts";

const REVIEW_ROUNDS = compactSql(`
WITH rounds AS (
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
SELECT 'costs' AS family, 'review-rounds' AS measure, bo.rounds AS value, bo.at_ms AS at, bo.outcome_id AS "case",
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
ORDER BY at, "case"
`);

/**
 * Convert an ISO-8601 UTC/offset timestamp column to integer epoch milliseconds using only
 * deterministic SQLite functions allowed by telar's query-cache purity audit (no date/time
 * functions), mirroring SQLite's `date.c` (`parseHhMmSs` + `computeJD`) so every floating-point
 * operation happens in the same order as `CAST(ROUND((julianday(col) - 2440587.5) * 86400000) AS INTEGER)`.
 * Returns NULL for NULL or inputs SQLite's julianday() rejects.
 */
export const isoToEpochMsSql = (col: string): string => `(SELECT
  CASE
    WHEN s_ok
      AND m0 BETWEEN 1 AND 12 AND d BETWEEN 1 AND 31
      AND frac_sec IS NOT NULL AND tz_ms IS NOT NULL
      AND (
        (hh BETWEEN 0 AND 23 AND mm BETWEEN 0 AND 59 AND ss BETWEEN 0 AND 59)
        OR (hh = 24 AND mm = 0 AND ss = 0 AND frac_sec = 0.0)
      )
    THEN (
      era * 146097
      + yoe * 365 + yoe / 4 - yoe / 100
      + (153 * m + 2) / 5 + d - 1 - 719468
    ) * 86400000 + hh * 3600000 + mm * 60000
      + CAST((ss + frac_sec) * 1000.0 + 0.5 AS INTEGER) - tz_ms
  END
FROM (
  SELECT s_ok, m0, d, hh, mm, ss, m, era, y - era * 400 AS yoe, frac_sec, tz_ms
  FROM (
    SELECT s_ok, m0, d, hh, mm, ss, y, m,
           (CASE WHEN y >= 0 THEN y ELSE y - 399 END) / 400 AS era,
           CASE
             WHEN frac_part = '' THEN 0.0
             WHEN substr(frac_part, 1, 1) = '.' AND length(frac_part) >= 2
                  AND substr(frac_part, 2) NOT GLOB '*[^0-9]*'
             THEN (
               WITH RECURSIVE frac_acc AS (
                 SELECT 2 AS i, 0.0 AS m, 1.0 AS sc
                 UNION ALL
                 SELECT i + 1, m * 10.0 + CAST(substr(frac_part, i, 1) AS REAL), sc * 10.0
                 FROM frac_acc
                 WHERE i <= length(frac_part)
               )
               SELECT MIN(m / sc, 0.999) FROM frac_acc ORDER BY i DESC LIMIT 1
             )
           END AS frac_sec,
           CASE
             WHEN tz_part IN ('', 'Z', 'z') THEN 0
             WHEN tz_part GLOB '[+-][0-9][0-9]:[0-9][0-9]'
                  AND CAST(substr(tz_part, 2, 2) AS INTEGER) <= 14
                  AND CAST(substr(tz_part, 5, 2) AS INTEGER) <= 59
             THEN (CASE WHEN substr(tz_part, 1, 1) = '-' THEN -1 ELSE 1 END)
                  * (CAST(substr(tz_part, 2, 2) AS INTEGER) * 3600000
                     + CAST(substr(tz_part, 5, 2) AS INTEGER) * 60000)
           END AS tz_ms
    FROM (
      SELECT s_ok, m0, d, hh, mm, ss,
             y0 - CASE WHEN m0 <= 2 THEN 1 ELSE 0 END AS y,
             m0 + CASE WHEN m0 <= 2 THEN 9 ELSE -3 END AS m,
             CASE WHEN tz_pos > 0 THEN substr(tail, 1, tz_pos - 1) ELSE tail END AS frac_part,
             CASE WHEN tz_pos > 0 THEN substr(tail, tz_pos) ELSE '' END AS tz_part
      FROM (
        SELECT typeof(${col}) = 'text' AND length(${col}) >= 19
                 AND substr(${col}, 1, 19) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9][T ][0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AS s_ok,
               CAST(substr(${col}, 1, 4) AS INTEGER) AS y0,
               CAST(substr(${col}, 6, 2) AS INTEGER) AS m0,
               CAST(substr(${col}, 9, 2) AS INTEGER) AS d,
               CAST(substr(${col}, 12, 2) AS INTEGER) AS hh,
               CAST(substr(${col}, 15, 2) AS INTEGER) AS mm,
               CAST(substr(${col}, 18, 2) AS INTEGER) AS ss,
               substr(${col}, 20) AS tail,
               CASE
                 WHEN instr(substr(${col}, 20), 'Z') > 0 THEN instr(substr(${col}, 20), 'Z')
                 WHEN instr(substr(${col}, 20), 'z') > 0 THEN instr(substr(${col}, 20), 'z')
                 WHEN instr(substr(${col}, 20), '+') > 0 THEN instr(substr(${col}, 20), '+')
                 WHEN instr(substr(${col}, 20), '-') > 0 THEN instr(substr(${col}, 20), '-')
                 ELSE 0
               END AS tz_pos
      )
    )
  )
))`;

const WORK_ROWS_CTE = `
  work_rows AS (
    SELECT wk.*, s.role, s.key_kind, s.seat_key, s.model, s.account, s.runtime,
           CASE WHEN s.key_kind = 'case' THEN COALESCE(co.outcome_id, s.seat_key) END AS case_id
    FROM work wk
    LEFT JOIN seats s ON ${seatAsOf("s", "wk.seat_id", "wk.seq")}
    LEFT JOIN case_outcome co ON s.key_kind = 'case' AND co.case_id = s.seat_key
  )`;

const WORK_SPEND_CTES = `
  work AS MATERIALIZED (
    SELECT w.seq, w.at_ms, w.spec_version, json_extract(w.payload, '$.seat_id') AS seat_id,
           json_extract(w.payload, '$.work_id') AS work_id,
           COALESCE(
             json_extract(w.payload, '$.evidence.readings'),
             json_extract(w.payload, '$.readings')
           ) AS readings
    FROM facts w WHERE w.kind = 'work-recorded'
  ),
  ${WORK_ROWS_CTE}`;

const IDLE_WAKES_CTES = `
  work_raw AS (
    SELECT w.seq, w.at_ms, w.spec_version, json_extract(w.payload, '$.seat_id') AS seat_id,
           json_extract(w.payload, '$.work_id') AS work_id,
           json_extract(w.payload, '$.started_at') AS started_at,
           json_extract(w.payload, '$.ended_at') AS ended_at
    FROM facts w WHERE w.kind = 'work-recorded'
  ),
  work AS MATERIALIZED (
    SELECT wr.seq, wr.at_ms, wr.spec_version, wr.seat_id, wr.work_id,
           ${isoToEpochMsSql("wr.started_at")} AS started_ms,
           ${isoToEpochMsSql("wr.ended_at")} AS ended_ms
    FROM work_raw wr
  ),
  ${WORK_ROWS_CTE}`;

const WORK_DIMENSIONS = `wr.at_ms AS at, wr.case_id AS "case", cd.project, cd.repo, wr.role,
  wr.seat_id AS seat, wr.key_kind AS keyKind, wr.seat_key AS "key", wr.model, wr.account,
  wr.runtime, wr.spec_version AS specVersion`;

const WORK_SPEND = compactSql(`
WITH ${WORK_SPEND_CTES},
reading_measures(reading, measure) AS (
  VALUES ('usd', 'usd'), ('tokens.input', 'tokens-input'), ('tokens.output', 'tokens-output'),
         ('tokens.cacheRead', 'tokens-cache-read'), ('tokens.cacheWrite', 'tokens-cache-write')
)
SELECT 'costs' AS family, rm.measure, json_extract(wr.readings, '$."' || rm.reading || '"') AS value, ${WORK_DIMENSIONS}
FROM work_rows wr
CROSS JOIN reading_measures rm
LEFT JOIN case_dims cd ON cd.case_id = wr.case_id
WHERE json_extract(wr.readings, '$."' || rm.reading || '"') IS NOT NULL
ORDER BY at, "case", seat, measure
`);

const IDLE_WAKES = compactSql(`
WITH ${IDLE_WAKES_CTES},
activity AS MATERIALIZED (
  SELECT json_extract(payload, '$.seat_id') AS seat_id, at_ms
  FROM facts WHERE kind IN ('answer-recorded', 'message-read', 'message-acked')
)
SELECT 'costs' AS family, 'idle-wakes' AS measure, 1 AS value, ${WORK_DIMENSIONS}
FROM work_rows wr
LEFT JOIN case_dims cd ON cd.case_id = wr.case_id
WHERE COALESCE(wr.work_id, '') NOT LIKE '%:cost:%'
  AND NOT EXISTS (
    SELECT 1 FROM activity a
    WHERE a.seat_id = wr.seat_id
      AND a.at_ms BETWEEN wr.started_ms AND wr.ended_ms
  )
ORDER BY at, "case", seat
`);

const CI_DURATION = compactSql(`
WITH observed AS (
  SELECT c.at_ms, c.spec_version, COALESCE(co.outcome_id, c.case_id) AS case_id,
         json_extract(c.payload, '$.args.repo') AS repo,
         json_extract(c.payload, '$.evidence.durationMs') AS duration_ms
  FROM facts c LEFT JOIN case_outcome co ON co.case_id = c.case_id
  WHERE c.kind = 'check-observed' AND json_extract(c.payload, '$.check') = 'ci.green'
    AND json_extract(c.payload, '$.evidence.durationMs') IS NOT NULL
)
SELECT 'costs' AS family, 'ci-duration' AS measure, o.duration_ms AS value, o.at_ms AS at, o.case_id AS "case",
       cd.project, COALESCE(o.repo, cd.repo) AS repo,
       NULL AS role, NULL AS seat, NULL AS keyKind, NULL AS "key", NULL AS model, NULL AS account,
       NULL AS runtime, o.spec_version AS specVersion
FROM observed o
LEFT JOIN case_dims cd ON cd.case_id = o.case_id
ORDER BY at, "case"
`);

export const COSTS_SELECTS: readonly string[] = [
  WORK_SPEND,
  REVIEW_ROUNDS,
  IDLE_WAKES,
  CI_DURATION,
];

export const WORK_SPEND_SQL: string = withDimensions(WORK_SPEND);
export const REVIEW_ROUNDS_SQL: string = withDimensions(REVIEW_ROUNDS);
export const IDLE_WAKES_SQL: string = withDimensions(IDLE_WAKES);
export const CI_DURATION_SQL: string = withDimensions(CI_DURATION);
export const COSTS_MEASURE_SQLS: readonly string[] = [
  WORK_SPEND_SQL,
  REVIEW_ROUNDS_SQL,
  IDLE_WAKES_SQL,
  CI_DURATION_SQL,
];
