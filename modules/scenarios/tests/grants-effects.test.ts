import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { existsSync, readFileSync } from "node:fs";

function dirty(): string {
  if (!existsSync("/proc/meminfo")) return "";
  const info = readFileSync("/proc/meminfo", "utf8");
  const kb = (key: string) => /^(\w+):\s+(\d+)/m.exec(info.split("\n").find((l) => l.startsWith(`${key}:`)) ?? "")?.[2] ?? "?";
  return ` dirty=${kb("Dirty")}kB wb=${kb("Writeback")}kB`;
}
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  action,
  compile,
  contract,
  defineClass,
  fields,
  installation,
  protocol,
  role,
  step,
  t,
} from "telar/spec";
import { describe, expect, inject, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import { admitGuildGrants, guildInstallation, guildRosterGrants } from "../../protocols/index.ts";

const EXPECTED_TOKEN = "guild-secret-token";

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
    const t0 = performance.now();
    const child = spawn(binPath, [...args], { cwd, env });
    child.on("close", () =>
      process.stderr.write(
        `W32T ${args.slice(0, 2).join(" ")} ${(performance.now() - t0).toFixed(0)}ms${dirty()}\n`,
      ),
    );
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

function runGit(cwd: string, args: readonly string[]): string {
  const t0 = performance.now();
  try {
    return runGitInner(cwd, args);
  } finally {
    process.stderr.write(`W32T git ${args[0] ?? ""} ${(performance.now() - t0).toFixed(0)}ms${dirty()}\n`);
  }
}

function runGitInner(cwd: string, args: readonly string[]): string {
  return execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    },
  }).trim();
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

function readCompletedActions(trailPath: string): ActionCompletedFact[] {
  const t0 = performance.now();
  try {
    return readCompletedActionsInner(trailPath);
  } finally {
    process.stderr.write(`W32T sqlite ${(performance.now() - t0).toFixed(0)}ms${dirty()}\n`);
  }
}

function readCompletedActionsInner(trailPath: string): ActionCompletedFact[] {
  const db = new DatabaseSync(trailPath, { readOnly: true });
  try {
    const rows = db
      .prepare("SELECT payload FROM facts WHERE kind = 'action-completed' ORDER BY seq ASC")
      .all();
    return rows.map((row) => {
      const payload = row["payload"];
      if (typeof payload !== "string") {
        throw new Error("expected string payload column");
      }
      const parsed: unknown = JSON.parse(payload);
      return parseCompletedFact(parsed);
    });
  } finally {
    db.close();
  }
}

interface MockGithubState {
  checkStatus: "in_progress" | "completed";
  checkConclusion: "success" | "failure";
  prHead: string;
  mergeCalls: number;
  authorizedRequests: number;
}

