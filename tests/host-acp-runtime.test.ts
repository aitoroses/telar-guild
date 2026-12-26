import { GO } from "./lib/delivery-decisions.ts";
import { existsSync, mkdirSync, realpathSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { REPOSITORY_RULE } from "../modules/primitives/index.ts";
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

const PREFACE_LINE = "^Work directly in this seat worktree[^\n]*\n\n";
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

describe("guild host: a role seated on guild/runtime/acp/1", () => {
  const scratch = realpathSync(createHostScratch("host-acp-runtime-"));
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
    expect(turn?.text).toMatch(new RegExp(`${PREFACE_LINE}${escaped(REPOSITORY_RULE)}\n`));
    expect(git(worktree, "rev-parse", "--abbrev-ref", "HEAD")).toBe(`seat/acme/${archSeat}`);
  });

  /**
   * A world whose `role` runs on its own fake ACP agent, which pays `roleAnswer` on c-000002 at
   * its first prompt; every other role runs on the shared fake, and the test answers for them.
   * `nextProfile` moves the role to another account's profile, where telar keeps a separate session.
   */
  function roleWorld(
    tag: string,
    readers: "reviewer" | "full",
    role: "builder" | "verifier",
    roleAnswer: object,
  ) {
    const binPath = inject("telarBin");
    const opening = {
      project: "storefront",
      title: "Ship typed dispatch",
      doneWhen: "Dispatch takes a typed request",
      subtraction: "Remove the switch block.",
    };
    const world = openingWorld(scratch, tag, [opening], inject("checkedRoot"));
    const acme = acmeConfig(world.origin);
    const roleAcp = writeFakeAcp(
      world.binDir,
      path.join(world.root, `${role}-acp.jsonl`),
      { answerCase: "c-000002", answer: roleAnswer },
      `${role}-acp`,
    );
    const seatRole = (account: string): void =>
      writeFileSync(
        path.join(world.config, "telar.config.ts"),
        teamConfigSource({
          ...acme,
          projects: [{ ...acme.projects[0], overrides: { readers } }],
          initialCases: [opening],
          seating: acpSeating(world.acp, {
            [role]: { mode: "turn", profile: roleAcp.profile(account) },
          }),
        }),
      );
    const pass = async (): Promise<void> => {
      const run = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
      expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    };
    const seatFor = async (owner: string): Promise<string> =>
      seatOf(
        parseStatusView(
          await runTelar(binPath, ["status", "--json"], world.config, world.home, world.env),
        ),
        owner,
      );
    const answer = async (
      owner: string,
      caseId: string,
      name: string,
      payload: object,
    ): Promise<void> => {
      const file = path.join(world.root, `${name}.json`);
      writeFileSync(file, JSON.stringify(payload));
      const run = await runTelar(binPath, ["answer", caseId, file], world.config, world.home, {
        ...world.env,
        TELAR_SEAT: `acme/${await seatFor(owner)}`,
      });
      expect(run.status, `${name}: ${run.stdout}\n${run.stderr}`).toBe(0);
    };
    /** Moves the role to the next profile, so its next turn opens a new session. */
    const nextProfile = async (): Promise<void> => {
      seatRole("acct-b");
      const checked = await runTelar(binPath, ["check"], world.config, world.home, world.env);
      expect(checked.status, `${checked.stdout}\n${checked.stderr}`).toBe(0);
    };
    seatRole("acct-a");
    return { roleAcp, pass, answer, nextProfile };
  }

  const check = {
    title: "Transport retry is refused",
    setup: "pnpm install --frozen-lockfile",
    command: "pnpm exec vitest run dispatch-retry",
    expected: "1 passed, 0 failed",
  };
  /** A new-shape outcome with full readers, designed; the verifier pays the proof at its first prompt. */
  const designed = checkpoint(async () => {
    const state = roleWorld("acp-pending-proof-findings", "full", "verifier", {
      _tag: "Written",
      scenarios: [{ kind: "case", id: "proof-scenario-1", title: "Typed dispatch proof" }],
      checks: [check],
    });
    await state.pass();
    await state.answer("architect", "c-000002", "design", { ...DESIGN, changeKind: "new-shape" });
    return state;
  });
  it("shapes a new-shape outcome whose verifier proves on ACP", async () => {
    await designed();
  });

  const authorize = async (state: ReturnType<typeof roleWorld>) => {
    await state.pass();
    await state.answer("lead", "c-000002", "go", GO);
    return state;
  };
  const proving = checkpoint(async () => authorize(await designed()));
  it("authorizes the verifier's outcome before its first turn", async () => {
    await proving();
  });

  /** The verifier has proved the outcome and owes nothing while it builds. */
  const proved = checkpoint(async () => {
    const state = await proving();
    await state.pass(); // the verifier's turn pays the proof
    await state.pass(); // and ends
    return state;
  });

  it("adds no findings block to a new session when none is pending", async () => {
    const { roleAcp } = await proved();
    const prompts = promptsIn(roleAcp.log);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]?.text).not.toContain("Pending findings");
  });

  it("lists the proof findings in a new session's first prompt after the lead's Reprove", async () => {
    const { roleAcp, pass, answer, nextProfile } = await proved();
    const detail = "The check proves retries, which the order leaves out of scope";
    await nextProfile();
    await answer("lead", "c-000002", "reprove", {
      _tag: "Reprove",
      findings: [{ proof: check.title, order: "Transport retries", detail }],
      decisions: [],
    });
    await pass();

    const prompts = promptsIn(roleAcp.log);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]?.text).toMatch(
      new RegExp(
        `${PREFACE_LINE}Pending findings on your debts:\n- c-000002 proofFindings: ${check.title} — ${detail}\n\n${escaped(REPOSITORY_RULE)}\n`,
      ),
    );
  });

  /** A same-shape outcome with reviewer readers, designed; the builder pays its result at its first prompt. */
  const builderDesigned = checkpoint(async () => {
    const state = roleWorld("acp-pending-prior-findings", "reviewer", "builder", {
      _tag: "Built",
      decisions: [],
      repo: "storefront",
      head: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
      prodChangedLines: 10,
      totalChangedLines: 10,
      removedLines: 2,
      realStartCheck: { command: "just check", result: "passed" },
    });
    await state.pass();
    await state.answer("architect", "c-000002", "design", DESIGN);
    return state;
  });
  it("shapes a same-shape outcome whose builder builds on ACP", async () => {
    await builderDesigned();
  });

  const building = checkpoint(async () => authorize(await builderDesigned()));
  it("authorizes the builder's outcome before its first turn", async () => {
    await building();
  });

  /** The builder has built the outcome at its first prompt, and the reviewer's reading is open. */
  const built = checkpoint(async () => {
    const state = await building();
    await state.pass(); // the builder's turn pays the result
    await state.pass(); // and ends; the reviewer's reading opens
    return state;
  });
  it("starts the builder's first session with the preface and the repository rule, and no findings block", async () => {
    const { roleAcp } = await built();
    const prompts = promptsIn(roleAcp.log);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]?.text).not.toContain("Pending findings");
    expect(prompts[0]?.text).toMatch(new RegExp(`${PREFACE_LINE}${escaped(REPOSITORY_RULE)}\n`));
  });

  it("lists the prior findings in a new session's first prompt after the lead's Reopen", async () => {
    const { roleAcp, pass, answer, nextProfile } = await built();
    const finding = {
      kind: "regression",
      basis: "Bounded checkout retries",
      impact: "Checkout can retry indefinitely",
      title: "Retry is unbounded",
      detail: "Cap the checkout retry at three attempts",
      evidence: [],
    };
    await answer("reviewer", "c-000003", "reading", {
      _tag: "Reopen",
      findings: [finding],
      testFindings: [],
      priorResolutions: [],
    });
    await nextProfile();
    await answer("lead", "c-000002", "reopen", {
      _tag: "Reopen",
      decisions: [],
      findings: [finding],
      recheck: "reviewer",
    });
    await pass();

    const prompts = promptsIn(roleAcp.log);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]?.text).toMatch(
      new RegExp(
        `${PREFACE_LINE}Pending findings on your debts:\n- c-000002 priorFindings: ${finding.title} — ${finding.detail}\n\n${escaped(REPOSITORY_RULE)}\n`,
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
