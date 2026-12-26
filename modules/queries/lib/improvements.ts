import * as Schema from "effect/Schema";
import { defineView, type View, type ViewArg } from "telar/spec";
import { compactSql } from "./catalog.ts";
import { DecisionEvidenceRefSchema } from "./decisions.ts";

const results = ["Effective", "Ineffective", "Regression", "Inconclusive"] as const;
type Result = (typeof results)[number];
type Evidence = readonly (typeof DecisionEvidenceRefSchema.Type)[];
const sample = Schema.Struct({
  retro: Schema.NonEmptyString,
  conclusion: Schema.NullOr(Schema.NonEmptyString),
  sample: Schema.NonEmptyString,
  improvement: Schema.NonEmptyString,
  fact: Schema.NonEmptyString,
  observation: Schema.NonEmptyString,
  evidence: Schema.Array(DecisionEvidenceRefSchema),
});
interface ImprovementRow {
  readonly case: string;
  readonly run: string;
  readonly ritual: string | null;
  readonly improvement: string | null;
  readonly outcome: string | null;
  readonly cancelledOutcomes: readonly string[];
  readonly outcomeState: string | null;
  readonly outcomeClosedSeq: number | null;
  readonly project: string;
  readonly repo: string | null;
  readonly mode: string;
  readonly proposal: string;
  readonly at: number;
  readonly key: string;
  readonly title: string;
  readonly target: string;
  readonly change: string;
  readonly doneWhen: string;
  readonly subtraction: string;
  readonly category: string | null;
  readonly layerShift: string | null;
  readonly empiricalEvidence: string | null;
  readonly risk: "hygiene" | "structural" | "protected";
  readonly evidence: Evidence;
  readonly baseline: string;
  readonly signal: string;
  readonly criterion: string;
  readonly decision: string | null;
  readonly disposition: "accepted" | "deferred" | "declined" | null;
  readonly reason: string | null;
  readonly observationReason: string | null;
  readonly observations: readonly {
    readonly retro: string;
    readonly conclusion: string | null;
    readonly improvement: string;
    readonly sample: string;
    readonly fact: string;
    readonly observation: string;
    readonly evidence: Evidence;
  }[];
  readonly state: string;
  readonly action: "triage" | "revisit" | "evaluate" | "deliver" | "review" | "wait" | null;
  readonly after: readonly string[];
  readonly result: Result | null;
  readonly assessments: readonly {
    readonly fact: string;
    readonly result: Result;
    readonly evidence: Evidence;
    readonly before: string;
    readonly after: string;
    readonly sampleSize: number;
    readonly reason: string;
  }[];
}
const text = Schema.NonEmptyString;
const optional = Schema.NullOr(text);
const result = Schema.Literals(results);
const evidence = Schema.Array(DecisionEvidenceRefSchema);
const assessment = Schema.Struct({
  fact: text,
  result,
  evidence,
  before: text,
  after: text,
  sampleSize: Schema.Int,
  reason: text,
});
const row: Schema.Decoder<ImprovementRow> = Schema.Struct({
  case: text,
  run: text,
  ritual: optional,
  improvement: optional,
  outcome: optional,
  cancelledOutcomes: Schema.fromJsonString(Schema.Array(text)),
  outcomeState: optional,
  outcomeClosedSeq: Schema.NullOr(Schema.Int),
  project: text,
  repo: optional,
  mode: text,
  proposal: text,
  at: Schema.Int,
  key: text,
  title: text,
  target: text,
  change: text,
  doneWhen: text,
  subtraction: text,
  category: optional,
  layerShift: optional,
  empiricalEvidence: optional,
  risk: Schema.Literals(["hygiene", "structural", "protected"]),
  evidence: Schema.fromJsonString(evidence),
  baseline: text,
  signal: text,
  criterion: text,
  decision: optional,
  disposition: Schema.NullOr(Schema.Literals(["accepted", "deferred", "declined"])),
  reason: optional,
  observationReason: optional,
  observations: Schema.fromJsonString(Schema.Array(sample)),
  state: text,
  action: Schema.NullOr(
    Schema.Literals(["triage", "revisit", "evaluate", "deliver", "review", "wait"]),
  ),
  after: Schema.fromJsonString(Schema.Array(text)),
  result: Schema.NullOr(result),
  assessments: Schema.fromJsonString(Schema.Array(assessment)),
});

// Triage ends with position zero. Surface one conversation for the whole run.
// History must keep the original disposition and no outstanding proposal action.
const review = `WHEN s.stage='closed' AND s.position=0 AND i.id IS NULL
  AND topic.phase='open' AND topic.state='talking'
  AND NOT EXISTS (SELECT 1 FROM submitted p WHERE p.run=s.run
    AND json_extract(p.triage,'$.disposition') IS NOT 'Decline') THEN 'review'`;

