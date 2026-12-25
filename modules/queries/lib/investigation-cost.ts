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

const cost: Schema.Decoder<InvestigationCost> = Schema.Struct({
  run: Schema.NonEmptyString,
  turns: Schema.Int,
  unknownTurns: Schema.Int,
  sharedTurns: Schema.Int,
  linkedUsd: Schema.NullOr(Schema.Number),
  wholeTurnsUsd: Schema.NullOr(Schema.Number),
  investigatorUsd: Schema.NullOr(Schema.Number),
  chiefUsd: Schema.NullOr(Schema.Number),
  otherUsd: Schema.NullOr(Schema.Number),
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
const since = `(SELECT MIN(COALESCE(o.seq,0)) FROM scope s LEFT JOIN facts o
  ON o.case_id=s.id AND +o.kind='case-opened')`;
const sql = compactSql(`
 WITH RECURSIVE ${TRAIL_DIMENSION_CTES},${deliveryLinks}
 investigation AS (
   SELECT id,parent FROM cases WHERE id=:case AND protocol IN ('retro','garden')
 ),
 scope(id) AS (
   SELECT id FROM investigation
   UNION SELECT c.id FROM investigation r JOIN cases c ON c.parent=r.parent
     WHERE (c.protocol='conversation' AND json_extract(c.data,'$.improvementRun')=r.id)
        OR (c.protocol='improvement' AND json_extract(c.data,'$.run')=r.id)
   UNION SELECT c.id FROM scope s JOIN cases c ON c.parent=s.id
   UNION SELECT l.successor FROM scope s JOIN links l ON l.original=s.id
 ),
 ${workTargets(since)}
 opening AS MATERIALIZED (
   SELECT o.seq,a.case_id area,a.at_ms,json_extract(a.payload,'$.seat_id') seat
   FROM investigation r JOIN facts o ON o.case_id=r.id AND +o.kind='case-opened'
   CROSS JOIN facts a ON a.case_id=r.parent AND +a.kind='answer-recorded'
     AND a.batch_id=o.batch_id AND a.seq<o.seq AND json_extract(a.payload,'$.role')='chief-of-staff'
 ),
 opening_turn AS (
   SELECT MAX(w.seq) seq FROM opening o CROSS JOIN work w ON w.seat=o.seat AND w.seq>o.seq
   WHERE o.area IN (SELECT value FROM json_each(w.targets))
     AND o.at_ms BETWEEN ${isoToEpochMsSql("w.started")} AND ${isoToEpochMsSql("w.ended")}
   HAVING COUNT(*)=1
 ),
 charges AS (
   SELECT w.seq,w.role,CASE WHEN w.role IN ('retro','gardener') THEN 'investigator'
                            WHEN w.role='chief-of-staff' THEN 'chief' ELSE 'other' END bucket,
          json_extract(w.readings,'$.usd') usd,
          COALESCE(json_extract(w.readings,'$.usd'),json_extract(w.readings,'$."analyst.usd"')) known,
          NULLIF(COUNT(s.id),0) * 1.0 / json_array_length(w.targets) share
   FROM work w JOIN json_each(w.targets) t LEFT JOIN scope s ON s.id=t.value
   WHERE s.id IS NOT NULL OR w.seq=(SELECT seq FROM opening_turn)
   GROUP BY w.seq
 )
 SELECT r.id run, COUNT(c.seq) turns, COUNT(c.seq)-COUNT(c.usd) unknownTurns,
        COUNT(c.seq) FILTER (WHERE c.share IS NULL OR c.share<1) sharedTurns,
        SUM(c.known*c.share) linkedUsd,SUM(c.known) wholeTurnsUsd,
        ${wholeGroup("investigator")} investigatorUsd,
        ${wholeGroup("chief")} chiefUsd,
        ${wholeGroup("other")} otherUsd
 FROM investigation r LEFT JOIN charges c ON 1 GROUP BY r.id
`);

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
    columns: {
      run: "id",
      turns: "count",
      unknownTurns: "count",
      sharedTurns: "count",
      linkedUsd: "money",
      wholeTurnsUsd: "money",
      investigatorUsd: "money",
      chiefUsd: "money",
      otherUsd: "money",
    },
    show: ["run", "unknownTurns", "linkedUsd", "wholeTurnsUsd"],
    empty: "no visible investigation",
    examples: ["telar query investigation-cost c-000002"],
  });
