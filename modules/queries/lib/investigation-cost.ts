import * as Schema from "effect/Schema";
import { defineView, type View, type ViewArg } from "telar/spec";
import { compactSql, TRAIL_DIMENSION_CTES } from "./catalog.ts";
import { workTargets } from "./contexts.ts";
import { isoToEpochMsSql } from "./costs.ts";
import { deliveryLinks } from "./delivery-budget.ts";

interface InvestigationCost {
  readonly run: string;
  readonly turns: number;
  readonly unknownTurns: number;
  readonly sharedTurns: number;
  readonly linkedUsd: number | null;
  readonly wholeTurnsUsd: number | null;
  readonly investigatorUsd: number | null;
  readonly chiefUsd: number | null;
  readonly otherUsd: number | null;
}

interface ClosedInvestigationCost extends InvestigationCost {
  readonly project: string | null;
  readonly role: "retro" | "gardener";
  readonly mode: string | null;
  readonly directed: 0 | 1 | null;
  readonly proposalCount: number | null;
}

const costFields = {
  turns: Schema.Int,
  unknownTurns: Schema.Int,
  sharedTurns: Schema.Int,
  linkedUsd: Schema.NullOr(Schema.Number),
  wholeTurnsUsd: Schema.NullOr(Schema.Number),
  investigatorUsd: Schema.NullOr(Schema.Number),
  chiefUsd: Schema.NullOr(Schema.Number),
  otherUsd: Schema.NullOr(Schema.Number),
};
const cost: Schema.Decoder<InvestigationCost> = Schema.Struct({
  run: Schema.NonEmptyString,
  ...costFields,
});
const closedCost: Schema.Decoder<ClosedInvestigationCost> = Schema.Struct({
  run: Schema.NonEmptyString,
  project: Schema.NullOr(Schema.String),
  role: Schema.Literals(["retro", "gardener"]),
  mode: Schema.NullOr(Schema.String),
  directed: Schema.NullOr(Schema.Literals([0, 1])),
  proposalCount: Schema.NullOr(Schema.Int),
  ...costFields,
});

// A missing binding makes every group ambiguous. A missing price affects only
// its group. SUM over an empty group stays null, preserving an explicit zero.
const wholeGroup = (group: "investigator" | "chief" | "other") => `
  CASE WHEN COUNT(c.role) = COUNT(c.seq)
        AND COUNT(*) FILTER (WHERE c.bucket='${group}' AND c.usd IS NULL) = 0
       THEN SUM(c.usd) FILTER (WHERE c.bucket='${group}') END`;

