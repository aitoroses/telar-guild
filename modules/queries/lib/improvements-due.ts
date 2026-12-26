import * as Schema from "effect/Schema";
import { defineView, type NoViewArgs, type View } from "telar/spec";
import { compactSql } from "./catalog.ts";
import { investigationSchedules } from "./investigation-schedules.ts";

interface Due {
  readonly case: string;
  readonly project: string;
  readonly repo: string;
  readonly mode: string;
  readonly activity: number;
  readonly notified: number;
  readonly answer:
    | { readonly _tag: "OpenRetro"; readonly project: string }
    | {
        readonly _tag: "OpenGarden";
        readonly project: string;
        readonly repo: string;
        readonly mode: string;
      };
}

const text = Schema.NonEmptyString;
const row = Schema.Struct({
  case: text,
  project: text,
  repo: Schema.String,
  mode: text,
  activity: Schema.Int,
  notified: Schema.Int,
  answer: Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ _tag: Schema.Literal("OpenRetro"), project: text }),
      Schema.Struct({ _tag: Schema.Literal("OpenGarden"), project: text, repo: text, mode: text }),
    ]),
  ),
});

// Use the opening sequence of a successful run. Events during the investigation
// still count, including on a tied clock. A targeted retro never drains the window.
// The first calendar boundary follows area opening, weeks start Monday in UTC.
// Filter cases before looking up facts by (case_id, seq). With the reverse
// join order SQLite can scan the unindexed case projection for each fact.
const windows = `
WITH ${investigationSchedules}, schedules AS (
  SELECT a.area, a.opened, a.start, j.key AS slot,
         json_extract(j.value, '$.project') AS project,
         json_extract(j.value, '$.repo') AS repo,
         json_extract(j.value, '$.modes') AS modes,
         json_extract(j.value, '$.everyOutcomes') AS threshold,
         json_extract(j.value, '$.cadence') AS cadence
  FROM area_rules a, json_each(a.rules) j
),
runs AS MATERIALIZED (
  SELECT r.phase, r.state, f.seq, f.at_ms, json_extract(r.data, '$.project') AS project,
         CASE WHEN r.protocol = 'retro' THEN '' ELSE json_extract(r.data, '$.repo') END AS repo,
         json_extract(r.data, '$.mode') AS mode
  FROM cases r CROSS JOIN facts f ON f.case_id = r.id AND f.kind = 'case-opened'
  WHERE r.protocol IN ('retro', 'garden') AND (r.phase IN ('open','final-pending-effects')
    OR COALESCE(json_extract(r.data, '$.targetOutcome'), '') = '')
),
windows AS (
  SELECT s.*, COALESCE(MAX(r.seq), s.opened) AS cursor, COALESCE(MAX(r.at_ms), s.start) AS anchor,
         json_extract(s.modes, '$[' || (COUNT(r.seq) % json_array_length(s.modes)) || ']') AS mode
  FROM schedules s LEFT JOIN runs r ON r.project = s.project AND r.repo = s.repo
    AND r.seq > s.opened AND r.phase = 'closed' AND r.state = 'closed' AND r.mode IN (SELECT value FROM json_each(s.modes))
  WHERE NOT EXISTS (SELECT 1 FROM runs active WHERE active.project = s.project
    AND active.repo = s.repo AND active.phase IN ('open', 'final-pending-effects'))
  GROUP BY s.area, s.slot
),
outcomes AS MATERIALIZED (
  SELECT id, parent, phase, state, json_extract(data,'$.project') AS project,
         json_extract(data,'$.repo') AS repo, COALESCE(json_extract(data,'$.outcomeTier'),'root') AS tier
  FROM cases WHERE protocol='outcome'
),
activity AS (
  SELECT w.*, COUNT(DISTINCT o.id) AS activity
  FROM windows w JOIN outcomes o ON o.project = w.project
  CROSS JOIN facts f ON f.case_id = o.id AND f.seq > w.cursor AND f.kind IN ('case-closed', 'step-taken')
  WHERE (w.mode IN ('retro','garden') AND f.kind='case-closed' AND o.phase='closed' AND o.state='closed'
         AND o.tier='root'
         AND (w.mode='retro' OR w.repo=o.repo OR EXISTS (
           SELECT 1 FROM outcomes part WHERE part.parent=o.id AND part.project=w.project
             AND part.phase='closed' AND part.state='closed' AND part.repo=w.repo
         ))) OR
        (w.mode NOT IN ('retro','garden') AND w.repo = o.repo AND f.kind='step-taken'
         AND json_extract(f.payload, '$.step') = 'merged')
  GROUP BY w.area, w.slot
)`;

