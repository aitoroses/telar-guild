import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { acpEvents, writeFakeAcp } from "./lib/fake-acp.ts";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  HOST_SIZE_REFERENCE,
  acmeConfig,
  acpSeating,
  checkpoint,
  createHostScratch,
  git,
  initOrigin,
  isJsonRecord,
  openingWorld,
  runTelar,
  seatOf,
  teamConfigSource,
} from "./lib/host-harness.ts";

const DESIGN = {
  _tag: "Design",
  decisions: [],
  summary: "Short design",
  removes: "Legacy helper",
  plan: [{ title: "Step 1", estLines: 10 }],
  estimatedLines: 10,
  sizeReference: HOST_SIZE_REFERENCE,
  changeKind: "same-shape",
  invariants: ["Existing behavior outside the change stays the same"],
  outOfScope: [],
};

const MANUAL = { manual: true } as const;

const promptsIn = (log: string) =>
  acpEvents(readFileSync(log, "utf8")).filter((e) => e.event === "prompt");

describe("guild host: a role seated on guild/runtime/acp/1", () => {
  const scratch = createHostScratch("host-acp-runtime-");
  /**
   * Seats the architect on ACP. `shared` seats it on two machine profiles, the first on an
   * exhausted account; `failover` seats it on two profiles with quota, the first answering 429.
   */
  async function seatArchitect(machineMode?: "shared" | "failover") {
    const binPath = inject("telarBin");
    const shared = machineMode !== undefined;
    const originDir = initOrigin(path.join(scratch, `${machineMode ?? "acp"}-origin`));
    const world = openingWorld(
      scratch,
      `${machineMode ?? "acp"}-architect`,
      [],
      inject("checkedRoot"),
    );
    const acpLog = path.join(world.root, "architect-acp.jsonl");
    const acp = writeFakeAcp(
      world.binDir,
      acpLog,
      {
        answerCase: "c-000002",
        answer: DESIGN,
        ...(machineMode === "failover" ? { limitedAccount: "acct-full" } : {}),
      },
      "architect-acp",
    );
    const profile = acp.profile("acct-arch");
    const machine = path.join(world.root, "machine");
    if (shared) {
      const fullFraction = machineMode === "shared" ? 1 : 0.1;
      mkdirSync(machine);
      writeFileSync(
        path.join(machine, "installation.ts"),
        `import { machine as std } from "telar/std";
export const machine = std.withReaders({
  sample: (account, at) => ({ kind: "observed", observedAt: at, windows: [{ id: "sample", usedFraction: account === "acct-full" ? ${fullFraction} : 0.1 }] })
});
export const { declare, call } = machine;
`,
      );
      writeFileSync(
        path.join(machine, "telar.config.ts"),
        `import { machine } from "./installation.ts";
export default machine.config({
  name: "machine", capacity: { turns: 1 },
  accounts: { "acct-full": { provider: "sample", cap: 1 }, "acct-arch": { provider: "sample", cap: 1 } },
  installations: { acme: { accounts: ["acct-full", "acct-arch"] } },
  policy: { spend: [], quota: { refreshMs: 5000, staleAfterMs: 60000 }, leases: { heartbeatMs: 5000, expiresAfterMs: 30000 } }
});
`,
      );
      for (const args of [["update"], ["host", "--once"]]) {
        const run = await runTelar(binPath, args, machine, world.home, world.env);
        expect(run.status, run.stdout + run.stderr).toBe(0);
      }
    }
    const writeConfig = (architect: object | undefined): void =>
      writeFileSync(
        path.join(world.config, "telar.config.ts"),
        teamConfigSource({
          name: "acme",
          ...(shared
            ? {
                machine: {
                  name: "machine",
                  profiles: {
                    primary: { ...profile, account: "acct-full", group: "design" },
                    alternate: { ...profile, group: "design" },
                  },
                  roles: { architect: ["primary", "alternate"] },
                },
              }
            : {}),
          areas: [{ id: "web" }],
          projects: [
            {
              id: "storefront",
              area: "web",
              kinds: ["service"],
              repos: [
                {
                  id: "storefront",
                  remote: originDir,
                  defaultBranch: "main",
                  idealPath: "storefront",
                  ci: { _tag: "NotApplicable", reason: "local test repo" },
                },
              ],
              doneWhen: "the checkout flow passes its tests",
              productionReady: false,
            },
          ],
          initialCases: [
            {
              project: "storefront",
              title: "Ship ACP proof",
              doneWhen: "The architect designs on the ACP runtime",
              subtraction: "Remove stale config.",
            },
          ],
          seating: {
            roles: {
              area: MANUAL,
              "chief-of-staff": MANUAL,
              lead: MANUAL,
              builder: MANUAL,
              user: MANUAL,
              // Never owes here; on ACP, it keeps guild's workspace grants once the architect moves.
              verifier: { mode: "turn", profile },
              reviewer: MANUAL,
              architect,
            },
          },
        }),
      );
    writeConfig(shared ? undefined : { mode: "turn", profile });

    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, `${pass1.stdout}\n${pass1.stderr}`).toBe(0);
    const status = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status.status, status.stderr).toBe(0);
    const archSeat = seatOf(parseStatusView(status), "architect");
    const worktree = path.join(
      world.home,
      ".local/state/telar/acme/roots/workspaces",
      archSeat,
      "storefront",
    );
    return { world, archSeat, worktree, acpLog, writeConfig, machine };
  }
  const seated = checkpoint(() => seatArchitect());

  it("skips a full account for a shared architect turn and returns the selected lease", async () => {
    const { world, machine, acpLog } = await seatArchitect("shared");
    const leases = await runTelar(
      inject("telarBin"),
      ["query", "leases", "--json"],
      machine,
      world.home,
      world.env,
    );
    expect(leases.status, leases.stdout + leases.stderr).toBe(0);
    const query: unknown = JSON.parse(leases.stdout);
    const rows: unknown = isJsonRecord(query) && query["rows"];
    expect(rows).toHaveLength(1);
    const row: unknown = Array.isArray(rows) && rows[0];
    const details: unknown = JSON.parse(String(isJsonRecord(row) && row["details"]));
    const grant = isJsonRecord(details) && details["grant"];
    expect(grant).toMatchObject({ account: "acct-arch", installation: "acme" });
    expect(JSON.parse(String(isJsonRecord(grant) && grant["explanation"]))).toEqual([
      { account: "acct-full", reason: "exhausted" },
      { account: "acct-arch", reason: "eligible" },
    ]);
    expect(JSON.parse(String(isJsonRecord(details) && details["latest"]))).toEqual({
      kind: "return",
    });
    const prompts = acpEvents(readFileSync(acpLog, "utf8")).filter((e) => e.event === "prompt");
    expect(prompts).toEqual([expect.objectContaining({ account: "acct-arch" })]);
  });

  it("moves a limited (429) architect turn to the second profile in the same pass", async () => {
    const binPath = inject("telarBin");
    const { world, machine, acpLog } = await seatArchitect("failover");
    const accounts = acpEvents(readFileSync(acpLog, "utf8"))
      .filter((e) => e.event === "prompt")
      .map((e) => e.account);
    expect(accounts).toEqual(["acct-full", "acct-arch"]);
    const leases = await runTelar(
      binPath,
      ["query", "leases", "--json"],
      machine,
      world.home,
      world.env,
    );
    expect(leases.status, leases.stdout + leases.stderr).toBe(0);
    const query: unknown = JSON.parse(leases.stdout);
    const rows: unknown = isJsonRecord(query) && query["rows"];
    const turns = (Array.isArray(rows) ? rows : []).map((row: unknown) => {
      const details: unknown = JSON.parse(String(isJsonRecord(row) && row["details"]));
      const grant = isJsonRecord(details) && details["grant"];
      const latest: unknown = JSON.parse(String(isJsonRecord(details) && details["latest"]));
      return {
        account: isJsonRecord(grant) && grant["account"],
        turn: isJsonRecord(grant) && grant["turn"],
        limited: isJsonRecord(latest) && typeof latest["limitedUntil"] === "number",
      };
    });
    expect(turns.toSorted((x, y) => String(x.turn).localeCompare(String(y.turn)))).toEqual([
      { account: "acct-full", turn: "turn:0:1", limited: true },
      { account: "acct-arch", turn: "turn:1:2", limited: false },
    ]);
    const shown = await runTelar(
      binPath,
      ["case", "c-000002", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(shown.status, shown.stderr).toBe(0);
    expect(JSON.parse(shown.stdout)).toMatchObject({ state: "shaped" });
  });

  it("runs the architect's turn in its seat worktree with the worktree preface", async () => {
    const { archSeat, worktree, acpLog } = await seated();
    const turns = acpEvents(readFileSync(acpLog, "utf8")).filter((e) => e.event === "prompt");
    expect(turns).toHaveLength(1);
    const turn = turns[0];
    expect(turn?.cwd).toBe(worktree);
    expect(turn?.text).toMatch(
      /^Work directly in this seat worktree on its seat branch, or its <seat branch>-<part> branches for a stacked split; do not copy the repo elsewhere or check out any other branch\.\n\n/,
    );
    expect(git(worktree, "rev-parse", "--abbrev-ref", "HEAD")).toBe(`seat/acme/${archSeat}`);
  });

  /**
   * A new-shape outcome with full readers, designed. The verifier runs on its own fake ACP agent,
   * which pays the proof on its first prompt.
   */
  const designed = checkpoint(async () => {
    const binPath = inject("telarBin");
    const opening = {
      project: "storefront",
      title: "Ship typed dispatch",
      doneWhen: "Dispatch takes a typed request",
      subtraction: "Remove the switch block.",
    };
    const world = openingWorld(scratch, "acp-pending-findings", [opening], inject("checkedRoot"));
    const acme = acmeConfig(world.origin);
    const seatVerifier = (verifier: object): void =>
      writeFileSync(
        path.join(world.config, "telar.config.ts"),
        teamConfigSource({
          ...acme,
          projects: [{ ...acme.projects[0], overrides: { readers: "full" } }],
          initialCases: [opening],
          seating: acpSeating(world.acp, { verifier }),
        }),
      );
    const pass = async (): Promise<void> => {
      const run = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
      expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    };
    const seatFor = async (role: string): Promise<string> =>
      seatOf(
        parseStatusView(
          await runTelar(binPath, ["status", "--json"], world.config, world.home, world.env),
        ),
        role,
      );
    const answer = async (role: string, name: string, payload: object): Promise<void> => {
      const file = path.join(world.root, `${name}.json`);
      writeFileSync(file, JSON.stringify(payload));
      const run = await runTelar(binPath, ["answer", "c-000002", file], world.config, world.home, {
        ...world.env,
        TELAR_SEAT: `acme/${await seatFor(role)}`,
      });
      expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    };
    const check = {
      title: "Transport retry is refused",
      setup: "pnpm install --frozen-lockfile",
      command: "pnpm exec vitest run dispatch-retry",
      expected: "1 passed, 0 failed",
    };
    const detail = "The check proves retries, which the order leaves out of scope";
    // The verifier pays the proof on its first prompt, so the lead can dispute it.
    const verifierAcp = writeFakeAcp(
      world.binDir,
      path.join(world.root, "verifier-acp.jsonl"),
      {
        answerCase: "c-000002",
        answer: {
          _tag: "Written",
          scenarios: [{ kind: "case", id: "proof-scenario-1", title: "Typed dispatch proof" }],
          checks: [check],
        },
      },
      "verifier-acp",
    );

    seatVerifier({ mode: "turn", profile: verifierAcp.profile("acct-a") });
    await pass();
    await answer("architect", "design", { ...DESIGN, changeKind: "new-shape" });
    return { binPath, world, verifierAcp, seatVerifier, pass, answer, check, detail };
  });
  it("shapes a new-shape outcome whose verifier proves on ACP", async () => {
    await designed();
  });

  /** The verifier has proved the outcome and owes nothing while it builds. */
  const proved = checkpoint(async () => {
    const state = await designed();
    await state.pass();
    await state.answer("lead", "go", { _tag: "Go", decisions: [] });
    await state.pass(); // the verifier's turn pays the proof
    await state.pass(); // and ends
    return state;
  });

  it("adds no findings block to a new session when none is pending", async () => {
    const { verifierAcp } = await proved();
    const prompts = promptsIn(verifierAcp.log);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]?.text).not.toContain("Pending findings");
  });

  it("lists the pending findings in a new session's first prompt, after the worktree preface", async () => {
    const { binPath, world, verifierAcp, seatVerifier, pass, answer, check, detail } =
      await proved();
    // telar keeps one session per profile: on the next profile the verifier's thread starts anew.
    seatVerifier({ mode: "turn", profile: verifierAcp.profile("acct-b") });
    const checked = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(checked.status, `${checked.stdout}\n${checked.stderr}`).toBe(0);
    await answer("lead", "reprove", {
      _tag: "Reprove",
      findings: [{ proof: check.title, order: "Transport retries", detail }],
      decisions: [],
    });
    await pass();

    const prompts = promptsIn(verifierAcp.log);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]?.text).toMatch(
      new RegExp(
        `^Work directly in this seat worktree[^\n]*\n\nPending findings on your debts:\n- c-000002 proofFindings: ${check.title} — ${detail}\n\n\\S`,
      ),
    );
  });

  it("records the turn's cost on the case", async () => {
    const binPath = inject("telarBin");
    const { world } = await seated();
    const shown = await runTelar(
      binPath,
      ["case", "c-000002", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(shown.status, shown.stderr).toBe(0);
    const doc: unknown = JSON.parse(shown.stdout);
    expect(doc).toMatchObject({ state: "shaped", cost: { known: true } });
    const cost = isJsonRecord(doc) && isJsonRecord(doc["cost"]) ? doc["cost"]["usd"] : undefined;
    expect(cost).toBeCloseTo(0.006, 9);
  });

  it("removes the seat's worktree when the role moves to another runner", async () => {
    const binPath = inject("telarBin");
    const { world, archSeat, worktree, writeConfig } = await seated();
    writeConfig({ runner: "telar.std/runner/claude-code/1" });
    const checked = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(checked.status, `${checked.stdout}\n${checked.stderr}`).toBe(0);
    const pass = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass.status, `${pass.stdout}\n${pass.stderr}`).toBe(0);
    const status = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    const view = parseStatusView(status);
    expect(view.closedSeats).toContainEqual({ seat: archSeat, role: "architect" });
    expect(existsSync(worktree)).toBe(false);
    expect(existsSync(path.join(world.home, ".local/state/telar/acme/seat-roots", archSeat))).toBe(
      false,
    );
  });
});
