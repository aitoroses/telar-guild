import { GO } from "./lib/delivery-decisions.ts";
import { createServer } from "node:http";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, inject, it } from "vitest";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  INSTALL_DIR,
  checkpoint,
  createHostScratch,
  isJsonRecord,
  runTelar,
  seatOf,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-withdraw-live-");

describe("guild host: live withdraw and PR closure", () => {
  let withdrawServer: ReturnType<typeof createServer> | undefined;
  afterAll(async () => {
    if (withdrawServer !== undefined && withdrawServer.listening) {
      await new Promise<void>((resolve) => {
        withdrawServer?.close(() => resolve());
      });
    }
  });

  const withdrawLiveOrdered = checkpoint(async () => {
    const binPath = inject("telarBin");
    const patchedPulls: { readonly number: number; readonly body: string }[] = [];
    const openPulls: {
      readonly number: number;
      readonly state: string;
      readonly merged_at: string | null;
      readonly head: {
        readonly sha: string;
        readonly ref: string;
        readonly repo?: { readonly full_name: string } | null;
      };
    }[] = [];

    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/repos/acme/api/pulls") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(openPulls));
        return;
      }
      const patchMatch = /^\/repos\/acme\/api\/pulls\/(\d+)$/.exec(url.pathname);
      if (req.method === "PATCH" && patchMatch !== null) {
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => {
          const num = Number(patchMatch[1]);
          const body = Buffer.concat(chunks).toString("utf8");
          patchedPulls.push({ number: num, body });
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ number: num, state: "closed" }));
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });
    withdrawServer = server;
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const rawAddress = server.address();
    if (rawAddress === null || typeof rawAddress === "string") {
      throw new Error("expected TCP server address");
    }
    const authority = `127.0.0.1:${String(rawAddress.port)}`;

    const root = path.join(scratch, "host-withdraw-close-prs");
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
      doneWhen: "Checks green",
      productionReady: false,
    },
    {
      id: "other-proj",
      area: "web",
      kinds: ["service"],
      repos: [
        {
          id: "other",
          remote: "git@github.com:acme/other.git",
          defaultBranch: "main",
          idealPath: "docs/ideal.md",
          ci: { _tag: "Checks", requiredChecks: ["build"] },
        },
      ],
      doneWhen: "Checks green",
      productionReady: false,
    },
  ],
  initialCases: [
    { area: "web", title: "Live withdraw topic", question: "Track withdraw and independent order" },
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
    const showCases = async (seat: string) => {
      const res = await runTelar(binPath, ["show", "--json", "--full"], teamDir, home, {
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, res.stderr).toBe(0);
      const parsed: unknown = JSON.parse(res.stdout);
      if (!isJsonRecord(parsed) || !Array.isArray(parsed["cases"])) {
        throw new Error(`unexpected show output: ${res.stdout}`);
      }
      return parsed["cases"].filter(isJsonRecord).map((c) => ({
        id: String(c["case"]),
        protocol: String(c["protocol"]),
        state: String(c["state"]),
        phase: String(c["phase"]),
        parent: typeof c["parent"] === "string" ? c["parent"] : null,
      }));
    };

    await hostOnce();
    const st0 = await statusJson();
    const cosSeat = seatOf(st0, "chief-of-staff");
    const convCase = (await showCases(cosSeat)).find((c) => c.protocol === "conversation");
    if (convCase === undefined) throw new Error("expected initial conversation case");

    await answerJson(convCase.id, cosSeat, "order-main", {
      _tag: "Order",
      project: "api-proj",
      title: "Outcome to withdraw",
      doneWhen: "Checks green",
      subtraction: "Remove old code",
      decisions: [],
    });
    await hostOnce();

    const outcomeCase = (await showCases(cosSeat)).find(
      (c) => c.protocol === "outcome" && c.parent === convCase.id,
    );
    if (outcomeCase === undefined) throw new Error("expected ordered outcome");
    const archSeat = seatOf(await statusJson(), "architect");

    return {
      binPath,
      teamDir,
      home,
      cosSeat,
      archSeat,
      convId: convCase.id,
      outcomeId: outcomeCase.id,
      openPulls,
      patchedPulls,
      hostOnce,
      statusJson,
      answerJson,
      showCases,
    };
  });

  const withdrawLiveBuilt = checkpoint(async () => {
    const ordered = await withdrawLiveOrdered();
    await ordered.answerJson(ordered.outcomeId, ordered.archSeat, "design", {
      _tag: "Design",
      summary: "Pure code move for live withdraw proof",
      removes: "Old file location",
      plan: [{ title: "Move module", estLines: 40 }],
      estimatedLines: 40,
      sizeReference: {
        pr: { kind: "pull-request", id: "100", title: "Similar small move" },
        prodLines: 40,
        sameKind: "Small file move",
      },
      changeKind: "move",
      invariants: ["Behavior unchanged"],
      outOfScope: [],
      decisions: [],
    });
    await ordered.hostOnce();
    const leadSeat = seatOf(await ordered.statusJson(), "lead");
    await ordered.answerJson(ordered.outcomeId, leadSeat, "go", GO);
    await ordered.hostOnce();

    return { ...ordered, leadSeat };
  });

  const withdrawLiveReady = checkpoint(async () => {
    const base = await withdrawLiveBuilt();
    const builderSeat = seatOf(await base.statusJson(), "builder");
    const builtHead = "cafe0123456789abcdef0123456789abcdef0123";
    await base.answerJson(base.outcomeId, builderSeat, "built", {
      _tag: "Built",
      decisions: [],
      repo: "api",
      head: builtHead,
      prodChangedLines: 40,
      totalChangedLines: 40,
      removedLines: 20,
      realStartCheck: { command: "just check", result: "passed" },
    });
    await base.hostOnce();

    await base.answerJson(base.outcomeId, base.leadSeat, "escalate", {
      _tag: "LeadEscalation",
      title: "Needs separate follow-up",
      doneWhen: "Chief decides",
      area: "web",
      question: "Order separate work?",
    });
    await base.hostOnce();

    const escCase = (await base.showCases(base.cosSeat)).find(
      (c) => c.protocol === "escalation" && c.parent === base.outcomeId,
    );
    if (escCase === undefined) throw new Error("expected open escalation");

    await base.answerJson(escCase.id, base.cosSeat, "order-independent", {
      _tag: "Order",
      project: "other-proj",
      title: "Independent follow-up",
      doneWhen: "Lands independently",
      subtraction: "Remove workaround",
      decisions: [],
    });
    await base.hostOnce();

    const cases = await base.showCases(base.cosSeat);
    const readingCase = cases.find((c) => c.protocol === "reading" && c.parent === base.outcomeId);
    const independentCase = cases.find(
      (c) => c.protocol === "outcome" && c.parent === base.convId && c.id !== base.outcomeId,
    );
    if (readingCase === undefined || independentCase === undefined) {
      throw new Error("expected reading and independent outcome under conversation");
    }

    return {
      ...base,
      builderSeat,
      builtHead,
      readingId: readingCase.id,
      escId: escCase.id,
      independentId: independentCase.id,
    };
  });

  it("orders a live outcome for withdraw proof", async () => {
    const state = await withdrawLiveOrdered();
    const byId = new Map((await state.showCases(state.cosSeat)).map((c) => [c.id, c]));
    expect(byId.get(state.outcomeId)?.state).toBe("designing");
  });

  it("walks a live outcome to building before withdraw proof", async () => {
    const state = await withdrawLiveBuilt();
    const byId = new Map((await state.showCases(state.cosSeat)).map((c) => [c.id, c]));
    expect(byId.get(state.outcomeId)?.state).toBe("building");
  });

  it("prepares a live outcome in reading with an escalation that ordered an independent outcome under conversation", async () => {
    const state = await withdrawLiveReady();
    const byId = new Map((await state.showCases(state.cosSeat)).map((c) => [c.id, c]));
    expect(byId.get(state.outcomeId)?.state).toBe("reading");
    expect(byId.get(state.readingId)?.phase).toBe("open");
    expect(byId.get(state.escId)?.phase).toBe("open");
    expect(byId.get(state.independentId)?.parent).toBe(state.convId);
    expect(byId.get(state.independentId)?.phase).toBe("open");
  });

  it("withdraws the live outcome from reading, closes matching open PRs via action:run read view, and keeps the independent outcome open", async () => {
    const state = await withdrawLiveReady();
    state.openPulls.splice(
      0,
      state.openPulls.length,
      {
        number: 101,
        state: "open",
        merged_at: null,
        head: { sha: state.builtHead, ref: "feat/built-head", repo: { full_name: "acme/api" } },
      },
      {
        number: 102,
        state: "open",
        merged_at: null,
        head: {
          sha: "1111111111111111111111111111111111111111",
          ref: `proof/acme/${state.outcomeId}`,
          repo: { full_name: "acme/api" },
        },
      },
      {
        number: 103,
        state: "open",
        merged_at: null,
        head: {
          sha: "2222222222222222222222222222222222222222",
          ref: `seat/acme/${state.builderSeat}`,
          repo: { full_name: "acme/api" },
        },
      },
      {
        number: 104,
        state: "open",
        merged_at: null,
        head: {
          sha: "3333333333333333333333333333333333333333",
          ref: "feat/unrelated",
          repo: { full_name: "acme/api" },
        },
      },
      {
        number: 105,
        state: "open",
        merged_at: "2026-01-01T00:00:00Z",
        head: {
          sha: state.builtHead,
          ref: "feat/already-merged",
          repo: { full_name: "acme/api" },
        },
      },
      {
        number: 106,
        state: "open",
        merged_at: null,
        head: {
          sha: "4444444444444444444444444444444444444444",
          ref: `seat/other-inst/${state.builderSeat}`,
          repo: { full_name: "acme/api" },
        },
      },
      {
        number: 107,
        state: "open",
        merged_at: null,
        head: {
          sha: "5555555555555555555555555555555555555555",
          ref: `seat/acme/${state.builderSeat}`,
          repo: { full_name: "fork-user/api" },
        },
      },
      {
        number: 108,
        state: "open",
        merged_at: null,
        head: {
          sha: "6666666666666666666666666666666666666666",
          ref: `proof/other-inst/${state.outcomeId}`,
          repo: { full_name: "acme/api" },
        },
      },
      {
        number: 109,
        state: "open",
        merged_at: null,
        head: {
          sha: "7777777777777777777777777777777777777777",
          ref: `proof/${state.outcomeId}`,
          repo: { full_name: "acme/api" },
        },
      },
    );

    const withdrawn = await runTelar(
      state.binPath,
      ["withdraw", state.outcomeId, "--reason", "Withdrawn live on host"],
      state.teamDir,
      state.home,
      { TELAR_SEAT: `acme/${state.cosSeat}` },
    );
    expect(withdrawn.status, `${withdrawn.stdout}\n${withdrawn.stderr}`).toBe(0);

    await state.hostOnce();

    expect(state.patchedPulls.map((p) => p.number)).toEqual([101, 103]);
    for (const p of state.patchedPulls) {
      expect(JSON.parse(p.body)).toEqual({ state: "closed" });
    }

    const byId = new Map((await state.showCases(state.cosSeat)).map((c) => [c.id, c]));
    expect(byId.get(state.outcomeId)?.phase).toBe("cancelled");
    expect(byId.get(state.readingId)?.phase).toBe("cancelled");
    expect(byId.get(state.escId)?.phase).toBe("cancelled");
    expect(byId.get(state.independentId)?.phase).toBe("open");
    expect(byId.get(state.independentId)?.state).toBe("designing");
    expect(byId.get(state.independentId)?.parent).toBe(state.convId);

    const trailPath = path.join(state.home, ".local", "share", "telar", "acme", "trail.sqlite");
    const db = new DatabaseSync(trailPath, { readOnly: true });
    const actions = db
      .prepare("SELECT payload FROM facts WHERE kind = 'action-completed'")
      .all()
      .map((r): unknown => JSON.parse(String(r["payload"])))
      .filter(isJsonRecord);
    db.close();
    expect(actions).toContainEqual(
      expect.objectContaining({
        action: "guild/action/github-close-outcome-prs/1",
        ok: true,
      }),
    );

    const replayed = await runTelar(state.binPath, ["replay"], state.teamDir, state.home);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK");
  });
});