const sql = compactSql(`${windows},
due AS (
  SELECT a.*, ROW_NUMBER() OVER (PARTITION BY project, repo ORDER BY anchor, mode = 'weeds', area, slot) AS position
  FROM activity a CROSS JOIN clock
  WHERE (threshold > 0 AND activity >= threshold) OR
    CASE cadence
      WHEN 'daily' THEN now_ms / 86400000 > anchor / 86400000
      WHEN 'weekly' THEN (now_ms / 86400000 + 3) / 7 > (anchor / 86400000 + 3) / 7
      WHEN 'monthly' THEN strftime('%Y-%m', now_ms / 1000, 'unixepoch') > strftime('%Y-%m', anchor / 1000, 'unixepoch')
    END
)
SELECT area AS "case", project, repo, mode, activity,
       EXISTS (
         SELECT 1 FROM facts m WHERE m.case_id=due.area AND m.seq>due.cursor
          AND m.kind='message-recorded'
          AND json_extract(m.payload,'$.message_kind')='investigation-due'
          AND json_extract(m.payload,'$.from_role')='investigation-notifier'
          AND json_extract(m.payload,'$.to_role')='chief-of-staff'
          AND json_extract(m.payload,'$.payload.project')=due.project
          AND json_extract(m.payload,'$.payload.repo')=due.repo
          AND json_extract(m.payload,'$.payload.mode')=due.mode
       ) AS notified,
       CASE mode WHEN 'retro' THEN json_object('_tag','OpenRetro','project',project)
       ELSE json_object('_tag','OpenGarden','project',project,'repo',repo,'mode',mode) END AS answer
FROM due WHERE position = 1 ORDER BY project, repo
`);

export const improvementsDue: View<Due, NoViewArgs> = defineView({
  name: "improvements-due",
  summary: "Active windows due for investigation and the chief's next area answers",
  sql,
  row: Schema.toStandardSchemaV1(row),
  columns: {
    case: "case",
    project: "enum",
    repo: "text",
    mode: "title",
    activity: "count",
    notified: "count",
    answer: "json",
  },
  show: ["case", "project", "repo", "mode"],
  empty: "no scheduled investigations due",
  examples: ["telar query improvements-due --json"],
});

interface Progress extends Pick<Due, "case" | "project" | "repo" | "activity"> {
  readonly mode: "retro" | "garden";
  readonly threshold: number;
  readonly remaining: number;
  readonly cadence: "none" | "daily" | "weekly" | "monthly";
}

const progress = Schema.Struct({
  case: text,
  project: text,
  repo: Schema.String,
  mode: Schema.Literals(["retro", "garden"]),
  activity: Schema.Int,
  threshold: Schema.Int,
  remaining: Schema.Int,
  cadence: Schema.Literals(["none", "daily", "weekly", "monthly"]),
});

// Start with the visible windows so a new project can show zero deliveries.
// Only improvements-due decides whether the chief should act.
export const investigationProgress: View<Progress, NoViewArgs> = defineView({
  name: "investigation-progress",
  summary: "Visible deliveries remaining to reach each idle Retro or Garden threshold",
  sql: compactSql(`${windows}
    SELECT w.area AS "case", w.project, w.repo, w.mode, COALESCE(a.activity, 0) AS activity,
           w.threshold, MAX(0, w.threshold - COALESCE(a.activity, 0)) AS remaining, w.cadence
    FROM windows w LEFT JOIN activity a ON a.area=w.area AND a.slot=w.slot
    WHERE w.mode IN ('retro','garden') AND w.threshold>0
    ORDER BY w.project, w.repo, w.area`),
  row: Schema.toStandardSchemaV1(progress),
  columns: {
    case: "case",
    project: "enum",
    repo: "text",
    mode: "title",
    activity: "count",
    threshold: "count",
    remaining: "count",
    cadence: "enum",
  },
  show: ["project", "repo", "mode", "remaining"],
  empty: "no visible idle investigations with a delivery threshold",
  examples: ["telar query investigation-progress --json"],
});
