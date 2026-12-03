import { DatabaseSync } from "node:sqlite";
import * as Schema from "effect/Schema";
import type * as AST from "effect/SchemaAST";
import { describe, expect, it } from "vitest";
import { GuildConfigInputSchema } from "../../config/index.ts";
import { GUILD_ROLE_NAMES } from "../../primitives/index.ts";
import {
  ACK_MEASURE_CATALOG,
  DailyStatusRowSchema,
  MeasureCatalogEntrySchema,
  MeasureRowSchema,
  VITAL_SIGN_CATALOG,
  VITAL_SIGN_QUERIES,
  ackMeasures,
  ackRowToMeasureRow,
  dailyStatusQuery,
  defineMeasureCatalog,
  renderMeasuresReference,
  vitalSigns,
  type MeasureCatalogEntry,
} from "../index.ts";

function stepAst(nodes: readonly AST.AST[], segment: string): readonly AST.AST[] {
  const isArray = segment.endsWith("[]");
  const key = isArray ? segment.slice(0, -2) : segment;
  const isRoleKey = key === "<role>";
  const next: AST.AST[] = [];
  const queue: AST.AST[] = [...nodes];

  while (queue.length > 0) {
    const cur = queue.pop();
    if (cur === undefined) continue;
    if (cur["_tag"] === "Suspend") {
      queue.push(cur.thunk());
      continue;
    }
    if (cur["_tag"] === "Union") {
      queue.push(...cur.types);
      continue;
    }
    if (cur["_tag"] !== "Objects") continue;
    if (isRoleKey) {
      const roleProps = GUILD_ROLE_NAMES.map((role) =>
        cur.propertySignatures.find((p) => p.name === role),
      );
      if (roleProps.every((p) => p !== undefined)) {
        for (const prop of roleProps) {
          if (prop !== undefined) next.push(prop.type);
        }
      }
      continue;
    }
    const prop = cur.propertySignatures.find((p) => p.name === key);
    if (prop !== undefined) next.push(prop.type);
  }

  if (!isArray) return next;
  const elems: AST.AST[] = [];
  const arrQueue: AST.AST[] = [...next];
  while (arrQueue.length > 0) {
    const cur = arrQueue.pop();
    if (cur === undefined) continue;
    if (cur["_tag"] === "Suspend") {
      arrQueue.push(cur.thunk());
      continue;
    }
    if (cur["_tag"] === "Union") {
      arrQueue.push(...cur.types);
      continue;
    }
    if (cur["_tag"] === "Arrays") {
      elems.push(...cur.elements, ...cur.rest);
    }
  }
  return elems;
}

function resolveGuildConfigPath(path: string): boolean {
  let nodes: readonly AST.AST[] = [GuildConfigInputSchema.ast];
  for (const segment of path.split(".")) {
    nodes = stepAst(nodes, segment);
    if (nodes.length === 0) return false;
  }
  return true;
}

