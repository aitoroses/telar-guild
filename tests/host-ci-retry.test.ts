import { GO } from "./lib/delivery-decisions.ts";
import { createServer } from "node:http";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, inject, it } from "vitest";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  HOST_SIZE_REFERENCE,
  INSTALL_DIR,
  checkpoint,
  createHostScratch,
  isJsonRecord,
  runTelar,
  seatOf,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-ci-retry-");

describe("guild host: CI required checks and RetryCi recovery", () => {
  const T0 = "2026-12-02T12:00:00Z";
  const T1 = "2026-12-02T12:01:00Z";
  const T2 = "2026-12-02T12:02:00Z";
  const T3 = "2026-12-02T12:03:00Z";
  const T4 = "2026-12-02T12:04:00Z";
  const HEAD_GREEN = "aaaa1111bbbb2222";
  const HEAD_FAIL = "cccc3333dddd4444";

  const checkRunsByHead: Record<string, readonly Readonly<Record<string, unknown>>[]> = {
    [HEAD_GREEN]: [
      {
        id: 101,
        name: "build",
        status: "completed",
        conclusion: "success",
        started_at: T0,
        completed_at: T1,
      },
      {
        id: 102,
        name: "test",
        status: "completed",
        conclusion: "cancelled",
        started_at: T0,
        completed_at: T1,
      },
    ],
    [HEAD_FAIL]: [
      {
        id: 201,
        name: "build",
        status: "completed",
        conclusion: "success",
        started_at: T0,
        completed_at: T1,
      },
      {
        id: 202,
        name: "test",
        status: "completed",
        conclusion: "cancelled",
        started_at: T0,
        completed_at: T1,
      },
    ],
  };

  const ciAfter = checkpoint(async () => {
    const binPath = inject("telarBin");
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const checkRunsMatch = /^\/repos\/acme\/api\/commits\/([^/]+)\/check-runs$/.exec(
        url.pathname,
      );
      if (checkRunsMatch !== null) {
        const head = checkRunsMatch[1] ?? "";
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ check_runs: checkRunsByHead[head] ?? [] }));
        return;
      }
      if (/^\/repos\/acme\/api\/commits\/[^/]+\/status$/.test(url.pathname)) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ statuses: [] }));
        return;
      }
      const pullsMatch = /^\/repos\/acme\/api\/commits\/([^/]+)\/pulls$/.exec(url.pathname);
      if (pullsMatch !== null) {
        const head = pullsMatch[1] ?? "";
        const prNumber = head === HEAD_GREEN ? 101 : head === HEAD_FAIL ? 102 : null;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify(
            prNumber === null
              ? []
              : [
                  {
                    number: prNumber,
                    head: { sha: head },
                    base: { ref: "main" },
                    state: "open",
                  },
                ],
          ),
        );
        return;
      }
      const prDetailMatch = /^\/repos\/acme\/api\/pulls\/(101|102)$/.exec(url.pathname);
      if (prDetailMatch !== null) {
        const prNum = Number(prDetailMatch[1]);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            number: prNum,
            state: "open",
            head: { sha: prNum === 101 ? HEAD_GREEN : HEAD_FAIL },
            base: { ref: "main", sha: "0000000000000000000000000000000000000000" },
            mergeable: true,
            mergeable_state: "clean",
          }),
        );
        return;
      }
      if (/^\/repos\/acme\/api\/pulls\/(101|102)\/files$/.test(url.pathname)) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([{ filename: "src/fix.ts", additions: 15, deletions: 5, changes: 20 }]),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });

    try {
      const rawAddress = server.address();
      if (rawAddress === null || typeof rawAddress === "string") {
        throw new Error("expected TCP server address");
      }
      const authority = `127.0.0.1:${String(rawAddress.port)}`;

      const root = path.join(scratch, "host-ci-after-floor");
      const installDir = path.join(root, "installation");
      const teamDir = path.join(root, "acme");
      const home = path.join(root, "home");
      mkdirSync(teamDir, { recursive: true });
      mkdirSync(home, { recursive: true });
      cpSync(INSTALL_DIR, installDir, { recursive: true });

      const baseBundle = readFileSync(path.join(INSTALL_DIR, "installation.mjs"), "utf8");
      const exportIdx = baseBundle.lastIndexOf("export{");
      expect(exportIdx).toBeGreaterThan(0);
      const exportClause = baseBundle.slice(exportIdx);
      const callId = /([$\w]+)\s+as\s+call\b/.exec(exportClause)?.[1];
      const declareId = /([$\w]+)\s+as\s+declare\b/.exec(exportClause)?.[1];
      const guildId = /([$\w]+)\s+as\s+guild\b/.exec(exportClause)?.[1];
      expect(callId).toBeDefined();
      expect(declareId).toBeDefined();
      expect(guildId).toBeDefined();
      const patchedBundle = `${baseBundle.slice(0, exportIdx)}
function __patchSpec(spec) {
  const out = JSON.parse(JSON.stringify(spec));
  for (const checkName of ["ci.green", "github.merged", "result.prod-size", "result.diff"]) {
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
          ci: { _tag: "Checks", requiredChecks: ["build", "test"] },
        },
      ],
      doneWhen: "API checks pass",
      productionReady: false,
    },
  ],
  initialCases: [
    {
      project: "api-proj",
      title: "Stale then green rerun",
      doneWhen: "Merges cleanly after stale cancelled run",
      subtraction: "Drop obsolete flag",
    },
    {
      project: "api-proj",
      title: "Stale then genuinely new failure",
      doneWhen: "Re-enters ci-failed on new failure after floor",
      subtraction: "Drop obsolete helper",
    },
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
        expect(res.status, res.stderr).toBe(0);
      };
      const statusJson = async () => {
        const res = await runTelar(binPath, ["status", "--json"], teamDir, home);
        expect(res.status, res.stderr).toBe(0);
        const view = parseStatusView(res);
        const parsed: unknown = JSON.parse(res.stdout);
        const rawWaiting =
          isJsonRecord(parsed) && Array.isArray(parsed["waiting"]) ? parsed["waiting"] : [];
        return { ...view, waiting: rawWaiting };
      };
      const showSeat = async (seat: string) => {
        const res = await runTelar(binPath, ["show", "--json", "--full"], teamDir, home, {
          TELAR_SEAT: `acme/${seat}`,
        });
        expect(res.status, res.stderr).toBe(0);
        const parsed: unknown = JSON.parse(res.stdout);
        if (!isJsonRecord(parsed)) throw new Error(`not a seat view: ${res.stdout}`);
        const rawCases = Array.isArray(parsed["cases"]) ? parsed["cases"] : [];
        const rawDebts = Array.isArray(parsed["debts"]) ? parsed["debts"] : [];
        const cases = rawCases.filter(isJsonRecord).map((c) => ({
          id: String(c["case"]),
          protocol: String(c["protocol"]),
          state: String(c["state"]),
          parent: typeof c["parent"] === "string" ? c["parent"] : null,
        }));
        const debts = rawDebts.filter(isJsonRecord).map((d) => ({
          case: String(d["case"]),
          shape: String(d["shape"]),
          waiting: d["waiting"] === true,
        }));
        return { cases, debts };
      };
      const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
        const p = path.join(root, `${name}.json`);
        writeFileSync(p, JSON.stringify(payload), "utf8");
        return runTelar(binPath, ["answer", caseId, p], teamDir, home, {
          TELAR_SEAT: `acme/${seat}`,
        });
      };

      const findSeatForCase = async (
        seats: readonly { readonly seat: string; readonly role: string }[],
        role: string,
        caseId: string,
      ) => {
        for (const s of seats.filter((entry) => entry.role === role)) {
          const sv = await showSeat(s.seat);
          if (sv.debts.some((debt) => debt.case === caseId)) return s.seat;
        }
        return "";
      };

      // Drive both outcomes in lockstep to merging so the host runs only 4 setup passes total.
      await hostOnce();
      const st1 = await statusJson();
      const archSeat = seatOf(st1, "architect");
      const designPayload = {
        _tag: "Design",
        decisions: [],
        summary: "Small targeted fix",
        removes: "Dead code",
        plan: [{ title: "Fix issue", estLines: 20 }],
        estimatedLines: 20,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["Existing behavior outside the change stays the same"],
        outOfScope: [],
      };
      for (const caseId of ["c-000002", "c-000003"] as const) {
        const d = await answerJson(caseId, archSeat, `${caseId}-design`, designPayload);
        expect(d.status, d.stderr).toBe(0);
      }

      await hostOnce();
      const st2 = await statusJson();
      const leadSeat = seatOf(st2, "lead");
      for (const caseId of ["c-000002", "c-000003"] as const) {
        const g = await answerJson(caseId, leadSeat, `${caseId}-go`, GO);
        expect(g.status, g.stderr).toBe(0);
      }

      await hostOnce();
      const st3 = await statusJson();
      const builders = st3.seats.filter((s) => s.role === "builder");
      const b1Seat = await findSeatForCase(builders, "builder", "c-000002");
      const b2Seat = builders.find((s) => s.seat !== b1Seat)?.seat ?? "";
      expect(b1Seat).not.toBe("");
      expect(b2Seat).not.toBe("");
      const b1 = await answerJson("c-000002", b1Seat, "c2-built", {
        _tag: "Built",
        decisions: [],
        repo: "api",
        head: HEAD_GREEN,
        prodChangedLines: 20,
        totalChangedLines: 20,
        realStartCheck: { command: "just check", result: "passed" },
        removedLines: 5,
      });
      expect(b1.status, b1.stderr).toBe(0);
      const b2 = await answerJson("c-000003", b2Seat, "c3-built", {
        _tag: "Built",
        decisions: [],
        repo: "api",
        head: HEAD_FAIL,
        prodChangedLines: 20,
        totalChangedLines: 20,
        realStartCheck: { command: "just check", result: "passed" },
        removedLines: 5,
      });
      expect(b2.status, b2.stderr).toBe(0);

      await hostOnce();
      const leadReadingView = await showSeat(leadSeat);
      const r1Id =
        leadReadingView.cases.find((c) => c.protocol === "reading" && c.parent === "c-000002")
          ?.id ?? "";
      const r2Id =
        leadReadingView.cases.find((c) => c.protocol === "reading" && c.parent === "c-000003")
          ?.id ?? "";
      expect(r1Id).not.toBe("");
      expect(r2Id).not.toBe("");
      const st4 = await statusJson();
      const reviewers = st4.seats.filter((s) => s.role === "reviewer");
      const rev1Seat = await findSeatForCase(reviewers, "reviewer", r1Id);
      const rev2Seat = reviewers.find((s) => s.seat !== rev1Seat)?.seat ?? "";
      expect(rev1Seat).not.toBe("");
      expect(rev2Seat).not.toBe("");
      const readyPayload = { _tag: "Ready", findings: [], testFindings: [], priorResolutions: [] };
      const r1 = await answerJson(r1Id, rev1Seat, "r1-ready", readyPayload);
      expect(r1.status, r1.stderr).toBe(0);
      const r2 = await answerJson(r2Id, rev2Seat, "r2-ready", readyPayload);
      expect(r2.status, r2.stderr).toBe(0);

      for (const caseId of ["c-000002", "c-000003"] as const) {
        const acc = await answerJson(caseId, leadSeat, `${caseId}-accept`, {
          _tag: "Accept",
          decisions: [],
        });
        expect(acc.status, acc.stderr).toBe(0);
      }
      return { server, teamDir, home, leadSeat, hostOnce, statusJson, showSeat, answerJson };
    } catch (error) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      throw error;
    }
  });
  it("drives two outcomes on one repo to merging behind required checks", async () => {
    await ciAfter();
  }, 30_000);

  it("ignores stale cancelled CI runs after RetryCi { after } across host passes, recovers to Merge without a second RetryCi, and still catches genuinely new failures", async () => {
    const binPath = inject("telarBin");
    const { server, teamDir, home, leadSeat, hostOnce, statusJson, showSeat, answerJson } =
      await ciAfter();
    try {
      // Initial poll: both outcomes see cancelled (T1) and auto-transition merging -> ci-failed.
      await hostOnce();
      const afterInitialFail = await showSeat(leadSeat);
      expect(afterInitialFail.cases.find((c) => c.id === "c-000002")?.state).toBe("ci-failed");
      expect(afterInitialFail.cases.find((c) => c.id === "c-000003")?.state).toBe("ci-failed");
      expect(afterInitialFail.debts.find((d) => d.case === "c-000002" && d.waiting)).toMatchObject({
        shape: "outcome-lead-answer",
        waiting: true,
      });

      // Malformed RetryCi.after values must be refused before transitioning, leaving ciAfter ""
      // and retry count at 0 so the subsequent valid RetryCi still succeeds on attempt 1 of 3.
      for (const [tag, badAfter] of [
        ["bad-missing-z", "2026-12-02 14:00"],
        ["bad-calendar", "2026-02-30T00:00:00Z"],
      ] as const) {
        const refused = await answerJson("c-000002", leadSeat, `s1-retry-${tag}`, {
          _tag: "RetryCi",
          after: badAfter,
        });
        expect(refused.status).not.toBe(0);
        expect(JSON.parse(refused.stdout)).toMatchObject({
          code: "INVALID_ANSWER_SHAPE",
          fields: [{ code: "validator:telar.std/iso-utc/1", path: "/after" }],
        });
      }
      const afterRefusals = await showSeat(leadSeat);
      const c2AfterRefusals = afterRefusals.cases.find((c) => c.id === "c-000002");
      expect(c2AfterRefusals?.state).toBe("ci-failed");
      const c2Case = await runTelar(
        binPath,
        ["case", "c-000002", "--data", "--json"],
        teamDir,
        home,
        {
          TELAR_SEAT: `acme/${leadSeat}`,
        },
      );
      expect(c2Case.status, c2Case.stderr).toBe(0);
      const c2CaseDoc: unknown = JSON.parse(c2Case.stdout);
      const c2Data =
        isJsonRecord(c2CaseDoc) && isJsonRecord(c2CaseDoc["data"]) ? c2CaseDoc["data"] : undefined;
      expect(c2Data?.["ciAfter"]).toBe("");
      const trailPath = path.join(home, ".local", "share", "telar", "acme", "trail.sqlite");
      const countRetries = () => {
        const db = new DatabaseSync(trailPath, { readOnly: true });
        const row = db
          .prepare(
            "SELECT COUNT(*) AS n FROM facts WHERE case_id = 'c-000002' AND kind = 'step-taken' AND json_extract(payload, '$.from') = 'ci-failed' AND json_extract(payload, '$.to') = 'merging'",
          )
          .get();
        db.close();
        return row?.["n"];
      };
      expect(countRetries()).toBe(0);

      // Lead answers RetryCi { after: T2 } on both outcomes (T2 > T1).
      const retry1 = await answerJson("c-000002", leadSeat, "s1-retry", {
        _tag: "RetryCi",
        after: T2,
      });
      expect(retry1.status, retry1.stderr).toBe(0);
      const retry2 = await answerJson("c-000003", leadSeat, "s2-retry", {
        _tag: "RetryCi",
        after: T2,
      });
      expect(retry2.status, retry2.stderr).toBe(0);

      // Pass 1: fake GitHub STILL returns ONLY the old stale cancelled run (completed_at: T1 <= T2).
      // Both outcomes must stay in merging, awaiting ci.green with after: T2, without burning a retry.
      await hostOnce();
      const afterStale = await showSeat(leadSeat);
      expect(afterStale.cases.find((c) => c.id === "c-000002")?.state).toBe("merging");
      expect(afterStale.cases.find((c) => c.id === "c-000003")?.state).toBe("merging");
      const statusAfterStale = await statusJson();
      expect(statusAfterStale.waiting).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ case: "c-000002", state: "merging" }),
          expect.objectContaining({ case: "c-000003", state: "merging" }),
        ]),
      );
      for (const [caseId, expectedHead] of [
        ["c-000002", HEAD_GREEN],
        ["c-000003", HEAD_FAIL],
      ] as const) {
        const caseRes = await runTelar(
          binPath,
          ["case", caseId, "--data", "--json"],
          teamDir,
          home,
        );
        expect(caseRes.status, caseRes.stderr).toBe(0);
        const caseDoc: unknown = JSON.parse(caseRes.stdout);
        expect(caseDoc).toMatchObject({
          case: caseId,
          state: "merging",
          data: { repo: "api", head: expectedHead, ciAfter: T2 },
        });
        const nextSteps =
          isJsonRecord(caseDoc) && Array.isArray(caseDoc["nextSteps"]) ? caseDoc["nextSteps"] : [];
        const hasPendingCiGreen = nextSteps.some(
          (st) =>
            isJsonRecord(st) &&
            Array.isArray(st["needs"]) &&
            st["needs"].some(
              (n) =>
                isJsonRecord(n) &&
                n["kind"] === "check" &&
                n["status"] === "pending" &&
                typeof n["detail"] === "string" &&
                n["detail"].includes("ci.green"),
            ),
        );
        expect(hasPendingCiGreen, caseRes.stdout).toBe(true);
      }

      // Pass 2: Sequence 1 has a new pending rerun (started_at: T3 > T2);
      // Sequence 2 has a genuinely NEW failed rerun (completed_at: T4 > T2).
      checkRunsByHead[HEAD_GREEN] = [
        ...(checkRunsByHead[HEAD_GREEN] ?? []),
        {
          id: 103,
          name: "test",
          status: "in_progress",
          conclusion: null,
          started_at: T3,
          completed_at: null,
        },
      ];
      checkRunsByHead[HEAD_FAIL] = [
        ...(checkRunsByHead[HEAD_FAIL] ?? []),
        {
          id: 203,
          name: "test",
          status: "completed",
          conclusion: "failure",
          started_at: T3,
          completed_at: T4,
        },
      ];
      await hostOnce();
      const afterPass2 = await showSeat(leadSeat);
      expect(afterPass2.cases.find((c) => c.id === "c-000002")?.state).toBe("merging");
      expect(afterPass2.cases.find((c) => c.id === "c-000003")?.state).toBe("ci-failed");
      expect(afterPass2.debts.find((d) => d.case === "c-000003" && d.waiting)).toMatchObject({
        shape: "outcome-lead-answer",
        waiting: true,
      });

      // Pass 3: Sequence 1's new rerun finishes green -> ci.green = true, lead wakes for Merge
      // WITHOUT any second RetryCi.
      checkRunsByHead[HEAD_GREEN] = [
        {
          id: 101,
          name: "build",
          status: "completed",
          conclusion: "success",
          started_at: T0,
          completed_at: T1,
        },
        {
          id: 102,
          name: "test",
          status: "completed",
          conclusion: "cancelled",
          started_at: T0,
          completed_at: T1,
        },
        {
          id: 103,
          name: "test",
          status: "completed",
          conclusion: "success",
          started_at: T3,
          completed_at: T4,
        },
      ];
      await hostOnce();
      const afterPass3 = await showSeat(leadSeat);
      expect(afterPass3.cases.find((c) => c.id === "c-000002")?.state).toBe("merging");
      expect(afterPass3.debts.find((d) => d.case === "c-000002" && d.waiting)).toMatchObject({
        shape: "outcome-lead-answer",
        waiting: true,
      });

      const merged = await answerJson("c-000002", leadSeat, "s1-merge", {
        _tag: "Merge",
        decisions: [],
      });
      expect(merged.status, merged.stderr).toBe(0);
      const afterMerge = await showSeat(leadSeat);
      expect(afterMerge.cases.find((c) => c.id === "c-000002")?.state).toBe("merge-requested");

      // Confirm only 1 retry-ci step was taken on c-000002 and trail replays cleanly.
      expect(countRetries()).toBe(1);

      const replayed = await runTelar(binPath, ["replay"], teamDir, home);
      expect(replayed.status, replayed.stderr).toBe(0);
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
  }, 30_000);
});
