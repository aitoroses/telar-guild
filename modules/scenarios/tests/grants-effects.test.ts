import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { compile, fields, installation, protocol, role, step, t } from "telar/spec";
import { stdActions } from "telar/std";
import { describe, expect, inject, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import { guildInstallation } from "../../protocols/index.ts";
import { guildRosterGrants, guildWorld } from "../../world/index.ts";

const COMPLETED_ACTIONS_QUERY = "completed-actions";
const COMPLETED_ACTIONS_SQL =
  "SELECT payload FROM facts WHERE kind = 'action-completed' ORDER BY seq ASC";
// The trail's fsyncs on a CI disk wait behind the job's unflushed writes (cache restore, the
// telar link) and took 1.4-1.6 s there. tmpfs has no writeback, so they return at once.
const SCRATCH = existsSync("/dev/shm") ? "/dev/shm" : tmpdir();

interface CliResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function runTelarAsync(
  binPath: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  input?: string,
): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(binPath, [...args], { cwd, env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
    if (input !== undefined) {
      child.stdin.write(input);
    }
    child.stdin.end();
  });
}

interface ActionCompletedFact {
  readonly case_id: string;
  readonly request: string;
  readonly action: string;
  readonly ok: boolean;
  readonly code?: string;
  readonly output: unknown;
}

function parseCompletedFact(raw: unknown): ActionCompletedFact {
  if (
    typeof raw !== "object" ||
    raw === null ||
    !("case_id" in raw) ||
    !("request" in raw) ||
    !("action" in raw) ||
    !("ok" in raw) ||
    !("output" in raw) ||
    typeof raw.case_id !== "string" ||
    typeof raw.request !== "string" ||
    typeof raw.action !== "string" ||
    typeof raw.ok !== "boolean"
  ) {
    throw new Error("malformed action-completed payload");
  }
  const code = "code" in raw && typeof raw.code === "string" ? raw.code : undefined;
  return {
    case_id: raw.case_id,
    request: raw.request,
    action: raw.action,
    ok: raw.ok,
    ...(code !== undefined ? { code } : {}),
    output: raw.output,
  };
}

async function readCompletedActions(
  binPath: string,
  installDir: string,
  env: NodeJS.ProcessEnv,
): Promise<ActionCompletedFact[]> {
  const shown = await runTelarAsync(
    binPath,
    ["query", "--json", COMPLETED_ACTIONS_QUERY],
    installDir,
    env,
  );
  expect(shown.status, shown.stderr).toBe(0);
  const parsed: unknown = JSON.parse(shown.stdout);
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("rows" in parsed) ||
    !Array.isArray(parsed.rows)
  ) {
    throw new Error("expected telar query to print a rows array");
  }
  return parsed.rows.map((row: unknown) => {
    if (typeof row !== "object" || row === null || !("payload" in row)) {
      throw new Error("expected a payload column");
    }
    if (typeof row.payload !== "string") {
      throw new Error("expected string payload column");
    }
    return parseCompletedFact(JSON.parse(row.payload));
  });
}

const proc = (args: readonly string[]) => ({
  protocol: "proc",
  data: { executable: "git", args },
});

function buildActionHarnessSpec() {
  const lead = role("lead", { view: "all" });

  const procData = fields({
    executable: t.string({ nonEmpty: true }),
    args: t.array(t.string()),
  });
  const procProto = protocol("proc", {
    states: ["open", "done"],
    start: "open",
    final: ["done"],
    data: procData,
    steps: [
      step("run", {
        from: "open",
        to: "done",
        then: [
          stdActions.process({
            executable: procData.executable,
            args: procData.args,
          }),
        ],
      }),
    ],
  });

  const grants = guildRosterGrants(testConfig(), {
    extraProcess: [{ executable: "git", args: ["--version"] }],
  });
  const stdOnlyGrants =
    grants["telar.std"] !== undefined ? { "telar.std": grants["telar.std"] } : {};

  const { brief: _brief, ...leadRole } = lead;
  return compile(
    installation({
      name: "guild-grants",
      roles: [leadRole],
      classes: [],
      root: procProto,
      protocols: [procProto],
      roster: { seating: {}, caps: {}, grants: stdOnlyGrants },
    }),
  );
}

