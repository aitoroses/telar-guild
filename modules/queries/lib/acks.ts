import * as Schema from "effect/Schema";
import { defineQuery, type Query } from "telar/spec";
import { GuildRoleSchema } from "../../primitives/index.ts";
import { VITAL_SIGN_CATALOG, type MeasureCatalogEntry, type MeasureRow } from "./catalog.ts";

const NE = Schema.NonEmptyString;

export const AckMeasureNameSchema: Schema.Literals<readonly ["time-to-read", "time-to-ack"]> =
  Schema.Literals(["time-to-read", "time-to-ack"]);
export type AckMeasureName = typeof AckMeasureNameSchema.Type;

export const AckMeasureRowSchema: Schema.Struct<{
  readonly measure: typeof AckMeasureNameSchema;
  readonly message: typeof Schema.NonEmptyString;
  readonly case: typeof Schema.NonEmptyString;
  readonly project: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly repo: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly role: typeof GuildRoleSchema;
  readonly seat: typeof Schema.NonEmptyString;
  readonly model: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly account: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly runtime: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly specVersion: typeof Schema.NonEmptyString;
  readonly messageKind: typeof Schema.NonEmptyString;
  readonly atMs: typeof Schema.Int;
  readonly attempts: typeof Schema.Int;
  readonly valueMs: Schema.NullOr<typeof Schema.Int>;
}> = Schema.Struct({
  measure: AckMeasureNameSchema,
  message: NE,
  case: NE,
  project: Schema.NullOr(NE),
  repo: Schema.NullOr(NE),
  role: GuildRoleSchema,
  seat: NE,
  model: Schema.NullOr(NE),
  account: Schema.NullOr(NE),
  runtime: Schema.NullOr(NE),
  specVersion: NE,
  messageKind: NE,
  atMs: Schema.Int,
  attempts: Schema.Int,
  valueMs: Schema.NullOr(Schema.Int),
});
export type AckMeasureRow = typeof AckMeasureRowSchema.Type;

