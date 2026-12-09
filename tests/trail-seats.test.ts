import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it } from "vitest";
import { parseStatusView, readTrailSeats, seatOfRole, trailPathFor } from "./lib/trail-seats.ts";

interface ScratchFact {
  readonly id: string;
  readonly kind: string;
  readonly caseId: string | null;
  readonly payload: Readonly<Record<string, unknown>>;
}

function writeScratchTrail(trailPath: string, facts: readonly ScratchFact[]): void {
  mkdirSync(path.dirname(trailPath), { recursive: true });
  const db = new DatabaseSync(trailPath);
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
       VALUES ('b-000001', ?, 1000, ?, ?, 'spec-1', 'telar', NULL, 'test', ?)`,
    );
    for (const f of facts) {
      insert.run(f.id, f.kind, f.caseId, JSON.stringify(f.payload));
    }
  } finally {
    db.close();
  }
}

describe("tests/lib/trail-seats", () => {
  const scratch = mkdtempSync(path.join(tmpdir(), "guild-trail-seats-"));
  afterAll(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  it("returns empty seat collections when trail.sqlite does not exist", () => {
    const home = path.join(scratch, "missing-home");
    const state = readTrailSeats(home, "acme");
    expect(state.seats).toEqual([]);
    expect(state.closedSeats).toEqual([]);
    expect(state.endedSeats).toEqual([]);
    expect(state.unreadSeats).toEqual([]);
    expect(state.holders.size).toBe(0);
  });

  it("resolves active and closed seats, deduplicates rotations in first-seq order, and honors XDG_DATA_HOME", () => {
    const home = path.join(scratch, "xdg-home");
    const xdgData = path.join(scratch, "custom-xdg-data");
    const env = { XDG_DATA_HOME: xdgData };
    const trailPath = trailPathFor(home, "acme", env);
    expect(trailPath).toBe(path.join(xdgData, "telar", "acme", "trail.sqlite"));
    expect(trailPathFor(home, "acme", { XDG_DATA_HOME: "" })).toBe(
      path.join(home, ".local", "share", "telar", "acme", "trail.sqlite"),
    );

    writeScratchTrail(trailPath, [
      {
        id: "f-000001",
        kind: "seat-bound",
        caseId: null,
        payload: {
          seat_id: "s-000001",
          role: "chief-of-staff",
          binding: { kind: "all" },
          holder: { thread: "thread-1", model: "opus" },
        },
      },
      {
        id: "f-000002",
        kind: "seat-bound",
        caseId: "c-000002",
        payload: {
          seat_id: "s-000002",
          role: "architect",
          binding: { kind: "field", field: "project", value: "storefront" },
          holder: { thread: "thread-2", model: "opus" },
        },
      },
      {
        id: "f-000003",
        kind: "seat-bound",
        caseId: "c-000003",
        payload: {
          seat_id: "s-000003",
          role: "reviewer",
          binding: { kind: "case", case_id: "c-000003" },
          holder: { thread: "thread-3" },
        },
      },
      // Holder rotation for s-000002: must stay deduplicated at its first seq before s-000004.
      {
        id: "f-000004",
        kind: "seat-bound",
        caseId: "c-000002",
        payload: {
          seat_id: "s-000002",
          role: "architect",
          binding: { kind: "field", field: "project", value: "storefront" },
          holder: { thread: "thread-2b", model: "sonnet" },
        },
      },
      {
        id: "f-000005",
        kind: "seat-bound",
        caseId: "c-000002",
        payload: {
          seat_id: "s-000004",
          role: "builder",
          binding: { kind: "case", case_id: "c-000002" },
          holder: { thread: "thread-4" },
        },
      },
      // Rotate s-000003 before closing it: closedSeats must contain only one entry.
      {
        id: "f-000006",
        kind: "seat-bound",
        caseId: "c-000003",
        payload: {
          seat_id: "s-000003",
          role: "reviewer",
          binding: { kind: "case", case_id: "c-000003" },
          holder: { thread: "thread-3b" },
        },
      },
      {
        id: "f-000007",
        kind: "message-delivered",
        caseId: "c-000003",
        payload: { seat_id: "s-000003", case_id: "c-000003", message: "f-m1" },
      },
      {
        id: "f-000008",
        kind: "message-delivered",
        caseId: "c-000001",
        payload: { seat_id: "s-000001", case_id: "c-000001", message: "f-m2" },
      },
      {
        id: "f-000009",
        kind: "message-delivered",
        caseId: "c-000001",
        payload: { seat_id: "s-000001", case_id: "c-000001", message: "f-m3" },
      },
      {
        id: "f-000010",
        kind: "message-read",
        caseId: "c-000001",
        payload: { seat_id: "s-000001", message: "f-m2" },
      },
      {
        id: "f-000011",
        kind: "case-closed",
        caseId: "c-000003",
        payload: { case_id: "c-000003", state: "closed" },
      },
      {
        id: "f-000012",
        kind: "seat-closed",
        caseId: null,
        payload: { seat_id: "s-000003" },
      },
    ]);

    // Default HOME has no trail; XDG_DATA_HOME finds it.
    expect(readTrailSeats(home, "acme").seats).toEqual([]);
    const state = readTrailSeats(home, "acme", env);
    expect(state.seats).toEqual([
      { seat: "s-000001", role: "chief-of-staff" },
      { seat: "s-000002", role: "architect" },
      { seat: "s-000004", role: "builder" },
    ]);
    expect(state.closedSeats).toEqual([{ seat: "s-000003", role: "reviewer" }]);
    expect(state.endedSeats).toEqual([]);
    expect(state.holders.get("s-000002")).toEqual({ thread: "thread-2b", model: "sonnet" });
    expect(state.holders.has("s-000003")).toBe(false);
    expect(state.unreadSeats).toEqual([
      { seat: "s-000001", messages: [{ case: "c-000001", message: "f-m3" }] },
    ]);
    expect(seatOfRole(state.seats, "architect")).toBe("s-000002");
    expect(() => seatOfRole(state.seats, "reviewer")).toThrow(/missing seat for role reviewer/);
  });

  it("flags active case-bound and ancestor-bound seats whose bound case ended until seat-closed, while keeping persistent seats active", () => {
    const home = path.join(scratch, "ended-home");
    const trailPath = trailPathFor(home, "acme");
    writeScratchTrail(trailPath, [
      {
        id: "f-000001",
        kind: "seat-bound",
        caseId: null,
        payload: { seat_id: "s-000001", role: "chief-of-staff", binding: { kind: "all" } },
      },
      {
        id: "f-000002",
        kind: "seat-bound",
        caseId: "c-000001",
        payload: {
          seat_id: "s-000002",
          role: "area",
          binding: { kind: "ancestor", protocol: "area", case_id: "c-000001" },
        },
      },
      {
        id: "f-000003",
        kind: "seat-bound",
        caseId: "c-000002",
        payload: {
          seat_id: "s-000003",
          role: "architect",
          binding: { kind: "field", field: "project", value: "storefront" },
        },
      },
      {
        id: "f-000004",
        kind: "seat-bound",
        caseId: "c-000002",
        payload: {
          seat_id: "s-000004",
          role: "builder",
          binding: { kind: "case", case_id: "c-000002" },
        },
      },
      {
        id: "f-000005",
        kind: "seat-bound",
        caseId: "c-000003",
        payload: {
          seat_id: "s-000005",
          role: "reviewer",
          binding: { kind: "case", case_id: "c-000003" },
        },
      },
      {
        id: "f-000006",
        kind: "case-closed",
        caseId: "c-000002",
        payload: { case_id: "c-000002", state: "closed" },
      },
      {
        id: "f-000007",
        kind: "case-cancelled",
        caseId: "c-000003",
        payload: { case_id: "c-000003", reason: "withdrawn" },
      },
      {
        id: "f-000008",
        kind: "case-closed",
        caseId: "c-000001",
        payload: { case_id: "c-000001", state: "closed" },
      },
      // Close only s-000004; s-000002 (ancestor) and s-000005 (case) remain lingering ended seats.
      {
        id: "f-000009",
        kind: "seat-closed",
        caseId: null,
        payload: { seat_id: "s-000004" },
      },
    ]);

    const state = readTrailSeats(home, "acme");
    expect(state.closedSeats).toEqual([{ seat: "s-000004", role: "builder" }]);
    expect(state.endedSeats).toEqual([
      { seat: "s-000002", role: "area" },
      { seat: "s-000005", role: "reviewer" },
    ]);
    expect(state.seats).toEqual([
      { seat: "s-000001", role: "chief-of-staff" },
      { seat: "s-000002", role: "area" },
      { seat: "s-000003", role: "architect" },
      { seat: "s-000005", role: "reviewer" },
    ]);
  });

  it("parses telar.status/2 with seatKeyErrors and rejects non-status/2 payloads", () => {
    const home = path.join(scratch, "status-home");
    writeScratchTrail(trailPathFor(home, "acme"), [
      {
        id: "f-000001",
        kind: "seat-bound",
        caseId: null,
        payload: { seat_id: "s-000001", role: "chief-of-staff", binding: { kind: "all" } },
      },
    ]);

    const parsed = parseStatusView({
      home,
      stdout: JSON.stringify({
        format: "telar.status/2",
        instances: [
          {
            name: "acme",
            host: "paused",
            seatKeyErrors: [{ case: "c-000009", role: "architect" }],
          },
        ],
      }),
    });
    expect(parsed.seats).toEqual([{ seat: "s-000001", role: "chief-of-staff" }]);
    expect(parsed.closedSeats).toEqual([]);
    expect(parsed.endedSeats).toEqual([]);
    expect(parsed.unseatedDebts).toEqual([{ case: "c-000009", role: "architect" }]);

    expect(() =>
      parseStatusView({ home, stdout: JSON.stringify({ format: "telar.show/1", seats: [] }) }),
    ).toThrow(/not a telar\.status\/2 host view/);
  });
});
