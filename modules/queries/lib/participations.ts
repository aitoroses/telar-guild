import * as Schema from "effect/Schema";
import { defineView, type NoViewArgs, type View } from "telar/spec";
import { TRAIL_DIMENSION_CTES, compactSql } from "./catalog.ts";
import { attributedWork } from "./contexts.ts";
import { isoToEpochMsSql } from "./costs.ts";

interface Participation {
  readonly case: string;
  readonly project: string;
  readonly role: string;
  readonly seat: string;
  readonly outcome: string;
  readonly fact: string;
  readonly signal: string;
  readonly answer: {
    readonly _tag: "OpenParticipationRetro";
    readonly project: string;
    readonly targetOutcome: string;
    readonly targetWork: string;
  };
}
const text = Schema.NonEmptyString;
const row = Schema.Struct({
  case: text,
  project: text,
  role: text,
  seat: text,
  outcome: text,
  fact: text,
  signal: text,
  answer: Schema.fromJsonString(
    Schema.Struct({
      _tag: Schema.Literal("OpenParticipationRetro"),
      project: text,
      targetOutcome: text,
      targetWork: text,
    }),
  ),
});

// Keep this separate from status and the inexpensive calendar query. A shared
// turn can serve several cases. Only attribute actions in the same outcome.
const sql = compactSql(`
WITH RECURSIVE policies AS MATERIALIZED (
  SELECT a.id AS area, f.seq AS start, json_extract(p.value,'$.project') AS project,
         json_extract(p.value,'$.participation') AS policy
  FROM cases a JOIN facts f ON f.case_id=a.id AND f.kind='case-opened',
       json_each(a.data,'$.improvementSchedules') p
  WHERE a.protocol='area' AND a.phase='open' AND a.state='open'
    AND json_extract(p.value,'$.participation') IN ('all','friction')
), runs AS MATERIALIZED (
  SELECT json_extract(data,'$.project') AS project, json_extract(data,'$.targetWork') AS work,
         json_extract(data,'$.targetOutcome') AS outcome, phase
  FROM cases WHERE protocol='retro'
), ${TRAIL_DIMENSION_CTES}, ${attributedWork}
eligible AS MATERIALIZED (
  SELECT p.area,p.project,p.policy,w.outcome_id,w.id,w.seq,w.seat,w.role,w.result,
         ${isoToEpochMsSql("w.started")} AS since_ms, ${isoToEpochMsSql("w.ended")} AS until_ms
  FROM policies p JOIN case_dims d ON d.project=p.project
  JOIN attributed w ON w.outcome_id=d.case_id AND w.seq>p.start
  WHERE w.role IS NOT NULL AND w.role NOT IN ('retro','gardener','user')
    AND COALESCE(w.work_id,'') NOT LIKE '%:cost:%'
    AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.project=p.project AND r.phase IN ('open','final-pending-effects'))
    AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.project=p.project AND r.work=w.id AND r.outcome=w.outcome_id)
),
actions AS MATERIALIZED (
  SELECT co.outcome_id, f.at_ms, f.seq,
         COALESCE(json_extract(f.payload,'$.seat_id'),json_extract(f.payload,'$.by_seat')) AS seat,
         CASE WHEN f.kind='case-wait-recorded' THEN 'wait'
              WHEN f.kind='answer-recorded' THEN COALESCE(json_extract(f.payload,'$.payload._tag'),'answer')
              ELSE 'read' END AS action
  FROM facts f JOIN case_outcome co ON co.case_id=f.case_id
  WHERE f.kind IN ('answer-recorded','message-read','message-acked','case-wait-recorded')
),
signals AS (
  SELECT w.area, w.project, w.policy, w.outcome_id, w.id, w.seq, w.seat, w.role,
    CASE WHEN w.result IN ('failed','limited','asked') THEN w.result
         WHEN MAX(a.action LIKE '%Escalat%') THEN 'escalation'
         WHEN MAX(a.action LIKE '%Reopen%') THEN 'reopen'
         WHEN MAX(a.action IN ('Ask','wait','Blocked')) THEN 'blocked'
         WHEN COUNT(a.seq)=0 AND w.since_ms<=w.until_ms THEN 'idle'
         ELSE 'completed' END AS signal
  FROM eligible w
  LEFT JOIN actions a ON a.seat=w.seat AND a.outcome_id=w.outcome_id
    AND a.seq<w.seq AND a.at_ms BETWEEN w.since_ms AND w.until_ms
  GROUP BY w.area,w.outcome_id,w.seq
),
candidates AS (
  SELECT s.*, ROW_NUMBER() OVER (PARTITION BY s.project ORDER BY s.seq,s.outcome_id,s.area) AS position
  FROM signals s
  WHERE (s.policy='all' OR s.signal!='completed')
)
SELECT area AS "case",project,role,seat,outcome_id AS outcome,id AS fact,signal,
       json_object('_tag','OpenParticipationRetro','project',project,
                   'targetOutcome',outcome_id,'targetWork',id) AS answer
FROM candidates WHERE position=1 ORDER BY project
`);

export const retroParticipations: View<Participation, NoViewArgs> = defineView({
  name: "retro-participations",
  summary: "Next recorded participation per opted-in project, with the chief's area answer",
  sql,
  row: Schema.toStandardSchemaV1(row),
  columns: {
    case: "case",
    project: "enum",
    role: "role",
    seat: "id",
    outcome: "case",
    fact: "fact",
    signal: "enum",
    answer: "json",
  },
  show: ["project", "seat", "outcome", "signal"],
  empty: "no participations due for investigation",
  examples: ["telar query retro-participations --json"],
});
