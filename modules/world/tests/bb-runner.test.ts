import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  RunnerError,
  fakeFiles,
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
  HANDOFF_OUTPUT_MAX_CHARS,
  TRANSCRIPT_COLLECTOR_GRANT,
  bbArchiveArgs,
  bbProjectCreateArgs,
  bbProjectThreadsArgs,
  bbProviderListArgs,
  bbRunner,
  bbSectionCreateArgs,
  bbSectionListArgs,
  bbShowArgs,
  bbSpawnArgs,
  bbStopArgs,
  bbTellArgs,
  bbThreadListChildrenArgs,
  bbThreadOutputArgs,
  bbThreadReparentArgs,
  bbThreadTitle,
  bbThreadUpdateModelArgs,
  deriveRunnerProcessGrants,
  existingSeatEnvironment,
  guildRosterGrants,
  isProviderLevelError,
  parseBbCompletedTurns,
  parseBbProjectCreate,
  parseBbProviderAvailability,
  parseBbSectionCreate,
  parseBbSectionList,
  parseBbShow,
  parseBbSpawn,
  parseBbThreadList,
  readAdoptedRoutingRules,
  resolveParentThread,
  resolveSeatRouteContext,
  resolveSectionName,
  rotateBbThread,
  truncateHandoffOutput,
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

function timedResult(
  at: string,
  exitCode: number,
  stdout: string,
  stderr = "",
): WorldProcessResult {
  return { exitCode, stdout, stderr, startedAt: at, endedAt: at };
}

