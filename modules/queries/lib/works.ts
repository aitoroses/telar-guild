import type { Query } from "telar/spec";
import {
  TRAIL_DIMENSION_CTES,
  seatAsOf,
  combineMeasureQueries,
  defineMeasureQuery,
  type MeasureRow,
} from "./catalog.ts";

export const firstPassRate: Query<MeasureRow> = defineMeasureQuery(
  "first-pass-rate",
  `WITH RECURSIVE ${TRAIL_DIMENSION_CTES},
  rounds AS (
    SELECT json_extract(o.payload, '$.parent') AS outcome_id, json_extract(o.payload, '$.data.round') AS round_id,
           MIN(o.seq) AS first_seq, COUNT(*) AS total,
           SUM(CASE WHEN json_extract(c.payload, '$.state') = 'ready' THEN 1 ELSE 0 END) AS ready_n,
           SUM(CASE WHEN json_extract(c.payload, '$.state') = 'reopen' THEN 1 ELSE 0 END) AS reopen_n,
           MAX(c.at_ms) AS at_ms, MAX(c.seq) AS close_seq
    FROM facts o LEFT JOIN facts c ON c.case_id = o.case_id AND c.kind = 'case-closed'
    WHERE o.kind = 'case-opened' AND json_extract(o.payload, '$.protocol') = 'reading'
      AND json_extract(o.payload, '$.data.head') IS NOT NULL
    GROUP BY outcome_id, round_id
  ),
  first_round AS (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY outcome_id ORDER BY first_seq ASC) AS rn FROM rounds
  )
  SELECT 'first-pass-rate' AS measure, CASE WHEN fr.reopen_n > 0 THEN 0.0 ELSE 1.0 END AS value,
         fr.at_ms AS at, fr.outcome_id AS "case", cd.project, cd.repo, s.role,
         json_extract(ans.payload, '$.seat_id') AS seat, s.key_kind AS keyKind, s.seat_key AS "key", s.model, s.account, s.runtime,
         lc.spec_version AS specVersion
  FROM first_round fr
  JOIN facts lc ON lc.seq = fr.close_seq
  LEFT JOIN case_dims cd ON cd.case_id = fr.outcome_id
  LEFT JOIN facts ans ON ans.id = fr.round_id AND ans.kind = 'answer-recorded'
  LEFT JOIN seats s ON ${seatAsOf("s", "json_extract(ans.payload, '$.seat_id')", "ans.seq")}
  WHERE fr.rn = 1 AND (fr.reopen_n > 0 OR fr.ready_n = fr.total)
  ORDER BY at, "case"`,
);

export const reopenRate: Query<MeasureRow> = defineMeasureQuery(
  "reopen-rate",
  `WITH RECURSIVE ${TRAIL_DIMENSION_CTES},
  exits AS (
    SELECT st.at_ms, st.case_id, st.spec_version, json_extract(st.payload, '$.to') AS next_state,
           (SELECT a.seq FROM facts a
            WHERE a.case_id = st.case_id AND a.kind = 'answer-recorded' AND a.seq <= st.seq
              AND json_extract(a.payload, '$.shape') = 'outcome-lead-answer'
              AND json_extract(a.payload, '$.payload._tag') =
                CASE WHEN json_extract(st.payload, '$.to') = 'building' THEN 'Reopen' ELSE 'Accept' END
            ORDER BY a.seq DESC LIMIT 1) AS ans_seq
    FROM facts st
    WHERE st.kind = 'step-taken' AND json_extract(st.payload, '$.from') = 'reading'
      AND json_extract(st.payload, '$.to') IN ('building', 'merging')
  )
  SELECT 'reopen-rate' AS measure, CASE WHEN e.next_state = 'building' THEN 1.0 ELSE 0.0 END AS value,
         e.at_ms AS at, e.case_id AS "case", cd.project, cd.repo, s.role,
         json_extract(a.payload, '$.seat_id') AS seat, s.key_kind AS keyKind, s.seat_key AS "key", s.model, s.account, s.runtime,
         e.spec_version AS specVersion
  FROM exits e
  LEFT JOIN case_dims cd ON cd.case_id = e.case_id
  LEFT JOIN facts a ON a.seq = e.ans_seq
  LEFT JOIN seats s ON ${seatAsOf("s", "json_extract(a.payload, '$.seat_id')", "a.seq")}
  ORDER BY at, "case"`,
);

