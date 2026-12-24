import * as Schema from "effect/Schema";
import { defineView, type View, type ViewArg } from "telar/spec";
import { compactSql, TRAIL_DIMENSION_CTES } from "./catalog.ts";
import { attributedWork } from "./contexts.ts";

interface BudgetResult {
  readonly root: string;
  readonly project: string;
  readonly mode: string;
  readonly state: string;
  readonly elapsedMs: number;
  readonly knownUsd: number | null;
  readonly unknownTurns: number;
  readonly turns: number;
  readonly maxElapsedMinutes: number | null;
  readonly maxCostUsd: number | null;
  readonly maxReopenRounds: number | null;
  readonly reopens: number;
  readonly limitReason: string;
}
const row: Schema.Decoder<BudgetResult> = Schema.Struct({
  root: Schema.String,
  project: Schema.String,
  mode: Schema.String,
  state: Schema.String,
  elapsedMs: Schema.Int,
  knownUsd: Schema.NullOr(Schema.Number),
  unknownTurns: Schema.Int,
  turns: Schema.Int,
  maxElapsedMinutes: Schema.NullOr(Schema.Int),
  maxCostUsd: Schema.NullOr(Schema.Number),
  maxReopenRounds: Schema.NullOr(Schema.Int),
  reopens: Schema.Int,
  limitReason: Schema.String,
});

// A replacement's parent can be a different conversation. Only a recorded,
// same-project link can move it into this tree. UNION collapses duplicate paths.
export const deliveryLinks = `
improvement_retries AS MATERIALIZED (
 SELECT a.id original,b.id successor
 FROM cases p JOIN cases a ON a.parent=p.id JOIN cases b ON b.parent=p.id AND a.id<>b.id
 JOIN facts first ON first.case_id=a.id AND +first.kind='case-opened'
 JOIN facts second ON second.case_id=b.id AND +second.kind='case-opened' AND second.seq>first.seq
 WHERE p.protocol='improvement' AND a.protocol='outcome' AND a.phase='cancelled' AND b.protocol='outcome'
 AND json_extract(a.data,'$.project')=json_extract(b.data,'$.project')
),
links AS MATERIALIZED (
 SELECT DISTINCT a.id original, b.id successor
 FROM cases p CROSS JOIN json_each(p.data,'$.partReplacements') pair
 CROSS JOIN cases a ON a.id=json_extract(pair.value,'$.part') AND a.parent=p.id
 CROSS JOIN cases b ON b.id=json_extract(pair.value,'$.by')
 WHERE p.protocol='outcome' AND a.protocol='outcome' AND b.protocol='outcome'
 AND a.id<>b.id AND json_extract(a.data,'$.project')=json_extract(b.data,'$.project')
 UNION ALL SELECT original,successor FROM improvement_retries
),
`;
export const ownership = (live: boolean): string => `${deliveryLinks}edges AS (
 SELECT c.parent parent,c.id child FROM cases c JOIN cases p ON p.id=c.parent
 WHERE c.protocol='outcome' AND p.protocol='outcome'
 UNION SELECT original,successor FROM links
),
tree(root,member) AS (
 SELECT c.id,c.id FROM cases c WHERE c.protocol='outcome' AND NOT EXISTS (SELECT 1 FROM edges e WHERE e.child=c.id)
 UNION SELECT t.root,e.child FROM tree t JOIN edges e ON t.member=e.parent
),
members AS MATERIALIZED (
 SELECT DISTINCT root,co.case_id id FROM tree t JOIN case_outcome co ON co.outcome_id=t.member
),
selected AS (
 SELECT DISTINCT root FROM members WHERE ${live ? "1" : ":case='all' OR id=:case"}
)`;

