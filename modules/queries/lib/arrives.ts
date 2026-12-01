import type { Query } from "telar/spec";
import { ackMeasures } from "./acks.ts";
import {
  TRAIL_DIMENSION_CTES,
  seatAsOf,
  combineMeasureQueries,
  defineMeasureQuery,
  type MeasureRow,
} from "./catalog.ts";

export const orderToSeen: Query<MeasureRow> = defineMeasureQuery(
  "order-to-seen",
  `WITH RECURSIVE ${TRAIL_DIMENSION_CTES},
  seen_steps AS (
    SELECT case_id, at_ms, spec_version FROM (
      SELECT st.case_id, st.at_ms, st.spec_version,
             ROW_NUMBER() OVER (PARTITION BY st.case_id ORDER BY st.seq ASC) AS rn
      FROM facts st WHERE st.kind = 'step-taken' AND json_extract(st.payload, '$.to') = 'seen'
    ) WHERE rn = 1
  )
  SELECT 'order-to-seen' AS measure, ss.at_ms - co.opened_at AS value, ss.at_ms AS at,
         co.case_id AS "case", cd.project, cd.repo,
         NULL AS role, NULL AS seat, NULL AS keyKind, NULL AS "key", NULL AS model, NULL AS account, NULL AS runtime,
         ss.spec_version AS specVersion
  FROM case_own co
  JOIN seen_steps ss ON ss.case_id = co.case_id
  LEFT JOIN case_dims cd ON cd.case_id = co.case_id
  WHERE co.protocol = 'outcome'
  ORDER BY at, "case"`,
);

export const seenShare: Query<MeasureRow> = defineMeasureQuery(
  "seen-share",
  `WITH RECURSIVE ${TRAIL_DIMENSION_CTES},
  seen_outcomes AS (
    SELECT DISTINCT st.case_id FROM facts st
    WHERE st.kind = 'step-taken' AND json_extract(st.payload, '$.to') = 'seen'
  )
  SELECT 'seen-share' AS measure, CASE WHEN so.case_id IS NOT NULL THEN 1.0 ELSE 0.0 END AS value,
         c.at_ms AS at, co.case_id AS "case", cd.project, cd.repo,
         NULL AS role, NULL AS seat, NULL AS keyKind, NULL AS "key", NULL AS model, NULL AS account, NULL AS runtime,
         c.spec_version AS specVersion
  FROM case_own co
  JOIN facts c ON c.case_id = co.case_id AND c.kind = 'case-closed' AND json_extract(c.payload, '$.state') = 'closed'
  LEFT JOIN seen_outcomes so ON so.case_id = co.case_id
  LEFT JOIN case_dims cd ON cd.case_id = co.case_id
  WHERE co.protocol = 'outcome' AND COALESCE(co.seen_by, 'none') != 'none'
  ORDER BY at, "case"`,
);

export const waitByRole: Query<MeasureRow> = defineMeasureQuery(
  "wait-by-role",
  `WITH RECURSIVE ${TRAIL_DIMENSION_CTES}
  SELECT 'wait-by-role' AS measure,
         a.at_ms - COALESCE(
           (SELECT st.at_ms FROM facts st
            WHERE st.case_id = a.case_id AND st.kind = 'step-taken' AND st.seq < a.seq
            ORDER BY st.seq DESC LIMIT 1),
           co.opened_at
         ) AS value,
         a.at_ms AS at, a.case_id AS "case", cd.project, cd.repo,
         json_extract(a.payload, '$.role') AS role, json_extract(a.payload, '$.seat_id') AS seat, s.key_kind AS keyKind, s.seat_key AS "key", 
         s.model, s.account, s.runtime, a.spec_version AS specVersion
  FROM facts a
  JOIN case_own co ON co.case_id = a.case_id
  LEFT JOIN case_dims cd ON cd.case_id = a.case_id
  LEFT JOIN seats s ON ${seatAsOf("s", "json_extract(a.payload, '$.seat_id')", "a.seq")}
  WHERE a.kind = 'answer-recorded' AND json_extract(a.payload, '$.shape') != 'ack'
  ORDER BY at, "case", role, seat`,
);

export const ackVitalSigns: Query<MeasureRow> = defineMeasureQuery(
  "ack-vital-signs",
  `WITH RECURSIVE ${TRAIL_DIMENSION_CTES}
  SELECT am.measure, am.valueMs AS value, am.atMs AS at, am."case",
         COALESCE(am.project, cd.project) AS project, COALESCE(am.repo, cd.repo) AS repo,
         am.role, am.seat, am.keyKind, am."key", am.model, am.account, am.runtime, am.specVersion
  FROM (${ackMeasures.sql}) am
  LEFT JOIN case_dims cd ON cd.case_id = am."case"
  ORDER BY am.atMs, am."case", am.seat, am.measure`,
);

export const userTouches: Query<MeasureRow> = defineMeasureQuery(
  "user-touches",
  `WITH RECURSIVE ${TRAIL_DIMENSION_CTES},
  touches AS (
    SELECT co.outcome_id, f.seq, f.at_ms, f.spec_version
    FROM facts f JOIN case_outcome co ON co.case_id = f.case_id
    WHERE (f.kind = 'answer-recorded' AND json_extract(f.payload, '$.role') = 'user')
       OR (f.kind = 'message-recorded' AND json_extract(f.payload, '$.from_role') = 'user')
       OR (f.kind = 'message-acked' AND json_extract(f.payload, '$.role') = 'user')
  ),
  latest_touch AS (
    SELECT outcome_id, at_ms, spec_version FROM (
      SELECT outcome_id, at_ms, spec_version, ROW_NUMBER() OVER (PARTITION BY outcome_id ORDER BY seq DESC) AS rn
      FROM touches
    ) WHERE rn = 1
  ),
  counts AS (SELECT outcome_id, COUNT(*) AS n FROM touches GROUP BY outcome_id)
  SELECT 'user-touches' AS measure, COALESCE(tc.n, 0) AS value,
         COALESCE(lt.at_ms, cl.at_ms, co.opened_at) AS at, co.case_id AS "case", cd.project, cd.repo,
         'user' AS role, NULL AS seat, NULL AS keyKind, NULL AS "key", NULL AS model, NULL AS account, NULL AS runtime,
         COALESCE(lt.spec_version, cl.spec_version, co.opened_spec) AS specVersion
  FROM case_own co
  LEFT JOIN facts cl ON cl.case_id = co.case_id AND cl.kind = 'case-closed'
  LEFT JOIN counts tc ON tc.outcome_id = co.case_id
  LEFT JOIN latest_touch lt ON lt.outcome_id = co.case_id
  LEFT JOIN case_dims cd ON cd.case_id = co.case_id
  WHERE co.protocol = 'outcome'
  ORDER BY at, "case"`,
);

export const arrivesMeasures: Query<MeasureRow> = combineMeasureQueries("vital-signs-arrives", [
  orderToSeen,
  seenShare,
  waitByRole,
  ackVitalSigns,
  userTouches,
]);