async function startMockGithub(state: MockGithubState): Promise<{
  readonly authority: string;
  readonly close: () => Promise<void>;
}> {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const method = req.method ?? "GET";
    const url = req.url ?? "/";
    if (req.headers.authorization === `Bearer ${EXPECTED_TOKEN}`) {
      state.authorizedRequests += 1;
    }
    let body = "";
    req.on("data", (chunk: Buffer) => {
      body += chunk.toString("utf8");
    });
    req.on("end", () => {
      if (url === "/repos/team/api-service/pulls/12" && method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            number: 12,
            state: "open",
            head: { sha: state.prHead, ref: "feat/guild-slice" },
          }),
        );
        return;
      }
      if (
        url === `/repos/team/api-service/commits/${state.prHead}/check-runs` &&
        method === "GET"
      ) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            check_runs: [
              {
                name: "deploy-smoke",
                status: state.checkStatus,
                conclusion: state.checkStatus === "completed" ? state.checkConclusion : null,
              },
            ],
          }),
        );
        return;
      }
      if (url === `/repos/team/api-service/commits/${state.prHead}/status` && method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ statuses: [] }));
        return;
      }
      if (url === "/repos/team/api-service/pulls/12/merge" && method === "PUT") {
        if (req.headers.authorization !== `Bearer ${EXPECTED_TOKEN}`) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ message: "missing bearer token" }));
          return;
        }
        state.mergeCalls += 1;
        const parsed: unknown = JSON.parse(body);
        const sha =
          typeof parsed === "object" &&
          parsed !== null &&
          "sha" in parsed &&
          typeof parsed.sha === "string"
            ? parsed.sha
            : "";
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ merged: true, sha, message: "merged" }));
        return;
      }
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (addr === null || typeof addr === "string") {
    throw new Error("expected TCP address");
  }
  return {
    authority: `127.0.0.1:${String(addr.port)}`,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

const proc = (grantee: string) => ({
  protocol: "proc",
  data: { grantee, executable: "git", args: ["--version"] },
});

function buildActionHarnessSpec(authority: string) {
  const lead = role("lead", { view: "all" });
  const ops = defineClass("ops", { authorized: [lead] });
  const actionOut = contract("action-out", { ok: t.boolean() });
  const readingPin = t.struct({
    branch: t.string({ nonEmpty: true }),
    head: t.string({ nonEmpty: true }),
  });

  const runProc = action("telar.process", {
    input: contract("proc-in", {
      grantee: t.string({ nonEmpty: true }),
      executable: t.string({ nonEmpty: true }),
      args: t.array(t.string()),
    }),
    output: actionOut,
  });
  const runPush = action("telar.git-push", {
    input: contract("push-in", {
      grantee: t.string({ nonEmpty: true }),
      repoDir: t.string({ nonEmpty: true }),
      repo: t.string({ nonEmpty: true }),
      branch: t.string({ nonEmpty: true }),
      force: t.boolean(),
      openReadingHeads: t.array(readingPin),
    }),
    output: actionOut,
  });
  const runMerge = action("telar.github-merge", {
    input: contract("merge-in", {
      grantee: t.string({ nonEmpty: true }),
      repo: t.string({ nonEmpty: true }),
      pr: t.number({ integer: true, min: 1 }),
      head: t.string({ nonEmpty: true }),
      requiredChecks: t.array(t.string({ nonEmpty: true })),
      requiredReadings: t.number({ integer: true, min: 0 }),
      readingHeads: t.array(t.string({ nonEmpty: true })),
      apiScheme: t.string({ nonEmpty: true }),
      apiAuthority: t.string({ nonEmpty: true }),
      secretRef: t.string({ nonEmpty: true }),
    }),
    output: actionOut,
  });

  const procData = fields({
    grantee: t.string({ nonEmpty: true }),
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
          runProc({
            grantee: procData.grantee,
            executable: procData.executable,
            args: procData.args,
          }),
        ],
      }),
    ],
  });

  const pushData = fields({
    grantee: t.string({ nonEmpty: true }),
    repoDir: t.string({ nonEmpty: true }),
    repo: t.string({ nonEmpty: true }),
    branch: t.string({ nonEmpty: true }),
    force: t.boolean(),
    openReadingHeads: t.array(readingPin),
  });
  const pushProto = protocol("push", {
    states: ["open", "done"],
    start: "open",
    final: ["done"],
    data: pushData,
    steps: [
      step("run", {
        from: "open",
        to: "done",
        then: [
          runPush({
            grantee: pushData.grantee,
            repoDir: pushData.repoDir,
            repo: pushData.repo,
            branch: pushData.branch,
            force: pushData.force,
            openReadingHeads: pushData.openReadingHeads,
          }),
        ],
      }),
    ],
  });

  const mergeData = fields({
    grantee: t.string({ nonEmpty: true }),
    repo: t.string({ nonEmpty: true }),
    pr: t.number({ integer: true, min: 1 }),
    head: t.string({ nonEmpty: true }),
    requiredChecks: t.array(t.string({ nonEmpty: true })),
    requiredReadings: t.number({ integer: true, min: 0 }),
    readingHeads: t.array(t.string({ nonEmpty: true })),
    apiScheme: t.string({ nonEmpty: true }),
    apiAuthority: t.string({ nonEmpty: true }),
    secretRef: t.string({ nonEmpty: true }),
  });
  const mergeProto = protocol("merge", {
    states: ["open", "done"],
    start: "open",
    final: ["done"],
    data: mergeData,
    steps: [
      step("run", {
        from: "open",
        to: "done",
        then: [
          runMerge({
            grantee: mergeData.grantee,
            repo: mergeData.repo,
            pr: mergeData.pr,
            head: mergeData.head,
            requiredChecks: mergeData.requiredChecks,
            requiredReadings: mergeData.requiredReadings,
            readingHeads: mergeData.readingHeads,
            apiScheme: mergeData.apiScheme,
            apiAuthority: mergeData.apiAuthority,
            secretRef: mergeData.secretRef,
          }),
        ],
      }),
    ],
  });

  const grants = guildRosterGrants(testConfig(), {
    builderPushBranches: ["feat/guild-slice"],
    githubApi: {
      scheme: "http",
      authority,
      methods: ["GET", "PUT"],
      pathPrefixes: ["/repos/team/api-service/"],
    },
    extraProcess: [{ executable: "git", args: ["--version"] }],
  });

  return compile(
    installation({
      name: "guild-grants",
      governedBy: ops,
      roles: [lead],
      classes: [ops],
      root: procProto,
      protocols: [procProto, pushProto, mergeProto],
      actions: [runProc, runPush, runMerge],
      roster: { seating: {}, caps: {}, grants },
    }),
  );
}

