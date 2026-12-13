import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  ARRIVES_MEASURE_SQLS,
  CI_DURATION_SQL,
  CONVERGES_MEASURE_SQLS,
  IDLE_WAKES_SQL,
  REVIEW_ROUNDS_SQL,
  TRAIL_DIMENSION_CTES,
  WORK_SPEND_SQL,
  WORKS_MEASURE_SQLS,
  compactSql,
  vitalSigns,
} from "../index.ts";

// Node 26 exposes SQLite statement counters ahead of @types/node.
declare module "node:sqlite" {
  interface StatementSync {
    stat(counter: "vmStep" | "fullscanStep"): number;
  }
}

// Legacy julianday()-based oracle SQL matching the pre-F6c implementation in costs.ts.
const legacyIsoMs = (path: string): string =>
  `CAST(ROUND((julianday(json_extract(w.payload, '${path}')) - 2440587.5) * 86400000) AS INTEGER)`;

const legacySeatAsOf = (alias: string, seat: string, seq: string): string =>
  `${alias}.seat_id = ${seat} AND ${alias}.from_seq <= ${seq} AND (${alias}.until_seq IS NULL OR ${seq} < ${alias}.until_seq)`;

const LEGACY_WORK_CTES = `
  work AS (
    SELECT w.seq, w.at_ms, w.spec_version, json_extract(w.payload, '$.seat_id') AS seat_id,
           json_extract(w.payload, '$.work_id') AS work_id,
           COALESCE(
             json_extract(w.payload, '$.evidence.readings'),
             json_extract(w.payload, '$.readings')
           ) AS readings,
           ${legacyIsoMs("$.started_at")} AS started_ms, ${legacyIsoMs("$.ended_at")} AS ended_ms
    FROM facts w WHERE w.kind = 'work-recorded'
  ),
  work_rows AS (
    SELECT wk.*, s.role, s.key_kind, s.seat_key, s.model, s.account, s.runtime,
           CASE WHEN s.key_kind = 'case' THEN COALESCE(co.outcome_id, s.seat_key) END AS case_id
    FROM work wk
    LEFT JOIN seats s ON ${legacySeatAsOf("s", "wk.seat_id", "wk.seq")}
    LEFT JOIN case_outcome co ON s.key_kind = 'case' AND co.case_id = s.seat_key
  )`;

const LEGACY_WORK_DIMENSIONS = `wr.at_ms AS at, wr.case_id AS "case", cd.project, cd.repo, wr.role,
  wr.seat_id AS seat, wr.key_kind AS keyKind, wr.seat_key AS "key", wr.model, wr.account,
  wr.runtime, wr.spec_version AS specVersion`;

const LEGACY_WORK_SPEND_SQL: string = compactSql(`
WITH RECURSIVE ${TRAIL_DIMENSION_CTES}, ${LEGACY_WORK_CTES},
reading_measures(reading, measure) AS (
  VALUES ('usd', 'usd'), ('tokens.input', 'tokens-input'), ('tokens.output', 'tokens-output'),
         ('tokens.cacheRead', 'tokens-cache-read'), ('tokens.cacheWrite', 'tokens-cache-write')
)
SELECT 'costs' AS family, rm.measure, json_extract(wr.readings, '$."' || rm.reading || '"') AS value, ${LEGACY_WORK_DIMENSIONS}
FROM work_rows wr
CROSS JOIN reading_measures rm
LEFT JOIN case_dims cd ON cd.case_id = wr.case_id
WHERE json_extract(wr.readings, '$."' || rm.reading || '"') IS NOT NULL
ORDER BY at, "case", seat, measure
`);

const LEGACY_IDLE_WAKES_SQL: string = compactSql(`
WITH RECURSIVE ${TRAIL_DIMENSION_CTES}, ${LEGACY_WORK_CTES}
SELECT 'costs' AS family, 'idle-wakes' AS measure, 1 AS value, ${LEGACY_WORK_DIMENSIONS}
FROM work_rows wr
LEFT JOIN case_dims cd ON cd.case_id = wr.case_id
WHERE COALESCE(wr.work_id, '') NOT LIKE '%:cost:%'
  AND NOT EXISTS (
    SELECT 1 FROM facts a
    WHERE a.kind IN ('answer-recorded', 'message-read', 'message-acked')
      AND json_extract(a.payload, '$.seat_id') = wr.seat_id
      AND a.at_ms BETWEEN wr.started_ms AND wr.ended_ms
  )
ORDER BY at, "case", seat
`);

