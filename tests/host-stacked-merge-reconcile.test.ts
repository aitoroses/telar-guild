import { GO } from "./lib/delivery-decisions.ts";
import { createServer } from "node:http";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, inject, it } from "vitest";
import { parseStatusView, type HostStatusView } from "./lib/trail-seats.ts";
import {
  HOST_SIZE_REFERENCE,
  INSTALL_DIR,
  checkpoint,
  createHostScratch,
  runTelar,
  seatOf,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-stacked-merge-reconcile-");

const REVIEWED_HEAD = "c52bc0f960c64f6eed219aff5671c4c16232eae7";
const FINAL_HEAD = "857dfb7875d9952cb395ec0e697308f47c06151f";
const BASE_PREDECESSOR = "452c39296eb3a63dedc3e9a7c99eaa5e2d0d8bc6";
const SQUASH_SHA = "91effc850a8d99cf81308c93a4c5c997d2fe1504";
const SHARED_TREE = "bbf94ad97949d3c5dd34007d8577a22a96f91066";
const CHANGED_TREE = "1111111111111111111111111111111111111111";
const BRANCH_TIP = "2222222222222222222222222222222222222222";
const PR_URL = "https://github.com/acme/core/pull/723";
const RELEASE_TAG = "v6.49.0";

const NINE_RELEASE_ASSETS = [
  "core-linux-x86_64.tar.gz",
  "core-linux-aarch64.tar.gz",
  "core-darwin-arm64.tar.gz",
  "core-darwin-x86_64.tar.gz",
  "core-windows-x86_64.zip",
  "core-sdk-6.49.0.tgz",
  "core-installation.mjs",
  "core-installation.d.mts",
  "SHA256SUMS",
].map((name, i) => ({
  name,
  state: "uploaded",
  size: 1000 + i * 1024,
  digest: `sha256:${String(i + 1).repeat(64)}`,
  browser_download_url: `https://github.com/acme/core/releases/download/${RELEASE_TAG}/${name}`,
}));

function buildLocalPatchedBundle(baseBundle: string, authority: string, legacy: boolean): string {
  const exportIdx = baseBundle.lastIndexOf("export{");
  const exportClause = baseBundle.slice(exportIdx);
  const callId = /([$\w]+)\s+as\s+call\b/.exec(exportClause)?.[1];
  const declareId = /([$\w]+)\s+as\s+declare\b/.exec(exportClause)?.[1];
  const guildId = /([$\w]+)\s+as\s+guild\b/.exec(exportClause)?.[1];
  const legacyBlock = legacy
    ? `
  const STACK_FIELDS = new Set([
    "originalPrNumber","originalPrUrl","originalPrHead","originalPrFact","originalPrRound","originalPrDiagnostic",
    "stackRequest","stackFinalHead","stackSquash","extraStackReconcileUsed","mainTarget","mainAt","mergeMode",
  ]);
  const STACK_STATES = new Set(["stack-verifying","stack-ci-failed","stack-cancelling"]);
  const STACK_STEPS = new Set([
    "reconcile-stack","grant-extra-stack-reconcile","stack-verified","stack-verified-after-grant","stack-rejected","stack-rejected-after-grant","stack-ci-failed","cancel-reconcile-stack","stack-cancelled","stack-cancelled-after-grant",
    "escalate-stack-verifying","retry-stack-ci","cancel-stack-ci-failed","stack-ci-loop-escalation",
    "stop-stack-ci-failed","escalate-stack-ci-failed","extra-ci-retry-stack","released-stacked","release-check-failed-stacked",
  ]);
  out.checks["github.merged"].input = "repo-head-check";
  out.checks["github.merged"].observe.observer = "telar.std/observe/github-pull/1";
  const outcome = out.protocols["outcome"];
  outcome.states = outcome.states.filter((s) => !STACK_STATES.has(s));
  outcome.steps = outcome.steps.filter((s) => !STACK_STEPS.has(s.name) && !STACK_STATES.has(s.from)).map((s) => {
    const then = (s.then ?? []).filter((eff) => !STACK_FIELDS.has(eff.targetField));
    if (["main-green","main-green-no-code","main-green-code-observed","main-failed"].includes(s.name)) {
      const patch = (n) => {
        if (!n || typeof n !== "object") return n;
        if (n.kind === "check" && n.check === "ci.green") return { ...n, args: { ...n.args, head: { $field: "head" }, at: { $literal: "merge-commit" } } };
        if (n.kind === "any" && Array.isArray(n.of)) return { ...n, of: n.of.map(patch) };
        return n;
      };
      const needs = (s.needs ?? []).filter((n) => !(n?.check === "guild.compare-string" && n?.args?.left?.$field === "mergeMode")).map(patch);
      if (s.name === "main-green") {
        return { ...s, needs: needs.map((n) => n?.kind === "any" && Array.isArray(n.of) ? n.of[0] : n), then };
      }
      return { ...s, needs, then };
    }
    if (s.name === "released" || s.name === "release-check-failed") {
      return { ...s, needs: (s.needs ?? []).filter((n) => !(n?.check === "guild.compare-string" && n?.args?.left?.$field === "mergeMode")), then };
    }
    if (s.name === "merge-requested-loop-escalation") {
      return { ...s, needs: (s.needs ?? []).map((n) => n?.kind === "any" && Array.isArray(n.of) ? n.of[0] : n), then };
    }
    if (s.name === "grant-extra-ci-retry") {
      return { ...s, needs: (s.needs ?? []).map((n) => n?.kind === "any" ? { ...n, of: n.of.filter((x) => x?.args?.right?.$literal !== "stack-ci-failed") } : n), then };
    }
    return { ...s, then };
  });
  for (const f of STACK_FIELDS) {
    delete out.schemas["outcome-data"].fields[f];
    delete outcome.engineManagedFields[f];
  }
  delete out.schemas["outcome-lead-answer"].variants["ReconcileStack"];
  delete out.schemas["outcome-lead-answer"].variants["CancelReconcileStack"];
  delete out.schemas["outcome-escalation-resolution"].variants["GrantExtraStackReconcile"];
`
    : "";
  return `${baseBundle.slice(0, exportIdx)}
function __patchSpec(spec) {
  const out = JSON.parse(JSON.stringify(spec));
  for (const checkName of ["ci.green", "github.merged", "result.prod-size", "result.diff", "release.published"]) {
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
  ${legacyBlock}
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
}

describe("live fake-GitHub stacked-merge upgrade, waits, and reconciliation", () => {
  let server: ReturnType<typeof createServer> | undefined;
  const worldState = {
    stackedMerged: false,
    squashTree: SHARED_TREE,
    mutateAssocSecondRead: false,
    assocReadCount: 0,
    releaseAssets: [] as readonly unknown[],
  };

  afterAll(async () => {
    if (server !== undefined && server.listening) {
      await new Promise<void>((resolve) => {
        server?.close(() => resolve());
      });
    }
  });

  const legacyWorld = checkpoint(async () => {
    const binPath = inject("telarBin");
    const httpServer = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const json = (status: number, body: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (url.pathname === `/repos/acme/core/commits/${REVIEWED_HEAD}/pulls`) {
        let mergedAt = "2026-12-14T16:30:00Z";
        if (worldState.stackedMerged && worldState.mutateAssocSecondRead) {
          worldState.assocReadCount += 1;
          if (worldState.assocReadCount >= 2) {
            mergedAt = "2026-12-14T16:31:00Z";
          }
        }
        json(200, [
          worldState.stackedMerged
            ? {
                number: 723,
                state: "closed",
                head: { sha: FINAL_HEAD, repo: { full_name: "acme/core" } },
                base: { ref: "main", sha: BASE_PREDECESSOR, repo: { full_name: "acme/core" } },
                html_url: PR_URL,
                merged_at: mergedAt,
                merge_commit_sha: SQUASH_SHA,
              }
            : {
                number: 723,
                state: "open",
                merged: false,
                head: { sha: REVIEWED_HEAD, repo: { full_name: "acme/core" } },
                base: { ref: "main", sha: BASE_PREDECESSOR, repo: { full_name: "acme/core" } },
                html_url: PR_URL,
                merged_at: null,
                merge_commit_sha: null,
              },
        ]);
        return;
      }
      if (url.pathname === "/repos/acme/core/pulls/723/files") {
        json(200, [{ filename: "src/reconcile.ts", additions: 120, deletions: 20, changes: 140 }]);
        return;
      }
      if (url.pathname === "/repos/acme/core/pulls/723") {
        json(200, {
          number: 723,
          state: worldState.stackedMerged ? "closed" : "open",
          merged: worldState.stackedMerged,
          head: {
            sha: worldState.stackedMerged ? FINAL_HEAD : REVIEWED_HEAD,
            repo: { full_name: "acme/core" },
          },
          base: { ref: "main", sha: BASE_PREDECESSOR, repo: { full_name: "acme/core" } },
          html_url: PR_URL,
          merged_at: worldState.stackedMerged ? "2026-12-14T16:30:00Z" : null,
          merge_commit_sha: worldState.stackedMerged ? SQUASH_SHA : null,
        });
        return;
      }
      if (url.pathname === `/repos/acme/core/commits/${REVIEWED_HEAD}`) {
        json(200, {
          sha: REVIEWED_HEAD,
          commit: { tree: { sha: SHARED_TREE } },
          parents: [{ sha: BASE_PREDECESSOR }],
        });
        return;
      }
      if (url.pathname === `/repos/acme/core/commits/${FINAL_HEAD}`) {
        json(200, {
          sha: FINAL_HEAD,
          commit: { tree: { sha: SHARED_TREE } },
          parents: [{ sha: REVIEWED_HEAD }, { sha: BASE_PREDECESSOR }],
        });
        return;
      }
      if (url.pathname === `/repos/acme/core/commits/${SQUASH_SHA}`) {
        json(200, {
          sha: SQUASH_SHA,
          commit: { tree: { sha: worldState.squashTree } },
          parents: [{ sha: BASE_PREDECESSOR }],
        });
        return;
      }
      if (url.pathname === "/repos/acme/core/branches/main") {
        json(200, { name: "main", commit: { sha: BRANCH_TIP } });
        return;
      }
      if (url.pathname === `/repos/acme/core/compare/${SQUASH_SHA}...${BRANCH_TIP}`) {
        json(200, {
          status: "ahead",
          ahead_by: 1,
          behind_by: 0,
          base_commit: { sha: SQUASH_SHA },
          merge_base_commit: { sha: SQUASH_SHA },
        });
        return;
      }
      if (
        url.pathname === `/repos/acme/core/commits/${REVIEWED_HEAD}/check-runs` ||
        url.pathname === `/repos/acme/core/commits/${FINAL_HEAD}/check-runs` ||
        url.pathname === `/repos/acme/core/commits/${SQUASH_SHA}/check-runs`
      ) {
        json(200, {
          total_count: 1,
          check_runs: [{ name: "build", status: "completed", conclusion: "success" }],
        });
        return;
      }
      if (
        url.pathname === `/repos/acme/core/commits/${REVIEWED_HEAD}/status` ||
        url.pathname === `/repos/acme/core/commits/${FINAL_HEAD}/status` ||
        url.pathname === `/repos/acme/core/commits/${SQUASH_SHA}/status`
      ) {
        json(200, { statuses: [] });
        return;
      }
      if (url.pathname === "/repos/acme/core/releases/latest") {
        json(200, {
          tag_name: RELEASE_TAG,
          draft: false,
          prerelease: false,
          published_at: "2026-12-14T17:10:00Z",
          html_url: `https://github.com/acme/core/releases/tag/${RELEASE_TAG}`,
          assets: worldState.releaseAssets,
        });
        return;
      }
      if (url.pathname === `/repos/acme/core/compare/${SQUASH_SHA}...${RELEASE_TAG}`) {
        json(200, {
          status: "ahead",
          ahead_by: 1,
          behind_by: 0,
          base_commit: { sha: SQUASH_SHA },
          merge_base_commit: { sha: SQUASH_SHA },
        });
        return;
      }
      json(404, { message: `Not Found: ${url.pathname}` });
    });
    server = httpServer;
    await new Promise<void>((resolve) => {
      httpServer.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = httpServer.address();
    if (addr === null || typeof addr === "string") throw new Error("expected TCP address");
    const authority = `127.0.0.1:${String(addr.port)}`;

    const root = path.join(scratch, "stacked-host");
    const installDir = path.join(root, "installation");
    const teamDir = path.join(root, "team");
    const home = path.join(root, "home");
    mkdirSync(teamDir, { recursive: true });
    mkdirSync(home, { recursive: true });
    cpSync(INSTALL_DIR, installDir, { recursive: true });

    const baseBundle = readFileSync(path.join(INSTALL_DIR, "installation.mjs"), "utf8");
    writeFileSync(
      path.join(installDir, "legacy-installation.mjs"),
      buildLocalPatchedBundle(baseBundle, authority, true),
      "utf8",
    );
    writeFileSync(
      path.join(installDir, "current-installation.mjs"),
      buildLocalPatchedBundle(baseBundle, authority, false),
      "utf8",
    );

    const writeConfig = (bundleFile: "legacy-installation.mjs" | "current-installation.mjs") => {
      writeFileSync(
        path.join(teamDir, "telar.config.ts"),
        `import { guild } from "../installation/${bundleFile}";
export default guild.config({
  name: "stackdemo",
  areas: [{ id: "core" }],
  projects: [{
    id: "core-proj",
    area: "core",
    kinds: ["service"],
    repos: [{
      id: "core",
      remote: "git@github.com:acme/core.git",
      defaultBranch: "main",
      idealPath: "docs/ideal.md",
      ci: { _tag: "Checks", requiredChecks: ["build"] },
    }],
    doneWhen: "Stacked merge verified",
    productionReady: false,
  }],
  initialCases: [
    { project: "core-proj", title: "Incident outcome", doneWhen: "Merged and released", subtraction: "Old" },
    { project: "core-proj", title: "Second prerequisite", doneWhen: "Closed", subtraction: "Old" },
    { project: "core-proj", title: "Single dependent", doneWhen: "Waits on incident", subtraction: "Old" },
    { project: "core-proj", title: "Dual dependent", doneWhen: "Waits on both", subtraction: "Old" },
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
    };

    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], teamDir, home);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    };
    const statusJson = async (): Promise<HostStatusView> => {
      const res = await runTelar(binPath, ["status", "--json"], teamDir, home);
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };
    const waitingCases = async (): Promise<readonly string[]> => {
      const res = await runTelar(binPath, ["status", "--json"], teamDir, home);
      expect(res.status, res.stderr).toBe(0);
      const parsed: unknown = JSON.parse(res.stdout);
      const waiting =
        typeof parsed === "object" &&
        parsed !== null &&
        "waiting" in parsed &&
        Array.isArray(parsed.waiting)
          ? parsed.waiting
          : [];
      return waiting
        .map((w: unknown) =>
          typeof w === "object" && w !== null && "case" in w && typeof w.case === "string"
            ? w.case
            : undefined,
        )
        .filter((id: string | undefined): id is string => id !== undefined);
    };
    const answerJson = async (
      caseId: string,
      seat: string,
      name: string,
      payload: object,
      expectOk = true,
    ) => {
      const file = path.join(root, `${name}.json`);
      writeFileSync(file, JSON.stringify(payload), "utf8");
      const res = await runTelar(binPath, ["answer", caseId, file], teamDir, home, {
        TELAR_SEAT: `stackdemo/${seat}`,
      });
      if (expectOk) expect(res.status, `${name}: ${res.stdout}\n${res.stderr}`).toBe(0);
      else expect(res.status, `${name}: expected refusal`).toBe(1);
      return res;
    };

    writeConfig("legacy-installation.mjs");
    expect((await runTelar(binPath, ["update"], teamDir, home)).status).toBe(0);
    await hostOnce();

    const s1 = await statusJson();
    const archSeat = seatOf(s1, "architect");
    const cosSeat = seatOf(s1, "chief-of-staff");

    // Set waits on c-000004 (single dependent on c-000002) and c-000005 (dual dependent on c-000002 + c-000003).
    expect(
      (
        await runTelar(
          binPath,
          ["wait", "c-000004", "--on", "c-000002", "--reason", "Single dependent"],
          teamDir,
          home,
          { TELAR_SEAT: `stackdemo/${archSeat}` },
        )
      ).status,
    ).toBe(0);
    expect(
      (
        await runTelar(
          binPath,
          [
            "wait",
            "c-000005",
            "--on",
            "c-000002",
            "--on",
            "c-000003",
            "--reason",
            "Dual dependent",
          ],
          teamDir,
          home,
          { TELAR_SEAT: `stackdemo/${archSeat}` },
        )
      ).status,
    ).toBe(0);

    return {
      binPath,
      teamDir,
      home,
      writeConfig,
      hostOnce,
      statusJson,
      waitingCases,
      answerJson,
      archSeat,
      cosSeat,
    };
  });

  it("boots the legacy bundle and registers dependent waits on c-000002 and c-000003", async () => {
    const ctx = await legacyWorld();
    const waiting = await ctx.waitingCases();
    expect(waiting).toContain("c-000004");
    expect(waiting).toContain("c-000005");
  });

  const legacySubmitted = checkpoint(async () => {
    const ctx = await legacyWorld();
    await ctx.answerJson("c-000002", ctx.archSeat, "design", {
      _tag: "Design",
      decisions: [],
      summary: "Stacked PR merge test",
      removes: "Old path",
      plan: [{ title: "Ship change", estLines: 40 }],
      estimatedLines: 40,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Original review head stays intact"],
      outOfScope: [],
    });
    await ctx.hostOnce();
    const leadSeat = seatOf(await ctx.statusJson(), "lead");
    await ctx.answerJson("c-000002", leadSeat, "go", GO);
    await ctx.hostOnce();
    const builderSeat = seatOf(await ctx.statusJson(), "builder");
    await ctx.answerJson("c-000002", builderSeat, "built", {
      _tag: "Built",
      decisions: [],
      repo: "core",
      head: REVIEWED_HEAD,
      prodChangedLines: 140,
      totalChangedLines: 140,
      removedLines: 20,
      realStartCheck: { command: "just check", result: "passed" },
    });
    await ctx.hostOnce();
    return { ...ctx, leadSeat };
  });

  it("submits PR 723 on the legacy bundle and enters reading", async () => {
    const ctx = await legacySubmitted();
    const view = await runTelar(ctx.binPath, ["case", "c-000002"], ctx.teamDir, ctx.home);
    expect(view.stdout).toContain("c-000002 outcome reading");
  });

  const legacyAccepted = checkpoint(async () => {
    const ctx = await legacySubmitted();
    const revSeat = seatOf(await ctx.statusJson(), "reviewer");
    await ctx.answerJson("c-000006", revSeat, "ready", {
      _tag: "Ready",
      findings: [],
      testFindings: [],
      priorResolutions: [],
    });
    await ctx.hostOnce();
    await ctx.answerJson("c-000002", ctx.leadSeat, "accept", { _tag: "Accept", decisions: [] });
    await ctx.hostOnce();
    return ctx;
  });

  it("reviews and accepts PR 723 on the legacy bundle", async () => {
    const ctx = await legacyAccepted();
    const view = await runTelar(ctx.binPath, ["case", "c-000002"], ctx.teamDir, ctx.home);
    expect(view.stdout).toContain("c-000002 outcome merging");
  });

  const legacyMergeRequested = checkpoint(async () => {
    const ctx = await legacyAccepted();
    await ctx.answerJson("c-000002", ctx.leadSeat, "merge", { _tag: "Merge", decisions: [] });
    await ctx.hostOnce();
    await ctx.answerJson("c-000002", ctx.leadSeat, "esc", {
      _tag: "LeadEscalation",
      area: "core",
      title: "Wait for stacked-merge recovery",
      doneWhen: "Recovery installed",
      question: "PR 723 merged with base refresh",
    });
    await ctx.hostOnce();
    return ctx;
  });

  it("reaches merge-requested with open escalation and active dependent waits on the legacy bundle", async () => {
    const ctx = await legacyMergeRequested();
    const view = await runTelar(ctx.binPath, ["case", "c-000002"], ctx.teamDir, ctx.home);
    expect(view.stdout).toContain("c-000002 outcome merge-requested");
  });

  const adoptedWorld = checkpoint(async () => {
    const ctx = await legacyMergeRequested();
    ctx.writeConfig("current-installation.mjs");
    expect((await runTelar(ctx.binPath, ["update"], ctx.teamDir, ctx.home)).status).toBe(0);
    const checked = await runTelar(ctx.binPath, ["check"], ctx.teamDir, ctx.home);
    expect(checked.status, `${checked.stdout}\n${checked.stderr}`).toBe(0);
    expect(checked.stdout).not.toContain("PINNED");
    await ctx.hostOnce();
    return ctx;
  });

  it("adopts the upgraded bundle with zero PINNED cases", async () => {
    const ctx = await adoptedWorld();
    const replay = await runTelar(ctx.binPath, ["replay"], ctx.teamDir, ctx.home);
    expect(replay.status, replay.stderr).toBe(0);
    expect(replay.stdout).toContain("REPLAY_OK stackdemo");
  });

  it("preserves PR 723 binding and active waits after adopting the upgraded bundle", async () => {
    const ctx = await adoptedWorld();
    const caseView = await runTelar(
      ctx.binPath,
      ["case", "c-000002", "--data"],
      ctx.teamDir,
      ctx.home,
    );
    expect(caseView.stdout).toContain("c-000002 outcome merge-requested");
    expect(caseView.stdout).toContain("originalPrNumber: 723");
    expect(caseView.stdout).toContain(`originalPrUrl: ${PR_URL}`);

    const waiting = await ctx.waitingCases();
    expect(waiting).toContain("c-000004");
    expect(waiting).toContain("c-000005");
  });

  const escalationClosedWorld = checkpoint(async () => {
    const ctx = await adoptedWorld();
    const reconcilePayload = {
      _tag: "ReconcileStack",
      finalHead: FINAL_HEAD,
      squash: SQUASH_SHA,
      decisions: [
        {
          decision: "Reconcile verified stacked PR 723 merge",
          why: "Base refresh preserved reviewed tree",
          evidence: [{ kind: "pull-request", id: "723", title: "Merged stacked PR" }],
        },
      ],
    };

    // Refused while escalation c-000007 is open.
    await ctx.answerJson("c-000002", ctx.leadSeat, "reconcile-blocked", reconcilePayload, false);

    // Close escalation without ending c-000002; both waits remain active.
    await ctx.answerJson("c-000007", ctx.cosSeat, "close-esc", {
      _tag: "CloseRequest",
      reason: "Recovery installed; proceed with ReconcileStack",
    });
    await ctx.hostOnce();
    const afterEscWaiting = await ctx.waitingCases();
    expect(afterEscWaiting).toContain("c-000004");
    expect(afterEscWaiting).toContain("c-000005");

    // First attempt with changed tree bounces back to merge-requested with refusal.
    worldState.stackedMerged = true;
    worldState.squashTree = CHANGED_TREE;
    await ctx.answerJson("c-000002", ctx.leadSeat, "reconcile-bad-tree", reconcilePayload);
    await ctx.hostOnce();
    const afterBadTree = await runTelar(
      ctx.binPath,
      ["case", "c-000002", "--data"],
      ctx.teamDir,
      ctx.home,
    );
    expect(afterBadTree.stdout).toContain("c-000002 outcome merge-requested");
    return { ...ctx, reconcilePayload };
  });

  it("refuses ReconcileStack while the escalation is open, keeps waits after escalation closes, and rejects a changed tree", async () => {
    await escalationClosedWorld();
  });

  const secondReadMutatedWorld = checkpoint(async () => {
    const ctx = await escalationClosedWorld();
    worldState.squashTree = SHARED_TREE;
    worldState.mutateAssocSecondRead = true;
    worldState.assocReadCount = 0;
    await ctx.answerJson(
      "c-000002",
      ctx.leadSeat,
      "reconcile-mutated-merged-at",
      ctx.reconcilePayload,
    );
    await ctx.hostOnce();
    return ctx;
  });

  it("refuses reconciliation and returns to merge-requested when the second association read changes merged_at", async () => {
    const ctx = await secondReadMutatedWorld();
    expect(worldState.assocReadCount).toBe(2);
    const view = await runTelar(ctx.binPath, ["case", "c-000002", "--data"], ctx.teamDir, ctx.home);
    expect(view.stdout).toContain("c-000002 outcome merge-requested");
    expect(view.stdout).toContain("mergeMode: ordinary");
    expect(view.stdout).toContain(
      "github.merged fail inconsistent-pr-data: associated PR entry disagrees with PR detail on recheck",
    );
    expect(view.stdout).toMatch(/repeated\s+reconcile-stack 2× stack-rejected 2×/);
    const timeLine = view.stdout.split("\n").find((line) => line.startsWith("time "));
    expect(timeLine).toBeDefined();
    expect(timeLine).not.toContain("main-checking");
  });

  const stackVerifiedWorld = checkpoint(async () => {
    const ctx = await secondReadMutatedWorld();
    worldState.mutateAssocSecondRead = false;
    worldState.squashTree = SHARED_TREE;
    worldState.releaseAssets = [];
    await ctx.answerJson("c-000002", ctx.leadSeat, "reconcile-ok", ctx.reconcilePayload);
    await ctx.hostOnce();
    return ctx;
  });

  it("verifies the matching stacked graph and advances to main-checking on the squash SHA", async () => {
    const ctx = await stackVerifiedWorld();
    const view = await runTelar(ctx.binPath, ["case", "c-000002", "--data"], ctx.teamDir, ctx.home);
    expect(view.stdout).toContain("c-000002 outcome main-checking");
    expect(view.stdout).toContain(`head: ${REVIEWED_HEAD}`);
    expect(view.stdout).toContain(`mainTarget: ${SQUASH_SHA}`);
    expect(view.stdout).toContain("mergeMode: stacked");
  });

  const releaseWaitingWorld = checkpoint(async () => {
    const ctx = await stackVerifiedWorld();
    // pass 1: main-checking -> release-waiting; pass 2: release.published observes empty assets -> stays release-waiting.
    await ctx.hostOnce();
    await ctx.hostOnce();
    return ctx;
  });

  it("holds release-waiting while release assets are empty", async () => {
    const ctx = await releaseWaitingWorld();
    const waitingRelease = await runTelar(
      ctx.binPath,
      ["case", "c-000002", "--data"],
      ctx.teamDir,
      ctx.home,
    );
    expect(waitingRelease.stdout).toContain("c-000002 outcome release-waiting");
  });

  const closedWorld = checkpoint(async () => {
    const ctx = await releaseWaitingWorld();
    worldState.releaseAssets = NINE_RELEASE_ASSETS;
    await ctx.hostOnce();
    return ctx;
  });

  it("closes once uploaded release artifacts arrive and unblocks only the single-prerequisite dependent", async () => {
    const ctx = await closedWorld();
    const closedView = await runTelar(ctx.binPath, ["case", "c-000002"], ctx.teamDir, ctx.home);
    expect(closedView.stdout).toContain("c-000002 outcome closed");

    const afterCloseWaiting = await ctx.waitingCases();
    expect(afterCloseWaiting).not.toContain("c-000004");
    expect(afterCloseWaiting).toContain("c-000005");
  });

  it("unblocks the dual-prerequisite dependent once its second prerequisite settles and replays cleanly", async () => {
    const ctx = await closedWorld();
    const withdraw = await runTelar(
      ctx.binPath,
      ["withdraw", "c-000003", "--reason", "Second prerequisite settled"],
      ctx.teamDir,
      ctx.home,
      { TELAR_SEAT: `stackdemo/${ctx.cosSeat}` },
    );
    expect(withdraw.status, `${withdraw.stdout}\n${withdraw.stderr}`).toBe(0);
    await ctx.hostOnce();
    const finalWaiting = await ctx.waitingCases();
    expect(finalWaiting).not.toContain("c-000005");

    const replay = await runTelar(ctx.binPath, ["replay"], ctx.teamDir, ctx.home);
    expect(replay.status, replay.stderr).toBe(0);
    expect(replay.stdout).toContain("REPLAY_OK stackdemo");
  });
});
