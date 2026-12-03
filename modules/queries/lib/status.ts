import * as Schema from "effect/Schema";
import { defineQuery, type Query } from "telar/spec";
import { SEATS_CTE, compactSql, seatAsOf } from "./catalog.ts";

const NE = Schema.NonEmptyString;

export const DailyStatusSectionSchema: Schema.Literals<
  readonly ["needs-user", "open-outcome", "spend-by-project"]
> = Schema.Literals(["needs-user", "open-outcome", "spend-by-project"]);
export type DailyStatusSection = typeof DailyStatusSectionSchema.Type;

export const DailyStatusRowSchema: Schema.Struct<{
  readonly section: typeof DailyStatusSectionSchema;
  readonly case: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly protocol: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly project: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly state: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly title: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly at: Schema.NullOr<typeof Schema.Int>;
  readonly usd: Schema.NullOr<typeof Schema.Finite>;
  readonly todayUsd: Schema.NullOr<typeof Schema.Finite>;
}> = Schema.Struct({
  section: DailyStatusSectionSchema,
  case: Schema.NullOr(NE),
  protocol: Schema.NullOr(NE),
  project: Schema.NullOr(NE),
  state: Schema.NullOr(NE),
  title: Schema.NullOr(NE),
  at: Schema.NullOr(Schema.Int),
  usd: Schema.NullOr(Schema.Finite),
  todayUsd: Schema.NullOr(Schema.Finite),
});
export type DailyStatusRow = typeof DailyStatusRowSchema.Type;

