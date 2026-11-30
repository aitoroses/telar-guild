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

const reading = (readings: string, measure: string): string =>
  `json_extract(${readings}, '$."' || ${measure} || '"')`;

export const measuresRegressed: Query<MeasureRow> = defineMeasureQuery(
  "measures-regressed",
  `WITH RECURSIVE ${TRAIL_DIMENSION_CTES},
  health AS (
    SELECT h.seq, h.at_ms, h.spec_version, h.case_id,
           json_extract(h.payload, '$.args.repo') AS repo,
           json_extract(h.payload, '$.evidence.readings') AS readings,
           json_extract(h.payload, '$.ok') AS ok
    FROM facts h
    WHERE h.kind = 'check-observed' AND json_extract(h.payload, '$.check') = 'health.no-regression'
      AND json_extract(h.payload, '$.evidence.readings') IS NOT NULL
  ),
  latest AS (
    SELECT h.* FROM health h
    WHERE h.seq = (SELECT MAX(x.seq) FROM health x WHERE x.case_id = h.case_id AND x.repo = h.repo)
  ),
  shipped AS (
    SELECT h.* FROM health h
    WHERE h.ok = 1 AND h.seq = (SELECT MAX(x.seq) FROM health x
                                WHERE x.case_id = h.case_id AND x.repo = h.repo AND x.ok = 1)
  ),
  paired AS (
    SELECT a.*, (SELECT b.readings FROM shipped b
                 WHERE b.repo = a.repo AND b.case_id <> a.case_id AND b.seq < a.seq
                 ORDER BY b.seq DESC LIMIT 1) AS before
    FROM latest a
  )
  SELECT 'measures-regressed' AS measure,
         (SELECT COUNT(*) FROM json_each(co.opened_data, '$.measureBetter') mb
          WHERE json_extract(mb.value, '$.repo') = p.repo
            AND CASE json_extract(mb.value, '$.better')
              WHEN 'lower' THEN ${reading("p.readings", "json_extract(mb.value, '$.measure')")} > ${reading("p.before", "json_extract(mb.value, '$.measure')")}
              WHEN 'higher' THEN ${reading("p.readings", "json_extract(mb.value, '$.measure')")} < ${reading("p.before", "json_extract(mb.value, '$.measure')")}
            END) AS value,
         p.at_ms AS at, p.case_id AS "case", cd.project, p.repo,
         NULL AS role, NULL AS seat, NULL AS keyKind, NULL AS "key", NULL AS model, NULL AS account,
         NULL AS runtime, p.spec_version AS specVersion
  FROM paired p
  JOIN (SELECT o.case_id, json_extract(o.payload, '$.data') AS opened_data FROM facts o
        WHERE o.kind = 'case-opened' AND json_extract(o.payload, '$.protocol') = 'outcome') co
    ON co.case_id = p.case_id
  LEFT JOIN case_dims cd ON cd.case_id = p.case_id
  WHERE p.before IS NOT NULL
  ORDER BY at, "case"`,
);

export const convergesMeasures: Query<MeasureRow> = combineMeasureQueries("vital-signs-converges", [
  linesPruned,
  measuresRegressed,
]);