describe("MeasureCatalogEntry, VITAL_SIGN_CATALOG and defineMeasureCatalog", () => {
  it("defines one unified catalog reused by ACK_MEASURE_CATALOG and enforces invariants", () => {
    expect(ACK_MEASURE_CATALOG.map((e) => e.name)).toEqual(["time-to-read", "time-to-ack"]);
    for (const ackEntry of ACK_MEASURE_CATALOG) {
      expect(VITAL_SIGN_CATALOG).toContain(ackEntry);
      expect(ackEntry.aggregations).toEqual(["count", "p50", "p90", "max"]);
    }
    expect(ackMeasures.name).toBe("ack-measures");
    expect(vitalSigns.name).toBe("vital-signs");
    const declaredQueryNames = new Set([
      ackMeasures.name,
      ...VITAL_SIGN_QUERIES.map((q) => q.name),
    ]);
    for (const entry of VITAL_SIGN_CATALOG) {
      if (entry.ready) {
        expect(declaredQueryNames.has(entry.query), entry.name).toBe(true);
      }
    }

    const readyNames = VITAL_SIGN_CATALOG.filter((e) => e.ready).map((e) => e.name);
    const notReadyNames = VITAL_SIGN_CATALOG.filter((e) => !e.ready).map((e) => e.name);
    expect(readyNames).toEqual([
      "first-pass-rate",
      "reopen-rate",
      "estimate-ratio",
      "lines-pruned",
      "measures-regressed",
      "order-to-seen",
      "seen-share",
      "wait-by-role",
      "time-to-read",
      "time-to-ack",
      "user-touches",
      "usd",
      "tokens-input",
      "tokens-output",
      "tokens-cache-read",
      "tokens-cache-write",
      "review-rounds",
      "idle-wakes",
      "ci-duration",
    ]);
    expect(notReadyNames).toEqual(["escaped-defects", "distance-to-ideal"]);

    for (const entry of VITAL_SIGN_CATALOG) {
      expect(Schema.decodeUnknownSync(MeasureCatalogEntrySchema)(entry)).toEqual(entry);
    }

    const sample: MeasureCatalogEntry = {
      name: "dup-m",
      family: "arrives",
      unit: "ms",
      kind: "duration",
      aggregations: ["p50"],
      description: "Sample",
      readFrom: "facts",
      configLevers: [{ kind: "field", path: "seating.<role>" }],
      ready: true,
      query: "dup-m",
    };
    expect(() => defineMeasureCatalog([sample, sample])).toThrow(/duplicate/i);
    expect(() =>
      defineMeasureCatalog([{ ...sample, name: "dup-agg", aggregations: ["p50", "p50"] }]),
    ).toThrow(/duplicate/i);
    expect(() => defineMeasureCatalog([{ ...sample, name: "Bad_Name" }])).toThrow();
    expect(() =>
      defineMeasureCatalog([
        {
          name: "ci-duration",
          family: "costs",
          description: "CI",
          unit: "ms",
          kind: "duration",
          aggregations: ["p50"],
          readFrom: "evidence",
          configLevers: [{ kind: "field", path: "projects[].repos[].ci.requiredChecks" }],
          ready: false,
          notReadyReason: "",
        },
      ]),
    ).toThrow();

    // @ts-expect-error gauge measures exclude sum aggregation
    const badGauge: MeasureCatalogEntry = {
      ...sample,
      kind: "gauge",
      aggregations: ["sum"],
    };
    const emptyAgg: MeasureCatalogEntry = {
      ...sample,
      kind: "counter",
      // @ts-expect-error aggregations must be non-empty
      aggregations: [],
    };
    // @ts-expect-error not-ready entries require notReadyReason
    const missingReason: MeasureCatalogEntry = {
      name: "ci-duration",
      family: "costs",
      description: "CI",
      unit: "ms",
      kind: "duration",
      aggregations: ["p50"],
      readFrom: "evidence",
      configLevers: [{ kind: "field", path: "projects[].repos[].ci.requiredChecks" }],
      ready: false,
    };
    expect([badGauge.kind, emptyAgg.kind, missingReason.ready]).toEqual([
      "gauge",
      "counter",
      false,
    ]);
  });

  it("resolves every catalog config lever field against GuildConfigInputSchema", () => {
    for (const entry of VITAL_SIGN_CATALOG) {
      for (const lever of entry.configLevers) {
        if (lever.kind === "field") {
          expect(resolveGuildConfigPath(lever.path), `${entry.name}: ${lever.path}`).toBe(true);
        }
      }
    }
    expect(resolveGuildConfigPath("projects[].repos[].nonexistentField")).toBe(false);
    expect(resolveGuildConfigPath("targets.first-pass-rate")).toBe(false);
  });

  it("decodes MeasureRow including ackRowToMeasureRow and rejects invalid values", () => {
    const decode = Schema.decodeUnknownSync(MeasureRowSchema);
    const ackRow = {
      measure: "time-to-read" as const,
      message: "f-000001",
      case: "c-000001",
      project: "alpha",
      repo: "alpha-svc",
      role: "lead" as const,
      seat: "s-000001",
      keyKind: "field" as const,
      key: "project=alpha",
      model: null,
      account: null,
      runtime: null,
      specVersion: "a".repeat(64),
      messageKind: "ask-brief",
      atMs: 1767225600000,
      attempts: 1,
      valueMs: 2500,
    };
    const projected = ackRowToMeasureRow(ackRow);
    expect(decode(projected)).toEqual(projected);
    const unkeyed = { value: null, case: null, role: null, seat: null, keyKind: null, key: null };
    expect(decode({ ...projected, ...unkeyed })).toEqual({ ...projected, ...unkeyed });
    expect(() => decode({ ...projected, keyKind: "scope" })).toThrow();
    expect(() => decode({ ...projected, value: Number.NaN })).toThrow();
    expect(() => decode({ ...projected, measure: "unknown-measure" })).toThrow();
  });

  it("renders docs/reference/measures.md sections from the catalog", () => {
    const rendered = renderMeasuresReference();
    expect(rendered).toContain("telar query vital-signs");
    expect(rendered).toContain("## Row shape");
    expect(rendered).toContain("## Ready measures");
    expect(rendered).toContain("## Not ready yet");
    expect(rendered).toContain("`tokens-input`");
    expect(rendered).toContain("`tokens-output`");
  });
});

