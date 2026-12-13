import { createServer } from "node:http";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, inject, it } from "vitest";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  ACME_CONFIG,
  HOST_SIZE_REFERENCE,
  INSTALL_DIR,
  checkpoint,
  createHostScratch,
  runTelar,
  seatOf,
  teamConfigSource,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-reading-title-and-repo-gate-");

describe("reading display title and upcast", () => {
  const readingTitleShaped = checkpoint(async () => {
    const binPath = inject("telarBin");
    const root = path.join(scratch, "reading-title-live");
    const configDir = path.join(root, "acme");
    const home = path.join(root, "home");
    mkdirSync(configDir, { recursive: true });
    mkdirSync(home, { recursive: true });
    cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });

    const outcomeTitle = "Trim sha from reading title";
    const head = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";
    writeFileSync(
      path.join(configDir, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        initialCases: [
          {
            project: "storefront",
            title: outcomeTitle,
            doneWhen: "Reading titles omit the 40-char sha",
            subtraction: "Remove sha from reading title",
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
      }),
      "utf8",
    );

    const updated = await runTelar(binPath, ["update"], configDir, home);
    expect(updated.status, updated.stderr).toBe(0);

    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], configDir, home);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    };
    const statusJson = async () => {
      const res = await runTelar(binPath, ["status", "--json"], configDir, home);
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };
    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload), "utf8");
      const res = await runTelar(binPath, ["answer", caseId, p], configDir, home, {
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
      removes: "Remove sha from title",
      plan: [{ title: "Update title", estLines: 25 }],
      estimatedLines: 25,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Title omits sha"],
      outOfScope: [],
    });
    await hostOnce();
    const leadSeat = seatOf(await statusJson(), "lead");
    await answerJson("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] });
    await hostOnce();

    return { binPath, configDir, home, outcomeTitle, head, hostOnce, statusJson, answerJson };
  });

  it("shapes an outcome for the live reading title check", async () => {
    await readingTitleShaped();
  });

  const readingTitleOpened = checkpoint(async () => {
    const state = await readingTitleShaped();
    const builderSeat = seatOf(await state.statusJson(), "builder");
    await state.answerJson("c-000002", builderSeat, "built", {
      _tag: "Built",
      decisions: [],
      repo: "storefront",
      head: state.head,
      prodChangedLines: 25,
      totalChangedLines: 25,
      removedLines: 5,
      realStartCheck: { command: "just check", result: "passed" },
    });
    await state.hostOnce();
    return state;
  });

  it("renders reading titles as <reader> reading of <case> · <title> without the 40-char sha across case, cases, status, and show", async () => {
    const state = await readingTitleOpened();
    const expectedTitle = `reviewer reading of c-000002 · ${state.outcomeTitle}`;

    const caseOut = await runTelar(
      state.binPath,
      ["case", "c-000003"],
      state.configDir,
      state.home,
    );
    expect(caseOut.status, caseOut.stderr).toBe(0);
    expect(caseOut.stdout).toContain(expectedTitle);
    expect(caseOut.stdout).not.toContain(state.head);
    expect(caseOut.stdout).toMatch(/fields\s+outcome outcomeTitle\b.*\bhead\b/);

    const caseDataOut = await runTelar(
      state.binPath,
      ["case", "c-000003", "--data"],
      state.configDir,
      state.home,
    );
    expect(caseDataOut.status, caseDataOut.stderr).toBe(0);
    expect(caseDataOut.stdout).toContain(expectedTitle);
    const dataTitleLine =
      caseDataOut.stdout.split("\n").find((l) => l.includes(expectedTitle)) ?? "";
    expect(dataTitleLine).not.toContain(state.head);
    expect(caseDataOut.stdout).toContain(`head: ${state.head}`);

    const casesOut = await runTelar(state.binPath, ["cases"], state.configDir, state.home);
    expect(casesOut.status, casesOut.stderr).toBe(0);
    expect(casesOut.stdout).toContain(expectedTitle);
    expect(casesOut.stdout).not.toContain(state.head);

    const statusOut = await runTelar(state.binPath, ["status"], state.configDir, state.home);
    expect(statusOut.status, statusOut.stderr).toBe(0);
    expect(statusOut.stdout).toContain(expectedTitle);
    expect(statusOut.stdout).not.toContain(state.head);

    const revSeat = seatOf(await state.statusJson(), "reviewer");
    const showOut = await runTelar(state.binPath, ["show"], state.configDir, state.home, {
      TELAR_SEAT: `acme/${revSeat}`,
    });
    expect(showOut.status, showOut.stderr).toBe(0);
    expect(showOut.stdout).toContain(expectedTitle);
    const showTitleLine = showOut.stdout.split("\n").find((l) => l.includes(expectedTitle)) ?? "";
    expect(showTitleLine).not.toContain(state.head);
    expect(showOut.stdout).toContain(state.head);
  });

  const preReadingTitleShaped = checkpoint(async () => {
    const binPath = inject("telarBin");
    const root = path.join(scratch, "reading-upcast-live");
    const configDir = path.join(root, "team");
    const home = path.join(root, "home");
    const xdgEnv = {
      XDG_CONFIG_HOME: path.join(root, "xdg-config"),
      XDG_DATA_HOME: path.join(root, "xdg-data"),
      XDG_STATE_HOME: path.join(root, "xdg-state"),
    };
    mkdirSync(configDir, { recursive: true });
    mkdirSync(home, { recursive: true });
    cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });

    const head = "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef";
    const teamOpts = {
      ...ACME_CONFIG,
      name: "read-upcast",
      initialCases: [
        {
          project: "storefront",
          title: "Pre-upgrade outcome",
          doneWhen: "Upcasts cleanly",
          subtraction: "Old reading title",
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
    };
    const writeCfg = (transform: string) => {
      writeFileSync(
        path.join(configDir, "telar.config.ts"),
        `import { guild } from "../installation/installation.mjs";
const cfg = guild.config(${JSON.stringify(teamOpts, null, 2)});
${transform}
export default cfg;
`,
        "utf8",
      );
    };

    // Pre-upgrade spec: reading had no outcome/outcomeTitle fields and interpolated head in display.title.
    writeCfg(`
if (cfg.spec !== undefined) {
  const spec = cfg.spec as unknown as {
    protocols: Record<string, {
      upcaster?: string;
      display?: { title?: string; fields?: string[] };
      engineManagedFields: Record<string, unknown>;
      steps: Array<{ name: string; then: Array<{ kind: string; dataMap?: Record<string, unknown> }> }>;
    }>;
    schemas: Record<string, { fields: Record<string, unknown> }>;
  };
  const reading = spec.protocols["reading"];
  const readingSchema = spec.schemas["reading-data"];
  if (reading !== undefined && readingSchema !== undefined) {
    delete reading.upcaster;
    delete readingSchema.fields["outcome"];
    delete readingSchema.fields["outcomeTitle"];
    delete reading.engineManagedFields["outcome"];
    delete reading.engineManagedFields["outcomeTitle"];
    if (reading.display !== undefined) {
      reading.display.title = "{{reader}} reading on {{project}} ({{head}})";
      reading.display.fields = (reading.display.fields ?? []).filter((f) => f !== "outcome" && f !== "outcomeTitle");
    }
  }
  const outcome = spec.protocols["outcome"];
  if (outcome !== undefined) {
    for (const s of outcome.steps) {
      for (const eff of s.then) {
        if (eff.kind === "open-child" && eff.dataMap !== undefined) {
          delete eff.dataMap["outcome"];
          delete eff.dataMap["outcomeTitle"];
        }
      }
    }
  }
}`);

    for (const cmd of [["update"], ["host", "--once"]] as const) {
      const res = await runTelar(binPath, cmd, configDir, home, xdgEnv);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    }

    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], configDir, home, xdgEnv);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    };
    const statusJson = async () => {
      const res = await runTelar(binPath, ["status", "--json"], configDir, home, xdgEnv);
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };
    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload), "utf8");
      const res = await runTelar(binPath, ["answer", caseId, p], configDir, home, {
        ...xdgEnv,
        TELAR_SEAT: `read-upcast/${seat}`,
      });
      expect(res.status, `${name}: ${res.stdout}\n${res.stderr}`).toBe(0);
    };

    const archSeat = seatOf(await statusJson(), "architect");
    await answerJson("c-000002", archSeat, "design", {
      _tag: "Design",
      decisions: [],
      summary: "Small change",
      removes: "Old path",
      plan: [{ title: "Apply change", estLines: 20 }],
      estimatedLines: 20,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Clean upgrade"],
      outOfScope: [],
    });
    await hostOnce();
    const leadSeat = seatOf(await statusJson(), "lead");
    await answerJson("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] });
    await hostOnce();

    return { binPath, configDir, home, xdgEnv, head, writeCfg, hostOnce, statusJson, answerJson };
  });

  it("shapes a pre-upgrade outcome before opening its legacy reading", async () => {
    await preReadingTitleShaped();
  });

  const preReadingTitleOpened = checkpoint(async () => {
    const state = await preReadingTitleShaped();
    const builderSeat = seatOf(await state.statusJson(), "builder");
    await state.answerJson("c-000002", builderSeat, "built", {
      _tag: "Built",
      decisions: [],
      repo: "storefront",
      head: state.head,
      prodChangedLines: 20,
      totalChangedLines: 20,
      removedLines: 4,
      realStartCheck: { command: "just check", result: "passed" },
    });
    await state.hostOnce();
    return state;
  });

  it("opens a pre-upgrade reading without outcome/outcomeTitle", async () => {
    await preReadingTitleOpened();
  });

  it("upcasts a pre-upgrade open reading through guild/upcaster/reading/1 with zero PINNED lines and rendered title", async () => {
    const state = await preReadingTitleOpened();
    state.writeCfg("");

    const updated = await runTelar(
      state.binPath,
      ["update"],
      state.configDir,
      state.home,
      state.xdgEnv,
    );
    expect(updated.status, `${updated.stdout}\n${updated.stderr}`).toBe(0);
    const checked = await runTelar(
      state.binPath,
      ["check"],
      state.configDir,
      state.home,
      state.xdgEnv,
    );
    expect(checked.status, `${checked.stdout}\n${checked.stderr}`).toBe(0);
    expect(checked.stdout).not.toContain("PINNED");

    await state.hostOnce();
    const replayed = await runTelar(
      state.binPath,
      ["replay"],
      state.configDir,
      state.home,
      state.xdgEnv,
    );
    expect(replayed.status, `${replayed.stdout}\n${replayed.stderr}`).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK read-upcast");

    const caseOut = await runTelar(
      state.binPath,
      ["case", "c-000003"],
      state.configDir,
      state.home,
      state.xdgEnv,
    );
    expect(caseOut.status, caseOut.stderr).toBe(0);
    expect(caseOut.stdout).toContain("reviewer reading of c-000002 · storefront");
    expect(caseOut.stdout).not.toContain("{{");
  });
});

