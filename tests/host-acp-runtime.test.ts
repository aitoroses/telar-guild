import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  HOST_SIZE_REFERENCE,
  checkpoint,
  createHostScratch,
  isJsonRecord,
  openingWorld,
  runTelar,
  seatOf,
  teamConfigSource,
} from "./lib/host-harness.ts";

// An ACP agent that answers the architect's design through `telar answer` and logs each prompt.
// On `cfg.limitedAccount` it answers the prompt with a JSON-RPC 429, which acpRuntime classifies `limited`.
const FAKE_ACP = `
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
const cfg = JSON.parse(readFileSync(process.argv[2], "utf8"));
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\\n");
for await (const line of createInterface({ input: process.stdin })) {
  if (line.trim() === "") continue;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({ id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
  } else if (msg.method === "session/new" || msg.method === "session/load") {
    send({ id: msg.id, result: { sessionId: "sess-arch-1", models: { currentModelId: "model-a" } } });
  } else if (msg.method === "session/prompt") {
    const text = msg.params.prompt.map((block) => block.text ?? "").join("");
    appendFileSync(cfg.log, JSON.stringify({ cwd: process.cwd(), text, account: process.env.TELAR_ACCOUNT }) + "\\n");
    if (cfg.limitedAccount !== undefined && process.env.TELAR_ACCOUNT === cfg.limitedAccount) {
      send({ id: msg.id, error: { code: 429, message: "usage limit" } });
      continue;
    }
    writeFileSync(cfg.answerFile, JSON.stringify(cfg.answer));
    execFileSync(process.env.TELAR_BIN, ["answer", cfg.answerCase, cfg.answerFile]);
    const usage = { inputTokens: 1000, outputTokens: 200 };
    send({ id: msg.id, result: { stopReason: "end_turn", usage } });
  }
}
`;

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

describe("guild host: a role seated on guild/runtime/acp/1", () => {
  const scratch = createHostScratch("host-acp-runtime-");
  /**
   * Seats the architect on ACP. `shared` seats it on two machine profiles, the first on an
   * exhausted account; `failover` seats it on two profiles with quota, the first answering 429.
   */
  async function seatArchitect(machineMode?: "shared" | "failover") {
    const binPath = inject("telarBin");
    const shared = machineMode !== undefined;
    const originDir = path.join(scratch, machineMode ? `${machineMode}-origin` : "acp-origin");
    mkdirSync(originDir, { recursive: true });
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
    git(originDir, "init", "-q", "-b", "main");
    git(originDir, "commit", "-q", "--allow-empty", "-m", "initial");

    const world = openingWorld(
      scratch,
      machineMode ? `${machineMode}-architect` : "acp-architect",
      [],
      inject("checkedRoot"),
    );
    const fakeAcp = path.join(world.binDir, "fake-acp");
    writeFileSync(fakeAcp, `#!${process.execPath}\n${FAKE_ACP}`);
    chmodSync(fakeAcp, 0o755);
    const acpLog = path.join(world.root, "acp.jsonl");
    const acpCfg = path.join(world.root, "fake-acp.json");
    writeFileSync(
      acpCfg,
      JSON.stringify({
        log: acpLog,
        answerFile: path.join(world.root, "design.json"),
        answerCase: "c-000002",
        answer: DESIGN,
        ...(machineMode === "failover" ? { limitedAccount: "acct-full" } : {}),
      }),
    );
    const profile = {
      runtime: "guild/runtime/acp/1",
      account: "acct-arch",
      cfg: {
        executable: fakeAcp,
        args: [acpCfg],
        pricing: { "model-a": { input: 3, output: 15 } },
      },
    };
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
            runner: "guild/runner/bb/1",
            roles: {
              area: MANUAL,
              "chief-of-staff": MANUAL,
              lead: MANUAL,
              builder: MANUAL,
              user: MANUAL,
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
    return { world, archSeat, worktree, acpLog, git, writeConfig, machine };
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
    const turn: unknown = JSON.parse(readFileSync(acpLog, "utf8"));
    expect(turn).toMatchObject({ account: "acct-arch" });
  });

  it("moves a limited (429) architect turn to the second profile in the same pass", async () => {
    const binPath = inject("telarBin");
    const { world, machine, acpLog } = await seatArchitect("failover");
    const accounts = readFileSync(acpLog, "utf8")
      .trim()
      .split("\n")
      .map((line): unknown => {
        const turn: unknown = JSON.parse(line);
        return isJsonRecord(turn) && turn["account"];
      });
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
    const { archSeat, worktree, acpLog, git } = await seated();
    const turns = readFileSync(acpLog, "utf8")
      .trim()
      .split("\n")
      .map((line): unknown => JSON.parse(line));
    expect(turns).toHaveLength(1);
    const turn = turns[0];
    expect(isJsonRecord(turn) && turn["cwd"]).toBe(worktree);
    expect(isJsonRecord(turn) && String(turn["text"])).toMatch(
      /^Work directly in this seat worktree on its seat branch, or its <seat branch>-<part> branches for a stacked split; do not copy the repo elsewhere or check out any other branch\.\n\n/,
    );
    expect(git(worktree, "rev-parse", "--abbrev-ref", "HEAD")).toBe(`seat/acme/${archSeat}`);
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

  it("removes the seat's worktree when the role moves back to the bb runner", async () => {
    const binPath = inject("telarBin");
    const { world, archSeat, worktree, writeConfig } = await seated();
    writeConfig({ runner: "guild/runner/bb/1" });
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