// A chief can open a run, its approval and an outcome from the area in one turn.
// The opening answer can be billed only to the area. Reserve that turn when
// the same seat and batch identify it uniquely. Never assign its area share.
// No turn can serve a case before it exists. Keep the full history if the
// opening fact of any scoped case is outside this view.
// One calculation prices a run, or every closed run when the seed is unrestricted. A batch also
// enforces each run's own bound. One run needs none: its bound is the one workTargets already used.
const costSql = (seed: string, metadata: string, order: string, ownBound: string) =>
  compactSql(`
 WITH RECURSIVE ${TRAIL_DIMENSION_CTES},${deliveryLinks}
 investigation AS (
   SELECT id,parent,protocol,data FROM cases WHERE protocol IN ('retro','garden') AND ${seed}
 ),
 scope(run,id) AS (
   SELECT id,id FROM investigation
   UNION SELECT r.id,c.id FROM investigation r JOIN cases c ON c.parent=r.parent
     WHERE (c.protocol='conversation' AND json_extract(c.data,'$.improvementRun')=r.id)
        OR (c.protocol='improvement' AND json_extract(c.data,'$.run')=r.id)
   UNION SELECT s.run,c.id FROM scope s JOIN cases c ON c.parent=s.id
   UNION SELECT s.run,l.successor FROM scope s JOIN links l ON l.original=s.id
 ),
 since AS (
   SELECT s.run,MIN(COALESCE(o.seq,0)) seq FROM scope s LEFT JOIN facts o
     ON o.case_id=s.id AND +o.kind='case-opened' GROUP BY s.run
 ),
 ${workTargets("(SELECT MIN(seq) FROM since)")}
 opening AS MATERIALIZED (
   SELECT r.id run,o.seq,a.case_id area,a.at_ms,json_extract(a.payload,'$.seat_id') seat
   FROM investigation r JOIN facts o ON o.case_id=r.id AND +o.kind='case-opened'
   CROSS JOIN facts a ON a.case_id=r.parent AND +a.kind='answer-recorded'
     AND a.batch_id=o.batch_id AND a.seq<o.seq AND json_extract(a.payload,'$.role')='chief-of-staff'
 ),
 opening_turn AS (
   SELECT o.run,w.seq,w.role,w.readings,w.targets FROM opening o CROSS JOIN work w
     ON w.seat=o.seat AND w.seq>o.seq
   WHERE o.area IN (SELECT value FROM json_each(w.targets))
     AND o.at_ms BETWEEN ${isoToEpochMsSql("w.started")} AND ${isoToEpochMsSql("w.ended")}
   GROUP BY o.run HAVING COUNT(*)=1
 ),
 hits AS (
   SELECT s.run,w.seq,w.role,w.readings,w.targets,COUNT(*) n FROM work w
     JOIN json_each(w.targets) t JOIN scope s ON s.id=t.value
     ${ownBound}
   GROUP BY s.run,w.seq
   UNION ALL SELECT run,seq,role,readings,targets,0 FROM opening_turn
 ),
 charges AS (
   SELECT run,seq,role,CASE WHEN role IN ('retro','gardener') THEN 'investigator'
                            WHEN role='chief-of-staff' THEN 'chief' ELSE 'other' END bucket,
          json_extract(readings,'$.usd') usd,
          COALESCE(json_extract(readings,'$.usd'),json_extract(readings,'$."analyst.usd"')) known,
          NULLIF(SUM(n),0) * 1.0 / json_array_length(targets) share
   FROM hits GROUP BY run,seq
 )
 SELECT r.id run,${metadata}COUNT(c.seq) turns, COUNT(c.seq)-COUNT(c.usd) unknownTurns,
        COUNT(c.seq) FILTER (WHERE c.share IS NULL OR c.share<1) sharedTurns,
        SUM(c.known*c.share) linkedUsd,SUM(c.known) wholeTurnsUsd,
        ${wholeGroup("investigator")} investigatorUsd,
        ${wholeGroup("chief")} chiefUsd,
        ${wholeGroup("other")} otherUsd
 FROM investigation r LEFT JOIN charges c ON c.run=r.id GROUP BY r.id${order}
`);

const columnRoles = {
  turns: "count",
  unknownTurns: "count",
  sharedTurns: "count",
  linkedUsd: "money",
  wholeTurnsUsd: "money",
  investigatorUsd: "money",
  chiefUsd: "money",
  otherUsd: "money",
} as const;

const sql = costSql("id=:case", "", "", "");
const closedSql = costSql(
  "phase='closed' AND state='closed'",
  `json_extract(r.data,'$.project') project,
        CASE r.protocol WHEN 'retro' THEN 'retro' ELSE 'gardener' END role,
        json_extract(r.data,'$.mode') mode, json_extract(r.data,'$.directed') directed,
        json_array_length(json_extract(r.data,'$.proposals')) proposalCount,`,
  " ORDER BY r.id DESC",
  "JOIN since b ON b.run=s.run AND w.seq>=b.seq",
);

export const investigationCost: View<InvestigationCost, { readonly case: ViewArg<string> }> =
  defineView({
    name: "investigation-cost",
    summary:
      "Visible spend by run. Use --json for whole turns by role. Zero visible turns can hide charged work. Check telar case for a case subtotal.",
    args: {
      case: {
        schema: Schema.toStandardSchemaV1(Schema.NonEmptyString),
        completes: "case",
        description: "Retro or Garden case id",
      },
    },
    sql,
    row: Schema.toStandardSchemaV1(cost),
    columns: { run: "id", ...columnRoles },
    show: ["run", "unknownTurns", "linkedUsd", "wholeTurnsUsd"],
    empty: "no visible investigation",
    examples: ["telar query investigation-cost c-000002"],
  });

export const closedInvestigationCosts: View<
  ClosedInvestigationCost,
  Record<string, never>
> = defineView({
  name: "closed-investigation-costs",
  summary:
    "Visible spend of every closed Retro and Garden, one row per run, each equal to investigation-cost. Rows overlap and are never a total. Use --limit 0 --json.",
  args: {},
  sql: closedSql,
  row: Schema.toStandardSchemaV1(closedCost),
  columns: {
    run: "id",
    project: "text",
    role: "text",
    mode: "text",
    directed: "count",
    proposalCount: "count",
    ...columnRoles,
  },
  show: ["run", "project", "role", "wholeTurnsUsd"],
  empty: "no visible closed investigation",
  examples: ["telar query closed-investigation-costs --limit 0 --json"],
});