export const DAILY_STATUS_SQL: string = compactSql(`
  WITH RECURSIVE
    ${SEATS_CTE},
    case_own AS (
      SELECT o.case_id,
             o.at_ms AS opened_at,
             json_extract(o.payload, '$.protocol') AS protocol,
             json_extract(o.payload, '$.parent') AS parent_id,
             COALESCE(
               NULLIF(json_extract(o.payload, '$.data.project'), ''),
               NULLIF(json_extract(o.payload, '$.scope'), '')
             ) AS project,
             COALESCE(
               (SELECT NULLIF(json_extract(r.payload, '$.value'), '')
                FROM facts r
                WHERE r.case_id = o.case_id
                  AND r.kind = 'case-data-recorded'
                  AND json_extract(r.payload, '$.field') = 'title'
                ORDER BY r.seq DESC LIMIT 1),
               NULLIF(json_extract(o.payload, '$.data.title'), '')
             ) AS title
      FROM facts o
      WHERE o.kind = 'case-opened'
    ),
    case_lineage(case_id, ancestor_id, depth, project) AS (
      SELECT case_id, parent_id, 0, project FROM case_own
      UNION ALL
      SELECT cl.case_id, p.parent_id, cl.depth + 1, COALESCE(cl.project, p.project)
      FROM case_lineage cl
      JOIN case_own p ON p.case_id = cl.ancestor_id
      WHERE cl.depth < 16
    ),
    case_project AS (
      SELECT case_id, project
      FROM (
        SELECT case_id, project,
               ROW_NUMBER() OVER (PARTITION BY case_id ORDER BY depth DESC) AS rn
        FROM case_lineage
      )
      WHERE rn = 1
    ),
    outcome_subtree(case_id, outcome_id, depth) AS (
      SELECT case_id, case_id, 0 FROM case_own WHERE protocol = 'outcome'
      UNION ALL
      SELECT c.case_id, os.outcome_id, os.depth + 1
      FROM case_own c
      JOIN outcome_subtree os ON c.parent_id = os.case_id
      WHERE os.depth < 16
    ),
    outcome_descendants AS (
      SELECT DISTINCT outcome_id, case_id FROM outcome_subtree
    ),
    open_cases AS (
      SELECT co.case_id,
             co.protocol,
             cp.project,
             co.title,
             COALESCE(
               (SELECT json_extract(st.payload, '$.to')
                FROM facts st
                WHERE st.case_id = co.case_id AND st.kind = 'step-taken'
                ORDER BY st.seq DESC LIMIT 1),
               CASE co.protocol WHEN 'outcome' THEN 'ordered' ELSE 'open' END
             ) AS state,
             COALESCE(
               (SELECT st.at_ms
                FROM facts st
                WHERE st.case_id = co.case_id AND st.kind = 'step-taken'
                ORDER BY st.seq DESC LIMIT 1),
               co.opened_at
             ) AS state_at
      FROM case_own co
      LEFT JOIN case_project cp ON cp.case_id = co.case_id
      WHERE NOT EXISTS (
        SELECT 1 FROM facts cl
        WHERE cl.case_id = co.case_id AND cl.kind IN ('case-closed', 'case-cancelled')
      )
    ),
    utc_day AS (
      SELECT CAST(strftime('%s', 'now', 'start of day') AS INTEGER) * 1000 AS start_ms,
             CAST(strftime('%s', 'now', 'start of day', '+1 day') AS INTEGER) * 1000 AS end_ms
    ),
    work_usd AS (
      SELECT w.seq,
             w.at_ms,
             COALESCE(
               CAST(
                 ROUND((julianday(json_extract(w.payload, '$.ended_at')) - 2440587.5) * 86400000)
                 AS INTEGER
               ),
               w.at_ms
             ) AS work_at_ms,
             json_extract(w.payload, '$.seat_id') AS seat_id,
             CAST(
               COALESCE(
                 json_extract(w.payload, '$.evidence.readings.usd'),
                 json_extract(w.payload, '$.readings.usd')
               ) AS REAL
             ) AS usd
      FROM facts w
      WHERE w.kind = 'work-recorded'
        AND typeof(
          COALESCE(
            json_extract(w.payload, '$.evidence.readings.usd'),
            json_extract(w.payload, '$.readings.usd')
          )
        ) IN ('integer', 'real')
    ),
    work_attributed AS (
      SELECT wu.at_ms,
             wu.work_at_ms,
             wu.usd,
             CASE WHEN s.key_kind = 'case' THEN s.seat_key ELSE NULL END AS case_id,
             CASE
               WHEN s.key_kind = 'field' AND s.seat_key LIKE 'project=%'
                 THEN NULLIF(SUBSTR(s.seat_key, 9), '')
               WHEN s.key_kind = 'field' AND s.seat_key LIKE 'scope=%'
                 THEN NULLIF(SUBSTR(s.seat_key, 7), '')
               WHEN s.key_kind = 'case' THEN cp.project
               ELSE NULL
             END AS project
      FROM work_usd wu
      LEFT JOIN seats s ON ${seatAsOf("s", "wu.seat_id", "wu.seq")}
      LEFT JOIN case_project cp ON s.key_kind = 'case' AND cp.case_id = s.seat_key
    ),
    outcome_usd AS (
      SELECT od.outcome_id, ROUND(SUM(wa.usd), 10) AS usd
      FROM outcome_descendants od
      JOIN work_attributed wa ON wa.case_id = od.case_id
      GROUP BY od.outcome_id
    ),
    project_usd AS (
      SELECT wa.project,
             MAX(wa.at_ms) AS at_ms,
             ROUND(SUM(wa.usd), 10) AS usd,
             ROUND(
               SUM(
                 CASE
                   WHEN wa.work_at_ms >= utc_day.start_ms AND wa.work_at_ms < utc_day.end_ms
                     THEN wa.usd
                   ELSE 0.0
                 END
               ),
               10
             ) AS todayUsd
      FROM work_attributed wa
      CROSS JOIN utc_day
      GROUP BY wa.project
    )
  SELECT section, "case", protocol, project, state, title, at, usd, todayUsd
  FROM (
    SELECT 1 AS ord,
           'needs-user' AS section,
           oc.case_id AS "case",
           oc.protocol,
           oc.project,
           oc.state,
           oc.title,
           oc.state_at AS at,
           NULL AS usd,
           NULL AS todayUsd
    FROM open_cases oc
    WHERE (oc.protocol IN ('conversation', 'escalation') AND oc.state = 'waiting-on-you')
       OR (oc.protocol = 'outcome' AND oc.state = 'escalated')
    UNION ALL
    SELECT 2 AS ord,
           'open-outcome' AS section,
           oc.case_id AS "case",
           oc.protocol,
           oc.project,
           oc.state,
           oc.title,
           oc.state_at AS at,
           ROUND(COALESCE(ou.usd, 0.0), 10) AS usd,
           NULL AS todayUsd
    FROM open_cases oc
    LEFT JOIN outcome_usd ou ON ou.outcome_id = oc.case_id
    WHERE oc.protocol = 'outcome'
    UNION ALL
    SELECT 3 AS ord,
           'spend-by-project' AS section,
           NULL AS "case",
           NULL AS protocol,
           pu.project,
           NULL AS state,
           NULL AS title,
           pu.at_ms AS at,
           pu.usd,
           pu.todayUsd
    FROM project_usd pu
  )
  ORDER BY ord, COALESCE(at, 0) DESC, COALESCE("case", ''), COALESCE(project, '')
`);

export const dailyStatusQuery: Query<DailyStatusRow> = defineQuery({
  name: "daily-status",
  row: Schema.toStandardSchemaV1(DailyStatusRowSchema),
  sql: DAILY_STATUS_SQL,
});
