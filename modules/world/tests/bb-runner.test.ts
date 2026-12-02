import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  RunnerError,
  fakeRead,
  type FakeReadSeat,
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
  bbProjectCreateArgs,
  bbRunner,
  bbSectionCreateArgs,
  bbSectionListArgs,
  bbShowArgs,
  bbSpawnArgs,
  bbStopArgs,
  bbTellArgs,
  bbThreadTitle,
  deriveRunnerProcessGrants,
  guildRosterGrants,
  parseBbCompletedTurns,
  parseBbProjectCreate,
  parseBbSectionCreate,
  parseBbSectionList,
  parseBbShow,
  parseBbSpawn,
  resolveParentThread,
  resolveSectionName,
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

function flagArgOf(args: readonly string[] | undefined, flag: string): string | undefined {
  if (args === undefined) return undefined;
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
}

const envArgOf = (args: readonly string[] | undefined): string | undefined =>
  flagArgOf(args, "--environment");

const projectArgOf = (args: readonly string[] | undefined): string | undefined =>
  flagArgOf(args, "--project");

interface WorkspaceBox {
  readonly roots: {
    readonly config: string;
    readonly home: string;
    readonly repos: string;
    readonly workspaces: string;
  };
  readonly origin: (name: string, defaultBranch?: string) => string;
  readonly bbCalls: WorldProcessRequest[];
  readonly gitCalls: WorldProcessRequest[];
  readonly powers: (input?: {
    readonly cases?: readonly ShowCase[];
    readonly seats?: readonly FakeReadSeat[];
    readonly rules?: unknown;
  }) => WorldPowers;
  readonly cleanup: () => void;
}