const SQL = `
WITH delivered AS (
  SELECT d.seq,
         d.at_ms,
         d.case_id,
         json_extract(d.payload, '$.message') AS message,
         json_extract(d.payload, '$.seat_id') AS seat_id
  FROM facts d
  WHERE d.kind = 'message-delivered'
),
first_delivery AS (
  SELECT message, seat_id, case_id, at_ms AS first_at_ms
  FROM (
    SELECT message,
           seat_id,
           case_id,
           at_ms,
           ROW_NUMBER() OVER (PARTITION BY message, seat_id ORDER BY seq ASC) AS rn
    FROM delivered
  )
  WHERE rn = 1
),
first_read AS (
  SELECT message, seat_id, seq, at_ms
  FROM (
    SELECT json_extract(r.payload, '$.message') AS message,
           json_extract(r.payload, '$.seat_id') AS seat_id,
           r.seq,
           r.at_ms,
           ROW_NUMBER() OVER (
             PARTITION BY json_extract(r.payload, '$.message'), json_extract(r.payload, '$.seat_id')
             ORDER BY r.seq ASC
           ) AS rn
    FROM facts r
    WHERE r.kind = 'message-read'
  )
  WHERE rn = 1
),
first_ack AS (
  SELECT message, seat_id, seq, at_ms
  FROM (
    SELECT json_extract(a.payload, '$.message') AS message,
           json_extract(a.payload, '$.seat_id') AS seat_id,
           a.seq,
           a.at_ms,
           ROW_NUMBER() OVER (
             PARTITION BY json_extract(a.payload, '$.message'), json_extract(a.payload, '$.seat_id')
             ORDER BY a.seq ASC
           ) AS rn
    FROM facts a
    WHERE a.kind = 'message-acked'
  )
  WHERE rn = 1
),
seats AS (
  SELECT json_extract(s.payload, '$.seat_id') AS seat_id,
         json_extract(s.payload, '$.role') AS role,
         json_extract(s.payload, '$.labels.model') AS model,
         json_extract(s.payload, '$.labels.account') AS account,
         json_extract(s.payload, '$.labels.runtime') AS runtime
  FROM facts s
  WHERE s.kind = 'seat-bound'
),
case_dims AS (
  SELECT o.case_id,
         json_extract(o.payload, '$.data.project') AS project,
         COALESCE(
           (SELECT json_extract(r.payload, '$.value')
            FROM facts r
            WHERE r.case_id = o.case_id
              AND r.kind = 'case-data-recorded'
              AND json_extract(r.payload, '$.field') = 'repo'
            ORDER BY r.seq DESC LIMIT 1),
           json_extract(o.payload, '$.data.repo')
         ) AS repo
  FROM facts o
  WHERE o.kind = 'case-opened'
),
base AS (
  SELECT fd.message,
         fd.case_id,
         cd.project,
         cd.repo,
         s.role,
         fd.seat_id AS seat,
         s.model,
         s.account,
         s.runtime,
         m.spec_version AS specVersion,
         json_extract(m.payload, '$.message_kind') AS messageKind,
         fd.first_at_ms AS atMs,
         fr.seq AS read_seq,
         fr.at_ms AS read_at_ms,
         fa.seq AS ack_seq,
         fa.at_ms AS ack_at_ms
  FROM first_delivery fd
  JOIN facts m ON m.id = fd.message AND m.kind = 'message-recorded'
  JOIN seats s ON s.seat_id = fd.seat_id
  LEFT JOIN case_dims cd ON cd.case_id = fd.case_id
  LEFT JOIN first_read fr ON fr.message = fd.message AND fr.seat_id = fd.seat_id
  LEFT JOIN first_ack fa ON fa.message = fd.message AND fa.seat_id = fd.seat_id
),
measures(measure) AS (
  VALUES ('time-to-read'), ('time-to-ack')
)
SELECT ms.measure,
       b.message,
       b.case_id AS "case",
       b.project,
       b.repo,
       b.role,
       b.seat,
       b.model,
       b.account,
       b.runtime,
       b.specVersion,
       b.messageKind,
       b.atMs,
       (SELECT COUNT(*)
        FROM delivered d
        WHERE d.message = b.message
          AND d.seat_id = b.seat
          AND (
            (ms.measure = 'time-to-read' AND (b.read_seq IS NULL OR d.seq <= b.read_seq))
            OR (ms.measure = 'time-to-ack' AND (b.ack_seq IS NULL OR d.seq <= b.ack_seq))
          )) AS attempts,
       CASE ms.measure
         WHEN 'time-to-read' THEN CASE WHEN b.read_at_ms IS NOT NULL THEN b.read_at_ms - b.atMs ELSE NULL END
         WHEN 'time-to-ack' THEN CASE WHEN b.ack_at_ms IS NOT NULL THEN b.ack_at_ms - b.atMs ELSE NULL END
       END AS valueMs
FROM base b
CROSS JOIN measures ms
ORDER BY b.atMs, b.message, b.seat, ms.measure
`;

export const ackMeasures: Query<AckMeasureRow> = defineQuery({
  name: "ack-measures",
  row: Schema.toStandardSchemaV1(AckMeasureRowSchema),
  sql: SQL,
});

export function ackRowToMeasureRow(row: AckMeasureRow): MeasureRow {
  return {
    measure: row.measure,
    value: row.valueMs,
    at: row.atMs,
    case: row.case,
    project: row.project,
    repo: row.repo,
    role: row.role,
    seat: row.seat,
    model: row.model,
    account: row.account,
    runtime: row.runtime,
    specVersion: row.specVersion,
  };
}

export const ACK_MEASURE_CATALOG: readonly MeasureCatalogEntry[] = VITAL_SIGN_CATALOG.filter(
  (entry) => entry.name === "time-to-read" || entry.name === "time-to-ack",
);