describe("guild scoped grants and git/GitHub/process effects (telar#125)", () => {
  it("admits grant configs with structured problems for protected branches and excludes gh from std process grants", () => {
    const cfg = testConfig();
    const problems = admitGuildGrants({ builderPushBranches: ["main"] }, cfg);
    expect(problems).toHaveLength(1);
    expect(problems[0]?.path).toBe("grants.builderPushBranches[0]");
    expect(problems[0]?.message).toContain('"main"');
    expect(problems[0]?.fix).toContain("grants.builderPushBranches");
    expect(admitGuildGrants({ builderPushBranches: ["feat/guild-slice"] }, cfg)).toEqual([]);

    const grants = guildRosterGrants(cfg, { builderPushBranches: ["main", "feat/guild-slice"] });
    expect(grants["builder"]?.git?.pushBranches).toEqual(["feat/guild-slice"]);

    const compiled = guildInstallation(cfg, {
      grants: { builderPushBranches: ["feat/guild-slice"] },
    });
    const stdGrants = compiled.roster.grants["telar.std"];
    expect(stdGrants?.network).toEqual([
      {
        scheme: "https",
        authority: "api.github.com",
        methods: ["GET", "PUT"],
        pathPrefixes: ["/repos/"],
      },
    ]);
    expect(stdGrants?.process?.some((p) => p.executable === "gh")).toBe(false);
  });

  it("refuses ungranted seats and executes granted step actions via telar host on the pinned binary", async () => {
    const binPath = inject("telarBin");
    const ghState: MockGithubState = {
      checkStatus: "in_progress",
      checkConclusion: "success",
      prHead: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      mergeCalls: 0,
      authorizedRequests: 0,
    };
    const m0 = performance.now();
    const server = await startMockGithub(ghState);
    process.stderr.write(`W32T server ${(performance.now() - m0).toFixed(0)}ms\n`);
    process.stderr.write(`W32T start\n`);
    const dir = mkdtempSync(path.join(tmpdir(), "guild-f125-grants-"));
    try {
      const bareDir = path.join(dir, "remote.git");
      const workDir = path.join(dir, "work");
      const installDir = path.join(dir, "install");
      mkdirSync(bareDir, { recursive: true });
      mkdirSync(workDir, { recursive: true });
      mkdirSync(installDir, { recursive: true });
      runGit(bareDir, ["init", "--bare", "-b", "main"]);
      runGit(workDir, ["init", "-b", "feat/guild-slice"]);
      runGit(workDir, ["remote", "add", "origin", bareDir]);
      writeFileSync(path.join(workDir, "f.txt"), "v1\n", "utf8");
      runGit(workDir, ["add", "f.txt"]);
      runGit(workDir, ["commit", "-m", "init"]);
      runGit(workDir, ["push", "-u", "origin", "feat/guild-slice"]);
      const initHead = runGit(workDir, ["rev-parse", "HEAD"]);

      const harnessSpec = buildActionHarnessSpec(server.authority);
      writeFileSync(
        path.join(installDir, "installation.js"),
        `export const declare = { type: "declare", v: 1, name: "guild-grants", fills: [], capabilities: [] };
export function call(req) {
  if (req.point === "install:admit" || req.point === "install:pack") {
    return { type: "answer", id: req.id, value: [] };
  }
  if (req.point === "install:spec") {
    return { type: "answer", id: req.id, value: req.args.config.spec };
  }
  return { type: "answer", id: req.id, value: { ok: true } };
}
export const spec = ${JSON.stringify(harnessSpec)};
export const installation = { config: (c) => c };
export { installation as "guild-grants" };
`,
        "utf8",
      );
      writeFileSync(
        path.join(installDir, "telar.config.ts"),
        `import { spec } from "./installation.js";\n\nexport default { name: "guild-grants", spec };\n`,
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
      const configHome = path.join(xdgConfig, "telar", "guild-grants");
      mkdirSync(configHome, { recursive: true });
      writeFileSync(
        path.join(configHome, "secrets.json"),
        JSON.stringify({ githubToken: EXPECTED_TOKEN }),
        "utf8",
      );

      const checked = await runTelarAsync(binPath, ["check"], installDir, env);
      expect(checked.status, checked.stderr).toBe(0);
      const initHost = await runTelarAsync(binPath, ["host", "--once"], installDir, env);
      expect(initHost.status, initHost.stderr).toBe(0);
      const trailPath = path.join(xdgData, "telar", "guild-grants", "trail.sqlite");

      // One apply opens every case of a batch and one host pass runs all their actions,
      // so the test spawns telar 7 times instead of 23.
      const runStepActions = async (
        opens: readonly { readonly protocol: string; readonly data: Record<string, unknown> }[],
      ): Promise<ActionCompletedFact[]> => {
        const applied = await runTelarAsync(
          binPath,
          ["apply", "--trail", trailPath, "-"],
          installDir,
          env,
          JSON.stringify(
            opens.map(({ protocol: name, data }) => ({ kind: "open", protocol: name, data })),
          ),
        );
        expect(applied.status, applied.stderr).toBe(0);
        const caseIds = applied.stdout
          .split("\n")
          .filter((line) => line.trim().length > 0)
          .map((line): unknown => JSON.parse(line))
          .flatMap((entry) =>
            typeof entry === "object" &&
            entry !== null &&
            "kind" in entry &&
            entry.kind === "case-opened" &&
            "case" in entry &&
            typeof entry.case === "string"
              ? [entry.case]
              : [],
          );
        expect(caseIds).toHaveLength(opens.length);
        const hosted = await runTelarAsync(binPath, ["host", "--once"], installDir, env);
        expect(hosted.status, hosted.stderr).toBe(0);
        const completed = readCompletedActions(trailPath);
        return caseIds.map((caseId) => {
          const facts = completed.filter((fact) => fact.case_id === caseId);
          expect(facts, caseId).toHaveLength(1);
          const [fact] = facts;
          if (fact === undefined) throw new Error(`missing action-completed fact for ${caseId}`);
          return fact;
        });
      };

      const merge = (grantee: string) => ({
        protocol: "merge",
        data: {
          grantee,
          repo: "team/api-service",
          pr: 12,
          head: ghState.prHead,
          requiredChecks: ["deploy-smoke"],
          requiredReadings: 1,
          readingHeads: [ghState.prHead],
          apiScheme: "http",
          apiAuthority: server.authority,
          secretRef: "githubToken",
        },
      });
      const push = (
        grantee: string,
        branch: string,
        openReadingHeads: readonly { readonly branch: string; readonly head: string }[],
      ) => ({
        protocol: "push",
        data: {
          grantee,
          repoDir: workDir,
          repo: "team/api-service",
          branch,
          force: false,
          openReadingHeads,
        },
      });

      const refused = await runStepActions([
        proc("reviewer"),
        proc("telar.std"),
        merge("builder"),
        merge("telar.std"),
        push("reviewer", "feat/guild-slice", []),
        push("builder", "main", []),
        push("builder", "feat/guild-slice", [{ branch: "feat/guild-slice", head: initHead }]),
      ]);
      expect(refused).toMatchObject([
        { ok: false, code: "GRANT_REFUSED" },
        { ok: true, output: { exitCode: 0 } },
        { ok: false, code: "GRANT_REFUSED" },
        { ok: false, code: "MERGE_GATE_REFUSED" },
        { ok: false, code: "PUSH_NOT_GRANTED" },
        { ok: false, code: "PUSH_NOT_GRANTED" },
        { ok: false, code: "HEAD_PINNED_BY_READINGS" },
      ]);
      expect(ghState.mergeCalls).toBe(0);

      ghState.checkStatus = "completed";
      ghState.checkConclusion = "success";
      writeFileSync(path.join(workDir, "f.txt"), "v2\n", "utf8");
      runGit(workDir, ["add", "f.txt"]);
      runGit(workDir, ["commit", "-m", "ff"]);
      const ffHead = runGit(workDir, ["rev-parse", "HEAD"]);

      const granted = await runStepActions([
        merge("telar.std"),
        push("builder", "feat/guild-slice", []),
      ]);
      expect(granted).toMatchObject([
        { ok: true, output: { merged: true, sha: ghState.prHead } },
        { ok: true, output: { localHead: ffHead } },
      ]);
      expect(ghState.mergeCalls).toBe(1);
      expect(ghState.authorizedRequests).toBeGreaterThanOrEqual(4);

      const replayed = await runTelarAsync(
        binPath,
        ["scenario", "replay", trailPath],
        installDir,
        env,
      );
      expect(replayed.status, replayed.stderr).toBe(0);
      expect(replayed.stdout).toContain("REPLAY_OK");
    } finally {
      rmSync(dir, { recursive: true, force: true });
      await server.close();
    }
  });
});
