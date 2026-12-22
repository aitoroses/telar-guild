import * as Schema from "effect/Schema";
import { defineView, type View, type ViewArg } from "telar/spec";
import { compactSql, TRAIL_DIMENSION_CTES } from "./catalog.ts";
import { ownership } from "./delivery-budget.ts";

interface DeliveryContract {
  readonly version: "guild.delivery/1";
  readonly root: string;
  readonly result: string;
  readonly orderFact: string;
  readonly approvalFact: string | null;
  readonly objective: string;
  readonly acceptance: string;
  readonly approvalTerms: string | null;
  readonly subtraction: string;
  readonly specRef: string | null;
  readonly constraints: readonly string[];
  readonly exclusions: readonly string[];
}
const strings = Schema.fromJsonString(Schema.Array(Schema.String));
const row: Schema.Decoder<DeliveryContract> = Schema.Struct({
  version: Schema.Literal("guild.delivery/1"),
  root: Schema.String,
  result: Schema.String,
  orderFact: Schema.String,
  approvalFact: Schema.NullOr(Schema.String),
  objective: Schema.String,
  acceptance: Schema.String,
  approvalTerms: Schema.NullOr(Schema.String),
  subtraction: Schema.String,
  specRef: Schema.NullOr(Schema.String),
  constraints: strings,
  exclusions: strings,
});

// A later design must not silently replace the constraints behind the original Go.
const atApproval = (field: "invariants" | "outOfScope"): string => `COALESCE((
  SELECT json_extract(d.payload,'$.value') FROM facts d
  WHERE d.case_id=o.case_id AND d.kind='case-data-recorded' AND d.seq<g.seq
  AND json_extract(d.payload,'$.field')='${field}' ORDER BY d.seq DESC LIMIT 1
),'[]')`;
const sql = compactSql(`
 WITH RECURSIVE ${TRAIL_DIMENSION_CTES},${ownership(false)},
 scope(root,result) AS (
 SELECT root,root FROM selected
 UNION SELECT m.root,co.outcome_id FROM members m JOIN case_outcome co ON co.case_id=m.id WHERE m.id=:case
 UNION SELECT s.root,l.original FROM scope s JOIN links l ON l.successor=s.result
 )
 SELECT 'guild.delivery/1' version,s.root,s.result,o.id orderFact,g.id approvalFact,
 json_extract(o.payload,'$.data.title') objective,json_extract(o.payload,'$.data.doneWhen') acceptance,
 NULLIF(json_extract(o.payload,'$.data.approvalTerms'),'') approvalTerms,
 COALESCE(json_extract(o.payload,'$.data.subtraction'),'') subtraction,
 NULLIF(json_extract(o.payload,'$.data.specRef'),'') specRef,
 ${atApproval("invariants")} constraints,${atApproval("outOfScope")} exclusions
 FROM scope s JOIN facts o ON o.case_id=s.result AND o.kind='case-opened'
 LEFT JOIN facts g ON g.seq=(SELECT MIN(seq) FROM facts WHERE case_id=s.result AND kind='step-taken' AND json_extract(payload,'$.step')='go')
 ORDER BY o.seq
`);

export const deliveryContract: View<DeliveryContract, { readonly case: ViewArg<string> }> =
  defineView({
    name: "delivery-contract",
    summary: "Order and first approved design for a result, its original part and its delivery",
    args: {
      case: {
        schema: Schema.toStandardSchemaV1(Schema.NonEmptyString),
        completes: "case",
        description: "Outcome, replacement or reading id",
      },
    },
    sql,
    row: Schema.toStandardSchemaV1(row),
    columns: {
      version: "text",
      root: "id",
      result: "id",
      orderFact: "id",
      approvalFact: "id",
      objective: "text",
      acceptance: "text",
      approvalTerms: "text",
      subtraction: "text",
      specRef: "text",
      constraints: "json",
      exclusions: "json",
    },
    show: ["result", "acceptance", "approvalTerms", "subtraction"],
    empty: "no visible delivery",
    examples: ["telar query delivery-contract c-000001"],
  });
