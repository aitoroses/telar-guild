import { existsSync, readdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  RunnerError,
  fakeFiles,
  fakeRead,
  type WorldPowers,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import { ACP_RUNTIME_ID, GIT_WORKSPACE_GRANT } from "telar/std";
import { testConfig } from "../../config/index.ts";
import { GUILD_ROLE_NAMES } from "../../primitives/index.ts";
import {
  BB_RUNNER_ID,
  TELAR_SHOW_GRANT,
  TRANSCRIPT_COLLECTOR_GRANT,
  bbArchiveArgs,
  bbProjectCreateArgs,
  bbRunner,
  bbShowArgs,
  bbSpawnArgs,
  bbStopArgs,
  bbTellArgs,
  bbThreadListArgs,
  deriveRunnerProcessGrants,
  guildRosterGrants,
  parseBbShow,
  parseBbSpawn,
  prepareSeatEnvironment,
  resolveParentThread,
  GUILD_ACP_RUNTIME_ID,
} from "../index.ts";
import {
  createWorkspaceBox,
  envArgOf,
  fakeBbShowJson,
  gitOutput,
  makeCase,
  processResult,
  projectArgOf,
} from "./bb-runner-harness.ts";

/** The return of a seat worktree to its branch: the ancestry check and the HEAD rename. */
const RETURN_GRANTS = [
  { executable: "git", argsPrefix: ["merge-base", "--is-ancestor"] },
  { executable: "git", argsPrefix: ["symbolic-ref", "HEAD"] },
];

const reseatRules = (remote: string) => ({
  projects: { storefront: { repos: [{ id: "app", remote, defaultBranch: "main" }] } },
});
const reseatCases = [
  makeCase("c-000001", "outcome", { project: "storefront" }),
  makeCase("c-000002", "outcome", { project: "storefront" }),
];
const caseSeat = (seat: string, caseId = "c-000001", role = "builder") => ({
  installation: "acme",
  seat,
  role,
  binding: { kind: "case", case_id: caseId } as const,
});
type CaseSeat = ReturnType<typeof caseSeat>;
const readSeat = (seat: CaseSeat, phase: "active" | "closed") => ({
  id: seat.seat,
  role: seat.role,
  binding: { kind: "case", case: seat.binding.case_id } as const,
  labels: {},
  phase,
  eligibleFor: [],
});
const wake = (seat: CaseSeat, powers: WorldPowers) =>
  bbRunner.wake(
    { debts: [], continuing: false, seat, prompt: "build", options: { project: "bb_proj" } },
    powers,
  );
const lastSpawnStdin = (box: ReturnType<typeof createWorkspaceBox>) =>
  box.bbCalls.findLast((c) => c.args?.[0] === "thread" && c.args?.[1] === "spawn")?.stdin;

/** Puts `seat`'s pushed branch, one commit ahead of main, on the origin; returns its head. */
const pushedBranch = (remote: string, seat: CaseSeat): string => {
  gitOutput(remote, "switch", "-q", "-c", `seat/acme/${seat.seat}`);
  gitOutput(remote, "commit", "-q", "--allow-empty", "-m", `work of ${seat.seat}`);
  const head = gitOutput(remote, "rev-parse", "HEAD");
  gitOutput(remote, "switch", "-q", "main");
  return head;
};

describe("guild/runner/bb/1: core wake, poll, end, and worktrees", () => {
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
        { executable: "bb", argsPrefix: ["project", "delete"] },
        { executable: "bb", argsPrefix: ["provider", "list"] },
        { executable: "bb", argsPrefix: ["provider", "models"] },
        TELAR_SHOW_GRANT,
        TRANSCRIPT_COLLECTOR_GRANT,
        ...GIT_WORKSPACE_GRANT,
        { executable: "git", argsPrefix: ["ls-remote"] },
        ...RETURN_GRANTS,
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
        { executable: "custom-bb", argsPrefix: ["project", "delete"] },
        { executable: "custom-bb", argsPrefix: ["provider", "list"] },
        { executable: "custom-bb", argsPrefix: ["provider", "models"] },
        TELAR_SHOW_GRANT,
        TRANSCRIPT_COLLECTOR_GRANT,
        ...GIT_WORKSPACE_GRANT,
        { executable: "git", argsPrefix: ["ls-remote"] },
        ...RETURN_GRANTS,
      ],
      std: [{ executable: "claude", argsPrefix: [] }],
    });

    const profile = { runtime: GUILD_ACP_RUNTIME_ID, account: "primary", cfg: {} } as const;
    const everyRole = Object.fromEntries(GUILD_ROLE_NAMES.map((role) => [role, { profile }]));
    expect(deriveRunnerProcessGrants({ runner: BB_RUNNER_ID, roles: everyRole })).toEqual({
      guild: [
        ...GIT_WORKSPACE_GRANT,
        { executable: "git", argsPrefix: ["ls-remote"] },
        ...RETURN_GRANTS,
      ],
      std: [],
    });
    const stdProfile = { ...profile, runtime: ACP_RUNTIME_ID } as const;
    const everyRoleOnStd = Object.fromEntries(
      GUILD_ROLE_NAMES.map((role) => [role, { profiles: [stdProfile] as const }]),
    );
    expect(deriveRunnerProcessGrants({ runner: BB_RUNNER_ID, roles: everyRoleOnStd })).toEqual({
      guild: [],
      std: [],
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
        { executable: "bb", argsPrefix: ["project", "delete"] },
        { executable: "bb", argsPrefix: ["provider", "list"] },
        { executable: "bb", argsPrefix: ["provider", "models"] },
        TELAR_SHOW_GRANT,
        TRANSCRIPT_COLLECTOR_GRANT,
        ...GIT_WORKSPACE_GRANT,
        { executable: "git", argsPrefix: ["ls-remote"] },
        ...RETURN_GRANTS,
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
        if (req.executable === "telar") return processResult(1, "", "telar unavailable");
        calls.push(req);
        const [group, sub] = req.args ?? [];
        if (group === "project" && sub === "create") return processResult(0, '{"id":"proj_auto"}');
        if (group === "thread" && sub === "spawn") return processResult(0, '{"id":"thr_42"}');
        if (group === "thread" && sub === "log") return processResult(0, "[]");
        if (group === "thread" && sub === "list" && req.args?.includes("--project") === true) {
          return processResult(0, '[{"id":"thr_other"}]');
        }
        return group === "thread" && sub === "show" ? showReply : processResult(0, "{}");
      },
    };
    const seat = {
      installation: "acme",
      seat: "s-000001",
      role: "chief-of-staff",
      binding: { kind: "all" } as const,
    };
    const woke = bbRunner.wake(
      { debts: [], continuing: false, seat, prompt: "first", options: { model: "sonnet" } },
      powers,
    );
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
    expect(calls[1]?.args).toEqual(bbThreadListArgs);
    expect(projectArgOf(calls[2]?.args)).toBe("proj_auto");
    expect(envArgOf(calls[2]?.args)).toBe("/state/roots/home");
    expect(calls[2]?.args).not.toContain("--section");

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
    expect(
      bbRunner.wake(
        { debts: [], continuing: false, seat, prompt: "second", ref: "thr_42", options: {} },
        powers,
      ),
    ).toEqual({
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
      "project create",
      "thread list",
    ]);
    expect(calls[2]?.env).toEqual({ TELAR_SEAT: "acme/s-000001" });
    expect(calls[6]?.stdin).toBe("second");
    expect(calls.at(-1)?.args).toEqual([
      "thread",
      "list",
      "--project",
      "proj_auto",
      "--include-hidden",
      "--json",
    ]);
  });

  it("refuses a files act through a symbolic link inside a granted root that points outside it", () => {
    const box = createWorkspaceBox();
    try {
      const outside = box.origin("app");
      const before = readdirSync(outside);
      symlinkSync(outside, join(box.roots.workspaces, "link"));
      const files = box.powers().files;

      expect(() => files.write("workspaces", "link/new/file.txt", "x")).toThrow(
        /escapes granted root/,
      );
      expect(() => files.read("workspaces", "link/.git/HEAD")).toThrow(/escapes granted root/);
      expect(() => files.removeDir("workspaces", "link/.git")).toThrow(/escapes granted root/);
      expect(readdirSync(outside)).toEqual(before);
    } finally {
      box.cleanup();
    }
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
        { debts: [], continuing: false, seat, prompt: "build", options: { project: "bb_proj" } },
        powers,
      );
      const expectedDir = join(box.roots.workspaces, "s-000001", "app");
      expect(box.bbCalls[0]?.args).toEqual(bbThreadListArgs);
      expect(envArgOf(box.bbCalls[1]?.args)).toBe(expectedDir);
      expect(box.bbCalls[1]?.stdin).toBe(
        "Work directly in this seat worktree on its seat branch, or its <seat branch>-<part> branches for a stacked split; do not copy the repo elsewhere or check out any other branch.\n\nbuild",
      );
      expect(existsSync(expectedDir)).toBe(true);
      expect(gitOutput(expectedDir, "rev-parse", "--abbrev-ref", "HEAD")).toBe(
        "seat/acme/s-000001",
      );

      bbRunner.end({ seat, ref: woke.ref, options: { project: "bb_proj" } }, powers);
      expect(box.bbCalls.map((c) => c.args?.[1])).toEqual(["list", "spawn", "stop", "archive"]);
      expect(existsSync(expectedDir)).toBe(false);
      expect(existsSync(join(box.roots.workspaces, "s-000001"))).toBe(false);
      expect(
        gitOutput(join(box.roots.repos, "app.git"), "branch", "--list", "seat/acme/s-000001"),
      ).toBe("");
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
        {
          debts: [],
          continuing: false,
          seat: projectSeat,
          prompt: "audit head",
          options: { project: "bb_proj" },
        },
        powers,
      );
      bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat: projectSeat,
          prompt: "follow-up",
          ref: wokeProject.ref,
          options: { project: "bb_proj" },
        },
        powers,
      );
      bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat: cosSeat,
          prompt: "talk",
          options: { project: "bb_proj" },
        },
        powers,
      );

      const spawnCalls = box.bbCalls.filter(
        (c) => c.args?.[0] === "thread" && c.args?.[1] === "spawn",
      );
      const tellCalls = box.bbCalls.filter(
        (c) => c.args?.[0] === "thread" && c.args?.[1] === "tell",
      );
      expect(spawnCalls).toHaveLength(2);
      expect(spawnCalls[0]?.stdin).toBe(
        "Work directly in this seat worktree on its seat branch, or its <seat branch>-<part> branches for a stacked split; do not copy the repo elsewhere or check out any other branch.\n\naudit head",
      );
      expect(spawnCalls[1]?.stdin).toBe("talk");
      expect(tellCalls).toHaveLength(1);
      expect(tellCalls[0]?.stdin).toBe("follow-up");
    } finally {
      box.cleanup();
    }
  });

  describe("a replacement seat continues its predecessor's pushed branch", () => {
    it("starts on its own branch from the newest pushed predecessor and names it in the preface", () => {
      const box = createWorkspaceBox();
      try {
        const remote = box.origin("app");
        const pushed = caseSeat("s-000001");
        const unpushed = caseSeat("s-000002");
        const next = caseSeat("s-000003");
        const pushedHead = pushedBranch(remote, pushed);
        const powers = box.powers({
          rules: reseatRules(remote),
          cases: reseatCases,
          seats: [
            readSeat(pushed, "closed"),
            readSeat(unpushed, "closed"),
            readSeat(next, "active"),
          ],
        });

        wake(next, powers);
        const dir = join(box.roots.workspaces, "s-000003", "app");
        expect(gitOutput(dir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("seat/acme/s-000003");
        expect(gitOutput(dir, "rev-parse", "HEAD")).toBe(pushedHead);
        expect(lastSpawnStdin(box)).toContain(
          "This seat continues its predecessor's pushed work: repo app starts from seat/acme/s-000001.",
        );
        expect(lastSpawnStdin(box)).toContain(
          "close any open pull request from the predecessor branch with a comment linking the new one",
        );

        const lsRemotes = () => box.gitCalls.filter((c) => c.args?.[0] === "ls-remote").length;
        const before = lsRemotes();
        expect(prepareSeatEnvironment(next, powers)).toEqual({
          dir,
          hasWorktree: true,
          preface:
            "Work directly in this seat worktree on its seat branch, or its <seat branch>-<part> branches for a stacked split; do not copy the repo elsewhere or check out any other branch.",
        });
        expect(lsRemotes()).toBe(before);
        expect(gitOutput(dir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("seat/acme/s-000003");
      } finally {
        box.cleanup();
      }
    });

    it("fails the wake when the remote lookup fails, and the next wake continues the predecessor", () => {
      const box = createWorkspaceBox();
      try {
        const remote = box.origin("app");
        const pushed = caseSeat("s-000001");
        const next = caseSeat("s-000002");
        const pushedHead = pushedBranch(remote, pushed);
        const powers = box.powers({
          rules: reseatRules(remote),
          cases: reseatCases,
          seats: [readSeat(pushed, "closed"), readSeat(next, "active")],
        });
        const flaky: WorldPowers = {
          ...powers,
          process: (req) =>
            req.args?.[0] === "ls-remote"
              ? processResult(128, "", "fatal: unable to access remote")
              : powers.process(req),
        };
        const dir = join(box.roots.workspaces, "s-000002", "app");

        expect(() => wake(next, flaky)).toThrow(/ls-remote .*unable to access remote/);
        expect(existsSync(dir)).toBe(false);

        wake(next, powers);
        expect(gitOutput(dir, "rev-parse", "HEAD")).toBe(pushedHead);
        expect(lastSpawnStdin(box)).toContain("repo app starts from seat/acme/s-000001.");
      } finally {
        box.cleanup();
      }
    });

    it("starts from main when its predecessor never pushed", () => {
      const box = createWorkspaceBox();
      try {
        const remote = box.origin("app");
        const mainHead = gitOutput(remote, "rev-parse", "HEAD");
        const unpushed = caseSeat("s-000001");
        const next = caseSeat("s-000002");
        wake(
          next,
          box.powers({
            rules: reseatRules(remote),
            cases: reseatCases,
            seats: [readSeat(unpushed, "closed"), readSeat(next, "active")],
          }),
        );
        const dir = join(box.roots.workspaces, "s-000002", "app");
        expect(gitOutput(dir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("seat/acme/s-000002");
        expect(gitOutput(dir, "rev-parse", "HEAD")).toBe(mainHead);
        expect(lastSpawnStdin(box)).toBe(
          "Work directly in this seat worktree on its seat branch, or its <seat branch>-<part> branches for a stacked split; do not copy the repo elsewhere or check out any other branch.\n\nbuild",
        );
      } finally {
        box.cleanup();
      }
    });

    it.each([
      ["another role", caseSeat("s-000002", "c-000001", "reviewer")],
      ["another case", caseSeat("s-000002", "c-000002")],
    ])("starts a seat of %s from main", (_, seat) => {
      const box = createWorkspaceBox();
      try {
        const remote = box.origin("app");
        const mainHead = gitOutput(remote, "rev-parse", "HEAD");
        const pushed = caseSeat("s-000001");
        pushedBranch(remote, pushed);

        wake(
          seat,
          box.powers({
            rules: reseatRules(remote),
            cases: reseatCases,
            seats: [readSeat(pushed, "closed"), readSeat(seat, "active")],
          }),
        );
        const dir = join(box.roots.workspaces, "s-000002", "app");
        expect(gitOutput(dir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("seat/acme/s-000002");
        expect(gitOutput(dir, "rev-parse", "HEAD")).toBe(mainHead);
        expect(lastSpawnStdin(box)).not.toContain("continues its predecessor");
      } finally {
        box.cleanup();
      }
    });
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

      const woke = bbRunner.wake(
        { debts: [], continuing: false, seat, prompt: "build", options: {} },
        powers,
      );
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

      bbRunner.wake(
        { debts: [], continuing: false, seat: reviewer, prompt: "review", options: {} },
        powers,
      );
      bbRunner.wake(
        { debts: [], continuing: false, seat: lead, prompt: "lead", options: {} },
        powers,
      );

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

      const wokeCos = bbRunner.wake(
        { debts: [], continuing: false, seat: cos, prompt: "talk", options: {} },
        powers,
      );
      bbRunner.wake(
        { debts: [], continuing: false, seat: area, prompt: "area", options: {} },
        powers,
      );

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
        { debts: [], continuing: false, seat, prompt: "build", options: {} },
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
