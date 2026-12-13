import { ACK_MEASURES_SELECT } from "./acks.ts";
import { compactSql, seatAsOf, withDimensions } from "./catalog.ts";

const ORDER_TO_SEEN = compactSql(`
WITH seen_steps AS (
  SELECT case_id, at_ms, spec_version FROM (
    SELECT st.case_id, st.at_ms, st.spec_version,
           ROW_NUMBER() OVER (PARTITION BY st.case_id ORDER BY st.seq ASC) AS rn
    FROM facts st WHERE st.kind = 'step-taken' AND json_extract(st.payload, '$.to') = 'seen'
  ) WHERE rn = 1
)
SELECT 'arrives' AS family, 'order-to-seen' AS measure, ss.at_ms - co.opened_at AS value, ss.at_ms AS at,
       co.case_id AS "case", cd.project, cd.repo,
       NULL AS role, NULL AS seat, NULL AS keyKind, NULL AS "key", NULL AS model, NULL AS account, NULL AS runtime,
       ss.spec_version AS specVersion
FROM case_own co
JOIN seen_steps ss ON ss.case_id = co.case_id
LEFT JOIN case_dims cd ON cd.case_id = co.case_id
WHERE co.protocol = 'outcome'
ORDER BY at, "case"
`);

const SEEN_SHARE = compactSql(`
WITH seen_outcomes AS (
  SELECT DISTINCT st.case_id FROM facts st
  WHERE st.kind = 'step-taken' AND json_extract(st.payload, '$.to') = 'seen'
)
SELECT 'arrives' AS family, 'seen-share' AS measure, CASE WHEN so.case_id IS NOT NULL THEN 1.0 ELSE 0.0 END AS value,
       c.at_ms AS at, co.case_id AS "case", cd.project, cd.repo,
       NULL AS role, NULL AS seat, NULL AS keyKind, NULL AS "key", NULL AS model, NULL AS account, NULL AS runtime,
       c.spec_version AS specVersion
FROM case_own co
JOIN facts c ON c.case_id = co.case_id AND +c.kind = 'case-closed' AND json_extract(c.payload, '$.state') = 'closed'
LEFT JOIN seen_outcomes so ON so.case_id = co.case_id
LEFT JOIN case_dims cd ON cd.case_id = co.case_id
WHERE co.protocol = 'outcome' AND COALESCE(co.seen_by, 'none') != 'none'
ORDER BY at, "case"
`);

const WAIT_BY_ROLE = compactSql(`
SELECT 'arrives' AS family, 'wait-by-role' AS measure,
       a.at_ms - COALESCE(
         (SELECT st.at_ms FROM facts st
          WHERE st.case_id = a.case_id AND +st.kind = 'step-taken' AND st.seq < a.seq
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
ORDER BY at, "case", role, seat
`);

const ACK_VITAL_SIGNS = compactSql(`
SELECT 'arrives' AS family, am.measure, am.valueMs AS value, am.atMs AS at, am."case",
       COALESCE(am.project, cd.project) AS project, COALESCE(am.repo, cd.repo) AS repo,
       am.role, am.seat, am.keyKind, am."key", am.model, am.account, am.runtime, am.specVersion
FROM (${ACK_MEASURES_SELECT}) am
LEFT JOIN case_dims cd ON cd.case_id = am."case"
ORDER BY am.atMs, am."case", am.seat, am.measure
`);

const USER_TOUCHES = compactSql(`
WITH touches AS (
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
SELECT 'arrives' AS family, 'user-touches' AS measure, COALESCE(tc.n, 0) AS value,
       COALESCE(lt.at_ms, cl.at_ms, co.opened_at) AS at, co.case_id AS "case", cd.project, cd.repo,
       'user' AS role, NULL AS seat, NULL AS keyKind, NULL AS "key", NULL AS model, NULL AS account, NULL AS runtime,
       COALESCE(lt.spec_version, cl.spec_version, co.opened_spec) AS specVersion
FROM case_own co
LEFT JOIN facts cl ON cl.case_id = co.case_id AND +cl.kind = 'case-closed'
LEFT JOIN counts tc ON tc.outcome_id = co.case_id
LEFT JOIN latest_touch lt ON lt.outcome_id = co.case_id
LEFT JOIN case_dims cd ON cd.case_id = co.case_id
WHERE co.protocol = 'outcome'
ORDER BY at, "case"
`);

export const ARRIVES_SELECTS: readonly string[] = [
  ORDER_TO_SEEN,
  SEEN_SHARE,
  WAIT_BY_ROLE,
  ACK_VITAL_SIGNS,
  USER_TOUCHES,
];

export const ORDER_TO_SEEN_SQL: string = withDimensions(ORDER_TO_SEEN);
export const SEEN_SHARE_SQL: string = withDimensions(SEEN_SHARE);
export const WAIT_BY_ROLE_SQL: string = withDimensions(WAIT_BY_ROLE);
export const ACK_VITAL_SIGNS_SQL: string = withDimensions(ACK_VITAL_SIGNS);
export const USER_TOUCHES_SQL: string = withDimensions(USER_TOUCHES);
export const ARRIVES_MEASURE_SQLS: readonly string[] = [
  ORDER_TO_SEEN_SQL,
  SEEN_SHARE_SQL,
  WAIT_BY_ROLE_SQL,
  ACK_VITAL_SIGNS_SQL,
  USER_TOUCHES_SQL,
];
