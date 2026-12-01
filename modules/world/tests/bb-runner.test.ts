import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  RunnerError,
  fakeRead,
  type ShowCase,
  type WorldPowers,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import { GIT_WORKSPACE_GRANT } from "telar/std";
import { testConfig } from "../../config/index.ts";
import {
  BB_RUNNER_ID,
  bbArchiveArgs,
  bbRunner,
  bbShowArgs,
  bbSpawnArgs,
  bbTellArgs,
  deriveRunnerProcessGrants,
  guildRosterGrants,
  parseBbShow,
  parseBbSpawn,
  resolveParentThread,
} from "../index.ts";

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Guild Test",
  GIT_AUTHOR_EMAIL: "guild@example.com",
  GIT_COMMITTER_NAME: "Guild Test",
  GIT_COMMITTER_EMAIL: "guild@example.com",
};

function gitOutput(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8" }).trim();
}

const fakeBbShowJson = (
  o: { id?: string; status?: string; archivedAt?: number | null; deletedAt?: number | null } = {},
): string => {
  const status = o.status ?? "active";
  return JSON.stringify({
    thread: {
      id: o.id ?? "thread-fake-1",
      projectId: "proj_fake_1",
      environmentId: "env_fake_1",
      providerId: "acp-antigravity",
      title: "telar acme s-000001 · lead",
      status,
      parentThreadId: null,
      archivedAt: o.archivedAt ?? null,
      deletedAt: o.deletedAt ?? null,
      createdAt: 1796035096770,
      updatedAt: 1796042070939,
      runtime: { displayStatus: status },
    },
  });
};

function processResult(exitCode: number, stdout: string, stderr = ""): WorldProcessResult {
  const at = "2026-11-30T10:00:00.000Z";
  return { exitCode, stdout, stderr, startedAt: at, endedAt: at };
}

function makeCase(id: string, protocol: string, data: Readonly<Record<string, unknown>>): ShowCase {
  return {
    id,
    protocol,
    parent: null,
    scope: null,
    state: "open",
    phase: "open",
    data,
  };
}

function envArgOf(args: readonly string[] | undefined): string | undefined {
  if (args === undefined) return undefined;
  const idx = args.indexOf("--environment");
  return idx >= 0 ? args[idx + 1] : undefined;
}

interface WorkspaceBox {
  readonly roots: {
    readonly home: string;
    readonly repos: string;
    readonly workspaces: string;
  };
  readonly origin: (name: string, defaultBranch?: string) => string;
  readonly bbCalls: WorldProcessRequest[];
  readonly gitCalls: WorldProcessRequest[];
  readonly powers: (input?: {
    readonly cases?: readonly ShowCase[];
    readonly rules?: unknown;
  }) => WorldPowers;
  readonly cleanup: () => void;
}

function createWorkspaceBox(): WorkspaceBox {
  const rawDir = mkdtempSync(join(tmpdir(), "guild-bb-ws-"));
  const root = realpathSync(rawDir);
  const roots = {
    home: join(root, "home"),
    repos: join(root, "repos"),
    workspaces: join(root, "workspaces"),
  };
  mkdirSync(roots.home);
  mkdirSync(roots.repos);
  mkdirSync(roots.workspaces);

  const bbCalls: WorldProcessRequest[] = [];
  const gitCalls: WorldProcessRequest[] = [];
  let threadSeq = 0;

  const origin = (name: string, defaultBranch = "main"): string => {
    const dir = join(root, "origins", name);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
      gitOutput(dir, "init", "-q", "-b", defaultBranch);
      gitOutput(dir, "commit", "-q", "--allow-empty", "-m", "initial");
    }
    return dir;
  };

  const powers = (
    input: { readonly cases?: readonly ShowCase[]; readonly rules?: unknown } = {},
  ): WorldPowers => ({
    roots,
    read: fakeRead(input),
    network() {
      throw new Error("the bb runner makes no network call");
    },
    process(req): WorldProcessResult {
      if (req.executable === "git") {
        gitCalls.push(req);
        const cwd = req.cwd ?? "";
        const inside = [roots.repos, roots.workspaces].some(
          (r) => cwd === r || cwd.startsWith(`${r}/`),
        );
        if (!inside) throw new Error(`CWD_OUTSIDE_ROOTS ${cwd}`);
        const startedAt = new Date().toISOString();
        const out = spawnSync("git", [...(req.args ?? [])], {
          cwd,
          env: GIT_ENV,
          input: req.stdin ?? "",
          encoding: "utf8",
        });
        return {
          exitCode: out.status ?? 1,
          stdout: out.stdout,
          stderr: out.stderr,
          startedAt,
          endedAt: new Date().toISOString(),
        };
      }
      bbCalls.push(req);
      const sub = req.args?.[1];
      if (sub === "spawn") {
        threadSeq += 1;
        return processResult(0, JSON.stringify({ id: `thread-${threadSeq}` }));
      }
      return processResult(0, "{}");
    },
  });

  return {
    roots,
    origin,
    bbCalls,
    gitCalls,
    powers,
    cleanup: () => rmSync(rawDir, { recursive: true, force: true }),
  };
}