// The same installation clock drives admission and this view. Count simultaneous
// waits once, regardless of how many branches are waiting for the same reply.
// Keep correlated lookups on the case index. A kind scan per root multiplies trail reads.
const clocks = (admission: boolean) => `
lead_limits AS (
 SELECT COALESCE(r.original,a.case_id) case_id,MIN(json_extract(a.payload,'$.payload.budget.maxElapsedMinutes')) minutes,
 MIN(json_extract(a.payload,'$.payload.budget.maxCostUsd')) usd,MIN(json_extract(a.payload,'$.payload.budget.maxReopenRounds')) rounds
 FROM facts a LEFT JOIN improvement_retries r ON r.successor=a.case_id
 WHERE a.kind='answer-recorded' AND json_extract(a.payload,'$.shape')='outcome-lead-answer'
 AND json_extract(a.payload,'$.payload._tag')='Go' AND json_type(a.payload,'$.payload.budget')='object' GROUP BY COALESCE(r.original,a.case_id)
),
delivery_clock AS (
 SELECT selected.root,active.state,json_extract(c.data,'$.project') project,b.value budget,json_extract(c.data,'$.deliveryExtensions') extensions,
 COALESCE((SELECT MIN(f.at_ms) FROM facts f WHERE f.case_id=selected.root AND +f.kind='step-taken' AND json_extract(f.payload,'$.step')='start'),
 CASE WHEN c.state!='ordered' THEN o.opened_at END) started,
 COALESCE((SELECT MAX(f.at_ms) FROM facts f WHERE f.case_id=active.id AND +f.kind${admission ? "='case-closed'" : " IN ('case-closed','case-cancelled')"}),(SELECT now_ms FROM clock)) ended
 FROM selected JOIN cases c ON c.id=selected.root JOIN case_own o ON o.case_id=selected.root
 LEFT JOIN improvement_retries r ON r.original=c.id JOIN cases active ON active.id=COALESCE(r.successor,c.id)
 LEFT JOIN json_each(c.data,'$.deliveryBudgets') b ON json_extract(b.value,'$.orderKind')=
 CASE WHEN COALESCE(json_extract(c.data,'$.specRef'),'')='' THEN 'Order' ELSE 'OrderPart' END
),
wait_events AS (
 SELECT m.root,f.at_ms at, f.seq,
 (json_extract(f.payload,'$.to') IN ('waiting-on-you','suspended'))-(json_extract(f.payload,'$.from') IN ('waiting-on-you','suspended')) delta
 FROM members m JOIN facts f ON f.case_id=m.id
 WHERE f.kind='step-taken' AND (json_extract(f.payload,'$.to') IN ('waiting-on-you','suspended') OR json_extract(f.payload,'$.from') IN ('waiting-on-you','suspended'))
),
spans AS (
 SELECT root,at,LEAD(at) OVER w until_at,SUM(delta) OVER w active
 FROM wait_events WINDOW w AS (PARTITION BY root ORDER BY at,seq)
),
waiting AS (
 SELECT root,SUM(MAX(0,MIN(ended,COALESCE(until_at,ended))-MAX(started,at))) duration
 FROM spans JOIN delivery_clock USING(root) WHERE active>0 GROUP BY root
)`;

// Admission holds keep a withdrawn attempt on the live clock; the reports stop it at its own terminal fact.
// SQLite's two-argument MIN returns NULL when either limit is missing.
// Keep the other limit for reporting. Only a project rule can enable holds.
export const accounting = (consumer: "budget" | "objectives" | "holds"): string => `
WITH RECURSIVE ${TRAIL_DIMENSION_CTES},${attributedWork}
${ownership(consumer !== "budget")},${clocks(consumer === "holds")},
charges AS (
 SELECT root,a.seq,SUM(a.share * json_extract(a.readings,'$.usd')) usd
 FROM tree t JOIN attributed a ON a.outcome_id=t.member GROUP BY root,a.seq
),
totals AS (
 SELECT root,COUNT(*) turns,COUNT(*)-COUNT(usd) missing,SUM(usd) known FROM charges GROUP BY root
),
corrections AS (
 SELECT case_id,seq FROM facts WHERE kind='step-taken' AND json_extract(payload,'$.step') IN
 ('reopen','redesign-from-reading','grant-extra-reopen','design-reopened','grant-extra-design-reopen')
),
rework AS (
 SELECT root,COALESCE(l.original,t.member) part, COUNT(DISTINCT f.seq) n
 FROM tree t LEFT JOIN links l ON l.successor=t.member JOIN corrections f ON f.case_id=t.member
 GROUP BY root,part
),
usage AS MATERIALIZED (
 SELECT root,project,state,COALESCE(json_extract(budget,'$.mode'),'unconfigured') mode,
 COALESCE(MAX(0,ended-started-COALESCE(duration,0)),0) elapsedMs,
 known knownUsd, COALESCE(missing,0) unknownTurns, COALESCE(turns,0) turns,
 COALESCE(MIN(json_extract(budget,'$.maxElapsedMinutes'),cap.minutes),cap.minutes,json_extract(budget,'$.maxElapsedMinutes')) + COALESCE((SELECT SUM(json_extract(value,'$.minutes')) FROM json_each(extensions)),0) maxElapsedMinutes,
 COALESCE(MIN(json_extract(budget,'$.maxCostUsd'),cap.usd),cap.usd,json_extract(budget,'$.maxCostUsd')) + COALESCE((SELECT SUM(json_extract(value,'$.usd')) FROM json_each(extensions)),0) maxCostUsd,
 COALESCE(MIN(json_extract(budget,'$.maxReopenRounds'),cap.rounds),cap.rounds,json_extract(budget,'$.maxReopenRounds')) + COALESCE((SELECT SUM(json_extract(value,'$.rounds')) FROM json_each(extensions)),0) maxReopenRounds,
 COALESCE((SELECT MAX(n) FROM rework r WHERE r.root=delivery_clock.root),0) reopens
 FROM delivery_clock LEFT JOIN lead_limits cap ON cap.case_id=delivery_clock.root LEFT JOIN totals USING(root) LEFT JOIN waiting USING(root)
)
`;
const sql = compactSql(`
${accounting("budget")}
SELECT *, CASE WHEN knownUsd>=maxCostUsd THEN 'cost'
 WHEN elapsedMs>=maxElapsedMinutes*60000 THEN 'time'
 WHEN reopens>=maxReopenRounds THEN 'review allowance used'
 ELSE '' END limitReason
FROM usage ORDER BY root
`);

