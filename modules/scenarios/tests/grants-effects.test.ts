import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import { guildInstallation, guildRosterGrants } from "../../protocols/index.ts";
import { resolvePinnedTelarBin } from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

interface CliResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function runTelarAsync(binPath: string, args: readonly string[], cwd: string): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(binPath, [...args], { cwd });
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
    child.stdin.end();
  });
}

function runGit(cwd: string, args: readonly string[]): string {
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

interface MockGithubState {
  checkStatus: "in_progress" | "completed";
  checkConclusion: "success" | "failure";
  prHead: string;
  mergeCalls: number;
}

async function startMockGithub(state: MockGithubState): Promise<{
  readonly authority: string;
  readonly close: () => Promise<void>;
}> {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const method = req.method ?? "GET";
    const url = req.url ?? "/";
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

describe("guild scoped grants and git/GitHub/process effects (telar#125)", () => {
  it("refuses granting push on protected default branches", () => {
    const cfg = testConfig();
    expect(() => guildRosterGrants(cfg, { builderPushBranches: ["main"] })).toThrow(
      /protected default branch/,
    );
  });

  it("refuses seats without the grant and succeeds for granted seats on the pinned telar binary", async () => {
    const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });
    const ghState: MockGithubState = {
      checkStatus: "in_progress",
      checkConclusion: "success",
      prHead: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      mergeCalls: 0,
    };
    const server = await startMockGithub(ghState);
    const dir = mkdtempSync(path.join(tmpdir(), "guild-f125-grants-"));
    try {
      const bareDir = path.join(dir, "remote.git");
      const workDir = path.join(dir, "work");
      mkdirSync(bareDir, { recursive: true });
      mkdirSync(workDir, { recursive: true });
      runGit(bareDir, ["init", "--bare", "-b", "main"]);
      runGit(workDir, ["init", "-b", "feat/guild-slice"]);
      runGit(workDir, ["remote", "add", "origin", bareDir]);
      writeFileSync(path.join(workDir, "f.txt"), "v1\n", "utf8");
      runGit(workDir, ["add", "f.txt"]);
      runGit(workDir, ["commit", "-m", "init"]);
      runGit(workDir, ["push", "-u", "origin", "feat/guild-slice"]);
      const initHead = runGit(workDir, ["rev-parse", "HEAD"]);

      const compiled = guildInstallation(testConfig(), {
        grants: {
          builderPushBranches: ["feat/guild-slice"],
          githubApi: {
            scheme: "http",
            authority: server.authority,
            methods: ["GET", "PUT"],
            pathPrefixes: ["/repos/team/api-service/"],
          },
          extraProcess: [{ executable: "git", args: ["--version"] }],
        },
      });
      const specFile = path.join(dir, "guild.spec.json");
      writeFileSync(specFile, `${compiled.canonical}\n`, "utf8");

      const ungrantedProc = await runTelarAsync(
        bin.binPath,
        [
          "effect",
          "process",
          "--spec",
          specFile,
          "--grantee",
          "reviewer",
          "--",
          "git",
          "--version",
        ],
        dir,
      );
      expect(ungrantedProc.status).toBe(1);
      expect(JSON.parse(ungrantedProc.stderr)).toMatchObject({ ok: false, code: "GRANT_REFUSED" });

      const grantedProc = await runTelarAsync(
        bin.binPath,
        [
          "effect",
          "process",
          "--spec",
          specFile,
          "--grantee",
          "telar.std",
          "--",
          "git",
          "--version",
        ],
        dir,
      );
      expect(grantedProc.status).toBe(0);
      expect(JSON.parse(grantedProc.stdout)).toMatchObject({ ok: true, result: { exitCode: 0 } });

      const ungrantedMerge = await runTelarAsync(
        bin.binPath,
        [
          "effect",
          "github",
          "merge",
          "--spec",
          specFile,
          "--grantee",
          "builder",
          "--repo",
          "team/api-service",
          "--pr",
          "12",
          "--head",
          ghState.prHead,
          "--required-check",
          "deploy-smoke",
          "--required-readings",
          "1",
          "--reading-head",
          ghState.prHead,
          "--api-scheme",
          "http",
          "--api-authority",
          server.authority,
        ],
        dir,
      );
      expect(ungrantedMerge.status).toBe(1);
      expect(JSON.parse(ungrantedMerge.stderr)).toMatchObject({ ok: false, code: "GRANT_REFUSED" });
      expect(ghState.mergeCalls).toBe(0);

      const pendingMerge = await runTelarAsync(
        bin.binPath,
        [
          "effect",
          "github",
          "merge",
          "--spec",
          specFile,
          "--grantee",
          "telar.std",
          "--repo",
          "team/api-service",
          "--pr",
          "12",
          "--head",
          ghState.prHead,
          "--required-check",
          "deploy-smoke",
          "--required-readings",
          "1",
          "--reading-head",
          ghState.prHead,
          "--api-scheme",
          "http",
          "--api-authority",
          server.authority,
        ],
        dir,
      );
      expect(pendingMerge.status).toBe(1);
      expect(JSON.parse(pendingMerge.stderr)).toMatchObject({
        ok: false,
        code: "MERGE_GATE_REFUSED",
      });
      expect(ghState.mergeCalls).toBe(0);

      ghState.checkStatus = "completed";
      ghState.checkConclusion = "success";

      const grantedMerge = await runTelarAsync(
        bin.binPath,
        [
          "effect",
          "github",
          "merge",
          "--spec",
          specFile,
          "--grantee",
          "telar.std",
          "--repo",
          "team/api-service",
          "--pr",
          "12",
          "--head",
          ghState.prHead,
          "--required-check",
          "deploy-smoke",
          "--required-readings",
          "1",
          "--reading-head",
          ghState.prHead,
          "--api-scheme",
          "http",
          "--api-authority",
          server.authority,
        ],
        dir,
      );
      expect(grantedMerge.status).toBe(0);
      expect(JSON.parse(grantedMerge.stdout)).toMatchObject({
        ok: true,
        result: { merged: true, sha: ghState.prHead },
      });
      expect(ghState.mergeCalls).toBe(1);

      const reviewerPush = await runTelarAsync(
        bin.binPath,
        [
          "effect",
          "git",
          "push",
          "--spec",
          specFile,
          "--grantee",
          "reviewer",
          "--repo-dir",
          workDir,
          "--repo",
          "team/api-service",
          "--branch",
          "feat/guild-slice",
        ],
        dir,
      );
      expect(reviewerPush.status).toBe(1);
      expect(JSON.parse(reviewerPush.stderr)).toMatchObject({
        ok: false,
        code: "PUSH_NOT_GRANTED",
      });

      const mainPush = await runTelarAsync(
        bin.binPath,
        [
          "effect",
          "git",
          "push",
          "--spec",
          specFile,
          "--grantee",
          "builder",
          "--repo-dir",
          workDir,
          "--repo",
          "team/api-service",
          "--branch",
          "main",
        ],
        dir,
      );
      expect(mainPush.status).toBe(1);
      expect(JSON.parse(mainPush.stderr)).toMatchObject({
        ok: false,
        code: "PUSH_NOT_GRANTED",
      });

      const pinnedPush = await runTelarAsync(
        bin.binPath,
        [
          "effect",
          "git",
          "push",
          "--spec",
          specFile,
          "--grantee",
          "builder",
          "--repo-dir",
          workDir,
          "--repo",
          "team/api-service",
          "--branch",
          "feat/guild-slice",
          "--open-reading-head",
          `feat/guild-slice=${initHead}`,
        ],
        dir,
      );
      expect(pinnedPush.status).toBe(1);
      expect(JSON.parse(pinnedPush.stderr)).toMatchObject({
        ok: false,
        code: "HEAD_PINNED_BY_READINGS",
      });

      writeFileSync(path.join(workDir, "f.txt"), "v2\n", "utf8");
      runGit(workDir, ["add", "f.txt"]);
      runGit(workDir, ["commit", "-m", "ff"]);
      const ffHead = runGit(workDir, ["rev-parse", "HEAD"]);

      const grantedPush = await runTelarAsync(
        bin.binPath,
        [
          "effect",
          "git",
          "push",
          "--spec",
          specFile,
          "--grantee",
          "builder",
          "--repo-dir",
          workDir,
          "--repo",
          "team/api-service",
          "--branch",
          "feat/guild-slice",
        ],
        dir,
      );
      expect(grantedPush.status).toBe(0);
      expect(JSON.parse(grantedPush.stdout)).toMatchObject({
        ok: true,
        result: { localHead: ffHead },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
      await server.close();
    }
  });
});