describe("guild/runner/bb/1", () => {
  it("builds bb CLI args, admits options (deleting environment, keeping project), and derives grants", () => {
    const args = bbSpawnArgs({
      title: "telar acme s-1 · lead",
      project: "p1",
      environment: "/state/roots/workspaces/s-1/app",
      parentThread: "thr_p",
      provider: "acp-antigravity",
      model: "sonnet",
      effort: "high",
    });
    expect(args.join(" ")).toBe(
      "thread spawn --json --title telar acme s-1 · lead --parent-notifications off --project p1 --environment /state/roots/workspaces/s-1/app --parent-thread thr_p --provider acp-antigravity --model sonnet --reasoning-level high --prompt-file -",
    );
    expect([
      bbTellArgs("t1").join(" "),
      bbShowArgs("t1").join(" "),
      bbArchiveArgs("t1").join(" "),
    ]).toEqual([
      "thread tell t1 --mode queue --message-file -",
      "thread show t1 --json",
      "thread archive t1 --json",
    ]);

    expect(bbRunner.admitOptions({ project: "proj_1", model: "opus", effort: "xhigh" })).toEqual({
      ok: true,
      value: { project: "proj_1", model: "opus", effort: "xhigh" },
    });
    expect(bbRunner.admitOptions({ environment: "env_1" })).toMatchObject({
      ok: false,
      issues: [{ path: ["environment"] }],
    });
    expect(bbRunner.admitOptions({ bogus: "x" })).toMatchObject({
      ok: false,
      issues: [{ path: ["bogus"] }],
    });
    expect(bbRunner.admitOptions({ effort: "turbo" })).toMatchObject({
      ok: false,
      issues: [{ path: ["effort"] }],
    });
    expect(
      resolveParentThread(
        { installation: "acme", seat: "s-1", role: "lead", binding: { kind: "all" } },
        { parentThread: "thr_r" },
      ),
    ).toBe("thr_r");

    expect(deriveRunnerProcessGrants()).toEqual({
      guild: [{ executable: "bb", argsPrefix: ["thread"] }, ...GIT_WORKSPACE_GRANT],
      std: [],
    });
    expect(
      deriveRunnerProcessGrants({
        runner: BB_RUNNER_ID,
        options: { bin: "custom-bb" },
        roles: {
          lead: {},
          reviewer: { runner: "telar.std/runner/claude-code/1", options: { model: "haiku" } },
          user: { manual: true },
        },
      }),
    ).toEqual({
      guild: [{ executable: "custom-bb", argsPrefix: ["thread"] }, ...GIT_WORKSPACE_GRANT],
      std: [{ executable: "claude", argsPrefix: [] }],
    });

    const rosterGrants = guildRosterGrants(testConfig());
    expect(rosterGrants["guild"]).toMatchObject({
      read: true,
      roots: [{ root: "home" }, { root: "repos" }, { root: "workspaces" }],
      process: [{ executable: "bb", argsPrefix: ["thread"] }, ...GIT_WORKSPACE_GRANT],
    });
  });

  it("parses real bb show JSON without inventing data", () => {
    expect(parseBbSpawn('{"thread":{"id":"thread-fake-1"}}')).toEqual({ id: "thread-fake-1" });
    const showCases = [
      [{ status: "active" }, "working"],
      [{ status: "idle" }, "idle"],
      [{ status: "error" }, "idle"],
      [{ status: "idle", archivedAt: 1796042075000 }, "ended"],
      [{ status: "active", deletedAt: 1796042075000 }, "ended"],
    ] as const;
    for (const [input, state] of showCases) {
      expect(parseBbShow(fakeBbShowJson(input), "x")).toEqual({
        id: "thread-fake-1",
        state,
        providerId: "acp-antigravity",
      });
    }
    expect(() => parseBbShow(fakeBbShowJson({ status: "paused" }), "x")).toThrow(RunnerError);
  });

  it("drives wake, poll, end, holder (provider not account), and throws on failed show", () => {
    const calls: WorldProcessRequest[] = [];
    let showReply = processResult(0, fakeBbShowJson({ id: "thr_42", status: "active" }));
    const powers: WorldPowers = {
      read: fakeRead(),
      roots: {
        home: "/state/roots/home",
        repos: "/state/roots/repos",
        workspaces: "/state/roots/workspaces",
      },
      network() {
        throw new Error("the bb runner makes no network call");
      },
      process(req): WorldProcessResult {
        calls.push(req);
        const sub = req.args?.[1];
        if (sub === "spawn") return processResult(0, '{"id":"thr_42"}');
        return sub === "show" ? showReply : processResult(0, "{}");
      },
    };
    const seat = {
      installation: "acme",
      seat: "s-000001",
      role: "chief-of-staff",
      binding: { kind: "all" } as const,
    };
    const woke = bbRunner.wake({ seat, prompt: "first", options: { model: "sonnet" } }, powers);
    expect(woke).toEqual({
      ref: "thr_42",
      state: "working",
      holder: { runner: "bb", thread: "thr_42", model: "sonnet" },
    });
    expect(woke.holder?.account).toBeUndefined();
    expect(envArgOf(calls[0]?.args)).toBe("/state/roots/home");

    const polled = bbRunner.poll({ ref: "thr_42", options: { model: "sonnet" } }, powers);
    expect(polled).toEqual({
      ref: "thr_42",
      state: "working",
      holder: { runner: "bb", thread: "thr_42", provider: "acp-antigravity", model: "sonnet" },
    });
    expect(polled.holder?.account).toBeUndefined();

    showReply = processResult(0, fakeBbShowJson({ id: "thr_42", status: "idle" }));
    expect(bbRunner.poll({ ref: "thr_42", options: {} }, powers)).toEqual({
      ref: "thr_42",
      state: "idle",
      holder: { runner: "bb", thread: "thr_42", provider: "acp-antigravity" },
    });
    expect(bbRunner.wake({ seat, prompt: "second", ref: "thr_42", options: {} }, powers)).toEqual({
      ref: "thr_42",
      state: "working",
    });

    showReply = processResult(1, "", "bb daemon unavailable");
    expect(() => bbRunner.poll({ ref: "thr_42", options: {} }, powers)).toThrow(RunnerError);

    showReply = processResult(
      0,
      fakeBbShowJson({ id: "thr_42", status: "idle", archivedAt: 1796042075000 }),
    );
    expect(bbRunner.poll({ ref: "thr_42", options: {} }, powers)).toEqual({
      ref: "thr_42",
      state: "ended",
    });
    bbRunner.end({ seat, ref: "thr_42", options: {} }, powers);
    expect(calls.map((c) => c.args?.[1])).toEqual([
      "spawn",
      "show",
      "show",
      "tell",
      "show",
      "show",
      "archive",
    ]);
    expect(calls[0]?.env).toEqual({ TELAR_SEAT: "acme/s-000001" });
    expect(calls[3]?.stdin).toBe("second");
  });

  it("gives a builder on a one-repo project its own worktree and branch, and removes it on end", () => {
    const box = createWorkspaceBox();
    try {
      const remote = box.origin("app");
      const rules = {
        projects: {
          storefront: { repos: [{ id: "app", remote, defaultBranch: "main" }] },
        },
      };
      const powers = box.powers({
        rules,
        cases: [makeCase("c-000001", "outcome", { project: "storefront" })],
      });
      const seat = {
        installation: "acme",
        seat: "s-000001",
        role: "builder",
        binding: { kind: "case", case_id: "c-000001" } as const,
      };

      const woke = bbRunner.wake(
        { seat, prompt: "build", options: { project: "bb_proj" } },
        powers,
      );
      const expectedDir = join(box.roots.workspaces, "s-000001", "app");
      expect(envArgOf(box.bbCalls[0]?.args)).toBe(expectedDir);
      expect(existsSync(expectedDir)).toBe(true);
      expect(gitOutput(expectedDir, "rev-parse", "--abbrev-ref", "HEAD")).toBe(
        "seat/acme/s-000001",
      );

      bbRunner.end({ seat, ref: woke.ref, options: {} }, powers);
      expect(box.bbCalls.map((c) => c.args?.[1])).toEqual(["spawn", "archive"]);
      expect(existsSync(expectedDir)).toBe(false);
    } finally {
      box.cleanup();
    }
  });

  it("gives a multi-repo project seat workspace.dir containing every repo worktree", () => {
    const box = createWorkspaceBox();
    try {
      const apiRemote = box.origin("api");
      const webRemote = box.origin("web");
      const rules = {
        projects: {
          suite: {
            repos: [
              { id: "api", remote: apiRemote, defaultBranch: "main" },
              { id: "web", remote: webRemote, defaultBranch: "main" },
            ],
          },
        },
      };
      const powers = box.powers({
        rules,
        cases: [makeCase("c-000001", "outcome", { project: "suite" })],
      });
      const seat = {
        installation: "acme",
        seat: "s-000001",
        role: "builder",
        binding: { kind: "case", case_id: "c-000001" } as const,
      };

      const woke = bbRunner.wake({ seat, prompt: "build", options: {} }, powers);
      const expectedWorkspace = join(box.roots.workspaces, "s-000001");
      expect(envArgOf(box.bbCalls[0]?.args)).toBe(expectedWorkspace);
      expect(existsSync(join(expectedWorkspace, "api"))).toBe(true);
      expect(existsSync(join(expectedWorkspace, "web"))).toBe(true);

      bbRunner.end({ seat, ref: woke.ref, options: {} }, powers);
      expect(existsSync(join(expectedWorkspace, "api"))).toBe(false);
      expect(existsSync(join(expectedWorkspace, "web"))).toBe(false);
    } finally {
      box.cleanup();
    }
  });

  it("gives a reviewer on a reading and a lead bound by project their own worktrees, never shared", () => {
    const box = createWorkspaceBox();
    try {
      const remote = box.origin("app");
      const rules = {
        projects: {
          storefront: { repos: [{ id: "app", remote, defaultBranch: "main" }] },
        },
      };
      const powers = box.powers({
        rules,
        cases: [
          makeCase("c-000002", "reading", {
            project: "storefront",
            reader: "reviewer",
            round: "r1",
            head: "abc123",
          }),
        ],
      });
      const reviewer = {
        installation: "acme",
        seat: "s-000002",
        role: "reviewer",
        binding: { kind: "case", case_id: "c-000002" } as const,
      };
      const lead = {
        installation: "acme",
        seat: "s-000003",
        role: "lead",
        binding: { kind: "field", field: "project", value: "storefront" } as const,
      };

      bbRunner.wake({ seat: reviewer, prompt: "review", options: {} }, powers);
      bbRunner.wake({ seat: lead, prompt: "lead", options: {} }, powers);

      const expectedReviewerDir = join(box.roots.workspaces, "s-000002", "app");
      const expectedLeadDir = join(box.roots.workspaces, "s-000003", "app");
      const reviewerDir = envArgOf(box.bbCalls[0]?.args);
      const leadDir = envArgOf(box.bbCalls[1]?.args);
      expect(reviewerDir).toBe(expectedReviewerDir);
      expect(leadDir).toBe(expectedLeadDir);
      expect(reviewerDir).not.toBe(leadDir);
      expect(gitOutput(expectedReviewerDir, "rev-parse", "--abbrev-ref", "HEAD")).toBe(
        "seat/acme/s-000002",
      );
      expect(gitOutput(expectedLeadDir, "rev-parse", "--abbrev-ref", "HEAD")).toBe(
        "seat/acme/s-000003",
      );
    } finally {
      box.cleanup();
    }
  });

  it("gives chief-of-staff and ancestor-bound seats roots/home with no git calls", () => {
    const box = createWorkspaceBox();
    try {
      const powers = box.powers({ rules: { projects: {} } });
      const cos = {
        installation: "acme",
        seat: "s-000004",
        role: "chief-of-staff",
        binding: { kind: "all" } as const,
      };
      const area = {
        installation: "acme",
        seat: "s-000005",
        role: "area",
        binding: { kind: "ancestor", protocol: "area", case_id: "c-000001" } as const,
      };

      const wokeCos = bbRunner.wake({ seat: cos, prompt: "talk", options: {} }, powers);
      bbRunner.wake({ seat: area, prompt: "area", options: {} }, powers);

      expect(envArgOf(box.bbCalls[0]?.args)).toBe(box.roots.home);
      expect(envArgOf(box.bbCalls[1]?.args)).toBe(box.roots.home);
      expect(box.gitCalls).toEqual([]);

      bbRunner.end({ seat: cos, ref: wokeCos.ref, options: {} }, powers);
      expect(existsSync(box.roots.home)).toBe(true);
      expect(box.gitCalls).toEqual([]);
    } finally {
      box.cleanup();
    }
  });

  it("closes a project seat on end when adopted rules drop the project or fail to decode, but still throws on git remove failure", () => {
    const box = createWorkspaceBox();
    try {
      const remote = box.origin("app");
      const rules = {
        projects: {
          storefront: { repos: [{ id: "app", remote, defaultBranch: "main" }] },
        },
      };
      const outcomeCase = makeCase("c-000001", "outcome", { project: "storefront" });
      const seat = {
        installation: "acme",
        seat: "s-000006",
        role: "builder",
        binding: { kind: "case", case_id: "c-000001" } as const,
      };
      const woke = bbRunner.wake(
        { seat, prompt: "build", options: {} },
        box.powers({ rules, cases: [outcomeCase] }),
      );
      const worktreeDir = join(box.roots.workspaces, "s-000006", "app");
      expect(existsSync(worktreeDir)).toBe(true);

      const gitCallsBeforeDropped = box.gitCalls.length;
      const droppedPowers = box.powers({ rules: { projects: {} }, cases: [outcomeCase] });
      expect(() => bbRunner.end({ seat, ref: woke.ref, options: {} }, droppedPowers)).not.toThrow();
      expect(box.gitCalls.length).toBe(gitCallsBeforeDropped);
      expect(existsSync(worktreeDir)).toBe(true);

      const badRulesPowers = box.powers({ rules: { projects: "invalid" }, cases: [outcomeCase] });
      expect(() =>
        bbRunner.end({ seat, ref: woke.ref, options: {} }, badRulesPowers),
      ).not.toThrow();
      expect(box.gitCalls.length).toBe(gitCallsBeforeDropped);
      expect(existsSync(worktreeDir)).toBe(true);

      const basePowers = box.powers({ rules, cases: [outcomeCase] });
      const failingGitPowers: WorldPowers = {
        ...basePowers,
        process(req) {
          if (req.executable === "git" && req.args?.[0] === "worktree") {
            return processResult(1, "", "fatal: simulated worktree lock");
          }
          return basePowers.process(req);
        },
      };
      expect(() => bbRunner.end({ seat, ref: woke.ref, options: {} }, failingGitPowers)).toThrow(
        /git worktree failed/,
      );
    } finally {
      box.cleanup();
    }
  });
});