describe("guild scoped grants and process effects (telar#125)", () => {
  it("derives telar.std network grants for the GitHub API and production endpoints, and keeps gh out of std process grants", () => {
    const cfg = testConfig();
    const compiled = guildInstallation(cfg, { world: guildWorld(cfg) });
    const stdGrants = compiled.roster.grants["telar.std"];
    expect(stdGrants?.network).toEqual([
      {
        scheme: "https",
        authority: "api.github.com",
        methods: ["GET"],
        pathPrefixes: ["/repos/"],
      },
      {
        scheme: "https",
        authority: "api.example.invalid",
        methods: ["GET"],
        pathPrefixes: ["/health"],
      },
    ]);
    expect(stdGrants?.process?.some((p) => p.executable === "gh")).toBe(false);
  });

  it("runs std actions only as guild's telar.std grants allow, via telar host on the pinned binary", async () => {
    const binPath = inject("telarBin");
    const dir = mkdtempSync(path.join(SCRATCH, "guild-f125-grants-"));
    try {
      const installDir = path.join(dir, "install");
      mkdirSync(installDir, { recursive: true });

      const harnessSpec = buildActionHarnessSpec();
      writeFileSync(
        path.join(installDir, "installation.ts"),
        `import { defineInstallation, defineView, type TelarSpecV1 } from "telar/spec";
import { stdActions } from "telar/std";

export const spec = ${JSON.stringify(harnessSpec)} as TelarSpecV1;
const completedActions = defineView({
  name: ${JSON.stringify(COMPLETED_ACTIONS_QUERY)},
  summary: "Completed action facts in seq order",
  sql: ${JSON.stringify(COMPLETED_ACTIONS_SQL)},
  row: { "~standard": { version: 1, vendor: "guild-test", validate: (value) => ({ value }) } },
  columns: { payload: "title" },
  show: ["payload"],
  empty: "no completed actions",
});
const installation = defineInstallation({
  name: "guild-grants",
  spec: () => spec,
  capabilities: ["process"],
  views: [completedActions],
  actions: [stdActions.process],
});
export const declare = installation.declare;
export const call = installation.call;
export { installation as "guild-grants" };
`,
        "utf8",
      );
      writeFileSync(
        path.join(installDir, "telar.config.ts"),
        `import { spec } from "./installation.ts";\n\nexport default { name: "guild-grants", spec };\n`,
        "utf8",
      );

      const xdgConfig = path.join(dir, "xdg-config");
      const xdgData = path.join(dir, "xdg-data");
      const xdgState = path.join(dir, "xdg-state");
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        XDG_CONFIG_HOME: xdgConfig,
        XDG_DATA_HOME: xdgData,
        XDG_STATE_HOME: xdgState,
      };

      const updated = await runTelarAsync(binPath, ["update"], installDir, env);
      expect(updated.status, updated.stderr).toBe(0);
      const checked = await runTelarAsync(binPath, ["check"], installDir, env);
      expect(checked.status, checked.stderr).toBe(0);
      const initHost = await runTelarAsync(binPath, ["host", "--once"], installDir, env);
      expect(initHost.status, initHost.stderr).toBe(0);

      const initialCases: unknown[] = [];
      const runStepActions = async (
        opens: readonly { readonly protocol: string; readonly data: Record<string, unknown> }[],
      ): Promise<ActionCompletedFact[]> => {
        const before = new Set(
          (await readCompletedActions(binPath, installDir, env)).map((fact) => fact.case_id),
        );
        for (const { protocol: name, data } of opens) {
          initialCases.push({
            kind: "open",
            protocol: name,
            scope: `step-${initialCases.length}`,
            data,
          });
        }
        writeFileSync(
          path.join(installDir, "telar.config.ts"),
          `import { spec } from "./installation.ts";\n\nexport default { name: "guild-grants", spec, initialCases: ${JSON.stringify(initialCases)} };\n`,
          "utf8",
        );
        const hosted = await runTelarAsync(binPath, ["host", "--once"], installDir, env);
        expect(hosted.status, hosted.stderr).toBe(0);
        const opened = (await readCompletedActions(binPath, installDir, env))
          .filter((fact) => !before.has(fact.case_id))
          .toSorted((left, right) => left.case_id.localeCompare(right.case_id));
        expect(opened).toHaveLength(opens.length);
        return opened;
      };

      const results = await runStepActions([proc(["status"]), proc(["--version"])]);
      expect(results).toMatchObject([
        { ok: false, code: "GRANT_REFUSED" },
        { ok: true, output: { exitCode: 0 } },
      ]);

      const replayed = await runTelarAsync(binPath, ["replay"], installDir, env);
      expect(replayed.status, replayed.stderr).toBe(0);
      expect(replayed.stdout).toContain("REPLAY_OK");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