// A paid correction already granted may finish. The next one must wait for a decision.
// Observations and manual answers are independent of automatic seat admission.
export const deliveryHoldsSql: string = compactSql(`
${accounting("holds")},
limits AS (
 SELECT u.root, maxElapsedMinutes*60000-elapsedMs remaining,
 CASE WHEN knownUsd>=maxCostUsd THEN 'cost'
      WHEN elapsedMs>=maxElapsedMinutes*60000 THEN 'time' END reason
 FROM usage u WHERE mode='enforce'
),
pending AS (
 SELECT m.id, l.root,remaining,COALESCE(l.reason,
 CASE WHEN r.n>u.maxReopenRounds OR (k.original IS NOT NULL AND r.n>=u.maxReopenRounds AND NOT EXISTS (SELECT 1 FROM corrections f WHERE f.case_id=k.successor)) THEN 'review' END) reason
 FROM limits l JOIN usage u USING(root) JOIN members m USING(root)
 JOIN cases c ON c.id=m.id JOIN case_outcome co ON co.case_id=m.id
 LEFT JOIN links k ON k.successor=co.outcome_id
 LEFT JOIN rework r ON r.root=l.root AND r.part=COALESCE(k.original,co.outcome_id)
 WHERE c.phase='open' AND c.protocol NOT IN ('escalation','consult')
 AND c.state NOT IN ('waiting-on-you','escalated','merge-requested','releasing','released')
)
SELECT id caseId,
 CASE WHEN reason IS NOT NULL THEN 'Delivery '||root||' reached its '||reason||' limit. User decision required.' END reason,
 CASE WHEN reason IS NULL THEN now_ms + remaining END recheckAtMs
 FROM pending CROSS JOIN clock
`);

export const deliveryBudget: View<BudgetResult, { readonly case: ViewArg<string> }> = defineView({
  name: "delivery-budget",
  summary:
    "Shared delivery spend and elapsed time through closure, cancellation or now, with the largest per-result reopen count",
  args: {
    case: {
      schema: Schema.toStandardSchemaV1(Schema.NonEmptyString),
      description: "Case id or all for historical calibration",
    },
  },
  sql,
  row: Schema.toStandardSchemaV1(row),
  columns: {
    root: "id",
    project: "text",
    mode: "text",
    state: "text",
    elapsedMs: "duration",
    knownUsd: "money",
    unknownTurns: "count",
    turns: "count",
    maxElapsedMinutes: "count",
    maxCostUsd: "money",
    maxReopenRounds: "count",
    reopens: "count",
    limitReason: "text",
  },
  show: ["root", "elapsedMs", "knownUsd", "limitReason"],
  empty: "no visible delivery",
  examples: ["telar query delivery-budget all"],
});
