import * as Schema from "effect/Schema";
import { defineView, type NoViewArgs, type View } from "telar/spec";
import { compactSql } from "./catalog.ts";

interface Due {
  readonly case: string;
  readonly project: string;
  readonly repo: string;
  readonly mode: string;
  readonly activity: number;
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
const sql = compactSql(`
WITH schedules AS (
  SELECT a.id AS area, f.at_ms AS start, j.key AS slot,
         json_extract(j.value, '$.project') AS project,
         json_extract(j.value, '$.repo') AS repo,
         json_extract(j.value, '$.modes') AS modes,
         json_extract(j.value, '$.everyOutcomes') AS threshold,
         json_extract(j.value, '$.cadence') AS cadence
  FROM cases a JOIN facts f ON f.case_id = a.id AND f.kind = 'case-opened',
       json_each(a.data, '$.improvementSchedules') j
  WHERE a.protocol = 'area' AND a.phase = 'open' AND a.state = 'open'
),
runs AS (
  SELECT r.phase, r.state, f.seq, f.at_ms, json_extract(r.data, '$.project') AS project,
         CASE WHEN r.protocol = 'retro' THEN '' ELSE json_extract(r.data, '$.repo') END AS repo,
         json_extract(r.data, '$.mode') AS mode
  FROM cases r JOIN facts f ON f.case_id = r.id AND f.kind = 'case-opened'
  WHERE r.protocol IN ('retro', 'garden') AND (r.phase IN ('open','final-pending-effects')
    OR COALESCE(json_extract(r.data, '$.targetOutcome'), '') = '')
),
windows AS (
  SELECT s.*, COALESCE(MAX(r.seq), 0) AS cursor, COALESCE(MAX(r.at_ms), s.start) AS anchor,
         json_extract(s.modes, '$[' || (COUNT(r.seq) % json_array_length(s.modes)) || ']') AS mode
  FROM schedules s LEFT JOIN runs r ON r.project = s.project AND r.repo = s.repo
    AND r.phase = 'closed' AND r.state = 'closed' AND r.mode IN (SELECT value FROM json_each(s.modes))
  WHERE NOT EXISTS (SELECT 1 FROM runs active WHERE active.project = s.project
    AND active.repo = s.repo AND active.phase IN ('open', 'final-pending-effects'))
  GROUP BY s.area, s.slot
),
activity AS (
  SELECT w.*, COUNT(DISTINCT o.id) AS activity
  FROM windows w JOIN cases o ON o.protocol = 'outcome' AND json_extract(o.data, '$.project') = w.project
  JOIN facts f ON f.case_id = o.id AND f.seq > w.cursor
  WHERE (w.mode = 'retro' AND f.kind = 'case-closed') OR
        (w.mode != 'retro' AND w.repo = json_extract(o.data, '$.repo') AND f.kind = 'step-taken'
         AND json_extract(f.payload, '$.step') = 'merged')
  GROUP BY w.area, w.slot
),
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
    answer: "json",
  },
  show: ["case", "project", "repo", "mode"],
  empty: "no scheduled investigations due",
  examples: ["telar query improvements-due --json"],
});
