import { createServer } from "node:http";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { parseStatusView, type HostStatusView } from "./lib/trail-seats.ts";
import {
  HOST_SIZE_REFERENCE,
  INSTALL_DIR,
  checkpoint,
  createHostScratch,
  isJsonRecord,
  runTelar,
  seatOf,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-release-and-rate-limit-");

describe("live fake-GitHub release.published gate", () => {
  let releaseServer: ReturnType<typeof createServer> | undefined;
  type ReleaseGateState = {
    binPath: string;
    teamDir: string;
    home: string;
    head: string;
    mergeSha: string;
    leadSeat: string;
    hostOnce: () => Promise<void>;
    statusJson: () => Promise<HostStatusView>;
    answerJson: (caseId: string, seat: string, name: string, payload: object) => Promise<void>;
    markMerged: () => void;
    publishRelease: () => void;
  };
  let releaseGateBuiltState: ReleaseGateState;

  beforeAll(async () => {
    const binPath = inject("telarBin");
    const head = "deadbeef1234";
    const mergeSha = "c".repeat(40);
    let published = false;
    let merged = false;

    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === `/repos/acme/api/commits/${head}/pulls`) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([
            {
              number: 11,
              state: merged ? "closed" : "open",
              head: { sha: head },
              base: { ref: "main", sha: "base000" },
              html_url: "https://github.com/acme/api/pull/11",
              merged_at: merged ? "2026-12-01T10:00:00Z" : null,
              merge_commit_sha: merged ? mergeSha : null,
            },
          ]),
        );
        return;
      }
      if (url.pathname === "/repos/acme/api/pulls/11/files") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([{ filename: "src/app.ts", additions: 20, deletions: 5, changes: 25 }]),
        );
        return;
      }
      if (
        url.pathname === `/repos/acme/api/commits/${head}/check-runs` ||
        url.pathname === `/repos/acme/api/commits/${mergeSha}/check-runs`
      ) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            check_runs: [{ name: "build", status: "completed", conclusion: "success" }],
          }),
        );
        return;
      }
      if (
        url.pathname === `/repos/acme/api/commits/${head}/status` ||
        url.pathname === `/repos/acme/api/commits/${mergeSha}/status`
      ) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ statuses: [] }));
        return;
      }
      if (url.pathname === "/repos/acme/api/releases/latest") {
        if (!published) {
          res.writeHead(404, { "content-type": "application/json" });
          res.end(JSON.stringify({ message: "Not Found" }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            tag_name: "v1.0.0",
            draft: false,
            prerelease: false,
            published_at: "2026-12-01T11:00:00Z",
            html_url: "https://github.com/acme/api/releases/tag/v1.0.0",
          }),
        );
        return;
      }
      if (url.pathname === `/repos/acme/api/compare/${mergeSha}...v1.0.0`) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "ahead", ahead_by: 1, behind_by: 0 }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    releaseServer = server;
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const rawAddress = server.address();
    if (rawAddress === null || typeof rawAddress === "string") {
      throw new Error("expected TCP server address");
    }
    const authority = `127.0.0.1:${String(rawAddress.port)}`;

    const root = path.join(scratch, "host-release-gate");
    const installDir = path.join(root, "installation");
    const teamDir = path.join(root, "acme");
    const home = path.join(root, "home");
    mkdirSync(teamDir, { recursive: true });
    mkdirSync(home, { recursive: true });
    cpSync(INSTALL_DIR, installDir, { recursive: true });

    const baseBundle = readFileSync(path.join(INSTALL_DIR, "installation.mjs"), "utf8");
    const exportIdx = baseBundle.lastIndexOf("export{");
    const exportClause = baseBundle.slice(exportIdx);
    const callId = /([$\w]+)\s+as\s+call\b/.exec(exportClause)?.[1];
    const declareId = /([$\w]+)\s+as\s+declare\b/.exec(exportClause)?.[1];
    const guildId = /([$\w]+)\s+as\s+guild\b/.exec(exportClause)?.[1];
    const patchedBundle = `${baseBundle.slice(0, exportIdx)}
function __patchSpec(spec) {
  const out = JSON.parse(JSON.stringify(spec));
  for (const checkName of ["ci.green", "github.merged", "result.prod-size", "release.published"]) {
    const obs = out.checks[checkName]?.observe;
    if (obs && typeof obs.params === "object" && obs.params !== null) {
      obs.params.apiScheme = "http";
      obs.params.apiAuthority = ${JSON.stringify(authority)};
    }
  }
  for (const grantKey of ["telar.std", "guild"]) {
    const grant = out.roster.grants[grantKey];
    if (grant) {
      grant.network.push({
        scheme: "http",
        authority: ${JSON.stringify(authority)},
        methods: ["GET"],
        pathPrefixes: ["/repos/"],
      });
    }
  }
  return out;
}
const __call = (req) => {
  const res = ${callId ?? ""}(req);
  if (req && req.point === "install:spec" && res && res.type === "answer") {
    return { ...res, value: __patchSpec(res.value) };
  }
  return res;
};
const __guild = Object.freeze({
  ...${guildId ?? ""},
  config: (input) => {
    const cfg = ${guildId ?? ""}.config(input);
    return cfg && typeof cfg === "object" && "spec" in cfg && cfg.spec !== undefined
      ? { ...cfg, spec: __patchSpec(cfg.spec) }
      : cfg;
  },
});
export { __call as call, ${declareId ?? ""} as declare, __guild as guild };
`;
    writeFileSync(path.join(installDir, "local-installation.mjs"), patchedBundle, "utf8");
    writeFileSync(
      path.join(teamDir, "telar.config.ts"),
      `import { guild } from "../installation/local-installation.mjs";

export default guild.config({
  name: "acme",
  areas: [{ id: "web" }],
  projects: [
    {
      id: "api-proj",
      area: "web",
      kinds: ["service"],
      repos: [
        {
          id: "api",
          remote: "git@github.com:acme/api.git",
          defaultBranch: "main",
          idealPath: "docs/ideal.md",
          ci: { _tag: "Checks", requiredChecks: ["build"] },
        },
      ],
      doneWhen: "Merged commit reaches a published release",
      productionReady: false,
    },
  ],
  initialCases: [
    { project: "api-proj", title: "Wait for release", doneWhen: "In release", subtraction: "Old" },
  ],
  seating: {
    roles: {
      area: { manual: true },
      "chief-of-staff": { manual: true },
      user: { manual: true },
      lead: { manual: true },
      architect: { manual: true },
      verifier: { manual: true },
      builder: { manual: true },
      reviewer: { manual: true },
    },
  },
});
`,
      "utf8",
    );

    const updated = await runTelar(binPath, ["update"], teamDir, home);
    expect(updated.status, updated.stderr).toBe(0);

    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], teamDir, home);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    };
    const statusJson = async () => {
      const res = await runTelar(binPath, ["status", "--json"], teamDir, home);
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };
    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload), "utf8");
      const res = await runTelar(binPath, ["answer", caseId, p], teamDir, home, {
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, `${name}: ${res.stdout}\n${res.stderr}`).toBe(0);
    };

    await hostOnce();
    const archSeat = seatOf(await statusJson(), "architect");
    await answerJson("c-000002", archSeat, "design", {
      _tag: "Design",
      decisions: [],
      summary: "Small change",
      removes: "Old code",
      plan: [{ title: "Apply change", estLines: 25 }],
      estimatedLines: 25,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior stays intact"],
      outOfScope: [],
    });
    await hostOnce();
    const leadSeat = seatOf(await statusJson(), "lead");
    await answerJson("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] });
    await hostOnce();
    const builderSeat = seatOf(await statusJson(), "builder");
    await answerJson("c-000002", builderSeat, "built", {
      _tag: "Built",
      decisions: [],
      repo: "api",
      head,
      prodChangedLines: 25,
      totalChangedLines: 25,
      removedLines: 5,
      realStartCheck: { command: "just check", result: "passed" },
    });
    await hostOnce();
    releaseGateBuiltState = {
      binPath,
      teamDir,
      home,
      head,
      mergeSha,
      leadSeat,
      hostOnce,
      statusJson,
      answerJson,
      markMerged: () => {
        merged = true;
      },
      publishRelease: () => {
        published = true;
      },
    };
  }, 20000);

  afterAll(async () => {
    if (releaseServer !== undefined && releaseServer.listening) {
      await new Promise<void>((resolve) => {
        releaseServer?.close(() => resolve());
      });
    }
  });

  const releaseGateBuilt = checkpoint(async () => releaseGateBuiltState);

  it("drives an outcome to Built against fake GitHub for the release gate", async () => {
    expect(releaseGateBuiltState).toBeDefined();
  });

  const releaseGateAccepted = checkpoint(async () => {
    const state = await releaseGateBuilt();
    const revSeat = seatOf(await state.statusJson(), "reviewer");
    await state.answerJson("c-000003", revSeat, "ready", {
      _tag: "Ready",
      findings: [],
      testFindings: [],
      priorResolutions: [],
    });
    await state.answerJson("c-000002", state.leadSeat, "accept", { _tag: "Accept", decisions: [] });
    await state.hostOnce();
    return state;
  });

  it("drives a built PR through reading and accept against fake GitHub for the release gate", async () => {
    await releaseGateAccepted();
  });

  const releaseGateWaiting = checkpoint(async () => {
    const state = await releaseGateAccepted();
    state.markMerged();
    await state.answerJson("c-000002", state.leadSeat, "merge", { _tag: "Merge", decisions: [] });
    // Pass 1 observes github.merged (-> main-checking); Pass 2 observes merge-commit ci.green (-> release-waiting);
    // Pass 3 observes release.published while only a prerelease exists (stays in release-waiting).
    await state.hostOnce();
    await state.hostOnce();
    await state.hostOnce();
    return state;
  });

  it("keeps a green merged outcome waiting in release-waiting with the unobservable reason shown", async () => {
    const state = await releaseGateWaiting();
    const caseOut = await runTelar(state.binPath, ["case", "c-000002"], state.teamDir, state.home);
    expect(caseOut.status, caseOut.stderr).toBe(0);
    expect(caseOut.stdout).toContain("release-waiting");
    expect(caseOut.stdout).toContain("release.published");
  });

  it("advances from release-waiting to released and auto-closes once a published release contains the merge commit", async () => {
    const state = await releaseGateWaiting();
    state.publishRelease();
    await state.hostOnce();

    const closedCase = await runTelar(
      state.binPath,
      ["case", "c-000002"],
      state.teamDir,
      state.home,
    );
    expect(closedCase.status, closedCase.stderr).toBe(0);
    expect(closedCase.stdout).toContain("c-000002 outcome closed");
    // telar v6.7.0 PR #517: gate results now show in structured links block with status, run count, and URL
    expect(closedCase.stdout).toContain("release.published ok (2 runs) v1.0.0");

    const trailPath = path.join(state.home, ".local", "share", "telar", "acme", "trail.sqlite");
    const db = new DatabaseSync(trailPath, { readOnly: true });
    const rows = db.prepare("SELECT payload FROM facts WHERE kind = 'check-observed'").all();
    db.close();
    const releaseFact = rows
      .map((r) => (typeof r["payload"] === "string" ? (JSON.parse(r["payload"]) as unknown) : null))
      .find(
        (p): p is Record<string, unknown> => isJsonRecord(p) && p["check"] === "release.published",
      );
    expect(releaseFact).toBeDefined();
    expect(releaseFact?.["ok"]).toBe(true);
    expect(releaseFact?.["evidence"]).toEqual({
      at: "2026-12-01T11:00:00.000Z",
      refs: [
        { kind: "release", id: "v1.0.0", url: "https://github.com/acme/api/releases/tag/v1.0.0" },
        { kind: "commit", id: state.mergeSha },
      ],
    });
  });
});