// A problem key can recur, including after a regression. The proposal's answer
// fact identifies exactly one attempt across its decision, delivery and tests.
// Start with the small set of investigations. A facts-first plan repeatedly
// expands every case's JSON for unrelated events, even with no observations.
// The cases projection has no parent index. Materialize the JSON join keys
// once so SQLite can index them, and group cancelled attempts before joining.
const proposals = (queue: boolean) => `
WITH submitted AS MATERIALIZED (
  SELECT r.id AS run, r.parent AS area_id, r.state AS stage, r.data, p.key AS position, p.value AS finding,
         f.id AS proposal, f.seq, f.at_ms AS at, d.value AS triage
  FROM cases r
  CROSS JOIN json_each(r.data, '$.proposals') p
  CROSS JOIN facts f ON f.id = json_extract(p.value, '$.fact')
  LEFT JOIN json_each(r.data, '$.decisions') d
    ON json_extract(d.value, '$.proposal') = f.id
  WHERE r.protocol IN ('retro', 'garden') AND json_extract(r.data, '$.project') = :project
    AND (r.state LIKE 'triaging-%' OR r.state = 'closed')
),
samples AS (
  SELECT d.parent AS improvement, proof.seq,
         json_set(n.value,'$.retro',r.id,'$.conclusion',json_extract(r.data,'$.conclusion')) AS value,
         ROW_NUMBER() OVER (PARTITION BY d.parent,c.id ORDER BY proof.seq DESC) AS latest
  FROM cases r CROSS JOIN json_each(r.data,'$.observations') n
  CROSS JOIN cases c ON c.id=json_extract(n.value,'$.sample') AND c.protocol='outcome' AND c.state='closed'
  CROSS JOIN cases d ON d.parent=json_extract(n.value,'$.improvement') AND d.protocol='outcome' AND d.state='closed'
  CROSS JOIN facts shipped ON shipped.case_id=d.id AND shipped.kind='case-closed'
  CROSS JOIN facts started ON started.case_id=c.id AND started.kind='case-opened' AND started.seq>shipped.seq
  CROSS JOIN facts ended ON ended.case_id=c.id AND ended.kind='case-closed'
  CROSS JOIN facts proof ON proof.id=json_extract(n.value,'$.fact') AND proof.case_id=r.id AND proof.seq>ended.seq
  WHERE r.protocol='retro' AND r.state='closed' AND json_extract(r.data,'$.project')=:project
    AND json_extract(c.data,'$.project')=:project AND json_extract(d.data,'$.project')=:project
),
observed AS (
  SELECT improvement,json_group_array(json(value) ORDER BY seq) AS observations
  FROM samples WHERE latest=1 GROUP BY improvement
),
cancelled AS (
  SELECT parent, json_group_array(id ORDER BY id) AS ids FROM cases
  WHERE protocol='outcome' AND phase='cancelled' AND json_extract(data,'$.project')=:project
  GROUP BY parent
),
rituals AS MATERIALIZED (
  SELECT parent, id, json_extract(data,'$.improvementRun') AS run
  FROM cases WHERE protocol='conversation'
),
parents AS MATERIALIZED (
  SELECT parent, id, state, data, json_extract(data,'$.run') AS run,
         json_extract(data,'$.proposal') AS proposal
  FROM cases WHERE protocol='improvement' AND json_extract(data,'$.project')=:project
),
lifecycle AS (
  SELECT s.*, topic.id AS ritual, i.id AS improvement, i.data AS follow, o.id AS outcome, o.state AS outcomeState,
         COALESCE(cancelled.ids,'[]') AS cancelledOutcomes,
         COALESCE(seen.observations,'[]') AS observations,
         COALESCE(i.state, s.stage) AS state,
         CASE WHEN i.state = 'due' THEN 'revisit'
              WHEN i.state = 'measuring' THEN 'evaluate'
              WHEN i.state IN ('delivering','redelivering') THEN CASE WHEN o.id IS NULL THEN 'revisit' ELSE 'deliver' END
              WHEN i.state IN ('deferred','sampling','pending','observing') THEN 'wait'
              WHEN s.triage IS NULL AND s.stage = 'triaging-' || (s.position + 1) THEN 'triage'
              ${queue ? review : ""}
         END AS action
  FROM submitted s
  LEFT JOIN cases topic ON topic.id=(SELECT c.id FROM rituals c
    WHERE c.parent=s.area_id AND c.run=s.run LIMIT 1)
  LEFT JOIN parents i ON i.parent=s.area_id AND i.run=s.run AND i.proposal=s.proposal
  LEFT JOIN cases o ON o.parent = i.id AND o.protocol = 'outcome' AND json_extract(o.data, '$.project') = :project
    AND o.phase != 'cancelled'
  LEFT JOIN cancelled ON cancelled.parent=i.id
  LEFT JOIN observed seen ON seen.improvement=i.id
)
SELECT COALESCE(CASE action WHEN 'deliver' THEN outcome WHEN 'review' THEN ritual END, improvement, run) AS "case",
       run, ritual,
       improvement, outcome, outcomeState, cancelledOutcomes,
       CASE WHEN outcomeState='closed' THEN (
         SELECT f.seq FROM facts f WHERE f.case_id=outcome AND +f.kind='case-closed'
       ) END AS outcomeClosedSeq,
       :project AS project, json_extract(data, '$.repo') AS repo,
       json_extract(data, '$.mode') AS mode, proposal, at,
       json_extract(finding, '$.key') AS key, json_extract(finding, '$.title') AS title,
       json_extract(finding, '$.target') AS target, json_extract(finding, '$.change') AS change, json_extract(finding,'$.doneWhen') AS doneWhen,json_extract(finding,'$.subtraction') AS subtraction,
       json_extract(finding, '$.category') AS category,
       json_extract(finding, '$.layerShift') AS layerShift,
       json_extract(finding, '$.empiricalEvidence') AS empiricalEvidence,
       json_extract(finding, '$.risk') AS risk, json_extract(finding, '$.evidence') AS evidence,
       json_extract(finding, '$.baseline') AS baseline, json_extract(finding, '$.signal') AS signal,
       json_extract(finding, '$.criterion') AS criterion, json_extract(triage, '$.fact') AS decision,
       COALESCE(json_extract(follow, '$.disposition'),
                CASE json_extract(triage, '$.disposition') WHEN 'Accept' THEN 'accepted'
                  WHEN 'Decline' THEN 'declined' WHEN 'Defer' THEN 'deferred' END) AS disposition,
       COALESCE(json_extract(follow, '$.reason'),json_extract(triage, '$.reason')) AS reason,
       json_extract(follow,'$.observationReason') AS observationReason, observations,
       CASE WHEN action='review' THEN 'talking' ELSE state END AS state,
       action, COALESCE(json_extract(follow, '$.after'), '[]') AS "after",
       json_extract(follow, '$.assessments[#-1].result') AS result,
       COALESCE(json_extract(follow, '$.assessments'), '[]') AS assessments
FROM lifecycle
`;

