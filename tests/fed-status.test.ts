import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { DAILY_STATUS_SQL } from "../modules/queries/index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const CLI_PATH = path.join(REPO_ROOT, "bin", "guild-fed-status.mjs");

function readField(obj: unknown, key: string): unknown {
  return typeof obj === "object" && obj !== null ? Reflect.get(obj, key) : undefined;
}

function createTrail(
  trailPath: string,
  facts: readonly {
    readonly atMs: number;
    readonly kind: string;
    readonly caseId: string | null;
    readonly payload: Readonly<Record<string, unknown>>;
  }[],
): void {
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
       VALUES ('b1', ?, ?, ?, ?, 'spec-1', 'telar', NULL, 'test', ?)`,
    );
    facts.forEach((f, idx) => {
      insert.run(
        `f-${String(idx + 1).padStart(6, "0")}`,
        f.atMs,
        f.kind,
        f.caseId,
        JSON.stringify(f.payload),
      );
    });
  } finally {
    db.close();
  }
}

async function holdExclusiveLock(lockPath: string): Promise<() => void> {
  mkdirSync(path.dirname(lockPath), { recursive: true });
  writeFileSync(lockPath, "");
  const child: ChildProcess = spawn(
    "python3",
    [
      "-I",
      "-c",
      [
        "import fcntl, sys, time",
        "f = open(sys.argv[1], 'r+b')",
        "fcntl.flock(f.fileno(), fcntl.LOCK_EX)",
        "sys.stdout.write('LOCKED\\n')",
        "sys.stdout.flush()",
        "time.sleep(30)",
      ].join("\n"),
      lockPath,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  await new Promise<void>((resolve, reject) => {
    let out = "";
    const timer = setTimeout(() => reject(new Error("timed out waiting for lock holder")), 5000);
    child.stdout?.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
      if (out.includes("LOCKED")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`lock holder exited early with code ${String(code)}`));
    });
  });
  return () => {
    child.kill("SIGKILL");
  };
}

describe("bin/guild-fed-status.mjs", () => {
  it("keeps its embedded daily-status SQL identical to modules/queries DAILY_STATUS_SQL", () => {
    const sql = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { FED_DAILY_STATUS_SQL } from ${JSON.stringify(CLI_PATH)}; process.stdout.write(FED_DAILY_STATUS_SQL);`,
      ],
      { encoding: "utf8" },
    );
    expect(sql).toBe(DAILY_STATUS_SQL);
  });

  it("scans multiple XDG installations read-only, reports JSON and Markdown, distinguishes today vs total UTC spend, and alerts on stopped hosts with waiting work", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "guild-fed-status-"));
    const xdgConfig = path.join(root, "config");
    const xdgData = path.join(root, "data");
    const xdgState = path.join(root, "state");
    let releaseLock: (() => void) | undefined;
    const betaDataDir = path.join(xdgData, "telar", "inst-beta");
    const betaTrailPath = path.join(betaDataDir, "trail.sqlite");

    try {
      const nowMs = Date.now();
      const d = new Date(nowMs);
      const todayStartMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
      const yesterdayMs = todayStartMs - 3_600_000;
      const todayMs = todayStartMs + 60_000;
      const yesterdayIso = new Date(yesterdayMs).toISOString();
      const todayIso = new Date(todayMs).toISOString();

      // 1. inst-alpha: running host (live flock), waiting-on-you brief + open outcome + yesterday & today spend
      const alphaConfigDir = path.join(xdgConfig, "telar", "inst-alpha");
      mkdirSync(alphaConfigDir, { recursive: true });
      writeFileSync(
        path.join(alphaConfigDir, "host.json"),
        JSON.stringify({ format: "telar.home/1", name: "inst-alpha", configDir: "/cfg/alpha" }),
      );
      const alphaStateDir = path.join(xdgState, "telar", "inst-alpha");
      mkdirSync(alphaStateDir, { recursive: true });
      writeFileSync(
        path.join(alphaStateDir, "last-pass.json"),
        JSON.stringify({ lastPassAt: todayMs }),
      );
      releaseLock = await holdExclusiveLock(path.join(alphaStateDir, "host.lock"));

      createTrail(path.join(xdgData, "telar", "inst-alpha", "trail.sqlite"), [
        {
          atMs: yesterdayMs,
          kind: "case-opened",
          caseId: "c-000001",
          payload: { protocol: "area", data: { area: "core" } },
        },
        {
          atMs: yesterdayMs + 10,
          kind: "seat-bound",
          caseId: null,
          payload: { seat_id: "s-cos", role: "chief-of-staff", binding: { kind: "all" } },
        },
        {
          atMs: yesterdayMs + 20,
          kind: "case-opened",
          caseId: "c-000002",
          payload: {
            protocol: "conversation",
            parent: "c-000001",
            data: { kind: "subject", area: "core", title: "Approve release" },
          },
        },
        {
          atMs: todayMs,
          kind: "step-taken",
          caseId: "c-000002",
          payload: { from: "open", to: "waiting-on-you", step: "ask" },
        },
        {
          atMs: yesterdayMs + 30,
          kind: "case-opened",
          caseId: "c-000003",
          payload: {
            protocol: "outcome",
            parent: "c-000002",
            scope: "svc",
            data: { project: "svc", title: "Ship status CLI" },
          },
        },
        {
          atMs: todayMs + 10,
          kind: "step-taken",
          caseId: "c-000003",
          payload: { from: "ordered", to: "building", step: "go" },
        },
        {
          atMs: yesterdayMs + 40,
          kind: "case-opened",
          caseId: "c-000004",
          payload: { protocol: "reading", parent: "c-000003", data: { project: "svc" } },
        },
        // Open split-part child outcome c-000005 under c-000003 with child reading c-000006
        {
          atMs: todayMs + 2,
          kind: "case-opened",
          caseId: "c-000005",
          payload: {
            protocol: "outcome",
            parent: "c-000003",
            scope: "svc",
            data: { project: "svc", title: "Split slice A" },
          },
        },
        {
          atMs: todayMs + 3,
          kind: "case-opened",
          caseId: "c-000006",
          payload: { protocol: "reading", parent: "c-000005", data: { project: "svc" } },
        },
        // Closed split-part child outcome c-000007 under c-000003 with child reading c-000008
        {
          atMs: yesterdayMs + 42,
          kind: "case-opened",
          caseId: "c-000007",
          payload: {
            protocol: "outcome",
            parent: "c-000003",
            scope: "svc",
            data: { project: "svc", title: "Closed split slice B" },
          },
        },
        {
          atMs: yesterdayMs + 43,
          kind: "case-opened",
          caseId: "c-000008",
          payload: { protocol: "reading", parent: "c-000007", data: { project: "svc" } },
        },
        {
          atMs: yesterdayMs + 44,
          kind: "case-closed",
          caseId: "c-000007",
          payload: { case_id: "c-000007", state: "closed" },
        },
        {
          atMs: yesterdayMs + 50,
          kind: "seat-bound",
          caseId: null,
          payload: {
            seat_id: "s-b",
            role: "builder",
            binding: { kind: "case", case_id: "c-000003" },
          },
        },
        {
          atMs: yesterdayMs + 60,
          kind: "seat-bound",
          caseId: null,
          payload: {
            seat_id: "s-r",
            role: "reviewer",
            binding: { kind: "case", case_id: "c-000004" },
          },
        },
        {
          atMs: todayMs + 4,
          kind: "seat-bound",
          caseId: null,
          payload: {
            seat_id: "s-r6",
            role: "reviewer",
            binding: { kind: "case", case_id: "c-000006" },
          },
        },
        {
          atMs: yesterdayMs + 62,
          kind: "seat-bound",
          caseId: null,
          payload: {
            seat_id: "s-r8",
            role: "reviewer",
            binding: { kind: "case", case_id: "c-000008" },
          },
        },
        // Yesterday work on builder ($1.50) — excluded from todayUsd, included in totalUsd and outcome usd
        {
          atMs: yesterdayMs + 70,
          kind: "work-recorded",
          caseId: null,
          payload: { seat_id: "s-b", ended_at: yesterdayIso, evidence: { readings: { usd: 1.5 } } },
        },
        // Yesterday work on closed split child reading ($0.40) — rolls into parent c-000003 and svc total without duplication
        {
          atMs: yesterdayMs + 75,
          kind: "work-recorded",
          caseId: null,
          payload: {
            seat_id: "s-r8",
            ended_at: yesterdayIso,
            evidence: { readings: { usd: 0.4 } },
          },
        },
        // Today work on reviewer ($0.75) with ended_at — included in todayUsd, totalUsd, and outcome usd
        {
          atMs: todayMs + 20,
          kind: "work-recorded",
          caseId: null,
          payload: { seat_id: "s-r", ended_at: todayIso, evidence: { readings: { usd: 0.75 } } },
        },
        // Today work on open split child reading ($0.30) — rolls into c-000005 AND parent c-000003 without duplicating svc total
        {
          atMs: todayMs + 25,
          kind: "work-recorded",
          caseId: null,
          payload: { seat_id: "s-r6", ended_at: todayIso, evidence: { readings: { usd: 0.3 } } },
        },
        // Today work on chief-of-staff ($0.20) with no ended_at (falls back to at_ms)
        {
          atMs: todayMs + 30,
          kind: "work-recorded",
          caseId: null,
          payload: { seat_id: "s-cos", evidence: { readings: { usd: 0.2 } } },
        },
      ]);

      // 2. inst-beta: stopped host with escalated outcome + strictly read-only trail dir/file
      const betaConfigDir = path.join(xdgConfig, "telar", "inst-beta");
      mkdirSync(betaConfigDir, { recursive: true });
      writeFileSync(
        path.join(betaConfigDir, "host.json"),
        JSON.stringify({ format: "telar.home/1", name: "inst-beta", configDir: "/cfg/beta" }),
      );
      const betaStateDir = path.join(xdgState, "telar", "inst-beta");
      mkdirSync(betaStateDir, { recursive: true });
      writeFileSync(path.join(betaStateDir, "host.lock"), "");
      writeFileSync(
        path.join(betaStateDir, "last-pass.json"),
        JSON.stringify({ lastPassAt: yesterdayMs }),
      );
      createTrail(betaTrailPath, [
        {
          atMs: yesterdayMs,
          kind: "case-opened",
          caseId: "c-000001",
          payload: {
            protocol: "outcome",
            scope: "api",
            data: { project: "api", title: "Recover CI flake" },
          },
        },
        {
          atMs: todayMs + 5,
          kind: "step-taken",
          caseId: "c-000001",
          payload: { from: "ci-failed", to: "escalated", step: "loop-escalate" },
        },
        {
          atMs: yesterdayMs + 10,
          kind: "seat-bound",
          caseId: null,
          payload: {
            seat_id: "s-lead",
            role: "lead",
            binding: { kind: "field", field: "project", value: "api" },
          },
        },
        {
          atMs: todayMs + 15,
          kind: "work-recorded",
          caseId: null,
          payload: { seat_id: "s-lead", ended_at: todayIso, evidence: { readings: { usd: 0.5 } } },
        },
      ]);
      // Lock trail file and directory read-only to prove zero writes or lock file creation.
      chmodSync(betaTrailPath, 0o444);
      chmodSync(betaDataDir, 0o555);

      // 3. inst-missing: registered host.json with no trail.sqlite
      const missingConfigDir = path.join(xdgConfig, "telar", "inst-missing");
      mkdirSync(missingConfigDir, { recursive: true });
      writeFileSync(
        path.join(missingConfigDir, "host.json"),
        JSON.stringify({ format: "telar.home/1", name: "inst-missing" }),
      );

      // 4. inst-corrupt: registered host.json with corrupt trail.sqlite
      const corruptConfigDir = path.join(xdgConfig, "telar", "inst-corrupt");
      mkdirSync(corruptConfigDir, { recursive: true });
      writeFileSync(
        path.join(corruptConfigDir, "host.json"),
        JSON.stringify({ format: "telar.home/1", name: "inst-corrupt" }),
      );
      const corruptTrail = path.join(xdgData, "telar", "inst-corrupt", "trail.sqlite");
      mkdirSync(path.dirname(corruptTrail), { recursive: true });
      writeFileSync(corruptTrail, "not a valid sqlite database");

      const env = {
        ...process.env,
        XDG_CONFIG_HOME: xdgConfig,
        XDG_DATA_HOME: xdgData,
        XDG_STATE_HOME: xdgState,
      };

      const jsonRaw = execFileSync(process.execPath, [CLI_PATH, "--json"], {
        env,
        encoding: "utf8",
      });
      const parsed: unknown = JSON.parse(jsonRaw);

      expect(parsed).toMatchObject({
        format: "guild.fed-status/1",
        needsUser: [
          {
            installation: "inst-beta",
            case: "c-000001",
            protocol: "outcome",
            project: "api",
            state: "escalated",
            title: "Recover CI flake",
            at: todayMs + 5,
          },
          {
            installation: "inst-alpha",
            case: "c-000002",
            protocol: "conversation",
            project: null,
            state: "waiting-on-you",
            title: "Approve release",
            at: todayMs,
          },
        ],
        flowing: [
          {
            installation: "inst-alpha",
            project: "svc",
            case: "c-000003",
            state: "building",
            title: "Ship status CLI",
            at: todayMs + 10,
            usd: 2.95,
          },
          {
            installation: "inst-beta",
            project: "api",
            case: "c-000001",
            state: "escalated",
            title: "Recover CI flake",
            at: todayMs + 5,
            usd: 0,
          },
          {
            installation: "inst-alpha",
            project: "svc",
            case: "c-000005",
            state: "ordered",
            title: "Split slice A",
            at: todayMs + 2,
            usd: 0.3,
          },
        ],
        spend: [
          { installation: "inst-alpha", project: "svc", todayUsd: 1.05, totalUsd: 2.95 },
          { installation: "inst-alpha", project: null, todayUsd: 0.2, totalUsd: 0.2 },
          { installation: "inst-beta", project: "api", todayUsd: 0.5, totalUsd: 0.5 },
        ],
        totals: { todayUsd: 1.75, totalUsd: 3.65 },
      });
      const hostsVal: unknown =
        typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, "hosts") : null;
      expect(Array.isArray(hostsVal)).toBe(true);
      if (Array.isArray(hostsVal)) {
        expect(hostsVal).toHaveLength(4);
        expect(hostsVal[0]).toEqual({
          installation: "inst-alpha",
          configDir: "/cfg/alpha",
          status: "running",
          lastPassAt: todayMs,
          trailStatus: "ok",
          waitingWorkCount: 3,
          alert: null,
        });
        expect(hostsVal[1]).toEqual({
          installation: "inst-beta",
          configDir: "/cfg/beta",
          status: "stopped",
          lastPassAt: yesterdayMs,
          trailStatus: "ok",
          waitingWorkCount: 1,
          alert: "stopped host has 1 waiting item (1 needs-user, 1 open-outcome)",
        });
        expect(hostsVal[2]).toMatchObject({
          installation: "inst-corrupt",
          status: "stopped",
          trailStatus: "error",
          alert: null,
        });
        expect(hostsVal[3]).toEqual({
          installation: "inst-missing",
          configDir: null,
          status: "stopped",
          lastPassAt: null,
          trailStatus: "missing",
          trailError: "trail.sqlite not found",
          waitingWorkCount: 0,
          alert: null,
        });
      }

      // Missing trail was never created.
      expect(existsSync(path.join(xdgData, "telar", "inst-missing", "trail.sqlite"))).toBe(false);

      // Markdown output includes all four sections, alert, and formatted USD.
      const md = execFileSync(process.execPath, [CLI_PATH], { env, encoding: "utf8" });
      expect(md).toContain("## Needs you");
      expect(md).toContain("Approve release");
      expect(md).toContain("Recover CI flake");
      expect(md).toContain("## Flowing");
      expect(md).toContain("Ship status CLI");
      expect(md).toContain("$2.95");
      expect(md).toContain("## Hosts");
      expect(md).toContain("| inst-alpha | running |");
      expect(md).toContain("ALERT: stopped host has 1 waiting item");
      expect(md).toContain("## Spend");
      expect(md).toContain("**$1.75**");
      expect(md).toContain("**$3.65**");

      // F3: When python3 is unavailable on PATH while host.lock exists, liveness reports "unknown"
      // with livenessReason and NEVER emits a false stopped-host alert (even with waiting work).
      // Missing host.lock (inst-missing / inst-corrupt) still reports "stopped" with zero subprocesses.
      const envNoPython = {
        ...env,
        PATH: "",
      };
      const unknownJsonRaw = execFileSync(process.execPath, [CLI_PATH, "--json"], {
        env: envNoPython,
        encoding: "utf8",
      });
      const unknownParsed: unknown = JSON.parse(unknownJsonRaw);
      const unknownHosts: unknown =
        typeof unknownParsed === "object" && unknownParsed !== null
          ? Reflect.get(unknownParsed, "hosts")
          : null;
      expect(Array.isArray(unknownHosts)).toBe(true);
      if (Array.isArray(unknownHosts)) {
        expect(unknownHosts[0]).toMatchObject({
          installation: "inst-alpha",
          status: "unknown",
          waitingWorkCount: 3,
          alert: null,
        });
        expect(String(readField(unknownHosts[0], "livenessReason"))).toContain("python3 not found");
        expect(unknownHosts[1]).toMatchObject({
          installation: "inst-beta",
          status: "unknown",
          waitingWorkCount: 1,
          alert: null,
        });
        expect(String(readField(unknownHosts[1], "livenessReason"))).toContain("python3 not found");
        expect(unknownHosts[3]).toMatchObject({
          installation: "inst-missing",
          status: "stopped",
          alert: null,
        });
      }
      const unknownMd = execFileSync(process.execPath, [CLI_PATH], {
        env: envNoPython,
        encoding: "utf8",
      });
      expect(unknownMd).toContain("| inst-beta | unknown (python3 not found");
      expect(unknownMd).not.toContain("ALERT: stopped host");

      // F3: When host.lock exists but cannot be opened (mode 0000), liveness reports "unknown" with no stopped-host alert.
      const betaLockPath = path.join(betaStateDir, "host.lock");
      chmodSync(betaLockPath, 0o000);
      try {
        const unreadableRaw = execFileSync(process.execPath, [CLI_PATH, "--json"], {
          env,
          encoding: "utf8",
        });
        const unreadableParsed: unknown = JSON.parse(unreadableRaw);
        const unreadableHosts: unknown =
          typeof unreadableParsed === "object" && unreadableParsed !== null
            ? Reflect.get(unreadableParsed, "hosts")
            : null;
        expect(Array.isArray(unreadableHosts)).toBe(true);
        if (Array.isArray(unreadableHosts)) {
          expect(unreadableHosts[1]).toMatchObject({
            installation: "inst-beta",
            status: "unknown",
            waitingWorkCount: 1,
            alert: null,
          });
          expect(String(readField(unreadableHosts[1], "livenessReason"))).toContain(
            "open host.lock failed",
          );
        }
      } finally {
        chmodSync(betaLockPath, 0o644);
      }

      // F3: When host.lock sits inside a non-searchable state dir (mode 0000 -> EACCES on statSync),
      // liveness reports "unknown" before spawning python3 and NEVER emits a stopped-host alert.
      chmodSync(betaStateDir, 0o000);
      try {
        const inaccessibleRaw = execFileSync(process.execPath, [CLI_PATH, "--json"], {
          env,
          encoding: "utf8",
        });
        const inaccessibleParsed: unknown = JSON.parse(inaccessibleRaw);
        const inaccessibleHosts: unknown =
          typeof inaccessibleParsed === "object" && inaccessibleParsed !== null
            ? Reflect.get(inaccessibleParsed, "hosts")
            : null;
        expect(Array.isArray(inaccessibleHosts)).toBe(true);
        if (Array.isArray(inaccessibleHosts)) {
          expect(inaccessibleHosts[1]).toMatchObject({
            installation: "inst-beta",
            status: "unknown",
            waitingWorkCount: 1,
            alert: null,
          });
          expect(String(readField(inaccessibleHosts[1], "livenessReason"))).toContain(
            "stat host.lock failed",
          );
        }
      } finally {
        chmodSync(betaStateDir, 0o755);
      }
    } finally {
      releaseLock?.();
      try {
        chmodSync(betaDataDir, 0o755);
        chmodSync(betaTrailPath, 0o644);
      } catch {
        // ignore cleanup chmod error
      }
      rmSync(root, { recursive: true, force: true });
    }
  });
});