describe("live fake-GitHub result.prod-size rate-limit recovery", () => {
  let sizeServer: ReturnType<typeof createServer> | undefined;
  type SizeRateLimitState = {
    binPath: string;
    teamDir: string;
    home: string;
    head: string;
    leadSeat: string;
    hostOnce: () => Promise<void>;
    statusJson: () => Promise<HostStatusView>;
    answerJson: (caseId: string, seat: string, name: string, payload: object) => Promise<void>;
    clearRateLimit: () => void;
  };
  let sizeRateLimitBuildingState: SizeRateLimitState;

  beforeAll(async () => {
    const binPath = inject("telarBin");
    const head = "deadbeef5678";
    let rateLimited = true;
    const srv = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (rateLimited) {
        res.writeHead(403, {
          "content-type": "application/json",
          "x-ratelimit-remaining": "0",
        });
        res.end(JSON.stringify({ message: "API rate limit exceeded for user ID 1." }));
        return;
      }
      if (url.pathname === `/repos/acme/api/commits/${head}/pulls`) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([
            {
              number: 12,
              state: "open",
              head: { sha: head },
              base: { ref: "main", sha: "base000" },
              html_url: "https://github.com/acme/api/pull/12",
              merged_at: null,
              merge_commit_sha: null,
            },
          ]),
        );
        return;
      }
      if (url.pathname === "/repos/acme/api/pulls/12/files") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([{ filename: "src/app.ts", additions: 15, deletions: 5, changes: 20 }]),
        );
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: "Not Found" }));
    });
    sizeServer = srv;
    await new Promise<void>((resolve) => {
      srv.listen(0, "127.0.0.1", () => resolve());
    });
    const rawAddress = srv.address();
    if (rawAddress === null || typeof rawAddress === "string") {
      throw new Error("expected TCP server address");
    }
    const authority = `127.0.0.1:${String(rawAddress.port)}`;
    const root = path.join(scratch, "host-size-rate-limit");
    const installDir = path.join(root, "installation");
    const teamDir = path.join(root, "acme");
    const home = path.join(root, "home");
    mkdirSync(teamDir, { recursive: true });
    mkdirSync(home, { recursive: true });
    cpSync(INSTALL_DIR, installDir, { recursive: true });

    writeFileSync(
      path.join(teamDir, "telar.config.ts"),
      `import { guild } from "../installation/installation.mjs";

export default guild.config({
  name: "acme",
  areas: [{ id: "web" }],
  grants: {
    githubApi: {
      scheme: "http",
      authority: ${JSON.stringify(authority)},
      methods: ["GET", "PATCH"],
      pathPrefixes: ["/repos/"],
    },
  },
  projects: [
    {
      id: "api-proj",
      area: "web",
      kinds: ["service"],
      repos: [
        {
          id: "api",
          remote: "git@github.com:acme/api.git",
          defaultBranch: "main",
          idealPath: "docs/ideal.md",
          ci: { _tag: "Checks", requiredChecks: ["build"] },
        },
      ],
      doneWhen: "Size check recovers after rate limit",
      productionReady: false,
    },
  ],
  initialCases: [
    { project: "api-proj", title: "Recover size gate", doneWhen: "Reviewed", subtraction: "Old" },
  ],
  seating: {
    roles: {
      area: { manual: true },
      "chief-of-staff": { manual: true },
      user: { manual: true },
      lead: { manual: true },
      architect: { manual: true },
      verifier: { manual: true },
      builder: { manual: true },
      reviewer: { manual: true },
    },
  },
});
`,
      "utf8",
    );

    const updated = await runTelar(binPath, ["update"], teamDir, home);
    expect(updated.status, updated.stderr).toBe(0);
    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], teamDir, home);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    };
    const statusJson = async () => {
      const res = await runTelar(binPath, ["status", "--json"], teamDir, home);
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };
    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload), "utf8");
      const res = await runTelar(binPath, ["answer", caseId, p], teamDir, home, {
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, `${name}: ${res.stdout}\n${res.stderr}`).toBe(0);
    };

    await hostOnce();
    const archSeat = seatOf(await statusJson(), "architect");
    await answerJson("c-000002", archSeat, "design", {
      _tag: "Design",
      decisions: [],
      summary: "Small change",
      removes: "Old code",
      plan: [{ title: "Apply change", estLines: 20 }],
      estimatedLines: 20,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior stays intact"],
      outOfScope: [],
    });
    await hostOnce();
    const leadSeat = seatOf(await statusJson(), "lead");
    await answerJson("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] });
    await hostOnce();
    sizeRateLimitBuildingState = {
      binPath,
      teamDir,
      home,
      head,
      leadSeat,
      hostOnce,
      statusJson,
      answerJson,
      clearRateLimit: () => {
        rateLimited = false;
      },
    };
  }, 20000);

  afterAll(async () => {
    if (sizeServer !== undefined && sizeServer.listening) {
      await new Promise<void>((resolve) => {
        sizeServer?.close(() => resolve());
      });
    }
  });

  const sizeRateLimitBuilding = checkpoint(async () => sizeRateLimitBuildingState);

  it("drives an outcome to building against a rate-limited fake GitHub", async () => {
    expect(sizeRateLimitBuildingState).toBeDefined();
  });

  const sizeRateLimitRefused = checkpoint(async () => {
    const state = await sizeRateLimitBuilding();
    const builderSeat = seatOf(await state.statusJson(), "builder");
    await state.answerJson("c-000002", builderSeat, "built", {
      _tag: "Built",
      decisions: [],
      repo: "api",
      head: state.head,
      prodChangedLines: 20,
      totalChangedLines: 20,
      removedLines: 5,
      realStartCheck: { command: "just check", result: "passed" },
    });
    await state.hostOnce();
    return state;
  });

  it("moves result-sizing to size-refused with observer-error in telar case on a 403 rate limit", async () => {
    const state = await sizeRateLimitRefused();
    const blockedCase = await runTelar(
      state.binPath,
      ["case", "c-000002"],
      state.teamDir,
      state.home,
    );
    expect(blockedCase.status, blockedCase.stderr).toBe(0);
    expect(blockedCase.stdout).toContain("size-refused");
    expect(blockedCase.stdout).toContain("GITHUB_RATE_LIMITED");
  });

  it("recovers from size-refused to reading on RetrySize once the rate limit clears", async () => {
    const state = await sizeRateLimitRefused();
    state.clearRateLimit();
    await state.answerJson("c-000002", state.leadSeat, "retry-size", {
      _tag: "RetrySize",
      decisions: [],
    });
    await state.hostOnce();

    const recoveredCase = await runTelar(
      state.binPath,
      ["case", "c-000002"],
      state.teamDir,
      state.home,
    );
    expect(recoveredCase.status, recoveredCase.stderr).toBe(0);
    expect(recoveredCase.stdout).toContain("c-000002 outcome reading");
  });
});