export const estimateRatio: Query<MeasureRow> = defineMeasureQuery(
  "estimate-ratio",
  `WITH RECURSIVE ${TRAIL_DIMENSION_CTES},
  first_built AS (
    SELECT case_id, seq, at_ms, spec_version, seat_id, changed_lines, repo FROM (
      SELECT a.case_id, a.seq, a.at_ms, a.spec_version,
             json_extract(a.payload, '$.seat_id') AS seat_id,
             json_extract(a.payload, '$.payload.changedLines') AS changed_lines,
             json_extract(a.payload, '$.payload.repo') AS repo,
             ROW_NUMBER() OVER (PARTITION BY a.case_id ORDER BY a.seq ASC) AS rn
      FROM facts a
      WHERE a.kind = 'answer-recorded' AND json_extract(a.payload, '$.shape') = 'outcome-build-result'
        AND json_extract(a.payload, '$.payload.changedLines') IS NOT NULL
    ) WHERE rn = 1
  ),
  paired AS (
    SELECT fb.*, (SELECT d.seq FROM facts d
      WHERE d.case_id = fb.case_id AND d.kind = 'answer-recorded'
        AND json_extract(d.payload, '$.shape') = 'outcome-design' AND d.seq < fb.seq
      ORDER BY d.seq DESC LIMIT 1) AS design_seq
    FROM first_built fb
  )
  SELECT 'estimate-ratio' AS measure,
         CASE WHEN json_extract(d.payload, '$.payload.estimatedLines') > 0
           THEN 1.0 * p.changed_lines / json_extract(d.payload, '$.payload.estimatedLines') ELSE NULL END AS value,
         p.at_ms AS at, p.case_id AS "case", cd.project, COALESCE(p.repo, cd.repo) AS repo,
         s.role, p.seat_id AS seat, s.key_kind AS keyKind, s.seat_key AS "key", s.model, s.account, s.runtime, p.spec_version AS specVersion
  FROM paired p
  JOIN facts d ON d.seq = p.design_seq
  LEFT JOIN case_dims cd ON cd.case_id = p.case_id
  LEFT JOIN seats s ON ${seatAsOf("s", "p.seat_id", "p.seq")}
  ORDER BY at, "case"`,
);

export const escapedDefects: Query<MeasureRow> = defineMeasureQuery(
  "escaped-defects",
  `WITH RECURSIVE ${TRAIL_DIMENSION_CTES},
  starts AS (
    SELECT st.at_ms, st.spec_version,
           COALESCE(
             (SELECT json_extract(r.payload, '$.value') FROM facts r
              WHERE r.case_id = st.case_id AND r.kind = 'case-data-recorded'
                AND json_extract(r.payload, '$.field') = 'escapes' AND r.seq < st.seq
              ORDER BY r.seq DESC LIMIT 1),
             json_extract(o.payload, '$.data.escapes')
           ) AS escapes
    FROM facts st
    JOIN facts o ON o.case_id = st.case_id AND o.kind = 'case-opened'
    WHERE st.kind = 'step-taken' AND json_extract(st.payload, '$.step') = 'start'
      AND json_extract(o.payload, '$.protocol') = 'outcome'
  )
  SELECT 'escaped-defects' AS measure, 1.0 AS value, s.at_ms AS at, e.value AS "case", cd.project, cd.repo,
         NULL AS role, NULL AS seat, NULL AS keyKind, NULL AS "key", NULL AS model, NULL AS account, NULL AS runtime,
         s.spec_version AS specVersion
  FROM starts s
  JOIN json_each(s.escapes) e
  JOIN facts c ON c.case_id = e.value AND c.kind = 'case-closed' AND json_extract(c.payload, '$.state') = 'closed'
  LEFT JOIN case_dims cd ON cd.case_id = e.value
  ORDER BY at, "case"`,
);

export const worksMeasures: Query<MeasureRow> = combineMeasureQueries("vital-signs-works", [
  firstPassRate,
  reopenRate,
  estimateRatio,
  escapedDefects,
]);