describe("live host repo-id admission gate", () => {
  let repoGateServer: ReturnType<typeof createServer> | undefined;

  afterAll(async () => {
    if (repoGateServer !== undefined && repoGateServer.listening) {
      await new Promise<void>((resolve) => {
        repoGateServer?.close(() => resolve());
      });
    }
  });

  const repoGateBuilding = checkpoint(async () => {
    const binPath = inject("telarBin");
    const head = "cafe01234567";
    let githubHits = 0;
    const srv = createServer((req, res) => {
      githubHits += 1;
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === `/repos/acme/api/commits/${head}/pulls`) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([
            {
              number: 42,
              state: "open",
              head: { sha: head },
              base: { ref: "main", sha: "base000" },
              html_url: "https://github.com/acme/api/pull/42",
              merged_at: null,
              merge_commit_sha: null,
            },
          ]),
        );
        return;
      }
      if (url.pathname === "/repos/acme/api/pulls/42/files") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([{ filename: "src/app.ts", additions: 12, deletions: 4, changes: 16 }]),
        );
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: "Not Found" }));
    });
    repoGateServer = srv;
    await new Promise<void>((resolve) => {
      srv.listen(0, "127.0.0.1", () => resolve());
    });
    const rawAddress = srv.address();
    if (rawAddress === null || typeof rawAddress === "string") {
      throw new Error("expected TCP server address");
    }
    const authority = `127.0.0.1:${String(rawAddress.port)}`;
    const root = path.join(scratch, "host-repo-id-gate");
    const installDir = path.join(root, "installation");
    const teamDir = path.join(root, "acme-repo-gate");
    const home = path.join(root, "home");
    mkdirSync(teamDir, { recursive: true });
    mkdirSync(home, { recursive: true });
    cpSync(INSTALL_DIR, installDir, { recursive: true });

    writeFileSync(
      path.join(teamDir, "telar.config.ts"),
      `import { guild } from "../installation/installation.mjs";

export default guild.config({
  name: "acme-repo-gate",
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
        {
          id: "worker",
          remote: "git@github.com:acme/worker.git",
          defaultBranch: "main",
          idealPath: "docs/ideal.md",
          ci: { _tag: "Checks", requiredChecks: ["build"] },
        },
      ],
      doneWhen: "Repo ids are admitted only from repos[].id",
      productionReady: false,
    },
  ],
  initialCases: [
    {
      project: "api-proj",
      title: "Admit repo id only",
      doneWhen: "Built admits configured repo id only",
      subtraction: "Removes free-text repo",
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
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    };
    const statusJson = async () => {
      const res = await runTelar(binPath, ["status", "--json"], teamDir, home);
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };
    const submitRaw = async (
      caseId: string,
      seat: string,
      name: string,
      payload: object,
      extraArgs: readonly string[] = [],
    ) => {
      const p = path.join(root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload), "utf8");
      return runTelar(binPath, ["answer", caseId, p, ...extraArgs], teamDir, home, {
        TELAR_SEAT: `acme-repo-gate/${seat}`,
      });
    };

    await hostOnce();
    const archSeat = seatOf(await statusJson(), "architect");
    const designRes = await submitRaw("c-000002", archSeat, "design", {
      _tag: "Design",
      decisions: [],
      summary: "Narrow repo to enum",
      removes: "Free-text repo",
      plan: [{ title: "Apply enum", estLines: 20 }],
      estimatedLines: 20,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Built admits configured repo ids only"],
      outOfScope: [],
    });
    expect(designRes.status, `${designRes.stdout}\n${designRes.stderr}`).toBe(0);
    await hostOnce();

    const leadSeat = seatOf(await statusJson(), "lead");
    const goRes = await submitRaw("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] });
    expect(goRes.status, `${goRes.stdout}\n${goRes.stderr}`).toBe(0);
    await hostOnce();

    const builderSeat = seatOf(await statusJson(), "builder");
    return {
      binPath,
      teamDir,
      home,
      head,
      builderSeat,
      hostOnce,
      submitRaw,
      githubHits: () => githubHits,
    };
  });

  it("drives an outcome to building for the live repo-id admission check", async () => {
    await repoGateBuilding();
  });

  it("refuses Built and AlreadyMet with owner/name or unknown repo naming the allowed ids and never runs result.prod-size", async () => {
    const state = await repoGateBuilding();
    const builtPayload = (repo: string) => ({
      _tag: "Built",
      decisions: [],
      repo,
      head: state.head,
      prodChangedLines: 16,
      totalChangedLines: 16,
      removedLines: 4,
      realStartCheck: { command: "just check", result: "passed" },
    });
    const alreadyMetPayload = (repo: string) => ({
      _tag: "AlreadyMet",
      repo,
      head: state.head,
      metBy: { kind: "commit", id: state.head, title: "Already on default branch" },
    });

    for (const [name, payload] of [
      ["built-owner-name", builtPayload("acme/api")],
      ["built-unknown", builtPayload("unknown-repo")],
      ["already-met-owner-name", alreadyMetPayload("acme/api")],
      ["already-met-unknown", alreadyMetPayload("unknown-repo")],
    ] as const) {
      const dryRun = await state.submitRaw("c-000002", state.builderSeat, `${name}-dry`, payload, [
        "--dry-run",
      ]);
      expect(dryRun.status, `${name} dry-run should fail`).not.toBe(0);
      const dryOut = `${dryRun.stdout}\n${dryRun.stderr}`;
      expect(dryOut, name).toContain("api");
      expect(dryOut, name).toContain("worker");

      const live = await state.submitRaw("c-000002", state.builderSeat, name, payload);
      expect(live.status, `${name} submit should fail`).not.toBe(0);
      const liveOut = `${live.stdout}\n${live.stderr}`;
      expect(liveOut, name).toContain("api");
      expect(liveOut, name).toContain("worker");
    }

    await state.hostOnce();
    expect(state.githubHits()).toBe(0);

    const caseOut = await runTelar(state.binPath, ["case", "c-000002"], state.teamDir, state.home);
    expect(caseOut.status, caseOut.stderr).toBe(0);
    expect(caseOut.stdout).toContain("c-000002 outcome building");
    expect(caseOut.stdout).not.toContain("INVALID_OBSERVER_PARAMS");
  });

  it("admits Built with a configured repos[].id and advances cleanly through result.prod-size to reading", async () => {
    const state = await repoGateBuilding();
    const builtRes = await state.submitRaw("c-000002", state.builderSeat, "built-valid", {
      _tag: "Built",
      decisions: [],
      repo: "api",
      head: state.head,
      prodChangedLines: 16,
      totalChangedLines: 16,
      removedLines: 4,
      realStartCheck: { command: "just check", result: "passed" },
    });
    expect(builtRes.status, `${builtRes.stdout}\n${builtRes.stderr}`).toBe(0);

    const sizingCase = await runTelar(
      state.binPath,
      ["case", "c-000002"],
      state.teamDir,
      state.home,
    );
    expect(sizingCase.status, sizingCase.stderr).toBe(0);
    expect(sizingCase.stdout).toContain("c-000002 outcome result-sizing");

    await state.hostOnce();
    expect(state.githubHits()).toBeGreaterThan(0);

    const readingCase = await runTelar(
      state.binPath,
      ["case", "c-000002"],
      state.teamDir,
      state.home,
    );
    expect(readingCase.status, readingCase.stderr).toBe(0);
    expect(readingCase.stdout).toContain("c-000002 outcome reading");
    expect(readingCase.stdout).not.toContain("INVALID_OBSERVER_PARAMS");
  });
});
