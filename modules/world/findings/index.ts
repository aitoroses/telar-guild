import * as Schema from "effect/Schema";
import {
  RunnerError,
  defineView,
  type Read,
  type RunnerDebt,
  type View,
  type ViewArg,
} from "telar/spec";

const NE = Schema.NonEmptyString;

export const PENDING_FINDING_FIELDS = ["priorFindings", "proofFindings", "findings"] as const;

export const PendingFindingRowSchema: Schema.Struct<{
  readonly case: typeof Schema.NonEmptyString;
  readonly field: Schema.Literals<typeof PENDING_FINDING_FIELDS>;
  readonly title: typeof Schema.NonEmptyString;
  readonly detail: typeof Schema.NonEmptyString;
}> = Schema.Struct({
  case: NE,
  field: Schema.Literals(PENDING_FINDING_FIELDS),
  title: NE,
  detail: NE,
});
export type PendingFindingRow = typeof PendingFindingRowSchema.Type;

// One row per finding a seat owing on :case still has to act on: the current value of
// priorFindings, proofFindings and findings on :case and on each child case of its current round,
// open or opened since :case last changed state (a reading that answered and closed while its
// outcome waits on the lead). A step that keeps the state, such as escalate-reading, is no change. A field's
// current value is its latest set record, or the value the case opened with. A finding a reading
// copied from its outcome is one row, on the case nearest :case. A proof finding's title is the
// proof check or scenario it disputes.
const SQL = `
WITH own AS (
  SELECT o.seq, o.batch_id, o.case_id, json_extract(o.payload, '$.parent') AS parent_id, o.payload
  FROM facts o
  WHERE o.kind = 'case-opened'
),
last_step AS (
  SELECT st.seq, st.batch_id FROM facts st
  WHERE st.case_id = :case AND st.kind = 'step-taken'
    AND json_extract(st.payload, '$.from') IS NOT json_extract(st.payload, '$.to')
  ORDER BY st.seq DESC LIMIT 1
),
scope AS (
  SELECT case_id, 0 AS depth, payload FROM own WHERE case_id = :case
  UNION ALL
  SELECT c.case_id, 1, c.payload FROM own c
  WHERE c.parent_id = :case
    AND (
      NOT EXISTS (
        SELECT 1 FROM facts e
        WHERE e.case_id = c.case_id AND e.kind IN ('case-closed', 'case-cancelled')
      )
      OR EXISTS (
        SELECT 1 FROM last_step l WHERE c.seq > l.seq OR c.batch_id = l.batch_id
      )
    )
),
fields(field) AS (
  VALUES ('priorFindings'), ('proofFindings'), ('findings')
),
current AS (
  SELECT s.case_id, s.depth, f.field,
         COALESCE(
           (SELECT json_extract(r.payload, '$.value') FROM facts r
            WHERE r.case_id = s.case_id AND r.kind = 'case-data-recorded'
              AND json_extract(r.payload, '$.field') = f.field
              AND json_extract(r.payload, '$.mode') = 'set'
            ORDER BY r.seq DESC LIMIT 1),
           json_extract(s.payload, '$.data.' || f.field)
         ) AS value
  FROM scope s CROSS JOIN fields f
),
items AS (
  SELECT c.case_id, c.depth, c.field, CAST(e.key AS INTEGER) AS idx,
         COALESCE(json_extract(e.value, '$.title'), json_extract(e.value, '$.proof')) AS title,
         json_extract(e.value, '$.detail') AS detail
  FROM current c, json_each(c.value) e
  WHERE json_valid(c.value) AND json_type(c.value) = 'array'
),
ranked AS (
  SELECT case_id, depth, field, idx, title, detail,
         ROW_NUMBER() OVER (PARTITION BY field, title, detail ORDER BY depth, case_id) AS rn
  FROM items
  WHERE title IS NOT NULL AND title <> '' AND detail IS NOT NULL AND detail <> ''
)
SELECT case_id AS "case", field, title, detail
FROM ranked
WHERE rn = 1
ORDER BY depth, case_id,
         CASE field WHEN 'priorFindings' THEN 0 WHEN 'proofFindings' THEN 1 ELSE 2 END, idx
`
  .replaceAll(/\s+/g, " ")
  .trim();

export const pendingFindings: View<PendingFindingRow, { readonly case: ViewArg<string> }> =
  defineView({
    name: "pending-findings",
    summary: "Pending findings on a case and its current-round children",
    args: {
      case: {
        schema: Schema.toStandardSchemaV1(NE),
        completes: "case",
        description: "a case id, such as c-000001",
      },
    },
    row: Schema.toStandardSchemaV1(PendingFindingRowSchema),
    sql: SQL,
    columns: {
      case: "case",
      field: "enum",
      title: "title",
      detail: "text",
    },
    show: ["case", "field", "title"],
    match: ["title", "detail"],
    limit: 50,
    empty: "no pending findings on <case>",
    next: ["telar case <case>"],
    examples: [
      "telar query pending-findings c-000001",
      "telar query pending-findings c-000001 --fields detail",
    ],
  });

/**
 * The findings block of a first prompt: every pending finding on each debt's case and its open
 * child cases, once each. Empty when none is pending. A query the seat cannot run fails the wake.
 */
export function pendingFindingsBlock(debts: readonly RunnerDebt[], read: Read): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const caseId of new Set(debts.map((d) => d.case))) {
    let rows: readonly PendingFindingRow[];
    try {
      rows = read.query(pendingFindings, { case: caseId });
    } catch (err) {
      throw new RunnerError("RUNNER_ERROR", `pending-findings on ${caseId} failed: ${String(err)}`);
    }
    for (const r of rows) {
      const key = JSON.stringify([r.field, r.title, r.detail]);
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push(`- ${r.case} ${r.field}: ${r.title} — ${r.detail}`);
    }
  }
  return lines.length === 0 ? "" : ["Pending findings on your debts:", ...lines].join("\n");
}