function cosSeatWithHolder(holder: Readonly<Record<string, string>>): FakeReadSeat {
  return {
    id: "s-cos",
    role: "chief-of-staff",
    phase: "active",
    binding: { kind: "all" },
    eligibleFor: [],
    labels: {},
    holder,
  };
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
    files: fakeFiles(),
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
    expect(bbRunner.admitOptions({ usageCommand: ["echo"] })).toMatchObject({
      ok: false,
      issues: [{ path: ["usageCommand"] }],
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
        { executable: "bb", argsPrefix: ["provider", "list"] },
        TRANSCRIPT_COLLECTOR_GRANT,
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
        { executable: "custom-bb", argsPrefix: ["provider", "list"] },
        TRANSCRIPT_COLLECTOR_GRANT,
        ...GIT_WORKSPACE_GRANT,
      ],
      std: [{ executable: "claude", argsPrefix: [] }],
    });

    const rosterGrants = guildRosterGrants(testConfig());
    expect(rosterGrants["guild"]).toMatchObject({
      read: true,
      roots: [{ root: "home" }, { root: "repos" }, { root: "workspaces" }, { root: "cache" }],
      files: [
        { root: "workspaces", mode: "read-write" },
        { root: "cache", mode: "read-write" },
      ],
      process: [
        { executable: "bb", argsPrefix: ["thread"] },
        { executable: "bb", argsPrefix: ["project", "create"] },
        { executable: "bb", argsPrefix: ["provider", "list"] },
        TRANSCRIPT_COLLECTOR_GRANT,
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
      files: fakeFiles(),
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
    expect(calls[1]?.args).toEqual(bbProjectThreadsArgs("proj_auto"));
    expect(calls[2]?.args).toEqual(["thread", "section", "list", "--json"]);
    expect(projectArgOf(calls[3]?.args)).toBe("proj_auto");
    expect(envArgOf(calls[3]?.args)).toBe("/state/roots/home");
    expect(flagArgOf(calls[3]?.args, "--section")).toBe("sec_acme");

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
      "thread list",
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
    expect(calls[3]?.env).toEqual({ TELAR_SEAT: "acme/s-000001" });
    expect(calls[7]?.stdin).toBe("second");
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
      expect(box.bbCalls[0]?.args).toEqual(bbProjectThreadsArgs("bb_proj"));
      expect(envArgOf(box.bbCalls[1]?.args)).toBe(expectedDir);
      expect(box.bbCalls[1]?.stdin).toBe(
        "Work directly in this seat worktree; do not copy the repo elsewhere.\n\nbuild",
      );
      expect(existsSync(expectedDir)).toBe(true);
      expect(gitOutput(expectedDir, "rev-parse", "--abbrev-ref", "HEAD")).toBe(
        "seat/acme/s-000001",
      );

      bbRunner.end({ seat, ref: woke.ref, options: {} }, powers);
      expect(box.bbCalls.map((c) => c.args?.[1])).toEqual(["list", "spawn", "stop", "archive"]);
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
        files: fakeFiles(),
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
      bbProjectThreadsArgs("proj_nested_1"),
      ["thread", "section", "list", "--json"],
      expect.arrayContaining(["thread", "spawn", "--project", "proj_nested_1"]),
    ]);

    const explicit = runWith(
      { home: "/state/roots/home" },
      processResult(1, "", "should not run"),
      { project: "proj_explicit" },
    );
    expect(explicit.wake()).toMatchObject({ ref: "thr_99", state: "working" });
    expect(explicit.calls).toHaveLength(3);
    expect(explicit.calls[0]?.args).toEqual(bbProjectThreadsArgs("proj_explicit"));
    expect(explicit.calls[1]?.args).toEqual(["thread", "section", "list", "--json"]);
    expect(explicit.calls[2]?.args?.slice(0, 2)).toEqual(["thread", "spawn"]);
    expect(projectArgOf(explicit.calls[2]?.args)).toBe("proj_explicit");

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
              const [g, sub, sub2, , arg4] = req.args ?? [];
              // The seat-thread listing before each spawn is covered in bb-seat-threads.test.ts.
              if (g === "thread" && sub === "list") return base.process(req);
              calls.push(req);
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
      files: fakeFiles(),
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

  it("skips bb thread log and transcript collector on unchanged idle updatedAt read from seat.holder", () => {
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
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        calls.push(req);
        if (req.executable === "python3") {
          return processResult(
            0,
            JSON.stringify({
              files: [
                JSON.stringify({
                  type: "assistant",
                  timestamp: new Date(1796155950000).toISOString(),
                  message: {
                    id: "m1",
                    model: "claude-opus-5-5",
                    usage: { input_tokens: 1000, output_tokens: 200 },
                  },
                }),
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
                id: "e0",
                seq: 0,
                type: "thread/identity",
                threadId: "thread-idle-cache",
                data: { providerThreadId: "s-idle" },
              },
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

    const first = bbRunner.poll({ ref: "thread-idle-cache", options: {} }, makePowers());
    expect(first.work).toHaveLength(1);
    for (const [k, v] of Object.entries(first.holder ?? {})) {
      if (v !== undefined) seatHolder = { ...seatHolder, [k]: v };
    }
    const countAfterFirst = calls.length;

    const second = bbRunner.poll({ ref: "thread-idle-cache", options: {} }, makePowers());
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
      files: fakeFiles(),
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

  it("merges built-in transcript collector readings with native USD and sets holder model", () => {
    const usageRequests: WorldProcessRequest[] = [];
    const powers: WorldPowers = {
      read: fakeRead(),
      roots: {},
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        if (req.executable === "python3") {
          usageRequests.push(req);
          return processResult(
            0,
            JSON.stringify({
              files: [
                JSON.stringify({
                  type: "PLANNER_RESPONSE",
                  created_at: new Date(1796156950000).toISOString(),
                  model: "gemini-4-neon-high",
                  input_tokens: 20_000,
                  output_tokens: 4_000,
                  cache_read_tokens: 100_000,
                }),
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
                  id: "e0",
                  seq: 1,
                  type: "thread/identity",
                  threadId: "thread-usage-merge",
                  data: { providerThreadId: "conv-merge" },
                },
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

    const report = bbRunner.poll({ ref: "thread-usage-merge", options: {} }, powers);
    expect(usageRequests).toHaveLength(1);
    expect(usageRequests[0]?.args).toEqual(TRANSCRIPT_COLLECTOR_GRANT.args);
    expect(JSON.parse(usageRequests[0]?.stdin ?? "")).toEqual({
      family: "antigravity",
      providerThreadId: "conv-merge",
    });
    expect(report).toEqual({
      ref: "thread-usage-merge",
      state: "idle",
      holder: {
        pollThread: "thread-usage-merge",
        pollUpdatedAt: "1796157000000",
        pollLastSeq: "10",
        pollLastUsd: "0.1",
        pollThreadTurns: "1",
        pollThreadUsd: "0.1",
        pollThreadCacheRead: "100000",
        pollProviderThreadId: "conv-merge",
        pollProviderThreadIdRank: "provider",
        pollRecentTurns: JSON.stringify([
          {
            id: "t-merge",
            startedAt: new Date(1796156900000).toISOString(),
            endedAt: new Date(1796156990000).toISOString(),
            hasFixedUsd: false,
            recordedKeys: ["tokens.input", "tokens.output", "tokens.cacheRead", "usd"],
            recordedUsd: 0.1,
          },
        ]),
        runner: "bb",
        thread: "thread-usage-merge",
        provider: "acp-antigravity",
        model: "gemini-4-neon-high",
      },
      work: [
        {
          id: "t-merge",
          startedAt: new Date(1796156900000).toISOString(),
          endedAt: new Date(1796156990000).toISOString(),
          evidence: {
            readings: {
              usd: 0.1,
              "tokens.input": 20_000,
              "tokens.output": 4_000,
              "tokens.cacheRead": 100_000,
            },
          },
        },
      ],
    });
  });

  it("fails soft to native bb work when transcript collector exits non-zero or prints invalid JSON", () => {
    for (const [ref, usageReply] of [
      ["thread-fail-exit", processResult(1, "", "boom")],
      ["thread-fail-json", processResult(0, "not-valid-json")],
    ] as const) {
      const powers: WorldPowers = {
        read: fakeRead(),
        roots: {},
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req): WorldProcessResult {
          if (req.executable === "python3") return usageReply;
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
                  id: "e0",
                  seq: 0,
                  type: "thread/identity",
                  threadId: ref,
                  data: { providerThreadId: "sess-soft" },
                },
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
      expect(bbRunner.poll({ ref, options: {} }, powers)).toEqual({
        ref,
        state: "idle",
        holder: {
          pollThread: ref,
          pollUpdatedAt: "1796158000000",
          pollLastSeq: "3",
          pollLastUsd: "0.18",
          pollThreadTurns: "1",
          pollThreadUsd: "0.18",
          pollProviderThreadId: "sess-soft",
          pollProviderThreadIdRank: "provider",
          pollRecentTurns: JSON.stringify([
            {
              id: "t-soft",
              startedAt: new Date(1796157900000).toISOString(),
              endedAt: new Date(1796157990000).toISOString(),
              hasFixedUsd: false,
              recordedKeys: ["usd"],
              recordedUsd: 0.18,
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

  it("falls back to late native USD when transcript omits usd or fails, and suppresses it when transcript supplied usd", () => {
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
          id: "e0",
          seq: 5,
          type: "thread/identity",
          threadId: `thread-f2-${mode}`,
          data: { providerThreadId: `s-${mode}` },
        },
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
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req): WorldProcessResult {
          if (req.executable === "python3") {
            usageCall += 1;
            if (usageCall === 1) {
              if (mode === "fail") return processResult(1, "", "collector unavailable");
              const model = mode === "omit-usd" ? "unpriced-model" : "claude-opus-5-5";
              return processResult(
                0,
                JSON.stringify({
                  files: [
                    JSON.stringify({
                      type: "assistant",
                      timestamp: new Date(1796159950000).toISOString(),
                      message: {
                        id: "m1",
                        model,
                        usage: { input_tokens: 10_000, output_tokens: 2_000 },
                      },
                    }),
                  ],
                }),
              );
            }
            return processResult(1, "", "collector unavailable");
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

      const options = {};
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
          expect.objectContaining({ id: "t1", hasFixedUsd: true }),
        ]);
        expect(pass2.work).toBeUndefined();
      } else {
        expect(JSON.parse(pass1.holder?.["pollRecentTurns"] ?? "[]")).toEqual([
          expect.objectContaining({ id: "t1", hasFixedUsd: false }),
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
        id: "e0",
        seq: 1,
        type: "thread/identity",
        threadId: "thread-f3-poll",
        data: { providerThreadId: "s-f3" },
      },
      {
        id: "e0b",
        seq: 2,
        type: "provider.env-resolved",
        threadId: "thread-f3-poll",
        data: { env: { CLAUDE_CONFIG_DIR: "/srv/c" } },
      },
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
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        if (req.executable === "python3") {
          usageStdins.push(req.stdin ?? "");
          return processResult(0, JSON.stringify({ files: [] }));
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

    const options = {};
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
    const claudeStdins = usageStdins
      .map((s): unknown => JSON.parse(s))
      .filter((p) => typeof p === "object" && p !== null && "family" in p && p.family === "claude");
    expect(claudeStdins[1]).toEqual({
      family: "claude",
      providerThreadId: "s-f3",
      transcriptHome: "/srv/c",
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
          data: {
            status: "completed",
            usage: mode === "a-has-adapter-usd" ? { costUsd: 0.3 } : { inputTokens: 100 },
          },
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
        files: fakeFiles(),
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

      const options = {};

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
          data: {
            status: "completed",
            ...(mode === "b-has-adapter-usd" ? { usage: { costUsd: 0.5 } } : {}),
          },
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
    expect(pass4.work).toEqual([
      {
        id: "turn-evicted:cost:50",
        startedAt: new Date(tOldAt).toISOString(),
        endedAt: new Date(tOldAt).toISOString(),
        evidence: { readings: { usd: 0.1 } },
      },
    ]);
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

  it("attributes trailing native USD across >32-turn batches before truncating persisted history and guards evicted turns with fixed USD", () => {
    const baseMs = 1796163000000;
    const makeBatchEvents = (threadId: string, count: number, turn1FixedUsd = false) => {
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
            data: {
              status: "completed",
              ...(i === 1 && turn1FixedUsd ? { usage: { costUsd: 0.5 } } : {}),
            },
          },
        );
      }
      return { events, nextSeq: seq };
    };

    const batchThreadId = "thread-f5-batch-33";
    const batch = makeBatchEvents(batchThreadId, 33, true);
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
      files: fakeFiles(),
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

    const batchPoll = bbRunner.poll({ ref: batchThreadId, options: {} }, batchPowers);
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

    for (const withFixedUsd of [true, false] as const) {
      const threadId = withFixedUsd ? "thread-f5-evicted-cmd" : "thread-f5-evicted-nocmd";
      const seeded = makeBatchEvents(threadId, 33, withFixedUsd);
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
        files: fakeFiles(),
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

      const pass1 = bbRunner.poll({ ref: threadId, options: {} }, makePowers());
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
      const pass2 = bbRunner.poll({ ref: threadId, options: {} }, makePowers());
      mergeHolder(pass2.holder);

      if (withFixedUsd) {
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
    expect(
      bbRunner.admitOptions({
        providerOptions: { constructor: "custom", prototype: "v1" },
      }),
    ).toEqual({
      ok: true,
      value: { providerOptions: { constructor: "custom", prototype: "v1" } },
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

  it("admits positive rotation thresholds and rejects zero, negative, non-integer, or non-finite values", () => {
    expect(
      bbRunner.admitOptions({
        rotateAfterTurns: 1,
        rotateAfterUsd: 2.5,
        rotateAfterCacheRead: 2_000_000,
      }),
    ).toEqual({
      ok: true,
      value: {
        rotateAfterTurns: 1,
        rotateAfterUsd: 2.5,
        rotateAfterCacheRead: 2_000_000,
      },
    });
    for (const invalid of [
      { rotateAfterTurns: 0 },
      { rotateAfterTurns: -1 },
      { rotateAfterTurns: 1.5 },
      { rotateAfterUsd: 0 },
      { rotateAfterUsd: -0.5 },
      { rotateAfterUsd: Number.NaN },
      { rotateAfterUsd: Number.POSITIVE_INFINITY },
      { rotateAfterCacheRead: 0 },
      { rotateAfterCacheRead: -100 },
      { rotateAfterCacheRead: 10.5 },
    ]) {
      expect(bbRunner.admitOptions(invalid)).toMatchObject({ ok: false });
    }
    expect(bbThreadListChildrenArgs("thr_old")).toEqual([
      "thread",
      "list",
      "--parent-thread",
      "thr_old",
      "--include-hidden",
      "--json",
    ]);
    expect(bbThreadReparentArgs("thr_child", "thr_new")).toEqual([
      "thread",
      "update",
      "thr_child",
      "--parent-thread",
      "thr_new",
      "--json",
    ]);
    expect(
      parseBbThreadList(
        JSON.stringify([
          {
            id: "c-live",
            title: "builder · c-1",
            status: "idle",
            createdAt: 100,
            environmentPath: "/w/s-1/app",
            archivedAt: null,
            deletedAt: null,
          },
          { id: "c-arch", archivedAt: 12345 },
          { id: "c-del", deletedAt: 12345 },
        ]),
      ),
    ).toEqual([
      {
        id: "c-live",
        title: "builder · c-1",
        status: "idle",
        createdAtMs: 100,
        environmentPath: "/w/s-1/app",
      },
    ]);
    expect(parseBbThreadList("[]")).toEqual([]);
    expect(parseBbThreadList("{}")).toBeUndefined();
    expect(parseBbThreadList("not-json")).toBeUndefined();
    expect(parseBbThreadList("[123]")).toBeUndefined();
    expect(parseBbThreadList('[{"archivedAt":null}]')).toBeUndefined();
  });

  it("rotates a project builder in-worktree on rotateAfterTurns: 1 without gitWorkspace.prepare, preserves custom branch and dirty edits, re-parents live children before archive, and resets poll cursors", () => {
    const box = createWorkspaceBox();
    try {
      const originUrl = box.origin("app");
      const rules = {
        projects: {
          shop: { repos: [{ id: "app", remote: originUrl, defaultBranch: "main" }] },
        },
      };
      const outcome = makeCase("c-000010", "outcome", {
        project: "shop",
        title: "Add checkout retry",
      });
      const seat = {
        installation: "acme",
        seat: "s-000007",
        role: "builder",
        binding: { kind: "case", case_id: "c-000010" } as const,
      };
      const basePowers = box.powers({ cases: [outcome], rules });

      const firstWake = bbRunner.wake(
        {
          seat,
          prompt: "Build round 1",
          options: { project: "p1", model: "sonnet", rotateAfterTurns: 1 },
        },
        basePowers,
      );
      expect(firstWake.ref).toBe("thread-1");
      const worktreeDir = join(box.roots.workspaces, "s-000007", "app");
      expect(existsSync(worktreeDir)).toBe(true);
      expect(existingSeatEnvironment(seat, basePowers)).toEqual({
        dir: worktreeDir,
        hasWorktree: true,
      });

      // Builder switches to a custom PR branch, makes a commit, and leaves dirty uncommitted files.
      gitOutput(worktreeDir, "checkout", "-q", "-b", "feat/custom-pr-branch");
      writeFileSync(join(worktreeDir, "committed.txt"), "round-1-commit\n", "utf8");
      gitOutput(worktreeDir, "add", "committed.txt");
      gitOutput(worktreeDir, "commit", "-q", "-m", "round 1 work");
      writeFileSync(join(worktreeDir, "dirty-wip.txt"), "uncommitted-edit\n", "utf8");

      const gitCallsBeforeRotation = box.gitCalls.length;
      const rotationBbCalls: WorldProcessRequest[] = [];
      let thread2LogArgs: readonly string[] | undefined;

      const rotatedHolderSeed: Record<string, string> = {
        runner: "bb",
        thread: "thread-1",
        provider: "acp-claude",
        model: "sonnet",
        account: "old-acct",
        runtime: "old-rt",
        pollThread: "thread-1",
        pollUpdatedAt: "1796200000000",
        pollLastSeq: "42",
        pollLastUsd: "5.73",
        pollRecentTurns: JSON.stringify([
          {
            id: "turn-1",
            startedAt: "2026-12-01T10:00:00.000Z",
            endedAt: "2026-12-01T10:05:00.000Z",
            hasFixedUsd: true,
            recordedKeys: ["usd", "tokens.cacheRead"],
            recordedUsd: 5.73,
          },
        ]),
        pollProviderThreadId: "prov-old",
        pollProviderThreadIdRank: "provider",
        pollTranscriptHomes: JSON.stringify({ claude: "/tmp/old-claude" }),
        pollEvictedFixedUsd: "1",
        pollThreadTurns: "1",
        pollThreadUsd: "5.73",
        pollThreadCacheRead: "4200000",
      };

      const rotationPowers: WorldPowers = {
        roots: box.roots,
        read: fakeRead({
          cases: [outcome],
          rules,
          seats: [
            {
              id: "s-000007",
              role: "builder",
              phase: "active",
              binding: { kind: "case", case: "c-000010" },
              eligibleFor: ["c-000010"],
              labels: {},
              holder: rotatedHolderSeed,
            },
          ],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req): WorldProcessResult {
          if (req.executable === "git" || req.executable === "rmdir") {
            box.gitCalls.push(req);
            throw new Error(`unexpected git/rmdir call during rotation: ${req.executable}`);
          }
          rotationBbCalls.push(req);
          const [group, sub] = req.args ?? [];
          if (group === "thread" && sub === "spawn") {
            return processResult(0, JSON.stringify({ id: "thread-2" }));
          }
          if (group === "thread" && sub === "list") {
            return processResult(
              0,
              JSON.stringify([
                {
                  id: "child-live-1",
                  parentThreadId: "thread-1",
                  status: "active",
                  archivedAt: null,
                },
                { id: "child-arch-1", parentThreadId: "thread-1", archivedAt: 123 },
              ]),
            );
          }
          if (group === "thread" && sub === "show") {
            return processResult(
              0,
              JSON.stringify({
                thread: {
                  id: "thread-2",
                  status: "idle",
                  providerId: "acp-claude",
                  archivedAt: null,
                  deletedAt: null,
                  updatedAt: 1796200500000,
                },
              }),
            );
          }
          if (group === "thread" && sub === "log") {
            thread2LogArgs = req.args;
            return processResult(
              0,
              JSON.stringify([
                {
                  id: "e0",
                  seq: 0,
                  type: "thread/identity",
                  threadId: "thread-2",
                  data: { providerThreadId: "prov-new" },
                },
                {
                  id: "e1",
                  seq: 1,
                  type: "turn/started",
                  threadId: "thread-2",
                  createdAt: 1796200400000,
                  scope: { kind: "turn", turnId: "t2-1" },
                  data: {},
                },
                {
                  id: "e2",
                  seq: 2,
                  type: "turn/completed",
                  threadId: "thread-2",
                  createdAt: 1796200490000,
                  scope: { kind: "turn", turnId: "t2-1" },
                  data: {
                    status: "completed",
                    usage: {
                      inputTokens: 1000,
                      outputTokens: 500,
                      cacheReadTokens: 20_000,
                      costUsd: 0.85,
                    },
                  },
                },
              ]),
            );
          }
          return processResult(0, "{}");
        },
      };

      const rotated = bbRunner.wake(
        {
          seat,
          prompt: "Fix blocking reviewer findings.",
          ref: "thread-1",
          options: { project: "p1", model: "sonnet", rotateAfterTurns: 1 },
        },
        rotationPowers,
      );

      // Zero git/rmdir calls; custom branch, commits, and uncommitted files are untouched.
      expect(box.gitCalls.length).toBe(gitCallsBeforeRotation);
      expect(gitOutput(worktreeDir, "rev-parse", "--abbrev-ref", "HEAD")).toBe(
        "feat/custom-pr-branch",
      );
      expect(readFileSync(join(worktreeDir, "committed.txt"), "utf8")).toBe("round-1-commit\n");
      expect(readFileSync(join(worktreeDir, "dirty-wip.txt"), "utf8")).toBe("uncommitted-edit\n");

      // Strict ordering: show old (not active) -> spawn -> list children -> reparent live child
      // -> stop old -> archive old.
      expect(rotationBbCalls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual([
        "thread show",
        "thread spawn",
        "thread list",
        "thread update",
        "thread stop",
        "thread archive",
      ]);
      const spawnCall = rotationBbCalls[1];
      expect(envArgOf(spawnCall?.args)).toBe(worktreeDir);
      expect(flagArgOf(spawnCall?.args, "--title")).toBe(
        "builder · shop · c-000010: Add checkout retry · r1",
      );
      expect(spawnCall?.stdin).toContain("acme/s-000007 (builder)");
      expect(spawnCall?.stdin).toContain("thread-1 (turns=1>=1)");
      expect(spawnCall?.stdin).toContain("Work directly in this seat worktree");
      expect(spawnCall?.stdin).toContain("`git status` / `git diff`");
      expect(spawnCall?.stdin).toContain("Fix blocking reviewer findings.");
      expect(rotationBbCalls[2]?.args).toEqual([
        "thread",
        "list",
        "--parent-thread",
        "thread-1",
        "--include-hidden",
        "--json",
      ]);
      expect(rotationBbCalls[3]?.args).toEqual([
        "thread",
        "update",
        "child-live-1",
        "--parent-thread",
        "thread-2",
        "--json",
      ]);
      expect(rotationBbCalls[4]?.args).toEqual(["thread", "stop", "thread-1", "--json"]);
      expect(rotationBbCalls[5]?.args).toEqual(["thread", "archive", "thread-1", "--json"]);

      // Returned report rebinds atomically and resets every per-thread cursor/counter field.
      expect(rotated).toEqual({
        ref: "thread-2",
        state: "working",
        holder: {
          runner: "bb",
          thread: "thread-2",
          model: "sonnet",
          pollThread: "thread-2",
          pollUpdatedAt: "(none)",
          pollLastSeq: "-1",
          pollLastUsd: "0",
          pollRecentTurns: "[]",
          pollProviderThreadId: "(none)",
          pollProviderThreadIdRank: "(none)",
          pollTranscriptHomes: "{}",
          pollEvictedFixedUsd: "0",
          pollThreadTurns: "0",
          pollThreadUsd: "0",
          pollThreadCacheRead: "0",
          pollFailedEvidence: "(none)",
          parkedUpdatedAt: "(none)",
          rotationCount: "1",
        },
      });

      // Polling thread-2 with merged holder runs full log (no --after-seq) so seq 0 is captured.
      const mergedHolder: Record<string, string> = { ...rotatedHolderSeed };
      for (const [k, v] of Object.entries(rotated.holder ?? {})) {
        if (v !== undefined) mergedHolder[k] = v;
      }
      const postRotatePowers: WorldPowers = {
        ...rotationPowers,
        read: fakeRead({
          cases: [outcome],
          rules,
          seats: [
            {
              id: "s-000007",
              role: "builder",
              phase: "active",
              binding: { kind: "case", case: "c-000010" },
              eligibleFor: ["c-000010"],
              labels: {},
              holder: mergedHolder,
            },
          ],
        }),
      };
      const polled = bbRunner.poll(
        { ref: "thread-2", options: { model: "sonnet" } },
        postRotatePowers,
      );
      expect(thread2LogArgs).toEqual(["thread", "log", "thread-2", "--json", "--all"]);
      expect(polled.holder?.["pollProviderThreadId"]).toBe("prov-new");
      expect(polled.holder?.["pollThreadTurns"]).toBe("1");
      expect(polled.holder?.["pollThreadUsd"]).toBe("0.85");
      expect(polled.holder?.["pollThreadCacheRead"]).toBe("20000");
      expect(polled.work).toHaveLength(1);
    } finally {
      box.cleanup();
    }
  });

  it("triggers rotation on rotateAfterUsd and rotateAfterCacheRead, keeps bb thread tell below thresholds, and supports non-project and multi-repo environments", () => {
    const baseSeat = {
      installation: "acme",
      seat: "s-000001",
      role: "chief-of-staff",
      binding: { kind: "all" } as const,
    };
    const makePowers = (holder: Record<string, string>, rules?: unknown, cases?: ShowCase[]) => {
      const calls: WorldProcessRequest[] = [];
      const powers: WorldPowers = {
        roots: {
          config: "/r/config",
          home: "/r/home",
          repos: "/r/repos",
          workspaces: "/r/workspaces",
        },
        read: fakeRead({
          ...(rules !== undefined ? { rules } : {}),
          ...(cases !== undefined ? { cases } : {}),
          seats: [
            {
              id: "s-000001",
              role: baseSeat.role,
              phase: "active",
              binding: { kind: "all" },
              eligibleFor: [],
              labels: {},
              holder,
            },
          ],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req): WorldProcessResult {
          calls.push(req);
          const [group, sub, sub2] = req.args ?? [];
          if (group === "thread" && sub === "section" && sub2 === "list") {
            return processResult(0, '[{"id":"sec-1","name":"acme"}]');
          }
          if (group === "thread" && sub === "spawn") {
            return processResult(0, JSON.stringify({ id: "thread-new" }));
          }
          return processResult(0, "{}");
        },
      };
      return { calls, powers };
    };

    // Below all thresholds -> normal bb thread tell (zero spurious rotation).
    const below = makePowers({
      runner: "bb",
      thread: "thread-1",
      pollThread: "thread-1",
      pollThreadTurns: "1",
      pollThreadUsd: "2.49",
      pollThreadCacheRead: "1999999",
    });
    const tellReport = bbRunner.wake(
      {
        seat: baseSeat,
        prompt: "Continue",
        ref: "thread-1",
        options: {
          project: "p1",
          rotateAfterTurns: 2,
          rotateAfterUsd: 2.5,
          rotateAfterCacheRead: 2_000_000,
        },
      },
      below.powers,
    );
    expect(tellReport).toEqual({ ref: "thread-1", state: "working" });
    expect(below.calls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual(["thread tell"]);

    // rotateAfterUsd triggers on >= 2.5 (non-project seat rotates into roots.home without worktree preface).
    const usdRun = makePowers({
      runner: "bb",
      thread: "thread-1",
      pollThread: "thread-1",
      pollThreadTurns: "1",
      pollThreadUsd: "2.5",
      rotationCount: "2",
    });
    const usdReport = bbRunner.wake(
      {
        seat: baseSeat,
        prompt: "Next debt",
        ref: "thread-1",
        options: { project: "p1", rotateAfterUsd: 2.5 },
      },
      usdRun.powers,
    );
    expect(usdReport.ref).toBe("thread-new");
    expect(usdReport.holder?.["rotationCount"]).toBe("3");
    const usdSpawn = usdRun.calls.find((c) => c.args?.[1] === "spawn");
    expect(envArgOf(usdSpawn?.args)).toBe("/r/home");
    expect(flagArgOf(usdSpawn?.args, "--title")).toBe("acme · chief-of-staff · r3");
    expect(usdSpawn?.stdin).toContain("usd=2.50>=2.50");
    expect(usdSpawn?.stdin).not.toContain("Work directly in this seat worktree");

    // rotateAfterCacheRead triggers on >= 2_000_000.
    const cacheRun = makePowers({
      runner: "bb",
      thread: "thread-1",
      pollThread: "thread-1",
      pollThreadCacheRead: "2000000",
    });
    const cacheReport = bbRunner.wake(
      {
        seat: baseSeat,
        prompt: "Next debt",
        ref: "thread-1",
        options: { project: "p1", rotateAfterCacheRead: 2_000_000 },
      },
      cacheRun.powers,
    );
    expect(cacheReport.ref).toBe("thread-new");
    const cacheSpawn = cacheRun.calls.find((c) => c.args?.[1] === "spawn");
    expect(cacheSpawn?.stdin).toContain("cacheRead=2000000>=2000000");

    // Multi-repo project resolves to workspaces/<seat>.
    const multiRepoSeat = {
      installation: "acme",
      seat: "s-multi",
      role: "lead",
      binding: { kind: "field", field: "project", value: "suite" } as const,
    };
    const multiEnv = existingSeatEnvironment(multiRepoSeat, {
      roots: {
        config: "/r/config",
        home: "/r/home",
        repos: "/r/repos",
        workspaces: "/r/workspaces",
      },
      read: fakeRead({
        rules: {
          projects: {
            suite: {
              repos: [
                { id: "api", remote: "https://example.com/api.git", defaultBranch: "main" },
                { id: "web", remote: "https://example.com/web.git", defaultBranch: "main" },
              ],
            },
          },
        },
      }),
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process() {
        throw new Error("existingSeatEnvironment must never spawn processes");
      },
    });
    expect(multiEnv).toEqual({ dir: "/r/workspaces/s-multi", hasWorktree: true });
  });

  it("is fail-safe when replacement spawn fails or post-spawn cleanup fails, and supports spawnOverrides for hot provider migration", () => {
    const seat = {
      installation: "acme",
      seat: "s-000007",
      role: "builder",
      binding: { kind: "case", case_id: "c-000010" } as const,
    };
    const rules = {
      projects: {
        shop: {
          repos: [{ id: "app", remote: "https://example.com/app.git", defaultBranch: "main" }],
        },
      },
    };
    const outcome = makeCase("c-000010", "outcome", { project: "shop", title: "Migration" });
    const seedHolder: Record<string, string> = {
      runner: "bb",
      thread: "thread-old",
      provider: "acp-claude",
      model: "claude-opus",
      account: "claude-acct",
      runtime: "claude-rt",
      pollThread: "thread-old",
      pollThreadTurns: "1",
    };

    // 1. Spawn failure: oldRef is NEVER listed/stopped/archived and RunnerError surfaces.
    const failedCalls: WorldProcessRequest[] = [];
    const failingSpawnPowers: WorldPowers = {
      roots: {
        config: "/r/config",
        home: "/r/home",
        repos: "/r/repos",
        workspaces: "/r/workspaces",
      },
      read: fakeRead({
        cases: [outcome],
        rules,
        seats: [
          {
            id: "s-000007",
            role: "builder",
            phase: "active",
            binding: { kind: "case", case: "c-000010" },
            eligibleFor: ["c-000010"],
            labels: {},
            holder: seedHolder,
          },
        ],
      }),
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        failedCalls.push(req);
        return processResult(1, "", "provider overloaded");
      },
    };
    expect(() =>
      bbRunner.wake(
        {
          seat,
          prompt: "retry",
          ref: "thread-old",
          options: { project: "p1", rotateAfterTurns: 1 },
        },
        failingSpawnPowers,
      ),
    ).toThrow(RunnerError);
    expect(failedCalls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual([
      "thread show",
      "thread spawn",
    ]);

    // 2. Post-spawn stop/archive failures are swallowed after clean child discovery AND spawnOverrides switches provider/model cleanly.
    const overrideCalls: WorldProcessRequest[] = [];
    const overridePowers: WorldPowers = {
      ...failingSpawnPowers,
      process(req): WorldProcessResult {
        overrideCalls.push(req);
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "spawn") {
          return processResult(0, JSON.stringify({ id: "thread-migrated" }));
        }
        if (group === "thread" && sub === "list") {
          return processResult(0, "[]");
        }
        return processResult(1, "", "already archived");
      },
    };
    const migrated = rotateBbThread({
      seat,
      oldRef: "thread-old",
      reason: "provider-failover",
      prompt: "Continue on fallback provider",
      options: {
        project: "p1",
        provider: "acp-claude",
        model: "claude-opus",
        providerOptions: { mode: "bypassPermissions" },
      },
      powers: overridePowers,
      rotationCount: 0,
      spawnOverrides: {
        provider: "acp-codex",
        model: "gpt-5",
        effort: "high",
        providerOptions: undefined,
      },
      runBb(_opts, args, powers, extra) {
        const out = powers.process({
          executable: "bb",
          args,
          ...(extra?.stdin !== undefined ? { stdin: extra.stdin } : {}),
        });
        if (out.exitCode !== 0) throw new RunnerError("RUNNER_ERROR", out.stderr);
        return out.stdout;
      },
      ensureBbSection: () => "sec-1",
    });

    expect(migrated.ref).toBe("thread-migrated");
    expect(migrated.state).toBe("working");
    expect(migrated.holder).toMatchObject({
      runner: "bb",
      thread: "thread-migrated",
      provider: "acp-codex",
      model: "gpt-5",
      effort: "high",
      rotationCount: "1",
      pollThread: "thread-migrated",
      pollUpdatedAt: "(none)",
      pollLastSeq: "-1",
      pollThreadTurns: "0",
      pollThreadUsd: "0",
      pollThreadCacheRead: "0",
    });
    const migratedSpawn = overrideCalls[0];
    expect(envArgOf(migratedSpawn?.args)).toBe("/r/workspaces/s-000007/app");
    expect(flagArgOf(migratedSpawn?.args, "--provider")).toBe("acp-codex");
    expect(flagArgOf(migratedSpawn?.args, "--model")).toBe("gpt-5");
    expect(flagArgOf(migratedSpawn?.args, "--reasoning-level")).toBe("high");
    expect(migratedSpawn?.args).not.toContain("--option");
    expect(overrideCalls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual([
      "thread spawn",
      "thread list",
      "thread stop",
      "thread archive",
    ]);
  });

  it("skips cascading bb thread archive when child discovery fails, returns malformed JSON, or any child reparent fails, while still stopping oldRef and keeping the new thread binding", () => {
    const seat = {
      installation: "acme",
      seat: "s-000002",
      role: "lead",
      binding: { kind: "field", field: "project", value: "shop" } as const,
    };
    const rules = {
      projects: {
        shop: {
          repos: [{ id: "app", remote: "https://example.com/app.git", defaultBranch: "main" }],
        },
      },
    };
    const seedHolder: Record<string, string> = {
      runner: "bb",
      thread: "thread-parent-old",
      pollThread: "thread-parent-old",
      pollThreadTurns: "1",
    };

    const runScenario = (
      scenario:
        | { readonly kind: "list-exit-error" }
        | { readonly kind: "list-malformed"; readonly stdout: string }
        | { readonly kind: "reparent-partial-failure" },
    ) => {
      const calls: WorldProcessRequest[] = [];
      const powers: WorldPowers = {
        roots: {
          config: "/r/config",
          home: "/r/home",
          repos: "/r/repos",
          workspaces: "/r/workspaces",
        },
        read: fakeRead({
          rules,
          seats: [
            {
              id: "s-000002",
              role: "lead",
              phase: "active",
              binding: { kind: "field", field: "project", value: "shop" },
              eligibleFor: [],
              labels: {},
              holder: seedHolder,
            },
          ],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req): WorldProcessResult {
          calls.push(req);
          const [group, sub, arg3] = req.args ?? [];
          if (group === "thread" && sub === "spawn") {
            return processResult(0, JSON.stringify({ id: "thread-parent-new" }));
          }
          if (group === "thread" && sub === "list") {
            if (scenario.kind === "list-exit-error") {
              return processResult(1, "", "bb list daemon error");
            }
            if (scenario.kind === "list-malformed") {
              return processResult(0, scenario.stdout);
            }
            return processResult(
              0,
              JSON.stringify([
                {
                  id: "child-fail",
                  parentThreadId: "thread-parent-old",
                  status: "active",
                  archivedAt: null,
                },
                {
                  id: "child-ok",
                  parentThreadId: "thread-parent-old",
                  status: "active",
                  archivedAt: null,
                },
              ]),
            );
          }
          if (group === "thread" && sub === "update") {
            if (scenario.kind === "reparent-partial-failure" && arg3 === "child-fail") {
              return processResult(1, "", "locked child thread");
            }
            return processResult(0, '{"ok":true}');
          }
          // stop and archive both succeed when called — so archive must only be skipped by rotation logic.
          return processResult(0, '{"ok":true}');
        },
      };
      const report = bbRunner.wake(
        {
          seat,
          prompt: "Continue lead work",
          ref: "thread-parent-old",
          options: { project: "p1", rotateAfterTurns: 1 },
        },
        powers,
      );
      return { calls, report };
    };

    // Case 1: bb thread list exits non-zero -> stop runs, archive is skipped, new ref is kept.
    const listErr = runScenario({ kind: "list-exit-error" });
    expect(listErr.report.ref).toBe("thread-parent-new");
    expect(listErr.report.state).toBe("working");
    expect(listErr.calls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual([
      "thread show",
      "thread spawn",
      "thread list",
      "thread stop",
    ]);
    expect(listErr.calls[2]?.args).toEqual([
      "thread",
      "list",
      "--parent-thread",
      "thread-parent-old",
      "--include-hidden",
      "--json",
    ]);

    // Case 2: bb thread list exits 0 with malformed JSON / non-array / missing id -> archive is skipped.
    for (const badStdout of ["not-json", "{}", "[42]", '[{"archivedAt":null}]']) {
      const malformed = runScenario({ kind: "list-malformed", stdout: badStdout });
      expect(malformed.report.ref).toBe("thread-parent-new");
      expect(malformed.report.state).toBe("working");
      expect(malformed.calls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual([
        "thread show",
        "thread spawn",
        "thread list",
        "thread stop",
      ]);
    }

    // Case 3: one live child fails reparent -> remaining child still reparented, stop runs, archive is skipped.
    const reparentFail = runScenario({ kind: "reparent-partial-failure" });
    expect(reparentFail.report.ref).toBe("thread-parent-new");
    expect(reparentFail.report.state).toBe("working");
    expect(reparentFail.calls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual([
      "thread show",
      "thread spawn",
      "thread list",
      "thread update",
      "thread update",
      "thread stop",
    ]);
    expect(reparentFail.calls[3]?.args).toEqual([
      "thread",
      "update",
      "child-fail",
      "--parent-thread",
      "thread-parent-new",
      "--json",
    ]);
    expect(reparentFail.calls[4]?.args).toEqual([
      "thread",
      "update",
      "child-ok",
      "--parent-thread",
      "thread-parent-new",
      "--json",
    ]);
  });

  it("covers D2 routing helpers: CLI args, provider availability, seat context, handoff truncation, and error classification", () => {
    expect(bbThreadUpdateModelArgs("thr_1", { model: "sonnet", effort: "medium" })).toEqual([
      "thread",
      "update",
      "thr_1",
      "--model",
      "sonnet",
      "--reasoning-level",
      "medium",
      "--json",
    ]);
    expect(bbThreadOutputArgs("thr_1")).toEqual(["thread", "output", "thr_1"]);
    expect(bbProviderListArgs()).toEqual(["provider", "list", "--all", "--json"]);
    expect(
      parseBbProviderAvailability(
        '[{"id":"acp-a","available":true},{"id":"acp-b","available":false}]',
      ),
    ).toEqual(
      new Map([
        ["acp-a", true],
        ["acp-b", false],
      ]),
    );
    expect(parseBbProviderAvailability("not-json")).toBeUndefined();

    // Seat context resolution across project, case, ancestor, conversation topicKind, and single-area default.
    const rules = readAdoptedRoutingRules(
      fakeRead({
        rules: {
          areas: ["web"],
          projects: { storefront: { area: "web", repos: [] } },
          accounts: [],
          routing: [],
        },
      }),
    );
    const readWithCases = fakeRead({
      cases: [
        makeCase("c-conv", "conversation", { area: "web", kind: "ritual" }),
        makeCase("c-area", "area", { area: "infra" }),
      ],
    });
    expect(
      resolveSeatRouteContext(
        {
          installation: "acme",
          seat: "s-1",
          role: "topic",
          binding: { kind: "case", case_id: "c-conv" },
        },
        rules,
        { read: readWithCases },
      ),
    ).toEqual({ role: "topic", area: "web", topicKind: "ritual" });
    expect(
      resolveSeatRouteContext(
        {
          installation: "acme",
          seat: "s-2",
          role: "area",
          binding: { kind: "ancestor", protocol: "area", case_id: "c-area" },
        },
        rules,
        { read: readWithCases },
      ),
    ).toEqual({ role: "area", area: "infra" });
    expect(
      resolveSeatRouteContext(
        { installation: "acme", seat: "s-3", role: "chief-of-staff", binding: { kind: "all" } },
        rules,
        { read: readWithCases },
      ),
    ).toEqual({ role: "chief-of-staff", area: "web" });

    // Truncation caps cleanly at 2500 chars without splitting UTF-16 surrogate pairs.
    const emojiLine = `${"line-content-".repeat(20)}🚀\n`;
    const huge = emojiLine.repeat(20);
    const truncated = truncateHandoffOutput(huge);
    expect(truncated).toBeDefined();
    expect((truncated ?? "").length).toBeLessThanOrEqual(HANDOFF_OUTPUT_MAX_CHARS);
    expect(truncated?.endsWith("\n…")).toBe(true);
    const surrogateEdge = `${"a".repeat(2497)}🚀tail`;
    const edgeOut = truncateHandoffOutput(surrogateEdge, 2500);
    expect(edgeOut).toBeDefined();
    expect((edgeOut ?? "").length).toBeLessThanOrEqual(2500);
    const beforeSuffix = (edgeOut ?? "").slice(0, -2);
    const lastCode = beforeSuffix.charCodeAt(beforeSuffix.length - 1);
    expect(lastCode < 0xd800 || lastCode > 0xdbff).toBe(true);

    // Provider-level error classification vs normal agent/tool errors.
    expect(isProviderLevelError("Error 429: quota exhausted for account")).toBe(true);
    expect(isProviderLevelError("rate_limit_exceeded: too many requests")).toBe(true);
    expect(isProviderLevelError("Your Claude session expired. Run claude to re-authenticate")).toBe(
      true,
    );
    expect(isProviderLevelError("HTTP 503 service temporarily unavailable")).toBe(true);
    expect(isProviderLevelError("vitest assertion failed: expected 1 to be 2")).toBe(false);
    expect(isProviderLevelError("git push rejected: non-fast-forward")).toBe(false);

    expect(bbRunner.admitOptions({ failoverCooldownMs: 60_000 })).toEqual({
      ok: true,
      value: { failoverCooldownMs: 60_000 },
    });
    expect(bbRunner.admitOptions({ failoverCooldownMs: 0 })).toMatchObject({ ok: false });
  });

  it("D2 Test 1: hot-switches architect account/provider in-worktree with truncated output handoff and child reparenting", () => {
    const box = createWorkspaceBox();
    try {
      const remote = box.origin("app");
      const baseAccounts = [
        {
          id: "claude-1",
          provider: "acp-claude-1",
          defaultModel: "claude-opus-4-6",
          defaultEffort: "high",
          providerOptions: { mode: "bypassPermissions" },
          enabled: true,
        },
        {
          id: "claude-2",
          provider: "acp-claude-2",
          defaultModel: "claude-opus-4-6",
          defaultEffort: "high",
          providerOptions: { mode: "bypassPermissions" },
          enabled: true,
        },
      ];
      const rulesFor = (preferAccount: string) => ({
        areas: ["web"],
        projects: {
          storefront: { area: "web", repos: [{ id: "app", remote, defaultBranch: "main" }] },
        },
        accounts: baseAccounts,
        routing: [
          {
            match: { project: "storefront", role: "architect" },
            prefer: { account: preferAccount, model: "claude-opus-4-6", effort: "high" },
            fallback: [{ account: preferAccount === "claude-1" ? "claude-2" : "claude-1" }],
          },
        ],
      });
      const architectSeat = {
        installation: "acme",
        seat: "s-arch",
        role: "architect",
        binding: { kind: "field", field: "project", value: "storefront" } as const,
      };

      // Initial wake spawns on claude-1 and prepares worktree.
      const woke1 = bbRunner.wake(
        { seat: architectSeat, prompt: "Initial architecture pass", options: { project: "p1" } },
        box.powers({ rules: rulesFor("claude-1") }),
      );
      expect(woke1.ref).toBe("thread-1");
      expect(woke1.holder).toMatchObject({
        account: "claude-1",
        routedPrefer: "claude-1",
        provider: "acp-claude-1",
        model: "claude-opus-4-6",
        effort: "high",
      });
      const worktreeDir = join(box.roots.workspaces, "s-arch", "app");
      writeFileSync(join(worktreeDir, "uncommitted-notes.md"), "keep-me-intact\n", "utf8");

      // Config reloads: architect prefer switches claude-1 -> claude-2.
      const calls2: WorldProcessRequest[] = [];
      const hugeOutput = "Architecture decision summary line.\n".repeat(120);
      const basePowers2 = box.powers({
        rules: rulesFor("claude-2"),
        seats: [
          {
            id: "s-arch",
            role: "architect",
            phase: "active",
            binding: { kind: "field", field: "project", value: "storefront" },
            eligibleFor: [],
            labels: {},
            holder: Object.fromEntries(
              Object.entries(woke1.holder ?? {}).filter(
                (e): e is [string, string] => typeof e[1] === "string",
              ),
            ),
          },
        ],
      });
      const powers2: WorldPowers = {
        ...basePowers2,
        process(req) {
          if (req.executable === "git" || req.executable === "rmdir") {
            throw new Error("hot migration must NEVER invoke gitWorkspace prepare/remove");
          }
          calls2.push(req);
          const [group, sub] = req.args ?? [];
          if (group === "provider" && sub === "list") {
            return processResult(
              0,
              JSON.stringify([
                { id: "acp-claude-1", available: true },
                { id: "acp-claude-2", available: true },
              ]),
            );
          }
          if (group === "thread" && sub === "output") {
            return processResult(0, hugeOutput);
          }
          if (group === "thread" && sub === "spawn") {
            return processResult(0, JSON.stringify({ id: "thread-2" }));
          }
          if (group === "thread" && sub === "list") {
            return processResult(
              0,
              JSON.stringify([
                {
                  id: "child-live",
                  parentThreadId: "thread-1",
                  status: "active",
                  archivedAt: null,
                },
                { id: "child-done", parentThreadId: "thread-1", archivedAt: 1796000000000 },
              ]),
            );
          }
          return processResult(0, '{"ok":true}');
        },
      };

      const woke2 = bbRunner.wake(
        {
          seat: architectSeat,
          prompt: "Design new outcome",
          ref: "thread-1",
          options: { project: "p1" },
        },
        powers2,
      );
      expect(woke2.ref).toBe("thread-2");
      expect(woke2.state).toBe("working");
      expect(woke2.holder).toMatchObject({
        thread: "thread-2",
        account: "claude-2",
        routedPrefer: "claude-2",
        provider: "acp-claude-2",
        model: "claude-opus-4-6",
        effort: "high",
        rotationCount: "1",
        pollThread: "thread-2",
        pollLastSeq: "-1",
        pollUpdatedAt: "(none)",
      });

      const ops = calls2.map((c) => `${c.args?.[0]} ${c.args?.[1]}`);
      expect(ops).not.toContain("thread tell");
      expect(ops).toEqual([
        "provider list",
        "thread output",
        "thread spawn",
        "thread list",
        "thread update",
        "thread stop",
        "thread archive",
      ]);
      const spawnReq = calls2.find((c) => c.args?.[1] === "spawn");
      expect(flagArgOf(spawnReq?.args, "--provider")).toBe("acp-claude-2");
      expect(envArgOf(spawnReq?.args)).toBe(worktreeDir);
      expect(spawnReq?.stdin).toContain("Last reply from the previous thread:");
      expect(spawnReq?.stdin).toContain("Architecture decision summary line.");
      expect(spawnReq?.stdin).toContain("\n…");
      expect(spawnReq?.stdin).toContain("telar show");
      const reparentReq = calls2.find((c) => c.args?.[1] === "update");
      expect(reparentReq?.args).toEqual([
        "thread",
        "update",
        "child-live",
        "--parent-thread",
        "thread-2",
        "--json",
      ]);
      expect(readFileSync(join(worktreeDir, "uncommitted-notes.md"), "utf8")).toBe(
        "keep-me-intact\n",
      );
    } finally {
      box.cleanup();
    }
  });

  it("D2 Test 2: updates model and effort in-place via bb thread update with zero thread rotations", () => {
    const rules = {
      areas: ["web"],
      projects: { storefront: { area: "web", repos: [] } },
      accounts: [{ id: "claude-1", provider: "acp-claude-1", enabled: true }],
      routing: [
        {
          match: { project: "storefront", role: "architect" },
          prefer: { account: "claude-1", model: "sonnet", effort: "medium" },
        },
      ],
    };
    const seat = {
      installation: "acme",
      seat: "s-arch",
      role: "architect",
      binding: { kind: "field", field: "project", value: "storefront" } as const,
    };
    const calls: WorldProcessRequest[] = [];
    const powers: WorldPowers = {
      roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
      read: fakeRead({
        rules,
        seats: [
          {
            id: "s-arch",
            role: "architect",
            phase: "active",
            binding: { kind: "field", field: "project", value: "storefront" },
            eligibleFor: [],
            labels: {},
            holder: {
              runner: "bb",
              thread: "thread-arch-1",
              account: "claude-1",
              routedAccount: "claude-1",
              routedPrefer: "claude-1",
              provider: "acp-claude-1",
              model: "opus",
              routedModel: "opus",
              effort: "high",
              routedEffort: "high",
            },
          },
        ],
      }),
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req) {
        calls.push(req);
        return processResult(0, '{"ok":true}');
      },
    };

    const report = bbRunner.wake(
      {
        seat,
        prompt: "Review updated constraints",
        ref: "thread-arch-1",
        options: { project: "p1" },
      },
      powers,
    );
    expect(report.ref).toBe("thread-arch-1");
    expect(report.state).toBe("working");
    expect(report.holder).toMatchObject({
      account: "claude-1",
      provider: "acp-claude-1",
      model: "sonnet",
      effort: "medium",
      routedModel: "sonnet",
      routedEffort: "medium",
    });
    expect(calls.map((c) => c.args)).toEqual([
      [
        "thread",
        "update",
        "thread-arch-1",
        "--model",
        "sonnet",
        "--reasoning-level",
        "medium",
        "--json",
      ],
      ["thread", "tell", "thread-arch-1", "--mode", "queue", "--message-file", "-"],
    ]);
  });

  it("D2 Test 3: blind reviewer resolves updated routing from unfiltered powers.read.rules()", () => {
    const box = createWorkspaceBox();
    try {
      const remote = box.origin("app");
      const rules = {
        areas: ["web"],
        projects: {
          storefront: { area: "web", repos: [{ id: "app", remote, defaultBranch: "main" }] },
        },
        accounts: [
          { id: "claude-1", provider: "acp-claude-1", enabled: true },
          {
            id: "claude-2",
            provider: "acp-claude-2",
            defaultModel: "claude-sonnet-4-6",
            defaultEffort: "high",
            enabled: true,
          },
        ],
        routing: [
          { match: {}, prefer: { account: "claude-1" } },
          { match: { role: "reviewer" }, prefer: { account: "claude-2" } },
        ],
      };
      // Blind reading case only exposes project/round/head (no parent outcome or sibling seats).
      const blindCase = makeCase("c-reading-1", "reading", {
        project: "storefront",
        reader: "reviewer",
        round: "r1",
        head: "deadbeef",
      });
      const reviewerSeat = {
        installation: "acme",
        seat: "s-rev-1",
        role: "reviewer",
        binding: { kind: "case", case_id: "c-reading-1" } as const,
      };
      const woke = bbRunner.wake(
        { seat: reviewerSeat, prompt: "Cold review", options: { project: "p1" } },
        box.powers({ rules, cases: [blindCase] }),
      );
      const spawnCall = box.bbCalls.find((c) => c.args?.[1] === "spawn");
      expect(flagArgOf(spawnCall?.args, "--provider")).toBe("acp-claude-2");
      expect(flagArgOf(spawnCall?.args, "--model")).toBe("claude-sonnet-4-6");
      expect(flagArgOf(spawnCall?.args, "--reasoning-level")).toBe("high");
      expect(woke.holder).toMatchObject({
        account: "claude-2",
        routedPrefer: "claude-2",
        provider: "acp-claude-2",
        model: "claude-sonnet-4-6",
        effort: "high",
      });
    } finally {
      box.cleanup();
    }
  });

  it("D2 Test 4: reactive quota failover preserves USD & worktree, stays sticky after cooldown, and raises NO_ELIGIBLE_ACCOUNT on exhaustion", () => {
    const box = createWorkspaceBox();
    try {
      const remote = box.origin("app");
      const makeRules = (neonEnabled = true) => ({
        areas: ["web"],
        projects: {
          storefront: { area: "web", repos: [{ id: "app", remote, defaultBranch: "main" }] },
        },
        accounts: [
          {
            id: "claude-1",
            provider: "acp-claude-1",
            defaultModel: "claude-opus-4-6",
            enabled: true,
          },
          {
            id: "neon",
            provider: "acp-antigravity",
            defaultModel: "gemini-4-neon",
            enabled: neonEnabled,
          },
        ],
        routing: [
          {
            match: { project: "storefront", role: "builder" },
            prefer: { account: "claude-1" },
            fallback: [{ account: "neon" }],
          },
        ],
      });
      const outcome = makeCase("c-build-1", "outcome", { project: "storefront", title: "Ship it" });
      const seat = {
        installation: "acme",
        seat: "s-bld-1",
        role: "builder",
        binding: { kind: "case", case_id: "c-build-1" } as const,
      };
      const woke1 = bbRunner.wake(
        { seat, prompt: "Build feature", options: { project: "p1", failoverCooldownMs: 60_000 } },
        box.powers({ rules: makeRules(), cases: [outcome] }),
      );
      const worktreeDir = join(box.roots.workspaces, "s-bld-1", "app");
      writeFileSync(join(worktreeDir, "wip.ts"), "export const wip = 1;\n", "utf8");
      let holder: Record<string, string> = Object.fromEntries(
        Object.entries(woke1.holder ?? {}).filter(
          (e): e is [string, string] => typeof e[1] === "string",
        ),
      );
      const mergeHolder = (next: Readonly<Record<string, string | undefined>> | undefined) => {
        if (next === undefined) return;
        for (const [k, v] of Object.entries(next)) {
          if (typeof v === "string" && v.length > 0) holder[k] = v;
        }
      };

      const makePowersAt = (
        atIso: string,
        rulesObj: unknown,
        handler: (req: WorldProcessRequest) => WorldProcessResult,
      ): WorldPowers => ({
        roots: box.roots,
        read: fakeRead({
          rules: rulesObj,
          cases: [outcome],
          seats: [
            {
              id: "s-bld-1",
              role: "builder",
              phase: "active",
              binding: { kind: "case", case: "c-build-1" },
              eligibleFor: ["c-build-1"],
              labels: {},
              holder,
            },
          ],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req) {
          if (req.executable === "git" || req.executable === "rmdir") {
            throw new Error("failover must NEVER remove or recreate worktree");
          }
          const res = handler(req);
          return { ...res, startedAt: atIso, endedAt: atIso };
        },
      });

      // Step 1: pollBb sees status="error" with quota error + completed turn 1 ($1.25) -> returns state="idle", work=[$1.25], failedAccounts={"claude-1": ...}.
      const t0 = "2026-12-01T10:00:00.000Z";
      const polled = bbRunner.poll(
        { ref: woke1.ref, options: { project: "p1", failoverCooldownMs: 60_000 } },
        makePowersAt(t0, makeRules(), (req) => {
          const [group, sub] = req.args ?? [];
          if (group === "thread" && sub === "show") {
            return timedResult(
              t0,
              0,
              JSON.stringify({
                thread: {
                  id: woke1.ref,
                  status: "error",
                  providerId: "acp-claude-1",
                  archivedAt: null,
                  deletedAt: null,
                  updatedAt: 1796119200000,
                  error: "HTTP 429 quota exhausted on claude-1",
                },
              }),
            );
          }
          if (group === "thread" && sub === "log") {
            return timedResult(
              t0,
              0,
              JSON.stringify([
                {
                  id: "e1",
                  seq: 1,
                  type: "turn/started",
                  createdAt: "2026-12-01T09:59:00.000Z",
                  scope: { turnId: "turn-1" },
                },
                {
                  id: "e2",
                  seq: 2,
                  type: "turn/usage",
                  createdAt: "2026-12-01T09:59:30.000Z",
                  scope: { turnId: "turn-1" },
                  data: { inputTokens: 1000, outputTokens: 200, costUsd: 1.25 },
                },
                {
                  id: "e3",
                  seq: 3,
                  type: "turn/completed",
                  createdAt: "2026-12-01T09:59:40.000Z",
                  scope: { turnId: "turn-1" },
                  data: { status: "completed" },
                },
              ]),
            );
          }
          return timedResult(t0, 0, "{}");
        }),
      );
      expect(polled.state).toBe("idle");
      expect(polled.work?.[0]?.evidence?.readings?.["usd"]).toBe(1.25);
      expect(polled.holder?.["failedAccounts"]).toBe(
        JSON.stringify({ "claude-1": "2026-12-01T10:01:00.000Z" }),
      );
      expect(existsSync(join(worktreeDir, "wip.ts"))).toBe(true);
      mergeHolder(polled.holder);

      // Step 2: wakeBb during cooldown rotates to fallback "neon" in same worktree.
      const t1 = "2026-12-01T10:00:30.000Z";
      const failoverCalls: WorldProcessRequest[] = [];
      const woke2 = bbRunner.wake(
        {
          seat,
          prompt: "Continue on fallback",
          ref: woke1.ref,
          options: { project: "p1", failoverCooldownMs: 60_000 },
        },
        makePowersAt(t1, makeRules(), (req) => {
          failoverCalls.push(req);
          const [group, sub] = req.args ?? [];
          if (group === "provider" && sub === "list") {
            return timedResult(
              t1,
              0,
              JSON.stringify([
                { id: "acp-claude-1", available: true },
                { id: "acp-antigravity", available: true },
              ]),
            );
          }
          if (group === "thread" && sub === "spawn") {
            return timedResult(t1, 0, JSON.stringify({ id: "thread-neon-2" }));
          }
          if (group === "thread" && sub === "list") return timedResult(t1, 0, "[]");
          return timedResult(t1, 0, '{"ok":true}');
        }),
      );
      expect(woke2.ref).toBe("thread-neon-2");
      expect(woke2.holder).toMatchObject({
        account: "neon",
        routedPrefer: "claude-1",
        provider: "acp-antigravity",
        model: "gemini-4-neon",
      });
      const neonSpawn = failoverCalls.find((c) => c.args?.[1] === "spawn");
      expect(flagArgOf(neonSpawn?.args, "--provider")).toBe("acp-antigravity");
      expect(envArgOf(neonSpawn?.args)).toBe(worktreeDir);
      mergeHolder(woke2.holder);

      // Step 3: wakeBb AFTER cooldown expires stays sticky on "neon" with ZERO bb provider list calls and prunes expired cooldown.
      const t2 = "2026-12-01T10:05:00.000Z";
      const stickyCalls: WorldProcessRequest[] = [];
      const woke3 = bbRunner.wake(
        {
          seat,
          prompt: "Follow up after cooldown",
          ref: "thread-neon-2",
          options: { project: "p1", failoverCooldownMs: 60_000 },
        },
        makePowersAt(t2, makeRules(), (req) => {
          stickyCalls.push(req);
          return timedResult(t2, 0, '{"ok":true}');
        }),
      );
      expect(woke3.ref).toBe("thread-neon-2");
      expect(woke3.state).toBe("working");
      expect(woke3.holder?.["failedAccounts"]).toBe("{}");
      expect(stickyCalls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual(["thread tell"]);
      mergeHolder(woke3.holder);

      // Step 4: Exhaustion (claude-1 in cooldown + neon disabled) throws NO_ELIGIBLE_ACCOUNT without deleting worktree.
      holder["failedAccounts"] = JSON.stringify({ "claude-1": "2026-12-01T10:15:00.000Z" });
      const t3 = "2026-12-01T10:06:00.000Z";
      let thrown: unknown;
      try {
        bbRunner.wake(
          {
            seat,
            prompt: "Exhausted wake",
            ref: "thread-neon-2",
            options: { project: "p1", failoverCooldownMs: 60_000 },
          },
          makePowersAt(t3, makeRules(false), (req) => {
            const [group, sub] = req.args ?? [];
            if (group === "provider" && sub === "list") {
              return timedResult(t3, 0, '[{"id":"acp-claude-1","available":true}]');
            }
            return timedResult(t3, 0, "{}");
          }),
        );
      } catch (err) {
        thrown = err;
      }
      expect(thrown).toBeInstanceOf(RunnerError);
      expect(thrown instanceof RunnerError ? thrown.code : undefined).toBe("NO_ELIGIBLE_ACCOUNT");
      expect(existsSync(join(worktreeDir, "wip.ts"))).toBe(true);
      expect(readFileSync(join(worktreeDir, "wip.ts"), "utf8")).toBe("export const wip = 1;\n");
    } finally {
      box.cleanup();
    }
  });

  it("D2: skips unavailable or omitted providers from bb provider list --all --json, fails soft on probe error, and fails over immediately on tell error", () => {
    const rules = {
      areas: ["web"],
      projects: {},
      accounts: [
        { id: "acct-a", provider: "acp-a", defaultModel: "m-a", enabled: true },
        { id: "acct-b", provider: "acp-b", defaultModel: "m-b", enabled: true },
      ],
      routing: [
        {
          match: { role: "chief-of-staff" },
          prefer: { account: "acct-a" },
          fallback: [{ account: "acct-b" }],
        },
      ],
    };
    const seat = {
      installation: "acme",
      seat: "s-cos",
      role: "chief-of-staff",
      binding: { kind: "all" } as const,
    };

    const runSpawnWithProbe = (probeResult: WorldProcessResult) => {
      const calls: WorldProcessRequest[] = [];
      const powers: WorldPowers = {
        roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
        read: fakeRead({ rules }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req) {
          calls.push(req);
          const [g, s] = req.args ?? [];
          if (g === "provider" && s === "list") return probeResult;
          if (g === "thread" && s === "section")
            return processResult(0, '[{"id":"sec1","name":"web"}]');
          if (g === "thread" && s === "spawn") return processResult(0, '{"id":"thread-b"}');
          return processResult(0, "{}");
        },
      };
      return {
        calls,
        report: bbRunner.wake({ seat, prompt: "Hello", options: { project: "p1" } }, powers),
      };
    };

    // 1a. Explicit available: false skips acct-a and picks fallback acct-b (using --all --json).
    const explicitFalse = runSpawnWithProbe(
      processResult(
        0,
        JSON.stringify([
          { id: "acp-a", available: false },
          { id: "acp-b", available: true },
        ]),
      ),
    );
    expect(explicitFalse.calls[0]?.args).toEqual(["provider", "list", "--all", "--json"]);
    expect(explicitFalse.report.holder).toMatchObject({
      account: "acct-b",
      routedPrefer: "acct-a",
      provider: "acp-b",
      model: "m-b",
    });

    // 1b. Preferred provider omitted from a successful inventory is treated as unavailable -> picks fallback acct-b.
    const omittedFromInventory = runSpawnWithProbe(
      processResult(0, JSON.stringify([{ id: "acp-b", available: true }])),
    );
    expect(omittedFromInventory.report.holder).toMatchObject({
      account: "acct-b",
      provider: "acp-b",
    });

    // 1c. Failed probe (non-zero exit or malformed JSON) fails soft and keeps preferred acct-a.
    expect(runSpawnWithProbe(processResult(1, "", "bb daemon busy")).report.holder).toMatchObject({
      account: "acct-a",
      provider: "acp-a",
    });
    expect(runSpawnWithProbe(processResult(0, "not-json")).report.holder).toMatchObject({
      account: "acct-a",
      provider: "acp-a",
    });

    // 2. Reactive tell failure (HTTP 429) immediately rotates to fallback acct-b and records cooldown.
    const tellFailCalls: WorldProcessRequest[] = [];
    const tellFailPowers: WorldPowers = {
      roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
      read: fakeRead({
        rules,
        seats: [
          {
            id: "s-cos",
            role: "chief-of-staff",
            phase: "active",
            binding: { kind: "all" },
            eligibleFor: [],
            labels: {},
            holder: {
              runner: "bb",
              thread: "thread-a",
              account: "acct-a",
              routedAccount: "acct-a",
              routedPrefer: "acct-a",
              provider: "acp-a",
              model: "m-a",
              routedModel: "m-a",
            },
          },
        ],
      }),
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req) {
        tellFailCalls.push(req);
        const [g, s] = req.args ?? [];
        if (g === "thread" && s === "tell") {
          return processResult(1, "", "HTTP 429 rate limit exceeded");
        }
        if (g === "provider" && s === "list") {
          return processResult(
            0,
            JSON.stringify([
              { id: "acp-a", available: true },
              { id: "acp-b", available: true },
            ]),
          );
        }
        if (g === "thread" && s === "output") return processResult(0, "Prior summary.");
        if (g === "thread" && s === "section")
          return processResult(0, '[{"id":"sec1","name":"web"}]');
        if (g === "thread" && s === "spawn") return processResult(0, '{"id":"thread-failover"}');
        if (g === "thread" && s === "list") return processResult(0, "[]");
        return processResult(0, '{"ok":true}');
      },
    };
    const rotated = bbRunner.wake(
      { seat, prompt: "Next order", ref: "thread-a", options: { project: "p1" } },
      tellFailPowers,
    );
    expect(rotated.ref).toBe("thread-failover");
    expect(rotated.holder).toMatchObject({
      account: "acct-b",
      routedPrefer: "acct-a",
      provider: "acp-b",
    });
    expect(rotated.holder?.["failedAccounts"]).toContain("acct-a");
    expect(tellFailCalls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual([
      "thread tell",
      "provider list",
      "thread output",
      "thread section",
      "thread spawn",
      "thread list",
      "thread stop",
      "thread archive",
    ]);
  });

  it("D2 F1/F3/F4 regressions: fails closed on allowedAreas: [] or unresolved area, deduplicates unchanged poll errors after cooldown expiry, and rotates same-account when model/effort overrides are removed", () => {
    // F1: allowedAreas: [] allows zero areas, and restricted account fails closed when seat area is unresolved (multi-area chief-of-staff).
    const multiAreaRules = {
      areas: ["web", "infra"],
      projects: { storefront: { area: "web", repos: [] } },
      accounts: [
        { id: "zero-areas", provider: "acp-zero", enabled: true, allowedAreas: [] },
        { id: "infra-only", provider: "acp-infra", enabled: true, allowedAreas: ["infra"] },
        { id: "global-acct", provider: "acp-global", enabled: true },
      ],
      routing: [
        {
          match: { role: "chief-of-staff" },
          prefer: { account: "zero-areas" },
          fallback: [{ account: "infra-only" }, { account: "global-acct" }],
        },
        {
          match: { project: "storefront", role: "architect" },
          prefer: { account: "zero-areas" },
        },
      ],
    };
    const decodedMulti = readAdoptedRoutingRules(fakeRead({ rules: multiAreaRules }));
    expect(decodedMulti.accounts.get("zero-areas")?.allowedAreas).toEqual([]);

    const cosSeat = {
      installation: "acme",
      seat: "s-cos",
      role: "chief-of-staff",
      binding: { kind: "all" } as const,
    };
    const multiAreaPowers: WorldPowers = {
      roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
      read: fakeRead({ rules: multiAreaRules }),
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req) {
        const [g, s] = req.args ?? [];
        if (g === "provider" && s === "list") {
          return processResult(
            0,
            JSON.stringify([
              { id: "acp-zero", available: true },
              { id: "acp-infra", available: true },
              { id: "acp-global", available: true },
            ]),
          );
        }
        if (g === "thread" && s === "section")
          return processResult(0, '[{"id":"s1","name":"acme"}]');
        if (g === "thread" && s === "spawn") return processResult(0, '{"id":"thread-f1"}');
        return processResult(0, '{"ok":true}');
      },
    };
    // Chief-of-staff in 2-area installation has unresolved area -> skips both zero-areas and infra-only, selects global-acct.
    const cosWoke = bbRunner.wake(
      { seat: cosSeat, prompt: "Hi", options: { project: "p1" } },
      multiAreaPowers,
    );
    expect(cosWoke.holder).toMatchObject({ account: "global-acct", provider: "acp-global" });

    // Architect in area "web" routed only to zero-areas (allowedAreas: []) -> fails closed with NO_ELIGIBLE_ACCOUNT.
    const archSeat = {
      installation: "acme",
      seat: "s-arch",
      role: "architect",
      binding: { kind: "field", field: "project", value: "storefront" } as const,
    };
    let f1Err: unknown;
    try {
      bbRunner.wake(
        { seat: archSeat, prompt: "Design", options: { project: "p1" } },
        multiAreaPowers,
      );
    } catch (err) {
      f1Err = err;
    }
    expect(f1Err).toBeInstanceOf(RunnerError);
    expect(f1Err instanceof RunnerError ? f1Err.code : undefined).toBe("NO_ELIGIBLE_ACCOUNT");
    expect(f1Err instanceof Error ? f1Err.message : "").toContain(
      "zero-areas(disallowed-area:web)",
    );

    // F3: Unchanged poll error after cooldown expires must NOT renew failedAccounts, while new failure evidence does.
    let errHolder: Record<string, string> = {
      runner: "bb",
      thread: "thread-err",
      account: "claude-1",
      routedAccount: "claude-1",
      provider: "acp-claude-1",
    };
    const mergeErr = (next: Readonly<Record<string, string | undefined>> | undefined) => {
      if (next === undefined) return;
      for (const [k, v] of Object.entries(next)) {
        if (typeof v === "string" && v.length > 0) errHolder[k] = v;
      }
    };
    const pollErrAt = (atIso: string, updatedAt: number, logCallsOut: WorldProcessRequest[]) =>
      bbRunner.poll(
        { ref: "thread-err", options: { project: "p1", failoverCooldownMs: 60_000 } },
        {
          roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
          read: fakeRead({
            seats: [
              {
                id: "s-err",
                role: "builder",
                phase: "active",
                binding: { kind: "all" },
                eligibleFor: [],
                labels: {},
                holder: errHolder,
              },
            ],
          }),
          files: fakeFiles(),
          network() {
            throw new Error("no network");
          },
          process(req) {
            const [g, s] = req.args ?? [];
            if (g === "thread" && s === "show") {
              return timedResult(
                atIso,
                0,
                JSON.stringify({
                  thread: {
                    id: "thread-err",
                    status: "error",
                    providerId: "acp-claude-1",
                    archivedAt: null,
                    deletedAt: null,
                    updatedAt,
                    error: "HTTP 429 quota exhausted",
                  },
                }),
              );
            }
            if (g === "thread" && s === "log") {
              logCallsOut.push(req);
              return timedResult(atIso, 0, "[]");
            }
            return timedResult(atIso, 0, "{}");
          },
        },
      );

    const logCalls1: WorldProcessRequest[] = [];
    const p1 = pollErrAt("2026-12-01T10:00:00.000Z", 1796119200000, logCalls1);
    expect(p1.holder?.["failedAccounts"]).toBe(
      JSON.stringify({ "claude-1": "2026-12-01T10:01:00.000Z" }),
    );
    expect(p1.holder?.["pollFailedEvidence"]).toBe("thread-err|1796119200000|-1");
    mergeErr(p1.holder);

    // 5 minutes later (AFTER cooldown expired!), same unchanged updatedAt=1796119200000 -> must NOT renew cooldown or call log.
    const logCalls2: WorldProcessRequest[] = [];
    const p2 = pollErrAt("2026-12-01T10:05:00.000Z", 1796119200000, logCalls2);
    expect(p2.holder).toBeUndefined();
    expect(logCalls2).toHaveLength(0);

    // New failure evidence (updatedAt advanced) -> DOES record a fresh cooldown.
    const logCalls3: WorldProcessRequest[] = [];
    const p3 = pollErrAt("2026-12-01T10:06:00.000Z", 1796119560000, logCalls3);
    expect(p3.holder?.["failedAccounts"]).toBe(
      JSON.stringify({ "claude-1": "2026-12-01T10:07:00.000Z" }),
    );
    expect(p3.holder?.["pollFailedEvidence"]).toBe("thread-err|1796119560000|-1");

    // F4: Removing a previously routed model/effort override triggers same-account rotation clearing the stale override;
    // leaving routedModel: "(none)" with a transcript-discovered holder.model must NOT trigger rotation.
    const clearOverrideRules = {
      areas: ["web"],
      projects: {},
      accounts: [{ id: "claude-1", provider: "acp-claude-1", enabled: true }],
      routing: [{ match: { role: "chief-of-staff" }, prefer: { account: "claude-1" } }],
    };
    const clearCalls: WorldProcessRequest[] = [];
    const clearPowers: WorldPowers = {
      roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
      read: fakeRead({
        rules: clearOverrideRules,
        seats: [
          {
            id: "s-cos",
            role: "chief-of-staff",
            phase: "active",
            binding: { kind: "all" },
            eligibleFor: [],
            labels: {},
            holder: {
              runner: "bb",
              thread: "thread-old-override",
              account: "claude-1",
              routedAccount: "claude-1",
              routedPrefer: "claude-1",
              provider: "acp-claude-1",
              model: "opus",
              routedModel: "opus",
              effort: "high",
              routedEffort: "high",
            },
          },
        ],
      }),
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req) {
        clearCalls.push(req);
        const [g, s] = req.args ?? [];
        if (g === "provider" && s === "list") {
          return processResult(0, JSON.stringify([{ id: "acp-claude-1", available: true }]));
        }
        if (g === "thread" && s === "section")
          return processResult(0, '[{"id":"s1","name":"web"}]');
        if (g === "thread" && s === "spawn")
          return processResult(0, '{"id":"thread-clean-override"}');
        if (g === "thread" && s === "list") return processResult(0, "[]");
        return processResult(0, '{"ok":true}');
      },
    };
    const clearedReport = bbRunner.wake(
      {
        seat: cosSeat,
        prompt: "No overrides now",
        ref: "thread-old-override",
        options: { project: "p1" },
      },
      clearPowers,
    );
    expect(clearedReport.ref).toBe("thread-clean-override");
    expect(clearedReport.holder).toMatchObject({
      account: "claude-1",
      provider: "acp-claude-1",
      model: "(none)",
      routedModel: "(none)",
      effort: "(none)",
      routedEffort: "(none)",
    });
    const clearedSpawn = clearCalls.find((c) => c.args?.[1] === "spawn");
    expect(clearedSpawn?.args).not.toContain("--model");
    expect(clearedSpawn?.args).not.toContain("--reasoning-level");
    expect(clearedSpawn?.stdin).toContain("override-cleared:model+effort");

    // When routedModel/routedEffort are already "(none)" and transcript populated holder.model, stay in-place with 0 rotations.
    const transcriptOnlyCalls: WorldProcessRequest[] = [];
    const transcriptOnlyPowers: WorldPowers = {
      roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
      read: fakeRead({
        rules: clearOverrideRules,
        seats: [
          {
            id: "s-cos",
            role: "chief-of-staff",
            phase: "active",
            binding: { kind: "all" },
            eligibleFor: [],
            labels: {},
            holder: {
              runner: "bb",
              thread: "thread-clean-override",
              account: "claude-1",
              routedAccount: "claude-1",
              routedPrefer: "claude-1",
              provider: "acp-claude-1",
              model: "claude-opus-4-6-20260101",
              routedModel: "(none)",
              routedEffort: "(none)",
            },
          },
        ],
      }),
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req) {
        transcriptOnlyCalls.push(req);
        return processResult(0, '{"ok":true}');
      },
    };
    const stayReport = bbRunner.wake(
      {
        seat: cosSeat,
        prompt: "Stay put",
        ref: "thread-clean-override",
        options: { project: "p1" },
      },
      transcriptOnlyPowers,
    );
    expect(stayReport).toEqual({ ref: "thread-clean-override", state: "working" });
    expect(transcriptOnlyCalls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual([
      "thread tell",
    ]);

    // F3-R2: When current account A is disabled and the only remaining candidate B has an expired
    // cooldown stored in holder.failedAccounts (until 10:15), waking at 10:16 probes bb provider list
    // for nowMs, prunes B's expired cooldown, and rotates cleanly to B instead of throwing NO_ELIGIBLE_ACCOUNT.
    const expiredFallbackRules = {
      areas: ["web"],
      projects: {},
      accounts: [
        { id: "acct-a", provider: "acp-a", enabled: false },
        { id: "acct-b", provider: "acp-b", defaultModel: "m-b", enabled: true },
      ],
      routing: [
        {
          match: { role: "chief-of-staff" },
          prefer: { account: "acct-b" },
          fallback: [{ account: "acct-a" }],
        },
      ],
    };
    const expiredFallbackCalls: WorldProcessRequest[] = [];
    const wakeAt1016 = "2026-12-01T10:16:00.000Z";
    const expiredFallbackReport = bbRunner.wake(
      { seat: cosSeat, prompt: "Rotate back to B", ref: "thread-on-a", options: { project: "p1" } },
      {
        roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
        read: fakeRead({
          rules: expiredFallbackRules,
          seats: [
            {
              id: "s-cos",
              role: "chief-of-staff",
              phase: "active",
              binding: { kind: "all" },
              eligibleFor: [],
              labels: {},
              holder: {
                runner: "bb",
                thread: "thread-on-a",
                account: "acct-a",
                routedAccount: "acct-a",
                routedPrefer: "acct-b",
                provider: "acp-a",
                failedAccounts: JSON.stringify({ "acct-b": "2026-12-01T10:15:00.000Z" }),
              },
            },
          ],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req) {
          expiredFallbackCalls.push(req);
          const [g, s] = req.args ?? [];
          if (g === "provider" && s === "list") {
            return timedResult(wakeAt1016, 0, JSON.stringify([{ id: "acp-b", available: true }]));
          }
          if (g === "thread" && s === "section") {
            return timedResult(wakeAt1016, 0, '[{"id":"s1","name":"web"}]');
          }
          if (g === "thread" && s === "spawn") {
            return timedResult(wakeAt1016, 0, '{"id":"thread-back-on-b"}');
          }
          if (g === "thread" && s === "list") return timedResult(wakeAt1016, 0, "[]");
          return timedResult(wakeAt1016, 0, '{"ok":true}');
        },
      },
    );
    expect(expiredFallbackReport.ref).toBe("thread-back-on-b");
    expect(expiredFallbackReport.holder).toMatchObject({
      account: "acct-b",
      routedPrefer: "acct-b",
      provider: "acp-b",
      model: "m-b",
      failedAccounts: "{}",
    });
    expect(
      expiredFallbackCalls.filter((c) => c.args?.[0] === "provider" && c.args?.[1] === "list"),
    ).toHaveLength(1);
  });

  it("matches topicKind routing rules for subject, person, and ritual conversations", () => {
    const adopted = readAdoptedRoutingRules(
      fakeRead({
        rules: {
          areas: ["home"],
          projects: {},
          accounts: [
            { id: "acct-subject", provider: "acp-claude", defaultModel: "sonnet", enabled: true },
            { id: "acct-person", provider: "acp-codex", defaultModel: "gpt-person", enabled: true },
            { id: "acct-ritual", provider: "acp-gemini", defaultModel: "flash", enabled: true },
          ],
          routing: [
            {
              match: { area: "home", topicKind: "person", role: "topic" },
              prefer: { account: "acct-person" },
            },
            {
              match: { area: "home", topicKind: "ritual", role: "topic" },
              prefer: { account: "acct-ritual" },
            },
            {
              match: { area: "home", topicKind: "subject", role: "topic" },
              prefer: { account: "acct-subject" },
            },
          ],
        },
      }),
    );

    const kinds = [
      {
        kind: "subject",
        caseId: "c-000101",
        expectedAccount: "acct-subject",
        expectedProvider: "acp-claude",
      },
      {
        kind: "person",
        caseId: "c-000102",
        expectedAccount: "acct-person",
        expectedProvider: "acp-codex",
      },
      {
        kind: "ritual",
        caseId: "c-000103",
        expectedAccount: "acct-ritual",
        expectedProvider: "acp-gemini",
      },
    ] as const;

    for (const entry of kinds) {
      const seat = {
        installation: "home",
        seat: `s-${entry.kind}`,
        role: "topic",
        binding: { kind: "case" as const, case_id: entry.caseId },
      };
      const read = fakeRead({
        rules: {
          areas: ["home"],
          projects: {},
          accounts: [
            { id: "acct-subject", provider: "acp-claude", defaultModel: "sonnet", enabled: true },
            { id: "acct-person", provider: "acp-codex", defaultModel: "gpt-person", enabled: true },
            { id: "acct-ritual", provider: "acp-gemini", defaultModel: "flash", enabled: true },
          ],
          routing: [
            {
              match: { area: "home", topicKind: "person", role: "topic" },
              prefer: { account: "acct-person" },
            },
            {
              match: { area: "home", topicKind: "ritual", role: "topic" },
              prefer: { account: "acct-ritual" },
            },
            {
              match: { area: "home", topicKind: "subject", role: "topic" },
              prefer: { account: "acct-subject" },
            },
          ],
        },
        cases: [
          makeCase(entry.caseId, "conversation", {
            kind: entry.kind,
            area: "home",
            title: `Topic ${entry.kind}`,
          }),
        ],
      });
      expect(resolveSeatRouteContext(seat, adopted, { read })).toEqual({
        role: "topic",
        area: "home",
        topicKind: entry.kind,
      });
      const spawnCalls: WorldProcessRequest[] = [];
      const report = bbRunner.wake(
        { seat, prompt: "Start topic", options: { project: "p-home" } },
        {
          roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
          read,
          files: fakeFiles(),
          network() {
            throw new Error("no network");
          },
          process(req) {
            spawnCalls.push(req);
            const [g, s] = req.args ?? [];
            if (g === "provider" && s === "list") {
              return processResult(
                0,
                JSON.stringify([
                  { id: "acp-claude", available: true },
                  { id: "acp-codex", available: true },
                  { id: "acp-gemini", available: true },
                ]),
              );
            }
            if (g === "thread" && s === "section")
              return processResult(0, '[{"id":"s1","name":"home"}]');
            if (g === "thread" && s === "spawn")
              return processResult(0, `{"id":"thread-${entry.kind}"}`);
            return processResult(0, "{}");
          },
        },
      );
      expect(report.holder).toMatchObject({
        account: entry.expectedAccount,
        provider: entry.expectedProvider,
      });
      const spawnReq = spawnCalls.find((c) => c.args?.[0] === "thread" && c.args?.[1] === "spawn");
      expect(flagArgOf(spawnReq?.args, "--provider")).toBe(entry.expectedProvider);
    }
  });

  it("parks idle bb threads once after parkIdleAfterMs, handles post-stop updatedAt bumps, and clears on working", () => {
    const baseUpdatedAt = Date.parse("2026-12-01T10:00:00.000Z");
    const parkIdleAfterMs = 900_000; // 15 minutes
    const showPayload = (o: { status: string; updatedAt: number; error?: string }): string =>
      JSON.stringify({
        thread: {
          id: "thread-park-1",
          projectId: "proj_1",
          environmentId: "env_1",
          providerId: "acp-antigravity",
          title: "acme · chief-of-staff",
          status: o.status,
          parentThreadId: null,
          archivedAt: null,
          deletedAt: null,
          createdAt: baseUpdatedAt - 60_000,
          updatedAt: o.updatedAt,
          ...(o.error !== undefined ? { error: o.error } : {}),
        },
      });
    const seatWithHolder = cosSeatWithHolder;

    // 1. Does not park before parkIdleAfterMs elapses, while working, or when status === "error".
    const callsBefore: WorldProcessRequest[] = [];
    const pollBefore = bbRunner.poll(
      { ref: "thread-park-1", options: { parkIdleAfterMs } },
      {
        roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
        read: fakeRead({
          seats: [
            seatWithHolder({
              runner: "bb",
              thread: "thread-park-1",
              pollThread: "thread-park-1",
              pollUpdatedAt: String(baseUpdatedAt),
            }),
          ],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req) {
          callsBefore.push(req);
          return timedResult(
            "2026-12-01T10:14:59.000Z",
            0,
            showPayload({ status: "idle", updatedAt: baseUpdatedAt }),
          );
        },
      },
    );
    expect(pollBefore).toEqual({ ref: "thread-park-1", state: "idle" });
    expect(callsBefore.map((c) => c.args?.slice(0, 2))).toEqual([["thread", "show"]]);

    const callsWorking: WorldProcessRequest[] = [];
    const pollWorking = bbRunner.poll(
      { ref: "thread-park-1", options: { parkIdleAfterMs } },
      {
        roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
        read: fakeRead({
          seats: [seatWithHolder({ runner: "bb", thread: "thread-park-1" })],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req) {
          callsWorking.push(req);
          return timedResult(
            "2026-12-01T10:30:00.000Z",
            0,
            showPayload({ status: "active", updatedAt: baseUpdatedAt }),
          );
        },
      },
    );
    expect(pollWorking.state).toBe("working");
    expect(callsWorking.map((c) => c.args?.slice(0, 2))).toEqual([["thread", "show"]]);

    const callsError: WorldProcessRequest[] = [];
    const pollError = bbRunner.poll(
      { ref: "thread-park-1", options: { parkIdleAfterMs } },
      {
        roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
        read: fakeRead({
          seats: [
            seatWithHolder({
              runner: "bb",
              thread: "thread-park-1",
              pollThread: "thread-park-1",
              pollUpdatedAt: String(baseUpdatedAt),
            }),
          ],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req) {
          callsError.push(req);
          const [g, s] = req.args ?? [];
          if (g === "thread" && s === "show") {
            return timedResult(
              "2026-12-01T10:30:00.000Z",
              0,
              showPayload({ status: "error", updatedAt: baseUpdatedAt, error: "transient error" }),
            );
          }
          return timedResult("2026-12-01T10:30:00.000Z", 0, "[]");
        },
      },
    );
    expect(pollError.state).toBe("idle");
    expect(callsError.some((c) => c.args?.[1] === "stop")).toBe(false);

    // 2a. Best-effort stop failure: does not fail the poll and does not stamp parkedUpdatedAt.
    const callsStopFail: WorldProcessRequest[] = [];
    const pollStopFail = bbRunner.poll(
      { ref: "thread-park-1", options: { parkIdleAfterMs } },
      {
        roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
        read: fakeRead({
          seats: [
            seatWithHolder({
              runner: "bb",
              thread: "thread-park-1",
              pollThread: "thread-park-1",
              pollUpdatedAt: String(baseUpdatedAt),
            }),
          ],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req) {
          callsStopFail.push(req);
          const [g, s] = req.args ?? [];
          if (g === "thread" && s === "show") {
            return timedResult(
              "2026-12-01T10:15:00.000Z",
              0,
              showPayload({ status: "idle", updatedAt: baseUpdatedAt }),
            );
          }
          return timedResult("2026-12-01T10:15:00.000Z", 1, "", "stop transient failure");
        },
      },
    );
    expect(pollStopFail).toEqual({ ref: "thread-park-1", state: "idle" });
    expect(callsStopFail.map((c) => c.args?.slice(0, 2))).toEqual([
      ["thread", "show"],
      ["thread", "stop"],
    ]);

    // 2b. Parks once after parkIdleAfterMs, handles post-stop updatedAt bump without re-stopping or re-polling log.
    // 2b. Parks once after parkIdleAfterMs; when stop bumps updatedAt and flushes a late turn/usage event,
    // reconciles that flushed usage via bb thread log, advances pollLastSeq, and stamps pollUpdatedAt + parkedUpdatedAt.
    const postStopUpdatedAt = baseUpdatedAt + 900_500;
    let showCount = 0;
    const callsPark: WorldProcessRequest[] = [];
    const pollParked = bbRunner.poll(
      { ref: "thread-park-1", options: { parkIdleAfterMs } },
      {
        roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
        read: fakeRead({
          seats: [
            seatWithHolder({
              runner: "bb",
              thread: "thread-park-1",
              pollThread: "thread-park-1",
              pollUpdatedAt: String(baseUpdatedAt),
              pollLastSeq: "10",
              pollRecentTurns: JSON.stringify([
                {
                  id: "t-prev",
                  startedAt: "2026-12-01T09:59:00.000Z",
                  endedAt: "2026-12-01T10:00:00.000Z",
                  hasFixedUsd: false,
                },
              ]),
            }),
          ],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req) {
          callsPark.push(req);
          const [g, s] = req.args ?? [];
          if (g === "thread" && s === "show") {
            showCount += 1;
            return timedResult(
              "2026-12-01T10:15:00.000Z",
              0,
              showPayload({
                status: "idle",
                updatedAt: showCount === 1 ? baseUpdatedAt : postStopUpdatedAt,
              }),
            );
          }
          if (g === "thread" && s === "log") {
            return timedResult(
              "2026-12-01T10:15:00.000Z",
              0,
              JSON.stringify({
                events: [
                  {
                    id: "e12",
                    seq: 12,
                    type: "turn/usage",
                    threadId: "thread-park-1",
                    createdAt: postStopUpdatedAt,
                    scope: { kind: "turn", turnId: "t-prev" },
                    data: {
                      costUsd: 0.08,
                      inputTokens: 400,
                      outputTokens: 60,
                    },
                  },
                ],
              }),
            );
          }
          return timedResult("2026-12-01T10:15:00.000Z", 0, '{"ok":true}');
        },
      },
    );
    expect(callsPark.map((c) => c.args?.slice(0, 2))).toEqual([
      ["thread", "show"],
      ["thread", "stop"],
      ["thread", "show"],
      ["thread", "log"],
    ]);
    expect(flagArgOf(callsPark[3]?.args, "--after-seq")).toBe("10");
    expect(pollParked.state).toBe("idle");
    expect(pollParked.work).toEqual([
      {
        id: "t-prev:cost:usage:12",
        startedAt: "2026-12-01T09:59:00.000Z",
        endedAt: "2026-12-01T10:00:00.000Z",
        evidence: {
          readings: {
            usd: 0.08,
            "tokens.input": 400,
            "tokens.output": 60,
          },
        },
      },
    ]);
    expect(pollParked.holder).toMatchObject({
      pollThread: "thread-park-1",
      pollLastSeq: "12",
      pollUpdatedAt: String(postStopUpdatedAt),
      parkedUpdatedAt: String(postStopUpdatedAt),
    });

    // Subsequent idle poll with postStopUpdatedAt short-circuits with zero stop and zero log calls.
    const callsAfterPark: WorldProcessRequest[] = [];
    const pollAfterPark = bbRunner.poll(
      { ref: "thread-park-1", options: { parkIdleAfterMs } },
      {
        roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
        read: fakeRead({
          seats: [
            seatWithHolder({
              runner: "bb",
              thread: "thread-park-1",
              pollThread: "thread-park-1",
              pollLastSeq: "12",
              pollUpdatedAt: String(postStopUpdatedAt),
              parkedUpdatedAt: String(postStopUpdatedAt),
            }),
          ],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req) {
          callsAfterPark.push(req);
          return timedResult(
            "2026-12-01T11:00:00.000Z",
            0,
            showPayload({ status: "idle", updatedAt: postStopUpdatedAt }),
          );
        },
      },
    );
    expect(pollAfterPark).toEqual({ ref: "thread-park-1", state: "idle" });
    expect(callsAfterPark.map((c) => c.args?.slice(0, 2))).toEqual([["thread", "show"]]);

    // 2c. When work has not yet been collected for updatedAt, collects work first and then parks on the same pass
    // (and skips extra post-stop log when stop does not bump updatedAt).
    const freshUpdatedAt = Date.parse("2026-12-01T12:00:00.000Z");
    const callsCollectThenPark: WorldProcessRequest[] = [];
    const pollCollectThenPark = bbRunner.poll(
      { ref: "thread-park-1", options: { parkIdleAfterMs } },
      {
        roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
        read: fakeRead({
          seats: [seatWithHolder({ runner: "bb", thread: "thread-park-1" })],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req) {
          callsCollectThenPark.push(req);
          const [g, s] = req.args ?? [];
          if (g === "thread" && s === "show") {
            return timedResult(
              "2026-12-01T12:16:00.000Z",
              0,
              showPayload({
                status: "idle",
                updatedAt: freshUpdatedAt,
              }),
            );
          }
          if (g === "thread" && s === "log") {
            return timedResult(
              "2026-12-01T12:16:00.000Z",
              0,
              JSON.stringify({
                events: [
                  {
                    id: "e1",
                    seq: 1,
                    type: "turn/started",
                    threadId: "thread-park-1",
                    createdAt: freshUpdatedAt - 60_000,
                    scope: { kind: "turn", turnId: "t-1" },
                    data: {},
                  },
                  {
                    id: "e2",
                    seq: 2,
                    type: "turn/usage",
                    threadId: "thread-park-1",
                    createdAt: freshUpdatedAt - 1000,
                    scope: { kind: "turn", turnId: "t-1" },
                    data: {
                      costUsd: 0.05,
                      inputTokens: 100,
                      outputTokens: 20,
                    },
                  },
                  {
                    id: "e3",
                    seq: 3,
                    type: "turn/completed",
                    threadId: "thread-park-1",
                    createdAt: freshUpdatedAt,
                    scope: { kind: "turn", turnId: "t-1" },
                    data: { status: "completed" },
                  },
                ],
              }),
            );
          }
          return timedResult("2026-12-01T12:16:00.000Z", 0, '{"ok":true}');
        },
      },
    );
    expect(callsCollectThenPark.map((c) => c.args?.slice(0, 2))).toEqual([
      ["thread", "show"],
      ["thread", "log"],
      ["thread", "stop"],
      ["thread", "show"],
    ]);
    expect(pollCollectThenPark.work).toHaveLength(1);
    expect(pollCollectThenPark.holder).toMatchObject({
      pollUpdatedAt: String(freshUpdatedAt),
      parkedUpdatedAt: String(freshUpdatedAt),
    });

    // 3. Clears parkedUpdatedAt on next working poll so a later idle window parks again.
    const pollResumed = bbRunner.poll(
      { ref: "thread-park-1", options: { parkIdleAfterMs } },
      {
        roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
        read: fakeRead({
          seats: [
            seatWithHolder({
              runner: "bb",
              thread: "thread-park-1",
              pollThread: "thread-park-1",
              pollUpdatedAt: String(postStopUpdatedAt),
              parkedUpdatedAt: String(postStopUpdatedAt),
            }),
          ],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process() {
          return timedResult(
            "2026-12-01T13:00:00.000Z",
            0,
            showPayload({ status: "active", updatedAt: postStopUpdatedAt + 1000 }),
          );
        },
      },
    );
    expect(pollResumed.state).toBe("working");
    expect(pollResumed.holder).toMatchObject({ parkedUpdatedAt: "(none)" });

    const laterUpdatedAt = Date.parse("2026-12-01T13:05:00.000Z");
    const callsLaterPark: WorldProcessRequest[] = [];
    const pollLaterPark = bbRunner.poll(
      { ref: "thread-park-1", options: { parkIdleAfterMs } },
      {
        roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
        read: fakeRead({
          seats: [
            seatWithHolder({
              runner: "bb",
              thread: "thread-park-1",
              pollThread: "thread-park-1",
              pollUpdatedAt: String(laterUpdatedAt),
              parkedUpdatedAt: "(none)",
            }),
          ],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req) {
          callsLaterPark.push(req);
          const [g, s] = req.args ?? [];
          if (g === "thread" && s === "show") {
            return timedResult(
              "2026-12-01T13:20:00.000Z",
              0,
              showPayload({ status: "idle", updatedAt: laterUpdatedAt }),
            );
          }
          return timedResult("2026-12-01T13:20:00.000Z", 0, '{"ok":true}');
        },
      },
    );
    expect(callsLaterPark.map((c) => c.args?.slice(0, 2))).toEqual([
      ["thread", "show"],
      ["thread", "stop"],
      ["thread", "show"],
    ]);
    expect(pollLaterPark.holder).toMatchObject({
      pollUpdatedAt: String(laterUpdatedAt),
      parkedUpdatedAt: String(laterUpdatedAt),
    });

    // Rejects invalid parkIdleAfterMs option values.
    const badZero = bbRunner.options?.["~standard"].validate({ parkIdleAfterMs: 0 });
    expect(badZero && "issues" in badZero && badZero.issues).toBeTruthy();
    const badFloat = bbRunner.options?.["~standard"].validate({ parkIdleAfterMs: 1.5 });
    expect(badFloat && "issues" in badFloat && badFloat.issues).toBeTruthy();
  });

  it("materializes workspaceCacheFiles idempotently via powers.files with {{cache}} expansion, TOML/JSON control-char escaping, and unquoted control-char refusal", () => {
    const backing = fakeFiles({ roots: { workspaces: {}, cache: {} } });
    const writes: Array<{
      readonly root: string;
      readonly path: string;
      readonly content: string;
    }> = [];
    const trackedFiles = {
      read: (root: string, filePath: string) => backing.read(root, filePath),
      write: (root: string, filePath: string, content: string) => {
        writes.push({ root, path: filePath, content });
        backing.write(root, filePath, content);
      },
      remove: (root: string, filePath: string) => backing.remove(root, filePath),
    };

    const defaultFiles = [
      {
        path: ".cargo/config.toml",
        content: '[build]\ntarget-dir = "{{cache}}/cargo-target"\n',
      },
      {
        path: ".tool-cache.json",
        content: '{"cacheDir":"{{cache}}/tool-store"}\n',
      },
    ];

    const makePowers = (
      cacheRoot: string,
      files: readonly { readonly path: string; readonly content: string }[] = defaultFiles,
    ): WorldPowers => ({
      roots: {
        config: "/r/config",
        home: "/r/home",
        repos: "/r/repos",
        workspaces: "/r/workspaces",
        cache: cacheRoot,
      },
      read: fakeRead({
        rules: {
          areas: ["core"],
          projects: {
            telar: {
              area: "core",
              repos: [
                {
                  id: "telar",
                  remote: "git@github.com:acme/telar.git",
                  defaultBranch: "main",
                  workspaceCacheFiles: files,
                },
              ],
            },
          },
        },
      }),
      files: trackedFiles,
      network() {
        throw new Error("no network");
      },
      process(req: WorldProcessRequest): WorldProcessResult {
        const at = "2026-12-01T14:00:00.000Z";
        if (req.executable === "git") {
          const args = req.args ?? [];
          const stdout = args.includes("check-ref-format")
            ? `${args.at(-1) ?? ""}\n`
            : args.includes("hash-object")
              ? "0123456789abcdef0123456789abcdef01234567\n"
              : "";
          return { exitCode: 0, stdout, stderr: "", startedAt: at, endedAt: at };
        }
        const [g, s] = req.args ?? [];
        if (g === "thread" && s === "spawn") {
          return {
            exitCode: 0,
            stdout: '{"thread":{"id":"thread-cache-1"}}',
            stderr: "",
            startedAt: at,
            endedAt: at,
          };
        }
        if (g === "thread" && s === "section") {
          return {
            exitCode: 0,
            stdout: '[{"id":"sec-1","name":"core"}]',
            stderr: "",
            startedAt: at,
            endedAt: at,
          };
        }
        return { exitCode: 0, stdout: "{}", stderr: "", startedAt: at, endedAt: at };
      },
    });

    const seat1 = {
      installation: "acme",
      seat: "s-builder-1",
      role: "builder",
      binding: { kind: "field" as const, field: "project", value: "telar" },
    };
    bbRunner.wake(
      { seat: seat1, prompt: "Build feature", options: { project: "p1" } },
      makePowers("/r/cache"),
    );

    expect(writes).toEqual([
      {
        root: "workspaces",
        path: ".cargo/config.toml",
        content: '[build]\ntarget-dir = "/r/cache/telar/cargo-target"\n',
      },
      {
        root: "workspaces",
        path: ".tool-cache.json",
        content: '{"cacheDir":"/r/cache/telar/tool-store"}\n',
      },
    ]);
    expect(backing.read("workspaces", ".cargo/config.toml")).toBe(
      '[build]\ntarget-dir = "/r/cache/telar/cargo-target"\n',
    );
    expect(backing.read("workspaces", ".tool-cache.json")).toBe(
      '{"cacheDir":"/r/cache/telar/tool-store"}\n',
    );

    // Second wake for another seat in the same project performs zero redundant writes
    const seat2 = {
      installation: "acme",
      seat: "s-builder-2",
      role: "builder",
      binding: { kind: "field" as const, field: "project", value: "telar" },
    };
    bbRunner.wake(
      { seat: seat2, prompt: "Build second feature", options: { project: "p1" } },
      makePowers("/r/cache"),
    );
    expect(writes).toHaveLength(2);

    // Cache root containing \n, \t, ", \, and control chars renders valid JSON and TOML basic strings
    const trickyRoot = '/r/cache\nline2\t"quoted"\\slash\u0001';
    bbRunner.wake(
      { seat: seat2, prompt: "Build third feature", options: { project: "p1" } },
      makePowers(trickyRoot),
    );
    expect(writes).toHaveLength(4);
    const renderedJson = backing.read("workspaces", ".tool-cache.json");
    expect(renderedJson).toBeDefined();
    expect(JSON.parse(renderedJson ?? "")).toEqual({
      cacheDir: `${trickyRoot}/telar/tool-store`,
    });

    const renderedToml = backing.read("workspaces", ".cargo/config.toml");
    expect(renderedToml).toBe(
      `[build]\ntarget-dir = "${JSON.stringify(`${trickyRoot}/telar`).slice(1, -1)}/cargo-target"\n`,
    );
    const parsedToml = spawnSync(
      "python3",
      ["-I", "-c", "import json, sys, tomllib; print(json.dumps(tomllib.load(sys.stdin.buffer)))"],
      { input: renderedToml ?? "", encoding: "utf8" },
    );
    expect(parsedToml.status, parsedToml.stderr).toBe(0);
    expect(JSON.parse(parsedToml.stdout)).toEqual({
      build: { "target-dir": `${trickyRoot}/telar/cargo-target` },
    });

    // Unquoted {{cache}} template accepts normal paths and refuses CR, LF, or NUL in cache root
    const unquotedFile = [{ path: ".cache.env", content: "CACHE_DIR={{cache}}/store\n" }];
    bbRunner.wake(
      { seat: seat2, prompt: "Build unquoted", options: { project: "p1" } },
      makePowers("/r/cache", unquotedFile),
    );
    expect(backing.read("workspaces", ".cache.env")).toBe("CACHE_DIR=/r/cache/telar/store\n");

    for (const badRoot of ["/r/cache\ninjected", "/r/cache\rinjected", "/r/cache\0injected"]) {
      let err: unknown;
      try {
        bbRunner.wake(
          { seat: seat2, prompt: "Build bad unquoted", options: { project: "p1" } },
          makePowers(badRoot, unquotedFile),
        );
      } catch (e) {
        err = e;
      }
      expect(err, JSON.stringify(badRoot)).toBeInstanceOf(RunnerError);
      expect(err instanceof RunnerError ? err.code : undefined).toBe("RUNNER_ERROR");
    }
  });
});
