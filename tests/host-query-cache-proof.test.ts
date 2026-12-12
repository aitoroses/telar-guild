import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeAll, describe, expect, inject, it } from "vitest";
import {
  HOST_SIZE_REFERENCE,
  createHostScratch,
  isJsonRecord,
  openingWorld,
  runTelar,
  seatOf,
} from "./lib/host-harness.ts";
import { parseStatusView } from "./lib/trail-seats.ts";

interface CacheRow {
  readonly cache_key: string;
  readonly trail_head_seq: number;
  readonly created_at_ms: number;
  readonly rows_json: string;
}

function readCacheRows(cachePath: string): readonly CacheRow[] {
  const db = new DatabaseSync(cachePath, { readOnly: true });
  try {
    const raw = db
      .prepare(
        "SELECT cache_key, trail_head_seq, created_at_ms, rows_json FROM query_cache ORDER BY cache_key",
      )
      .all();
    return raw.map((row) => ({
      cache_key: String(row["cache_key"]),
      trail_head_seq: Number(row["trail_head_seq"]),
      created_at_ms: Number(row["created_at_ms"]),
      rows_json: String(row["rows_json"]),
    }));
  } finally {
    db.close();
  }
}

function parseQueryRows(stdout: string): readonly Readonly<Record<string, unknown>>[] {
  const parsed: unknown = JSON.parse(stdout);
  if (!isJsonRecord(parsed) || !Array.isArray(parsed["rows"])) {
    throw new Error(`unexpected telar query --json output: ${stdout}`);
  }
  return parsed["rows"].filter(isJsonRecord);
}

const scratch = createHostScratch("host-query-cache-proof-");

