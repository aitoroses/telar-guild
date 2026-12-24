import * as Schema from "effect/Schema";
import { defineView, type NoViewArgs, type View } from "telar/spec";
import { compactSql } from "./catalog.ts";
import { accounting } from "./delivery-budget.ts";

interface Objective {
  readonly root: string;
  readonly project: string;
  readonly objective: string;
  readonly acceptance: string;
  readonly spec: string | null;
  readonly state: string;
  readonly next: string;
  readonly evidence: string;
  readonly stopCase: string | null;
  readonly at: number;
  readonly elapsedMs: number;
  readonly knownUsd: number | null;
  readonly maxCostUsd: number | null;
  readonly maxElapsedMinutes: number | null;
  readonly maxReopenRounds: number | null;
  readonly unknownTurns: number;
  readonly reopens: number;
  readonly attempts: number;
  readonly interrupted: number;
  readonly risk: string;
}
const row: Schema.Decoder<Objective> = Schema.Struct({
  root: Schema.String,
  project: Schema.String,
  objective: Schema.String,
  acceptance: Schema.String,
  spec: Schema.NullOr(Schema.String),
  state: Schema.String,
  next: Schema.String,
  evidence: Schema.String,
  stopCase: Schema.NullOr(Schema.String),
  at: Schema.Int,
  elapsedMs: Schema.Int,
  knownUsd: Schema.NullOr(Schema.Number),
  maxCostUsd: Schema.NullOr(Schema.Number),
  maxElapsedMinutes: Schema.NullOr(Schema.Int),
  maxReopenRounds: Schema.NullOr(Schema.Int),
  unknownTurns: Schema.Int,
  reopens: Schema.Int,
  attempts: Schema.Int,
  interrupted: Schema.Int,
  risk: Schema.String,
});

type Turns = Readonly<Record<string, Readonly<Record<string, "system" | readonly string[]>>>>;

// Use declared turns for responsibility. They cannot establish that a seat is running.
function declaredOwners(turns: Turns): string {
  const owners = Object.fromEntries(
    Object.entries(turns).map(([protocol, states]) => [
      protocol,
      Object.fromEntries(
        Object.entries(states).map(([state, roles]) => [
          state,
          roles === "system" ? "system" : roles.join("+"),
        ]),
      ),
    ]),
  );
  return JSON.stringify(owners).replaceAll("'", "''");
}

// Keep this aggregation on demand, outside admission and the compact seat projection.
export function objectives(turns: Turns): View<Objective, NoViewArgs> {
  const sql = compactSql(`
    ${accounting("objectives")},
    duty AS MATERIALIZED (
      SELECT p.key protocol, s.key state, s.value owner
      FROM json_each('${declaredOwners(turns)}') p CROSS JOIN json_each(p.value) s
    ),
    visible AS MATERIALIZED (
      SELECT m.root,c.id,c.parent,c.protocol,c.state,c.phase,
        COALESCE(d.owner,CASE WHEN c.protocol='reading' THEN json_extract(c.data,'$.reader') END,'unknown') owner
      FROM members m JOIN cases c ON c.id=m.id
      LEFT JOIN duty d ON d.protocol=c.protocol AND d.state=c.state
    ),
    leaves AS (
      SELECT v.* FROM visible v WHERE v.phase='open' AND NOT EXISTS (
        SELECT 1 FROM visible child WHERE child.root=v.root AND child.phase='open'
          AND (child.parent=v.id OR (v.root=v.id AND child.id!=v.root))
      )
    ),
    actions AS (
      SELECT l.root,group_concat(l.id||' '||l.state||' ('||l.owner||')'||
        COALESCE(' waiting on '||(
          SELECT group_concat(COALESCE(json_extract(t.value,'$.case_id'),json_extract(t.value,'$.check')),' + ' ORDER BY t.key)
          FROM json_each(w.payload,'$.targets') t
        ),''),', ' ORDER BY l.id) todo
      FROM leaves l LEFT JOIN facts w ON w.kind='case-wait-recorded' AND w.seq=(
        SELECT MAX(f.seq) FROM facts f WHERE f.case_id=l.id
          AND +f.kind IN ('case-wait-recorded','case-wait-cleared')
      ) GROUP BY l.root
    ),
    history AS (
      SELECT root,COUNT(*) FILTER (WHERE protocol='outcome') attempts,
        COUNT(*) FILTER (WHERE protocol='reading' AND state='interrupted') interrupted
      FROM visible GROUP BY root
    ),
    recent AS (
      SELECT m.root,MAX(f.seq) seq FROM members m JOIN facts f ON f.case_id=m.id GROUP BY m.root
    )
    SELECT u.root,COALESCE(u.project,'unknown') project,
      COALESCE(json_extract(o.payload,'$.data.title'),'unknown') objective,
      COALESCE(json_extract(o.payload,'$.data.doneWhen'),'unknown') acceptance,
      NULLIF(json_extract(o.payload,'$.data.specRef'),'') spec,u.state,
      CASE WHEN u.state='closed' THEN 'delivered'
        WHEN stopped.id IS NOT NULL THEN 'final stop (undelivered)'
        WHEN c.phase!='open' THEN 'chief-of-staff: reconcile disposition'
        ELSE COALESCE(a.todo,'unknown') END AS next,
      f.id evidence,stopped.id stopCase,f.at_ms at,u.elapsedMs,u.knownUsd,u.unknownTurns,u.reopens,
      u.maxCostUsd,u.maxElapsedMinutes,u.maxReopenRounds,h.attempts,h.interrupted,
      CASE WHEN u.state='closed' THEN ''
        WHEN c.phase!='open' OR u.state IN ('abandoned','escalation-closed') THEN 'stopped attempt'
        WHEN u.knownUsd>=u.maxCostUsd THEN 'cost'
        WHEN u.elapsedMs>=u.maxElapsedMinutes*60000 THEN 'time'
        WHEN u.reopens>=u.maxReopenRounds THEN 'review allowance used'
        WHEN u.unknownTurns>0 THEN 'incomplete cost'
        ELSE '' END risk
    FROM usage u LEFT JOIN improvement_retries r ON r.original=u.root
    JOIN cases c ON c.id=COALESCE(r.successor,u.root) JOIN history h USING(root)
    LEFT JOIN cases stopped ON stopped.id=c.parent AND stopped.protocol='improvement' AND stopped.state='undelivered' AND u.state!='closed' AND c.phase!='open'
    JOIN recent z USING(root) JOIN facts f ON f.seq=z.seq
    JOIN facts o ON o.case_id=u.root AND o.kind='case-opened' LEFT JOIN actions a USING(root)
    ORDER BY (c.phase='open') DESC, (risk!='') DESC, z.seq DESC, u.root
  `);
  return defineView({
    name: "objectives",
    summary:
      "Delivery roots, last evidence, unresolved attempts and responsible roles at each open leaf",
    sql,
    row: Schema.toStandardSchemaV1(row),
    columns: {
      root: "id",
      project: "text",
      objective: "title",
      acceptance: "text",
      spec: "text",
      state: "enum",
      next: "text",
      evidence: "id",
      stopCase: "id",
      at: "time",
      elapsedMs: "duration",
      knownUsd: "money",
      maxCostUsd: "money",
      maxElapsedMinutes: "count",
      maxReopenRounds: "count",
      unknownTurns: "count",
      reopens: "count",
      attempts: "count",
      interrupted: "count",
      risk: "text",
    },
    show: ["root", "objective", "next", "risk"],
    match: ["project", "objective", "spec", "risk"],
    empty: "no visible delivery orders",
    examples: ["telar query objectives"],
  });
}
