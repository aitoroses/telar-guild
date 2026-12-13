import { createServer } from "node:http";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, inject, it } from "vitest";
import { RECORDED_2026_12_09_PRS } from "../modules/scenarios/index.ts";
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

const scratch = createHostScratch("host-prod-size-replay-");

describe("guild host: 2026-12-09 PR result.prod-size replay", () => {
  const recordedPrByNumber = new Map(RECORDED_2026_12_09_PRS.map((f) => [f.number, f]));
  const recordedPrByHead = new Map(RECORDED_2026_12_09_PRS.map((f) => [f.headSha, f]));
  const recordedHeadOf = (prNum: number) => {
    const entry = recordedPrByNumber.get(prNum);
    if (entry === undefined) throw new Error(`missing fixture for PR #${String(prNum)}`);
    return entry.headSha;
  };
  let prodSizeServer: ReturnType<typeof createServer> | undefined;
  afterAll(async () => {
    if (prodSizeServer !== undefined && prodSizeServer.listening) {
      await new Promise<void>((resolve) => {
        prodSizeServer?.close(() => resolve());
      });
    }
  });

  const prodSizeReplayDesigned = checkpoint(async () => {
    const binPath = inject("telarBin");
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const pullsMatch = /^\/repos\/acme\/api\/commits\/([^/]+)\/pulls$/.exec(url.pathname);
      if (pullsMatch !== null) {
        const head = pullsMatch[1] ?? "";
        const entry = recordedPrByHead.get(head);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify(
            entry === undefined
              ? []
              : [
                  {
                    number: entry.number,
                    head: { sha: entry.headSha },
                    base: { ref: entry.baseRef, sha: entry.baseSha },
                    state: "open",
                    html_url: `https://github.com/acme/api/pull/${String(entry.number)}`,
                  },
                ],
          ),
        );
        return;
      }
      const detailMatch = /^\/repos\/acme\/api\/pulls\/(\d+)$/.exec(url.pathname);
      if (detailMatch !== null) {
        const entry = recordedPrByNumber.get(Number(detailMatch[1]));
        if (entry !== undefined) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              number: entry.number,
              state: "open",
              head: { sha: entry.headSha },
              base: { ref: entry.baseRef, sha: entry.baseSha },
            }),
          );
          return;
        }
      }
      const filesMatch = /^\/repos\/acme\/api\/pulls\/(\d+)\/files$/.exec(url.pathname);
      if (filesMatch !== null) {
        const entry = recordedPrByNumber.get(Number(filesMatch[1]));
        if (entry !== undefined) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(entry.files));
          return;
        }
      }
      if (url.pathname === "/repos/acme/api/contents/.gitattributes") {
        const ref = url.searchParams.get("ref") ?? "";
        const entry = recordedPrByHead.get(ref);
        if (entry !== undefined && entry.gitattributes.length > 0) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              encoding: "base64",
              content: Buffer.from(entry.gitattributes, "utf8").toString("base64"),
            }),
          );
          return;
        }
      }
      res.writeHead(404);
      res.end();
    });
    prodSizeServer = server;
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const rawAddress = server.address();
    if (rawAddress === null || typeof rawAddress === "string") {
      throw new Error("expected TCP server address");
    }
    const authority = `127.0.0.1:${String(rawAddress.port)}`;

    const root = path.join(scratch, "host-prod-size-replay");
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
  const obs = out.checks["result.prod-size"]?.observe;
  if (obs && typeof obs.params === "object" && obs.params !== null) {
    obs.params.apiScheme = "http";
    obs.params.apiAuthority = ${JSON.stringify(authority)};
  }
  const guildGrant = out.roster.grants["guild"];
  if (guildGrant) {
    guildGrant.network.push({
      scheme: "http",
      authority: ${JSON.stringify(authority)},
      methods: ["GET"],
      pathPrefixes: ["/repos/"],
    });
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
      doneWhen: "PR size checked against real diff",
      productionReady: false,
    },
  ],
  initialCases: [
    { project: "api-proj", title: "PR 479 replay", doneWhen: "Refused", subtraction: "Old 479" },
    { project: "api-proj", title: "PR 483 replay", doneWhen: "Refused", subtraction: "Old 483" },
    { project: "api-proj", title: "PR 484 replay", doneWhen: "Refused", subtraction: "Old 484" },
    { project: "api-proj", title: "PR 488 replay", doneWhen: "Passes", subtraction: "Old 488" },
    { project: "api-proj", title: "PR 491 split parent", doneWhen: "Part refused", subtraction: "Old 491" },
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
      const res = await runTelar(binPath, ["answer", caseId, p], teamDir, home, {
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, `${name}: ${res.stdout}\n${res.stderr}`).toBe(0);
    };

    await hostOnce();
    const archSeat = seatOf(await statusJson(), "architect");
    const designPayload = {
      _tag: "Design",
      decisions: [],
      summary: "Small targeted change",
      removes: "Legacy helper",
      plan: [{ title: "Apply change", estLines: 300 }],
      estimatedLines: 300,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    };
    for (const caseId of ["c-000002", "c-000003", "c-000004", "c-000005"] as const) {
      await answerJson(caseId, archSeat, `${caseId}-design`, designPayload);
    }
    await answerJson("c-000006", archSeat, "c6-large-design", {
      ...designPayload,
      summary: "Large multi-part feature exceeding 1000 lines",
      plan: [
        { title: "Part A", estLines: 650 },
        { title: "Part B", estLines: 550 },
      ],
      estimatedLines: 1200,
    });

    return {
      root,
      teamDir,
      home,
      archSeat,
      designPayload,
      hostOnce,
      statusJson,
      showSeat,
      answerJson,
    };
  });

  it("designs four root outcomes and one large split-parent design for the 2026-12-09 PR replay", async () => {
    await prodSizeReplayDesigned();
  });

  const prodSizeReplaySplit = checkpoint(async () => {
    const state = await prodSizeReplayDesigned();
    await state.hostOnce();
    const st2 = await state.statusJson();
    const leadSeat = seatOf(st2, "lead");
    const revSeat = seatOf(st2, "reviewer");
    const revView = await state.showSeat(revSeat);
    const designSizeCase = revView.cases.find((c) => c.parent === "c-000006")?.id ?? "";
    expect(designSizeCase).not.toBe("");
    await state.answerJson(designSizeCase, revSeat, "c6-judge-split", {
      option: "split",
      probability: 0.95,
      cost: 0.002,
      rationale: "Exceeds 1,000 production lines; split into stacked parts.",
      evidence: [
        {
          kind: "pull-request",
          id: "488",
          title: "Merged PR 488 of the same kind: 112 production lines",
        },
      ],
    });
    for (const caseId of ["c-000002", "c-000003", "c-000004", "c-000005"] as const) {
      await state.answerJson(caseId, leadSeat, `${caseId}-go`, { _tag: "Go", decisions: [] });
    }
    await state.hostOnce();
    await state.answerJson("c-000006", leadSeat, "c6-split", {
      _tag: "SplitPart",
      title: "PR 491 split part",
      doneWhen: "Part 491 refused on real prod diff",
      after: [],
      decisions: [],
    });
    return { ...state, leadSeat };
  });

  it("judges design-size with PR evidence and opens the split part for the 2026-12-09 PR replay", async () => {
    await prodSizeReplaySplit();
  });

  const prodSizeReplayPartReady = checkpoint(async () => {
    const state = await prodSizeReplaySplit();
    await state.hostOnce();
    const leadAfterSplit = await state.showSeat(state.leadSeat);
    const partCaseId =
      leadAfterSplit.cases.find((c) => c.protocol === "outcome" && c.parent === "c-000006")?.id ??
      "";
    expect(partCaseId).not.toBe("");
    await state.answerJson(partCaseId, state.archSeat, "part-design", state.designPayload);
    await state.hostOnce();
    await state.answerJson(partCaseId, state.leadSeat, "part-go", { _tag: "Go", decisions: [] });
    await state.hostOnce();
    return { ...state, partCaseId };
  });

  it("walks the split part to building alongside the four root outcomes", async () => {
    await prodSizeReplayPartReady();
  });

  const prodSizeReplayBuilt = checkpoint(async () => {
    const state = await prodSizeReplayPartReady();
    const st = await state.statusJson();
    const builders = st.seats.filter((s) => s.role === "builder");
    const builderByCase = new Map<string, string>();
    for (const s of builders) {
      const sv = await state.showSeat(s.seat);
      for (const d of sv.debts) {
        builderByCase.set(d.case, s.seat);
      }
    }

    const builtCases = [
      { caseId: "c-000002", head: recordedHeadOf(479), reportedProd: 112, reportedTotal: 112 },
      { caseId: "c-000003", head: recordedHeadOf(483), reportedProd: 300, reportedTotal: 600 },
      { caseId: "c-000004", head: recordedHeadOf(484), reportedProd: 300, reportedTotal: 1200 },
      { caseId: "c-000005", head: recordedHeadOf(488), reportedProd: 112, reportedTotal: 328 },
      {
        caseId: state.partCaseId,
        head: recordedHeadOf(491),
        reportedProd: 300,
        reportedTotal: 300,
      },
    ] as const;

    for (const entry of builtCases) {
      const bSeat = builderByCase.get(entry.caseId);
      if (bSeat === undefined) throw new Error(`no builder seated for ${entry.caseId}`);
      await state.answerJson(entry.caseId, bSeat, `${entry.caseId}-built`, {
        _tag: "Built",
        decisions: [],
        repo: "api",
        head: entry.head,
        prodChangedLines: entry.reportedProd,
        totalChangedLines: entry.reportedTotal,
        realStartCheck: { command: "just check", result: "passed" },
        removedLines: 5,
      });
    }

    await state.hostOnce();
    return state;
  });

  it("submits the 2026-12-09 Built answers and observes real PR production diffs via fake GitHub", async () => {
    await prodSizeReplayBuilt();
  });

  it("replays the 2026-12-09 PRs against fake GitHub: refuses #479, #483, #484 and split part #491 before reading and lets #488 enter reading", async () => {
    const state = await prodSizeReplayBuilt();

    const leadView = await state.showSeat(state.leadSeat);
    const stateByCase = new Map(leadView.cases.map((c) => [c.id, c.state]));
    expect(stateByCase.get("c-000002")).toBe("size-refused");
    expect(stateByCase.get("c-000003")).toBe("size-refused");
    expect(stateByCase.get("c-000004")).toBe("size-refused");
    expect(stateByCase.get(state.partCaseId)).toBe("size-refused");
    expect(stateByCase.get("c-000005")).toBe("reading");

    for (const refusedCase of ["c-000002", "c-000003", "c-000004", state.partCaseId] as const) {
      expect(
        leadView.cases.filter((c) => c.protocol === "reading" && c.parent === refusedCase),
      ).toEqual([]);
      expect(leadView.debts.some((d) => d.case === refusedCase && d.waiting)).toBe(true);
    }
    expect(
      leadView.cases.filter((c) => c.protocol === "reading" && c.parent === "c-000005"),
    ).toHaveLength(1);

    const trailPath = path.join(state.home, ".local", "share", "telar", "acme", "trail.sqlite");
    const db = new DatabaseSync(trailPath, { readOnly: true });
    const rows = db.prepare("SELECT payload FROM facts WHERE kind = 'check-observed'").all();
    db.close();
    const observedByHead = new Map<
      string,
      {
        readonly ok: boolean;
        readonly readings?: Readonly<Record<string, unknown>>;
        readonly refs?: readonly { readonly kind: string; readonly id: string }[];
      }
    >();
    for (const row of rows) {
      const rawPayload = row["payload"];
      if (typeof rawPayload !== "string") continue;
      const parsed: unknown = JSON.parse(rawPayload);
      if (!isJsonRecord(parsed) || parsed["check"] !== "result.prod-size") continue;
      const args = isJsonRecord(parsed["args"]) ? parsed["args"] : undefined;
      const head = typeof args?.["head"] === "string" ? args["head"] : undefined;
      const evidence = isJsonRecord(parsed["evidence"]) ? parsed["evidence"] : undefined;
      if (head === undefined || typeof parsed["ok"] !== "boolean") continue;
      observedByHead.set(head, {
        ok: parsed["ok"],
        ...(isJsonRecord(evidence?.["readings"]) ? { readings: evidence["readings"] } : {}),
        ...(Array.isArray(evidence?.["refs"])
          ? {
              refs: evidence["refs"].filter(isJsonRecord).map((r) => ({
                kind: String(r["kind"]),
                id: String(r["id"]),
              })),
            }
          : {}),
      });
    }

    for (const [prNum, expectedProd, expectedFiles] of [
      [479, 3691, 25],
      [483, 3539, 36],
      [484, 3684, 37],
      [491, 4202, 22],
    ] as const) {
      const obs = observedByHead.get(recordedHeadOf(prNum));
      expect(obs?.ok, `PR #${String(prNum)}`).toBe(false);
      expect(obs?.readings?.["prodLines"]).toBe(expectedProd);
      expect(obs?.readings?.["prodFiles"]).toBe(expectedFiles);
      const refusal = obs?.refs?.find((r) => r.kind === "size-refusal");
      expect(refusal?.id).toContain(`PR #${String(prNum)}`);
      expect(refusal?.id).toContain("stacked parts");
    }
    const obs488 = observedByHead.get(recordedHeadOf(488));
    expect(obs488?.ok).toBe(true);
    expect(obs488?.readings?.["prodLines"]).toBe(112);
    expect(obs488?.readings?.["prodFiles"]).toBe(6);
  });
});
