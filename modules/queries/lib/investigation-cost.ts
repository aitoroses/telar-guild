import * as Schema from "effect/Schema";
import { defineView, type View, type ViewArg } from "telar/spec";
import { compactSql, TRAIL_DIMENSION_CTES } from "./catalog.ts";
import { workTargets } from "./contexts.ts";
import { deliveryLinks } from "./delivery-budget.ts";

interface InvestigationCost {
  readonly run: string;
  readonly turns: number;
  readonly unknownTurns: number;
  readonly sharedTurns: number;
  readonly linkedUsd: number | null;
  readonly wholeTurnsUsd: number | null;
}

const cost: Schema.Decoder<InvestigationCost> = Schema.Struct({
  run: Schema.NonEmptyString,
  turns: Schema.Int,
  unknownTurns: Schema.Int,
  sharedTurns: Schema.Int,
  linkedUsd: Schema.NullOr(Schema.Number),
  wholeTurnsUsd: Schema.NullOr(Schema.Number),
});

// A chief can open a run, its approval and an outcome from the area in one turn.
// Count its linked shares and its full price separately. Never charge the area's history.
const sql = compactSql(`
 WITH RECURSIVE ${TRAIL_DIMENSION_CTES},${workTargets}${deliveryLinks}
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
 charges AS (
   SELECT w.seq,json_extract(w.readings,'$.usd') usd,
          COALESCE(json_extract(w.readings,'$.usd'),json_extract(w.readings,'$."analyst.usd"')) known,
          COUNT(*) * 1.0 / json_array_length(w.targets) share
   FROM work w JOIN json_each(w.targets) t JOIN scope s ON s.id=t.value
   GROUP BY w.seq
 )
 SELECT r.id run, COUNT(c.seq) turns, COUNT(c.seq)-COUNT(c.usd) unknownTurns,
        COUNT(*) FILTER (WHERE c.share<1) sharedTurns,
        SUM(c.known*c.share) linkedUsd,SUM(c.known) wholeTurnsUsd
 FROM investigation r LEFT JOIN charges c ON 1 GROUP BY r.id
`);

export const investigationCost: View<InvestigationCost, { readonly case: ViewArg<string> }> =
  defineView({
    name: "investigation-cost",
    summary:
      "Known spend for an investigation, approval and deliveries. Unknown turns can include a priced analyst and an unpriced interview.",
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
    },
    show: ["run", "unknownTurns", "linkedUsd", "wholeTurnsUsd"],
    empty: "no visible investigation",
    examples: ["telar query investigation-cost c-000002"],
  });
