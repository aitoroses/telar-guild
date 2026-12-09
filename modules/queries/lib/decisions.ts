import * as Schema from "effect/Schema";
import { defineView, type View, type ViewArg } from "telar/spec";
import { compactSql } from "./catalog.ts";

const NE = Schema.NonEmptyString;

export const DecisionEvidenceRefSchema: Schema.Struct<{
  readonly id: typeof Schema.NonEmptyString;
  readonly kind: typeof Schema.NonEmptyString;
  readonly title: typeof Schema.NonEmptyString;
}> = Schema.Struct({
  id: NE,
  kind: NE,
  title: NE,
});
export type DecisionEvidenceRef = typeof DecisionEvidenceRefSchema.Type;

const DecisionEvidenceJsonSchema = Schema.fromJsonString(Schema.Array(DecisionEvidenceRefSchema));

export interface DecisionRow {
  readonly ts: number;
  readonly case: string;
  readonly role: string | null;
  readonly id: string;
  readonly decision: string;
  readonly why: string;
  readonly evidence: readonly DecisionEvidenceRef[];
  readonly supersedes: string | null;
}

export const DecisionRowSchema: Schema.Decoder<DecisionRow> = Schema.Struct({
  ts: Schema.Int,
  case: NE,
  role: Schema.NullOr(NE),
  id: NE,
  decision: NE,
  why: NE,
  evidence: DecisionEvidenceJsonSchema,
  supersedes: Schema.NullOr(NE),
});

// One row per decision on :case. A record is one append to a case's decisions field. Records
// written before decisions became typed hold {operation, outcome, rationale, class}: they read as
// one decision whose why is the rationale, and whose id is the same batch's answer fact, #0. Their
// role comes from the answering seat's binding, which a seated view drops once that seat closes:
// the row stays, with role null.
const SQL = compactSql(`
WITH records AS (
  SELECT r.seq, r.at_ms, r.case_id, json_extract(r.payload, '$.value') AS value,
         (SELECT a.id FROM facts a
          WHERE a.kind = 'answer-recorded' AND a.batch_id = r.batch_id
          ORDER BY a.seq LIMIT 1) AS answer_id,
         (SELECT json_extract(a.payload, '$.seat_id') FROM facts a
          WHERE a.kind = 'answer-recorded' AND a.batch_id = r.batch_id
          ORDER BY a.seq LIMIT 1) AS seat_id
  FROM facts r
  WHERE r.kind = 'case-data-recorded'
    AND r.case_id = :case
    AND json_extract(r.payload, '$.field') = 'decisions'
    AND json_extract(r.payload, '$.mode') = 'append'
),
attributed AS (
  SELECT seq, at_ms, case_id, value, answer_id,
         COALESCE(json_extract(value, '$.role'),
                  (SELECT json_extract(b.payload, '$.role') FROM facts b
                   WHERE b.kind = 'seat-bound' AND json_extract(b.payload, '$.seat_id') = seat_id
                   ORDER BY b.seq DESC LIMIT 1)) AS role
  FROM records
)
SELECT ts, "case", role, id, decision, why, evidence, supersedes FROM (
  SELECT r.seq, e.key AS idx, r.at_ms AS ts, r.case_id AS "case", r.role,
         json_extract(r.value, '$.fact') || '#' || e.key AS id,
         json_extract(e.value, '$.decision') AS decision,
         json_extract(e.value, '$.why') AS why,
         COALESCE(json(json_extract(e.value, '$.evidence')), '[]') AS evidence,
         json_extract(e.value, '$.supersedes') AS supersedes
  FROM attributed r, json_each(r.value, '$.decisions') e
  WHERE json_extract(r.value, '$.rationale') IS NULL
  UNION ALL
  SELECT r.seq, 0, r.at_ms, r.case_id, r.role, r.answer_id || '#0',
         json_extract(r.value, '$.outcome') || ' ' || json_extract(r.value, '$.operation._tag'),
         json_extract(r.value, '$.rationale'), '[]', NULL
  FROM attributed r
  WHERE json_extract(r.value, '$.rationale') IS NOT NULL
)
ORDER BY seq DESC, idx DESC
`);

export const decisions: View<DecisionRow, { readonly case: ViewArg<string> }> = defineView({
  name: "decisions",
  summary: "Decisions recorded on a case, newest first",
  args: {
    case: {
      schema: Schema.toStandardSchemaV1(NE),
      completes: "case",
      description: "the case whose decisions to list",
    },
  },
  sql: SQL,
  row: Schema.toStandardSchemaV1(DecisionRowSchema),
  columns: {
    ts: "time",
    role: "role",
    id: "fact",
    decision: "title",
    case: "case",
    why: "text",
    evidence: "refs",
    supersedes: { fact: "replaces" },
  },
  show: ["ts", "role", "id", "decision"],
  match: ["decision", "why"],
  limit: 50,
  empty: "no decisions on <case> yet",
  next: ["telar case <case>"],
  examples: ["telar query decisions c-000001", "telar query decisions c-000001 --limit 0 --json"],
});