const LEGACY_VITAL_SIGNS_SQL: string = compactSql(
  `${[
    ...WORKS_MEASURE_SQLS,
    ...CONVERGES_MEASURE_SQLS,
    ...ARRIVES_MEASURE_SQLS,
    LEGACY_WORK_SPEND_SQL,
    REVIEW_ROUNDS_SQL,
    LEGACY_IDLE_WAKES_SQL,
    CI_DURATION_SQL,
  ]
    .map((sql) => `SELECT * FROM (${sql})`)
    .join(" UNION ALL ")} ORDER BY measure, at, "case", role, seat, value`,
);

function createTrailDb(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE facts (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id TEXT NOT NULL,
      id TEXT NOT NULL UNIQUE,
      at_ms INTEGER NOT NULL,
      kind TEXT NOT NULL,
      case_id TEXT,
      spec_version TEXT NOT NULL,
      source TEXT NOT NULL,
      ref TEXT,
      method TEXT NOT NULL,
      payload TEXT NOT NULL
    ) STRICT;
  `);
  return db;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function legacyOracle(db: DatabaseSync) {
  const millis = db.prepare(
    "SELECT CAST(ROUND((julianday(?) - 2440587.5) * 86400000) AS INTEGER) AS ms",
  );
  return (iso: string | null): number | null => {
    const value = millis.get(iso)?.["ms"];
    return typeof value === "number" ? value : null;
  };
}

class TrailBuilder {
  private seq = 0;
  private readonly insert;

  constructor(db: DatabaseSync) {
    this.insert = db.prepare(
      `INSERT INTO facts (batch_id, id, at_ms, kind, case_id, spec_version, source, ref, method, payload)
       VALUES (?, ?, ?, ?, ?, 'spec-1', 'telar', NULL, 'test', ?)`,
    );
  }

  add(
    atMs: number,
    kind: string,
    caseId: string | null,
    payload: Readonly<Record<string, unknown>>,
  ): void {
    this.seq += 1;
    const id = `f-${String(this.seq).padStart(6, "0")}`;
    this.insert.run(`b-${String(this.seq)}`, id, atMs, kind, caseId, JSON.stringify(payload));
  }

  bindSeat(seatId: string, role: string, caseId: string, atMs = 1_000): void {
    this.add(atMs, "seat-bound", null, {
      seat_id: seatId,
      role,
      key: { kind: "case", value: caseId },
      model: "model-a",
      account: "acct-a",
      runtime: "runtime-a",
    });
  }

  work(
    atMs: number,
    seatId: string,
    workId: string,
    startedAt: unknown,
    endedAt: unknown,
    extra: Readonly<Record<string, unknown>> = {},
  ): void {
    this.add(atMs, "work-recorded", null, {
      seat_id: seatId,
      work_id: workId,
      started_at: startedAt,
      ended_at: endedAt,
      ...extra,
    });
  }

  activity(
    atMs: number,
    kind: "answer-recorded" | "message-read" | "message-acked",
    caseId: string,
    seatId: string,
  ): void {
    this.add(atMs, kind, caseId, { seat_id: seatId, shape: "test", payload: {} });
  }
}

describe("costs SQL parity with legacy julianday oracle", () => {
  it("matches WORK_SPEND_SQL, IDLE_WAKES_SQL, and vitalSigns.sql identically across all timestamp and reading shapes", () => {
    const db = createTrailDb();
    try {
      const trail = new TrailBuilder(db);
      const legacyOracleMs = legacyOracle(db);
      trail.add(100, "case-opened", "c-000001", {
        protocol: "outcome",
        data: { project: "alpha", repo: "alpha-svc" },
      });

      let seatCounter = 0;
      const nextSeat = (): string => {
        seatCounter += 1;
        const id = `s-${String(seatCounter).padStart(4, "0")}`;
        trail.bindSeat(id, "builder", "c-000001", 200 + seatCounter);
        return id;
      };

      const expectedIdleSeats: string[] = [];
      const expectedActiveSeats: string[] = [];

      // 1. Active wakes across all 3 activity kinds (answer-recorded, message-read, message-acked)
      //    and exact boundary hits (started_ms, ended_ms) vs off-by-1ms misses (started_ms - 1, ended_ms + 1).
      const startIso = "2026-06-15T10:20:30.000Z";
      const endIso = "2026-06-15T10:25:30.000Z";
      const startMs = legacyOracleMs(startIso);
      const endMs = legacyOracleMs(endIso);
      expect(startMs).not.toBeNull();
      expect(endMs).not.toBeNull();
      if (startMs === null || endMs === null) throw new Error("unreachable");

      for (const [kind, hitAt] of [
        ["answer-recorded", startMs],
        ["message-read", endMs],
        ["message-acked", startMs + 60_000],
      ] as const) {
        const s = nextSeat();
        trail.work(endMs + 500, s, `w-${s}`, startIso, endIso);
        trail.activity(hitAt, kind, "c-000001", s);
        expectedActiveSeats.push(s);
      }

      // Off-by-1ms before started_ms and after ended_ms must both be idle.
      for (const missAt of [startMs - 1, endMs + 1]) {
        const s = nextSeat();
        trail.work(endMs + 600, s, `w-${s}`, startIso, endIso);
        trail.activity(missAt, "answer-recorded", "c-000001", s);
        expectedIdleSeats.push(s);
      }

      // Activity by a different seat inside the window does not make this seat active.
      {
        const idleSeat = nextSeat();
        const otherSeat = nextSeat();
        trail.work(endMs + 700, idleSeat, `w-${idleSeat}`, startIso, endIso);
        trail.activity(startMs + 1000, "answer-recorded", "c-000001", otherSeat);
        expectedIdleSeats.push(idleSeat);
      }

      // 2. Fractional seconds including sub-ms rounding and .9995/.9999/.999999 clamp to 999,
      //    with every expected bound taken from SQLite's legacy julianday oracle.
      const validTimestamps: readonly string[] = [
        "2026-06-15T10:20:30.0Z",
        "2026-06-15T10:20:30.5Z",
        "2026-06-15T10:20:30.123Z",
        "2026-06-15T10:20:30.1235Z",
        "2026-06-15T10:20:30.5005Z",
        "2026-06-15T10:20:30.999Z",
        "2026-06-15T10:20:30.9994Z",
        "2026-06-15T10:20:30.9995Z",
        "2026-06-15T10:20:30.9999Z",
        "2026-06-15T10:20:30.999999Z",
        "2026-06-15T10:20:30.123456Z",
        "1970-01-01T00:00:00Z",
        "2000-02-29T12:34:56.789Z",
        "2024-02-29T23:59:59.999Z",
        "2026-01-01T00:00:00Z",
        "2026-01-01T24:00:00Z",
        "2026-01-01T24:00:00.000Z",
        "2100-03-01T00:00:00Z",
        "2026-06-15T10:20:30z",
        "2026-06-15T10:20:30+02:00",
        "2026-06-15T10:20:30-05:30",
        "2026-06-15T10:20:30.456+02:00",
        "2026-06-15T10:20:30+14:00",
        "2026-06-15T10:20:30-14:59",
        "2026-06-15 10:20:30",
      ];
      for (const iso of validTimestamps) {
        const exactMs = legacyOracleMs(iso);
        expect(exactMs, `legacy oracle should accept ${iso}`).not.toBeNull();
        if (exactMs === null) throw new Error(`unexpected null for ${iso}`);

        const hitSeat = nextSeat();
        trail.work(exactMs + 1000, hitSeat, `w-hit-${hitSeat}`, iso, iso);
        trail.activity(exactMs, "answer-recorded", "c-000001", hitSeat);
        expectedActiveSeats.push(hitSeat);

        const beforeSeat = nextSeat();
        trail.work(exactMs + 1001, beforeSeat, `w-before-${beforeSeat}`, iso, iso);
        trail.activity(exactMs - 1, "answer-recorded", "c-000001", beforeSeat);
        expectedIdleSeats.push(beforeSeat);

        const afterSeat = nextSeat();
        trail.work(exactMs + 1002, afterSeat, `w-after-${afterSeat}`, iso, iso);
        trail.activity(exactMs + 1, "answer-recorded", "c-000001", afterSeat);
        expectedIdleSeats.push(afterSeat);
      }

      // 3. :cost: exclusion and legacy ($.readings) vs evidence ($.evidence.readings) spend readings.
      {
        const costSeat = nextSeat();
        trail.work(endMs + 3000, costSeat, "w-1:cost:final", startIso, endIso, {
          evidence: {
            readings: {
              usd: 1.25,
              "tokens.input": 1000,
              "tokens.output": 250,
              "tokens.cacheRead": 500,
              "tokens.cacheWrite": 100,
            },
          },
        });
        // :cost: work_id is excluded from idle-wakes even with zero activity.
        expectedActiveSeats.push(costSeat);

        const legacyReadingSeat = nextSeat();
        trail.work(endMs + 3001, legacyReadingSeat, "w-legacy-readings", startIso, endIso, {
          readings: {
            usd: 0.42,
            "tokens.input": 400,
            "tokens.output": 80,
          },
        });
        expectedIdleSeats.push(legacyReadingSeat);
      }

      // 4. Inputs that SQLite julianday rejects (NULL, malformed, compact offsets, out-of-range offsets,
      //    lowercase 't', and 24:00:00.0004/24:00:01) must all yield NULL bounds and idle wakes identically.
      const rejectedInputs: readonly (string | null)[] = [
        null,
        "",
        "not-a-date",
        "2026-13-01T00:00:00Z",
        "2026-01-01T25:00:00Z",
        "2026-01-01T24:00:01Z",
        "2026-01-01T24:00:00.0004Z",
        "2026-01-01T00:00:00Zextra",
        "2026-01-01T00:00:00.",
        "2026-06-15t10:20:30Z",
        "2026-01-01T00:00:00+0530",
        "2026-01-01T00:00:00-0530",
        "2026-06-15T10:20:30+0200",
        "2026-01-01T00:00:00+15:00",
        "2026-01-01T00:00:00-15:00",
        "2026-01-01T00:00:00+14:60",
      ];
      for (const bad of rejectedInputs) {
        expect(legacyOracleMs(bad), `legacy oracle should reject ${String(bad)}`).toBeNull();
        const s = nextSeat();
        trail.work(endMs + 4000, s, `w-bad-${s}`, bad, bad);
        // Place activity at the would-be UTC epoch ms (e.g. for +0530 or lowercase t) and at endMs
        // so any parser that mistakenly accepted the rejected input would mark the seat active.
        trail.activity(
          Date.UTC(2026, 0, 1, 0, 0, 0) - 5.5 * 3_600_000,
          "message-read",
          "c-000001",
          s,
        );
        trail.activity(Date.UTC(2026, 5, 15, 10, 20, 30), "message-read", "c-000001", s);
        trail.activity(endMs, "answer-recorded", "c-000001", s);
        expectedIdleSeats.push(s);
      }

      const newSpend = db.prepare(WORK_SPEND_SQL).all();
      const oldSpend = db.prepare(LEGACY_WORK_SPEND_SQL).all();
      expect(newSpend).toEqual(oldSpend);
      expect(newSpend).toHaveLength(8);

      const newIdle = db.prepare(IDLE_WAKES_SQL).all();
      const oldIdle = db.prepare(LEGACY_IDLE_WAKES_SQL).all();
      expect(newIdle).toEqual(oldIdle);

      const actualIdleSeats = new Set(newIdle.map((row) => String(row["seat"])));
      for (const seat of expectedIdleSeats) {
        expect(actualIdleSeats.has(seat), `expected ${seat} to be idle`).toBe(true);
      }
      for (const seat of expectedActiveSeats) {
        expect(actualIdleSeats.has(seat), `expected ${seat} to be active or excluded`).toBe(false);
      }

      const report = db.prepare(vitalSigns.sql);
      const newVitalSigns = report.all();
      const oldVitalSigns = db.prepare(LEGACY_VITAL_SIGNS_SQL).all();
      expect(newVitalSigns).toEqual(oldVitalSigns);

      // This fixture takes 254,896 VM steps and 7,283 scan steps. Repeated joins took 476,782 and 37,077.
      expect(report.stat("vmStep")).toBeLessThan(320_000);
      expect(report.stat("fullscanStep")).toBeLessThan(10_000);
    } finally {
      db.close();
    }
  });

  it("matches legacy julianday on the .9999Z, .9024999999999999998Z, and compact +0530 reviewer fixtures", () => {
    const db = createTrailDb();
    try {
      const trail = new TrailBuilder(db);
      const legacyOracleMs = legacyOracle(db);
      trail.add(100, "case-opened", "c-000001", {
        protocol: "outcome",
        data: { project: "alpha", repo: "alpha-svc" },
      });

      // Reviewer fixture 1: work runs 2026-01-01T00:00:00.000Z .. 2026-01-01T00:00:00.9999Z,
      // message-read at 1767225601000 (next second) is outside julianday's 999ms bound -> idle.
      const endMs9999 = legacyOracleMs("2026-01-01T00:00:00.9999Z");
      expect(endMs9999).toBe(1_767_225_600_999);

      trail.bindSeat("s-9999-miss", "builder", "c-000001", 200);
      trail.work(
        1_767_225_602_000,
        "s-9999-miss",
        "w-9999-miss",
        "2026-01-01T00:00:00.000Z",
        "2026-01-01T00:00:00.9999Z",
      );
      trail.activity(1_767_225_601_000, "message-read", "c-000001", "s-9999-miss");

      trail.bindSeat("s-9999-hit", "builder", "c-000001", 201);
      trail.work(
        1_767_225_602_001,
        "s-9999-hit",
        "w-9999-hit",
        "2026-01-01T00:00:00.000Z",
        "2026-01-01T00:00:00.9999Z",
      );
      trail.activity(1_767_225_600_999, "message-read", "c-000001", "s-9999-hit");

      // Reviewer fixture 2: work runs 2026-01-01T00:00:00.000Z .. 2026-01-01T00:00:01.9024999999999999998Z,
      // message-read at 1767225601903 is inside julianday's rounded end bound -> active (0 idle wakes).
      const endMs1902 = legacyOracleMs("2026-01-01T00:00:01.9024999999999999998Z");
      expect(endMs1902).toBe(1_767_225_601_903);

      trail.bindSeat("s-1902-hit", "builder", "c-000001", 202);
      trail.work(
        1_767_225_602_002,
        "s-1902-hit",
        "w-1902-hit",
        "2026-01-01T00:00:00.000Z",
        "2026-01-01T00:00:01.9024999999999999998Z",
      );
      trail.activity(1_767_225_601_903, "message-read", "c-000001", "s-1902-hit");

      trail.bindSeat("s-1902-miss", "builder", "c-000001", 203);
      trail.work(
        1_767_225_602_003,
        "s-1902-miss",
        "w-1902-miss",
        "2026-01-01T00:00:00.000Z",
        "2026-01-01T00:00:01.9024999999999999998Z",
      );
      trail.activity(1_767_225_601_904, "message-read", "c-000001", "s-1902-miss");

      // Compact +0530 offset: legacy julianday returns NULL -> idle even when activity sits at the offset UTC ms.
      expect(legacyOracleMs("2026-01-01T05:30:00+0530")).toBeNull();
      trail.bindSeat("s-compact-tz", "builder", "c-000001", 204);
      trail.work(
        1_767_225_602_004,
        "s-compact-tz",
        "w-compact-tz",
        "2026-01-01T05:30:00+0530",
        "2026-01-01T05:35:00+0530",
      );
      trail.activity(1_767_225_600_000, "message-read", "c-000001", "s-compact-tz");

      const newIdle = db.prepare(IDLE_WAKES_SQL).all();
      const oldIdle = db.prepare(LEGACY_IDLE_WAKES_SQL).all();
      expect(newIdle).toEqual(oldIdle);
      expect(newIdle.map((row) => String(row["seat"]))).toEqual([
        "s-9999-miss",
        "s-1902-miss",
        "s-compact-tz",
      ]);

      const newVital = db.prepare(vitalSigns.sql).all();
      const oldVital = db.prepare(LEGACY_VITAL_SIGNS_SQL).all();
      expect(newVital).toEqual(oldVital);
    } finally {
      db.close();
    }
  });

  it("matches legacy julianday row for row across a deterministic seeded sweep of 3,000 generated timestamps", () => {
    // Deterministic mulberry32 PRNG.
    let state = 0x0f6c_2026;
    const nextInt = (max: number): number => {
      state = (state + 0x6d2b_79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return (((t ^ (t >>> 14)) >>> 0) % max) >>> 0;
    };

    const anchorDates: readonly string[] = [
      "1900-02-28",
      "1900-03-01",
      "1969-12-31",
      "1970-01-01",
      "1999-12-31",
      "2000-02-29",
      "2000-03-01",
      "2024-02-29",
      "2026-01-01",
      "2099-12-31",
      "2100-02-28",
      "2100-03-01",
      "2400-02-29",
    ];
    const offsets: readonly string[] = [
      "",
      "Z",
      "z",
      "+00:00",
      "-00:00",
      "+02:00",
      "-05:30",
      "+05:45",
      "+14:00",
      "-14:59",
      "+0530",
      "-0530",
      "+15:00",
    ];

    const generated: string[] = [];
    for (let i = 0; i < 3_000; i += 1) {
      const datePart =
        i % 3 === 0
          ? (anchorDates[i % anchorDates.length] ?? "2026-01-01")
          : `${String(1970 + nextInt(181)).padStart(4, "0")}-${pad2(1 + nextInt(12))}-${pad2(1 + nextInt(28))}`;
      const sep = i % 17 === 0 ? " " : i % 97 === 0 ? "t" : "T";
      const hh = pad2(nextInt(24));
      const mm = pad2(nextInt(60));
      const ss = pad2(nextInt(60));
      const fracLen = i % 21; // 0..20 fractional digits
      let frac = "";
      if (fracLen > 0) {
        const mode = i % 5;
        if (mode === 0) {
          // Near .xxx5
          const ms = String(nextInt(1_000)).padStart(3, "0");
          const tail = fracLen > 3 ? `5${"0".repeat(fracLen - 4)}` : "";
          frac = `.${(ms + tail).slice(0, fracLen)}`;
        } else if (mode === 1) {
          // Near .xxx499999...9 / .xxx499999...8 (IEEE-754 double boundary stress)
          const ms = String(nextInt(1_000)).padStart(3, "0");
          const tail =
            fracLen > 4
              ? `4${"9".repeat(fracLen - 5)}${String(nextInt(10))}`
              : fracLen === 4
                ? "4"
                : "";
          frac = `.${(ms + tail).slice(0, fracLen)}`;
        } else if (mode === 2) {
          // Near .9995..9999999...
          frac = `.${"9".repeat(fracLen)}`;
        } else {
          let digits = "";
          for (let d = 0; d < fracLen; d += 1) digits += String(nextInt(10));
          frac = `.${digits}`;
        }
      }
      const tz = offsets[nextInt(offsets.length)] ?? "Z";
      generated.push(`${datePart}${sep}${hh}:${mm}:${ss}${frac}${tz}`);
    }

    // Run in 15 batches of 200 timestamps so full IDLE_WAKES_SQL stays fast while testing
    // exact equality (started_at = ended_at = iso, activity at oracleMs) on every single timestamp.
    const batchSize = 200;
    let validCount = 0;
    let rejectedCount = 0;
    for (let offset = 0; offset < generated.length; offset += batchSize) {
      const db = createTrailDb();
      try {
        const trail = new TrailBuilder(db);
        const legacyOracleMs = legacyOracle(db);
        trail.add(100, "case-opened", "c-000001", {
          protocol: "outcome",
          data: { project: "alpha", repo: "alpha-svc" },
        });
        const slice = generated.slice(offset, offset + batchSize);
        for (const [idx, iso] of slice.entries()) {
          const seatId = `s-${String(offset + idx).padStart(4, "0")}`;
          trail.bindSeat(seatId, "builder", "c-000001", 200 + idx);
          const oracleMs = legacyOracleMs(iso);
          const recordAt = (oracleMs ?? 1_767_225_600_000) + 1_000 + idx;
          trail.work(recordAt, seatId, `w-${seatId}`, iso, iso);
          if (oracleMs !== null) {
            validCount += 1;
            // Alternate exact hit (active; fails if parsed != oracleMs in either direction)
            // and +1ms miss (idle; verifies upper bound is not overshot).
            const probeAt = idx % 2 === 0 ? oracleMs : oracleMs + 1;
            trail.activity(probeAt, "message-read", "c-000001", seatId);
          } else {
            rejectedCount += 1;
            trail.activity(1_767_225_600_000, "message-read", "c-000001", seatId);
          }
        }
        const newIdle = db.prepare(IDLE_WAKES_SQL).all();
        const oldIdle = db.prepare(LEGACY_IDLE_WAKES_SQL).all();
        expect(newIdle, `batch starting at ${String(offset)}`).toEqual(oldIdle);
      } finally {
        db.close();
      }
    }
    expect(validCount).toBeGreaterThan(2_000);
    expect(rejectedCount).toBeGreaterThan(200);
  });
});
