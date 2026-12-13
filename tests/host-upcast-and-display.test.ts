import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  ACME_CONFIG,
  HOST_SIZE_REFERENCE,
  INSTALL_DIR,
  checkpoint,
  createHostScratch,
  isJsonRecord,
  openingWorld,
  runTelar,
  seatOf,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-upcast-and-display-");

describe("guild host: ADR 0105 upcast, stuck-case escalation, and protocol display", () => {
  const preAwaitsOutcome = checkpoint(async () => {
    const binPath = inject("telarBin");
    const root = mkdtempSync(path.join(scratch, "pre-awaits-esc-"));
    const home = path.join(root, "home");
    const configDir = path.join(root, "inst");
    const xdgEnv = {
      XDG_CONFIG_HOME: path.join(root, "xdg-config"),
      XDG_STATE_HOME: path.join(root, "xdg-state"),
      XDG_DATA_HOME: path.join(root, "xdg-data"),
    };
    mkdirSync(home, { recursive: true });
    mkdirSync(configDir, { recursive: true });
    cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });

    const teamOpts = {
      ...ACME_CONFIG,
      name: "esc-upcast",
      initialCases: [{ area: "web", title: "Release prep", question: "Track" }],
      seating: {
        roles: {
          user: { manual: true },
          "chief-of-staff": { manual: true },
          lead: { manual: true },
          architect: { manual: true },
          builder: { manual: true },
          reviewer: { manual: true },
          verifier: { manual: true },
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
      );
    };

    // Retired ADR 0105 spec: escalation and consult carried `awaits` on case data.
    writeCfg(`
if (cfg.spec !== undefined) {
  const spec = cfg.spec as unknown as {
    protocols: Record<string, { upcaster?: string; engineManagedFields: Record<string, unknown> }>;
    schemas: Record<string, { fields: Record<string, unknown> }>;
  };
  for (const [name, data] of [["escalation", "escalation-data"], ["consult", "consult-data"]] as const) {
    const p = spec.protocols[name];
    const s = spec.schemas[data];
    if (p !== undefined && s !== undefined) {
      delete p.upcaster;
      s.fields["awaits"] = { schema: { kind: "array", item: { kind: "string", brand: "CaseRef" } } };
      p.engineManagedFields["awaits"] = { default: [], allowFromParentEffect: false };
    }
  }
}`);
    for (const cmd of [["update"], ["check"], ["host", "--once"]] as const) {
      const res = await runTelar(binPath, cmd, configDir, home, xdgEnv);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    }

    const status1 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], configDir, home, xdgEnv),
    );
    const cosSeat = seatOf(status1, "chief-of-staff");
    const orderFile = path.join(root, "order.json");
    writeFileSync(
      orderFile,
      JSON.stringify({
        _tag: "Order",
        project: "storefront",
        title: "Ship checkout fix",
        doneWhen: "Tests pass",
        subtraction: "Remove old path",
        decisions: [],
      }),
    );
    const ordered = await runTelar(binPath, ["answer", "c-000002", orderFile], configDir, home, {
      ...xdgEnv,
      TELAR_SEAT: `esc-upcast/${cosSeat}`,
    });
    expect(ordered.status, `${ordered.stdout}\n${ordered.stderr}`).toBe(0);
    expect((await runTelar(binPath, ["host", "--once"], configDir, home, xdgEnv)).status).toBe(0);

    return { root, home, configDir, xdgEnv, writeCfg };
  });

  it("opens a pre-0.30.0 outcome on an isolated scratch trail", async () => {
    await preAwaitsOutcome();
  });

  const preAwaitsEscalation = checkpoint(async () => {
    const binPath = inject("telarBin");
    const state = await preAwaitsOutcome();
    const { root, home, configDir, xdgEnv } = state;

    const status2 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], configDir, home, xdgEnv),
    );
    const archSeat = seatOf(status2, "architect");
    const designFile = path.join(root, "design.json");
    writeFileSync(
      designFile,
      JSON.stringify({
        _tag: "Design",
        summary: "Small change in storefront",
        removes: "Remove old path",
        plan: [{ title: "Fix checkout", estLines: 30 }],
        estimatedLines: 30,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["Checkout keeps existing contract"],
        outOfScope: ["Unrelated billing routes"],
        decisions: [],
      }),
    );
    const designed = await runTelar(binPath, ["answer", "c-000003", designFile], configDir, home, {
      ...xdgEnv,
      TELAR_SEAT: `esc-upcast/${archSeat}`,
    });
    expect(designed.status, `${designed.stdout}\n${designed.stderr}`).toBe(0);
    expect((await runTelar(binPath, ["host", "--once"], configDir, home, xdgEnv)).status).toBe(0);

    const status3 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], configDir, home, xdgEnv),
    );
    const leadSeat = seatOf(status3, "lead");
    const escFile = path.join(root, "esc.json");
    writeFileSync(
      escFile,
      JSON.stringify({
        _tag: "LeadEscalation",
        area: "web",
        title: "Cutover window",
        doneWhen: "Cutover window decided",
        question: "Approve cutover window",
      }),
    );
    const escalated = await runTelar(binPath, ["answer", "c-000003", escFile], configDir, home, {
      ...xdgEnv,
      TELAR_SEAT: `esc-upcast/${leadSeat}`,
    });
    expect(escalated.status, `${escalated.stdout}\n${escalated.stderr}`).toBe(0);

    return state;
  });

  it("opens an ADR 0105 escalation carrying retired awaits on an isolated scratch trail", async () => {
    await preAwaitsEscalation();
  });

  it("telar check prints PINNED for an escalation carrying retired awaits without the escalation upcaster", async () => {
    const binPath = inject("telarBin");
    const { home, configDir, xdgEnv, writeCfg } = await preAwaitsEscalation();

    writeCfg(`
if (cfg.spec !== undefined) {
  const esc = (cfg.spec as unknown as { protocols: Record<string, { upcaster?: string }> }).protocols["escalation"];
  if (esc !== undefined) delete esc.upcaster;
}`);
    const updated = await runTelar(binPath, ["update"], configDir, home, xdgEnv);
    expect(updated.status, `${updated.stdout}\n${updated.stderr}`).toBe(0);
    const checked = await runTelar(binPath, ["check"], configDir, home, xdgEnv);
    expect(checked.status, `${checked.stdout}\n${checked.stderr}`).toBe(0);
    expect(checked.stdout).toMatch(/PINNED c-\d+ .*awaits: unknown field "awaits"/);
  });

  it("telar check prints zero PINNED lines once the escalation upcaster is declared and registered", async () => {
    const binPath = inject("telarBin");
    const { home, configDir, xdgEnv, writeCfg } = await preAwaitsEscalation();

    writeCfg("");
    const updated = await runTelar(binPath, ["update"], configDir, home, xdgEnv);
    expect(updated.status, `${updated.stdout}\n${updated.stderr}`).toBe(0);
    const checked = await runTelar(binPath, ["check"], configDir, home, xdgEnv);
    expect(checked.status, `${checked.stdout}\n${checked.stderr}`).toBe(0);
    expect(checked.stdout).not.toContain("PINNED");

    const adopted = await runTelar(binPath, ["host", "--once"], configDir, home, xdgEnv);
    expect(adopted.status, `${adopted.stdout}\n${adopted.stderr}`).toBe(0);
    const replayed = await runTelar(binPath, ["replay"], configDir, home, xdgEnv);
    expect(replayed.status, `${replayed.stdout}\n${replayed.stderr}`).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK esc-upcast");
  });

  it("notifies chief-of-staff as guild's stuck-case escalation target when an automated seat stalls", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(
      scratch,
      "host-stuck-target",
      [
        {
          project: "storefront",
          title: "Stuck escalation proof",
          doneWhen: "Checks green",
          subtraction: "None",
        },
      ],
      inject("checkedRoot"),
    );
    // The architect's turn ends idle while it owes outcome-design. telar 6.39 (telar#660) records one
    // pending host retry instead of notifying at once; once the retry also ends idle, the stuck notice
    // reaches chief-of-staff.
    const host = async (): Promise<void> => {
      const pass = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
      expect(pass.status, `${pass.stdout}\n${pass.stderr}`).toBe(0);
    };
    const cosUnread = async (): Promise<string> => {
      const status = parseStatusView(
        await runTelar(binPath, ["status", "--json"], world.config, world.home, world.env),
      );
      const shown = await runTelar(binPath, ["show", "--json"], world.config, world.home, {
        ...world.env,
        TELAR_SEAT: `acme/${seatOf(status, "chief-of-staff")}`,
      });
      expect(shown.status, shown.stderr).toBe(0);
      return shown.stdout;
    };
    await host();
    await host();
    expect(await cosUnread()).not.toContain("stuck-notice");

    const architect = seatOf(
      parseStatusView(
        await runTelar(binPath, ["status", "--json"], world.config, world.home, world.env),
      ),
      "architect",
    );
    const turnPath = path.join(world.home, ".local/state/telar/acme/turns", `${architect}.json`);
    const turn: unknown = JSON.parse(readFileSync(turnPath, "utf8"));
    if (!isJsonRecord(turn)) throw new Error(`unexpected turn record: ${JSON.stringify(turn)}`);
    expect(turn["idleRetry"]).toMatchObject({ kind: "pending" });
    writeFileSync(turnPath, JSON.stringify({ ...turn, idleRetry: { kind: "pending", atMs: 0 } }));

    await host();
    await host();
    expect(await cosUnread()).toContain("stuck-notice");
  });

  const displayBriefWorld = checkpoint(async () => {
    const binPath = inject("telarBin");
    const root = mkdtempSync(path.join(scratch, "guild-display-brief-"));
    const home = path.join(root, "home");
    const configDir = path.join(root, "team");
    const xdgEnv = {
      XDG_CONFIG_HOME: path.join(root, "xdg-config"),
      XDG_STATE_HOME: path.join(root, "xdg-state"),
      XDG_DATA_HOME: path.join(root, "xdg-data"),
    };
    mkdirSync(home, { recursive: true });
    mkdirSync(configDir, { recursive: true });
    cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });
    writeFileSync(
      path.join(configDir, "telar.config.ts"),
      `import { guild } from "../installation/installation.mjs";
export default guild.config({
  name: "display-brief",
  federation: true,
  areas: [{ id: "web" }],
  projects: [{
    id: "storefront",
    area: "web",
    kinds: ["service"],
    repos: [{ id: "storefront", remote: "https://github.com/acme/storefront.git", defaultBranch: "main", idealPath: "IDEAL.md", docsPath: "docs" }],
    doneWhen: "Checks pass",
    productionReady: false,
  }],
  initialCases: [{ area: "web", title: "CLI v3 rollout", question: "Ship display and briefs" }],
  seating: {
    roles: {
      user: { manual: true },
      "chief-of-staff": { manual: true },
      area: { manual: true },
      topic: { manual: true },
      lead: { manual: true },
      architect: { manual: true },
      builder: { manual: true },
      reviewer: { manual: true },
      verifier: { manual: true },
    },
  },
});
`,
    );
    for (const cmd of [["update"], ["check"], ["host", "--once"]] as const) {
      const res = await runTelar(binPath, cmd, configDir, home, xdgEnv);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    }
    return { root, home, configDir, xdgEnv };
  });

  it("checks and hosts a federated guild config for protocol display and role briefs", async () => {
    await displayBriefWorld();
  });

  const displayBriefOrdered = checkpoint(async () => {
    const binPath = inject("telarBin");
    const state = await displayBriefWorld();
    const { root, home, configDir, xdgEnv } = state;

    const status1 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], configDir, home, xdgEnv),
    );
    const cosSeat = seatOf(status1, "chief-of-staff");
    const orderFile = path.join(root, "order.json");
    writeFileSync(
      orderFile,
      JSON.stringify({
        _tag: "Order",
        project: "storefront",
        title: "Add protocol displays",
        doneWhen: "Every protocol renders its declared display",
        subtraction: "Remove fallback case titles",
        decisions: [
          {
            decision: "Conversation decision 1 oldest",
            why: "First recorded choice",
            evidence: [
              { kind: "file", id: "modules/protocols/lib/roles.ts", title: "Guild roles" },
            ],
          },
          {
            decision: "Conversation decision 2 second",
            why: "Second recorded choice",
            evidence: [],
          },
          {
            decision: "Conversation decision 3 third",
            why: "Third recorded choice",
            evidence: [],
          },
          {
            decision: "Conversation decision 4 newest",
            why: "Supersedes earlier choice for bounded display proof",
            evidence: [],
          },
        ],
      }),
    );
    const ordered = await runTelar(binPath, ["answer", "c-000002", orderFile], configDir, home, {
      ...xdgEnv,
      TELAR_SEAT: `display-brief/${cosSeat}`,
    });
    expect(ordered.status, `${ordered.stdout}\n${ordered.stderr}`).toBe(0);
    expect((await runTelar(binPath, ["host", "--once"], configDir, home, xdgEnv)).status).toBe(0);

    const status2 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], configDir, home, xdgEnv),
    );
    const archSeat = seatOf(status2, "architect");
    return { ...state, cosSeat, archSeat };
  });

  it("opens an outcome with four conversation decisions on the scratch trail", async () => {
    await displayBriefOrdered();
  });

  it("renders declared protocol display and newest-first decisions in telar case", async () => {
    const binPath = inject("telarBin");
    const { home, configDir, xdgEnv, cosSeat, archSeat } = await displayBriefOrdered();
    const archEnv = { ...xdgEnv, TELAR_SEAT: `display-brief/${archSeat}` };

    const [caseOut, convCase, archShow] = await Promise.all([
      runTelar(binPath, ["case", "c-000003", "--color", "never", "--no-pager"], configDir, home, {
        ...archEnv,
      }),
      runTelar(binPath, ["case", "c-000002", "--color", "never", "--no-pager"], configDir, home, {
        ...xdgEnv,
        TELAR_SEAT: `display-brief/${cosSeat}`,
      }),
      runTelar(binPath, ["show", "--color", "never", "--no-pager"], configDir, home, archEnv),
    ]);

    expect(caseOut.status, `${caseOut.stdout}\n${caseOut.stderr}`).toBe(0);
    expect(caseOut.stdout).toContain("Add protocol displays");
    expect(caseOut.stdout).toContain("project area doneWhen subtraction");
    expect(caseOut.stdout).toContain("decisions:");

    expect(convCase.status, `${convCase.stdout}\n${convCase.stderr}`).toBe(0);
    expect(convCase.stdout).toContain("CLI v3 rollout");
    expect(convCase.stdout).toContain("Conversation decision 4 newest");
    expect(convCase.stdout).toContain("Conversation decision 3 third");
    expect(convCase.stdout).toContain("Conversation decision 2 second");
    expect(convCase.stdout).not.toContain("Conversation decision 1 oldest");

    expect(archShow.status, `${archShow.stdout}\n${archShow.stderr}`).toBe(0);
    expect(Buffer.byteLength(archShow.stdout, "utf8")).toBeLessThan(8192);
    expect(archShow.stdout).toContain("Add protocol displays");
    expect(archShow.stdout).not.toContain("outcome of c-000002");
  });

  it("surfaces the newest three decisions in a compact role brief once a case has four", async () => {
    const binPath = inject("telarBin");
    const { root, home, configDir, xdgEnv, archSeat } = await displayBriefOrdered();
    const archEnv = { ...xdgEnv, TELAR_SEAT: `display-brief/${archSeat}` };

    const designFile = path.join(root, "design.json");
    writeFileSync(
      designFile,
      JSON.stringify({
        _tag: "Design",
        summary: "Declare protocol display and role briefs",
        removes: "Remove fallback case titles",
        plan: [{ title: "Add display and briefs", estLines: 40 }],
        estimatedLines: 40,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["Briefs stay under 8 KB per debt"],
        outOfScope: ["Unrelated runners"],
        decisions: [
          { decision: "Outcome decision 1 oldest", why: "Initial design note", evidence: [] },
          { decision: "Outcome decision 2 second", why: "Second design note", evidence: [] },
          { decision: "Outcome decision 3 third", why: "Third design note", evidence: [] },
          { decision: "Outcome decision 4 newest", why: "Latest design decision", evidence: [] },
        ],
      }),
    );
    const designed = await runTelar(binPath, ["answer", "c-000003", designFile], configDir, home, {
      ...archEnv,
    });
    expect(designed.status, `${designed.stdout}\n${designed.stderr}`).toBe(0);
    expect((await runTelar(binPath, ["host", "--once"], configDir, home, xdgEnv)).status).toBe(0);

    const status3 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], configDir, home, xdgEnv),
    );
    const leadSeat = seatOf(status3, "lead");
    const leadShow = await runTelar(
      binPath,
      ["show", "--color", "never", "--no-pager"],
      configDir,
      home,
      { ...xdgEnv, TELAR_SEAT: `display-brief/${leadSeat}` },
    );
    expect(leadShow.status, `${leadShow.stdout}\n${leadShow.stderr}`).toBe(0);
    expect(Buffer.byteLength(leadShow.stdout, "utf8")).toBeLessThan(8192);
    expect(leadShow.stdout).toContain("Add protocol displays");
    expect(leadShow.stdout).toContain("Outcome decision 4 newest");
    expect(leadShow.stdout).toContain("Outcome decision 3 third");
    expect(leadShow.stdout).toContain("Outcome decision 2 second");
    expect(leadShow.stdout).not.toContain("Outcome decision 1 oldest");
  });

  // Live fake-GitHub proof of the 2026-12-09 PR replay using recorded real file metadata and
  // .gitattributes at each revision: #479, #483, #484, and split part #491 are refused into
  // size-refused before reading (even when #479 under-reports 112 prod lines), while #488 passes.
});
