import * as Schema from "effect/Schema";
import {
  withDimensions,
  VITAL_SIGN_CATALOG,
  compactSql,
  seatAsOf,
  type MeasureCatalogEntry,
} from "./catalog.ts";

export const AckMeasureNameSchema: Schema.Literals<readonly ["time-to-read", "time-to-ack"]> =
  Schema.Literals(["time-to-read", "time-to-ack"]);
export type AckMeasureName = typeof AckMeasureNameSchema.Type;

export const ACK_MEASURES_SELECT: string = compactSql(`
WITH events AS MATERIALIZED (
  SELECT seq, kind, json_extract(payload, '$.message') AS message,
         json_extract(payload, '$.seat_id') AS seat_id
  FROM facts
  WHERE kind IN ('message-delivered', 'message-read', 'message-acked')
),
firsts AS (
  SELECT message, seat_id,
         MIN(seq) FILTER (WHERE kind = 'message-delivered') AS first_seq,
         MIN(seq) FILTER (WHERE kind = 'message-read') AS read_seq,
         MIN(seq) FILTER (WHERE kind = 'message-acked') AS ack_seq
  FROM events GROUP BY message, seat_id
),
base AS (
  SELECT f.message, d.case_id, cd.project, cd.repo, f.seat_id AS seat, f.first_seq,
         m.spec_version AS specVersion,
         json_extract(m.payload, '$.message_kind') AS messageKind,
         d.at_ms AS atMs, f.read_seq, fr.at_ms AS read_at_ms, f.ack_seq, fa.at_ms AS ack_at_ms
  FROM firsts f
  JOIN facts d ON d.seq = f.first_seq
  JOIN facts m ON m.id = f.message AND m.kind = 'message-recorded'
  LEFT JOIN case_own cd ON cd.case_id = d.case_id
  LEFT JOIN facts fr ON fr.seq = f.read_seq
  LEFT JOIN facts fa ON fa.seq = f.ack_seq
),
measures(measure) AS (
  VALUES ('time-to-read'), ('time-to-ack')
)
SELECT ms.measure,
       b.message,
       b.case_id AS "case",
       b.project,
       b.repo,
       s.role,
       b.seat,
       s.key_kind AS keyKind,
       s.seat_key AS "key",
       s.model,
       s.account,
       s.runtime,
       b.specVersion,
       b.messageKind,
       b.atMs,
       (SELECT COUNT(*)
        FROM events d
        WHERE d.kind = 'message-delivered' AND d.message = b.message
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
JOIN seats s ON ${seatAsOf("s", "b.seat", "CASE ms.measure WHEN 'time-to-read' THEN COALESCE(b.read_seq, b.first_seq) ELSE COALESCE(b.ack_seq, b.first_seq) END")}
ORDER BY b.atMs, b.message, b.seat, ms.measure
`);

export const ACK_MEASURES_SQL: string = withDimensions(ACK_MEASURES_SELECT);

export const ACK_MEASURE_CATALOG: readonly MeasureCatalogEntry[] = VITAL_SIGN_CATALOG.filter(
  (entry) => entry.name === "time-to-read" || entry.name === "time-to-ack",
);