type ImprovementView = View<ImprovementRow, { readonly project: ViewArg<string> }>;
const args = { project: { schema: Schema.toStandardSchemaV1(text), description: "project id" } };
const common = {
  row: Schema.toStandardSchemaV1(row),
  columns: {
    case: "case",
    run: "case",
    ritual: "case",
    improvement: "case",
    outcome: "case",
    cancelledOutcomes: "json",
    outcomeState: "state",
    outcomeClosedSeq: "count",
    project: "enum",
    repo: "enum",
    mode: "enum",
    proposal: "fact",
    at: "time",
    key: "text",
    title: "title",
    target: "text",
    change: "text",
    doneWhen: "text",
    subtraction: "text",
    category: "enum",
    layerShift: "text",
    empiricalEvidence: "text",
    risk: "enum",
    evidence: "refs",
    baseline: "text",
    signal: "text",
    criterion: "text",
    decision: "fact",
    disposition: "enum",
    reason: "text",
    observationReason: "text",
    observations: "json",
    state: "state",
    action: "enum",
    after: "json",
    result: "enum",
    assessments: "json",
  },
  match: ["key", "title", "reason"],
} as const;

export const improvements: ImprovementView = defineView({
  ...common,
  args,
  name: "improvements",
  summary: "Next decisions and measurements, then improvements in delivery or waiting",
  sql: compactSql(`${proposals(true)} WHERE action IS NOT NULL
 ORDER BY CASE action WHEN 'revisit' THEN 1 WHEN 'evaluate' THEN 2 WHEN 'triage' THEN 3
   WHEN 'deliver' THEN 4 ELSE 5 END, seq DESC`),
  show: ["case", "action", "title", "risk"],
  empty: "no visible improvements awaiting action or delivery",
  examples: ["telar query improvements alpha --json"],
});

export const improvementHistory: ImprovementView = defineView({
  ...common,
  args,
  name: "improvement-history",
  summary: "Submitted proposals, decisions, deliveries and assessments, newest proposal first",
  sql: compactSql(`${proposals(false)} ORDER BY seq DESC`),
  show: ["key", "title", "disposition", "result"],
  empty: "no visible submitted proposals",
  examples: ["telar query improvement-history alpha --json"],
});