describe("guild host: shipped vital-signs view caches in telar query cache", () => {
  let binPath = "";
  let configDir = "";
  let homeDir = "";
  let rootDir = "";
  let env: Readonly<Record<string, string>> = {};
  let cachePath = "";
  let leadSeat = "";
  let coldStdout = "";
  let coldEntry: CacheRow | undefined;
  let coldRowCount = 0;

  const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
    const file = path.join(rootDir, `${name}.json`);
    writeFileSync(file, JSON.stringify(payload), "utf8");
    return runTelar(binPath, ["answer", caseId, file], configDir, homeDir, {
      ...env,
      TELAR_SEAT: `acme/${seat}`,
    });
  };

  beforeAll(async () => {
    binPath = inject("telarBin");
    const world = openingWorld(
      scratch,
      "vital-signs-cache",
      [
        {
          project: "storefront",
          title: "Verify shipped vital-signs view caches in the query cache",
          doneWhen: "Cold vital-signs query writes a cache row and warm run hits it",
          subtraction: "Remove julianday from vital-signs SQL.",
        },
      ],
      inject("checkedRoot"),
      {
        roles: {
          area: { manual: true },
          "chief-of-staff": { manual: true },
          lead: { manual: true },
          architect: { manual: true },
          builder: { manual: true },
          reviewer: { manual: true },
        },
      },
    );
    rootDir = world.root;
    configDir = world.config;
    homeDir = world.home;

    const xdgConfig = path.join(rootDir, "xdg-config");
    const xdgData = path.join(rootDir, "xdg-data");
    const xdgState = path.join(rootDir, "xdg-state");
    mkdirSync(xdgConfig, { recursive: true });
    mkdirSync(xdgData, { recursive: true });
    mkdirSync(xdgState, { recursive: true });
    env = {
      ...world.env,
      XDG_CONFIG_HOME: xdgConfig,
      XDG_DATA_HOME: xdgData,
      XDG_STATE_HOME: xdgState,
    };
    cachePath = path.join(xdgState, "telar", "acme", "query-cache.sqlite");

    const checked = await runTelar(binPath, ["check"], configDir, homeDir, env);
    expect(checked.status, checked.stderr).toBe(0);

    const pass1 = await runTelar(binPath, ["host", "--once"], configDir, homeDir, env);
    expect(pass1.status, pass1.stderr).toBe(0);

    const status1 = await runTelar(binPath, ["status", "--json"], configDir, homeDir, env);
    expect(status1.status, status1.stderr).toBe(0);
    const archSeat = seatOf(parseStatusView(status1), "architect");

    const designRes = await answerJson("c-000002", archSeat, "design", {
      _tag: "Design",
      decisions: [],
      summary: "Remove julianday so vital-signs caches cleanly",
      removes: "julianday date math in cost SQL",
      plan: [{ title: "Use integer epoch-ms SQL", estLines: 80 }],
      estimatedLines: 80,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["vital-signs SQL uses only deterministic pure functions"],
      outOfScope: [],
    });
    expect(designRes.status, `${designRes.stdout}\n${designRes.stderr}`).toBe(0);

    const pass2 = await runTelar(binPath, ["host", "--once"], configDir, homeDir, env);
    expect(pass2.status, pass2.stderr).toBe(0);

    const status2 = await runTelar(binPath, ["status", "--json"], configDir, homeDir, env);
    expect(status2.status, status2.stderr).toBe(0);
    leadSeat = seatOf(parseStatusView(status2), "lead");

    const replay = await runTelar(binPath, ["replay"], configDir, homeDir, env);
    expect(replay.status, replay.stderr).toBe(0);
    expect(replay.stdout).toMatch(/^REPLAY_OK /);
  });

  it("creates one query_cache row on the cold shipped vital-signs run", async () => {
    expect(existsSync(cachePath)).toBe(false);

    const cold = await runTelar(
      binPath,
      ["query", "vital-signs", "--json"],
      configDir,
      homeDir,
      env,
    );
    expect(cold.status, `${cold.stdout}\n${cold.stderr}`).toBe(0);
    coldStdout = cold.stdout;

    const rows = parseQueryRows(coldStdout);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((r) => r["measure"] === "wait-by-role")).toBe(true);
    coldRowCount = rows.length;

    expect(existsSync(cachePath)).toBe(true);
    const cacheRows = readCacheRows(cachePath);
    expect(cacheRows).toHaveLength(1);
    coldEntry = cacheRows[0];
    expect(coldEntry?.trail_head_seq ?? 0).toBeGreaterThan(0);
    expect(coldEntry?.created_at_ms ?? 0).toBeGreaterThan(0);
  });

  it("hits the query cache on the warm run with byte-identical output and unchanged created_at_ms", async () => {
    expect(coldEntry).toBeDefined();

    const warm = await runTelar(
      binPath,
      ["query", "vital-signs", "--json"],
      configDir,
      homeDir,
      env,
    );
    expect(warm.status, `${warm.stdout}\n${warm.stderr}`).toBe(0);
    expect(warm.stdout).toBe(coldStdout);

    const cacheRows = readCacheRows(cachePath);
    expect(cacheRows).toHaveLength(1);
    expect(cacheRows[0]).toEqual(coldEntry);
  });

  it("invalidates the cached vital-signs row when a new fact is appended to the trail", async () => {
    expect(coldEntry).toBeDefined();

    const goRes = await answerJson("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] });
    expect(goRes.status, `${goRes.stdout}\n${goRes.stderr}`).toBe(0);

    const replay = await runTelar(binPath, ["replay"], configDir, homeDir, env);
    expect(replay.status, replay.stderr).toBe(0);
    expect(replay.stdout).toMatch(/^REPLAY_OK /);

    const refreshed = await runTelar(
      binPath,
      ["query", "vital-signs", "--json"],
      configDir,
      homeDir,
      env,
    );
    expect(refreshed.status, `${refreshed.stdout}\n${refreshed.stderr}`).toBe(0);
    const refreshedRows = parseQueryRows(refreshed.stdout);
    expect(refreshedRows.length).toBeGreaterThan(coldRowCount);

    const cacheRows = readCacheRows(cachePath);
    expect(cacheRows).toHaveLength(1);
    const latest = cacheRows[0];
    expect(latest?.trail_head_seq ?? 0).toBeGreaterThan(coldEntry?.trail_head_seq ?? 0);
    expect(latest?.cache_key).not.toBe(coldEntry?.cache_key);
  });
});