function createWorkspaceBox(): WorkspaceBox {
  const rawDir = mkdtempSync(join(tmpdir(), "guild-bb-ws-"));
  const root = realpathSync(rawDir);
  const roots = {
    config: join(root, "config"),
    home: join(root, "home"),
    repos: join(root, "repos"),
    workspaces: join(root, "workspaces"),
  };
  mkdirSync(roots.config);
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
    input: {
      readonly cases?: readonly ShowCase[];
      readonly seats?: readonly FakeReadSeat[];
      readonly rules?: unknown;
    } = {},
  ): WorldPowers => ({
    roots,
    read: fakeRead(input),
    network() {
      throw new Error("the bb runner makes no network call");
    },
    process(req): WorldProcessResult {
      if (req.executable === "git" || req.executable === "rmdir") {
        gitCalls.push(req);
        const cwd = req.cwd ?? "";
        const inside = [roots.repos, roots.workspaces].some(
          (r) => cwd === r || cwd.startsWith(`${r}/`),
        );
        if (!inside) throw new Error(`CWD_OUTSIDE_ROOTS ${cwd}`);
        const startedAt = new Date().toISOString();
        const out = spawnSync(req.executable, [...(req.args ?? [])], {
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
      const [group, sub, sub2] = req.args ?? [];
      if (group === "project" && sub === "create") {
        return processResult(0, JSON.stringify({ id: "proj-auto-1" }));
      }
      if (group === "thread" && sub === "section" && sub2 === "list") {
        return processResult(0, "[]");
      }
      if (group === "thread" && sub === "section" && sub2 === "create") {
        return processResult(0, JSON.stringify({ id: "sec-auto-1" }));
      }
      if (group === "thread" && sub === "spawn") {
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
      bbProjectCreateArgs("acme", "/state/roots/config").join(" "),
      bbTellArgs("t1").join(" "),
      bbShowArgs("t1").join(" "),
      bbArchiveArgs("t1").join(" "),
      bbStopArgs("t1").join(" "),
    ]).toEqual([
      "project create --name acme --root /state/roots/config --json",
      "thread tell t1 --mode queue --message-file -",
      "thread show t1 --json",
      "thread archive t1 --json",
      "thread stop t1 --json",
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
        { read: fakeRead() },
      ),
    ).toBe("thr_r");

    expect(deriveRunnerProcessGrants()).toEqual({
      guild: [
        { executable: "bb", argsPrefix: ["thread"] },
        { executable: "bb", argsPrefix: ["project", "create"] },
        ...GIT_WORKSPACE_GRANT,
      ],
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
      guild: [
        { executable: "custom-bb", argsPrefix: ["thread"] },
        { executable: "custom-bb", argsPrefix: ["project", "create"] },
        ...GIT_WORKSPACE_GRANT,
      ],
      std: [{ executable: "claude", argsPrefix: [] }],
    });

    const rosterGrants = guildRosterGrants(testConfig());
    expect(rosterGrants["guild"]).toMatchObject({
      read: true,
      roots: [{ root: "home" }, { root: "repos" }, { root: "workspaces" }],
      process: [
        { executable: "bb", argsPrefix: ["thread"] },
        { executable: "bb", argsPrefix: ["project", "create"] },
        ...GIT_WORKSPACE_GRANT,
      ],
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
        updatedAt: 1796042070939,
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
        config: "/state/roots/config",
        home: "/state/roots/home",
        repos: "/state/roots/repos",
        workspaces: "/state/roots/workspaces",
      },
      network() {
        throw new Error("the bb runner makes no network call");
      },
      process(req): WorldProcessResult {
        calls.push(req);
        const [group, sub, sub2] = req.args ?? [];
        if (group === "project" && sub === "create") return processResult(0, '{"id":"proj_auto"}');
        if (group === "thread" && sub === "section" && sub2 === "list") {
          return processResult(0, '[{"id":"sec_acme","name":"acme"}]');
        }
        if (group === "thread" && sub === "spawn") return processResult(0, '{"id":"thr_42"}');
        if (group === "thread" && sub === "log") return processResult(0, "[]");
        return group === "thread" && sub === "show" ? showReply : processResult(0, "{}");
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
    expect(calls[0]?.args).toEqual([
      "project",
      "create",
      "--name",
      "acme",
      "--root",
      "/state/roots/config",
      "--json",
    ]);
    expect(calls[1]?.args).toEqual(["thread", "section", "list", "--json"]);
    expect(projectArgOf(calls[2]?.args)).toBe("proj_auto");
    expect(envArgOf(calls[2]?.args)).toBe("/state/roots/home");
    expect(flagArgOf(calls[2]?.args, "--section")).toBe("sec_acme");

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
      holder: {
        pollThread: "thr_42",
        pollUpdatedAt: "1796042070939",
        runner: "bb",
        thread: "thr_42",
        provider: "acp-antigravity",
      },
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
    expect(calls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual([
      "project create",
      "thread section",
      "thread spawn",
      "thread show",
      "thread show",
      "thread log",
      "thread tell",
      "thread show",
      "thread show",
      "thread log",
      "thread stop",
      "thread archive",
    ]);
    expect(calls[2]?.env).toEqual({ TELAR_SEAT: "acme/s-000001" });
    expect(calls[6]?.stdin).toBe("second");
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
      expect(box.bbCalls[0]?.stdin).toBe(
        "Work directly in this seat worktree; do not copy the repo elsewhere.\n\nbuild",
      );
      expect(existsSync(expectedDir)).toBe(true);
      expect(gitOutput(expectedDir, "rev-parse", "--abbrev-ref", "HEAD")).toBe(
        "seat/acme/s-000001",
      );

      bbRunner.end({ seat, ref: woke.ref, options: {} }, powers);
      expect(box.bbCalls.map((c) => c.args?.[1])).toEqual(["spawn", "stop", "archive"]);
      expect(existsSync(expectedDir)).toBe(false);
      expect(existsSync(join(box.roots.workspaces, "s-000001"))).toBe(false);
    } finally {
      box.cleanup();
    }
  });

  it("prepends the worktree preface only on initial wake for project seats, not follow-up wakes or non-repo seats", () => {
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
      const projectSeat = {
        installation: "acme",
        seat: "s-000001",
        role: "reviewer",
        binding: { kind: "case", case_id: "c-000001" } as const,
      };
      const cosSeat = {
        installation: "acme",
        seat: "s-000002",
        role: "chief-of-staff",
        binding: { kind: "all" } as const,
      };

      const wokeProject = bbRunner.wake(
        { seat: projectSeat, prompt: "audit head", options: { project: "bb_proj" } },
        powers,
      );
      bbRunner.wake(
        {
          seat: projectSeat,
          prompt: "follow-up",
          ref: wokeProject.ref,
          options: { project: "bb_proj" },
        },
        powers,
      );
      bbRunner.wake({ seat: cosSeat, prompt: "talk", options: { project: "bb_proj" } }, powers);

      const spawnCalls = box.bbCalls.filter(
        (c) => c.args?.[0] === "thread" && c.args?.[1] === "spawn",
      );
      const tellCalls = box.bbCalls.filter(
        (c) => c.args?.[0] === "thread" && c.args?.[1] === "tell",
      );
      expect(spawnCalls).toHaveLength(2);
      expect(spawnCalls[0]?.stdin).toBe(
        "Work directly in this seat worktree; do not copy the repo elsewhere.\n\naudit head",
      );
      expect(spawnCalls[1]?.stdin).toBe("talk");
      expect(tellCalls).toHaveLength(1);
      expect(tellCalls[0]?.stdin).toBe("follow-up");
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
      const spawnCall = box.bbCalls.find(
        (c) => c.args?.[0] === "thread" && c.args?.[1] === "spawn",
      );
      expect(envArgOf(spawnCall?.args)).toBe(expectedWorkspace);
      expect(projectArgOf(spawnCall?.args)).toBe("proj-auto-1");
      expect(existsSync(join(expectedWorkspace, "api"))).toBe(true);
      expect(existsSync(join(expectedWorkspace, "web"))).toBe(true);

      bbRunner.end({ seat, ref: woke.ref, options: {} }, powers);
      expect(existsSync(join(expectedWorkspace, "api"))).toBe(false);
      expect(existsSync(join(expectedWorkspace, "web"))).toBe(false);
      expect(existsSync(expectedWorkspace)).toBe(false);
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
      const spawnCalls = box.bbCalls.filter(
        (c) => c.args?.[0] === "thread" && c.args?.[1] === "spawn",
      );
      const reviewerDir = envArgOf(spawnCalls[0]?.args);
      const leadDir = envArgOf(spawnCalls[1]?.args);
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

      const spawnCalls = box.bbCalls.filter(
        (c) => c.args?.[0] === "thread" && c.args?.[1] === "spawn",
      );
      expect(envArgOf(spawnCalls[0]?.args)).toBe(box.roots.home);
      expect(envArgOf(spawnCalls[1]?.args)).toBe(box.roots.home);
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

  it("ensures a bb project from powers.roots.config when options.project is unset, skips when set, and rejects bad replies or missing config root", () => {
    expect(parseBbProjectCreate('{"id":"proj_top"}')).toEqual({ id: "proj_top" });
    expect(parseBbProjectCreate('{"project":{"id":"proj_nested"}}')).toEqual({ id: "proj_nested" });
    for (const bad of ["not-json", "null", "[]", "{}", '{"id":""}', '{"project":{}}']) {
      expect(() => parseBbProjectCreate(bad)).toThrow(RunnerError);
    }

    const seat = {
      installation: "acme",
      seat: "s-000010",
      role: "chief-of-staff",
      binding: { kind: "all" } as const,
    };

    const runWith = (
      roots: Readonly<Record<string, string>>,
      projectReply: WorldProcessResult,
      options: { readonly project?: string } = {},
    ) => {
      const calls: WorldProcessRequest[] = [];
      const powers: WorldPowers = {
        read: fakeRead(),
        roots,
        network() {
          throw new Error("the bb runner makes no network call");
        },
        process(req): WorldProcessResult {
          calls.push(req);
          const [group, sub, sub2] = req.args ?? [];
          if (group === "project" && sub === "create") return projectReply;
          if (group === "thread" && sub === "section" && sub2 === "list") {
            return processResult(0, '[{"id":"sec_acme","name":"acme"}]');
          }
          if (group === "thread" && sub === "spawn") return processResult(0, '{"id":"thr_99"}');
          return processResult(0, "{}");
        },
      };
      return { calls, wake: () => bbRunner.wake({ seat, prompt: "hi", options }, powers) };
    };

    const baseRoots = {
      config: "/team/acme",
      home: "/state/roots/home",
      repos: "/state/roots/repos",
      workspaces: "/state/roots/workspaces",
    };

    const autoNested = runWith(baseRoots, processResult(0, '{"project":{"id":"proj_nested_1"}}'));
    expect(autoNested.wake()).toMatchObject({ ref: "thr_99", state: "working" });
    expect(autoNested.calls.map((c) => c.args)).toEqual([
      ["project", "create", "--name", "acme", "--root", "/team/acme", "--json"],
      ["thread", "section", "list", "--json"],
      expect.arrayContaining(["thread", "spawn", "--project", "proj_nested_1"]),
    ]);

    const explicit = runWith(
      { home: "/state/roots/home" },
      processResult(1, "", "should not run"),
      { project: "proj_explicit" },
    );
    expect(explicit.wake()).toMatchObject({ ref: "thr_99", state: "working" });
    expect(explicit.calls).toHaveLength(2);
    expect(explicit.calls[0]?.args).toEqual(["thread", "section", "list", "--json"]);
    expect(explicit.calls[1]?.args?.slice(0, 2)).toEqual(["thread", "spawn"]);
    expect(projectArgOf(explicit.calls[1]?.args)).toBe("proj_explicit");

    for (const badReply of [
      processResult(1, "", "bb project create failed"),
      processResult(0, "not-json"),
      processResult(0, "{}"),
    ]) {
      const failed = runWith(baseRoots, badReply);
      expect(() => failed.wake()).toThrow(RunnerError);
      expect(failed.calls).toHaveLength(1);
    }

    for (const badRoots of [
      { home: "/state/roots/home" },
      { config: "", home: "/state/roots/home" },
    ]) {
      const missingConfig = runWith(badRoots, processResult(0, '{"id":"proj_unused"}'));
      expect(() => missingConfig.wake()).toThrow(RunnerError);
      expect(missingConfig.calls).toHaveLength(0);
    }
  });

  it("formats readable bbThreadTitle for every binding kind and truncates long titles to 48 chars", () => {
    const longTitle =
      "  G1   #3   A3.1   Add a very long descriptive title that exceeds forty eight characters  ";
    const read = fakeRead({
      cases: [
        makeCase("c-000001", "area", { area: "default" }),
        makeCase("c-000002", "conversation", { area: "ops", title: "Weekly   triage" }),
        makeCase("c-000003", "outcome", { project: "guild-cfg", title: longTitle }),
        makeCase("c-000004", "reading", { project: "guild-cfg" }),
        makeCase("c-000005", "judgment", {}),
      ],
    });

    const truncated = bbThreadTitle(
      {
        installation: "guild-g1",
        seat: "s-000010",
        role: "builder",
        binding: { kind: "case", case_id: "c-000003" },
      },
      read,
    );
    expect(truncated).toBe(
      "builder · guild-cfg · c-000003: G1 #3 A3.1 Add a very long descriptive title th…",
    );
    const titlePart = truncated.split(": ")[1] ?? "";
    expect(Array.from(titlePart).length).toBeLessThanOrEqual(48);

    expect(
      bbThreadTitle(
        {
          installation: "guild-g1",
          seat: "s-000011",
          role: "reviewer",
          binding: { kind: "case", case_id: "c-000004" },
        },
        read,
      ),
    ).toBe("reviewer · guild-cfg · c-000004");

    expect(
      bbThreadTitle(
        {
          installation: "guild-g1",
          seat: "s-000012",
          role: "topic",
          binding: { kind: "case", case_id: "c-000002" },
        },
        read,
      ),
    ).toBe("topic · ops · c-000002: Weekly triage");

    expect(
      bbThreadTitle(
        {
          installation: "guild-g1",
          seat: "s-000013",
          role: "reviewer",
          binding: { kind: "case", case_id: "c-000005" },
        },
        read,
      ),
    ).toBe("reviewer · c-000005");

    expect(
      bbThreadTitle(
        {
          installation: "guild-g1",
          seat: "s-000005",
          role: "lead",
          binding: { kind: "field", field: "project", value: "guild-cfg" },
        },
        read,
      ),
    ).toBe("lead · guild-cfg");

    expect(
      bbThreadTitle(
        {
          installation: "guild-g1",
          seat: "s-000006",
          role: "architect",
          binding: { kind: "field", field: "project", value: "guild-cfg" },
        },
        read,
      ),
    ).toBe("architect · guild-cfg");

    expect(
      bbThreadTitle(
        {
          installation: "guild-g1",
          seat: "s-000001",
          role: "area",
          binding: { kind: "ancestor", protocol: "area", case_id: "c-000001" },
        },
        read,
      ),
    ).toBe("area · default");

    expect(
      bbThreadTitle(
        {
          installation: "guild-g1",
          seat: "s-000009",
          role: "area-architect",
          binding: { kind: "ancestor", protocol: "area", case_id: "c-999999" },
        },
        read,
      ),
    ).toBe("area-architect · c-999999");

    expect(
      bbThreadTitle(
        {
          installation: "guild-g1",
          seat: "s-000002",
          role: "chief-of-staff",
          binding: { kind: "all" },
        },
        read,
      ),
    ).toBe("guild-g1 · chief-of-staff");
  });

  it("derives parentThread from active seats hierarchy and preserves explicit override", () => {
    const cosSeat: FakeReadSeat = {
      id: "s-cos",
      role: "chief-of-staff",
      binding: { kind: "all" },
      labels: {},
      phase: "active",
      holder: { runner: "bb", thread: "thr_cos" },
      eligibleFor: ["c-area", "c-topic", "c-out", "c-read"],
    };
    const areaSeat: FakeReadSeat = {
      id: "s-area",
      role: "area",
      binding: { kind: "ancestor", protocol: "area", case: "c-area" },
      labels: {},
      phase: "active",
      holder: { runner: "bb", thread: "thr_area" },
      eligibleFor: ["c-area", "c-topic"],
    };
    const leadSeat: FakeReadSeat = {
      id: "s-lead",
      role: "lead",
      binding: { kind: "field", field: "project", value: "storefront" },
      labels: {},
      phase: "active",
      holder: { runner: "bb", thread: "thr_lead" },
      eligibleFor: ["c-out", "c-read"],
    };

    const withAll = { read: fakeRead({ seats: [cosSeat, areaSeat, leadSeat] }) };
    const withoutLead = { read: fakeRead({ seats: [cosSeat, areaSeat] }) };

    expect(
      resolveParentThread(
        { installation: "acme", seat: "s-cos", role: "chief-of-staff", binding: { kind: "all" } },
        {},
        withAll,
      ),
    ).toBeUndefined();
    expect(
      resolveParentThread(
        { installation: "acme", seat: "s-maint", role: "maintainer", binding: { kind: "all" } },
        {},
        withAll,
      ),
    ).toBeUndefined();
    expect(
      resolveParentThread(
        {
          installation: "acme",
          seat: "s-lead",
          role: "lead",
          binding: { kind: "field", field: "project", value: "storefront" },
        },
        {},
        withAll,
      ),
    ).toBe("thr_cos");
    expect(
      resolveParentThread(
        {
          installation: "acme",
          seat: "s-area",
          role: "area",
          binding: { kind: "ancestor", protocol: "area", case_id: "c-area" },
        },
        {},
        withAll,
      ),
    ).toBe("thr_cos");
    expect(
      resolveParentThread(
        {
          installation: "acme",
          seat: "s-topic",
          role: "topic",
          binding: { kind: "case", case_id: "c-topic" },
        },
        {},
        withAll,
      ),
    ).toBe("thr_area");
    expect(
      resolveParentThread(
        {
          installation: "acme",
          seat: "s-builder",
          role: "builder",
          binding: { kind: "case", case_id: "c-out" },
        },
        {},
        withAll,
      ),
    ).toBe("thr_lead");
    expect(
      resolveParentThread(
        {
          installation: "acme",
          seat: "s-rev",
          role: "reviewer",
          binding: { kind: "case", case_id: "c-read" },
        },
        {},
        withAll,
      ),
    ).toBe("thr_lead");
    expect(
      resolveParentThread(
        {
          installation: "acme",
          seat: "s-arch",
          role: "architect",
          binding: { kind: "field", field: "project", value: "storefront" },
        },
        {},
        withAll,
      ),
    ).toBe("thr_cos");
    expect(
      resolveParentThread(
        {
          installation: "acme",
          seat: "s-builder",
          role: "builder",
          binding: { kind: "case", case_id: "c-out" },
        },
        {},
        withoutLead,
      ),
    ).toBe("thr_cos");
    expect(
      resolveParentThread(
        {
          installation: "acme",
          seat: "s-builder",
          role: "builder",
          binding: { kind: "case", case_id: "c-out" },
        },
        { parentThread: "thr_override" },
        withAll,
      ),
    ).toBe("thr_override");
  });

  it("projects bb sections idempotently for top-level seats, omits --section on child threads, and nests multi-area projects under their area seat", () => {
    expect(bbSectionListArgs()).toEqual(["thread", "section", "list", "--json"]);
    expect(bbSectionCreateArgs("web")).toEqual(["thread", "section", "create", "--json", "web"]);
    expect(
      parseBbSectionList(
        JSON.stringify([
          { id: "sec_1", name: "web", createdAt: 1, updatedAt: 1 },
          { id: "sec_2", name: "infra", createdAt: 2, updatedAt: 2 },
        ]),
      ),
    ).toEqual([
      { id: "sec_1", name: "web" },
      { id: "sec_2", name: "infra" },
    ]);
    expect(parseBbSectionCreate('{"id":"sec_new","name":"web"}')).toEqual({ id: "sec_new" });
    expect(parseBbSectionCreate('{"section":{"id":"sec_wrapped"}}')).toEqual({
      id: "sec_wrapped",
    });
    for (const bad of ["not-json", "{}", '[{"id":""}]', '[{"id":"sec_1"}]']) {
      expect(() => parseBbSectionList(bad)).toThrow(RunnerError);
    }
    for (const bad of ["not-json", "[]", "{}", '{"id":""}', '{"section":{}}']) {
      expect(() => parseBbSectionCreate(bad)).toThrow(RunnerError);
    }

    expect(
      bbSpawnArgs({
        title: "acme · chief-of-staff",
        project: "p1",
        environment: "/state/roots/home",
        section: "sec_web",
      }),
    ).toContain("--section");
    expect(
      flagArgOf(
        bbSpawnArgs({
          title: "acme · chief-of-staff",
          project: "p1",
          environment: "/state/roots/home",
          section: "sec_web",
        }),
        "--section",
      ),
    ).toBe("sec_web");
    expect(bbRunner.admitOptions({ section: "web" })).toEqual({
      ok: true,
      value: { section: "web" },
    });

    const box = createWorkspaceBox();
    try {
      const sfOrigin = box.origin("storefront");
      const opsOrigin = box.origin("ops");
      const multiRules = {
        areas: ["web", "infra"],
        projects: {
          storefront: {
            area: "web",
            repos: [{ id: "storefront", remote: sfOrigin, defaultBranch: "main" }],
          },
          ops: {
            area: "infra",
            repos: [{ id: "ops", remote: opsOrigin, defaultBranch: "main" }],
          },
        },
      };
      const singleRules = {
        areas: ["web"],
        projects: {
          storefront: {
            area: "web",
            repos: [{ id: "storefront", remote: sfOrigin, defaultBranch: "main" }],
          },
        },
      };
      const areaWebCase = makeCase("c-area-web", "area", { area: "web" });
      const areaInfraCase = makeCase("c-area-infra", "area", { area: "infra" });

      const cosSeatRef = {
        installation: "acme",
        seat: "s-cos",
        role: "chief-of-staff",
        binding: { kind: "all" } as const,
      };
      const areaWebSeatRef = {
        installation: "acme",
        seat: "s-area-web",
        role: "area",
        binding: { kind: "ancestor", protocol: "area", case_id: "c-area-web" } as const,
      };
      const areaArchWebSeatRef = {
        installation: "acme",
        seat: "s-area-arch-web",
        role: "area-architect",
        binding: { kind: "ancestor", protocol: "area", case_id: "c-area-web" } as const,
      };
      const leadSfSeatRef = {
        installation: "acme",
        seat: "s-lead-sf",
        role: "lead",
        binding: { kind: "field", field: "project", value: "storefront" } as const,
      };
      const archSfSeatRef = {
        installation: "acme",
        seat: "s-arch-sf",
        role: "architect",
        binding: { kind: "field", field: "project", value: "storefront" } as const,
      };
      const leadOpsSeatRef = {
        installation: "acme",
        seat: "s-lead-ops",
        role: "lead",
        binding: { kind: "field", field: "project", value: "ops" } as const,
      };
      const archOpsSeatRef = {
        installation: "acme",
        seat: "s-arch-ops",
        role: "architect",
        binding: { kind: "field", field: "project", value: "ops" } as const,
      };
      const leadUnmappedSeatRef = {
        installation: "acme",
        seat: "s-lead-unmapped",
        role: "lead",
        binding: { kind: "field", field: "project", value: "unmapped" } as const,
      };

      const activeCos: FakeReadSeat = {
        id: "s-cos",
        role: "chief-of-staff",
        binding: { kind: "all" },
        labels: {},
        phase: "active",
        holder: { runner: "bb", thread: "thr_cos" },
        eligibleFor: ["c-area-web", "c-area-infra"],
      };
      const activeAreaWeb: FakeReadSeat = {
        id: "s-area-web",
        role: "area",
        binding: { kind: "ancestor", protocol: "area", case: "c-area-web" },
        labels: {},
        phase: "active",
        holder: { runner: "bb", thread: "thread_area_web" },
        eligibleFor: ["c-area-web"],
      };

      const multiRead = {
        read: fakeRead({
          rules: multiRules,
          cases: [areaWebCase, areaInfraCase],
          seats: [activeCos, activeAreaWeb],
        }),
      };
      const multiWithoutAreaRead = {
        read: fakeRead({
          rules: multiRules,
          cases: [areaWebCase, areaInfraCase],
          seats: [activeCos],
        }),
      };
      expect(resolveParentThread(cosSeatRef, {}, multiRead)).toBeUndefined();
      expect(resolveParentThread(areaWebSeatRef, {}, multiRead)).toBeUndefined();
      expect(resolveParentThread(areaArchWebSeatRef, {}, multiRead)).toBeUndefined();
      expect(resolveParentThread(leadSfSeatRef, {}, multiRead)).toBe("thread_area_web");
      expect(resolveParentThread(archSfSeatRef, {}, multiRead)).toBe("thread_area_web");
      expect(resolveParentThread(leadOpsSeatRef, {}, multiRead)).toBeUndefined();
      expect(resolveParentThread(archOpsSeatRef, {}, multiRead)).toBeUndefined();
      expect(resolveParentThread(leadSfSeatRef, {}, multiWithoutAreaRead)).toBeUndefined();
      expect(resolveParentThread(archSfSeatRef, {}, multiWithoutAreaRead)).toBeUndefined();
      expect(resolveParentThread(leadUnmappedSeatRef, {}, multiRead)).toBe("thr_cos");

      expect(resolveSectionName(cosSeatRef, {}, multiRead)).toBe("acme");
      expect(resolveSectionName(areaWebSeatRef, {}, multiRead)).toBe("web");
      expect(resolveSectionName(areaArchWebSeatRef, {}, multiRead)).toBe("web");
      expect(resolveSectionName(leadOpsSeatRef, {}, multiRead)).toBe("infra");
      expect(resolveSectionName(archOpsSeatRef, {}, multiRead)).toBe("infra");
      expect(resolveSectionName(leadSfSeatRef, {}, multiWithoutAreaRead)).toBe("web");
      expect(resolveSectionName(archSfSeatRef, {}, multiWithoutAreaRead)).toBe("web");
      expect(resolveSectionName(leadUnmappedSeatRef, {}, multiRead)).toBeUndefined();
      expect(resolveSectionName(cosSeatRef, { section: "custom" }, multiRead)).toBe("custom");

      const singleRead = {
        read: fakeRead({
          rules: singleRules,
          cases: [areaWebCase],
          seats: [activeCos, activeAreaWeb],
        }),
      };
      expect(resolveParentThread(cosSeatRef, {}, singleRead)).toBeUndefined();
      expect(resolveParentThread(leadSfSeatRef, {}, singleRead)).toBe("thr_cos");
      expect(resolveParentThread(archSfSeatRef, {}, singleRead)).toBe("thr_cos");
      expect(resolveSectionName(cosSeatRef, {}, singleRead)).toBe("web");

      const sections: { id: string; name: string }[] = [{ id: "sec_existing_web", name: "web" }];
      let nextSectionSeq = 1;
      const runWithSections = (
        input: {
          readonly cases?: readonly ShowCase[];
          readonly seats?: readonly FakeReadSeat[];
          readonly rules?: unknown;
        },
        seat:
          | typeof cosSeatRef
          | typeof areaWebSeatRef
          | typeof leadSfSeatRef
          | typeof archSfSeatRef,
        options: { readonly project?: string; readonly section?: string } = { project: "proj_1" },
      ) => {
        const calls: WorldProcessRequest[] = [];
        const base = box.powers(input);
        const powers: WorldPowers = {
          ...base,
          process(req): WorldProcessResult {
            if (req.executable === "bb") {
              calls.push(req);
              const [g, sub, sub2, , arg4] = req.args ?? [];
              if (g === "thread" && sub === "section" && sub2 === "list") {
                return processResult(0, JSON.stringify(sections));
              }
              if (g === "thread" && sub === "section" && sub2 === "create") {
                const created = { id: `sec_created_${nextSectionSeq++}`, name: arg4 ?? "" };
                sections.push(created);
                return processResult(0, JSON.stringify(created));
              }
              if (g === "thread" && sub === "spawn") {
                return processResult(0, '{"id":"thr_spawned"}');
              }
            }
            return base.process(req);
          },
        };
        bbRunner.wake({ seat, prompt: "go", options }, powers);
        return calls;
      };

      const reuseCalls = runWithSections({ rules: singleRules, cases: [areaWebCase] }, cosSeatRef);
      expect(reuseCalls.map((c) => c.args?.slice(0, 3))).toEqual([
        ["thread", "section", "list"],
        ["thread", "spawn", "--json"],
      ]);
      expect(flagArgOf(reuseCalls[1]?.args, "--section")).toBe("sec_existing_web");
      expect(flagArgOf(reuseCalls[1]?.args, "--parent-thread")).toBeUndefined();

      const createCalls = runWithSections(
        { rules: multiRules, cases: [areaWebCase, areaInfraCase] },
        cosSeatRef,
      );
      expect(createCalls.map((c) => c.args?.slice(0, 3))).toEqual([
        ["thread", "section", "list"],
        ["thread", "section", "create"],
        ["thread", "spawn", "--json"],
      ]);
      expect(createCalls[1]?.args).toEqual(["thread", "section", "create", "--json", "acme"]);
      expect(flagArgOf(createCalls[2]?.args, "--section")).toBe("sec_created_1");

      const areaCalls = runWithSections(
        { rules: multiRules, cases: [areaWebCase, areaInfraCase], seats: [activeCos] },
        areaWebSeatRef,
      );
      expect(areaCalls.map((c) => c.args?.slice(0, 3))).toEqual([
        ["thread", "section", "list"],
        ["thread", "spawn", "--json"],
      ]);
      expect(flagArgOf(areaCalls[1]?.args, "--section")).toBe("sec_existing_web");
      expect(flagArgOf(areaCalls[1]?.args, "--parent-thread")).toBeUndefined();

      const childCalls = runWithSections(
        {
          rules: multiRules,
          cases: [areaWebCase, areaInfraCase],
          seats: [activeCos, activeAreaWeb],
        },
        leadSfSeatRef,
        { project: "proj_1", section: "ignored-on-child" },
      );
      expect(childCalls.map((c) => c.args?.slice(0, 3))).toEqual([["thread", "spawn", "--json"]]);
      expect(flagArgOf(childCalls[0]?.args, "--parent-thread")).toBe("thread_area_web");
      expect(flagArgOf(childCalls[0]?.args, "--section")).toBeUndefined();

      for (const standaloneSeat of [leadSfSeatRef, archSfSeatRef] as const) {
        const standaloneCalls = runWithSections(
          {
            rules: multiRules,
            cases: [areaWebCase, areaInfraCase],
            seats: [activeCos],
          },
          standaloneSeat,
        );
        expect(standaloneCalls.map((c) => c.args?.slice(0, 3))).toEqual([
          ["thread", "section", "list"],
          ["thread", "spawn", "--json"],
        ]);
        expect(flagArgOf(standaloneCalls[1]?.args, "--section")).toBe("sec_existing_web");
        expect(flagArgOf(standaloneCalls[1]?.args, "--parent-thread")).toBeUndefined();
      }
    } finally {
      box.cleanup();
    }
  });

  it("extracts completed turns and monotonic USD deltas across two turns via durable seat.holder cursor without mapping usedTokens to tokens.input", () => {
    let showUpdatedAt = 1796155209000;
    let seatHolder: Record<string, string> = { runner: "bb", thread: "thread-cost-1" };
    const mergeHolder = (h?: Readonly<Record<string, string | undefined>>) => {
      if (h === undefined) return;
      for (const [k, v] of Object.entries(h)) {
        if (v !== undefined) seatHolder = { ...seatHolder, [k]: v };
      }
    };
    let logEvents: unknown[] = [
      {
        id: "e1",
        seq: 10,
        type: "turn/started",
        threadId: "thread-cost-1",
        createdAt: 1796155180000,
        scope: { kind: "turn", turnId: "t1" },
        data: {},
      },
      {
        id: "e2",
        seq: 15,
        type: "thread/contextWindowUsage/updated",
        threadId: "thread-cost-1",
        createdAt: 1796155195000,
        scope: { kind: "turn", turnId: "t1" },
        data: {
          contextWindowUsage: {
            usedTokens: 42000,
            cost: { amount: 0.25, currency: "USD" },
          },
        },
      },
      {
        id: "e3",
        seq: 20,
        type: "turn/completed",
        threadId: "thread-cost-1",
        createdAt: 1796155208000,
        scope: { kind: "turn", turnId: "t1" },
        data: { status: "completed" },
      },
    ];
    const logCalls: WorldProcessRequest[] = [];
    const makeRead = () =>
      fakeRead({
        seats: [
          {
            id: "s-cost",
            role: "chief-of-staff",
            binding: { kind: "all" },
            labels: {},
            phase: "active",
            holder: seatHolder,
            eligibleFor: [],
          },
        ],
      });
    const makePowers = (): WorldPowers => ({
      read: makeRead(),
      roots: {},
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "show") {
          return processResult(
            0,
            JSON.stringify({
              thread: {
                id: "thread-cost-1",
                status: "idle",
                providerId: "acp-claude",
                archivedAt: null,
                deletedAt: null,
                updatedAt: showUpdatedAt,
              },
            }),
          );
        }
        if (group === "thread" && sub === "log") {
          logCalls.push(req);
          return processResult(0, JSON.stringify(logEvents));
        }
        return processResult(0, "{}");
      },
    });

    const poll1 = bbRunner.poll({ ref: "thread-cost-1", options: {} }, makePowers());
    mergeHolder(poll1.holder);
    expect(poll1.work).toEqual([
      {
        id: "t1",
        startedAt: new Date(1796155180000).toISOString(),
        endedAt: new Date(1796155208000).toISOString(),
        evidence: { readings: { usd: 0.25 } },
      },
    ]);
    expect(poll1.work?.[0]?.evidence?.readings?.["tokens.input"]).toBeUndefined();

    showUpdatedAt = 1796155309000;
    logEvents = [
      {
        id: "e4",
        seq: 25,
        type: "turn/started",
        threadId: "thread-cost-1",
        createdAt: 1796155250000,
        scope: { kind: "turn", turnId: "t2" },
        data: {},
      },
      {
        id: "e5",
        seq: 30,
        type: "thread/contextWindowUsage/updated",
        threadId: "thread-cost-1",
        createdAt: 1796155290000,
        scope: { kind: "turn", turnId: "t2" },
        data: {
          contextWindowUsage: {
            usedTokens: 88000,
            cost: { amount: 0.6, currency: "USD" },
          },
        },
      },
      {
        id: "e6",
        seq: 35,
        type: "turn/completed",
        threadId: "thread-cost-1",
        createdAt: 1796155308000,
        scope: { kind: "turn", turnId: "t2" },
        data: { status: "completed" },
      },
    ];

    const poll2 = bbRunner.poll({ ref: "thread-cost-1", options: {} }, makePowers());
    mergeHolder(poll2.holder);
    expect(logCalls[1]?.args).toEqual([
      "thread",
      "log",
      "thread-cost-1",
      "--json",
      "--after-seq",
      "20",
      "--all",
    ]);
    expect(poll2.work).toEqual([
      {
        id: "t2",
        startedAt: new Date(1796155250000).toISOString(),
        endedAt: new Date(1796155308000).toISOString(),
        evidence: { readings: { usd: 0.35 } },
      },
    ]);
    expect(poll2.work?.[0]?.evidence?.readings?.["tokens.input"]).toBeUndefined();

    const endedPowers: WorldPowers = {
      ...makePowers(),
      process(req): WorldProcessResult {
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "show") {
          return processResult(
            0,
            JSON.stringify({
              thread: {
                id: "thread-cost-1",
                status: "idle",
                providerId: "acp-claude",
                archivedAt: 1796155409000,
                deletedAt: null,
                updatedAt: 1796155409000,
              },
            }),
          );
        }
        if (group === "thread" && sub === "log") {
          return processResult(
            0,
            JSON.stringify([
              {
                id: "e7",
                seq: 40,
                type: "turn/started",
                threadId: "thread-cost-1",
                createdAt: 1796155350000,
                scope: { kind: "turn", turnId: "t3" },
                data: {},
              },
              {
                id: "e8",
                seq: 45,
                type: "thread/contextWindowUsage/updated",
                threadId: "thread-cost-1",
                createdAt: 1796155390000,
                scope: { kind: "turn", turnId: "t3" },
                data: {
                  contextWindowUsage: {
                    usedTokens: 90000,
                    cost: { amount: 0.75, currency: "USD" },
                  },
                },
              },
              {
                id: "e9",
                seq: 50,
                type: "turn/completed",
                threadId: "thread-cost-1",
                createdAt: 1796155408000,
                scope: { kind: "turn", turnId: "t3" },
                data: { status: "completed" },
              },
            ]),
          );
        }
        return processResult(0, "{}");
      },
    };
    const pollEnded = bbRunner.poll({ ref: "thread-cost-1", options: {} }, endedPowers);
    expect(pollEnded).toEqual({
      ref: "thread-cost-1",
      state: "ended",
      work: [
        {
          id: "t3",
          startedAt: new Date(1796155350000).toISOString(),
          endedAt: new Date(1796155408000).toISOString(),
          evidence: { readings: { usd: 0.15 } },
        },
      ],
    });
  });

  it("skips bb thread log and usageCommand on unchanged idle updatedAt read from seat.holder", () => {
    const calls: WorldProcessRequest[] = [];
    let seatHolder: Record<string, string> = { runner: "bb", thread: "thread-idle-cache" };
    const makePowers = (): WorldPowers => ({
      read: fakeRead({
        seats: [
          {
            id: "s-idle",
            role: "chief-of-staff",
            binding: { kind: "all" },
            labels: {},
            phase: "active",
            holder: seatHolder,
            eligibleFor: [],
          },
        ],
      }),
      roots: {},
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        calls.push(req);
        if (req.executable === "usage-probe") {
          return processResult(
            0,
            JSON.stringify({
              holder: { model: "probe-model", account: "probe-acct" },
              turns: [{ id: "t1", readings: { usd: 0.12, "tokens.input": 1000 } }],
            }),
          );
        }
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "show") {
          return processResult(
            0,
            JSON.stringify({
              thread: {
                id: "thread-idle-cache",
                status: "idle",
                providerId: "acp-claude",
                archivedAt: null,
                deletedAt: null,
                updatedAt: 1796156000000,
              },
            }),
          );
        }
        if (group === "thread" && sub === "log") {
          return processResult(
            0,
            JSON.stringify([
              {
                id: "e1",
                seq: 1,
                type: "turn/started",
                threadId: "thread-idle-cache",
                createdAt: 1796155900000,
                scope: { kind: "turn", turnId: "t1" },
                data: {},
              },
              {
                id: "e2",
                seq: 2,
                type: "turn/completed",
                threadId: "thread-idle-cache",
                createdAt: 1796155990000,
                scope: { kind: "turn", turnId: "t1" },
                data: { status: "completed" },
              },
            ]),
          );
        }
        return processResult(0, "{}");
      },
    });
    const options = { usageCommand: ["usage-probe", "--json"] as const };

    const first = bbRunner.poll({ ref: "thread-idle-cache", options }, makePowers());
    expect(first.work).toHaveLength(1);
    for (const [k, v] of Object.entries(first.holder ?? {})) {
      if (v !== undefined) seatHolder = { ...seatHolder, [k]: v };
    }
    const countAfterFirst = calls.length;

    const second = bbRunner.poll({ ref: "thread-idle-cache", options }, makePowers());
    expect(second).toEqual({ ref: "thread-idle-cache", state: "idle" });
    const secondCalls = calls.slice(countAfterFirst);
    expect(secondCalls).toHaveLength(1);
    expect(secondCalls[0]?.args?.slice(0, 2)).toEqual(["thread", "show"]);
  });

  it("emits durable cost-adjustment work for late native USD and avoids double-counting on subsequent turns", () => {
    let showUpdatedAt = 1796159000000;
    let seatHolder: Record<string, string> = { runner: "bb", thread: "thread-late-usd" };
    const mergeHolder = (h?: Readonly<Record<string, string | undefined>>) => {
      if (h === undefined) return;
      for (const [k, v] of Object.entries(h)) {
        if (v !== undefined) seatHolder = { ...seatHolder, [k]: v };
      }
    };
    let logEvents: unknown[] = [
      {
        id: "e1",
        seq: 10,
        type: "turn/started",
        threadId: "thread-late-usd",
        createdAt: 1796158900000,
        scope: { kind: "turn", turnId: "t-late" },
        data: {},
      },
      {
        id: "e2",
        seq: 20,
        type: "turn/completed",
        threadId: "thread-late-usd",
        createdAt: 1796158990000,
        scope: { kind: "turn", turnId: "t-late" },
        data: { status: "completed" },
      },
    ];
    const logCalls: WorldProcessRequest[] = [];
    const makePowers = (): WorldPowers => ({
      read: fakeRead({
        seats: [
          {
            id: "s-late",
            role: "chief-of-staff",
            binding: { kind: "all" },
            labels: {},
            phase: "active",
            holder: seatHolder,
            eligibleFor: [],
          },
        ],
      }),
      roots: {},
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "show") {
          return processResult(
            0,
            JSON.stringify({
              thread: {
                id: "thread-late-usd",
                status: "idle",
                providerId: "acp-claude",
                archivedAt: null,
                deletedAt: null,
                updatedAt: showUpdatedAt,
              },
            }),
          );
        }
        if (group === "thread" && sub === "log") {
          logCalls.push(req);
          return processResult(0, JSON.stringify(logEvents));
        }
        return processResult(0, "{}");
      },
    });

    const pass1 = bbRunner.poll({ ref: "thread-late-usd", options: {} }, makePowers());
    mergeHolder(pass1.holder);
    expect(pass1.work).toEqual([
      {
        id: "t-late",
        startedAt: new Date(1796158900000).toISOString(),
        endedAt: new Date(1796158990000).toISOString(),
      },
    ]);

    showUpdatedAt = 1796159005000;
    logEvents = [
      {
        id: "e3",
        seq: 25,
        type: "thread/contextWindowUsage/updated",
        threadId: "thread-late-usd",
        createdAt: 1796159004000,
        scope: { kind: "turn", turnId: "t-late" },
        data: {
          contextWindowUsage: { usedTokens: 50000, cost: { amount: 0.25, currency: "USD" } },
        },
      },
    ];
    const pass2 = bbRunner.poll({ ref: "thread-late-usd", options: {} }, makePowers());
    mergeHolder(pass2.holder);
    expect(logCalls[1]?.args).toEqual([
      "thread",
      "log",
      "thread-late-usd",
      "--json",
      "--after-seq",
      "20",
      "--all",
    ]);
    expect(pass2.work).toEqual([
      {
        id: "t-late:cost:25",
        startedAt: new Date(1796158900000).toISOString(),
        endedAt: new Date(1796158990000).toISOString(),
        evidence: { readings: { usd: 0.25 } },
      },
    ]);

    showUpdatedAt = 1796159100000;
    logEvents = [
      {
        id: "e4",
        seq: 30,
        type: "turn/started",
        threadId: "thread-late-usd",
        createdAt: 1796159050000,
        scope: { kind: "turn", turnId: "t-next" },
        data: {},
      },
      {
        id: "e5",
        seq: 35,
        type: "thread/contextWindowUsage/updated",
        threadId: "thread-late-usd",
        createdAt: 1796159080000,
        scope: { kind: "turn", turnId: "t-next" },
        data: {
          contextWindowUsage: { usedTokens: 70000, cost: { amount: 0.6, currency: "USD" } },
        },
      },
      {
        id: "e6",
        seq: 40,
        type: "turn/completed",
        threadId: "thread-late-usd",
        createdAt: 1796159095000,
        scope: { kind: "turn", turnId: "t-next" },
        data: { status: "completed" },
      },
    ];
    const pass3 = bbRunner.poll({ ref: "thread-late-usd", options: {} }, makePowers());
    expect(logCalls[2]?.args).toEqual([
      "thread",
      "log",
      "thread-late-usd",
      "--json",
      "--after-seq",
      "25",
      "--all",
    ]);
    expect(pass3.work).toEqual([
      {
        id: "t-next",
        startedAt: new Date(1796159050000).toISOString(),
        endedAt: new Date(1796159095000).toISOString(),
        evidence: { readings: { usd: 0.35 } },
      },
    ]);
  });

  it("merges usageCommand readings and holder metadata, and derives its exact process grant", () => {
    const usageRequests: WorldProcessRequest[] = [];
    const powers: WorldPowers = {
      read: fakeRead(),
      roots: {},
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        if (req.executable === "python3") {
          usageRequests.push(req);
          return processResult(
            0,
            JSON.stringify({
              holder: { model: "model-x", account: "acct-y", runtime: "rt-z" },
              turns: [
                {
                  id: "t-merge",
                  readings: {
                    usd: 0.4316,
                    "tokens.input": 63112,
                    "tokens.output": 11985,
                    "tokens.cacheRead": 416586,
                    "tokens.cacheWrite": null,
                  },
                },
              ],
            }),
          );
        }
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "show") {
          return processResult(
            0,
            JSON.stringify({
              thread: {
                id: "thread-usage-merge",
                status: "idle",
                providerId: "acp-antigravity",
                archivedAt: null,
                deletedAt: null,
                updatedAt: 1796157000000,
              },
            }),
          );
        }
        if (group === "thread" && sub === "log") {
          return processResult(
            0,
            JSON.stringify({
              events: [
                {
                  id: "e1",
                  seq: 5,
                  type: "turn/started",
                  threadId: "thread-usage-merge",
                  createdAt: 1796156900000,
                  scope: { kind: "turn", turnId: "t-merge" },
                  data: {},
                },
                {
                  id: "e2",
                  seq: 8,
                  type: "thread/contextWindowUsage/updated",
                  threadId: "thread-usage-merge",
                  createdAt: 1796156950000,
                  scope: { kind: "turn", turnId: "t-merge" },
                  data: {
                    contextWindowUsage: {
                      usedTokens: 99999,
                      cost: { amount: 0.1, currency: "USD" },
                    },
                  },
                },
                {
                  id: "e3",
                  seq: 10,
                  type: "turn/completed",
                  threadId: "thread-usage-merge",
                  createdAt: 1796156990000,
                  scope: { kind: "turn", turnId: "t-merge" },
                  data: { status: "completed" },
                },
              ],
            }),
          );
        }
        return processResult(0, "{}");
      },
    };

    const usageCommand = ["python3", "/opt/tools/thread-usage.py"] as const;
    expect(bbRunner.admitOptions({ usageCommand })).toEqual({
      ok: true,
      value: { usageCommand },
    });
    expect(bbRunner.admitOptions({ usageCommand: [] })).toMatchObject({
      ok: false,
      issues: [{ path: ["usageCommand", "0"] }],
    });

    const report = bbRunner.poll({ ref: "thread-usage-merge", options: { usageCommand } }, powers);
    expect(usageRequests).toHaveLength(1);
    expect(usageRequests[0]?.args).toEqual(["/opt/tools/thread-usage.py"]);
    expect(JSON.parse(usageRequests[0]?.stdin ?? "")).toEqual({
      thread: "thread-usage-merge",
      providerId: "acp-antigravity",
      turns: [
        {
          id: "t-merge",
          startedAt: new Date(1796156900000).toISOString(),
          endedAt: new Date(1796156990000).toISOString(),
        },
      ],
    });
    expect(report).toEqual({
      ref: "thread-usage-merge",
      state: "idle",
      holder: {
        pollThread: "thread-usage-merge",
        pollUpdatedAt: "1796157000000",
        pollLastSeq: "10",
        pollLastUsd: "0.1",
        pollRecentTurns: JSON.stringify([
          {
            id: "t-merge",
            startedAt: new Date(1796156900000).toISOString(),
            endedAt: new Date(1796156990000).toISOString(),
            hasAdapterUsd: true,
            recorded: {
              usd: 0.4316,
              "tokens.input": 63112,
              "tokens.output": 11985,
              "tokens.cacheRead": 416586,
            },
          },
        ]),
        runner: "bb",
        thread: "thread-usage-merge",
        provider: "acp-antigravity",
        model: "model-x",
        account: "acct-y",
        runtime: "rt-z",
      },
      work: [
        {
          id: "t-merge",
          startedAt: new Date(1796156900000).toISOString(),
          endedAt: new Date(1796156990000).toISOString(),
          evidence: {
            readings: {
              usd: 0.4316,
              "tokens.input": 63112,
              "tokens.output": 11985,
              "tokens.cacheRead": 416586,
            },
          },
        },
      ],
    });

    expect(
      deriveRunnerProcessGrants({
        runner: BB_RUNNER_ID,
        options: { usageCommand },
        roles: {
          lead: { options: { model: "opus" } },
          user: { manual: true },
        },
      }),
    ).toEqual({
      guild: [
        { executable: "bb", argsPrefix: ["thread"] },
        { executable: "bb", argsPrefix: ["project", "create"] },
        { executable: "python3", argsPrefix: ["/opt/tools/thread-usage.py"] },
        ...GIT_WORKSPACE_GRANT,
      ],
      std: [],
    });
  });

  it("fails soft to Layer 1 work when usageCommand exits non-zero or prints invalid JSON", () => {
    for (const [ref, usageReply] of [
      ["thread-fail-exit", processResult(1, "", "boom")],
      ["thread-fail-json", processResult(0, "not-valid-json")],
    ] as const) {
      const powers: WorldPowers = {
        read: fakeRead(),
        roots: {},
        network() {
          throw new Error("no network");
        },
        process(req): WorldProcessResult {
          if (req.executable === "bad-usage") return usageReply;
          const [group, sub] = req.args ?? [];
          if (group === "thread" && sub === "show") {
            return processResult(
              0,
              JSON.stringify({
                thread: {
                  id: ref,
                  status: "idle",
                  providerId: "acp-claude",
                  archivedAt: null,
                  deletedAt: null,
                  updatedAt: 1796158000000,
                },
              }),
            );
          }
          if (group === "thread" && sub === "log") {
            return processResult(
              0,
              JSON.stringify([
                {
                  id: "e1",
                  seq: 1,
                  type: "turn/started",
                  threadId: ref,
                  createdAt: 1796157900000,
                  scope: { kind: "turn", turnId: "t-soft" },
                  data: {},
                },
                {
                  id: "e2",
                  seq: 2,
                  type: "thread/contextWindowUsage/updated",
                  threadId: ref,
                  createdAt: 1796157950000,
                  scope: { kind: "turn", turnId: "t-soft" },
                  data: {
                    contextWindowUsage: {
                      usedTokens: 12000,
                      cost: { amount: 0.18, currency: "USD" },
                    },
                  },
                },
                {
                  id: "e3",
                  seq: 3,
                  type: "turn/completed",
                  threadId: ref,
                  createdAt: 1796157990000,
                  scope: { kind: "turn", turnId: "t-soft" },
                  data: { status: "completed" },
                },
              ]),
            );
          }
          return processResult(0, "{}");
        },
      };
      expect(bbRunner.poll({ ref, options: { usageCommand: ["bad-usage"] } }, powers)).toEqual({
        ref,
        state: "idle",
        holder: {
          pollThread: ref,
          pollUpdatedAt: "1796158000000",
          pollLastSeq: "3",
          pollLastUsd: "0.18",
          pollRecentTurns: JSON.stringify([
            {
              id: "t-soft",
              startedAt: new Date(1796157900000).toISOString(),
              endedAt: new Date(1796157990000).toISOString(),
              hasAdapterUsd: false,
              recorded: { usd: 0.18 },
            },
          ]),
          runner: "bb",
          thread: ref,
          provider: "acp-claude",
        },
        work: [
          {
            id: "t-soft",
            startedAt: new Date(1796157900000).toISOString(),
            endedAt: new Date(1796157990000).toISOString(),
            evidence: { readings: { usd: 0.18 } },
          },
        ],
      });
    }
  });

  it("falls back to late native USD when usageCommand omits usd or fails, and suppresses it when usageCommand supplied usd", () => {
    for (const mode of ["omit-usd", "fail", "has-usd"] as const) {
      let showUpdatedAt = 1796160000000;
      let seatHolder: Record<string, string> = { runner: "bb", thread: `thread-f2-${mode}` };
      const mergeHolder = (h?: Readonly<Record<string, string | undefined>>) => {
        if (h === undefined) return;
        for (const [k, v] of Object.entries(h)) {
          if (v !== undefined) seatHolder = { ...seatHolder, [k]: v };
        }
      };
      let logEvents: unknown[] = [
        {
          id: "e1",
          seq: 10,
          type: "turn/started",
          threadId: `thread-f2-${mode}`,
          createdAt: 1796159900000,
          scope: { kind: "turn", turnId: "t1" },
          data: {},
        },
        {
          id: "e2",
          seq: 20,
          type: "turn/completed",
          threadId: `thread-f2-${mode}`,
          createdAt: 1796159990000,
          scope: { kind: "turn", turnId: "t1" },
          data: { status: "completed" },
        },
      ];
      let usageCall = 0;
      const makePowers = (): WorldPowers => ({
        read: fakeRead({
          seats: [
            {
              id: `s-f2-${mode}`,
              role: "chief-of-staff",
              binding: { kind: "all" },
              labels: {},
              phase: "active",
              holder: seatHolder,
              eligibleFor: [],
            },
          ],
        }),
        roots: {},
        network() {
          throw new Error("no network");
        },
        process(req): WorldProcessResult {
          if (req.executable === "usage-adapter") {
            usageCall += 1;
            if (usageCall === 1) {
              if (mode === "fail") return processResult(1, "", "adapter unavailable");
              if (mode === "omit-usd") {
                return processResult(
                  0,
                  JSON.stringify({
                    turns: [{ id: "t1", readings: { "tokens.input": 500 } }],
                  }),
                );
              }
              return processResult(
                0,
                JSON.stringify({
                  turns: [{ id: "t1", readings: { usd: 0.4316, "tokens.input": 500 } }],
                }),
              );
            }
            return processResult(1, "", "adapter unavailable");
          }
          const [group, sub] = req.args ?? [];
          if (group === "thread" && sub === "show") {
            return processResult(
              0,
              JSON.stringify({
                thread: {
                  id: `thread-f2-${mode}`,
                  status: "idle",
                  providerId: "acp-claude",
                  archivedAt: null,
                  deletedAt: null,
                  updatedAt: showUpdatedAt,
                },
              }),
            );
          }
          if (group === "thread" && sub === "log") {
            return processResult(0, JSON.stringify(logEvents));
          }
          return processResult(0, "{}");
        },
      });

      const options = { usageCommand: ["usage-adapter"] as const };
      const pass1 = bbRunner.poll({ ref: `thread-f2-${mode}`, options }, makePowers());
      mergeHolder(pass1.holder);

      showUpdatedAt = 1796160005000;
      logEvents = [
        {
          id: "e3",
          seq: 25,
          type: "thread/contextWindowUsage/updated",
          threadId: `thread-f2-${mode}`,
          createdAt: 1796160004000,
          scope: { kind: "turn", turnId: "t1" },
          data: {
            contextWindowUsage: { usedTokens: 50000, cost: { amount: 0.25, currency: "USD" } },
          },
        },
      ];
      const pass2 = bbRunner.poll({ ref: `thread-f2-${mode}`, options }, makePowers());
      mergeHolder(pass2.holder);

      showUpdatedAt = 1796160100000;
      logEvents = [
        {
          id: "e4",
          seq: 30,
          type: "turn/started",
          threadId: `thread-f2-${mode}`,
          createdAt: 1796160050000,
          scope: { kind: "turn", turnId: "t2" },
          data: {},
        },
        {
          id: "e5",
          seq: 35,
          type: "thread/contextWindowUsage/updated",
          threadId: `thread-f2-${mode}`,
          createdAt: 1796160080000,
          scope: { kind: "turn", turnId: "t2" },
          data: {
            contextWindowUsage: { usedTokens: 70000, cost: { amount: 0.6, currency: "USD" } },
          },
        },
        {
          id: "e6",
          seq: 40,
          type: "turn/completed",
          threadId: `thread-f2-${mode}`,
          createdAt: 1796160095000,
          scope: { kind: "turn", turnId: "t2" },
          data: { status: "completed" },
        },
      ];
      const pass3 = bbRunner.poll({ ref: `thread-f2-${mode}`, options }, makePowers());

      if (mode === "has-usd") {
        expect(JSON.parse(pass1.holder?.["pollRecentTurns"] ?? "[]")).toEqual([
          expect.objectContaining({ id: "t1", hasAdapterUsd: true }),
        ]);
        expect(pass2.work).toBeUndefined();
      } else {
        expect(JSON.parse(pass1.holder?.["pollRecentTurns"] ?? "[]")).toEqual([
          expect.objectContaining({ id: "t1", hasAdapterUsd: false }),
        ]);
        expect(pass2.work).toEqual([
          {
            id: "t1:cost:25",
            startedAt: new Date(1796159900000).toISOString(),
            endedAt: new Date(1796159990000).toISOString(),
            evidence: { readings: { usd: 0.25 } },
          },
        ]);
      }
      expect(pass3.work).toEqual([
        {
          id: "t2",
          startedAt: new Date(1796160050000).toISOString(),
          endedAt: new Date(1796160095000).toISOString(),
          evidence: { readings: { usd: 0.35 } },
        },
      ]);
    }
  });

  it("bounds parseBbCompletedTurns cursor and usage before an unfinished turn/started so the next poll preserves startedAt", () => {
    const t1Start = 1796161000000;
    const t1End = 1796161010000;
    const t2Start = 1796161020000;
    const t2End = 1796161050000;

    const splitResult = parseBbCompletedTurns(
      JSON.stringify([
        {
          id: "e1",
          seq: 10,
          type: "turn/started",
          threadId: "thread-f3",
          createdAt: t1Start,
          scope: { kind: "turn", turnId: "t1" },
          data: {},
        },
        {
          id: "e2",
          seq: 20,
          type: "turn/completed",
          threadId: "thread-f3",
          createdAt: t1End,
          scope: { kind: "turn", turnId: "t1" },
          data: { status: "completed" },
        },
        {
          id: "e3",
          seq: 25,
          type: "turn/started",
          threadId: "thread-f3",
          createdAt: t2Start,
          scope: { kind: "turn", turnId: "t2" },
          data: {},
        },
        {
          id: "e4",
          seq: 26,
          type: "thread/contextWindowUsage/updated",
          threadId: "thread-f3",
          createdAt: 1796161025000,
          scope: { kind: "turn", turnId: "t2" },
          data: {
            contextWindowUsage: { usedTokens: 40000, cost: { amount: 0.4, currency: "USD" } },
          },
        },
      ]),
    );
    expect(splitResult.turns).toEqual([
      {
        id: "t1",
        startedAt: new Date(t1Start).toISOString(),
        endedAt: new Date(t1End).toISOString(),
      },
    ]);
    expect(splitResult.lastSeq).toBe(20);
    expect(splitResult.trailingNativeUsdEvents).toBeUndefined();
    expect(splitResult.streamCumulativeUsd).toBeUndefined();

    const onlyPending = parseBbCompletedTurns(
      JSON.stringify([
        {
          id: "e3",
          seq: 21,
          type: "turn/started",
          threadId: "thread-f3",
          createdAt: t2Start,
          scope: { kind: "turn", turnId: "t2" },
          data: {},
        },
      ]),
      0,
      20,
    );
    expect(onlyPending.turns).toEqual([]);
    expect(onlyPending.lastSeq).toBeUndefined();

    let showUpdatedAt = 1796161011000;
    let seatHolder: Record<string, string> = { runner: "bb", thread: "thread-f3-poll" };
    const mergeHolder = (h?: Readonly<Record<string, string | undefined>>) => {
      if (h === undefined) return;
      for (const [k, v] of Object.entries(h)) {
        if (v !== undefined) seatHolder = { ...seatHolder, [k]: v };
      }
    };
    const allEvents: { seq: number; [k: string]: unknown }[] = [
      {
        id: "e1",
        seq: 10,
        type: "turn/started",
        threadId: "thread-f3-poll",
        createdAt: t1Start,
        scope: { kind: "turn", turnId: "t1" },
        data: {},
      },
      {
        id: "e2",
        seq: 20,
        type: "turn/completed",
        threadId: "thread-f3-poll",
        createdAt: t1End,
        scope: { kind: "turn", turnId: "t1" },
        data: { status: "completed" },
      },
      {
        id: "e3",
        seq: 25,
        type: "turn/started",
        threadId: "thread-f3-poll",
        createdAt: t2Start,
        scope: { kind: "turn", turnId: "t2" },
        data: {},
      },
      {
        id: "e4",
        seq: 26,
        type: "thread/contextWindowUsage/updated",
        threadId: "thread-f3-poll",
        createdAt: 1796161025000,
        scope: { kind: "turn", turnId: "t2" },
        data: {
          contextWindowUsage: { usedTokens: 40000, cost: { amount: 0.4, currency: "USD" } },
        },
      },
    ];
    const logCalls: WorldProcessRequest[] = [];
    const usageStdins: string[] = [];
    const makePowers = (): WorldPowers => ({
      read: fakeRead({
        seats: [
          {
            id: "s-f3",
            role: "chief-of-staff",
            binding: { kind: "all" },
            labels: {},
            phase: "active",
            holder: seatHolder,
            eligibleFor: [],
          },
        ],
      }),
      roots: {},
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        if (req.executable === "usage-f3") {
          usageStdins.push(req.stdin ?? "");
          return processResult(0, JSON.stringify({ turns: [] }));
        }
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "show") {
          return processResult(
            0,
            JSON.stringify({
              thread: {
                id: "thread-f3-poll",
                status: "idle",
                providerId: "acp-claude",
                archivedAt: null,
                deletedAt: null,
                updatedAt: showUpdatedAt,
              },
            }),
          );
        }
        if (group === "thread" && sub === "log") {
          logCalls.push(req);
          const afterRaw = flagArgOf(req.args, "--after-seq");
          const after = afterRaw !== undefined ? Number(afterRaw) : undefined;
          const filtered =
            after !== undefined ? allEvents.filter((ev) => ev.seq > after) : allEvents;
          return processResult(0, JSON.stringify(filtered));
        }
        return processResult(0, "{}");
      },
    });

    const options = { usageCommand: ["usage-f3"] as const };
    const poll1 = bbRunner.poll({ ref: "thread-f3-poll", options }, makePowers());
    mergeHolder(poll1.holder);
    expect(poll1.work).toEqual([
      {
        id: "t1",
        startedAt: new Date(t1Start).toISOString(),
        endedAt: new Date(t1End).toISOString(),
      },
    ]);

    showUpdatedAt = 1796161051000;
    allEvents.push({
      id: "e5",
      seq: 30,
      type: "turn/completed",
      threadId: "thread-f3-poll",
      createdAt: t2End,
      scope: { kind: "turn", turnId: "t2" },
      data: { status: "completed" },
    });
    const poll2 = bbRunner.poll({ ref: "thread-f3-poll", options }, makePowers());
    expect(flagArgOf(logCalls[1]?.args, "--after-seq")).toBe("20");
    expect(poll2.work).toEqual([
      {
        id: "t2",
        startedAt: new Date(t2Start).toISOString(),
        endedAt: new Date(t2End).toISOString(),
        evidence: { readings: { usd: 0.4 } },
      },
    ]);
    expect(JSON.parse(usageStdins[1] ?? "")).toEqual({
      thread: "thread-f3-poll",
      providerId: "acp-claude",
      turns: [
        {
          id: "t2",
          startedAt: new Date(t2Start).toISOString(),
          endedAt: new Date(t2End).toISOString(),
        },
      ],
      contextTurns: [
        {
          id: "t1",
          startedAt: new Date(t1Start).toISOString(),
          endedAt: new Date(t1End).toISOString(),
        },
      ],
    });
  });

  it("matches late scoped native USD events to their originating turn across split polls and preserves unscoped fallback", () => {
    const tAStart = 1796162000000;
    const tAEnd = 1796162010000;
    const tBStart = 1796162020000;
    const tBEnd = 1796162030000;
    const tLateAt = 1796162040000;
    const tOldAt = 1796162050000;
    const tUnscopedAt = 1796162060000;
    const tCStart = 1796162070000;
    const tCEnd = 1796162080000;

    const runScenario = (mode: "b-has-adapter-usd" | "b-no-adapter-usd" | "a-has-adapter-usd") => {
      const threadId = `thread-f4-${mode}`;
      let showUpdatedAt = 1796162011000;
      let seatHolder: Record<string, string> = { runner: "bb", thread: threadId };
      const mergeHolder = (h?: Readonly<Record<string, string | undefined>>) => {
        if (h === undefined) return;
        for (const [k, v] of Object.entries(h)) {
          if (v !== undefined) seatHolder = { ...seatHolder, [k]: v };
        }
      };
      const allEvents: { seq: number; [k: string]: unknown }[] = [
        {
          id: "e1",
          seq: 10,
          type: "turn/started",
          threadId,
          createdAt: tAStart,
          scope: { kind: "turn", turnId: "A" },
          data: {},
        },
        {
          id: "e2",
          seq: 20,
          type: "turn/completed",
          threadId,
          createdAt: tAEnd,
          scope: { kind: "turn", turnId: "A" },
          data: { status: "completed" },
        },
      ];
      const makePowers = (): WorldPowers => ({
        read: fakeRead({
          seats: [
            {
              id: `s-f4-${mode}`,
              role: "chief-of-staff",
              binding: { kind: "all" },
              labels: {},
              phase: "active",
              holder: seatHolder,
              eligibleFor: [],
            },
          ],
        }),
        roots: {},
        network() {
          throw new Error("no network");
        },
        process(req): WorldProcessResult {
          if (req.executable === "usage-f4") {
            const parsed: unknown = JSON.parse(req.stdin ?? "{}");
            const rawTurns =
              typeof parsed === "object" &&
              parsed !== null &&
              "turns" in parsed &&
              Array.isArray(parsed.turns)
                ? parsed.turns
                : [];
            const ids = new Set(
              rawTurns.flatMap((t: unknown) =>
                typeof t === "object" && t !== null && "id" in t && typeof t.id === "string"
                  ? [t.id]
                  : [],
              ),
            );
            if (ids.has("A")) {
              return mode === "a-has-adapter-usd"
                ? processResult(0, JSON.stringify({ turns: [{ id: "A", readings: { usd: 0.3 } }] }))
                : processResult(
                    0,
                    JSON.stringify({ turns: [{ id: "A", readings: { "tokens.input": 100 } }] }),
                  );
            }
            if (ids.has("B")) {
              return mode === "b-has-adapter-usd"
                ? processResult(0, JSON.stringify({ turns: [{ id: "B", readings: { usd: 0.5 } }] }))
                : processResult(1, "", "adapter failed for B");
            }
            return processResult(0, JSON.stringify({ turns: [] }));
          }
          const [group, sub] = req.args ?? [];
          if (group === "thread" && sub === "show") {
            return processResult(
              0,
              JSON.stringify({
                thread: {
                  id: threadId,
                  status: "idle",
                  providerId: "acp-claude",
                  archivedAt: null,
                  deletedAt: null,
                  updatedAt: showUpdatedAt,
                },
              }),
            );
          }
          if (group === "thread" && sub === "log") {
            const afterRaw = flagArgOf(req.args, "--after-seq");
            const after = afterRaw !== undefined ? Number(afterRaw) : undefined;
            const filtered =
              after !== undefined ? allEvents.filter((ev) => ev.seq > after) : allEvents;
            return processResult(0, JSON.stringify(filtered));
          }
          return processResult(0, "{}");
        },
      });

      const options = { usageCommand: ["usage-f4"] as const };

      const pass1 = bbRunner.poll({ ref: threadId, options }, makePowers());
      mergeHolder(pass1.holder);

      showUpdatedAt = 1796162031000;
      allEvents.push(
        {
          id: "e3",
          seq: 30,
          type: "turn/started",
          threadId,
          createdAt: tBStart,
          scope: { kind: "turn", turnId: "B" },
          data: {},
        },
        {
          id: "e4",
          seq: 40,
          type: "turn/completed",
          threadId,
          createdAt: tBEnd,
          scope: { kind: "turn", turnId: "B" },
          data: { status: "completed" },
        },
      );
      const pass2 = bbRunner.poll({ ref: threadId, options }, makePowers());
      mergeHolder(pass2.holder);

      showUpdatedAt = 1796162041000;
      allEvents.push({
        id: "e5",
        seq: 45,
        type: "thread/contextWindowUsage/updated",
        threadId,
        createdAt: tLateAt,
        scope: { kind: "turn", turnId: "A" },
        data: {
          contextWindowUsage: { usedTokens: 50000, cost: { amount: 0.25, currency: "USD" } },
        },
      });
      const pass3 = bbRunner.poll({ ref: threadId, options }, makePowers());
      mergeHolder(pass3.holder);

      return {
        pass1,
        pass2,
        pass3,
        allEvents,
        makePowers,
        options,
        threadId,
        mergeHolder,
        setUpdatedAt: (n: number) => {
          showUpdatedAt = n;
        },
      };
    };

    const withBAdapter = runScenario("b-has-adapter-usd");
    expect(withBAdapter.pass3.work).toEqual([
      {
        id: "A:cost:45",
        startedAt: new Date(tAStart).toISOString(),
        endedAt: new Date(tAEnd).toISOString(),
        evidence: { readings: { usd: 0.25 } },
      },
    ]);

    withBAdapter.setUpdatedAt(1796162051000);
    withBAdapter.allEvents.push({
      id: "e6",
      seq: 50,
      type: "thread/contextWindowUsage/updated",
      threadId: withBAdapter.threadId,
      createdAt: tOldAt,
      scope: { kind: "turn", turnId: "turn-evicted" },
      data: {
        contextWindowUsage: { usedTokens: 60000, cost: { amount: 0.35, currency: "USD" } },
      },
    });
    const pass4 = bbRunner.poll(
      { ref: withBAdapter.threadId, options: withBAdapter.options },
      withBAdapter.makePowers(),
    );
    withBAdapter.mergeHolder(pass4.holder);
    expect(pass4.work).toBeUndefined();
    expect(pass4.holder?.["pollLastUsd"]).toBe("0.35");

    const withoutBAdapter = runScenario("b-no-adapter-usd");
    expect(withoutBAdapter.pass3.work).toEqual([
      {
        id: "A:cost:45",
        startedAt: new Date(tAStart).toISOString(),
        endedAt: new Date(tAEnd).toISOString(),
        evidence: { readings: { usd: 0.25 } },
      },
    ]);
    withoutBAdapter.setUpdatedAt(1796162061000);
    withoutBAdapter.allEvents.push({
      id: "e7",
      seq: 55,
      type: "thread/contextWindowUsage/updated",
      threadId: withoutBAdapter.threadId,
      createdAt: tUnscopedAt,
      scope: { kind: "thread" },
      data: {
        contextWindowUsage: { usedTokens: 65000, cost: { amount: 0.4, currency: "USD" } },
      },
    });
    const passUnscoped = bbRunner.poll(
      { ref: withoutBAdapter.threadId, options: withoutBAdapter.options },
      withoutBAdapter.makePowers(),
    );
    expect(passUnscoped.work).toEqual([
      {
        id: "B:cost:55",
        startedAt: new Date(tBStart).toISOString(),
        endedAt: new Date(tBEnd).toISOString(),
        evidence: { readings: { usd: 0.15 } },
      },
    ]);

    const withAAdapter = runScenario("a-has-adapter-usd");
    expect(withAAdapter.pass3.work).toBeUndefined();
    withAAdapter.setUpdatedAt(1796162081000);
    withAAdapter.allEvents.push(
      {
        id: "e8",
        seq: 60,
        type: "turn/started",
        threadId: withAAdapter.threadId,
        createdAt: tCStart,
        scope: { kind: "turn", turnId: "C" },
        data: {},
      },
      {
        id: "e9",
        seq: 65,
        type: "thread/contextWindowUsage/updated",
        threadId: withAAdapter.threadId,
        createdAt: 1796162075000,
        scope: { kind: "turn", turnId: "C" },
        data: {
          contextWindowUsage: { usedTokens: 70000, cost: { amount: 0.6, currency: "USD" } },
        },
      },
      {
        id: "e10",
        seq: 70,
        type: "turn/completed",
        threadId: withAAdapter.threadId,
        createdAt: tCEnd,
        scope: { kind: "turn", turnId: "C" },
        data: { status: "completed" },
      },
    );
    const passAfterSkipped = bbRunner.poll(
      { ref: withAAdapter.threadId, options: withAAdapter.options },
      withAAdapter.makePowers(),
    );
    expect(passAfterSkipped.work).toEqual([
      {
        id: "C",
        startedAt: new Date(tCStart).toISOString(),
        endedAt: new Date(tCEnd).toISOString(),
        evidence: { readings: { usd: 0.35 } },
      },
    ]);
  });

  it("attributes trailing native USD across >32-turn batches before truncating persisted history and guards evicted turns when usageCommand is configured", () => {
    const baseMs = 1796163000000;
    const makeBatchEvents = (threadId: string, count: number) => {
      const events: { seq: number; [k: string]: unknown }[] = [];
      let seq = 1;
      for (let i = 1; i <= count; i++) {
        const startedAt = baseMs + i * 10_000;
        const endedAt = startedAt + 5_000;
        events.push(
          {
            id: `s-${i}`,
            seq: seq++,
            type: "turn/started",
            threadId,
            createdAt: startedAt,
            scope: { kind: "turn", turnId: `turn-${i}` },
            data: {},
          },
          {
            id: `c-${i}`,
            seq: seq++,
            type: "turn/completed",
            threadId,
            createdAt: endedAt,
            scope: { kind: "turn", turnId: `turn-${i}` },
            data: { status: "completed" },
          },
        );
      }
      return { events, nextSeq: seq };
    };

    const batchThreadId = "thread-f5-batch-33";
    const batch = makeBatchEvents(batchThreadId, 33);
    const lateTurn1At = baseMs + 16_000;
    const lateTurn1Seq = batch.nextSeq;
    batch.events.push({
      id: "late-turn-1",
      seq: lateTurn1Seq,
      type: "thread/contextWindowUsage/updated",
      threadId: batchThreadId,
      createdAt: lateTurn1At,
      scope: { kind: "turn", turnId: "turn-1" },
      data: {
        contextWindowUsage: { usedTokens: 50000, cost: { amount: 0.25, currency: "USD" } },
      },
    });

    const batchPowers: WorldPowers = {
      read: fakeRead({
        seats: [
          {
            id: "s-f5-batch",
            role: "chief-of-staff",
            binding: { kind: "all" },
            labels: {},
            phase: "active",
            holder: { runner: "bb", thread: batchThreadId },
            eligibleFor: [],
          },
        ],
      }),
      roots: {},
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        if (req.executable === "usage-f5") {
          return processResult(
            0,
            JSON.stringify({
              turns: [{ id: "turn-1", readings: { usd: 0.5 } }],
            }),
          );
        }
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "show") {
          return processResult(
            0,
            JSON.stringify({
              thread: {
                id: batchThreadId,
                status: "idle",
                providerId: "acp-claude",
                archivedAt: null,
                deletedAt: null,
                updatedAt: baseMs + 400_000,
              },
            }),
          );
        }
        if (group === "thread" && sub === "log") {
          return processResult(0, JSON.stringify(batch.events));
        }
        return processResult(0, "{}");
      },
    };

    const batchPoll = bbRunner.poll(
      { ref: batchThreadId, options: { usageCommand: ["usage-f5"] } },
      batchPowers,
    );
    expect(batchPoll.work).toHaveLength(33);
    expect(batchPoll.work?.filter((w) => w.id.startsWith("turn-1:cost:"))).toEqual([]);
    const turn1Usd = (batchPoll.work ?? [])
      .filter((w) => w.id === "turn-1" || w.id.startsWith("turn-1:cost:"))
      .reduce((sum, w) => sum + (w.evidence?.readings?.["usd"] ?? 0), 0);
    expect(turn1Usd).toBe(0.5);
    expect(batchPoll.holder?.["pollLastUsd"]).toBe("0.25");
    const persistedTurns: unknown = JSON.parse(batchPoll.holder?.["pollRecentTurns"] ?? "[]");
    expect(Array.isArray(persistedTurns)).toBe(true);
    expect(persistedTurns).toHaveLength(32);
    expect(persistedTurns).not.toContainEqual(expect.objectContaining({ id: "turn-1" }));
    expect(persistedTurns).toContainEqual(expect.objectContaining({ id: "turn-2" }));
    expect(persistedTurns).toContainEqual(expect.objectContaining({ id: "turn-33" }));

    for (const withUsageCommand of [true, false] as const) {
      const threadId = withUsageCommand ? "thread-f5-evicted-cmd" : "thread-f5-evicted-nocmd";
      const seeded = makeBatchEvents(threadId, 33);
      let showUpdatedAt = baseMs + 500_000;
      let seatHolder: Record<string, string> = { runner: "bb", thread: threadId };
      const mergeHolder = (h?: Readonly<Record<string, string | undefined>>) => {
        if (h === undefined) return;
        for (const [k, v] of Object.entries(h)) {
          if (v !== undefined) seatHolder = { ...seatHolder, [k]: v };
        }
      };
      const makePowers = (): WorldPowers => ({
        read: fakeRead({
          seats: [
            {
              id: `s-${threadId}`,
              role: "chief-of-staff",
              binding: { kind: "all" },
              labels: {},
              phase: "active",
              holder: seatHolder,
              eligibleFor: [],
            },
          ],
        }),
        roots: {},
        network() {
          throw new Error("no network");
        },
        process(req): WorldProcessResult {
          if (req.executable === "usage-f5") {
            return processResult(
              0,
              JSON.stringify({
                turns: [{ id: "turn-1", readings: { usd: 0.5 } }],
              }),
            );
          }
          const [group, sub] = req.args ?? [];
          if (group === "thread" && sub === "show") {
            return processResult(
              0,
              JSON.stringify({
                thread: {
                  id: threadId,
                  status: "idle",
                  providerId: "acp-claude",
                  archivedAt: null,
                  deletedAt: null,
                  updatedAt: showUpdatedAt,
                },
              }),
            );
          }
          if (group === "thread" && sub === "log") {
            const afterRaw = flagArgOf(req.args, "--after-seq");
            const after = afterRaw !== undefined ? Number(afterRaw) : undefined;
            const filtered =
              after !== undefined ? seeded.events.filter((ev) => ev.seq > after) : seeded.events;
            return processResult(0, JSON.stringify(filtered));
          }
          return processResult(0, "{}");
        },
      });

      const options = withUsageCommand ? { usageCommand: ["usage-f5"] as const } : {};
      const pass1 = bbRunner.poll({ ref: threadId, options }, makePowers());
      mergeHolder(pass1.holder);

      const evictedLateAt = baseMs + 600_000;
      const evictedLateSeq = seeded.nextSeq;
      showUpdatedAt = evictedLateAt + 1_000;
      seeded.events.push({
        id: "late-evicted-turn-1",
        seq: evictedLateSeq,
        type: "thread/contextWindowUsage/updated",
        threadId,
        createdAt: evictedLateAt,
        scope: { kind: "turn", turnId: "turn-1" },
        data: {
          contextWindowUsage: { usedTokens: 60000, cost: { amount: 0.25, currency: "USD" } },
        },
      });
      const pass2 = bbRunner.poll({ ref: threadId, options }, makePowers());
      mergeHolder(pass2.holder);

      if (withUsageCommand) {
        expect(pass2.work).toBeUndefined();
        expect(pass2.holder?.["pollLastUsd"]).toBe("0.25");
      } else {
        expect(pass2.work).toEqual([
          {
            id: `turn-1:cost:${evictedLateSeq}`,
            startedAt: new Date(evictedLateAt).toISOString(),
            endedAt: new Date(evictedLateAt).toISOString(),
            evidence: { readings: { usd: 0.25 } },
          },
        ]);
      }
    }
  });

  it("emits sorted repeatable --option flags for providerOptions, validates keys/values, and forwards them on wake", () => {
    const withOptions = bbSpawnArgs({
      title: "telar acme s-1 · lead",
      project: "p1",
      environment: "/state/roots/workspaces/s-1/app",
      provider: "claude-acp",
      providerOptions: {
        zeta: "1",
        mode: "bypassPermissions",
        alpha: "two=three",
      },
    });
    expect(withOptions).toEqual([
      "thread",
      "spawn",
      "--json",
      "--title",
      "telar acme s-1 · lead",
      "--parent-notifications",
      "off",
      "--project",
      "p1",
      "--environment",
      "/state/roots/workspaces/s-1/app",
      "--provider",
      "claude-acp",
      "--option",
      "alpha=two=three",
      "--option",
      "mode=bypassPermissions",
      "--option",
      "zeta=1",
      "--prompt-file",
      "-",
    ]);

    expect(
      bbSpawnArgs({
        title: "telar acme s-1 · lead",
        environment: "/state/roots/home",
      }),
    ).not.toContain("--option");
    expect(
      bbSpawnArgs({
        title: "telar acme s-1 · lead",
        environment: "/state/roots/home",
        providerOptions: {},
      }),
    ).not.toContain("--option");

    expect(
      bbRunner.admitOptions({ providerOptions: { mode: "bypassPermissions", sandbox: "off" } }),
    ).toEqual({
      ok: true,
      value: { providerOptions: { mode: "bypassPermissions", sandbox: "off" } },
    });
    expect(bbRunner.admitOptions({ providerOptions: { "": "bypassPermissions" } })).toMatchObject({
      ok: false,
    });
    expect(bbRunner.admitOptions({ providerOptions: { mode: "" } })).toMatchObject({
      ok: false,
    });
    expect(bbRunner.admitOptions({ providerOptions: { "a=b": "1" } })).toMatchObject({
      ok: false,
    });
    expect(bbRunner.admitOptions({ providerOptions: { "a b": "1" } })).toMatchObject({
      ok: false,
    });
    expect(bbRunner.admitOptions({ providerOptions: { "x\0y": "1" } })).toMatchObject({
      ok: false,
    });
    expect(bbRunner.admitOptions({ providerOptions: { mode: "x\0y" } })).toMatchObject({
      ok: false,
    });

    const box = createWorkspaceBox();
    try {
      const report = bbRunner.wake(
        {
          seat: {
            installation: "acme",
            seat: "s-opt",
            role: "chief-of-staff",
            binding: { kind: "all" },
          },
          prompt: "hello",
          options: {
            project: "p1",
            provider: "claude-acp",
            providerOptions: { z: "last", mode: "bypassPermissions" },
          },
        },
        box.powers(),
      );
      expect(report.state).toBe("working");
      const spawnCall = box.bbCalls.find(
        (call) => call.args?.[0] === "thread" && call.args?.[1] === "spawn",
      );
      expect(spawnCall?.args).toEqual([
        "thread",
        "spawn",
        "--json",
        "--title",
        "acme · chief-of-staff",
        "--parent-notifications",
        "off",
        "--project",
        "p1",
        "--environment",
        box.roots.home,
        "--section",
        "sec-auto-1",
        "--provider",
        "claude-acp",
        "--option",
        "mode=bypassPermissions",
        "--option",
        "z=last",
        "--prompt-file",
        "-",
      ]);
    } finally {
      box.cleanup();
    }
  });

  it("extracts providerThreadId and model in parseBbShow from top-level and runtime fallback", () => {
    const topLevel = parseBbShow(
      JSON.stringify({
        thread: {
          id: "thread-top",
          status: "idle",
          providerId: "acp-claude",
          providerThreadId: "sess-abc-123",
          model: "claude-sonnet-4-5",
          archivedAt: null,
          deletedAt: null,
          updatedAt: 1796200000000,
        },
      }),
      "fallback",
    );
    expect(topLevel).toEqual({
      id: "thread-top",
      state: "idle",
      providerId: "acp-claude",
      providerThreadId: "sess-abc-123",
      model: "claude-sonnet-4-5",
      updatedAt: 1796200000000,
    });

    const fromRuntime = parseBbShow(
      JSON.stringify({
        thread: {
          id: "thread-rt",
          status: "idle",
          providerId: "acp-codex",
          archivedAt: 1796200001000,
          deletedAt: null,
          updatedAt: 1796200001000,
          runtime: {
            providerThreadId: "019a-codex-thread",
            model: "gpt-5.3-codex",
          },
        },
      }),
      "fallback",
    );
    expect(fromRuntime).toEqual({
      id: "thread-rt",
      state: "ended",
      providerId: "acp-codex",
      providerThreadId: "019a-codex-thread",
      model: "gpt-5.3-codex",
      updatedAt: 1796200001000,
    });
  });

  it("parses native bb per-turn usage from turn/usage and turn/completed, short-circuits usageCommand, and forwards providerThreadId on incomplete turns", () => {
    const t1Start = 1796210000000;
    const t1End = 1796210010000;
    const t2Start = 1796210020000;
    const t2End = 1796210035000;

    const nativeLog = JSON.stringify({
      events: [
        {
          seq: 1,
          type: "turn/started",
          createdAt: t1Start,
          scope: { turnId: "t-native" },
          data: {},
        },
        {
          seq: 2,
          type: "thread/contextWindowUsage/updated",
          createdAt: t1Start + 5000,
          scope: { turnId: "t-native" },
          data: { contextWindowUsage: { cost: { amount: 0.12, currency: "USD" } } },
        },
        {
          seq: 3,
          type: "turn/usage",
          createdAt: t1End - 1000,
          scope: { turnId: "t-native" },
          data: {
            model: "claude-sonnet-4-5",
            account: "team-acct",
            runtime: "bb-native",
            usage: {
              input_tokens: 1000,
              output_tokens: 500,
              cache_read_input_tokens: 4000,
              cache_creation_input_tokens: 200,
              costUsd: 0.18,
            },
          },
        },
        {
          seq: 4,
          type: "turn/completed",
          createdAt: t1End,
          scope: { turnId: "t-native" },
          data: {
            status: "completed",
            readings: { usd: 0.19 },
          },
        },
      ],
    });

    const parsedNative = parseBbCompletedTurns(nativeLog, 0);
    expect(parsedNative.turns).toEqual([
      {
        id: "t-native",
        startedAt: new Date(t1Start).toISOString(),
        endedAt: new Date(t1End).toISOString(),
        nativeReadings: {
          usd: 0.19,
          "tokens.input": 1000,
          "tokens.output": 500,
          "tokens.cacheRead": 4000,
          "tokens.cacheWrite": 200,
        },
        nativeHolder: {
          model: "claude-sonnet-4-5",
          account: "team-acct",
          runtime: "bb-native",
        },
      },
    ]);
    expect(parsedNative.lastCumulativeUsd).toBe(0.12);
    expect(parsedNative.streamCumulativeUsd).toBe(0.12);

    // 1. All turns complete natively -> usageCommand is NOT invoked at all
    const usageCallsAllNative: WorldProcessRequest[] = [];
    const powersAllNative: WorldPowers = {
      read: fakeRead(),
      roots: {},
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        if (req.executable === "guild-bb-usage") {
          usageCallsAllNative.push(req);
          return processResult(0, "{}");
        }
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "show") {
          return processResult(
            0,
            JSON.stringify({
              thread: {
                id: "thread-native-only",
                status: "idle",
                providerId: "acp-claude",
                providerThreadId: "sess-native-1",
                model: "claude-show-fallback",
                archivedAt: null,
                deletedAt: null,
                updatedAt: t1End,
              },
            }),
          );
        }
        if (group === "thread" && sub === "log") {
          return processResult(0, nativeLog);
        }
        return processResult(0, "{}");
      },
    };

    const nativeReport = bbRunner.poll(
      { ref: "thread-native-only", options: { usageCommand: ["guild-bb-usage"] } },
      powersAllNative,
    );
    expect(usageCallsAllNative).toHaveLength(0);
    expect(nativeReport.holder).toMatchObject({
      provider: "acp-claude",
      model: "claude-sonnet-4-5",
      account: "team-acct",
      runtime: "bb-native",
    });
    expect(nativeReport.work).toEqual([
      {
        id: "t-native",
        startedAt: new Date(t1Start).toISOString(),
        endedAt: new Date(t1End).toISOString(),
        evidence: {
          readings: {
            usd: 0.19,
            "tokens.input": 1000,
            "tokens.output": 500,
            "tokens.cacheRead": 4000,
            "tokens.cacheWrite": 200,
          },
        },
      },
    ]);

    // 2. Mixed batch: t-native is complete natively, t-fallback lacks native readings -> only t-fallback sent to usageCommand with providerId + providerThreadId
    const mixedLog = JSON.stringify({
      events: [
        {
          seq: 1,
          type: "turn/started",
          createdAt: t1Start,
          scope: { turnId: "t-native" },
          data: {},
        },
        {
          seq: 2,
          type: "turn/completed",
          createdAt: t1End,
          scope: { turnId: "t-native" },
          data: {
            cost: { amount: 0.15, currency: "USD" },
            usage: { inputTokens: 2000, outputTokens: 400 },
          },
        },
        {
          seq: 3,
          type: "turn/started",
          createdAt: t2Start,
          scope: { turnId: "t-fallback" },
          data: {},
        },
        {
          seq: 4,
          type: "turn/completed",
          createdAt: t2End,
          scope: { turnId: "t-fallback" },
          data: { status: "completed" },
        },
      ],
    });

    const mixedUsageCalls: WorldProcessRequest[] = [];
    const powersMixed: WorldPowers = {
      read: fakeRead(),
      roots: {},
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        if (req.executable === "guild-bb-usage") {
          mixedUsageCalls.push(req);
          return processResult(
            0,
            JSON.stringify({
              holder: { model: "gpt-5.3-codex", runtime: "codex" },
              turns: [
                {
                  id: "t-fallback",
                  readings: { usd: 0.08, "tokens.input": 8000, "tokens.output": 1000 },
                },
              ],
            }),
          );
        }
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "show") {
          return processResult(
            0,
            JSON.stringify({
              thread: {
                id: "thread-mixed",
                status: "idle",
                providerId: "acp-codex",
                providerThreadId: "019a-codex-mixed",
                archivedAt: null,
                deletedAt: null,
                updatedAt: t2End,
              },
            }),
          );
        }
        if (group === "thread" && sub === "log") {
          return processResult(0, mixedLog);
        }
        return processResult(0, "{}");
      },
    };

    const mixedReport = bbRunner.poll(
      { ref: "thread-mixed", options: { usageCommand: ["guild-bb-usage"] } },
      powersMixed,
    );
    expect(mixedUsageCalls).toHaveLength(1);
    expect(JSON.parse(mixedUsageCalls[0]?.stdin ?? "")).toEqual({
      thread: "thread-mixed",
      providerId: "acp-codex",
      providerThreadId: "019a-codex-mixed",
      turns: [
        {
          id: "t-fallback",
          startedAt: new Date(t2Start).toISOString(),
          endedAt: new Date(t2End).toISOString(),
        },
      ],
      contextTurns: [
        {
          id: "t-native",
          startedAt: new Date(t1Start).toISOString(),
          endedAt: new Date(t1End).toISOString(),
        },
      ],
    });
    expect(mixedReport.work).toEqual([
      {
        id: "t-native",
        startedAt: new Date(t1Start).toISOString(),
        endedAt: new Date(t1End).toISOString(),
        evidence: {
          readings: { usd: 0.15, "tokens.input": 2000, "tokens.output": 400 },
        },
      },
      {
        id: "t-fallback",
        startedAt: new Date(t2Start).toISOString(),
        endedAt: new Date(t2End).toISOString(),
        evidence: {
          readings: { usd: 0.08, "tokens.input": 8000, "tokens.output": 1000 },
        },
      },
    ]);
    expect(mixedReport.holder).toMatchObject({
      provider: "acp-codex",
      model: "gpt-5.3-codex",
      runtime: "codex",
    });
  });

  it("joins same-poll turn/usage arriving after turn/completed, handles next-poll late turn/usage idempotently, and requires usd + input + output before short-circuiting usageCommand", () => {
    const t1Start = 1796220000000;
    const t1End = 1796220010000;

    // 1. Same-poll ordering: started(1), completed(2), usage(3)
    const samePollLog = JSON.stringify({
      events: [
        {
          seq: 1,
          type: "turn/started",
          createdAt: t1Start,
          scope: { turnId: "t-after" },
          data: {},
        },
        {
          seq: 2,
          type: "turn/completed",
          createdAt: t1End,
          scope: { turnId: "t-after" },
          data: { status: "completed" },
        },
        {
          seq: 3,
          type: "turn/usage",
          createdAt: t1End + 500,
          scope: { turnId: "t-after" },
          data: {
            model: "claude-sonnet-4-5",
            runtime: "bb-native",
            usage: { inputTokens: 1500, outputTokens: 350, costUsd: 0.09 },
          },
        },
      ],
    });
    const samePollParsed = parseBbCompletedTurns(samePollLog, 0);
    expect(samePollParsed.lastSeq).toBe(3);
    expect(samePollParsed.turns).toEqual([
      {
        id: "t-after",
        startedAt: new Date(t1Start).toISOString(),
        endedAt: new Date(t1End).toISOString(),
        nativeReadings: { usd: 0.09, "tokens.input": 1500, "tokens.output": 350 },
        nativeHolder: { model: "claude-sonnet-4-5", runtime: "bb-native" },
      },
    ]);

    // 2. Next-poll ordering: Poll 1 sees started(1), completed(2); Poll 2 sees turn/usage(3); Poll 3 sees duplicate contextWindowUsage(4)
    const storedHolder: Record<string, string> = { runner: "bb", thread: "thread-late-usage" };
    const mergeStoredHolder = (
      h: Readonly<Record<string, string | undefined>> | undefined,
    ): void => {
      if (h === undefined) return;
      for (const [k, v] of Object.entries(h)) {
        if (v !== undefined) storedHolder[k] = v;
      }
    };
    let pollStep = 1;
    const makeLatePowers = (): WorldPowers => ({
      read: fakeRead({
        seats: [
          {
            id: "s-late",
            role: "builder",
            phase: "active",
            binding: { kind: "case", case: "c-1" },
            eligibleFor: ["c-1"],
            labels: {},
            holder: { ...storedHolder },
          },
        ],
      }),
      roots: {},
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "show") {
          return processResult(
            0,
            JSON.stringify({
              thread: {
                id: "thread-late-usage",
                status: "idle",
                providerId: "acp-claude",
                archivedAt: null,
                deletedAt: null,
                updatedAt: t1End + pollStep * 1000,
              },
            }),
          );
        }
        if (group === "thread" && sub === "log") {
          if (pollStep === 1) {
            return processResult(
              0,
              JSON.stringify({
                events: [
                  {
                    seq: 1,
                    type: "turn/started",
                    createdAt: t1Start,
                    scope: { turnId: "t-late" },
                    data: {},
                  },
                  {
                    seq: 2,
                    type: "turn/completed",
                    createdAt: t1End,
                    scope: { turnId: "t-late" },
                    data: { status: "completed" },
                  },
                ],
              }),
            );
          }
          if (pollStep === 2) {
            return processResult(
              0,
              JSON.stringify({
                events: [
                  {
                    seq: 3,
                    type: "turn/usage",
                    createdAt: t1End + 1000,
                    scope: { turnId: "t-late" },
                    data: {
                      model: "claude-sonnet-4-5",
                      runtime: "bb-native",
                      usage: { inputTokens: 2000, outputTokens: 500, costUsd: 0.14 },
                    },
                  },
                ],
              }),
            );
          }
          return processResult(
            0,
            JSON.stringify({
              events: [
                {
                  seq: 4,
                  type: "thread/contextWindowUsage/updated",
                  createdAt: t1End + 2000,
                  scope: { turnId: "t-late" },
                  data: { contextWindowUsage: { cost: { amount: 0.14, currency: "USD" } } },
                },
                {
                  seq: 5,
                  type: "turn/usage",
                  createdAt: t1End + 2100,
                  scope: { turnId: "t-late" },
                  data: { usage: { inputTokens: 2000, outputTokens: 500, costUsd: 0.14 } },
                },
              ],
            }),
          );
        }
        return processResult(0, "{}");
      },
    });

    const p1 = bbRunner.poll({ ref: "thread-late-usage", options: {} }, makeLatePowers());
    mergeStoredHolder(p1.holder);
    expect(p1.work).toEqual([
      {
        id: "t-late",
        startedAt: new Date(t1Start).toISOString(),
        endedAt: new Date(t1End).toISOString(),
      },
    ]);

    pollStep = 2;
    const p2 = bbRunner.poll({ ref: "thread-late-usage", options: {} }, makeLatePowers());
    mergeStoredHolder(p2.holder);
    expect(p2.work).toEqual([
      {
        id: "t-late:cost:3",
        startedAt: new Date(t1Start).toISOString(),
        endedAt: new Date(t1End).toISOString(),
        evidence: { readings: { usd: 0.14, "tokens.input": 2000, "tokens.output": 500 } },
      },
    ]);
    expect(p2.holder).toMatchObject({ model: "claude-sonnet-4-5", runtime: "bb-native" });

    // Poll 3: duplicate contextWindowUsage and duplicate turn/usage are suppressed idempotently
    pollStep = 3;
    const p3 = bbRunner.poll({ ref: "thread-late-usage", options: {} }, makeLatePowers());
    expect(p3.work).toBeUndefined();

    // 3. Partial native readings (usd + input, missing output) must NOT short-circuit usageCommand
    const partialUsageCalls: WorldProcessRequest[] = [];
    const partialPowers: WorldPowers = {
      read: fakeRead(),
      roots: {},
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        if (req.executable === "guild-bb-usage") {
          partialUsageCalls.push(req);
          return processResult(
            0,
            JSON.stringify({
              turns: [
                {
                  id: "t-partial",
                  readings: { usd: 0.2, "tokens.input": 999, "tokens.output": 420 },
                },
              ],
            }),
          );
        }
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "show") {
          return processResult(
            0,
            JSON.stringify({
              thread: {
                id: "thread-partial",
                status: "idle",
                providerId: "acp-gpt6",
                providerThreadId: "codex-partial-1",
                archivedAt: null,
                deletedAt: null,
                updatedAt: t1End,
              },
            }),
          );
        }
        if (group === "thread" && sub === "log") {
          return processResult(
            0,
            JSON.stringify({
              events: [
                {
                  seq: 1,
                  type: "turn/started",
                  createdAt: t1Start,
                  scope: { turnId: "t-partial" },
                  data: {},
                },
                {
                  seq: 2,
                  type: "turn/completed",
                  createdAt: t1End,
                  scope: { turnId: "t-partial" },
                  data: { usage: { inputTokens: 1000, costUsd: 0.12 } },
                },
              ],
            }),
          );
        }
        return processResult(0, "{}");
      },
    };

    const partialReport = bbRunner.poll(
      { ref: "thread-partial", options: { usageCommand: ["guild-bb-usage"] } },
      partialPowers,
    );
    expect(partialUsageCalls).toHaveLength(1);
    expect(partialReport.work).toEqual([
      {
        id: "t-partial",
        startedAt: new Date(t1Start).toISOString(),
        endedAt: new Date(t1End).toISOString(),
        evidence: {
          readings: {
            usd: 0.12,
            "tokens.input": 1000,
            "tokens.output": 420,
          },
        },
      },
    ]);
  });

  it("reconciles next-poll late turn/usage per measure without doubling cumulative USD or dropping missing tokens", () => {
    const tStart = 1796230000000;
    const tEnd = 1796230010000;

    // Case A: Poll 1 records $0.10 via cumulative contextWindowUsage; Poll 2 gets explicit $0.10 (no extra USD); Poll 3 gets explicit $0.15 + tokens (only +$0.05 + tokens)
    const holderA: Record<string, string> = { runner: "bb", thread: "thread-reconcile-a" };
    const mergeA = (h: Readonly<Record<string, string | undefined>> | undefined): void => {
      if (h === undefined) return;
      for (const [k, v] of Object.entries(h)) {
        if (v !== undefined) holderA[k] = v;
      }
    };
    let stepA = 1;
    const powersA = (): WorldPowers => ({
      read: fakeRead({
        seats: [
          {
            id: "s-ra",
            role: "builder",
            phase: "active",
            binding: { kind: "case", case: "c-1" },
            eligibleFor: ["c-1"],
            labels: {},
            holder: { ...holderA },
          },
        ],
      }),
      roots: {},
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "show") {
          return processResult(
            0,
            JSON.stringify({
              thread: {
                id: "thread-reconcile-a",
                status: "idle",
                providerId: "acp-claude",
                archivedAt: null,
                deletedAt: null,
                updatedAt: tEnd + stepA * 1000,
              },
            }),
          );
        }
        if (group === "thread" && sub === "log") {
          if (stepA === 1) {
            return processResult(
              0,
              JSON.stringify({
                events: [
                  {
                    seq: 1,
                    type: "turn/started",
                    createdAt: tStart,
                    scope: { turnId: "t-a" },
                    data: {},
                  },
                  {
                    seq: 2,
                    type: "thread/contextWindowUsage/updated",
                    createdAt: tStart + 5000,
                    scope: { turnId: "t-a" },
                    data: { contextWindowUsage: { cost: { amount: 0.1, currency: "USD" } } },
                  },
                  {
                    seq: 3,
                    type: "turn/completed",
                    createdAt: tEnd,
                    scope: { turnId: "t-a" },
                    data: { status: "completed" },
                  },
                ],
              }),
            );
          }
          if (stepA === 2) {
            return processResult(
              0,
              JSON.stringify({
                events: [
                  {
                    seq: 4,
                    type: "turn/usage",
                    createdAt: tEnd + 1000,
                    scope: { turnId: "t-a" },
                    data: { usage: { costUsd: 0.1 } },
                  },
                ],
              }),
            );
          }
          return processResult(
            0,
            JSON.stringify({
              events: [
                {
                  seq: 5,
                  type: "turn/usage",
                  createdAt: tEnd + 2000,
                  scope: { turnId: "t-a" },
                  data: { usage: { costUsd: 0.15, inputTokens: 1000, outputTokens: 500 } },
                },
              ],
            }),
          );
        }
        return processResult(0, "{}");
      },
    });

    const a1 = bbRunner.poll({ ref: "thread-reconcile-a", options: {} }, powersA());
    mergeA(a1.holder);
    expect(a1.work).toEqual([
      {
        id: "t-a",
        startedAt: new Date(tStart).toISOString(),
        endedAt: new Date(tEnd).toISOString(),
        evidence: { readings: { usd: 0.1 } },
      },
    ]);

    stepA = 2;
    const a2 = bbRunner.poll({ ref: "thread-reconcile-a", options: {} }, powersA());
    mergeA(a2.holder);
    expect(a2.work).toBeUndefined();

    stepA = 3;
    const a3 = bbRunner.poll({ ref: "thread-reconcile-a", options: {} }, powersA());
    expect(a3.work).toEqual([
      {
        id: "t-a:cost:5",
        startedAt: new Date(tStart).toISOString(),
        endedAt: new Date(tEnd).toISOString(),
        evidence: { readings: { usd: 0.05, "tokens.input": 1000, "tokens.output": 500 } },
      },
    ]);

    // Case B: Poll 1 adapter supplied USD only ($0.25); Poll 2 late turn/usage supplies $0.25 + tokens -> emits tokens ONLY without doubling USD; Poll 3 duplicate -> nothing
    const holderB: Record<string, string> = { runner: "bb", thread: "thread-reconcile-b" };
    const mergeB = (h: Readonly<Record<string, string | undefined>> | undefined): void => {
      if (h === undefined) return;
      for (const [k, v] of Object.entries(h)) {
        if (v !== undefined) holderB[k] = v;
      }
    };
    let stepB = 1;
    const powersB = (): WorldPowers => ({
      read: fakeRead({
        seats: [
          {
            id: "s-rb",
            role: "builder",
            phase: "active",
            binding: { kind: "case", case: "c-1" },
            eligibleFor: ["c-1"],
            labels: {},
            holder: { ...holderB },
          },
        ],
      }),
      roots: {},
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        if (req.executable === "usd-only-adapter") {
          return processResult(
            0,
            JSON.stringify({ turns: [{ id: "t-b", readings: { usd: 0.25 } }] }),
          );
        }
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "show") {
          return processResult(
            0,
            JSON.stringify({
              thread: {
                id: "thread-reconcile-b",
                status: "idle",
                providerId: "acp-gpt6",
                archivedAt: null,
                deletedAt: null,
                updatedAt: tEnd + stepB * 1000,
              },
            }),
          );
        }
        if (group === "thread" && sub === "log") {
          if (stepB === 1) {
            return processResult(
              0,
              JSON.stringify({
                events: [
                  {
                    seq: 1,
                    type: "turn/started",
                    createdAt: tStart,
                    scope: { turnId: "t-b" },
                    data: {},
                  },
                  {
                    seq: 2,
                    type: "turn/completed",
                    createdAt: tEnd,
                    scope: { turnId: "t-b" },
                    data: { status: "completed" },
                  },
                ],
              }),
            );
          }
          return processResult(
            0,
            JSON.stringify({
              events: [
                {
                  seq: stepB + 1,
                  type: "turn/usage",
                  createdAt: tEnd + stepB * 1000,
                  scope: { turnId: "t-b" },
                  data: { usage: { costUsd: 0.25, inputTokens: 1200, outputTokens: 300 } },
                },
              ],
            }),
          );
        }
        return processResult(0, "{}");
      },
    });

    const b1 = bbRunner.poll(
      { ref: "thread-reconcile-b", options: { usageCommand: ["usd-only-adapter"] } },
      powersB(),
    );
    mergeB(b1.holder);
    expect(b1.work).toEqual([
      {
        id: "t-b",
        startedAt: new Date(tStart).toISOString(),
        endedAt: new Date(tEnd).toISOString(),
        evidence: { readings: { usd: 0.25 } },
      },
    ]);

    stepB = 2;
    const b2 = bbRunner.poll(
      { ref: "thread-reconcile-b", options: { usageCommand: ["usd-only-adapter"] } },
      powersB(),
    );
    mergeB(b2.holder);
    expect(b2.work).toEqual([
      {
        id: "t-b:cost:3",
        startedAt: new Date(tStart).toISOString(),
        endedAt: new Date(tEnd).toISOString(),
        evidence: { readings: { "tokens.input": 1200, "tokens.output": 300 } },
      },
    ]);

    stepB = 3;
    const b3 = bbRunner.poll(
      { ref: "thread-reconcile-b", options: { usageCommand: ["usd-only-adapter"] } },
      powersB(),
    );
    expect(b3.work).toBeUndefined();
  });
});