describe("dailyStatusQuery", () => {
  it("projects needs-user, open-outcome (with subtree USD rollup), and spend-by-project from facts", () => {
    const db = new DatabaseSync(":memory:");
    try {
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
      const insert = db.prepare(
        `INSERT INTO facts (batch_id, id, at_ms, kind, case_id, spec_version, source, ref, method, payload)
         VALUES ('b1', ?, ?, ?, ?, 'spec-1', 'telar', NULL, 'test', ?)`,
      );
      let factNum = 0;
      const add = (
        atMs: number,
        kind: string,
        caseId: string | null,
        payload: Readonly<Record<string, unknown>>,
      ): void => {
        factNum += 1;
        insert.run(
          `f-${String(factNum).padStart(6, "0")}`,
          atMs,
          kind,
          caseId,
          JSON.stringify(payload),
        );
      };

      // Area + seats (all-bound chief-of-staff, field-bound lead/architect, case-bound workers)
      add(1_000, "case-opened", "c-000001", { protocol: "area", data: { area: "core" } });
      add(1_010, "seat-bound", null, {
        seat_id: "s-cos",
        role: "chief-of-staff",
        binding: { kind: "all" },
        holder: { model: "m-cos" },
      });
      add(1_020, "seat-bound", null, {
        seat_id: "s-lead-a",
        role: "lead",
        binding: { kind: "field", field: "project", value: "alpha" },
        holder: { model: "m-lead" },
      });
      add(1_030, "seat-bound", null, {
        seat_id: "s-arch-b",
        role: "architect",
        binding: { kind: "field", field: "project", value: "beta" },
        holder: { model: "m-arch" },
      });

      // Conversations: one waiting-on-you (needs-user), one talking (excluded), one closed after waiting-on-you (excluded)
      add(2_000, "case-opened", "c-000002", {
        protocol: "conversation",
        parent: "c-000001",
        data: { kind: "subject", area: "core", title: "Approve budget" },
      });
      add(2_100, "step-taken", "c-000002", { from: "open", to: "waiting-on-you", step: "ask" });

      add(2_200, "case-opened", "c-000003", {
        protocol: "conversation",
        parent: "c-000001",
        data: { kind: "person", area: "core", title: "Weekly sync" },
      });
      add(2_300, "step-taken", "c-000003", { from: "open", to: "talking", step: "start" });

      add(2_400, "case-opened", "c-000004", {
        protocol: "conversation",
        parent: "c-000001",
        data: { kind: "ritual", area: "core", title: "Old brief" },
      });
      add(2_500, "step-taken", "c-000004", { from: "open", to: "waiting-on-you", step: "ask" });
      add(2_600, "case-closed", "c-000004", { case_id: "c-000004", state: "closed" });

      // Open outcome c-000005 (alpha) in building with reading + proof + design-size + escalation children
      add(3_000, "case-opened", "c-000005", {
        protocol: "outcome",
        parent: "c-000003",
        scope: "alpha",
        data: { project: "alpha", title: "Ship daily status" },
      });
      add(3_100, "step-taken", "c-000005", { from: "ordered", to: "building", step: "go" });
      add(3_110, "case-opened", "c-000006", {
        protocol: "reading",
        parent: "c-000005",
        data: { project: "alpha" },
      });
      add(3_120, "case-opened", "c-000007", {
        protocol: "proof",
        parent: "c-000005",
        data: { project: "alpha" },
      });
      add(3_130, "case-opened", "c-000008", {
        protocol: "design-size",
        parent: "c-000005",
        data: {},
      });
      add(3_140, "case-opened", "c-000009", {
        protocol: "escalation",
        parent: "c-000005",
        data: { project: "alpha", title: "Confirm API break" },
      });
      add(3_150, "step-taken", "c-000009", { from: "open", to: "waiting-on-you", step: "ask" });

      // Open split-part child outcome c-000010 under c-000005 (still ordered, no step-taken yet) with a child reading
      add(3_200, "case-opened", "c-000010", {
        protocol: "outcome",
        parent: "c-000005",
        scope: "alpha",
        data: { project: "alpha", title: "Follow-up slice" },
      });
      add(3_210, "case-opened", "c-000013", {
        protocol: "reading",
        parent: "c-000010",
        data: { project: "alpha" },
      });

      // Closed split-part child outcome c-000014 under c-000005 with a child reading — excluded from open-outcome,
      // but its full subtree spend MUST roll up into open parent c-000005 without duplicating alpha project total.
      add(3_220, "case-opened", "c-000014", {
        protocol: "outcome",
        parent: "c-000005",
        scope: "alpha",
        data: { project: "alpha", title: "Merged first slice" },
      });
      add(3_230, "case-opened", "c-000015", {
        protocol: "reading",
        parent: "c-000014",
        data: { project: "alpha" },
      });
      add(3_240, "step-taken", "c-000014", { from: "seen", to: "closed", step: "close" });
      add(3_250, "case-closed", "c-000014", { case_id: "c-000014", state: "closed" });

      // Open escalated outcome c-000011 (beta) — appears in BOTH needs-user and open-outcome
      add(4_000, "case-opened", "c-000011", {
        protocol: "outcome",
        parent: "c-000003",
        scope: "beta",
        data: { project: "beta", title: "Fix flaky CI" },
      });
      add(4_100, "step-taken", "c-000011", {
        from: "ci-failed",
        to: "escalated",
        step: "loop-escalate",
      });

      // Closed outcome c-000012 (beta) — excluded from open-outcome, spend still in spend-by-project
      add(5_000, "case-opened", "c-000012", {
        protocol: "outcome",
        parent: "c-000003",
        scope: "beta",
        data: { project: "beta", title: "Completed cleanup" },
      });
      add(5_100, "step-taken", "c-000012", { from: "seen", to: "closed", step: "close" });
      add(5_110, "case-closed", "c-000012", { case_id: "c-000012", state: "closed" });

      // Case-bound seats + work-recorded USD across subtree and projects
      add(6_000, "seat-bound", null, {
        seat_id: "s-b5",
        role: "builder",
        binding: { kind: "case", case_id: "c-000005" },
      });
      add(6_010, "seat-bound", null, {
        seat_id: "s-r6",
        role: "reviewer",
        binding: { kind: "case", case_id: "c-000006" },
      });
      add(6_020, "seat-bound", null, {
        seat_id: "s-v7",
        role: "verifier",
        binding: { kind: "case", case_id: "c-000007" },
      });
      add(6_030, "seat-bound", null, {
        seat_id: "s-j8",
        role: "reviewer",
        binding: { kind: "case", case_id: "c-000008" },
      });
      add(6_040, "seat-bound", null, {
        seat_id: "s-e9",
        role: "topic",
        binding: { kind: "case", case_id: "c-000009" },
      });
      add(6_050, "seat-bound", null, {
        seat_id: "s-b10",
        role: "builder",
        binding: { kind: "case", case_id: "c-000010" },
      });
      add(6_055, "seat-bound", null, {
        seat_id: "s-r13",
        role: "reviewer",
        binding: { kind: "case", case_id: "c-000013" },
      });
      add(6_056, "seat-bound", null, {
        seat_id: "s-b14",
        role: "builder",
        binding: { kind: "case", case_id: "c-000014" },
      });
      add(6_057, "seat-bound", null, {
        seat_id: "s-r15",
        role: "reviewer",
        binding: { kind: "case", case_id: "c-000015" },
      });
      add(6_060, "seat-bound", null, {
        seat_id: "s-b12",
        role: "builder",
        binding: { kind: "case", case_id: "c-000012" },
      });

      // Work rows
      add(7_000, "work-recorded", null, {
        seat_id: "s-cos",
        evidence: { readings: { usd: 0.25 } },
      });
      add(7_100, "work-recorded", null, {
        seat_id: "s-lead-a",
        evidence: { readings: { usd: 1.0 } },
      });
      add(7_200, "work-recorded", null, { seat_id: "s-b5", evidence: { readings: { usd: 2.0 } } });
      add(7_210, "work-recorded", null, { seat_id: "s-r6", evidence: { readings: { usd: 0.5 } } });
      add(7_220, "work-recorded", null, { seat_id: "s-v7", evidence: { readings: { usd: 0.3 } } });
      add(7_230, "work-recorded", null, { seat_id: "s-j8", evidence: { readings: { usd: 0.1 } } });
      add(7_240, "work-recorded", null, { seat_id: "s-e9", evidence: { readings: { usd: 0.2 } } });
      add(7_300, "work-recorded", null, { seat_id: "s-b10", evidence: { readings: { usd: 0.4 } } });
      add(7_310, "work-recorded", null, {
        seat_id: "s-r13",
        evidence: { readings: { usd: 0.15 } },
      });
      add(7_320, "work-recorded", null, { seat_id: "s-b14", evidence: { readings: { usd: 0.6 } } });
      add(7_330, "work-recorded", null, {
        seat_id: "s-r15",
        evidence: { readings: { usd: 0.25 } },
      });
      add(7_400, "work-recorded", null, {
        seat_id: "s-arch-b",
        evidence: { readings: { usd: 0.75 } },
      });
      add(7_500, "work-recorded", null, { seat_id: "s-b12", evidence: { readings: { usd: 1.5 } } });

      expect(dailyStatusQuery.name).toBe("daily-status");
      const rawRows = db.prepare(dailyStatusQuery.sql).all();
      const decode = Schema.decodeUnknownSync(DailyStatusRowSchema);
      const rows = rawRows.map((r) => {
        const std = dailyStatusQuery.row["~standard"].validate(r);
        expect("issues" in std && std.issues).toBeFalsy();
        return decode(r);
      });

      expect(rows.filter((r) => r.section === "needs-user")).toEqual([
        {
          section: "needs-user",
          case: "c-000011",
          protocol: "outcome",
          project: "beta",
          state: "escalated",
          title: "Fix flaky CI",
          at: 4_100,
          usd: null,
          todayUsd: null,
        },
        {
          section: "needs-user",
          case: "c-000009",
          protocol: "escalation",
          project: "alpha",
          state: "waiting-on-you",
          title: "Confirm API break",
          at: 3_150,
          usd: null,
          todayUsd: null,
        },
        {
          section: "needs-user",
          case: "c-000002",
          protocol: "conversation",
          project: null,
          state: "waiting-on-you",
          title: "Approve budget",
          at: 2_100,
          usd: null,
          todayUsd: null,
        },
      ]);

      // c-000005 direct subtree = 2.0 + 0.5 + 0.3 + 0.1 + 0.2 = 3.1
      // open split child c-000010 subtree = 0.4 + 0.15 = 0.55
      // closed split child c-000014 subtree = 0.6 + 0.25 = 0.85 (excluded from open-outcome, rolled up into parent)
      // open parent c-000005 full subtree USD = 3.1 + 0.55 + 0.85 = 4.5
      // c-000012 is closed, so it is excluded from open-outcome
      expect(rows.filter((r) => r.section === "open-outcome")).toEqual([
        {
          section: "open-outcome",
          case: "c-000011",
          protocol: "outcome",
          project: "beta",
          state: "escalated",
          title: "Fix flaky CI",
          at: 4_100,
          usd: 0,
          todayUsd: null,
        },
        {
          section: "open-outcome",
          case: "c-000010",
          protocol: "outcome",
          project: "alpha",
          state: "ordered",
          title: "Follow-up slice",
          at: 3_200,
          usd: 0.55,
          todayUsd: null,
        },
        {
          section: "open-outcome",
          case: "c-000005",
          protocol: "outcome",
          project: "alpha",
          state: "building",
          title: "Ship daily status",
          at: 3_100,
          usd: 4.5,
          todayUsd: null,
        },
      ]);

      // alpha = 1.0 (lead) + 3.1 (c-000005 direct) + 0.55 (c-000010) + 0.85 (c-000014) = 5.5 (NO duplication!)
      // beta = 0.75 (architect) + 1.5 (closed c-000012) = 2.25
      // null = 0.25 (chief-of-staff)
      // All fixture facts above are at epoch ms 7_000..7_500 (1970-01-01), so todayUsd is 0 for all projects.
      expect(rows.filter((r) => r.section === "spend-by-project")).toEqual([
        {
          section: "spend-by-project",
          case: null,
          protocol: null,
          project: "beta",
          state: null,
          title: null,
          at: 7_500,
          usd: 2.25,
          todayUsd: 0,
        },
        {
          section: "spend-by-project",
          case: null,
          protocol: null,
          project: "alpha",
          state: null,
          title: null,
          at: 7_330,
          usd: 5.5,
          todayUsd: 0,
        },
        {
          section: "spend-by-project",
          case: null,
          protocol: null,
          project: null,
          state: null,
          title: null,
          at: 7_000,
          usd: 0.25,
          todayUsd: 0,
        },
      ]);

      expect(() =>
        decode({
          section: "unknown",
          case: null,
          protocol: null,
          project: null,
          state: null,
          title: null,
          at: null,
          usd: null,
          todayUsd: null,
        }),
      ).toThrow();
    } finally {
      db.close();
    }
  });

  it("separates todayUsd from yesterday and next-day UTC work using a half-open [start, nextStart) UTC day interval", () => {
    const db = new DatabaseSync(":memory:");
    try {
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
      const insert = db.prepare(
        `INSERT INTO facts (batch_id, id, at_ms, kind, case_id, spec_version, source, ref, method, payload)
         VALUES ('b1', ?, ?, ?, ?, 'spec-1', 'telar', NULL, 'test', ?)`,
      );
      let factNum = 0;
      const add = (
        atMs: number,
        kind: string,
        caseId: string | null,
        payload: Readonly<Record<string, unknown>>,
      ): void => {
        factNum += 1;
        insert.run(
          `f-${String(factNum).padStart(6, "0")}`,
          atMs,
          kind,
          caseId,
          JSON.stringify(payload),
        );
      };

      const now = new Date();
      const utcDayStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
      const utcNextDayStartMs = utcDayStartMs + 86_400_000;
      const yesterdayEndMs = utcDayStartMs - 1;
      const yesterdayIso = new Date(yesterdayEndMs).toISOString();
      const todayBoundaryIso = new Date(utcDayStartMs).toISOString();
      const todayLaterMs = utcDayStartMs + 60_000;
      // Next UTC day boundary represented with a +02:00 offset (02:00:00+02:00 == 00:00:00Z of next day)
      const nextUtcDayDate = new Date(utcNextDayStartMs).toISOString().slice(0, 10);
      const nextDayBoundaryOffsetIso = `${nextUtcDayDate}T02:00:00+02:00`;

      add(yesterdayEndMs - 1_000, "seat-bound", null, {
        seat_id: "s-cos",
        role: "chief-of-staff",
        binding: { kind: "all" },
      });
      add(yesterdayEndMs - 900, "seat-bound", null, {
        seat_id: "s-lead-a",
        role: "lead",
        binding: { kind: "field", field: "project", value: "alpha" },
      });
      add(yesterdayEndMs - 800, "seat-bound", null, {
        seat_id: "s-lead-b",
        role: "lead",
        binding: { kind: "field", field: "project", value: "beta" },
      });

      // alpha:
      // - $1.50 yesterday (ended_at 1ms before UTC midnight, even though recorded today) -> excluded from todayUsd
      // - $0.75 right at UTC midnight start boundary (ended_at) -> included in todayUsd
      // - $0.25 today via at_ms fallback (no ended_at) -> included in todayUsd
      // - $0.60 right at next UTC day start boundary via +02:00 offset -> included in total usd, excluded from todayUsd
      add(todayLaterMs, "work-recorded", null, {
        seat_id: "s-lead-a",
        ended_at: yesterdayIso,
        evidence: { readings: { usd: 1.5 } },
      });
      add(todayLaterMs + 1, "work-recorded", null, {
        seat_id: "s-lead-a",
        ended_at: todayBoundaryIso,
        evidence: { readings: { usd: 0.75 } },
      });
      add(todayLaterMs + 2, "work-recorded", null, {
        seat_id: "s-lead-a",
        evidence: { readings: { usd: 0.25 } },
      });
      add(todayLaterMs + 4, "work-recorded", null, {
        seat_id: "s-lead-a",
        ended_at: nextDayBoundaryOffsetIso,
        evidence: { readings: { usd: 0.6 } },
      });

      // beta: only yesterday work (no ended_at -> falls back to at_ms before UTC midnight)
      add(yesterdayEndMs, "work-recorded", null, {
        seat_id: "s-lead-b",
        evidence: { readings: { usd: 0.8 } },
      });

      // installation-level (project: null): $0.20 today without ended_at + $0.30 tomorrow via at_ms fallback
      add(todayLaterMs + 3, "work-recorded", null, {
        seat_id: "s-cos",
        evidence: { readings: { usd: 0.2 } },
      });
      add(utcNextDayStartMs, "work-recorded", null, {
        seat_id: "s-cos",
        evidence: { readings: { usd: 0.3 } },
      });

      const decode = Schema.decodeUnknownSync(DailyStatusRowSchema);
      const rows = db
        .prepare(dailyStatusQuery.sql)
        .all()
        .map((r) => decode(r))
        .filter((r) => r.section === "spend-by-project");

      expect(rows).toEqual([
        {
          section: "spend-by-project",
          case: null,
          protocol: null,
          project: null,
          state: null,
          title: null,
          at: utcNextDayStartMs,
          usd: 0.5,
          todayUsd: 0.2,
        },
        {
          section: "spend-by-project",
          case: null,
          protocol: null,
          project: "alpha",
          state: null,
          title: null,
          at: todayLaterMs + 4,
          usd: 3.1,
          todayUsd: 1.0,
        },
        {
          section: "spend-by-project",
          case: null,
          protocol: null,
          project: "beta",
          state: null,
          title: null,
          at: yesterdayEndMs,
          usd: 0.8,
          todayUsd: 0,
        },
      ]);
    } finally {
      db.close();
    }
  });
});
