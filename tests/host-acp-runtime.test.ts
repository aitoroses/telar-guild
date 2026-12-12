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

const scratch = createHostScratch("host-acp-runtime-");

// An ACP agent that answers the architect's design through `telar answer` and logs each prompt.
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
    appendFileSync(cfg.log, JSON.stringify({ cwd: process.cwd(), text }) + "\\n");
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
  const seated = checkpoint(async () => {
    const binPath = inject("telarBin");
    const originDir = path.join(scratch, "acp-origin");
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

    const world = openingWorld(scratch, "acp-architect", [], inject("checkedRoot"));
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
    const writeConfig = (architect: object): void =>
      writeFileSync(
        path.join(world.config, "telar.config.ts"),
        teamConfigSource({
          name: "acme",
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
    writeConfig({ mode: "turn", profile });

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
    return { world, archSeat, worktree, acpLog, git, writeConfig };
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
      /^Work directly in this seat worktree; do not copy the repo elsewhere\.\n\n/,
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
