import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RuntimeError, type WorldPowers } from "telar/spec";
import { GUILD_ACP_RUNTIME_ID, guildAcpRuntime } from "../index.ts";
import { REPOSITORY_RULE } from "../../primitives/index.ts";
import {
  activeSeat,
  builder,
  createWorld,
  outcome,
  removeWorlds,
  rulesFor,
  startTurn,
  worktreeAdds,
} from "./seat-world.ts";

afterEach(removeWorlds);

const PREFACE =
  "Work directly in this seat worktree on its seat branch, or its <seat branch>-<part> branches for a stacked split; do not copy the repo elsewhere or check out any other branch.";
const debts = [{ case: "c-000010", role: "builder", shape: "outcome-build-result" }];
const finding = {
  case: "c-000010",
  field: "priorFindings",
  title: "Retry is unbounded",
  detail: "Cap the checkout retry at three attempts.",
};

const world = (rows: readonly unknown[], w = createWorld()) => {
  return w.powers({
    cases: [outcome],
    seats: [activeSeat(builder.seat)],
    rules: rulesFor(w.remote),
    rows: { "pending-findings": rows },
  });
};

describe("guild/runtime/acp/1 lists a seat's pending findings in a new session's first prompt", () => {
  it("appends the findings block after the worktree preface on a new session", () => {
    expect(startTurn(world([finding]), builder, { session: "new", debts }).promptPrefix).toBe(
      `${PREFACE}\n\nPending findings on your debts:\n- c-000010 priorFindings: Retry is unbounded — Cap the checkout retry at three attempts.\n\n${REPOSITORY_RULE}`,
    );
  });

  it("adds no block on a stored session, or when no finding is pending", () => {
    const seat = createWorld();
    const expected = `${PREFACE}\n\n${REPOSITORY_RULE}`;
    const fresh = startTurn(world([], seat), builder, { session: "new", debts });
    expect(fresh.promptPrefix).toBe(expected);

    const resumed = startTurn(world([finding], seat), builder, { session: "sess-1", debts });
    expect(resumed.promptPrefix).toBe(expected);
    expect(resumed.cwd).toBe(fresh.cwd);
    expect(worktreeAdds(seat)).toBe(1);
  });

  it("fails the turn with RUNTIME_ERROR when the findings query fails", () => {
    const powers = world([]);
    const failing: WorldPowers = {
      ...powers,
      read: {
        ...powers.read,
        query: () => {
          throw new Error("no such view");
        },
      },
    };
    let thrown: unknown;
    try {
      startTurn(failing, builder, { session: "new", debts });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(RuntimeError);
    expect(thrown).toMatchObject({ code: "RUNTIME_ERROR" });
    expect(String(thrown)).toContain("no such view");
  });
});

const seatOf = (role: string) => ({ ...builder, role });

describe("guild/runtime/acp/1 ends every worker turn's prefix with the repository rule", () => {
  it.each([
    ["builder", "Cargo.toml", "cargo test"],
    ["verifier", "package.json", "pnpm test"],
    ["reviewer", "pyproject.toml", "pytest"],
    ["architect", "Makefile", "make check"],
  ] as const)(
    "keeps the %s reminder stable from an empty checkout to a scoped %s project",
    (role, manifest, check) => {
      const seat = seatOf(role);
      const expected = `${PREFACE}\n\n${REPOSITORY_RULE}`;
      const powers = world([finding]);
      const fresh = startTurn(powers, seat, { session: "new", debts: [] });
      expect(fresh.promptPrefix).toBe(expected);
      const root = fresh.cwd;
      if (!root) throw new Error("Missing project workspace");
      writeFileSync(join(root, "AGENTS.md"), "Use the package checks.");
      const pkg = join(root, "service");
      mkdirSync(pkg);
      writeFileSync(join(pkg, manifest), "");
      const local = join(pkg, "AGENTS.md");
      writeFileSync(local, check);
      const resumed = startTurn(powers, seat, { session: "sess-1", debts });
      expect(resumed.cwd).toBe(root);
      expect(resumed.promptPrefix).toBe(expected);
      expect(readFileSync(local, "utf8")).toBe(check);
    },
  );

  it.each(["lead", "chief-of-staff", "topic"])("gives a %s no rule", (role) => {
    expect(startTurn(world([]), seatOf(role), { session: "new", debts: [] }).promptPrefix).toBe(
      PREFACE,
    );
  });

  it("keeps repository discovery, authority and storage independent of the stack", () => {
    expect(REPOSITORY_RULE).toContain("root AGENTS.md and applicable directory instructions");
    expect(REPOSITORY_RULE).toContain("scope or revision changes");
    expect(REPOSITORY_RULE).toContain(
      "only investigate or carry out an authorized preparation change",
    );
    expect(REPOSITORY_RULE).toContain("Land it before product edits");
    expect(REPOSITORY_RULE).toContain(
      "build targets, caches and retained artifacts in assigned measured storage",
    );
    expect(REPOSITORY_RULE).toContain("isolated scratch");
    expect(REPOSITORY_RULE).toContain("never redirect builds there");
    expect(REPOSITORY_RULE).toContain("continue when verification is clear");
    expect(REPOSITORY_RULE).toContain("stop that step and report evidence through your role");
    expect(REPOSITORY_RULE).not.toMatch(/cargo|pnpm|pytest|--target-dir/i);
  });
});

it("appends the installed role once on supported native resume without starting work", () => {
  const seat = createWorld();
  const powers = world([], seat);
  startTurn(powers, builder, { session: "new", debts });
  const resume = (resumeCmd: readonly string[]) =>
    guildAcpRuntime.resumeCmd?.(
      {
        runtime: GUILD_ACP_RUNTIME_ID,
        account: "a",
        cfg: { executable: "demo", resumeCmd },
      },
      "session-1",
      "",
      { seat: builder, powers, roleGuide: "Keep the contract." },
    )?.args;
  expect(resume(["/bin/claude", "--resume", "{session}"])).toEqual([
    "--resume",
    "session-1",
    "--append-system-prompt",
    "Keep the contract.",
  ]);
  expect(resume(["claude", "--resume", "{session}", "--append-system-prompt", "existing"])).toEqual(
    ["--resume", "session-1", "--append-system-prompt", "existing"],
  );
  expect(resume(["other", "resume", "{session}"])).toEqual(["resume", "session-1"]);
  expect(worktreeAdds(seat)).toBe(1);
});
